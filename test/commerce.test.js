// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const gestion = require('../lib/gestion');
const commerce = require('../lib/commerce');
const invoices = require('../lib/facturation');
const { mutate, today } = require('../lib/business');
const { plus } = require('../lib/conservation');
const day = today(),
  first = day.slice(0, 7) + '-01';
const hour = { label: 'Maintenance', unit: 'minutes', qty: 45, price: 80, cost: 40, discount: 10, vat: 20 };
const travel = { label: 'Trajet', unit: 'km', qty: 10, price: 1.5, cost: 0.5, discount: 0, vat: 20 };
const part = {
  modelId: 'model',
  label: 'Détecteur · Fictif · ABC',
  unit: 'unité',
  qty: 2,
  price: 30,
  cost: 10,
  discount: 0,
  vat: 20,
};
const quote = {
  clientId: 'site',
  number: 'DEV-ESSAI',
  terms: 'Remplacement de deux détecteurs',
  validUntil: plus(day, 0, 20),
  lines: [hour, travel, part],
  shared: true,
};
const sale = {
  address: 'Adresse de test',
  clientId: 'site',
  lines: quote.lines,
  delivery: day,
  due: plus(day, 0, 3),
  consumer: true,
};
const accounts = { buyer: '411', sales: '707', vat: '445', cash: '512' };
function setup(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  s.extensions = true;
  s.set('company', 'Atelier fictif');
  const admin = { id: 'boss', role: 'admin', active: true, name: 'Direction' };
  const tech = { id: 'tech', role: 'tech', active: true, name: 'Agent' };
  for (const user of [admin, tech]) s.insert('users', user, user.id);
  s.insert('customers', { name: 'Entreprise test' }, 'buyer');
  s.insert('customers', { name: 'Autre client' }, 'third');
  for (const id of ['site', 'other'])
    s.insert('clients', { customerId: 'buyer', name: id, address: 'Site fictif', city: 'Ville' }, id);
  s.insert('catalog', { name: 'Détecteur', kind: 'Alarme', brand: 'Fictif', model: 'ABC' }, 'model');
  const logs = [];
  let user = admin;
  const deps = {
    database: s,
    signedIn: () => user,
    demo: true,
    security: { log: (...args) => logs.push(args) },
  };
  const billing = invoices.service(deps);
  require('../lib/stocks').service(deps);
  require('../lib/espace').service(deps);
  s.db
    .prepare(`INSERT INTO stock_items VALUES('item','piece','ABC','piece:ABC','','',1000,3000,0,0,0)`)
    .run();
  const commerceApi = commerce.service(deps);
  const request = async (path, b, route = commerceApi) => {
    const req = Readable.from(b ? [Buffer.from(JSON.stringify(b))] : []);
    req.method = b ? 'POST' : 'GET';
    req.headers = { 'content-type': 'application/json' };
    let answer;
    await route(
      req,
      {
        writeHead(n) {
          assert.equal(n, 200);
        },
        end(v) {
          answer = JSON.parse(v);
        },
      },
      '/api/' + (route === billing ? 'facturation' : 'commerce') + '/' + path,
    );
    return answer;
  };
  const issue = async (input = quote) => {
    const { stamp } = await request('preview', input);
    return (await request('quote', { input, stamp, confirm: true })).id;
  };
  const bill = async (input) => {
    const { id, stamp } = await request('preview', input, billing);
    return request('issue', { id, stamp, input, confirm: true }, billing);
  };
  const schedule = (id) =>
    request('plan', { id, userId: 'tech', type: 'Installation', date: day, time: '09:00', duration: 30 });
  const write = (table, b, id) => s.atomic(() => mutate(s, admin, table, id ? 'PUT' : 'POST', id || null, b));
  const save = (verb, b) => s.atomic(() => gestion.action(s, admin, verb, b));
  const accept = (id) => gestion.accept(s, 'site', id);
  const source = () =>
    s.db
      .prepare('SELECT * FROM gestion_docs ORDER BY rowid DESC')
      .all()
      .map((row) => JSON.parse(row.data));
  s.set(
    'billing.settings',
    JSON.stringify({
      name: 'Atelier fictif',
      registration: '0'.repeat(14),
      address: 'Adresse fictive',
      legal: 'Démonstration',
      terms: 'Aucun escompte. Pénalités de démonstration.',
    }),
  );
  return {
    s,
    request,
    issue,
    accept,
    schedule,
    bill,
    billing,
    write,
    save,
    logs,
    source,
    admin,
    tech,
    as: (u) => (user = u),
    deps,
  };
}
test('Commerce désactivé, session différente ou technicien sans accès, y compris au journal comptable', async (t) => {
  const { s, request, as, tech, admin } = setup(t);
  s.extensions = false;
  await assert.rejects(request('state'), { status: 404 });
  s.extensions = true;
  as(tech);
  for (const verb of ['state', 'ledger', 'quote', 'plan', 'preview', 'revise', 'proposal'])
    await assert.rejects(request(verb, verb === 'state' ? null : {}), { status: 403 });
  as(admin);
  const pending = request('preview', quote);
  as(tech);
  await assert.rejects(pending, { status: 403 });
});
test('Demande vers devis détaillé, aperçu, marge privée, contrôle des lignes et du site, retrait des données internes du partage', async (t) => {
  const { s, request, issue, accept, source } = setup(t);
  const updated = Date.now();
  s.db
    .prepare(`INSERT INTO espace_requests VALUES ('support','site','Besoin','Interne','new','',?,?)`)
    .run(updated, updated);
  const q = { ...quote, requestId: 'support', updated };
  const state = await request('state');
  assert.equal(state.requests.length, 1);
  assert.equal(state.catalog[0].cost, 10);
  assert.equal(state.catalog[0].price, 30);
  assert.equal(state.catalog[0].label, part.label);
  await assert.rejects(issue({ ...q, clientId: 'other' }), { status: 409 });
  await assert.rejects(issue({ ...q, updated: 1 }), { status: 409 });
  await assert.rejects(issue({ ...q, validUntil: plus(day, 0, -1) }), { status: 400 });
  await assert.rejects(issue({ ...q, lines: [{ ...part, label: 'Autre' }] }), { status: 409 });
  const { doc, stamp } = await request('preview', q);
  assert.deepEqual([doc.cost, doc.net, doc.margin, doc.total], [5500, 12900, 7400, 15480]);
  assert.equal((await request('preview', { ...quote, lines: [{ ...hour, cost: null }] })).doc.margin, null);
  await assert.rejects(request('quote', { input: { ...q, terms: 'Modifié' }, confirm: true, stamp }), {
    status: 409,
  });
  assert.deepEqual(source(), []);
  const id = await issue(q);
  assert.equal((await request('state')).requests.length, 0);
  await assert.rejects(issue({ ...q, number: 'DEV-BIS' }), { status: 409 });
  const [shared] = gestion.published(s, 'site');
  assert.match(shared.description, /154,80/);
  assert.match(shared.description, /80,00 €\/h/);
  assert.doesNotMatch(JSON.stringify(shared), /margin|cost|requestId|Interne|55,00|74,00/);
  assert.deepEqual(gestion.published(s, 'other'), []);
  accept(id);
  const [accepted] = source();
  assert.ok(accepted.expires > plus(day, 100));
  assert.equal(accepted.requestId, 'support');
});
test('Un accord donne une visite unique, sans chevauchement ni facturation avant clôture et sans double origine', async (t) => {
  const { s, issue, request, accept, schedule, write, bill, billing, logs } = setup(t);
  const id = await issue();
  await assert.rejects(schedule(id), { status: 409 });
  accept(id);
  const job = (await schedule(id)).id;
  await assert.rejects(schedule(id), { status: 409 });
  const second = await issue({ ...quote, number: 'DEV-BIS' });
  accept(second);
  await assert.rejects(schedule(second), { status: 409 });
  assert.equal(s.list('jobs').length, 1);
  await assert.rejects(bill({ ...sale, quote: id }), { status: 409 });
  const j = s.get('jobs', job);
  write('jobs', { ...j, status: 'done', summary: 'Terminé' }, job);
  const { quotes } = await request('state', null, billing);
  assert.equal(quotes.find((q) => q.id === id).visitId, job);
  assert.ok(quotes.every((q) => !q.lines.some((l) => 'cost' in l)));
  await assert.rejects(bill({ ...sale, job }), { status: 409 });
  await assert.rejects(bill({ ...sale, quote: id, lines: [{ ...hour, vat: 5 }, travel, part] }), {
    status: 409,
  });
  const invoice = await bill({ ...sale, quote: id });
  assert.ok(invoice.number);
  await assert.rejects(bill({ ...sale, quote: id }), { status: 409 });
  const state = await request('state');
  assert.equal(state.docs.find((d) => d.id === id).bill, invoice.number);
  assert.equal(state.clients.find((c) => c.id === 'buyer').invoicedMargin, null);
  assert.ok(logs.some((a) => a[1] === 'commerce-planification'));
  s.db.prepare('DELETE FROM gestion_docs WHERE id=?').run(id);
  await assert.rejects(bill({ ...sale, job }), { status: 409 });
});
test('Devis expiré, purge à échéance même hors extension et maintien du devis classique', async (t) => {
  const { s, issue, accept, save } = setup(t);
  const id = await issue();
  const deadline = plus(quote.validUntil, 12);
  save('document', { ...quote, kind: 'devis', amount: 12, number: 'NORMAL', description: 'Simple' });
  s.db
    .prepare(`UPDATE gestion_docs SET data=json_set(data,'$.validUntil',?) WHERE id=?`)
    .run(plus(day, 0, -1), id);
  assert.deepEqual(
    gestion.published(s, 'site').map((d) => d.number),
    ['NORMAL'],
  );
  assert.throws(() => accept(id), { status: 409 });
  assert.throws(() => save('agreement', { id, proof: 'Pièce' }), { status: 409 });
  s.extensions = false;
  assert.equal(commerce.purge(s, plus(deadline, 0, -1)), 0);
  assert.equal(commerce.purge(s, deadline), 1);
  assert.equal(gestion.published(s, 'site')[0].number, 'NORMAL');
});
function contract(f) {
  const { id } = f.write('contracts', {
    clientId: 'site',
    start: first,
    end: plus(plus(first, 12), 0, -1),
    amount: 230.11,
    paid: false,
    automatic: false,
    number: 'ACCORD',
    visits: 2,
  });
  const base = {
    clientId: 'site',
    contractId: id,
    userId: 'tech',
    type: 'Maintenance',
    duration: 45,
    time: '08:00',
    date: day,
  };
  const done = f.write('jobs', { ...base, status: 'done', summary: 'Contrôle' }).id;
  f.write('jobs', { ...base, status: 'planned', date: plus(day, 0, 1) });
  return { id, done };
}
const price = (id) => ({ id, minutes: 60, drive: 30, hour: 20, km: 10, perKm: 0.5, parts: 5, extra: false });
test('Rentabilité multisite et prévisionnel, estimations explicites et répartition au centime', async (t) => {
  const f = setup(t);
  const { done } = contract(f);
  const state = () => f.request('state');
  assert.equal((await state()).clients[0].contractMargin, null);
  assert.equal(
    (await state()).months.reduce((n, m) => n + m.unknown, 0),
    1,
  );
  f.save('cost', price(done));
  const { clients, months } = await state();
  const c = clients.find((row) => row.id === 'buyer');
  assert.deepEqual([c.sites, c.work, c.travel, c.parts, c.contractMargin], [2, 2000, 1500, 500, 19011]);
  assert.equal(months.length, 12);
  assert.equal(
    months.reduce((n, m) => n + m.earned, 0),
    23011,
  );
  assert.equal(
    months.reduce((n, m) => n + m.costs, 0),
    4000,
  );
  assert.equal(
    months.reduce((n, m) => n + m.ends, 0),
    1,
  );
});
test('Prévisionnel : échu impayé et visites en retard en tête, au-delà de douze mois sans perte', async (t) => {
  const f = setup(t);
  contract(f);
  const job = (date) =>
    f.write('jobs', {
      clientId: 'site',
      userId: 'tech',
      type: 'Maintenance',
      duration: 45,
      time: '08:00',
      status: 'planned',
      date,
    });
  job(plus(first, -3));
  job(plus(first, 14));
  const horizon = plus(first, 12);
  f.write('contracts', {
    clientId: 'site',
    start: plus(first, 6),
    end: plus(plus(first, 18), 0, -1),
    amount: 120,
    paid: false,
    automatic: false,
    number: 'SUIVANT',
    visits: 1,
  });
  const insert = f.s.db.prepare(
    'INSERT INTO billing_docs (id,clientId,customerId,day,number,reference,data,pdf) VALUES (?,?,?,?,?,?,?,?)',
  );
  const invoice = (id, due, total) =>
    insert.run(
      id,
      'site',
      'buyer',
      day,
      id,
      null,
      JSON.stringify({ total, net: total, due }),
      Buffer.from('%PDF'),
    );
  invoice('FA-ECHUE', plus(first, -2), 1234);
  invoice('FA-LOINTAINE', plus(horizon, 1), 567);
  const { months, late, later } = await f.request('state');
  assert.equal(months.length, 12);
  assert.equal(months[0].month, first.slice(0, 7));
  assert.equal(late.receivable, 1234);
  assert.equal(late.unknown, 1);
  assert.equal(later.receivable, 567);
  assert.equal(later.unknown, 1);
  assert.equal(later.ends, 1);
  assert.equal(later.renewalBase, 12000);
  assert.equal(
    months.reduce((n, m) => n + m.receivable, 0),
    0,
  );
  assert.equal(
    months.reduce((n, m) => n + m.unknown, 0),
    1,
  );
  assert.equal(late.earned, 0);
  assert.equal(months.reduce((n, m) => n + m.earned, 0) + later.earned, 23011 + 12000);
  assert.ok(later.earned > 0);
});
test('Proposition de révision sur coûts réels, instantané périmé, accord obligatoire puis nouveau contrat', async (t) => {
  const f = setup(t);
  const { id, done } = contract(f);
  const input = { id, version: 1, increase: 10, target: 20, fixed: 12 };
  await assert.rejects(f.request('proposal', input), { status: 409 });
  f.save('cost', price(done));
  const p = await f.request('proposal', input);
  assert.deepEqual([p.budget, p.recommended], [10000, 12500]);
  const offer = {
    ...input,
    stamp: p.stamp,
    confirm: true,
    start: p.first,
    validUntil: plus(day, 1),
    amount: 125,
    terms: 'Contrôles prévus',
    number: 'NOUVEAU',
    shared: true,
  };
  f.save('cost', { ...price(done), parts: 7 });
  await assert.rejects(f.request('revise', offer), { status: 409 });
  f.save('cost', price(done));
  const doc = await f.request('revise', offer);
  assert.equal(f.s.list('contracts').length, 1);
  assert.throws(() => f.save('renew', doc), { status: 409 });
  f.accept(doc.id);
  f.save('renew', doc);
  const all = f.s.list('contracts');
  assert.equal(all.length, 2);
  assert.equal(all.find((c) => c.id === id).amount, 230.11);
  assert.equal(all.find((c) => c.id !== id).amount, 125);
});
test('Journal équilibré de ventes et trésorerie par période avec TVA, règlement, avoir et remboursement', async (t) => {
  const f = setup(t);
  f.s.update('customers', 'buyer', { name: '=1+1' });
  const invoice = await f.bill(sale);
  const payment = { id: invoice.id, amount: 10, date: day, method: 'Carte', balance: 15480 };
  await f.request('payment', payment, f.billing);
  await f.bill({ original: invoice.id, reason: 'Rectification' });
  await f.request('payment', { ...payment, balance: -1000 }, f.billing);
  const body = { accounts, from: day, to: day };
  await assert.rejects(f.request('ledger', { ...body, accounts: { ...accounts, vat: '512' } }), {
    status: 400,
  });
  const { csv, count } = await f.request('ledger', body);
  assert.equal(count, 10);
  assert.match(csv, /"'=1\+1"/);
  assert.match(csv, /Remboursement/);
  assert.match(csv, /Avoir sur/);
  assert.match(csv, /"445";"TVA"/);
  const rows = csv
    .trim()
    .split('\r\n')
    .slice(1)
    .map((l) =>
      l
        .split(';')
        .slice(-2)
        .map((n) => Number(n.replace(/"/g, '').replace(',', '.'))),
    );
  assert.equal(Math.round(rows.reduce((n, r) => n + r[0] - r[1], 0) * 100), 0);
  assert.equal((await f.request('ledger', { accounts, from: plus(day, 1), to: plus(day, 1) })).count, 0);
  assert.equal(f.logs[f.logs.length - 1][1], 'commerce-export');
});
test('Le passage quotidien dissocie les demandes disparues puis efface les documents expirés, extension arrêtée', async (t) => {
  const { s, issue, deps, source, request } = setup(t);
  const updated = Date.now();
  s.db
    .prepare(`INSERT INTO espace_requests VALUES ('support','site','Objet','Interne','new','',?,?)`)
    .run(updated, updated);
  const id = await issue({ ...quote, requestId: 'support', updated, lines: [{ ...hour, cost: null }] });
  assert.equal((await request('state')).docs[0].cost, null);
  s.db.exec('DELETE FROM espace_requests');
  s.extensions = false;
  const cleanup = require('../lib/conservation').conservation({ ...deps, schedule: false });
  t.after(() => cleanup.stop());
  cleanup.run();
  assert.equal(source().length, 1);
  assert.equal(source()[0].requestId, undefined);
  s.db.prepare("UPDATE gestion_docs SET data=json_set(data,'$.expires',?) WHERE id=?").run(day, id);
  cleanup.run();
  assert.equal(source().length, 0);
});
test('Le prix de stock est masqué pour une référence ambiguë, le modèle désactivé reste indisponible', async (t) => {
  const { s, request } = setup(t);
  s.insert('catalog', { name: 'Doublon', kind: 'Alarme', brand: 'Fictif', model: ' abc ' }, 'bis');
  assert.ok((await request('state')).catalog.every((v) => v.price === null && v.cost === null));
  s.insert(
    'catalog',
    { name: 'Masqué', kind: 'Alarme', brand: 'Fictif', model: 'Z', library: { active: false } },
    'inactif',
  );
  assert.equal((await request('state')).catalog.length, 2);
  await assert.rejects(request('preview', { ...quote, lines: [{ ...part, modelId: 'inactif' }] }), {
    status: 409,
  });
});
