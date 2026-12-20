// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { history, filtered, csv, anniversary } = require('../public/consommation');
const { store } = require('../lib/store');
const { mutate } = require('../lib/business');
const source = 'Notice test, paragraphe 3';
const pile = { kind: 'pile', ref: 'P-TEST', qty: 2 };
function report({
  id = 'j1',
  date = '2024-02-28',
  time = '09:00',
  equipmentId = 'appareil',
  installed = '2024-01-31',
  power = [{ ...pile, months: 1 }],
  changes = [pile],
  line = {},
  item = {},
} = {}) {
  return {
    id,
    status: 'done',
    clientId: 'site',
    date,
    time,
    snapshot: {
      client: { name: 'Site test' },
      user: { name: 'Équipe' },
      equipment: [
        {
          id: equipmentId,
          name: 'Détecteur',
          model: 'D1',
          brand: 'Test',
          location: 'Entrée',
          installed,
          power,
          ...item,
        },
      ],
    },
    lines: [{ equipmentId, changes, ...line }],
  };
}

test('Une référence implantée garde la préconisation de sa fiche au jour de la clôture', (t) => {
  const s = store(':memory:', () => ({
    company: 'Test',
    users: [{ id: 'u0', role: 'admin', active: true, name: 'Direction' }],
  }));
  t.after(() => s.db.close());
  const actor = s.get('users', 'u0');
  const save = (table, body, id) =>
    s.atomic(() => mutate(s, actor, table, id ? 'PUT' : 'POST', id || null, body)).id;
  const clientId = save('clients', { name: 'Site', address: 'Adresse test', city: 'Ville test' });
  const catalogId = save('catalog', {
    name: 'Détecteur',
    kind: 'Alarme',
    brand: 'Test',
    model: 'D1',
    power: [{ ...pile, months: 0, replacementMonths: 12, autonomyMonths: 36, source }],
  });
  const equipmentId = save('equipment', {
    clientId,
    catalogId,
    installed: '2024-02-29',
    serial: 'SERIE-TEST',
  });
  const jobId = save('jobs', {
    clientId,
    userId: actor.id,
    date: '2025-02-27',
    time: '09:00',
    duration: 30,
    type: 'Maintenance',
    status: 'done',
    summary: 'Test',
    lines: [{ equipmentId, changes: [{ ...pile, qty: 3 }] }],
  });
  const [entry] = history(s.list('jobs'));
  assert.equal(entry.id, jobId);
  assert.equal(entry.origin, 'fabricant');
  assert.equal(entry.basis, 'installation');
  assert.equal(entry.source, source);
  assert.equal(entry.expected, '2025-02-28');
  assert.equal(entry.early, 1);
  assert.equal(entry.excess, 1);
  assert.equal(entry.flags.length, 2);
  save('equipment', { ...s.get('equipment', equipmentId), power: [{ ...pile, months: 3 }] }, equipmentId);
  assert.deepEqual(history(s.list('jobs')), [entry]);
});
test('Mois calendaires, fin de mois et changements à la date exacte du seuil', () => {
  assert.equal(anniversary('2023-01-31', 1), '2023-02-28');
  assert.equal(anniversary('2024-01-31', 1), '2024-02-29');
  assert.equal(anniversary('2024-02-29', 12), '2025-02-28');
  assert.equal(anniversary('2025-03-31', -1), '2025-02-28');
  const [early] = history([report()]);
  assert.equal(early.elapsed, 28);
  assert.equal(early.expectedDays, 29);
  assert.equal(early.early, 1);
  assert.match(early.flags[0], /1 j avant/);
  const [exact] = history([report({ date: '2024-02-29' })]);
  assert.equal(exact.early, 0);
  assert.deepEqual(exact.flags, []);
  const [same] = history([report({ date: '2024-01-31' })]);
  assert.equal(same.expected, null);
  assert.deepEqual(same.flags, []);
});
test('Le seuil de l’entreprise prime. Une autonomie annoncée ou un document absent ne définit aucun seuil', () => {
  const row = (extra) => history([report({ power: [{ ...pile, ...extra }] })])[0];
  const company = row({ months: 3, replacementMonths: 12, autonomyMonths: 18, source });
  assert.equal(company.origin, 'entreprise');
  assert.equal(company.months, 3);
  assert.equal(company.manufacturerMonths, 12);
  assert.equal(company.expected, '2024-04-30');
  const documented = row({ replacementMonths: 6, source });
  assert.equal(documented.origin, 'fabricant');
  assert.equal(documented.expected, '2024-07-31');
  const indicative = row({ autonomyMonths: 24, source });
  assert.equal(indicative.autonomyMonths, 24);
  for (const unknown of [
    indicative,
    row({ replacementMonths: 12 }),
    row({ replacementMonths: 12, source: ' ' }),
    row({ months: 0 }),
  ]) {
    assert.equal(unknown.origin, 'inconnu');
    assert.equal(unknown.expected, null);
    assert.equal(unknown.flags.length, 0);
  }
  const [excess] = history([report({ power: [pile], changes: [{ ...pile, qty: 5 }] })]);
  assert.equal(excess.excess, 3);
  assert.deepEqual(excess.flags, ['5 au lieu de 2']);
});
test('Références indépendantes par appareil et type, historique complet avant le filtre de période', () => {
  const cell = { ...pile, kind: 'batterie', qty: 1 };
  const b = { ...pile, ref: 'B' };
  const power = [
    { ...pile, months: 1 },
    { ...cell, months: 6 },
    { ...b, months: 4 },
  ];
  const previous = report({ id: 'j0', date: '2024-02-20', power });
  const next = report({
    id: 'j2',
    date: '2024-03-19',
    power,
    changes: [{ ...pile, ref: ' p-test ' }, b, cell],
  });
  const other = report({ id: 'j3', date: '2024-03-19', equipmentId: 'autre', power });
  const rows = history([next, other, previous]);
  const current = filtered(rows, {
    from: '2024-03-01',
    device: 'appareil',
    kind: 'pile',
    ref: 'pile:P-TEST',
    flagged: '1',
  });
  assert.equal(current.length, 1);
  assert.equal(current[0].basis, 'rapport');
  assert.equal(current[0].previous, '2024-02-20');
  assert.equal(current[0].early, 1);
  assert.equal(filtered(rows, { kind: 'batterie' })[0].previous, '2024-01-31');
  assert.equal(filtered(rows, { ref: 'pile:B' })[0].previous, '2024-01-31');
  assert.equal(filtered(rows, { device: 'autre' })[0].previous, '2024-01-31');
  assert.equal(filtered(rows, { model: 'TEST · D1', site: 'site', origin: 'entreprise' }).length, 5);
});
test('Un remplacement conserve l’ancien historique et démarre celui du nouvel appareil à sa pose', () => {
  const first = report();
  const swap = report({
    id: 'swap',
    date: '2024-03-04',
    changes: [],
    line: { replacement: { next: { id: 'nouveau' } } },
  });
  const next = report({
    id: 'new',
    equipmentId: 'nouveau',
    date: '2024-03-09',
    installed: '',
    item: { replaces: 'appareil' },
    line: { previousDates: { pile: '2024-02-28' } },
  });
  const rows = history([first, swap, next]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].basis, 'remplacement');
  assert.equal(rows[0].previous, '2024-03-04');
  assert.equal(rows[0].expected, '2024-04-04');
  assert.equal(rows[0].elapsed, 5);
  assert.equal(rows[0].retired, false);
  assert.equal(filtered(rows, { reason: 'retired' })[0].id, 'j1');
});
test('Une date de fiche ambiguë ou une ancienne case sans quantité ne crée pas de faux signal', () => {
  const date = '2024-02-12';
  const legacy = report({ id: 'ancienne', date, changes: [], line: { battery: true } });
  const latest = report({ line: { previousDates: { pile: date } } });
  const [recent, unknown] = history([legacy, latest]);
  assert.equal(unknown.qty, 0);
  assert.equal(unknown.origin, 'inconnu');
  assert.equal(recent.expected, null);
  assert.deepEqual(recent.flags, []);
  const [manual] = history([latest]);
  assert.equal(manual.previous, date);
  assert.equal(manual.basis, 'fiche');
  const first = report({
    power: [
      { ...pile, months: 2 },
      { ...pile, ref: 'B' },
    ],
    installed: '',
    line: { previousDates: { pile: date } },
  });
  assert.equal(history([first])[0].expected, null);
  assert.equal(
    history([
      { ...first, archivedOn: '2024-04-01' },
      { ...first, status: 'active' },
    ]).length,
    0,
  );
});
test('Filtres du CSV, données réelles et attendues, neutralisation des formules et exclusion des numéros SIM', () => {
  const row = report({
    power: [{ ...pile, source: '=Test document', replacementMonths: 1, autonomyMonths: 60 }],
    changes: [{ ...pile, qty: 4 }],
    item: { sim: 'INTERNE', sim2: 'CONFIDENTIEL' },
  });
  const other = report({
    id: 'autre',
    equipmentId: 'autre',
    changes: [{ ...pile, ref: 'Inconnue', qty: 1 }],
  });
  const data = history([row, other]);
  assert.equal(filtered(data, { reason: 'incomplete' })[0].id, 'autre');
  assert.equal(filtered(data, { reason: 'delay' }).length, 1);
  const result = csv(filtered(data, { reason: 'quantity', origin: 'fabricant' }));
  assert.match(result, /Quantité prévue par élément/);
  assert.match(result, /Durée attendue/);
  assert.match(result, /2024-02-29/);
  assert.match(result, /4 au lieu de 2/);
  assert.match(result, /Remplacement préconisé par le fabricant/);
  assert.ok(result.includes(`"'=Test document"`));
  assert.doesNotMatch(result, /INTERNE|CONFIDENTIEL|Inconnue/);
});
test('Affichage du comparatif, alertes regroupées et filtre par motif en vue technicien', () => {
  const vm = require('node:vm');
  const script = require('node:fs').readFileSync(require.resolve('../public/consommation'), 'utf8');
  const cell = { ...pile, kind: 'batterie', qty: 1 };
  const active = report({
    power: [
      { ...pile, replacementMonths: 1, source: 'Notice <test>' },
      { ...cell, months: 3 },
    ],
    changes: [pile, { ...cell, qty: 2 }],
  });
  const previous = report({ id: 'j2', equipmentId: 'ancien' });
  const nodes = new Map();
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, { value: '' });
    return nodes.get(id);
  };
  const escaped = (x) => String(x).replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const ui = vm.runInNewContext(script + '\nConsommation;', {
    db: { jobs: [active, previous], equipment: [], retired: [{ id: 'ancien' }], clients: [] },
    now: () => '2024-03-01',
    filter: '',
    $,
    esc: escaped,
    join: (...items) => items.filter(Boolean).map(escaped).join(' · '),
    titlebar: () => '',
    format: (s) => s,
    option: () => '',
    icon: () => '',
    act: (_, html) => html,
    empty: (msg) => msg,
    cap: (s) => s,
  });
  const alerts = [];
  ui.alerts((...args) => alerts.push(args));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0][0], 'usage:appareil');
  assert.match(alerts[0][3], /autre\(s\) référence/);
  assert.match(ui.page(), /usage-origin/);
  ui.bind();
  const html = () => $('#power-body').innerHTML;
  assert.match(html(), /28 j écoulés/);
  assert.match(html(), /29 j attendus/);
  assert.match(html(), /Notice &lt;test&gt;/);
  assert.doesNotMatch(html(), /Notice <test>/);
  $('#usage-reason').value = 'quantity';
  $('#usage-reason').onchange();
  assert.match(html(), /2 au lieu de 1/);
  assert.doesNotMatch(html(), /Notice &lt;test&gt;/);
  $('#usage-kind').value = 'pile';
  $('#usage-kind').onchange();
  assert.equal($('#export-usage').disabled, true);
});
