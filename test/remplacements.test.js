// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const changes = require('../public/remplacements');
const tour = require('../public/mobile');
const { createPdf } = require('../lib/rapports');

const pile = { kind: 'pile', ref: 'CR123A', qty: 2 };
const battery = { kind: 'batterie', ref: '12 V 7 Ah', qty: 1 };
test('regrouper les quantités réelles par type et référence sans extrapoler les anciennes cases', () => {
  const lines = [
    { changes: [pile, battery] },
    {
      changes: [
        { ...pile, qty: 4, ref: ' cr123a ' },
        { ...battery, ref: '12 V  7 ah' },
      ],
    },
    { changes: [{ ...pile, kind: 'batterie' }] },
    { battery: true },
    { action: 'Contrôle' },
  ];
  const totals = changes.totals(lines);
  assert.deepEqual(totals, [
    { ...pile, qty: 6 },
    { ...battery, qty: 2 },
    { ...pile, kind: 'batterie' },
  ]);
  assert.equal(changes.counts(totals), '6 piles · 4 batteries');
  assert.deepEqual(changes.details(lines[0], '01/02/2026'), [
    'Piles remplacées le 01/02/2026 · 2 × CR123A',
    'Batteries remplacées le 01/02/2026 · 1 × 12 V 7 Ah',
  ]);
  assert.deepEqual(changes.details(lines[3], '01/02/2026'), ['Piles remplacées le 01/02/2026']);
  assert.equal(changes.counts(changes.totals([{ battery: true }])), '');
  assert.equal(pile.qty, 2);
});

test('les quantités modifiées et les substitutions survivent à la reprise du brouillon', () => {
  const power = [pile, { ...pile, ref: 'AA' }, battery];
  const saved = [
    { ...pile, ref: 'AAA', qty: 4 },
    { ...pile, qty: 1 },
  ];
  const rows = changes.options({ power }, { changes: saved, battery: true });
  assert.deepEqual(
    rows.map((r) => r.saved),
    [saved[1], saved[0], null],
  );
  assert.deepEqual(
    rows.map((r) => r.preset),
    power,
  );
  assert.equal(changes.options({ power }, { battery: true })[0].saved.ref, '');
  assert.equal(changes.options({}, {}).length, 2);
  assert.equal(changes.options({}, { changes: [battery] })[0].saved.qty, 1);
});

test('la tournée conserve les alimentations requises et bloque tout brouillon incomplet', () => {
  const state = {
    me: { id: 't', role: 'tech' },
    clients: [{ id: 'c', version: 1 }],
    jobs: [
      { id: 'j', userId: 't', clientId: 'c', version: 2, date: '2026-03-25', status: 'active', lines: [] },
    ],
    equipment: [{ id: 'e', clientId: 'c', version: 4, accumulator: '2025-03-01', power: [battery, pile] }],
  };
  state.jobs[0].lines.push({
    equipmentId: 'e',
    replacement: { description: 'Remplacement prévu', next: { sim: '01234567890123456789' } },
    changes: [battery],
    photos: [],
  });
  const data = tour.prepare(state, '2026-03-25');
  const [item] = data.items;
  assert.deepEqual(item.equipment[0].power, [battery, pile]);
  assert.equal(item.equipment[0].accumulator, '2025-03-01');
  item.dirty = true;
  item.pendingPower = true;
  assert.throws(() => tour.upload(data, item, state), /Complétez/);
  item.pendingPower = false;
  assert.deepEqual(item.job.lines[0].replacement, { description: 'Remplacement prévu' });
  assert.deepEqual(tour.upload(data, item, state).lines[0].changes, [battery]);
});

test('le PDF accepte des lignes avec piles, batteries et remplacement de matériel', async () => {
  const job = {
    id: 'rapport',
    date: '2026-03-25',
    time: '10:00',
    duration: 60,
    type: 'Maintenance',
    summary: 'Essais effectués',
    snapshot: {
      company: 'Essai',
      user: { name: 'Technicien' },
      client: { name: 'Site', address: 'Adresse du site', city: 'Ville' },
      equipment: [{ id: 'e', name: 'Centrale' }],
    },
    lines: [
      {
        equipmentId: 'e',
        changes: [pile, battery],
        replacement: { description: 'Matériel remplacé' },
        photos: [],
      },
    ],
  };
  const pdf = await createPdf(null, job, null, true);
  assert.equal(pdf.toString('ascii', 0, 4), '%PDF');
});
