// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { store } = require('../lib/store');
const { allowed, init, punch, restrict, view } = require('../lib/equipe');
const { state, today } = require('../lib/business');
const { has, canReadJob } = require('../lib/droits');
function seed(t) {
  const s = store(':memory:', require('../seed'));
  init(s);
  t.after(() => s.db.close());
  return s;
}
test('Service en heure serveur, pause déduite et isolement du pointage des collègues', (t) => {
  const s = seed(t);
  const u = s.get('users', 'u2');
  punch(s, u, 'start', 1000);
  assert.throws(() => punch(s, u, 'start', 2000), { status: 409 });
  punch(s, u, 'pause', 3000);
  punch(s, u, 'resume', 4000);
  punch(s, u, 'finish', 9000);
  const r = view(s, u, today()).rows[0];
  assert.equal(r.end - r.start - r.paused, 7000);
  assert.deepEqual(view(s, s.get('users', 'u1'), today()).rows, []);
  assert.equal(view(s, s.get('users', 'u0'), today()).rows.length, 1);
});
test('Mission temporaire avec plafond de droits sur les visites attribuées et refus hors période', (t) => {
  const s = seed(t),
    u = s.get('users', 'u2');
  restrict(s, { id: u.id, from: '2000-01-01', to: '2099-12-31' });
  assert(!allowed(s, u, '2100-01-01'));
  assert(allowed(s, u));
  const data = state(s, u, false);
  assert(data.jobs.length > 0 && data.jobs.every((j) => j.userId === u.id && j.status !== 'done'));
  assert(data.clients.every((c) => !c.phone && !c.email));
  assert(!has(s, u, 'tournee_hors_ligne'));
  assert(!canReadJob(s, u, { status: 'done', userId: u.id }));
  assert.throws(() => restrict(s, { id: 'u0', clear: true }), { status: 403 });
  assert.throws(() => restrict(s, { id: u.id, from: '2099-12-31', to: '2099-12-31' }), { status: 409 });
  restrict(s, { id: u.id, clear: true });
  assert(has(s, u, 'tournee_hors_ligne'));
});
