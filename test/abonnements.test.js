// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomInt } = require('node:crypto');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { state } = require('../lib/business');
const { changeSim } = require('../lib/materiel');
const { service } = require('../lib/abonnements');
const digits = () => String(randomInt(10000000, 100000000));
const serial = () => '000' + digits() + digits();
const plan = {
  operator: 'Opérateur test',
  start: '2027-01-01',
  due: '2028-01-31',
  months: 1,
  cost: 1200,
  rebill: 1750,
  auto: true,
};
function fixture(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  const customerId = s.insert('customers', { name: 'Compte test' });
  for (const id of ['s1', 's2']) s.insert('clients', { customerId, name: id }, id);
  s.insert('equipment', { clientId: 's1', name: 'Centrale', sim: serial(), sim2: serial() }, 'e1');
  s.insert('equipment', { clientId: 's2', name: 'Transmetteur' }, 'e2');
  s.insert('users', { role: 'tech', active: true }, 't1');
  s.insert(
    'jobs',
    { clientId: 's1', date: '2028-01-01', time: '09:45', userId: 't1', status: 'active', lines: [] },
    'visit',
  );
  const actor = { role: 'admin', id: 'u1' },
    tech = { role: 'tech', id: 't1' };
  const log = [];
  const clock = { day: '2028-01-01' };
  const route = service({
    database: s,
    day: () => clock.day,
    signedIn: (req) => req.user,
    security: { log: (...args) => log.push(args) },
  });
  async function send(action, body, user = actor) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = body ? 'POST' : 'GET';
    req.user = user;
    let output;
    const res = {
      writeHead(code) {
        assert.equal(code, 200);
      },
      end(v) {
        output = JSON.parse(v);
      },
    };
    await route(req, res, '/api/abonnements/' + action);
    return output;
  }
  const list = async () => (await send('state')).rows;
  const card = async (slot = 'sim') => (await list()).find((row) => row.slot === slot && row.linked);
  const save = async (fields = {}, slot = 'sim') =>
    send('save', { ...plan, token: (await card(slot)).token, ...fields });
  const history = async (id) => (await send('history/' + id)).rows;
  const update = (id, change) => s.update('equipment', id, { ...s.get('equipment', id), ...change });
  return { s, send, clock, list, card, save, history, update, log, actor, tech };
}
test('Deux cartes distinctes, données commerciales isolées du parc, historique et journal sans numéro complet', async (t) => {
  const { s, send, actor, tech, card, save, history, log } = fixture(t);
  const device = s.get('equipment', 'e1');
  const phone = '000' + digits();
  const { id } = await save({ phone });
  const first = await card();
  assert.equal(first.plan.phone, phone);
  assert.equal(first.plan.cost, 1200);
  assert.equal(first.plan.rebill, 1750);
  assert.equal(first.alert, 'soon');
  assert.equal(first.last4, device.sim.slice(-4));
  assert.equal((await card('sim2')).alert, 'missing');
  await save({ operator: 'Autre opérateur' }, 'sim2');
  assert.equal((await card()).plan.operator, plan.operator);
  const timeline = await history(id);
  assert.equal(timeline[0].action, 'creation');
  assert.equal(JSON.stringify(timeline).includes(phone), false);
  const raw = JSON.stringify(s.db.prepare('SELECT * FROM sim_subscriptions').all());
  for (const serial of [device.sim, device.sim2]) {
    assert.equal(raw.includes(serial), false);
    assert.equal(JSON.stringify(await send('state')).includes(serial), false);
    assert.equal(JSON.stringify(log).includes(serial), false);
  }
  assert.equal(JSON.stringify(log).includes(phone), false);
  assert.equal(JSON.stringify(state(s, actor, false)).includes(plan.operator), false);
  for (const cmd of ['state', 'history/' + id, 'save', 'renew', 'end', 'clear', 'refresh']) {
    await assert.rejects(
      send(cmd, cmd === 'state' || cmd.startsWith('history/') ? undefined : { token: first.token }, tech),
      { status: 403 },
    );
  }
});
test('Validation de la ligne, des prix au centime, du préavis et des dates, refus des modifications périmées', async (t) => {
  const { card, save, send } = fixture(t);
  const token = (await card()).token;
  for (const invalid of [
    { operator: ' ' },
    { start: '2028-02-03' },
    { due: '2028-02-30' },
    { phone: 'numéro invalide' },
    { months: 0 },
    { months: 1.5 },
    { cost: -2 },
    { rebill: 2.2 },
    { notice: 181 },
    { auto: 1 },
  ])
    await assert.rejects(save(invalid), { status: 400 });
  await save({ phone: '', cost: null, rebill: 0 });
  assert.equal((await card()).plan.cost, null);
  assert.equal((await card()).plan.rebill, 0);
  await assert.rejects(send('save', { ...plan, token }), { status: 409 });
  await assert.rejects(send('clear', { token: (await card()).token }), { status: 400 });
  await assert.rejects(send('save', { ...plan, equipmentId: 'e1' }), { status: 409 });
});
test('Reconduction après échéance incluse, année bissextile, jour initial préservé et rattrapage sans doublon', async (t) => {
  const { clock, send, card, save, history, log } = fixture(t);
  const { id } = await save();
  clock.day = plan.due;
  assert.equal((await send('refresh', {})).count, 0);
  clock.day = '2028-02-01';
  assert.equal((await card()).alert, 'renew');
  assert.equal((await send('refresh', {})).count, 1);
  assert.equal((await card()).plan.due, '2028-02-29');
  assert.equal((await send('refresh', {})).count, 0);
  clock.day = '2028-03-01';
  await send('refresh', {});
  assert.equal((await card()).plan.due, '2028-03-31');
  clock.day = '2028-08-03';
  assert.equal((await send('refresh', {})).count, 1);
  assert.equal((await card()).plan.due, '2028-08-31');
  const events = await history(id);
  assert.equal(events[0].periods, 5);
  assert.equal(events.filter((r) => r.action === 'automatique').length, 3);
  assert.equal(log.filter(([, a]) => a === 'sim-renouvellement').length, 3);
});
test('Suivi manuel, arrêt explicite et réactivation, puis effacement sans altérer la SIM installée', async (t) => {
  const { s, clock, send, card, save, history } = fixture(t);
  const original = s.get('equipment', 'e1');
  const { id } = await save({ auto: false });
  clock.day = '2028-02-05';
  assert.equal((await send('refresh', {})).count, 0);
  assert.equal((await card()).alert, 'expired');
  await send('renew', { token: (await card()).token });
  assert.equal((await card()).plan.due, '2028-02-29');
  await send('end', { token: (await card()).token, confirm: true });
  assert.equal((await card()).alert, 'ended');
  await assert.rejects(send('renew', { token: (await card()).token }), { status: 409 });
  await assert.rejects(save(), { status: 409 });
  await save({ reactivate: true });
  assert.equal((await history(id)).length, 4);
  await send('clear', { token: (await card()).token, confirm: true });
  await assert.rejects(history(id), { status: 404 });
  assert.equal((await card()).alert, 'missing');
  assert.equal(s.db.prepare('SELECT count(*) n FROM sim_history').get().n, 0);
  assert.deepEqual(s.get('equipment', 'e1'), original);
});
test('Le changement en intervention détache le forfait et le nouvel ICCID ne récupère aucun tarif', async (t) => {
  const { s, clock, send, list, card, save, history, tech } = fixture(t);
  const { id } = await save();
  const old = s.get('equipment', 'e1');
  const prior = await card();
  const next = serial();
  s.atomic(() =>
    changeSim(s, tech, 'e1', {
      jobId: 'visit',
      version: old.version,
      jobVersion: 1,
      sim: next,
      sim2: old.sim2,
    }),
  );
  assert.equal(s.get('equipment', 'e1').sim, next);
  assert.equal((await card()).plan, null);
  assert.equal((await list()).find((r) => r.id === id).alert, 'detached');
  assert.equal((await history(id))[0].action, 'retrait');
  assert.equal(JSON.stringify(s.get('jobs', 'visit')).includes(next), false);
  await assert.rejects(send('renew', { token: prior.token }), { status: 409 });
  clock.day = '2028-04-04';
  assert.equal((await send('refresh', {})).count, 0);
});
test('Rattachement volontaire au même site après remplacement et absence de transfert commercial entre sites', async (t) => {
  const { s, card, save, history, update, list } = fixture(t);
  const { id } = await save();
  const { sim } = s.get('equipment', 'e1');
  update('e1', { retiredOn: '2028-01-02' });
  update('e2', { sim });
  assert.equal((await card()).plan, null);
  assert.equal((await list()).find((r) => r.id === id).alert, 'detached');
  update('e2', { sim: '' });
  s.insert('equipment', { clientId: 's1', sim, name: 'Nouvelle centrale' }, 'e3');
  assert.equal((await card()).alert, 'link');
  await assert.rejects(save(), { status: 409 });
  await save({ relink: true });
  assert.equal((await card()).id, id);
  assert.equal((await history(id))[0].action, 'rattachement');
  s.remove('equipment', 'e1');
  assert.equal((await card()).id, id);
  update('e3', { archivedOn: '2028-03-01' });
  await assert.rejects(history(id), { status: 404 });
});
test('Conflit de cartes, contrôle du site et purge sur archivage ou suppression', async (t) => {
  const { s, card, save, update, history, list } = fixture(t);
  update('e2', { sim: s.get('equipment', 'e1').sim });
  assert.equal((await card()).alert, 'duplicate');
  await assert.rejects(save(), { status: 409 });
  update('e2', { sim: '' });
  const { id } = await save();
  await save({}, 'sim2');
  s.update('clients', 's1', { ...s.get('clients', 's1'), archivedOn: '2028-02-01' });
  assert.deepEqual(await list(), []);
  await assert.rejects(history(id), { status: 404 });
  assert.equal(s.db.prepare('SELECT count(*) n FROM sim_history').get().n, 0);
  update('e2', { sim: serial() });
  await save();
  s.remove('equipment', 'e2');
  assert.equal(s.db.prepare('SELECT count(*) n FROM sim_subscriptions').get().n, 0);
  assert.deepEqual(s.db.prepare('PRAGMA foreign_key_check').all(), []);
});
test('Historique limité aux 100 derniers événements sans réécriture du numéro téléphonique', async (t) => {
  const { save, history, s } = fixture(t);
  const { id } = await save();
  for (let n = 1; n <= 102; n++) await save({ cost: n });
  const events = await history(id);
  assert.equal(events.length, 100);
  assert.equal(events[0].cost, 102);
  assert.equal(events.at(-1).cost, 3);
  assert.equal(s.db.prepare('SELECT count(*) n FROM sim_history').get().n, 100);
});
