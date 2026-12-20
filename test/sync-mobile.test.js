// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { store } = require('../lib/store');
const seed = require('../seed');
const { assign, config } = require('../lib/droits');
const { prepare, synchronize } = require('../lib/tournee');
const { bundle, clock } = require('../public/mobile');

function setup(t) {
  const db = store(':memory:', seed);
  t.after(() => db.db.close());
  const admin = db.get('users', 'u0'),
    tech = db.get('users', 'u2'),
    job = db.get('jobs', 'j002');
  const change = (overrides) =>
    db.atomic(() =>
      assign(db, { log() {} }, admin, tech.id, {
        profile: 'technicien',
        overrides,
        version: config(db).version,
      }),
    );
  const site = db.get('clients', job.clientId);
  db.allowAutomatic = () => true;
  db.update('clients', site.id, { ...site, autoReport: true, email: 'site@example.test' });
  db.update('jobs', job.id, { ...job, hourlyRate: 120, status: 'planned', timer: undefined });
  const copy = prepare(db, tech, job.date);
  const item = copy.items.find((i) => i.job.id === job.id);
  const notes = [];
  const submit = (payload) => synchronize(db, tech, payload, { log: (_user, action) => notes.push(action) });
  const { created } = copy;
  item.dirty = true;
  item.job.summary = 'Contrôle effectué.';
  item.events = [
    { op: 'start', at: created },
    { op: 'stop', at: Date.now() },
  ];
  item.finish = {
    at: Date.now(),
    send: true,
    signature: {
      name: 'Signataire',
      strokes: [
        [
          [0, 0],
          [1, 1],
          [10, 15],
          [50, 70],
        ],
      ],
    },
  };
  return { db, job, tech, change, copy, item, submit, notes };
}
function pending(copy, item) {
  const oldId = item.equipment[0].id;
  const model = copy.catalog[0];
  const add = {
    localId: randomUUID(),
    catalogId: model.id,
    catalogVersion: model.version,
    serial: randomUUID(),
    location: 'Entrée',
  };
  const swap = {
    localId: randomUUID(),
    name: 'Détecteur',
    kind: 'Alarme',
    serial: randomUUID(),
    location: 'Couloir',
    oldId,
    reason: 'HS',
  };
  item.pending = [add, swap];
  item.job.lines = [
    { equipmentId: add.localId, action: 'Installation du matériel.', photos: [] },
    { equipmentId: oldId, action: 'Contrôle', photos: [], replacement: { description: 'Texte local' } },
  ];
  return { add, swap };
}

test('clôture locale signée avec pose et remplacement, un seul rapport et un seul envoi en file', (t) => {
  const { db, job, copy, item, submit, notes } = setup(t);
  assert.ok(item.mailable);
  assert.doesNotMatch(JSON.stringify(copy), /site@example.test|hourlyRate|amountCents|contractId|\"sim2?\"/);
  const { add, swap } = pending(copy, item);
  const body = bundle(item);
  assert.equal(body.lines[1].replacement, undefined);
  assert.deepEqual(submit(body), { ok: true });
  const done = db.get('jobs', job.id);
  assert.equal(done.status, 'done');
  assert.equal(done.signed, true);
  assert.equal(done.timer.source, 'offline');
  assert.equal(done.hourlyRate, 120);
  assert.equal(db.get('equipment', done.lines[0].equipmentId).serial, add.serial);
  assert.equal(done.lines[1].replacement.next.serial, swap.serial);
  assert.ok(db.get('equipment', swap.oldId).retiredOn);
  const row = db.db.prepare('SELECT * FROM receipts WHERE id=?').get(job.id);
  assert.equal(row.delivery, 'queued');
  assert.equal(row.recipient, 'site@example.test');
  assert.equal(JSON.parse(row.ink).at, new Date(item.finish.at).toISOString());
  assert.deepEqual(submit(structuredClone(body)), { ok: true, replayed: true });
  assert.equal(notes.filter((n) => n === 'close').length, 1);
  assert.throws(() => submit({ ...body, summary: 'Différent' }), { status: 409 });
});

test('refus des droits retirés après préparation et annulation de toutes les opérations de matériel', (t) => {
  const { db, job, copy, item, submit, change } = setup(t);
  pending(copy, item);
  const length = db.list('equipment').length;
  const original = db.get('jobs', job.id);
  for (const key of [
    'tournee_hors_ligne',
    'ajouter_materiel_en_visite',
    'remplacer_materiel',
    'envoyer_rapport_client',
    'cloturer_sans_signature',
  ]) {
    change({ [key]: false });
    const body = bundle(item);
    if (key === 'cloturer_sans_signature') body.finish.signature = null;
    assert.throws(() => submit(body), { status: 403 });
    assert.deepEqual(db.get('jobs', job.id), original);
    assert.equal(db.list('equipment').length, length);
  }
  change({});
  assert.equal(submit(bundle(item)).ok, true);
});
test('destinataire, affectation, catalogue et parc modifiés bloquent la reprise', (t) => {
  const { db, job, tech, copy, item, submit } = setup(t);
  pending(copy, item);
  const body = bundle(item);
  assert.throws(() => synchronize(db, db.get('users', 'u3'), body), { status: 403 });
  assert.throws(() => synchronize(db, tech, { ...body, ticket: randomUUID() }), { status: 403 });
  const model = copy.catalog[0];
  db.update('catalog', model.id, db.get('catalog', model.id));
  assert.throws(() => submit(body), { status: 409 });
  const small = { ...body, pending: [], lines: [] };
  const site = db.get('clients', job.clientId);
  db.update('clients', site.id, { ...site, email: 'autre@example.test' });
  assert.throws(() => submit(small), { status: 409 });
  const next = prepare(db, tech, job.date).items.find((i) => i.job.id === job.id);
  const e = db.get('equipment', item.equipment[0].id);
  db.update('equipment', e.id, e);
  assert.throws(() => submit({ ...small, ticket: next.ticket }), { status: 409 });
  db.update('jobs', job.id, { ...db.get('jobs', job.id), userId: 'u3' });
  assert.throws(() => submit(small), { status: 403 });
});
test('pointage déclaré borné, commandes cohérentes et montant exclusivement calculé sur le serveur', (t) => {
  const { db, job, copy, item, submit } = setup(t);
  const { created } = copy;
  const body = bundle(item);
  for (const at of [created - 1, Date.now() + 10000, NaN])
    assert.throws(() => submit({ ...body, events: [{ op: 'start', at }] }), { status: 400 });
  assert.throws(() => submit({ ...body, events: [{ op: 'stop', at: created }] }), { status: 409 });
  assert.throws(() => submit({ ...body, events: [{ op: 'start', at: created }] }), { status: 409 });
  assert.throws(() => submit({ ...body, finish: { at: created - 1 } }), { status: 400 });
  assert.throws(() => submit({ ...body, events: [], timer: { state: 'stopped', elapsedMs: 1 } }), {
    status: 409,
  });
  const at = created - 180000;
  db.db.prepare('UPDATE mobile_tickets SET issued=? WHERE job=?').run(at, job.id);
  const events = [
    { op: 'start', at },
    { op: 'pause', at: at + 60000 },
    { op: 'resume', at: at + 120000 },
    { op: 'stop', at: at + 121000 },
  ];
  assert.equal(clock(undefined, events).elapsedMs, 61000);
  submit({ ...body, events, hourlyRate: 1, amountCents: 1 });
  const billed = db.get('jobs', job.id).timer;
  assert.equal(billed.billedMinutes, 2);
  assert.equal(billed.amountCents, 400);
});
test('brouillon sans clôture, données SIM maintenues sur le serveur et ticket non réutilisable', (t) => {
  const { db, job, tech, submit } = setup(t);
  const old = db.get('jobs', job.id);
  db.update('jobs', job.id, {
    ...old,
    lines: [{ equipmentId: 'e1-1', action: 'SIM 1 enregistrée (fin 1234).', photos: [] }],
  });
  const copy = prepare(db, tech, job.date);
  const item = copy.items.find((i) => i.job.id === job.id);
  item.dirty = true;
  item.job.lines = [];
  const payload = bundle(item);
  submit(payload);
  const updated = db.get('jobs', job.id);
  assert.equal(updated.status, 'planned');
  assert.match(updated.lines[0].action, /SIM/);
  assert.equal(submit(payload).replayed, true);
  assert.throws(() => submit({ ...payload, summary: 'Autre' }), { status: 409 });
});

test('accusé perdu après clôture, seule l’empreinte exacte est acceptée pour le compte d’origine', async (t) => {
  const { db, copy, item, submit, tech } = setup(t);
  const tour = require('../public/mobile');
  const salt = tour.random(16);
  const scope = await tour.scope(copy, salt);
  const receipts = scope.receipts.filter(Boolean);
  assert.equal(receipts.length, 1);
  assert.doesNotMatch(JSON.stringify(scope), /ticket|strokes|Signataire|summary/);
  assert.deepEqual(submit({ receipts }), { accepted: [] });
  submit(bundle(item));
  const { accepted } = submit({ receipts });
  assert.deepEqual(accepted, receipts);
  assert.deepEqual(synchronize(db, db.get('users', 'u3'), { receipts }), { accepted: [] });
  const state = {
    me: { ...tech, rights: require('../lib/droits').effective(db, tech) },
    demo: copy.demo,
    jobs: db.list('jobs'),
  };
  assert.equal(await tour.permitted({ scope, salt }, state), false);
  assert.equal(await tour.permitted({ scope, salt }, state, accepted), true);
  item.job.summary = 'Autre conclusion';
  const modified = await tour.scope(copy, salt);
  assert.equal(await tour.permitted({ scope: modified, salt }, state, accepted), false);
});
test('refus des pointages simultanés et des tickets expirés', (t) => {
  const { db, item, submit, job } = setup(t);
  const at = Date.now() - 120000;
  db.db.prepare('UPDATE mobile_tickets SET issued=? WHERE job=?').run(at, job.id);
  const other = db.insert('jobs', { ...db.get('jobs', job.id), time: '15:00' });
  db.db
    .prepare('INSERT INTO mobile_tickets(token,actor,job,issued,stamp,intervals) VALUES(?,?,?,?,?,?)')
    .run(randomUUID(), job.userId, other, at, randomUUID(), JSON.stringify([[at + 1, at + 40000]]));
  item.events = [
    { op: 'start', at },
    { op: 'stop', at: at + 61000 },
  ];
  assert.throws(() => submit(bundle(item)), { status: 409 });
  db.db.prepare('UPDATE mobile_tickets SET issued=0 WHERE job=?').run(job.id);
  assert.throws(() => submit(bundle(item)), { status: 403 });
});
test('les équipements, coordonnées et photos non nécessaires sont absents de la requête', (t) => {
  const { item, copy, change, tech, db, job } = setup(t);
  change({ ajouter_materiel_en_visite: false, remplacer_materiel: false, voir_coordonnees_client: false });
  const projection = prepare(db, tech, job.date);
  assert.equal(projection.catalog, undefined);
  assert.ok(projection.items.every((i) => i.site.contact === undefined && i.site.phone === undefined));
  assert.equal(
    copy.catalog.some((c) => c.photo),
    false,
  );
  const body = bundle(item);
  for (const key of [
    'site',
    'clock',
    'timer',
    'equipment',
    'catalog',
    'contractId',
    'recipient',
    'hourlyRate',
  ])
    assert.equal(body[key], undefined);
  item.pendingPower = true;
  assert.throws(() => bundle(item), /Complétez/);
});
