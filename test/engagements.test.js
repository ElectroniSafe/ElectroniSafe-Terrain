// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { localDay, plus } = require('../lib/conservation');
const { service, work } = require('../lib/engagements');
const { records } = require('../lib/dossiers');
const today = localDay();
const at = (day) => Date.parse(day + 'T09:00:00');
const day = (n) => plus(today, 0, n);
const monday = day(21 + ((8 - new Date(at(today)).getDay()) % 7));
function context(t) {
  const s = store(':memory:', require('../seed'));
  s.suite = s.extensions = true;
  t.after(() => s.db.close());
  const logs = [];
  const admin = s.get('users', 'u0');
  let actor = admin,
    ms = at(today);
  const security = { log: (...x) => logs.push(x) };
  const route = service({ database: s, signedIn: () => actor, security, clock: () => ms });
  async function call(path, b) {
    const req = Readable.from(b ? [Buffer.from(JSON.stringify(b))] : []);
    req.method = b ? 'POST' : 'GET';
    req.headers = { 'content-type': 'application/json' };
    let result;
    await route(
      req,
      { writeHead: (n) => assert.equal(n, 200), end: (data) => (result = JSON.parse(data)) },
      '/api/engagements/' + path,
    );
    return result;
  }
  const customerId = s.get('clients', 'c0').customerId;
  const contractId = 'k0';
  const update = (table, id, fields) => s.update(table, id, { ...s.get(table, id), ...fields });
  update('contracts', contractId, { start: today, end: day(364) });
  const frame = (x) =>
    call('cadre', {
      customerId,
      from: today,
      maintenance: 2,
      depannage: 1,
      minutes: 120,
      piles: 10,
      batteries: 2,
      trajets: 3,
      interval: 3,
      weekend: true,
      start: 8,
      end: 18,
      ack: 30,
      arrival: 60,
      restore: 120,
      urgent: 50,
      carry: true,
      piece: true,
      ...x,
    });
  const state = () => call('state');
  const balance = async () => (await state()).balances.find((x) => x.contractId === contractId);
  const incident = async (x) =>
    (
      await call('incident', {
        contractId,
        clientId: 'c0',
        owner: 'u1',
        title: 'Incident de démonstration',
        impact: 'Aucun',
        equipmentId: 'e0-0',
        ...x,
      })
    ).id;
  const ticket = async (id) => (await state()).incidents.find((t) => t.id === id);
  const track = async (id, action, options = {}) => {
    const t = await ticket(id);
    await call('suivi', { id, version: t.version, action, note: 'Essai', ...options });
    return ticket(id);
  };
  const visit = (userId = 'u1', extra = {}) =>
    s.insert('jobs', {
      userId,
      clientId: 'c0',
      date: monday,
      time: '10:00',
      duration: 30,
      type: 'Maintenance',
      status: 'planned',
      contractId: '',
      notes: '',
      lines: [],
      ...extra,
    });
  return {
    s,
    logs,
    admin,
    security,
    call,
    frame,
    state,
    balance,
    incident,
    ticket,
    track,
    visit,
    update,
    as: (id) => (actor = s.get('users', id)),
    tick: (minutes) => (ms += minutes * 60000),
  };
}
test('F036 · dérogation circonscrite au site et date de prise d’effet', async (t) => {
  const { s, frame, balance, update, tick } = context(t);
  const other = s.list('clients').find((c) => c.customerId !== s.get('clients', 'c0').customerId);
  await frame();
  await assert.rejects(frame({ clientId: other.id }), { status: 409 });
  await frame({ clientId: 'c0', from: day(1), minutes: 250 });
  assert.equal((await balance()).limits.minutes, 120);
  tick(1440);
  assert.equal((await balance()).limits.minutes, 250);
});
test('F037 · compteur des consommations réelles sans brouillon ni double débit', async (t) => {
  const { frame, balance, update } = context(t);
  await frame();
  const data = {
    type: 'Dépannage',
    timer: { elapsedMs: 120001 },
    lines: [
      {
        changes: [
          { kind: 'pile', qty: 3 },
          { kind: 'batterie', qty: 1 },
        ],
      },
    ],
  };
  update('jobs', 'j001', { ...data, status: 'planned' });
  assert.equal((await balance()).consumed.piles, 0);
  for (let i = 0; i < 2; i++) update('jobs', 'j001', { ...data, status: 'done' });
  assert.deepEqual((await balance()).consumed, {
    depannage: 1,
    maintenance: 0,
    trajets: 1,
    piles: 3,
    batteries: 1,
    minutes: 3,
  });
});
test('F038 · supplément refusé sans valeur facturable et droits relus à chaque appel', async (t) => {
  const { s, admin, security, call, state, frame, balance, visit, as } = context(t);
  await frame({ maintenance: 0 });
  visit('u1', { contractId: 'k0' });
  const b = { contractId: 'k0', stamp: (await balance()).stamp, reason: 'Refus', accept: false, cents: 1500 };
  await call('supplement', b);
  assert.equal((await balance()).approval.amount, 0);
  await assert.rejects(call('supplement', { ...b, accept: true }), { status: 409 });
  as('u1');
  await assert.rejects(call('supplement', b), { status: 403 });
  assert.equal((await state()).balances.length, 0);
  const rights = require('../lib/droits');
  rights.assign(s, security, admin, 'u1', {
    profile: 'technicien',
    overrides: { voir_contrats: true },
    version: rights.config(s).version,
  });
  const data = await state();
  assert.ok(data.balances.some((x) => x.left.maintenance === -1));
  assert.ok(!data.finance && !data.incidents && !data.balances[0].approval);
  s.suite = false;
  await assert.rejects(state(), { status: 403 });
});
test('F039 · le report explicite est unique et reste figé après correction', async (t) => {
  const { frame, call, update, balance, tick } = context(t);
  update('contracts', 'k0', { end: plus(today, 24) });
  await frame();
  tick(Math.round((Date.parse(plus(today, 12)) - Date.parse(today)) / 60000) + 120);
  const b = { contractId: 'k0', previous: 'k0' };
  assert.equal((await balance()).limits.maintenance, 2);
  await call('report', b);
  update('jobs', 'j001', { status: 'planned' });
  assert.equal((await balance()).limits.maintenance, 3);
  await assert.rejects(call('report', b), { status: 409 });
});
test('F040 · fermeture, week-end, jour férié et urgence', async (t) => {
  const { frame, incident, ticket } = context(t);
  const friday = plus(monday, 0, -3);
  assert.equal(
    work({ start: 8, end: 18, holidays: [monday] }, Date.parse(friday + 'T17:30:00'), Infinity, 3600000),
    Date.parse(day(Math.round((Date.parse(monday) - Date.parse(today)) / 86400000) + 1) + 'T08:30:00'),
  );
  await frame();
  const x = await ticket(await incident({ critical: true }));
  assert.equal(x.due.ack - x.opened, 15 * 60000);
  assert.equal(x.due.restore - x.opened, 60 * 60000);
});
test('F041 · une suspension doit être prévue et motivée', async (t) => {
  const { frame, incident, ticket, track, tick } = context(t);
  await frame();
  const id = await incident();
  const x = await ticket(id);
  await assert.rejects(track(id, 'suspend', { reason: 'client' }), { status: 409 });
  await track(id, 'suspend', { reason: 'piece' });
  tick(60);
  const after = await track(id, 'resume');
  assert.equal(after.due.arrival - x.due.arrival, 3600000);
});
test('F042 · le relais conserve l’horloge et la trace des alertes', async (t) => {
  const { frame, incident, track, tick } = context(t);
  await frame();
  const id = await incident();
  const before = await track(id, 'relay', { owner: 'u2' });
  assert.equal(before.alert, 'prioritaire');
  tick(35);
  const after = await track(id, 'relay', { owner: 'u3' });
  assert.equal(after.alert, 'dépassé');
  assert.equal(after.opened, before.opened);
  assert.deepEqual(
    after.history.map((x) => x.owner),
    ['u2', 'u3'],
  );
});
test('F043 · total au centime et avenant à date future', async (t) => {
  const { frame, state } = context(t);
  await frame();
  const first = (await state()).forecasts[0];
  await frame({ interval: 1, from: day(110) });
  const plan = (await state()).forecasts.filter((x) => x.contractId === 'k0');
  assert.deepEqual(first, plan[0]);
  assert.equal(
    plan.reduce((n, x) => n + x.cents, 0),
    32000,
  );
  assert.ok(plan.length > 4);
});
test('F044 · équipement du site uniquement et détection du doublon', async (t) => {
  const { s, frame, incident } = context(t);
  await frame();
  await assert.rejects(incident({ equipmentId: s.list('equipment').find((x) => x.clientId !== 'c0').id }), {
    status: 409,
  });
  await incident();
  await assert.rejects(incident(), { status: 409 });
});
test('F045 · accord exigé et assistance sans trajet ni visite fictive', async (t) => {
  const { s, frame, incident, track, balance, state } = context(t);
  await frame();
  const n = s.list('jobs').length;
  const id = await incident();
  const b = { minutes: 15, rate: 6000, authorization: 'Accord fictif', resolve: true };
  await assert.rejects(track(id, 'assist', b), { status: 409 });
  await track(id, 'assist', { ...b, authorized: true });
  assert.equal(s.list('jobs').length, n);
  assert.equal((await balance()).consumed.minutes, 15);
  assert.equal((await state()).assistances[0].cents, 1500);
});
test('F046 · dernière pièce reçue sans affectation automatique', async (t) => {
  const { s, frame, incident, ticket, track } = context(t);
  require('../lib/gestion').init(s);
  s.db
    .prepare('INSERT INTO gestion_docs(id,clientId,number,data) VALUES(?,?,?,?)')
    .run('dev', 'c0', 'EXEMPLE', JSON.stringify({ kind: 'devis', accepted: true }));
  const r = records(s, 'logistique');
  const orderId = r.insert('order', { code: 'Essai', lines: [{ qty: 2, received: 1 }] });
  const count = s.list('jobs').length;
  await frame();
  const id = await incident();
  assert.equal((await track(id, 'order', { quoteId: 'dev', orderId })).ready, false);
  r.update('order', orderId, 1, { code: 'Essai', lines: [{ qty: 2, received: 2 }] });
  assert.equal((await ticket(id)).ready, true);
  assert.equal(s.list('jobs').length, count);
});
test('F047 · réouverture liée sans écraser le premier dossier', async (t) => {
  const { frame, incident, ticket, track } = context(t);
  await frame();
  const id = await incident();
  for (const k of ['ack', 'arrival', 'restore']) await track(id, k);
  const next = await ticket(await incident({ linked: id }));
  assert.equal(next.linked, id);
  assert.equal((await ticket(id)).history.length, 3);
});
test('F048 · cause commune sans fusion des échanges entre sites', async (t) => {
  const { s, frame, incident, state, track, update } = context(t);
  const other = s.list('contracts').find((c) => c.clientId !== 'c0');
  update('contracts', other.id, { start: today, end: day(40) });
  const customerId = s.get('clients', other.clientId).customerId;
  await frame();
  await frame({ customerId, clientId: other.clientId, ack: 45 });
  const cause = 'Coupure fictive';
  const id = await incident({ cause });
  await incident({ clientId: other.clientId, contractId: other.id, equipmentId: '', cause });
  await track(id, 'ack');
  const list = (await state()).incidents.filter((t) => t.cause === cause);
  assert.equal(list.length, 2);
  assert.notEqual(list[0].due.ack, list[1].due.ack);
  assert.equal(list.find((x) => x.id !== id).history.length, 0);
});
test('F049 · bilan des dossiers clos et attente de pièces mesurée', async (t) => {
  const { frame, incident, state, track, tick } = context(t);
  await frame();
  const id = await incident();
  await track(id, 'ack');
  await track(id, 'arrival');
  await track(id, 'suspend', { reason: 'piece' });
  tick(17);
  await track(id, 'resume');
  await track(id, 'onsite');
  await track(id, 'restore');
  await incident();
  const stats = (await state()).stats;
  assert.deepEqual([stats.closed, stats.first, stats.waiting, stats.total], [1, 0, 17, 2]);
});
test('F050 · l’habilitation doit être valide à la date de la visite', async (t) => {
  const { s, visit, call } = context(t);
  const label = 'Spécialité fictive';
  const job = s.get('jobs', visit());
  await call('exigence', { clientId: 'c0', label });
  await call('habilitation', { label, userId: 'u1', proof: 'Essai', from: today, to: day(14) });
  assert.throws(() => require('../lib/periode').checkAssignment(s, job), { status: 409 });
  await call('habilitation', { label, userId: 'u1', proof: 'Essai', from: day(15), to: monday });
  require('../lib/periode').checkAssignment(s, job);
});
test('F051 · permanence nocturne et second titulaire en conflit', async (t) => {
  const { call, state } = context(t);
  const b = {
    date: today,
    time: '18:00',
    endDate: day(1),
    endTime: '08:00',
    owner: 'u1',
    backup: 'u2',
    team: 'Secteur test',
  };
  await call('astreinte', b);
  await assert.rejects(call('astreinte', { ...b, time: '20:00', owner: 'u3' }), { status: 409 });
  assert.equal((await state()).planning.duties.length, 1);
});
test('F052 · simulation sans effet puis remplacement collectif explicite', async (t) => {
  const { s, visit, call } = context(t);
  const ids = [visit(), visit('u1', { time: '11:00' })];
  const input = { mode: 'absence', userId: 'u1', workerId: 'u2', date: monday };
  const plan = await call('simulation', input);
  assert.equal(plan.rows.length, 2);
  assert.ok(ids.every((id) => s.get('jobs', id).userId === 'u1'));
  await call('affecter', {
    input,
    stamp: plan.stamp,
    confirm: true,
    assignments: ids.map((id) => ({ id, userId: 'u2' })),
  });
  assert.ok(ids.every((id) => s.get('jobs', id).userId === 'u2'));
});
test('F053 · transfert et indisponibilité bloquent une seconde réservation', async (t) => {
  const { call, visit } = context(t);
  const base = { name: 'Nacelle fictive', transfer: 20 };
  await call('reservation', { ...base, jobId: visit(), mode: 'visite' });
  await assert.rejects(
    call('reservation', { ...base, mode: 'maintenance', date: monday, time: '10:40', duration: 30 }),
    { status: 409 },
  );
});
test('F054 · un accord arrivé trop tard ne déplace aucune visite', async (t) => {
  const { s, call, visit } = context(t);
  const id = visit(null);
  await call('attente', { jobId: id, from: today, to: monday });
  const input = { mode: 'attente', userId: 'u2', date: monday, time: '11:00', duration: 60 };
  const plan = await call('simulation', input);
  assert.equal(plan.rows[0].id, id);
  visit('u2', { time: '11:00' });
  await assert.rejects(
    call('affecter', { input, stamp: plan.stamp, confirm: true, assignments: [{ id, userId: 'u2' }] }),
    { status: 409 },
  );
  assert.equal(s.get('jobs', id).userId, null);
});
test('F055 · contrôle de départ invalidé par une modification de la visite', async (t) => {
  const { call, visit, state, update } = context(t);
  const jobId = visit();
  const causes = async () => (await state()).planning.checks.find((c) => c.id === jobId).causes;
  assert.ok((await causes()).length >= 4);
  await call('depart', { jobId, access: true, tools: true, docs: true, rdv: true });
  assert.deepEqual(await causes(), []);
  update('jobs', jobId, { time: '11:30' });
  assert.ok((await causes()).length >= 4);
});
test('F056 · scénarios de remplacement avec distances et binômes non dissociés', async (t) => {
  const { s, visit, call } = context(t);
  const id = visit(),
    a = visit('u1', { time: '13:00' }),
    b = visit('u2', { time: '13:00' });
  records(s, 'chantiers').insert('chantier', { visits: [{ jobIds: [a, b] }] }, { clientId: 'c0' });
  const plan = await call('simulation', { mode: 'absence', userId: 'u1', date: monday });
  assert.equal(plan.rows[0].id, id);
  assert.ok(plan.rows[0].options.length >= 2);
  assert.ok(plan.rows[0].options.every((o) => Number.isFinite(o.cost.km)));
  assert.equal(plan.blocked[0].id, a);
  const before = s.get('jobs', id);
  const scenarios = plan.rows[0].options.slice(0, 2).map((o) => [{ id, userId: o.userId }]);
  const results = await call('comparer', {
    input: { mode: 'absence', userId: 'u1', date: monday },
    stamp: plan.stamp,
    scenarios,
  });
  assert.ok(
    results.every((x) => Number.isFinite(x.km) && x.omitted.length === 1),
    JSON.stringify(results),
  );
  assert.deepEqual(s.get('jobs', id), before);
});
