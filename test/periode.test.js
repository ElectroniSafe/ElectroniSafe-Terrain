// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { mutate } = require('../lib/business');
const { service } = require('../lib/routes');
const { available } = require('../lib/periode');
const departures = require('../lib/departs');

const from = '2099-02-02',
  second = '2099-02-09',
  third = '2099-02-16';
const period = (ids, options = {}) => ({
  from,
  to: '2099-03-03',
  workers: ['u1', 'u2'],
  ids,
  limit: 5,
  tolerance: 21,
  ...options,
});

function fixture(t) {
  const s = store(':memory:', () => ({
    company: 'Test',
    users: ['u0', 'u1', 'u2'].map((id) => ({
      id,
      role: id === 'u0' ? 'admin' : 'tech',
      active: true,
      name: id,
    })),
  }));
  t.after(() => s.db.close());
  const root = s.get('users', 'u0');
  const actions = [],
    stock = {};
  const route = service({
    database: s,
    security: { log: (actor, action, table, id) => actions.push({ actor: actor.id, action, table, id }) },
    signedIn: (req) => s.get('users', req.actor),
    services: () => ({}),
    fetcher: () => assert.fail('Appel externe inattendu'),
    availability: (_, id) => stock[id] || [],
  });
  const ask = async (path, body, actor = 'u0') => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.method = body ? 'POST' : 'GET';
    req.headers = { 'content-type': 'application/json' };
    req.actor = actor;
    let result;
    await route(
      req,
      { writeHead: (status) => assert.equal(status, 200), end: (data) => (result = JSON.parse(data)) },
      '/api/routes/' + path,
    );
    return result;
  };
  const call = (path, body, actor) => ask('period/' + path, body, actor);
  const rule = async (kind, id, fields) => {
    const prefs = await call('rules');
    const defaults = kind === 'worker' ? prefs.defaultWorker : prefs.defaultSite;
    return call('rules', {
      kind,
      id,
      version: prefs.version,
      rule: fields === null ? null : { ...defaults, ...fields },
    });
  };
  const customerId = s.insert('customers', { name: 'Compte test' });
  const site = (lng = 1, extra = {}) =>
    s.insert('clients', {
      customerId,
      name: 'Site test',
      maintenanceMinutes: 45,
      country: 'FR',
      lat: 45,
      lng,
      ...extra,
    });
  const visit = (clientId, extra = {}) =>
    mutate(s, root, 'jobs', 'POST', null, {
      clientId,
      type: 'Maintenance',
      status: 'planned',
      userId: null,
      date: from,
      time: '09:00',
      ...extra,
    }).id;
  const read = (id) => s.get('jobs', id);
  return { s, ask, call, rule, site, visit, read, actions, stock };
}

test('Période réservée au responsable, limites et version des règles', async (t) => {
  const { call, visit, site } = fixture(t);
  const id = visit(site());
  for (const [path, body] of [
    ['preview', period([id])],
    ['apply', { token: 'test' }],
    ['rules'],
    ['rules', { kind: 'worker', id: 'u1', rule: null, version: 0 }],
  ]) {
    await assert.rejects(call(path, body, 'u1'), { status: 403 });
  }
  for (const invalid of [
    { to: '2099-03-04' },
    { to: '2099-02-01' },
    { workers: [] },
    { workers: ['u1', 'u1'] },
    { ids: [id, id] },
    { limit: 11 },
    { tolerance: -1 },
  ]) {
    await assert.rejects(call('preview', period([id], invalid)), { status: 400 });
  }
  const { version, defaultWorker } = await call('rules');
  const body = { kind: 'worker', id: 'u1', rule: defaultWorker, version };
  for (const invalid of [
    { breakEnd: '11:00' },
    { weekdays: [1, 1] },
    { start: '28:00' },
    { absence: [{ from: second, to: from }] },
  ]) {
    await assert.rejects(call('rules', { ...body, rule: { ...defaultWorker, ...invalid } }), { status: 400 });
  }
  await call('rules', body);
  await assert.rejects(call('rules', body), { status: 409 });
});

test('30 jours, compétences, congé, fermeture du site, pause, départ et retour, sans déplacer une installation', async (t) => {
  const { s, ask, call, visit, site, rule, read, actions } = fixture(t);
  const fixed = visit(site(), { userId: 'u1', date: third, type: 'Installation', duration: 80 });
  const firstSite = site(1.015),
    nextSite = site(1.2);
  const a = visit(firstSite),
    b = visit(nextSite);
  departures.save(s, 'u1', { lat: 45, lng: 1.04 });
  await rule('worker', 'u1', { skills: ['Alarme'], weekdays: [1], absence: [{ from, to: from }] });
  await rule('worker', 'u2', { skills: ['Vidéo'] });
  await rule('site', firstSite, {
    start: '11:45',
    end: '14:00',
    absence: [{ from: second, to: second }],
    skills: ['ALARME'],
  });
  await rule('site', nextSite, { skills: ['vidéo'] });
  const before = read(fixed);
  const p = await call('preview', period([a, b]));
  assert.equal(p.count, 2);
  assert.equal(p.routes.length, 2);
  assert.equal(read(a).userId, null);
  assert.equal(read(b).userId, null);
  const r = p.routes.find((row) => row.userId === 'u1');
  assert.equal(r.date, third);
  assert.deepEqual(r.stops, [
    { id: fixed, time: '09:00', proposed: false },
    { id: a, time: '13:00', proposed: true },
  ]);
  assert.equal(r.work, 125);
  assert.ok(r.start < 540 && r.end > 825 && r.km > 0);
  assert.ok(!JSON.stringify(p).includes('"lat"'));
  assert.ok(p.comparison.comparable);
  assert.deepEqual(await call('apply', { token: p.token }), { count: 2 });
  assert.equal(read(a).userId, 'u1');
  assert.equal(read(b).userId, 'u2');
  assert.deepEqual(read(fixed), before);
  const day = await ask('day', { date: third, userId: 'u1' }, 'u1');
  assert.equal(day.km, r.km);
  assert.equal(day.minutes, r.minutes);
  assert.equal(day.legs.length, 3);
  assert.equal(actions.filter((a) => a.action === 'affectation-tournee').length, 2);
  assert.equal(actions.filter((a) => a.action === 'contraintes-planning').length, 4);
  await assert.rejects(call('apply', { token: p.token }), { status: 409 });
});

test('Un changement de planning, du départ ou des règles invalide toutes les affectations', async (t) => {
  const { s, call, visit, site, rule, read } = fixture(t);
  const ids = [visit(site()), visit(site(1.01))],
    q = period(ids);
  for (const change of [
    () => rule('worker', 'u1', { weekdays: [1, 2] }),
    () => departures.save(s, 'u1', { lat: 45, lng: 1.1 }),
    () => visit(site(), { userId: 'u1' }),
  ]) {
    const p = await call('preview', q);
    assert.equal(p.count, 2);
    await change();
    await assert.rejects(call('apply', { token: p.token }), { status: 409 });
    assert.ok(ids.every((id) => !read(id).userId));
  }
});

test('Stock véhicule cumulé sur deux semaines, sans réservation, recontrôlé à la confirmation', async (t) => {
  const { call, visit, site, rule, stock, read } = fixture(t);
  const refs = [{ ref: 'BAT-A', qty: 2 }];
  stock.u1 = [{ ref: 'bat-a', qty: 3 }];
  const where = site();
  await rule('site', where, { parts: refs });
  const a = visit(where),
    b = visit(where, { date: second });
  const q = period([a, b], { tolerance: 0 });
  const p = await call('preview', q);
  assert.equal(p.count, 1);
  assert.deepEqual(
    p.blocked.map((j) => j.id),
    [b],
  );
  assert.match(p.blocked[0].reason, /véhicule/);
  assert.equal(stock.u1[0].qty, 3);
  stock.u1[0].qty = 4;
  await assert.rejects(call('apply', { token: p.token }), { status: 409 });
  assert.equal(read(a).userId, null);
  const next = await call('preview', q);
  assert.equal(next.count, 2);
  assert.equal(next.routes.length, 2);
});

test('Les articles des visites déjà affectées sont retirés du stock véhicule', async (t) => {
  const { call, visit, site, rule, stock, read } = fixture(t);
  stock.u1 = [{ ref: 'BAT-X', qty: 2 }];
  const needs = { parts: [{ ref: 'bat-x', qty: 2 }] };
  const assigned = site(),
    other = site(1.01),
    bare = site(1.02);
  await rule('site', assigned, needs);
  await rule('site', other, needs);
  visit(bare, { userId: 'u1', time: '09:00', duration: 30 });
  const id = visit(other);
  const q = period([id], { workers: ['u1'], tolerance: 0 });
  // Une visite affectée sans matériel requis ne consomme rien.
  assert.equal((await call('preview', q)).count, 1);
  const fixed = visit(assigned, { userId: 'u1', time: '14:00' });
  const p = await call('preview', q);
  assert.equal(p.count, 0);
  assert.equal(p.token, undefined);
  assert.deepEqual(
    p.blocked.map((j) => j.id),
    [id],
  );
  assert.match(p.blocked[0].reason, /véhicule/);
  assert.equal(read(fixed).userId, 'u1');
  stock.u1[0].qty = 4;
  const next = await call('preview', q);
  assert.equal(next.count, 1);
  assert.deepEqual(await call('apply', { token: next.token }), { count: 1 });
  assert.equal(read(id).userId, 'u1');
});

test('Contrat et tolérance empêchent les reports hors délai, contrôle manuel sans effet sur la file', async (t) => {
  const { s, call, visit, site, rule, read } = fixture(t);
  const clientId = site();
  const contractId = s.insert('contracts', { clientId, number: 'TEST', start: from, end: second });
  const id = visit(clientId, { contractId });
  await rule('site', clientId, { absence: [{ from, to: second }] });
  const q = period([id]);
  const p = await call('preview', q);
  assert.equal(p.count, 0);
  assert.equal(p.token, undefined);
  assert.equal(p.blocked[0].id, id);
  const slot = { userId: 'u1', clientId, date: from, time: '09:00', duration: 60 };
  assert.equal(available(s, slot), false);
  assert.throws(() => visit(clientId, { userId: 'u1' }), { status: 409 });
  assert.equal(read(visit(clientId)).userId, null);
  await rule('site', clientId, { absence: [{ from, to: from }] });
  assert.equal((await call('preview', { ...q, tolerance: 0 })).count, 0);
  await rule('site', clientId, null);
  assert.equal(available(s, slot), true);
  visit(clientId, { userId: 'u1' });
  assert.equal(available(s, slot), false);
  assert.equal(available(s, { ...slot, time: '09:45' }), true);
  assert.equal((await call('preview', { ...q, tolerance: 0 })).count, 0);
});
test('Regrouper deux secteurs par véhicule réduit les distances à visites égales', async (t) => {
  const { s, call, visit, site } = fixture(t);
  departures.save(s, 'u1', { lat: 45, lng: 1.0 });
  departures.save(s, 'u2', { lat: 45, lng: 1.3 });
  const ids = [1.29, 1.01, 1.28, 1.02].map((lng, index) =>
    visit(site(lng), { date: '2099-02-0' + (index + 2) }),
  );
  const result = await call('preview', period(ids, { to: from, limit: 2 }));
  const { before, after, comparable } = result.comparison;
  assert.equal(result.count, 4);
  assert.equal(comparable, true);
  assert.ok(after.km < before.km);
  assert.ok(after.minutes < before.minutes);
  for (const plan of result.routes) {
    const stops = new Set(plan.stops.map((j) => j.id));
    assert.deepEqual(stops, new Set(plan.userId === 'u1' ? [ids[1], ids[3]] : [ids[0], ids[2]]));
  }
});

test('Si les durées routières rendent une journée impossible, elle est retirée et la comparaison est signalée', async (t) => {
  const { call, visit, site, read } = fixture(t);
  const a = visit(site()),
    b = visit(site(1.005));
  t.mock.method(require('../lib/geographie'), 'network', async () => () => ({ minutes: 590, km: 400 }));
  const result = await call('preview', period([a, b], { to: from, workers: ['u1'] }));
  assert.equal(result.count, 0);
  assert.equal(result.comparison.comparable, false);
  assert.equal(result.blocked.length, 2);
  assert.ok(result.blocked.every((j) => j.reason.includes('trajets routiers')));
  assert.equal(result.token, undefined);
  assert.equal(read(a).userId, null);
  assert.equal(read(b).userId, null);
});

test('Une erreur en fin de validation annule toutes les modifications de la période', async (t) => {
  const { s, call, visit, site, read } = fixture(t);
  const ids = [visit(site()), visit(site(1.01))];
  const result = await call('preview', period(ids, { to: from, workers: ['u1'] }));
  assert.equal(result.count, 2);
  s.db.exec(`CREATE TRIGGER refus BEFORE UPDATE ON jobs
    WHEN (SELECT count(*) FROM jobs WHERE userId IS NOT NULL)>0
    BEGIN SELECT RAISE(ABORT, 'Refus test'); END`);
  await assert.rejects(call('apply', { token: result.token }), /Refus test/);
  assert.ok(ids.every((id) => !read(id).userId));
});

test('Une contrainte explicite bloque une affectation en conflit mais laisse éditer les consignes de la visite existante', async (t) => {
  const { s, ask, visit, site, rule, read } = fixture(t);
  const fixed = visit(site(), { userId: 'u1' });
  const next = visit(site());
  await rule('worker', 'u1', { absence: [{ from, to: from }] });
  const entry = read(fixed);
  mutate(s, s.get('users', 'u0'), 'jobs', 'PUT', fixed, { ...entry, notes: 'Consigne test' });
  assert.equal(read(fixed).notes, 'Consigne test');
  await assert.rejects(
    ask('preview', { date: from, userId: 'u1', ids: [next], start: '08:30', end: '17:30', limit: 5 }),
    { status: 409 },
  );
  assert.equal(read(next).userId, null);
});
