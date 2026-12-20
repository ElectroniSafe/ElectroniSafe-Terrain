// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const stocks = require('../lib/stocks');
const date = '2030-02-28';
const pile = { kind: 'pile', ref: 'P1', qty: 3, months: 1 };
const battery = { kind: 'batterie', ref: 'B1', qty: 1, months: 12 };
const job = {
  clientId: 's1',
  date,
  userId: 't1',
  time: '09:00',
  type: 'Maintenance',
  status: 'planned',
  lines: [],
};
function fixture(t, day) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  for (const id of ['admin', 't1', 't2'])
    s.insert('users', { active: true, role: id === 'admin' ? 'admin' : 'tech' }, id);
  const customerId = s.insert('customers', { name: 'Entreprise test' });
  s.insert('clients', { customerId, name: 'Site test' }, 's1');
  s.insert(
    'equipment',
    {
      clientId: 's1',
      name: 'Détecteur',
      location: 'Hall',
      battery: '2030-01-31',
      accumulator: '2029-03-01',
      power: [pile, battery],
    },
    'e1',
  );
  s.insert('jobs', job, 'j1');
  s.insert('jobs', { ...job, userId: 't2' }, 'j2');
  const log = [];
  const route = stocks.service({
    database: s,
    day,
    signedIn: (req) => s.get('users', req.actor),
    security: { log: (...args) => log.push(args) },
  });
  async function request(actor, path, body) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = body ? 'POST' : 'GET';
    req.actor = actor;
    let output;
    const res = {
      writeHead(status) {
        assert.equal(status, 200);
      },
      end(v) {
        output = JSON.parse(v);
      },
    };
    await route(req, res, '/api/stocks/' + path);
    return output;
  }
  const get = (actor = 'admin', userId = 't1', day = date) => request(actor, `state/${userId}/${day}`);
  const post = async (path, body, actor = 'admin', userId = 't1') =>
    request(actor, path, { version: (await get(actor, userId)).version, date, userId, ...body });
  const item = async (fields = {}) => (await post('reference', { kind: 'pile', ref: 'P1', ...fields })).id;
  const move = (itemId, action, qty, userId) => post('move', { itemId, action, qty }, 'admin', userId);
  const reserve = (itemId, qty, other = false) =>
    post('reserve', { itemId, jobId: other ? 'j2' : 'j1', qty }, 'admin', other ? 't2' : 't1');
  const confirm = (lines, fields = {}) => post('confirm', { lines, ...fields }, 't1');
  function finish(lines) {
    const done = { ...job, status: 'done', lines };
    s.atomic(() => {
      stocks.close(s, done, 'j1');
      s.update('jobs', 'j1', done);
    });
  }
  return { s, get, post, item, move, reserve, confirm, finish, log, request };
}
test('Référence fournisseur, seuils, tarifs, unicité et accès limités au véhicule', async (t) => {
  const { s, get, post, item, move, request, log } = fixture(t);
  const id = await item({
    supplier: 'Fournisseur test',
    supplierRef: 'SUP-1',
    warranty: 36,
    cost: 172,
    sale: 350,
    minDepot: 3,
    minVan: 2,
  });
  await move(id, 'entree', 12);
  await move(id, 'transfert', 3);
  const state = await get();
  assert.equal(state.items[0].cost, 172);
  assert.equal(state.items[0].warranty, 36);
  assert.equal(state.items[0].free, 9);
  assert.equal(state.items[0].van, 3);
  assert.deepEqual(state.alerts.map((a) => a.userId).sort(), ['admin', 't2']);
  assert.deepEqual(stocks.availability(s, 't1'), [{ kind: 'pile', ref: 'P1', qty: 3 }]);
  await assert.rejects(item({ ref: ' p1 ' }), { status: 409 });
  await assert.rejects(item({ id, ref: 'P2' }), { status: 409 });
  await assert.rejects(item({ id, cost: -1 }), { status: 400 });
  await assert.rejects(item({ id, cost: 1.5 }), { status: 400 });
  for (const type of ['reference', 'move', 'reserve'])
    await assert.rejects(request('t1', type, {}), { status: 403 });
  await assert.rejects(get('t1', 't2'), { status: 403 });
  await assert.rejects(post('confirm', { lines: [] }), { status: 403 });
  const tech = await get('t1');
  assert.doesNotMatch(
    JSON.stringify(tech),
    /cost|sale|supplier|warranty|SUP-1|Fournisseur|movements|alerts|t2/,
  );
  assert.equal(tech.vehicle[0].qty, 3);
  assert.deepEqual(
    log.map(([, a]) => a),
    ['stock-reference', 'stock-entree', 'stock-transfert'],
  );
});
test('Les réservations ne sont pas disponibles pour les autres véhicules et les retours ne créent pas de stock', async (t) => {
  const { item, move, reserve, get, post } = fixture(t);
  const id = await item();
  await move(id, 'entree', 10);
  await reserve(id, 6, true);
  assert.equal((await get()).items[0].free, 4);
  await assert.rejects(reserve(id, 5), { status: 409 });
  await assert.rejects(move(id, 'transfert', 5), { status: 409 });
  await assert.rejects(move(id, 'sortie', 5), { status: 409 });
  await assert.rejects(move(id, 'retour', 1), { status: 409 });
  await assert.rejects(move(id, 'entree', 0), { status: 400 });
  await assert.rejects(post('reserve', { itemId: id, qty: 1, jobId: 'j2' }), { status: 409 });
  await move(id, 'transfert', 4);
  await move(id, 'retour', 1);
  await move(id, 'sortie', 1);
  const row = (await get()).items[0];
  assert.deepEqual([row.depot, row.van, row.free], [6, 3, 0]);
  await reserve(id, 0, true);
  assert.equal((await get()).items[0].free, 6);
});
test('Échéance en fin de mois, dernière date par référence, visite en doublon, appareils retirés et installations', async (t) => {
  const { get, s } = fixture(t);
  const first = (await get('t1')).list;
  assert.equal(first.length, 1);
  assert.equal(first[0].target, 3);
  assert.equal(first[0].details[0].due, date);
  assert.equal(first[0].itemId, '');
  s.insert('jobs', { ...job, time: '15:45' }, 'again');
  s.insert('equipment', { clientId: 's1', retiredOn: '2029-01-02', power: [pile] }, 'retired');
  s.insert('equipment', { clientId: 's1', archivedOn: '2029-01-02', power: [pile] }, 'archived');
  s.insert('equipment', { clientId: 's1', power: [{ ...battery, months: 0 }] }, 'new');
  const device = s.get('equipment', 'e1');
  s.update('equipment', 'e1', { ...device, power: [pile, { ...pile, ref: 'P2' }], battery: '2030-02-25' });
  s.insert('jobs', {
    ...job,
    date: '2030-02-25',
    status: 'done',
    lines: [{ equipmentId: 'e1', changes: [{ ...pile, ref: 'P2' }] }],
  });
  const next = (await get('t1')).list;
  assert.deepEqual(next.map((r) => [r.ref, r.target]).sort(), [
    ['B1', 1],
    ['P1', 3],
  ]);
  assert.equal(next.find((r) => r.ref === 'P1').details[0].due, '');
  s.update('jobs', 'j1', { ...job, type: 'Installation' });
  s.remove('jobs', 'again');
  assert.deepEqual((await get()).list, []);
});
test('Chargement personnel plafonné aux besoins, manque au dépôt, écarts, réservation et double confirmation', async (t) => {
  const { item, move, reserve, get, confirm, log } = fixture(t);
  const id = await item();
  await move(id, 'entree', 6);
  await reserve(id, 4, true);
  await reserve(id, 1);
  const plan = await get('t1');
  assert.deepEqual([plan.list[0].target, plan.list[0].take, plan.list[0].short], [3, 2, 1]);
  await assert.rejects(confirm([{ itemId: id, qty: 3 }]), { status: 400 });
  await assert.rejects(confirm([]), { status: 400 });
  await assert.rejects(confirm([{ itemId: 'absent', qty: 1 }]), { status: 400 });
  await confirm([{ itemId: id, qty: 1 }]);
  await assert.rejects(confirm([{ itemId: id, qty: 1 }], { version: plan.version }), { status: 409 });
  const state = await get();
  assert.deepEqual([state.items[0].depot, state.items[0].van, state.items[0].reserved], [5, 1, 4]);
  assert.equal(state.confirmed.lines[0].delta, -2);
  assert.equal(log.at(-1)[1], 'stock-chargement');
  await reserve(id, 0, true);
  await assert.rejects(confirm([{ itemId: id, qty: 3 }]), { status: 400 });
  await confirm([{ itemId: id, qty: 2 }]);
  assert.equal((await get()).confirmed.lines[0].delta, 0);
});
test('Toutes les lignes de chargement sont atomiques et chaque réservation complète le besoin de la visite', async (t) => {
  const { item, move, reserve, get, confirm } = fixture(t);
  const x = await item(),
    y = await item({ kind: 'piece', ref: 'M1' });
  for (const id of [x, y]) await move(id, 'entree', 10);
  await reserve(x, 5);
  await reserve(y, 1);
  assert.deepEqual(
    (await get()).list.map((r) => r.target),
    [5, 1],
  );
  await assert.rejects(
    confirm([
      { itemId: x, qty: 5 },
      { itemId: x, qty: 5 },
    ]),
    { status: 400 },
  );
  const state = await get();
  assert.equal(state.reservations.length, 2);
  assert.equal(state.items[0].depot, 10);
  assert.equal(state.vehicle.length, 0);
});
test('Clôture réelle avec écart, prix figé, références non suivies, installation et remplacement', async (t) => {
  const { s, item, move, get, finish } = fixture(t);
  const id = await item({ cost: 170 });
  await move(id, 'entree', 2);
  await move(id, 'transfert', 1);
  await item({ kind: 'piece', ref: 'Modèle 1', cost: 5500 });
  await item({ kind: 'batterie', ref: 'B1' });
  s.insert('equipment', { clientId: 's1', model: 'Modèle 1' }, 'added');
  stocks.installed(s, 'j1', 'added');
  const changes = [{ ...pile, ref: 'p1' }, battery, { ...pile, ref: 'inconnue', qty: 4 }];
  const lines = [{ equipmentId: 'e1', changes, replacement: { next: { model: 'modèle 1' } } }];
  finish(lines);
  assert.deepEqual(stocks.costs(s, 'j1'), { cents: 11510, unknown: 5 });
  const state = await get();
  assert.equal(state.items.find((i) => i.id === id).van, -2);
  assert.equal(state.items.find((i) => i.kind === 'piece').van, -2);
  assert.equal(state.alerts.length, 3);
  assert.deepEqual(stocks.availability(s, 't1'), []);
  await item({ id, cost: 300 });
  assert.deepEqual(stocks.costs(s, 'j1'), { cents: 11510, unknown: 5 });
  assert.throws(() => finish(lines), { status: 409 });
  s.update('jobs', 'j1', { ...job, status: 'done', archivedOn: date });
  assert.deepEqual(stocks.costs(s, 'j1'), { cents: 0, unknown: 0 });
  assert.equal(s.db.prepare('SELECT count(*) n FROM stock_movements WHERE jobId=?').get('j1').n, 0);
});
test('Une clôture annulée laisse stock, réservations, coûts et chargement inchangés', async (t) => {
  const { s, item, move, reserve, get } = fixture(t);
  const id = await item();
  await move(id, 'entree', 10);
  await reserve(id, 2);
  const before = await get();
  assert.throws(
    () =>
      s.atomic(() => {
        stocks.close(s, { ...job, status: 'done', lines: [{ changes: [pile] }] }, 'j1');
        throw Error('annulation');
      }),
    /annulation/,
  );
  assert.deepEqual(await get(), before);
  assert.deepEqual(stocks.costs(s, 'j1'), { cents: 0, unknown: 0 });
});
test('Les disponibilités suivent une réaffectation, une désactivation et une suppression de véhicule', async (t) => {
  const { s, item, move, reserve, get, confirm } = fixture(t);
  const id = await item();
  await move(id, 'entree', 14);
  await reserve(id, 4);
  s.update('jobs', 'j1', { ...job, userId: 't2' });
  assert.equal((await get()).items[0].reserved, 0);
  s.update('jobs', 'j1', job);
  await confirm([{ itemId: id, qty: 2 }]);
  s.update('jobs', 'j1', { ...job, date: '2030-03-01' });
  assert.equal((await get()).confirmed, null);
  s.update('users', 't1', { active: false, role: 'tech' });
  assert.equal((await get('admin', 't2')).items[0].depot, 14);
  await move(id, 'transfert', 5, 't2');
  s.remove('jobs', 'j2');
  s.remove('users', 't2');
  assert.equal((await get('admin', 'admin')).items[0].depot, 14);
  assert.deepEqual(s.db.prepare('PRAGMA foreign_key_check').all(), []);
});
test('Archivage du site et effacement de la visite suppriment les liens sans inventer de retour', async (t) => {
  const { s, item, move, reserve, confirm, get } = fixture(t);
  const id = await item();
  await move(id, 'entree', 6);
  await confirm([{ itemId: id, qty: 3 }]);
  await reserve(id, 1, true);
  stocks.installed(s, 'j1', 'e1');
  s.update('clients', 's1', { ...s.get('clients', 's1'), archivedOn: date });
  for (const table of ['stock_reservations', 'stock_loads', 'stock_installations'])
    assert.equal(s.db.prepare('SELECT count(*) n FROM ' + table).get().n, 0);
  assert.equal((await get()).items[0].van, 3);
});
test('Clôture et création dans la même transaction, historique antérieur sans revalorisation', async (t) => {
  const { s, item } = fixture(t);
  await item({ cost: 27 });
  const record = { ...job, status: 'done', lines: [{ equipmentId: 'e1', changes: [pile] }] };
  s.atomic(() => {
    stocks.close(s, record, 'new');
    s.insert('jobs', record, 'new');
  });
  assert.deepEqual(stocks.costs(s, 'new'), { cents: 81, unknown: 0 });
  s.insert('jobs', { ...record, lines: [...record.lines, { battery: true }] }, 'legacy');
  assert.deepEqual(stocks.costs(s, 'legacy'), { cents: 0, unknown: 4 });
  s.remove('jobs', 'new');
  assert.deepEqual(stocks.costs(s, 'new'), { cents: 0, unknown: 0 });
  assert.deepEqual(s.db.prepare('PRAGMA foreign_key_check').all(), []);
});
test('Une annulation de réservation et un changement de tournée invalident les actions périmées', async (t) => {
  const { s, get, item, move, reserve, confirm, post } = fixture(t);
  const id = await item();
  await move(id, 'entree', 10);
  await reserve(id, 6);
  const tech = await get('t1');
  const admin = await get();
  await reserve(id, 0);
  await assert.rejects(confirm([{ itemId: id, qty: 2 }], { version: tech.version }), { status: 409 });
  await assert.rejects(post('move', { itemId: id, action: 'sortie', qty: 1, version: admin.version }), {
    status: 409,
  });
  const before = await get('t1');
  s.update('jobs', 'j1', { ...job, userId: 't2' });
  await assert.rejects(confirm([{ itemId: id, qty: 1 }], { version: before.version }), { status: 409 });
  assert.deepEqual((await get()).vehicle, []);
});
test('Parcours métier de pose et clôture, sans montant dans les données du rapport', async (t) => {
  const { s, item, get } = fixture(t);
  const { mutate } = require('../lib/business');
  const actor = s.get('users', 'admin');
  await item({ kind: 'piece', ref: 'M1', cost: 700 });
  await item({ cost: 150 });
  s.update('jobs', 'j1', {
    ...job,
    date: '2020-04-04',
    status: 'active',
    duration: 60,
    contractId: '',
    hourlyRate: 0,
  });
  s.atomic(() =>
    mutate(s, actor, 'equipment', 'POST', null, {
      clientId: 's1',
      name: 'Élément test',
      kind: 'Alarme',
      model: 'M1',
      installJobId: 'j1',
    }),
  );
  const visit = s.get('jobs', 'j1');
  assert.equal(visit.lines.length, 1);
  visit.lines.push({ equipmentId: 'e1', changes: [pile] });
  s.atomic(() =>
    mutate(s, actor, 'jobs', 'PUT', visit.id, {
      ...visit,
      status: 'done',
      summary: 'Pose et changement de piles',
    }),
  );
  assert.deepEqual(stocks.costs(s, 'j1'), { cents: 1150, unknown: 0 });
  assert.doesNotMatch(JSON.stringify(s.get('jobs', 'j1')), /stock_usage|1150|supplier|warranty|cost/);
  assert.equal((await get()).vehicle.length, 2);
});
test('Historique fournisseur et tarifs horodatés, seuil exclu, reprise de tarifs sans date inventée', async (t) => {
  let day = '2028-01-31';
  const { s, item, request, get } = fixture(t, () => day);
  const fields = { supplier: 'Fournisseur A', supplierRef: 'R1', cost: 120, sale: 180, warranty: 12 };
  const id = await item(fields);
  const history = async () => (await request('admin', 'terms/' + id)).entries;
  assert.equal((await history()).length, 1);
  await item({ ...fields, id, minDepot: 15 });
  assert.equal((await history()).length, 1);
  day = '2028-02-01';
  await item({ ...fields, id, cost: 130 });
  day = '2028-02-02';
  await item({ ...fields, id, cost: 130, supplier: 'Fournisseur B' });
  const entries = await history();
  assert.deepEqual(
    entries.map((row) => [row.supplier, row.cost, row.day]),
    [
      ['Fournisseur B', 130, '2028-02-02'],
      ['Fournisseur A', 130, '2028-02-01'],
      ['Fournisseur A', 120, '2028-01-31'],
    ],
  );
  assert.equal(
    entries.every((row) => Number.isFinite(Date.parse(row.at))),
    true,
  );
  await assert.rejects(request('t1', 'terms/' + id), { status: 403 });
  await assert.rejects(request('admin', 'terms/missing'), { status: 404 });
  assert.doesNotMatch(JSON.stringify(await get('t1')), /Fournisseur A|Fournisseur B|supplier|warranty/);
  s.db.exec('DROP TABLE stock_terms');
  stocks.service({ database: s });
  stocks.service({ database: s });
  assert.deepEqual(await history(), [
    { ...fields, cost: 130, supplier: 'Fournisseur B', at: null, day: null },
  ]);
});
test('Garantie sur le tarif à la pose, fin de mois, estimation incertaine et contrôles d’accès', async (t) => {
  let day = '2028-01-01';
  const { s, item, request } = fixture(t, () => day);
  const fields = { kind: 'piece', ref: 'M1', supplier: 'Origine', warranty: 1 };
  const id = await item(fields);
  const device = { clientId: 's1', name: 'Élément', model: 'M1' };
  const insert = (id, installed) => s.insert('equipment', { ...device, installed }, id);
  insert('installed', '2028-01-31');
  insert('old', '2027-10-25');
  insert('none', '');
  day = '2028-02-15';
  await item({ ...fields, id, warranty: 24, supplier: 'Nouveau fournisseur' });
  day = '2028-02-29';
  const coverage = async (id) =>
    (await request('admin', 'guarantees')).rows.find((row) => row.id === id).coverage;
  const current = await coverage('installed');
  assert.equal(current.months, 1);
  assert.equal(current.supplier, 'Origine');
  assert.equal(current.status, 'covered');
  assert.equal(current.until, day);
  assert.equal((await coverage('old')).status, 'unknown');
  assert.equal((await coverage('none')).status, 'unknown');
  assert.equal((await coverage('e1')).reason, 'Référence non suivie');
  day = '2028-03-01';
  assert.equal((await coverage('installed')).status, 'expired');
  await assert.rejects(request('t1', 'guarantees'), { status: 403 });
  await assert.rejects(request('t1', 'return', {}), { status: 403 });
});
test('Retour fournisseur réservé au matériel retiré, état figé, sans restockage et avec purge', async (t) => {
  let day = '2029-01-01';
  const { s, item, request, get, log } = fixture(t, () => day);
  await item({ kind: 'piece', ref: 'M1', warranty: 12 });
  const device = { clientId: 's1', name: 'Détecteur', model: 'M1', installed: '2029-01-10' };
  s.insert('equipment', device, 'r1');
  const view = async () => (await request('admin', 'guarantees')).rows.find((row) => row.id === 'r1');
  const send = (token, condition = 'defect') =>
    request('admin', 'return', { equipmentId: 'r1', condition, confirm: true, token });
  day = '2029-07-14';
  await assert.rejects(send((await view()).token), { status: 409 });
  s.update('equipment', 'r1', { ...device, retiredOn: '2029-07-07' });
  const { token } = await view();
  await assert.rejects(send(token, 'other'), { status: 400 });
  const before = await get();
  await send(token);
  assert.deepEqual(await get(), before);
  assert.equal(log.at(-1)[1], 'stock-retour-sav');
  await assert.rejects(send(token), { status: 409 });
  await assert.rejects(send((await view()).token), { status: 409 });
  day = '2030-07-14';
  const after = await view();
  assert.equal(after.coverage.status, 'expired');
  assert.equal(after.returned.coverage.status, 'covered');
  assert.equal(after.returned.day, '2029-07-14');
  assert.equal(after.returned.condition, 'defect');
  s.update('clients', 's1', { ...s.get('clients', 's1'), archivedOn: day });
  assert.equal(s.db.prepare('SELECT count(*) n FROM stock_returns').get().n, 0);
});
