// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { today } = require('../lib/business');
const { service, calculate, published, download } = require('../lib/facturation');
const gestion = require('../lib/gestion');
const { conservation } = require('../lib/conservation');
const day = today();
const line = {
  label: 'Opération de démonstration',
  unit: 'minutes',
  qty: 45,
  price: 80,
  vat: 20,
  discount: 10,
};
const seller = {
  name: 'Entreprise fictive',
  registration: '0'.repeat(14),
  address: 'Adresse de démonstration',
  legal: 'Exemple sans valeur commerciale',
  terms: 'Conditions de démonstration',
};
async function setup(t) {
  const s = store(':memory:', require('../seed'));
  t.after(() => s.db.close());
  const logs = [],
    security = { log: (...args) => logs.push(args) };
  const admin = s.get('users', 'u0');
  let user = admin;
  const [site, other] = s.list('clients');
  const route = service({ database: s, signedIn: () => user, security, demo: true });
  const as = (u) => (user = u);
  const call = async (path, b) => {
    const req = Readable.from(b ? [Buffer.from(JSON.stringify(b))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = b ? 'POST' : 'GET';
    let result;
    await route(
      req,
      {
        writeHead(status) {
          assert.equal(status, 200);
        },
        end(v) {
          result = Buffer.isBuffer(v) ? v : JSON.parse(v);
        },
      },
      '/api/facturation/' + path,
    );
    return result;
  };
  const previous = (await call('state')).previous;
  await call('seller', { ...seller, previous });
  const input = {
    clientId: site.id,
    address: 'Site de démonstration',
    delivery: day,
    due: day,
    lines: [line],
  };
  const issue = async (b = input) =>
    call('issue', { ...(await call('preview', b)), confirm: true, input: b });
  return { s, call, issue, input, as, site, other, logs, previous, admin, security };
}
test('Calcul en centimes, main-d’œuvre à l’heure, remise et arrondi par taux', () => {
  const d = calculate([
    line,
    { ...line, qty: 1, price: 1, discount: 0 },
    { ...line, qty: 3, unit: 'km', price: 1.55, vat: 5.5, discount: 0 },
  ]);
  assert.deepEqual(
    d.lines.map((l) => l.net),
    [5400, 2, 465],
  );
  assert.deepEqual([d.net, d.tax, d.total], [5867, 1106, 6973]);
  for (const b of [
    { qty: 0 },
    { qty: 2.5 },
    { qty: 1.000001 },
    { qty: '1' },
    { vat: -1 },
    { discount: 101 },
    { price: 1.239 },
    { unit: 'jour' },
  ])
    assert.throws(() => calculate([{ ...line, ...b }]), { status: 400 });
});
test('Facturation réservée au responsable, refus d’un aperçu modifié ou réutilisé', async (t) => {
  const { call, input, as, logs, s, previous } = await setup(t);
  await assert.rejects(call('seller', { ...seller, previous }), { status: 409 });
  await assert.rejects(call('preview', { ...input, lines: [{ ...line, vat: 0 }] }), { status: 400 });
  const before = await call('preview', input);
  const ready = { ...before, confirm: true, input };
  await assert.rejects(call('issue', { ...ready, input: { ...input, due: '2099-12-01' } }), { status: 409 });
  await assert.rejects(call('issue', { ...ready, confirm: false }), { status: 400 });
  const results = await Promise.allSettled([call('issue', ready), call('issue', ready)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
  assert.equal((await call('state')).next, 2);
  assert.equal(logs.at(-1)[1], 'facture-emission');
  assert.throws(() => s.db.prepare("UPDATE billing_docs SET data='{}'").run(), /définitif/);
  as({ id: 'tech', role: 'tech' });
  for (const [path, b] of [
    ['preview', input],
    ['issue', ready],
    ['seller', seller],
    ['share', {}],
    ['payment', {}],
    ['state'],
    ['pdf/' + before.id],
  ])
    await assert.rejects(call(path, b), { status: 403 });
});
test('PDF paginé archivé et partage volontaire limité au bon site, retiré en cas de réaffectation', async (t) => {
  const { s, call, issue, input, site, other } = await setup(t);
  const { id } = await issue({
    ...input,
    lines: Array(60).fill({ ...line, label: 'Vérification '.repeat(15) }),
  });
  const pdf = await call('pdf/' + id);
  assert.equal(pdf.toString('ascii', 0, 5), '%PDF-');
  assert.ok(pdf.toString('latin1').match(/\/Type \/Page\b/g).length > 1);
  assert.deepEqual(published(s, site), []);
  const get = (c) => {
    let result;
    download(s, { writeHead() {}, end: (b) => (result = b) }, id, c);
    return result;
  };
  assert.throws(() => get(site), { status: 404 });
  await call('share', { id, shared: true });
  assert.equal(published(s, site)[0].id, id);
  assert.deepEqual(get(site), pdf);
  assert.throws(() => get(other), { status: 404 });
  await call('share', { id, shared: false });
  assert.throws(() => get(site), { status: 404 });
  await call('share', { id, shared: true });
  s.update('clients', site.id, {
    ...site,
    customerId: s.list('customers').find((c) => c.id !== site.customerId).id,
  });
  assert.throws(() => get(site), { status: 404 });
  await assert.rejects(call('share', { id, shared: true }), { status: 409 });
  assert.deepEqual(await call('pdf/' + id), pdf);
});
test('Règlements partiels, avoir intégral, remboursement borné et effacement groupé', async (t) => {
  const { s, call, issue, security, admin } = await setup(t);
  const { id } = await issue();
  const p = { id, date: day, amount: 20, method: 'Carte', balance: 6480 };
  await call('payment', p);
  await assert.rejects(call('payment', p), { status: 409 });
  await assert.rejects(call('payment', { ...p, balance: 4480, amount: 46 }), { status: 409 });
  const cancel = { original: id, reason: 'Annulation de la prestation' };
  await call('share', { id, shared: true });
  const credit = await issue(cancel);
  await assert.rejects(call('share', { id, shared: true }), { status: 409 });
  assert.match(credit.number, /^AV-\d{4}-000002$/);
  await assert.rejects(issue(cancel), { status: 409 });
  const [a, b] = (await call('state')).bills;
  assert.equal(a.total, -b.total);
  assert.equal(b.shared, false);
  assert.equal(a.balance, 0);
  assert.deepEqual(a.history, []);
  assert.equal(b.balance, -2000);
  await call('payment', { ...p, balance: -2000 });
  assert.equal((await call('state')).bills[1].balance, 0);
  const rules = conservation({
    database: s,
    security,
    schedule: false,
    clock: () => new Date('2099-01-03T12:00Z'),
  });
  t.after(() => rules.stop());
  assert.ok(!rules.plan(day).due.some((d) => d.type === 'invoice'));
  const list = rules.plan().due.filter((d) => d.type === 'invoice');
  assert.equal(list.length, 1);
  rules.execute(admin, 'erase', list[0]);
  assert.equal((await call('state')).bills.length, 0);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM billing_payments').get().n, 0);
  assert.equal((await call('state')).next, 3);
});
test('Devis accepté du site, contrôle du HT, nouvelle facturation seulement après avoir', async (t) => {
  const { s, call, issue, admin, input, site, other } = await setup(t);
  const { id } = gestion.action(s, admin, 'document', {
    clientId: site.id,
    number: 'DEV-TEST',
    amount: 54,
    description: 'Forfait',
    kind: 'devis',
    shared: true,
  });
  const body = { ...input, quote: id };
  await assert.rejects(issue(body), { status: 409 });
  gestion.accept(s, site.id, id);
  assert.equal((await call('state')).quotes[0].number, 'DEV-TEST');
  await assert.rejects(issue({ ...body, clientId: other.id }), { status: 409 });
  await assert.rejects(issue({ ...body, lines: [{ ...line, discount: 0 }] }), { status: 409 });
  const bill = await issue(body);
  await assert.rejects(issue(body), { status: 409 });
  await issue({ original: bill.id, reason: 'Correction' });
  assert.match((await issue(body)).number, /000003$/);
});
test('Facturation refusée pour les devis et prestations antérieurs au changement de titulaire', async (t) => {
  const { s, call, admin, input, site } = await setup(t);
  const { mutate } = require('../lib/business');
  const customerId = s.insert('customers', { name: 'Compte suivant' });
  const clientId = s.insert('clients', {
    customerId: site.customerId,
    name: 'Site à transférer',
    address: 'Rue de test',
    city: 'Ville',
  });
  const { id: job } = s.atomic(() =>
    mutate(s, admin, 'jobs', 'POST', null, {
      clientId,
      userId: admin.id,
      type: 'Maintenance',
      status: 'done',
      date: day,
      time: '09:00',
      summary: 'Visite de test',
    }),
  );
  const { id: quote } = gestion.action(s, admin, 'document', {
    clientId,
    kind: 'devis',
    number: 'DEV-INITIAL',
    amount: 54,
    description: 'Forfait initial',
    shared: true,
  });
  gestion.accept(s, clientId, quote);
  const forms = [
    { ...input, clientId, quote },
    { ...input, clientId, job },
  ];
  const previews = await Promise.all(forms.map((body) => call('preview', body)));
  s.atomic(() => mutate(s, admin, 'clients', 'PUT', clientId, { ...s.get('clients', clientId), customerId }));
  for (const [index, body] of forms.entries()) {
    await assert.rejects(call('preview', body), { status: 409 });
    await assert.rejects(call('issue', { ...previews[index], input: body, confirm: true }), { status: 409 });
  }
  const state = await call('state');
  assert.ok(!state.quotes.some((q) => q.id === quote));
  assert.equal(state.next, 1);
  assert.equal((await call('preview', { ...input, clientId })).doc.buyer.name, 'Compte suivant');
});
