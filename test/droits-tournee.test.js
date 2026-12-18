// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { store } = require('../lib/store');
const seed = require('../seed');
const { prepare } = require('../lib/tournee');
const { state, mutate } = require('../lib/business');
const { assign, config, effective } = require('../lib/droits');
const tour = require('../public/mobile');

function setup(t) {
  const db = store(':memory:', seed);
  t.after(() => db.db.close());
  const admin = db.get('users', 'u0');
  const tech = db.get('users', 'u2');
  const job = db.get('jobs', 'j002');
  const security = { log() {} };
  const change = (overrides, profile = 'technicien') =>
    db.atomic(() =>
      assign(db, security, admin, tech.id, {
        profile,
        overrides,
        version: config(db).version,
      }),
    );
  return { db, admin, tech, job, change };
}

test('tournée du technicien actif, droit retiré puis rétabli sans nouvelle connexion', (t) => {
  const { db, admin, tech, job, change } = setup(t);
  const read = () => prepare(db, tech, job.date);
  assert.equal(read().owner, tech.id);
  assert.throws(() => prepare(db, admin, job.date), { status: 403 });
  assert.throws(() => prepare(db, null, job.date), { status: 403 });
  assert.throws(() => prepare(db, tech, '2026-02-31'), { status: 400 });
  change({ tournee_hors_ligne: false });
  assert.throws(read, { status: 403 });
  change({ tournee_hors_ligne: true }, 'apprenti');
  assert.equal(read().demo, true);
  db.update('users', tech.id, { ...tech, active: false });
  assert.throws(read, { status: 403 });
});

test('le chef ne télécharge que ses visites, sans prix, SIM, détails de remplacement ni coordonnées refusées', (t) => {
  const { db, tech, job, change } = setup(t);
  const equipment = db.get('equipment', 'e1-1');
  db.update('equipment', equipment.id, { ...equipment, sim: 'SIM-interne', sim2: 'SIM-interne' });
  db.update('jobs', job.id, {
    ...job,
    hourlyRate: 42,
    lines: [
      {
        equipmentId: equipment.id,
        action: 'Vérifié\nSIM 1 enregistrée (fin 1234).',
        photos: [],
        replacement: { description: 'Motif interne', next: { sim: 'SIM-interne' } },
      },
    ],
  });
  db.insert('jobs', { ...job, userId: 'u3' }, 'autre-visite');
  const read = () => prepare(db, tech, job.date);
  const normal = read().items.find((item) => item.job.id === job.id);
  assert.ok(normal.site.phone && normal.site.contact);
  change({ voir_coordonnees_client: false, voir_tarifs_montants: true, voir_contrats: true }, 'chef');
  const copy = read();
  assert.ok(copy.items.every((i) => i.job.date === job.date && i.job.id !== 'autre-visite'));
  const item = copy.items.find((i) => i.job.id === job.id);
  assert.ok(item.site.address);
  for (const key of ['phone', 'contact', 'email', 'notes']) assert.equal(item.site[key], undefined);
  for (const key of ['hourlyRate', 'timer', 'contractId', 'amount']) assert.equal(item.job[key], undefined);
  assert.doesNotMatch(JSON.stringify(copy), /SIM-interne|Motif interne|"sim2?"|amountCents/);
  assert.equal(item.job.lines[0].action, 'Vérifié');
});

test('coffre local lié au compte et aux visites, révocation sans perte du brouillon', async (t) => {
  const { db, tech, job, change } = setup(t);
  const copy = prepare(db, tech, job.date);
  const current = {
    me: { ...tech, rights: effective(db, tech) },
    demo: true,
    jobs: db.list('jobs'),
    clients: db.list('clients'),
    equipment: db.list('equipment'),
  };
  const item = copy.items.find((i) => i.job.id === job.id);
  item.dirty = true;
  item.job.summary = 'Brouillon de test';
  const salt = tour.random(16);
  const record = { salt, scope: await tour.scope(copy, salt) };
  await assert.rejects(tour.open({ ...record, blocked: true }), /verrouillée/);
  assert.equal(await tour.permitted(record, current), true);
  assert.notDeepEqual(await tour.scope(copy, tour.random(16)), record.scope);
  assert.doesNotMatch(JSON.stringify(record.scope), /Brouillon|j002|u2/);
  for (const revoke of [
    (s) => (s.me.rights.tournee_hors_ligne = false),
    (s) => (s.me.rights.voir_coordonnees_client = false),
    (s) => (s.me.id = 'u3'),
    (s) => (s.me = null),
    (s) => (s.demo = false),
    (s) => (s.jobs.find((j) => j.id === job.id).userId = 'u3'),
  ]) {
    const state = structuredClone(current);
    revoke(state);
    assert.equal(await tour.permitted(record, state), false);
    assert.throws(() => tour.upload(copy, item, state));
  }
  change({ tournee_hors_ligne: true });
  current.me.rights = effective(db, tech);
  assert.equal(tour.upload(copy, item, current).summary, 'Brouillon de test');
});

test('la synchronisation revérifie le droit et conserve les données restées au serveur', (t) => {
  const { db, tech, job, change } = setup(t);
  const note = 'SIM 1 enregistrée (fin 1234).';
  db.update('jobs', job.id, {
    ...job,
    lines: [{ equipmentId: 'e1-1', action: note, photos: [], battery: false }],
  });
  change({ voir_coordonnees_client: false, modifier_cartes_sim: false, remplacer_materiel: false });
  const data = prepare(db, tech, job.date);
  const item = data.items.find((i) => i.job.id === job.id);
  item.dirty = true;
  assert.equal(item.job.lines[0].action, '');
  item.job.lines[0].action = 'Essai';
  item.job.lines[0].changes = [{ kind: 'pile', ref: 'CR123A', qty: 1 }];
  const payload = tour.upload(data, item, state(db, tech, true));
  assert.equal(payload.timer, undefined);
  assert.equal(payload.hourlyRate, undefined);
  const send = () => db.atomic(() => mutate(db, tech, 'jobs', 'PUT', job.id, payload));
  change({ tournee_hors_ligne: false });
  assert.throws(send, { status: 403 });
  assert.equal(db.get('jobs', job.id).lines[0].action, note);
  change({ tournee_hors_ligne: true }, 'apprenti');
  send();
  const saved = db.get('jobs', job.id).lines[0];
  assert.equal(saved.action, 'Essai\n' + note);
  assert.equal(saved.changes[0].qty, 1);
});
