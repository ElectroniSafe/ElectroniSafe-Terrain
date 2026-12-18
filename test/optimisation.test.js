// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { propose } = require('../lib/optimisation');

const job = (id, duration = 40, time = '09:00', city = 'Chambéry') => ({ id, duration, time, city });
const base = { id: 'base', city: 'Chambéry' };
const nearby = () => ({ km: 4, minutes: 10 });
const ids = (result) => result.scheduled.map(({ id }) => id);

test('regrouper les sites de Chambéry et réserver Albertville pour une autre tournée', () => {
  const far = job('Albertville', 40, '09:00', 'Albertville');
  const local = ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => job(id));
  const candidates = [far, ...local];
  const leg = (a, b) => (a.city === b.city ? nearby() : { km: 42, minutes: 38 });
  const five = propose({ candidates, leg, limit: 5 });
  assert.deepEqual(ids(five).sort(), ['A', 'B', 'C', 'D', 'E']);
  const day = propose({ candidates, leg, limit: 10 });
  assert.deepEqual(ids(day).sort(), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(day, propose({ candidates, leg, limit: 10 }));
  assert.deepEqual(ids(propose({ candidates: [far], leg, base })), ['Albertville']);
});

test('les heures fixes restent intactes avec insertion avant, entre et après les rendez-vous', () => {
  const fixed = [job('F2', 30, '10:30'), job('F1', 30, '09:00')];
  const candidates = ['A', 'B', 'C', 'D'].map((id) => job(id));
  const before = structuredClone({ fixed, candidates });
  const input = { fixed, candidates, leg: nearby, start: 480, end: 720, base };
  const { scheduled } = propose(input);
  assert.deepEqual(scheduled, [
    { id: 'A', time: '08:10' },
    { id: 'B', time: '09:40' },
    { id: 'C', time: '11:10' },
  ]);
  assert.deepEqual({ fixed, candidates }, before);
  assert.equal(propose({ ...input, end: 719 }).scheduled.length, 2);
  assert.equal(propose({ ...input, limit: 1 }).scheduled.length, 1);
});

test('le choix tient compte à la fois des kilomètres et du temps de route dans chaque sens', () => {
  // ABC est le plus court en km, ACB le plus rapide. BAC évite les deux extrêmes.
  const costs = { AB: [1, 20], BC: [1, 20], BA: [4, 3], AC: [5, 1], CB: [80, 1], CA: [60, 2] };
  const leg = (a, b) => {
    const [km, minutes] = costs[a.id + b.id];
    return { km, minutes };
  };
  const candidates = [job('A'), job('B'), job('C')];
  assert.deepEqual(propose({ candidates, leg }).scheduled, [
    { id: 'B', time: '08:30' },
    { id: 'A', time: '09:13' },
    { id: 'C', time: '09:54' },
  ]);
});

test('le départ et le retour à la base consomment chacun leur durée réelle', () => {
  const leg = (a) => ({ minutes: a === base ? 5 : 20, km: 5 });
  const input = { candidates: [job('A')], leg, start: 480, end: 545 };
  assert.deepEqual(propose({ ...input, base }).scheduled, [{ id: 'A', time: '08:05' }]);
  assert.deepEqual(propose({ ...input, base, end: 544 }).scheduled, []);
  assert.deepEqual(propose({ ...input, end: 520 }).scheduled, [{ id: 'A', time: '08:00' }]);
  assert.deepEqual(propose({ ...input, end: 519 }).scheduled, []);
});

test('un trajet inconnu ou un rendez-vous déjà incompatible ne vaut jamais zéro minute', () => {
  const candidates = [job('A')];
  const fixed = [job('F', 60, '09:30')];
  const leg = (a, b) => (a.id === 'A' && b.id === 'F' ? null : nearby());
  const input = { candidates, fixed, leg, start: 510, end: 630 };
  const noRoute = propose(input);
  assert.deepEqual(noRoute.scheduled, []);
  assert.match(noRoute.reason, /trajets connus/);
  assert.deepEqual(propose({ ...input, end: 680 }).scheduled, [{ id: 'A', time: '10:40' }]);
  assert.deepEqual(propose({ ...input, base, leg: () => null }).scheduled, []);
  assert.deepEqual(propose({ ...input, base, leg: () => ({ minutes: -1, km: 0 }) }).scheduled, []);
  const overlap = [job('F1', 60, '09:00'), job('F2', 30, '10:05')];
  const conflict = propose({ candidates, fixed: overlap, leg: nearby });
  assert.deepEqual(conflict.scheduled, []);
  assert.match(conflict.reason, /existants/);
});

test('la recherche envisage plusieurs ordres même si la première visite est plus coûteuse', () => {
  const candidates = [job('A', 25), job('B', 25), job('C', 25)];
  const leg = (a, b) => {
    const minutes = { baseB: 6, BA: 2, AC: 2, Cbase: 2, baseC: 1, baseA: 1 }[a.id + b.id] ?? 19;
    return { km: 2, minutes };
  };
  assert.deepEqual(ids(propose({ candidates, base, leg, start: 480, end: 567 })), ['B', 'A', 'C']);
});

test('trente candidatures, dix propositions au maximum et un seul calcul par trajet orienté', () => {
  const candidates = Array.from({ length: 30 }, (_, i) => job(String(i), 15));
  const calls = new Set();
  const leg = (a, b) => {
    const pair = a.id + '/' + b.id;
    assert(!calls.has(pair));
    calls.add(pair);
    return nearby();
  };
  const result = propose({ candidates, leg, base, limit: 10 });
  assert.deepEqual(
    ids(result),
    candidates.slice(0, 10).map((j) => j.id),
  );
  assert(calls.size <= 31 * 30);
});

test('la proposition du jour ne commence jamais avant l’heure actuelle, même avec un premier rendez-vous passé', () => {
  const input = {
    fixed: [job('ancien', 30, '09:00')],
    candidates: [job('nouveau')],
    leg: nearby,
    earliest: 14 * 60,
  };
  assert.deepEqual(propose(input).scheduled, [{ id: 'nouveau', time: '14:10' }]);
  assert.deepEqual(propose({ ...input, end: 14 * 60 + 40 }).scheduled, []);
});
