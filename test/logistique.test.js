// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { service, shortages } = require('../lib/logistique');
const { store } = require('../lib/store');
const stocks = require('../lib/stocks');
const d = '2032-01-31',
  later = '2032-02-20';
const power = [
  { kind: 'pile', ref: 'P1', qty: 5, months: 0, replacementMonths: 12, source: 'Exemple fictif' },
];
const job = {
  clientId: 'site',
  date: later,
  time: '09:00',
  duration: 60,
  type: 'Maintenance',
  status: 'planned',
  userId: 'interne',
  lines: [],
};
const order = { supplier: 'Fourniture test', expected: later, lines: [{ itemId: 'p1', qty: 7 }] };
function setup(t, options = {}) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  for (const id of ['responsable', 'interne', 'externe'])
    s.insert('users', { name: id, role: id === 'responsable' ? 'admin' : 'tech', active: true }, id);
  s.insert('customers', { name: 'Compte test' }, 'compte');
  s.insert('clients', { name: 'Site test', customerId: 'compte' }, 'site');
  s.insert(
    'equipment',
    {
      clientId: 'site',
      brand: 'Marque test',
      model: 'D1',
      serial: 'SERIE-TEST',
      power,
      installed: '2031-02-20',
    },
    'e1',
  );
  s.insert('jobs', job, 'j1');
  s.insert('jobs', { ...job, date: '2032-02-22' }, 'j2');
  const log = [];
  let account = 'responsable';
  const ctx = {
    database: s,
    day: () => d,
    security: { log: (...x) => log.push(x) },
    signedIn: () => s.get('users', account),
    ...options,
  };
  const route = service(ctx),
    stockRoute = stocks.service(ctx);
  s.db.exec(`INSERT INTO stock_items VALUES('p1','pile','P1','pile:P1','Fourniture test','PT',250,400,0,2,0);
 INSERT INTO stock_items VALUES('d1','piece','D1','piece:D1','Fourniture test','DT',9500,NULL,12,0,0);
 INSERT INTO stock_balances VALUES('depot','p1',NULL,2);
 INSERT INTO stock_balances VALUES('fourgon','p1','interne',1);`);
  async function request(name, body) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = body ? 'POST' : 'GET';
    let data;
    const res = {
      writeHead(status) {
        assert.equal(status, 200);
      },
      end(v) {
        data = JSON.parse(v);
      },
    };
    if (name === 'guarantees') await stockRoute(req, res, '/api/stocks/guarantees');
    else await route(req, res, '/api/logistique/' + name);
    return data;
  }
  const state = (n = 30) => request('state/' + n);
  const post = async (name, b) => request(name, { horizon: 30, version: (await state()).version, ...b });
  return {
    s,
    log,
    request,
    state,
    post,
    as: (x) => {
      account = x;
    },
  };
}
test('Logistique réservée au responsable et vérification de la session après lecture', async (t) => {
  const { as, state, request } = setup(t);
  as('interne');
  await assert.rejects(state(), { status: 403 });
  await assert.rejects(request('achat-commande', order), { status: 403 });
  as('responsable');
  const posted = request('achat-commande', order);
  as('interne');
  await assert.rejects(posted, { status: 403 });
  await assert.rejects(setup(t, { suspended: true }).state(), { status: 403 });
});
test('Proposition sur 30 jours, seuil dépôt, date fabricant, véhicule et réservation déduits une seule fois', async (t) => {
  const { s, state } = setup(t);
  const get = async (n) => (await state(n)).forecast.list.find((x) => x.itemId === 'p1');
  assert.equal((await get()).qty, 5);
  assert.equal((await get(15)).qty, 1);
  s.db.exec("INSERT INTO stock_reservations VALUES('r1','j1','p1',2)");
  assert.equal((await get()).qty, 5);
  s.set('contraintes.v1.site.site', JSON.stringify({ parts: [{ ref: 'D1', qty: 2 }] }));
  assert.equal((await state()).forecast.list.find((x) => x.itemId === 'd1').qty, 5);
  assert.ok(Array.isArray(shortages(s)));
  await assert.rejects(state(91), { status: 400 });
});
test('Commande calculée côté serveur, regroupement fournisseur, prix figé, refus du rejeu et annulation', async (t) => {
  const { s, state, post, log } = setup(t);
  await assert.rejects(post('achat-commande', { ...order, supplier: 'Autre' }), { status: 400 });
  await assert.rejects(post('achat-commande', { ...order, lines: [...order.lines, ...order.lines] }), {
    status: 400,
  });
  const version = (await state()).version;
  const { id } = await post('achat-commande', order);
  assert.equal(log[0][1], 'achat-commande');
  await assert.rejects(post('achat-commande', { ...order, version }), { status: 409 });
  s.db.exec("UPDATE stock_items SET cost=260 WHERE id='p1'");
  assert.equal((await state()).orders[0].lines[0].cost, 250);
  assert.ok(!(await state()).forecast.list.some((i) => i.itemId === 'p1'));
  await post('achat-annulation', { id, reason: 'Reliquat abandonné' });
  assert.ok((await state()).forecast.list.some((i) => i.itemId === 'p1'));
  await assert.rejects(post('achat-annulation', { id, reason: 'Bis' }), { status: 409 });
});
test('Réceptions successives au dépôt, absence de doublon et de mouvement en excès, lot cumulé', async (t) => {
  const { s, state, post } = setup(t);
  const { id } = await post('achat-commande', order);
  const part = { id, itemId: 'p1', qty: 3, date: d, lot: 'LOT-T', voucher: 'BL-X' };
  await post('achat-reception', part);
  await assert.rejects(post('achat-reception', part), { status: 409 });
  await assert.rejects(post('achat-reception', { ...part, voucher: 'BL-Y', qty: 5 }), { status: 409 });
  await post('achat-reception', { ...part, voucher: 'BL-Y', qty: 4 });
  const data = await state();
  assert.equal(data.lots[0].qty, 7);
  assert.equal(data.orders[0].lines[0].received, 7);
  assert.equal(data.items.find((i) => i.id === 'p1').free, 9);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM stock_movements WHERE action='entree'").get().n, 2);
  assert.equal(data.receipts.length, 2);
  await assert.rejects(post('achat-annulation', { id, reason: 'Terminé' }), { status: 409 });
});
test('L’annulation transactionnelle d’une réception protège commande, quantité, lot et historique', async (t) => {
  const { s, state, post } = setup(t);
  const { id } = await post('achat-commande', order);
  const before = await state();
  s.db.exec(
    `CREATE TRIGGER refus BEFORE INSERT ON extension_records WHEN NEW.kind='receipt' BEGIN SELECT RAISE(ABORT,'Blocage test'); END;`,
  );
  await assert.rejects(
    post('achat-reception', { id, itemId: 'p1', qty: 3, date: d, lot: 'LOT', voucher: 'BL' }),
    /Blocage test/,
  );
  assert.deepEqual(await state(), before);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM stock_movements').get().n, 0);
});
test('Traçabilité d’un lot antérieur sans double entrée, rappel et vérification de la pose', async (t) => {
  const { state, post, s } = setup(t);
  const { id } = await post('lot-creation', { itemId: 'p1', code: 'LOT', qty: 4, date: d });
  assert.equal((await state()).items.find((i) => i.id === 'p1').free, 2);
  const link = { id, equipmentId: 'e1', date: d, qty: 3 };
  await assert.rejects(post('lot-pose', { ...link, qty: 5 }), { status: 409 });
  const trace = await post('lot-pose', link);
  await post('lot-rappel', { id, reason: 'Écart sur la durée' });
  await assert.rejects(post('lot-pose', { ...link, qty: 1 }), { status: 409 });
  await post('lot-verification', { id: trace.id, result: 'Remplacement réalisé' });
  assert.equal((await state()).traces[0].checked, d);
  assert.equal((await state()).lots[0].used, 3);
  s.update('clients', 'site', { ...s.get('clients', 'site'), archivedOn: d });
  assert.equal((await state()).traces.length, 0);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM extension_records WHERE kind='trace'").get().n, 0);
});
test('Flotte, association unique, kilométrage croissant, dépenses, échéances et retrait', async (t) => {
  const { state, post } = setup(t);
  const b = {
    label: 'Fourgon',
    plate: 'TEST-01',
    km: 1200,
    dueKm: 1800,
    inspection: later,
    userId: 'interne',
  };
  const { id } = await post('flotte-vehicule', b);
  await assert.rejects(post('flotte-vehicule', { ...b, plate: 'TEST-02' }), { status: 409 });
  await assert.rejects(post('flotte-releve', { id, date: d, type: 'Relevé', km: 900, cost: 0 }), {
    status: 400,
  });
  await post('flotte-releve', { id, date: d, type: 'Entretien', km: 1800, cost: 13000, dueKm: 2800 });
  await post('flotte-releve', {
    id,
    date: d,
    type: 'Contrôle technique',
    km: 1850,
    cost: 4500,
    inspection: '2035-02-15',
  });
  const data = await state();
  assert.equal(data.fleet.length, 1);
  assert.equal(data.fleet[0].km, 1850);
  assert.equal(data.fleet[0].dueKm, 2800);
  assert.equal(data.fleet[0].inspection, '2035-02-15');
  assert.equal(
    data.events.reduce((total, x) => total + x.cost, 0),
    17500,
  );
  await post('flotte-retrait', { id });
  assert.deepEqual((await state()).drivers, []);
  await assert.rejects(post('flotte-releve', { id, date: d, type: 'Relevé', km: 1900, cost: 0 }), {
    status: 409,
  });
});
test('Garantie par série et facture attachée à la réception, calcul calendaire et retour SAV unique', async (t) => {
  const { s, request, state, post } = setup(t);
  const o = await post('achat-commande', { ...order, lines: [{ itemId: 'd1', qty: 1 }] });
  const { id: receiptId } = await post('achat-reception', {
    id: o.id,
    date: d,
    itemId: 'd1',
    qty: 1,
    invoice: 'TEST-10',
    voucher: 'BL-D',
  });
  const b = {
    equipmentId: 'e1',
    date: d,
    months: 1,
    supplier: order.supplier,
    invoice: 'TEST-10',
    receiptId,
  };
  await assert.rejects(post('garantie-enregistrement', { ...b, invoice: 'Autre' }), { status: 409 });
  const { id } = await post('garantie-enregistrement', b);
  assert.equal((await state()).warranties[0].until, '2032-02-29');
  await assert.rejects(post('garantie-enregistrement', b), { status: 409 });
  s.update('equipment', 'e1', { ...s.get('equipment', 'e1'), retiredOn: d });
  const { token } = (await request('guarantees')).rows[0];
  const back = { id, token, condition: 'defect', confirm: true, rma: 'RMA-test' };
  await post('garantie-retour', back);
  await assert.rejects(post('garantie-retour', back), { status: 409 });
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM stock_returns').get().n, 1);
});
test('Sous-traitance sur une mission temporaire, validation des documents et du rapport avant décision', async (t) => {
  const { s, state, post } = setup(t);
  const b = {
    jobId: 'j1',
    userId: 'externe',
    firm: 'Entreprise fictive',
    insurance: 'Attestation test',
    contract: 'Contrat test',
    validThrough: later,
    cost: 7200,
    confirm: true,
  };
  await assert.rejects(post('prestataire-mission', b), { status: 409 });
  s.set('mission.externe.externe', JSON.stringify({ from: d, to: later }));
  await assert.rejects(post('prestataire-mission', { ...b, validThrough: d }), { status: 409 });
  await assert.rejects(post('prestataire-mission', { ...b, jobId: 'j2' }), { status: 409 });
  const { id } = await post('prestataire-mission', b);
  assert.equal(s.get('jobs', 'j1').userId, 'externe');
  const decision = { id, status: 'approved', result: 'Intervention vérifiée' };
  await assert.rejects(post('prestataire-decision', decision), { status: 409 });
  s.update('jobs', 'j1', { ...s.get('jobs', 'j1'), status: 'done' });
  await post('prestataire-decision', decision);
  assert.equal((await state()).missions[0].status, 'approved');
  await assert.rejects(post('prestataire-decision', decision), { status: 409 });
});
test('L’association au conducteur est retirée immédiatement à la désactivation ou la suppression', async (t) => {
  const { s, state, post } = setup(t);
  const b = { label: 'Fourgon', plate: 'TEST-03', km: 0, dueKm: 500, inspection: later, userId: 'interne' };
  const { id } = await post('flotte-vehicule', b);
  assert.equal((await state()).drivers.length, 1);
  s.update('users', 'interne', { ...s.get('users', 'interne'), active: false });
  assert.deepEqual((await state()).drivers, []);
  await post('flotte-vehicule', { ...b, id, userId: 'externe' });
  s.remove('users', 'externe');
  assert.deepEqual((await state()).drivers, []);
  assert.equal((await state()).fleet.length, 1);
});
test('Un bon en retard est signalé, une échéance hors période ne masque pas un manque', async (t) => {
  const { s, state, post } = setup(t);
  await post('achat-commande', { ...order, expected: '2032-04-02' });
  const f = (await state()).forecast;
  assert.equal(f.list.find((x) => x.itemId === 'p1').qty, 5);
  assert.match(f.warnings.join(' '), /après la période/);
  const route = service({
    database: s,
    day: () => '2032-04-03',
    signedIn: () => s.get('users', 'responsable'),
  });
  await route(
    { method: 'GET' },
    {
      writeHead(status) {
        assert.equal(status, 200);
      },
      end(v) {
        assert.match(JSON.parse(v).forecast.warnings.join(' '), /retard/);
      },
    },
    '/api/logistique/state/30',
  );
});
