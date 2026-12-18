// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { store } = require('../lib/store');
const { mutate, state } = require('../lib/business');
const { changeSim, readImage } = require('../lib/materiel');
const { history, csv, anniversary } = require('../public/consommation');
const { snapshot, restore, exclusive } = require('../donnees');
const seed = require('../seed');
const jpeg =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z';
const pile = { kind: 'pile', ref: 'CR123A', qty: 2, months: 12 };
const batterie = { kind: 'batterie', ref: 'BAT-17', qty: 1, months: 36 };
const template = { name: 'Détecteur', kind: 'Alarme', brand: 'Essai', model: 'D14', power: [pile, batterie] };
function app(t) {
  const db = store(':memory:', seed);
  t.after(() => db.db.close());
  const admin = db.get('users', 'u0'),
    technician = db.get('users', 'u2'),
    other = db.get('users', 'u3');
  const get = (id = 'e1-1') => db.get('equipment', id);
  const job = () => db.get('jobs', 'j002');
  const write = (user, table, data, id, del = false) =>
    db.atomic(() => mutate(db, user, table, del ? 'DELETE' : id ? 'PUT' : 'POST', id, data));
  const save = (data) => write(admin, 'jobs', { ...job(), ...data }, 'j002');
  const close = (data) => save({ status: 'done', summary: 'Terminé', ...data });
  const prepare = (fields = {}, user = technician) =>
    write(user, 'equipment', {
      clientId: 'c1',
      catalogId: 'm1',
      serial: '0099FAAB',
      location: 'Entrée',
      replaceJobId: 'j002',
      replaceEquipmentId: 'e1-1',
      replaceVersion: get().version,
      jobVersion: job().version,
      replaceReason: 'Hors service',
      ...fields,
    });
  return { db, admin, technician, other, get, job, write, save, close, prepare };
}
test('catalogue réservé au responsable, modèle copié à la pose, doublons et affectation', (t) => {
  const { db, admin, technician, other, get, job, write } = app(t);
  assert.throws(() => write(technician, 'catalog', template), /Accès/);
  const { id } = write(admin, 'catalog', template);
  assert(state(db, technician, true).catalog.some((m) => m.id === id));
  assert.deepEqual(state(db, null, false).catalog, []);
  assert.throws(() => write(admin, 'catalog', { ...template, model: 'd14' }), /déjà/);
  const unit = { clientId: 'c1', catalogId: id, serial: '00B15', location: 'Palier', installJobId: 'j002' };
  assert.throws(() => write(other, 'equipment', unit), /intervention|Intervention/);
  const installed = write(technician, 'equipment', unit).id;
  assert.equal(get(installed).name, 'Détecteur');
  assert.equal(get(installed).location, 'Palier');
  assert.equal(job().lines.at(-1).equipmentId, installed);
  assert.throws(() => write(technician, 'equipment', { ...unit, serial: '00b15' }), /déjà/);
  write(admin, 'catalog', { ...template, power: [] }, id);
  assert.deepEqual(get(installed).power, template.power);
  assert.throws(() => write(admin, 'catalog', {}, id, true), /installé/);
  assert.throws(() => write(technician, 'equipment', { ...unit, serial: 'ROLLBACK', installJobId: 'j001' }));
  assert(!db.list('equipment').some((e) => e.serial === 'ROLLBACK'));
});
test('les quantités invalides et les références en double sont refusées sur les modèles et les visites', (t) => {
  const { admin, write, save } = app(t);
  for (const power of [
    [{ ...pile, qty: 0 }],
    [{ ...pile, qty: 1.5 }],
    [{ ...pile, ref: '' }],
    [{ ...pile, kind: 'câble' }],
    [pile, { ...pile, ref: ' cr123a ' }],
    Array(9).fill(pile),
  ]) {
    assert.throws(() => write(admin, 'catalog', { ...template, power }));
    assert.throws(() => save({ lines: [{ equipmentId: 'e1-1', changes: power }] }));
  }
  assert.throws(() => write(admin, 'catalog', { ...template, power: [{ ...pile, months: 241 }] }));
});
test('seule la clôture impute les quantités et met à jour séparément les deux dates', (t) => {
  const { db, admin, get, write, job, save, close } = app(t);
  const initial = get();
  write(admin, 'equipment', { ...initial, power: [pile, batterie] }, initial.id);
  const changes = [{ ...pile, qty: 4 }, batterie];
  save({ lines: [{ equipmentId: initial.id, changes, previousDates: { pile: '1980-01-01' } }] });
  assert.equal(get().battery, initial.battery);
  assert.equal(history([job()]).length, 0);
  close();
  assert.equal(get().battery, job().date);
  assert.equal(get().accumulator, job().date);
  const rows = history([job()]);
  assert.equal(rows.length, 2);
  const row = rows.find((r) => r.kind === 'pile');
  assert.equal(row.qty, 4);
  assert.equal(row.previous, initial.battery);
  assert(row.flags.includes('4 au lieu de 2'));
  assert.throws(() => close(), /lecture seule/);
  write(admin, 'equipment', { ...get(), power: [] }, initial.id);
  assert.deepEqual(history([job()]), rows);
  assert.equal(db.db.prepare('select count(*) as n from receipts').get().n, 1);
});
test('surconsommation, référence et appareil distincts, seuil calendaire et anciennes cases sans quantité', () => {
  const make = (date, id, ref, qty, element = 'a') => ({
    date,
    time: '09:00',
    id,
    status: 'done',
    clientId: 's',
    snapshot: {
      client: { name: 'Site' },
      user: { name: 'Test' },
      equipment: [{ id: element, name: '=non', power: [pile, { ...pile, ref: 'AA' }] }],
    },
    lines: [{ equipmentId: element, battery: true, changes: qty ? [{ kind: 'pile', ref, qty }] : [] }],
  });
  const rows = history([
    make('2024-02-29', 'a', 'CR123A', 1),
    make('2025-02-28', 'b', 'cr123a', 2),
    make('2025-02-27', 'c', 'AA', 2),
    make('2025-03-01', 'd', 'CR123A', 1),
    make('2025-03-01', 'e', 'CR123A', 1, 'b'),
    make('2025-04-04', 'f', '', 0),
  ]);
  assert.equal(anniversary('2024-02-29', 12), '2025-02-28');
  assert.equal(rows.find((r) => r.id === 'f').qty, 0);
  assert.deepEqual(
    rows.filter((r) => r.flags.length).map((r) => r.id),
    ['d'],
  );
  assert(csv(rows).includes(`"'=non"`));
});
test('remplacement préparé par le technicien puis validé, historique accessible et ancien numéro préservé', (t) => {
  const { db, admin, technician, other, job, get, write, prepare, save, close } = app(t);
  const before = get();
  assert.throws(() => prepare({}, other));
  assert.throws(() => prepare({ serial: '' }), /série/);
  const { id } = prepare({ sim: '0012345678912345678' });
  assert(!get(id));
  assert(!get().retiredOn);
  assert.throws(() => prepare(), /déjà/);
  assert.throws(() => save({ lines: [] }), /remplacement/);
  const lines = job().lines;
  lines[0].replacement.next.serial = 'modifié';
  save({ lines });
  assert.equal(job().lines[0].replacement.next.serial, '0099FAAB');
  close();
  const after = get(id);
  const archived = job().lines[0].replacement;
  assert.equal(after.replaces, before.id);
  assert.equal(after.sim, '0012345678912345678');
  assert(!JSON.stringify(job()).includes(after.sim));
  assert(archived.description.includes(before.serial));
  assert(archived.description.includes('0099FAAB'));
  assert(archived.description.includes('Entrée'));
  assert.equal(get().replacedBy, id);
  const result = state(db, admin, true);
  assert(result.retired.some((e) => e.id === before.id));
  assert(result.equipment.some((e) => e.id === id));
  assert(!result.equipment.some((e) => e.id === before.id));
  assert(!state(db, technician, true).equipment.some((e) => e.id === before.id));
  assert.throws(() => write(admin, 'equipment', before, before.id), /archivé|modifiée/);
});
test('annulation, protection du modèle réservé et conflit à la clôture sans remplacement partiel', (t) => {
  const { db, admin, job, get, write, prepare, save, close } = app(t);
  const { id } = write(admin, 'catalog', template);
  const first = prepare({ catalogId: id }, admin);
  assert.throws(() => write(admin, 'catalog', {}, id, true), /attente/);
  save({ cancelReplacement: 'e1-1' });
  assert.deepEqual(job().lines, []);
  assert(!get(first.id));
  write(admin, 'catalog', {}, id, true);
  const next = prepare();
  write(admin, 'equipment', { ...get(), location: 'Aile nord' }, get().id);
  assert.throws(() => close(), /modifié/);
  assert.equal(job().status, 'active');
  assert(!get(next.id));
  assert(!get().retiredOn);
  assert(!db.db.prepare('SELECT * FROM receipts WHERE id=?').get('j002'));
});
test('cartes SIM sur un équipement existant, zéros initiaux, habilitation, version et masquage', (t) => {
  const { db, technician, other, get, job, close } = app(t);
  const current = get('e1-0');
  const command = {
    jobId: 'j002',
    jobVersion: job().version,
    version: current.version,
    sim: '00-11111 000000 234567',
    sim2: '0001112223334445556',
  };
  const run = (data, user = technician) =>
    db.atomic(() => changeSim(db, user, current.id, { ...command, ...data }));
  assert.throws(() => run({}, other));
  assert.throws(() => run({ sim: '00123A45678' }));
  assert.throws(() => run({ sim: command.sim2 }));
  run({});
  assert.equal(get(current.id).sim, '0011111000000234567');
  assert.throws(() => run({}), /modifié/);
  assert.match(job().lines[0].action, /4567/);
  close();
  assert(!JSON.stringify(job()).includes(get(current.id).sim));
  assert(!JSON.stringify(job()).includes(command.sim2));
});

test('miniatures réservées aux comptes, stockage séparé et restauration avec les références', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'terrain-modele-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'demo.sqlite');
  const db = store(file, seed);
  const admin = db.get('users', 'u0');
  const create = (photo) =>
    db.atomic(() => mutate(db, admin, 'catalog', 'POST', null, { ...template, photo }));
  let id;
  try {
    assert.throws(() => create('https://invalid.example/photo.jpg'), /JPEG/);
    id = create(jpeg).id;
    const url = db.get('catalog', id).photo;
    assert.equal(url, '/api/catalog/' + id + '/photo?v=1');
    assert.equal(db.db.prepare('select length(jpeg) as n from catalog_images').get().n, 0);
    assert.equal(readImage(db.db, id).toString('base64'), jpeg.split(',')[1]);
    assert.throws(() =>
      db.atomic(() =>
        mutate(db, admin, 'catalog', 'PUT', id, { ...template, photo: 'http://example.org/a' }),
      ),
    );
    assert.equal(readImage(db.db, id).toString('base64'), jpeg.split(',')[1]);
    snapshot(db.db, join(dir, 'sauvegarde.sqlite'), 'demo');
    db.atomic(() => mutate(db, admin, 'catalog', 'DELETE', id, {}));
    assert.throws(() => readImage(db.db, id), /introuvable/);
    assert.equal(fs.readdirSync(file + '.photos').length, 0);
  } finally {
    db.db.close();
  }
  restore(join(dir, 'sauvegarde.sqlite'), join(dir, 'copie'), 'demo');
  const reopened = exclusive(join(dir, 'copie', 'demo.sqlite'), 'demo');
  try {
    assert.equal(readImage(reopened, id).toString('base64'), jpeg.split(',')[1]);
  } finally {
    reopened.close();
  }
});
