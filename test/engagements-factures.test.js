// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { today } = require('../lib/business');
const { service } = require('../lib/facturation');

const { plus } = require('../lib/conservation');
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
  terms: 'Pas d’escompte. Pénalités de retard au taux de démonstration.',
};
async function setup(t) {
  const s = store(':memory:', require('../seed'));
  s.extensions = s.suite = true;
  t.after(() => s.db.close());
  const logs = [],
    security = { log: (...args) => logs.push(args) };
  const admin = s.get('users', 'u0');
  let user = admin;
  const [site, other] = s.list('clients');
  const route = service({ database: s, signedIn: () => user, security, demo: true });
  let clock = Date.parse(day + 'T09:00:00');
  const advance = (n) => (clock += n * 86400000);
  const accountRoute = require('../lib/engagements').service({
    database: s,
    signedIn: () => user,
    security,
    clock: () => clock,
  });
  const eng = (path, b) => call(path, b, true);
  const balances = async () => (await eng('state')).finance.balances;
  const as = (u) => (user = u);
  const call = async (path, b, accounts = false) => {
    const req = Readable.from(b ? [Buffer.from(JSON.stringify(b))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = b ? 'POST' : 'GET';
    let result;
    await (accounts ? accountRoute : route)(
      req,
      {
        writeHead(status) {
          assert.equal(status, 200);
        },
        end(v) {
          result = Buffer.isBuffer(v) ? v : JSON.parse(v);
        },
      },
      (accounts ? '/api/engagements/' : '/api/facturation/') + path,
    );
    return result;
  };
  const previous = (await call('state')).previous;
  await call('seller', { ...seller, previous });
  const input = {
    clientId: site.id,
    consumer: false,
    address: 'Site de démonstration',
    delivery: day,
    due: day,
    lines: [line],
  };
  const issue = async (b = input) =>
    call('issue', { ...(await call('preview', b)), confirm: true, input: b });
  return { eng, balances, advance, s, call, issue, input, as, site, other, logs, previous, admin, security };
}
const stage = (input, mode, approval, progress) => ({
  ...input,
  stage: { name: 'Lot fictif', mode, budget: 100, vat: 20, approval, progress },
});
const account = (b) => ({ billId: b.id, balance: b.balance, version: b.version, logId: b.logId });
test('F079 · acomptes successifs déduits une seule fois du solde', async (t) => {
  const { s, issue, input, call } = await setup(t);
  await issue(stage(input, 'Acompte', 'Accord A', 20));
  await issue(stage(input, 'Acompte', 'Accord B', 40));
  await assert.rejects(issue(stage(input, 'Acompte', 'Accord A', 50)), { status: 409 });
  const { id } = await issue(stage(input, 'Solde', 'Fin'));
  const bills = (await call('state')).bills;
  assert.equal(bills[0].net, 6000);
  assert.equal(
    bills.reduce((sum, b) => sum + b.total, 0),
    12000,
  );
  assert.ok((await call('pdf/' + id)).toString('ascii', 0, 5) === '%PDF-');
  await assert.rejects(issue(stage(input, 'Solde', 'Encore')), { status: 409 });
  s.suite = false;
  await assert.rejects(issue({ original: bills[1].id, reason: 'Essai' }), { status: 409 });
});
test('F080 · contrôle du cumul approuvé et des arrondis de TVA', async (t) => {
  const { issue, input, call } = await setup(t);
  await issue(stage(input, 'Situation', 'A', 12.23));
  await assert.rejects(issue(stage(input, 'Situation', 'B', 10)), { status: 409 });
  await assert.rejects(issue(stage(input, 'Situation', 'C', 120)), { status: 409 });
  await issue(stage(input, 'Situation', 'D', 80.91));
  await issue(stage(input, 'Solde', 'E'));
  const bills = (await call('state')).bills;
  assert.equal(bills[0].stage.before, 8091);
  assert.equal(
    bills.reduce((n, b) => n + b.tax, 0),
    2000,
  );
});
test('F081 · avoir par quantité puis annulation limitée au reliquat même après désactivation', async (t) => {
  const { s, issue, call } = await setup(t);
  const { id } = await issue();
  const partial = (qty) =>
    issue({ original: id, reason: 'Correction fictive', corrections: [{ index: 0, qty }] });
  await partial(15);
  assert.equal((await call('state')).bills.find((b) => b.id === id).balance, 4320);
  await assert.rejects(partial(31), { status: 409 });
  s.suite = false;
  await assert.rejects(partial(1), { status: 403 });
  await issue({ original: id, reason: 'Annulation du reliquat' });
  const bills = (await call('state')).bills;
  assert.equal(
    bills.reduce((n, b) => n + b.total, 0),
    0,
  );
  assert.equal(bills.find((b) => b.id === id).balance, 0);
  await assert.rejects(issue({ original: id, reason: 'Annulation en double' }), { status: 409 });
});
test('F082 · échéancier et paiement anticipé affecté par ordre chronologique', async (t) => {
  const { issue, call, eng, balances } = await setup(t);
  const { id } = await issue();
  const input = account((await balances())[0]);
  const parts = [
    { date: day, cents: 1000 },
    { date: plus(day, 2), cents: 5480 },
  ];
  await eng('fractionner', { ...input, parts });
  await assert.rejects(eng('fractionner', { ...input, parts }), { status: 409 });
  await call('payment', { id, balance: 6480, amount: 20, date: day, method: 'Carte' });
  assert.deepEqual(
    (await balances())[0].parts.map((p) => p.remaining),
    [0, 4480],
  );
});
test('F083 · relance graduée, historique, litige et paiement complet', async (t) => {
  const { issue, eng, call, balances, advance } = await setup(t);
  const { id } = await issue();
  const row = async () => (await balances())[0];
  assert.equal((await row()).level, 0);
  advance(2);
  assert.equal((await row()).level, 1);
  await eng('relance', { ...account(await row()), confirm: true, level: 1, channel: 'Courrier' });
  assert.equal((await row()).level, 0);
  advance(14);
  assert.equal((await row()).level, 2);
  await eng('litige', { ...account(await row()), reason: 'Vérification fictive' });
  assert.equal((await row()).level, 0);
  await assert.rejects(
    eng('relance', { ...account(await row()), confirm: true, level: 2, channel: 'Courrier' }),
    { status: 409 },
  );
  await call('payment', { id, balance: 6480, amount: 64.8, date: day, method: 'Carte' });
  assert.deepEqual(await balances(), []);
});
test('F084 · relevé importé deux fois avec deux factures de même montant', async (t) => {
  const { eng, issue, balances } = await setup(t);
  const { id } = await issue();
  await issue();
  const rows = [
    { operation: 'FICTIF1', date: day, amount: 64.8 },
    { operation: 'FICTIF2', date: day, amount: 100 },
  ];
  const preview = await eng('releve', { rows });
  assert.equal(preview.length, 1);
  assert.equal(preview[0].matches.length, 2);
  const body = { rows, decisions: [{ operation: 'FICTIF1', billId: id }], confirm: true };
  await eng('rapprocher', body);
  assert.deepEqual(await eng('releve', { rows }), []);
  await assert.rejects(eng('rapprocher', body), { status: 409 });
  assert.equal((await balances()).length, 1);
});
test('F085 · exclusions justifiées, réversibles et contrôle du lien avec la facture', async (t) => {
  const { eng, issue, input } = await setup(t);
  const jobId = 'j001';
  const row = async () => (await eng('state')).finance.uncharged.find((x) => x.jobId === jobId);
  assert.ok((await row()).contract);
  await eng('exclure', { jobId, reason: 'Forfait vérifié' });
  const { id, version, reason } = (await row()).exclusion;
  assert.equal(reason, 'Forfait vérifié');
  await eng('retablir', { jobId, id, version });
  assert.equal((await row()).exclusion, undefined);
  await issue({ ...input, job: jobId, clientId: 'c0' });
  assert.equal(await row(), undefined);
});
