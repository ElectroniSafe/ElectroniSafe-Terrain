// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { amplitude } = require('../lib/amplitude');

function tour(visits, trips, base = { id: 'base' }) {
  const incomplete = trips.includes(null);
  return amplitude({
    stops: visits.map(([time, duration]) => ({ time, duration })),
    base,
    legs: trips.map((minutes) => ({ minutes })),
    incomplete,
    minutes: incomplete ? null : trips.reduce((a, b) => a + b, 0),
    work: visits.reduce((total, [, duration]) => total + duration, 0),
  });
}

test('pas d’amplitude pour une journée vide ou un trajet inconnu', () => {
  assert.equal(tour([], []), null);
  assert.equal(tour([['09:00', 45]], [20, null]), null);
  assert.equal(
    tour(
      [
        ['09:00', 45],
        ['10:30', 15],
      ],
      [null],
      null,
    ),
    null,
  );
});

test('une intervention tient compte des durées différentes de l’aller et du retour', () => {
  assert.deepEqual(tour([['09:00', 45]], [20, 35]), {
    start: 520,
    end: 620,
    span: 100,
    idle: 0,
    conflict: false,
  });
});

test('sans point de départ, seuls les rendez-vous et leurs intervalles sont couverts', () => {
  assert.deepEqual(tour([['08:00', 90]], [], null), {
    start: 480,
    end: 570,
    span: 90,
    idle: 0,
    conflict: false,
  });
  assert.deepEqual(
    tour(
      [
        ['08:00', 90],
        ['11:00', 45],
      ],
      [10],
      null,
    ),
    {
      start: 480,
      end: 705,
      span: 225,
      idle: 80,
      conflict: false,
    },
  );
});

test('l’amplitude inclut les trajets, les durées sur site et les temps libres entre les visites', () => {
  const visits = [
    ['09:15', 45],
    ['11:10', 90],
    ['13:15', 30],
  ];
  assert.deepEqual(tour(visits, [20, 30, 35, 55]), {
    start: 535,
    end: 880,
    span: 345,
    idle: 40,
    conflict: false,
  });
});

test('les rendez-vous trop proches décalent le retour sauf si une attente résorbe le retard', () => {
  const visits = [
    ['09:00', 60],
    ['10:10', 20],
  ];
  const trips = [15, 35, 15, 25];
  assert.deepEqual(tour([...visits, ['10:50', 30]], trips), {
    start: 525,
    end: 725,
    span: 200,
    idle: 0,
    conflict: true,
  });
  assert.deepEqual(tour([...visits, ['11:50', 30]], trips), {
    start: 525,
    end: 765,
    span: 240,
    idle: 40,
    conflict: true,
  });
});

test('les horaires franchissant minuit restent ordonnés et la durée est complète', () => {
  assert.deepEqual(tour([['00:05', 15]], [20, 10]), {
    start: -15,
    end: 30,
    span: 45,
    idle: 0,
    conflict: false,
  });
  assert.deepEqual(tour([['23:30', 20]], [15, 25]), {
    start: 1395,
    end: 1455,
    span: 60,
    idle: 0,
    conflict: false,
  });
});
