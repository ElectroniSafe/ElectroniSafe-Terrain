// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { store } = require('../lib/store');
const { security } = require('../lib/securite');
const { conservation, defaults } = require('../lib/conservation');
const { init } = require('../lib/equipe');
function setup(t, policy) {
  const s = store(':memory:'),
    db = s.db;
  const admin = { id: 'boss', role: 'admin', active: true, name: 'Responsable' },
    worker = { id: 'worker', role: 'tech', active: true, name: 'Technicien' };
  s.insert('users', admin, admin.id);
  s.insert('users', worker, worker.id);
  init(s);
  if (policy) s.set('retention.policy', JSON.stringify(policy));
  const audit = security({ database: s, env: { TERRAIN_AUDIT_DAYS: '3650' } });
  let now = '2031-03-15';
  const engine = conservation({
    database: s,
    security: audit,
    clock: () => new Date(now + 'T12:00:00'),
    schedule: false,
  });
  t.after(() => {
    engine.stop();
    db.close();
  });
  const punch = (id, day) => {
    db.prepare('INSERT INTO service_hours(id,userId,day,start,end) VALUES(?,?,?,?,?)').run(
      id,
      worker.id,
      day,
      Date.parse(day + 'T08:00:00'),
      Date.parse(day + 'T17:00:00'),
    );
    db.prepare('INSERT INTO audit_log(at,actor,action,resource,target) VALUES(?,?,?,?,?)').run(
      Date.parse(day + 'T08:00:00'),
      worker.id,
      'service-start',
      'users',
      worker.id,
    );
  };
  const ids = () =>
    db
      .prepare('SELECT id FROM service_hours ORDER BY day')
      .all()
      .map((r) => r.id);
  const traces = (action) => db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action=?').get(action).n;
  return { s, db, admin, worker, engine, punch, ids, traces, setDay: (d) => (now = d) };
}
test('Pointages effacés après 5 ans par défaut, avec leurs traces de journal, même en mode manuel', (t) => {
  const { engine, punch, ids, traces, db } = setup(t, { ...defaults, automatic: false });
  punch('ancien', '2026-03-14');
  punch('limite', '2026-03-15');
  punch('recent', '2030-01-10');
  db.prepare('INSERT INTO audit_log(at,actor,action,resource,target) VALUES(?,?,?,?,?)').run(
    Date.parse('2026-01-01T08:00:00'),
    'boss',
    'mission-limite',
    'users',
    'worker',
  );
  assert.equal(engine.plan().policy.serviceYears, 5);
  assert.equal(engine.plan().hours.before, '2026-03-15');
  assert.equal(engine.run(), 0);
  assert.deepEqual(ids(), ['limite', 'recent']);
  assert.equal(traces('service-start'), 2);
  assert.equal(traces('mission-limite'), 1);
  assert.equal(traces('erase-pointages'), 1);
});
test('Durée des pointages réglable de 1 à 10 ans, conservée par le formulaire existant', (t) => {
  const { engine, admin, worker, punch, ids, setDay } = setup(t);
  punch('a', '2029-06-01');
  punch('b', '2030-06-01');
  for (const serviceYears of [0, 11, 2.5, '3'])
    assert.throws(() => engine.execute(admin, 'policy', { ...defaults, serviceYears }), { status: 400 });
  assert.throws(() => engine.execute(worker, 'policy', { ...defaults, serviceYears: 1 }), { status: 403 });
  engine.execute(admin, 'policy', { ...defaults, serviceYears: 1 });
  assert.equal(engine.plan().policy.serviceYears, 1);
  // L’écran des durées n’envoie pas ce réglage : il ne doit pas revenir au défaut.
  const { serviceYears, ...form } = defaults;
  assert.equal(serviceYears, 5);
  engine.execute(admin, 'policy', { ...form, clientMonths: 48 });
  assert.equal(engine.plan().policy.serviceYears, 1);
  setDay('2031-03-16');
  engine.run();
  assert.deepEqual(ids(), ['b']);
});
test('Une politique enregistrée avant ce réglage reçoit la durée par défaut', (t) => {
  const { serviceYears, ...legacy } = defaults;
  const { engine } = setup(t, legacy);
  assert.equal(engine.plan().policy.serviceYears, serviceYears);
});
