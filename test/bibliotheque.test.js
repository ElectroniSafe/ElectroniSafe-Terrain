// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { mutate, state } = require('../lib/business');
const rights = require('../lib/droits');
const { service } = require('../lib/bibliotheque');
const example = require('../exemples/bibliotheque.json');
const demo = () => structuredClone(example);
function fixture(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  const customerId = s.insert('customers', { name: 'Compte test' });
  s.insert('clients', { customerId, name: 'Site test' }, 'site');
  s.insert('users', { role: 'admin', active: true }, 'admin');
  s.insert('users', { role: 'tech', active: true }, 'tech');
  const actor = s.get('users', 'admin'),
    tech = s.get('users', 'tech');
  const log = [],
    security = { log: (...fields) => log.push(fields) };
  const clock = { time: 0 };
  const signedIn = (req) => req.user;
  const route = service({ database: s, signedIn, security, clock: () => clock.time });
  async function send(action, body, user = actor) {
    const req = Readable.from([Buffer.from(JSON.stringify(body))]);
    req.headers = { 'content-type': 'application/json' };
    req.method = 'POST';
    req.user = user;
    let answer;
    const res = {
      writeHead(status) {
        assert.equal(status, 200);
      },
      end(data) {
        answer = JSON.parse(data);
      },
    };
    if (action === 'profile') await rights.route(s, security, signedIn, req, res, '/api/droits/assign');
    else await route(req, res, '/api/bibliotheque/' + action);
    return answer;
  }
  const review = (data = demo()) => send('preview', data);
  const save = (plan, selected = [0], options = {}) =>
    send('save', { token: plan.token, selected, ...options });
  const models = () => s.list('catalog').sort((a, b) => a.model.localeCompare(b.model));
  const write = (table, params, id = null, method = id ? 'PUT' : 'POST', who = actor) =>
    s.atomic(() => mutate(s, who, table, method, id, params));
  const item = (catalogId, extra = {}) => write('equipment', { clientId: 'site', catalogId, ...extra }).id;
  const toggle = (row, active) => send('toggle', { id: row.id, version: row.version, active });
  return { s, send, clock, actor, tech, log, review, save, models, write, item, toggle };
}
test('Aperçu de démonstration sans écriture, import sélectif, réimport identique et journal minimal', async (t) => {
  const { review, save, models, log } = fixture(t);
  const plan = await review();
  assert.equal(plan.rows.length, 2);
  assert.deepEqual(models(), []);
  assert.deepEqual(await save(plan, [1]), { created: 1, activated: 0, updated: 0 });
  assert.equal(models()[0].model, demo().items[1].model);
  assert.equal(models()[0].power[0].months, 0);
  assert.equal(models()[0].power[0].replacementMonths, undefined);
  assert.ok(models()[0].power[0].autonomyMonths);
  assert.equal(models()[0].library.active, true);
  await assert.rejects(save(plan, [0]), { status: 409 });
  const second = await review();
  assert.equal(second.rows[1].existingId, models()[0].id);
  assert.equal(second.rows[1].update, false);
  assert.deepEqual(await save(second, [0, 1]), { created: 1, activated: 0, updated: 0 });
  assert.equal(models().length, 2);
  assert.deepEqual(
    log.map(([, action]) => action),
    ['bibliotheque-import', 'bibliotheque-import'],
  );
  assert.equal(JSON.stringify(log).includes(demo().supplier), false);
});
test('Validation documentaire, liens HTTPS, bornes, doublons et champs impossibles à importer', async (t) => {
  const { review, models } = fixture(t);
  const sample = demo().items[0];
  for (const input of [
    { supplier: '', items: [sample] },
    { supplier: 'test', items: [] },
    { supplier: 'test', items: Array(501).fill(sample) },
    { supplier: 'test', items: [sample, { ...sample, brand: sample.brand.toLowerCase() }] },
    { supplier: 'test', items: [{ ...sample, photo: 'interdit' }] },
    { supplier: 'test', items: [{ ...sample, sheet: { url: 'http://example.invalid' } }] },
    { supplier: 'test', items: [{ ...sample, sheet: { url: 'https://test@example.invalid/' } }] },
    { supplier: 'test', items: [{ ...sample, sheet: { description: 'a'.repeat(5001) } }] },
    ...[
      { qty: 0 },
      { months: 241 },
      { replacementMonths: -1 },
      { autonomyMonths: 241 },
      { source: '' },
      { source: '  ' },
      { source: undefined },
      { source: 'x'.repeat(501) },
    ].map((values) => ({
      supplier: 'test',
      items: [{ ...sample, power: [{ ...sample.power[0], ...values }] }],
    })),
  ])
    await assert.rejects(review(input), { status: 400 });
  await assert.rejects(review({ supplier: 'test', items: [], oversize: 'x'.repeat(2 * 1024 * 1024) }), {
    status: 413,
  });
  assert.deepEqual(models(), []);
  const accepted = await review({
    supplier: 'test',
    items: [{ ...sample, sheet: { url: 'https://example.invalid/fiche' } }],
  });
  assert.equal(accepted.rows[0].sheet.url, 'https://example.invalid/fiche');
});
test('Modèles locaux et autres fournisseurs protégés, conflits de famille ou composition et concurrence', async (t) => {
  const { write, review, save, models } = fixture(t);
  const file = demo();
  const prior = await review();
  write('catalog', file.items[1]);
  await assert.rejects(save(prior), { status: 409 });
  const current = await review();
  assert.equal(current.rows[1].warning, 'Modèle local protégé');
  await assert.rejects(save(current, [0, 1]), { status: 409 });
  assert.equal(models().length, 1);
  await save(current, [0]);
  const before = models();
  await assert.rejects(save(await review({ ...file, supplier: 'Autre fournisseur' })), { status: 409 });
  file.items[0].power[0].qty++;
  await assert.rejects(save(await review(file)), { status: 409 });
  file.items[0].name = 'Autre nom';
  await assert.rejects(save(await review(file)), { status: 409 });
  assert.deepEqual(models(), before);
});
test('Désactivation atomique et réactivation, appareils installés conservés, nouvelles utilisations bloquées', async (t) => {
  const { s, send, review, save, models, write, item, toggle } = fixture(t);
  await save(await review(), [0, 1]);
  const [first, second] = models();
  const id = item(first.id);
  const original = s.get('equipment', id);
  const batch = models().map((m) => ({ id: m.id, version: m.version, active: false }));
  await assert.rejects(send('toggle', { items: [batch[0], { ...batch[1], version: 99 }] }), { status: 409 });
  assert.deepEqual(models(), [first, second]);
  await assert.rejects(send('toggle', { items: [batch[0], batch[0]] }), { status: 400 });
  assert.deepEqual(await send('toggle', { items: batch }), { changed: 2 });
  assert.deepEqual(s.get('equipment', id), original);
  assert.throws(() => item(first.id), { status: 409 });
  write('equipment', { ...original, location: 'Couloir' }, id);
  assert.equal(s.get('equipment', id).location, 'Couloir');
  assert.deepEqual(await save(await review(), [0]), { created: 0, activated: 1, updated: 0 });
  assert.ok(item(first.id));
  await assert.rejects(toggle(second, true), { status: 409 });
  await toggle(s.get('catalog', second.id), true);
  assert.equal(s.get('catalog', second.id).library.active, true);
});
test('Révision documentaire confirmée, seuil local conservé et indépendance de la fiche installée', async (t) => {
  const { s, send, review, save, models, item, log } = fixture(t);
  await save(await review());
  const [first] = models();
  const { kind, ref } = first.power[0];
  await send('threshold', { id: first.id, version: first.version, items: [{ kind, ref, months: 11 }] });
  const previous = models()[0];
  const installed = item(first.id);
  const file = demo();
  Object.assign(file.items[0].power[0], {
    replacementMonths: 20,
    autonomyMonths: 36,
    months: 10,
    source: 'Exemple fictif, révision 2',
  });
  file.items[0].sheet.description = 'Révision documentaire de démonstration';
  const plan = await review(file);
  assert.equal(plan.rows[0].update, true);
  assert.equal(plan.rows[0].power[0].months, 11);
  await assert.rejects(save(plan), { status: 409 });
  assert.deepEqual(models()[0], previous);
  assert.deepEqual(await save(plan, [0], { confirmUpdates: true }), { created: 0, activated: 0, updated: 1 });
  assert.deepEqual(s.get('equipment', installed).power, previous.power);
  const recent = s.get('equipment', item(first.id));
  assert.equal(recent.power[0].months, 11);
  assert.equal(recent.power[0].replacementMonths, 20);
  assert.equal(recent.power[0].autonomyMonths, 36);
  assert.equal(log.at(-1)[1], 'bibliotheque-mise-a-jour');
  const forged = item(first.id, {
    power: [{ kind, ref, qty: 1, months: 12, source: 'Autre', replacementMonths: 99 }],
  });
  assert.equal(s.get('equipment', forged).power[0].replacementMonths, 20);
});
test('Routes réservées au responsable même pour un technicien ayant le droit de modifier le catalogue', async (t) => {
  const { send, review, save, tech, write, models, clock } = fixture(t);
  await send('profile', {
    id: 'tech',
    version: 0,
    profile: 'technicien',
    overrides: { modifier_catalogue: true },
  });
  const prior = await review();
  await save(prior);
  const [first] = models();
  for (const path of ['preview', 'save', 'toggle', 'threshold'])
    await assert.rejects(send(path, {}, tech), { status: 403 });
  assert.throws(() => write('catalog', first, first.id, 'PUT', tech), { status: 403 });
  assert.throws(() => write('catalog', {}, first.id, 'DELETE', tech), { status: 403 });
  assert.throws(() => write('catalog', first), { status: 403 });
  const plan = await review();
  await assert.rejects(send('save', { token: plan.token, selected: [1] }, { id: 'other', role: 'admin' }), {
    status: 409,
  });
  await assert.rejects(save(plan, [1, 1]), { status: 400 });
  clock.time = 10 * 60 * 1000;
  await assert.rejects(save(plan, [1]), { status: 409 });
});
test('Lecture limitée aux fiches documentées et références posées pour un apprenti sans accès au catalogue complet', async (t) => {
  const { s, send, tech, review, save, item, write, models, toggle } = fixture(t);
  await save(await review(), [0, 1]);
  const [first, second] = models();
  assert.equal(state(s, tech, false).catalog[0].library.supplier, undefined);
  write('catalog', { name: 'Modèle local', kind: 'Autre', brand: 'Interne', model: 'Autre' });
  await send('profile', { id: 'tech', version: 0, profile: 'apprenti', overrides: {} });
  assert.deepEqual(state(s, tech, false).catalog, []);
  assert.equal(state(s, tech, false).catalogSheets.length, 2);
  const id = item(first.id);
  await toggle(first, false);
  assert.deepEqual(
    state(s, tech, false).catalogSheets.map((c) => c.id),
    [second.id],
  );
  s.insert(
    'jobs',
    { clientId: 'site', userId: 'tech', status: 'planned', date: '2030-01-01', time: '09:45' },
    'visit',
  );
  const view = state(s, tech, false);
  assert.equal(view.equipment[0].id, id);
  assert.equal(view.catalogSheets.length, 2);
  assert.equal(view.catalogSheets.find((c) => c.id === first.id).sheet.description, first.sheet.description);
  assert.equal(JSON.stringify(view).includes(demo().supplier), false);
  assert.deepEqual(state(s, null, false).catalog, []);
});
test('Fiches du jour disponibles dans la préparation hors ligne, même sans droit d’installation', async (t) => {
  const { s, send, tech, review, save, item, models, toggle } = fixture(t);
  const { prepare } = require('../lib/tournee');
  await save(await review(), [0, 1]);
  const [first, second] = models();
  item(first.id);
  await toggle(first, false);
  s.insert(
    'jobs',
    {
      clientId: 'site',
      userId: 'tech',
      status: 'planned',
      date: '2030-01-01',
      time: '09:45',
      type: 'Maintenance',
      duration: 60,
      lines: [],
    },
    'visit',
  );
  const normal = prepare(s, tech, '2030-01-01');
  assert.equal(normal.catalog.find((c) => c.id === first.id).library.active, false);
  assert.equal(normal.catalog.find((c) => c.id === second.id).sheet.description, second.sheet.description);
  await send('profile', {
    id: 'tech',
    version: 0,
    profile: 'apprenti',
    overrides: { tournee_hors_ligne: true },
  });
  const readOnly = prepare(s, tech, '2030-01-01');
  assert.equal(readOnly.catalog, undefined);
  assert.equal(readOnly.catalogSheets.length, 2);
  assert.deepEqual(readOnly.catalogSheets.find((c) => c.id === first.id).power, first.power);
  assert.equal(readOnly.capabilities.add, false);
  assert.equal(JSON.stringify(readOnly).includes(demo().supplier), false);
});
test('Le seuil est réservé au modèle choisi, sans changement de composition ni de source', async (t) => {
  const { send, review, save, models } = fixture(t);
  await save(await review());
  const [row] = models();
  const { kind, ref } = row.power[0];
  const input = { kind, ref, months: 8 };
  for (const items of [
    [],
    [input, input],
    [{ ...input, months: -1 }],
    [{ ...input, ref: 'Autre' }],
    [{ ...input, source: 'Autre' }],
  ]) {
    await assert.rejects(send('threshold', { id: row.id, version: row.version, items }), { status: 400 });
  }
  assert.deepEqual(models()[0], row);
});

test('Gamme conservée en réserve puis activée sans réimport, sans toucher aux fiches en cours', async (t) => {
  const { review, save, models, log, toggle, item } = fixture(t);
  const initial = await save(await review(), [], { keepInactive: true });
  assert.equal(initial.inactive, 2);
  const [a, b] = models();
  assert.equal(a.library.active, false);
  assert.equal(b.library.active, false);
  assert.throws(() => item(a.id));
  await toggle(a, true);
  assert.ok(item(a.id));
  assert.equal(models()[1].library.active, false);
  await assert.rejects(save(await review(), [], { keepInactive: true }), { status: 400 });
  assert.equal(models()[0].library.active, true);
  assert.equal(models().length, 2);
  assert.equal(log.filter((entry) => entry.includes('bibliotheque-reserve')).length, 2);
});

test('Tableur fournisseur, deux alimentations réunies sur une fiche et contrôle des préconisations', async (t) => {
  const { review, save, models } = fixture(t);
  const head =
    'Fournisseur;Marque;Modèle;Famille;Nom;Description;Lien;Type;Référence;Quantité;Seuil interne;Remplacement;Autonomie;Source';
  const device = 'Démonstration;Test;001;ALARME;Centrale;"Exemple; fictif";;';
  const csv = [head, device + 'pile;X;2;;12;24;Notice fictive', device + 'batterie;Y;1;20;;;'].join('\r\n');
  const plan = await review({ csv: '\uFEFF' + csv });
  assert.equal(plan.rows.length, 1);
  await save(plan);
  const [m] = models();
  assert.equal(m.model, '001');
  assert.equal(m.power.length, 2);
  assert.equal(m.power[0].replacementMonths, 12);
  assert.equal(m.power[1].months, 20);
  for (const bad of [
    csv.replace('Notice fictive', ''),
    csv.replace(';20;', ';-1;'),
    csv.replace('Fournisseur', 'Détail'),
    csv.replace('Démonstration', 'Autre'),
    csv.replace(';X;2;', ';X;2;1;'),
  ]) {
    await assert.rejects(review({ csv: bad }), { status: 400 });
  }
});
