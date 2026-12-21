// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../public/mobile');
function sample() {
  const state = {
    suite: true,
    me: { role: 'tech', id: 'u', rights: { tournee_hors_ligne: true } },
    jobs: [
      { id: 'a', version: 1, clientId: 's', date: '2026-10-10', status: 'planned', userId: 'u', lines: [] },
    ],
    clients: [{ id: 's', version: 1, name: 'Site fictif' }],
    equipment: [{ id: 'e', clientId: 's', name: 'Essai', version: 1 }],
  };
  const data = { ...t.prepare(state, '2026-10-10'), suite: true };
  return { state, data, item: data.items[0] };
}
test('F093 · après fermeture le brouillon reste chiffré et la procédure expire séparément', async () => {
  const { data, item } = sample();
  item.dirty = true;
  item.job.summary = 'Travail fictif';
  const salt = t.random(16),
    secret = crypto.randomUUID(),
    key = await t.derive(secret, salt);
  data.procedures = { until: Date.now() + 60000, docs: [{ body: 'Procédure fictive' }], stamp: 'v1' };
  const saved = await t.seal(data, key, salt);
  saved.scope = await t.scope(data, salt);
  assert(!JSON.stringify(saved).includes('fictif'));
  await assert.rejects(t.open(saved, crypto.randomUUID()));
  assert.deepEqual((await t.open(saved, secret)).data.procedures, data.procedures);
  assert.equal(await t.guidesAllowed(saved, { suite: true, procedureStamp: 'v1' }), true);
  assert.equal(await t.guidesAllowed(saved, { suite: true, procedureStamp: 'v2' }), false);
  saved.guides.until = 0;
  assert(t.purgePlans(saved));
  const copy = await t.open(saved, secret);
  assert(!copy.data.procedures);
  assert.equal(copy.data.items[0].job.summary, 'Travail fictif');
});
test('F094 · comparaison sans écriture ni accès après clôture ou retrait', () => {
  const { data, item, state } = sample();
  item.job.summary = 'Essai';
  assert.deepEqual(t.compare(data, item, state), [['Conclusion', 'Essai', '']]);
  state.jobs[0].version++;
  item.dirty = true;
  assert.throws(() => t.upload(data, item, state), /changé/);
  state.me.rights.tournee_hors_ligne = false;
  assert.throws(() => t.compare(data, item, state));
  state.me.rights.tournee_hors_ligne = true;
  state.jobs[0].status = 'done';
  assert.throws(() => t.compare(data, item, state));
});
test('F095 · file des photos à transmettre et action requise', () => {
  const { item } = sample();
  item.job.lines = [{ photos: ['/api/photos/p', 'local'] }];
  item.dirty = true;
  assert.match(t.queue(item), /1 photo/);
  item.finish = {};
  assert.match(t.queue(item), /attente/);
  item.pendingPower = true;
  assert.match(t.queue(item), /Action/);
});
test('F096 · signaler précisément une notice, un plan, une procédure et une photo absents', () => {
  const { item, data } = sample();
  assert.deepEqual(t.missing(data), []);
  item.equipment[0].catalogId = 'x';
  item.job.lines = [{ photos: ['/api/photos/p'] }];
  data.expected = { plans: 1, guides: 2 };
  assert.equal(t.missing(data).length, 4);
});
test('F097 · contrôles de cohérence avant signature', () => {
  const { item } = sample();
  assert.deepEqual(t.reviewIssues(item), []);
  item.pending = [{ oldId: 'e', name: 'Essai', serial: '' }];
  item.job.lines = [{ equipmentId: 'e', photos: [], replacement: { local: true }, checks: [{ photo: 1 }] }];
  assert.equal(t.reviewIssues(item).length, 2);
});
test('F093 · l’échéance de la copie ne se renouvelle pas avec la saisie et ne concerne pas les anciennes tournées', async () => {
  const { data } = sample(),
    secret = crypto.randomUUID(),
    salt = t.random(16),
    key = await t.derive(secret, salt);
  const first = await t.seal(data, key, salt);
  assert(!t.expired(first, first.deadline - 1));
  assert(t.expired(first, first.deadline));
  assert.equal(first.deadline, data.created + 30 * 86400000);
  const again = await t.seal({ ...data, suite: false, deadline: first.deadline }, key, salt);
  assert.equal(again.deadline, first.deadline);
  await assert.rejects(t.open({ ...first, deadline: first.deadline + 1 }, secret));
  const legacy = await t.seal({ ...data, suite: false }, key, salt);
  assert.equal(legacy.deadline, undefined);
});
