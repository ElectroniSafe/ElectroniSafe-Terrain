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

const tour = require('../public/mobile');
const { mutate } = require('../lib/business');
const { readPhoto } = require('../lib/photos');

// Petit cliché JPEG synthétique d’un pixel. Chaque essai garde sa base en mémoire.
const specimen =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z';
async function prepared(t, { photo = true, swap = true, withSim = false } = {}) {
  const run = setup(t);
  const { db, job, tech } = run;
  const admin = db.get('users', 'u0');
  const e = db.get('equipment', 'e1-1');
  const work = () => db.get('jobs', job.id);
  db.update('jobs', job.id, { ...job, hourlyRate: 120 });
  db.atomic(() =>
    mutate(db, admin, 'jobs', 'PUT', job.id, {
      ...work(),
      summary: 'Intervention à vérifier',
      lines: [
        {
          equipmentId: e.id,
          photos: photo ? [specimen] : [],
          action: 'Essai initial',
          changes: [{ kind: 'pile', ref: 'CR123A', qty: 2 }],
          checks: [
            {
              id: run.copy.controls.Alarme[0].id,
              state: 'conforme',
              note: 'Vérification',
              photo: photo ? 1 : 0,
            },
          ],
        },
      ],
    }),
  );
  const serial = randomUUID();
  const sim = withSim ? String(Date.now()) : '';
  if (swap)
    db.atomic(() =>
      mutate(db, admin, 'equipment', 'POST', null, {
        clientId: job.clientId,
        replaceJobId: job.id,
        jobVersion: work().version,
        replaceEquipmentId: e.id,
        replaceVersion: e.version,
        replaceReason: 'Panne de détection',
        name: 'Équipement de test',
        brand: 'Marque',
        kind: 'Alarme',
        model: 'Modèle',
        serial,
        location: 'Couloir',
        sim,
      }),
    );
  const copy = prepare(db, tech, job.date);
  const item = copy.items.find((i) => i.job.id === job.id);
  const original = work();
  if (photo) await tour.collectProofs(copy, async (ref) => readPhoto(db, tech, ref.split('/').pop()));
  item.dirty = true;
  item.job.summary = 'Essais terminés';
  item.finish = { ...run.item.finish, at: Date.now(), reviewed: await tour.reviewDigest(item) };
  return { ...run, copy, item, original, serial, sim };
}
test('photo déjà enregistrée et échange préparé en ligne, relecture chiffrée, une seule clôture même après perte de la réponse', async (t) => {
  const { db, tech, item, copy, submit, original, serial, sim } = await prepared(t, { withSim: true });
  const source = original.lines[0];
  const ref = source.photos[0];
  const preview = item.job.lines[0];
  assert.equal(tour.photoSource(item, ref), specimen);
  assert.equal(preview.replacement.description, source.replacement.description);
  assert.equal(preview.replacement.next, undefined);
  assert.ok(preview.replacement.description.includes(serial));
  assert.ok(!JSON.stringify(copy).includes(sim));
  const salt = tour.random(16),
    secret = randomUUID();
  const sealed = await tour.seal(copy, await tour.derive(secret, salt), salt);
  const unlocked = (await tour.open(sealed, secret)).data.items.find((e) => e.ticket === item.ticket);
  assert.equal(unlocked.finish.reviewed, await tour.reviewDigest(unlocked));
  const body = bundle(unlocked);
  assert.ok(!JSON.stringify(body).includes(serial));
  assert.ok(!JSON.stringify(body).includes('data:image/'));
  assert.deepEqual(submit(body), { ok: true });
  assert.deepEqual(submit(body), { ok: true, replayed: true });
  const done = db.get('jobs', body.id);
  assert.deepEqual(done.lines[0].photos, [ref]);
  assert.deepEqual(done.lines[0].checks, source.checks);
  assert.deepEqual(done.lines[0].replacement, {
    ...source.replacement,
    next: { ...source.replacement.next, sim: '•••• ' + sim.slice(-4) },
  });
  assert.equal(db.get('equipment', source.replacement.next.id).sim, sim);
  assert.equal(db.db.prepare('SELECT count(*) n FROM photos WHERE jobId=?').get(body.id).n, 1);
  assert.equal(db.db.prepare('SELECT count(*) n FROM receipts WHERE id=?').get(body.id).n, 1);
  assert.equal(db.list('equipment').filter((e) => e.serial === serial).length, 1);
  assert.equal(readPhoto(db, tech, ref.split('/').pop()).toString('base64'), specimen.split(',')[1]);
  assert.equal(
    (await require('../lib/rapports').createPdf(db.db, done, null, true)).subarray(0, 4).toString(),
    '%PDF',
  );
});
test('photo antérieure et nouveau cliché restent dans l’ordre sans recréer la première image', async (t) => {
  const { db, item, submit } = await prepared(t, { swap: false });
  const line = item.job.lines[0];
  line.photos.push(specimen);
  line.checks[0].photo = 2;
  item.finish.reviewed = await tour.reviewDigest(item);
  assert.deepEqual(submit(bundle(item)), { ok: true });
  const done = db.get('jobs', item.job.id).lines[0];
  assert.equal(done.photos[0], line.photos[0]);
  assert.equal(new Set(done.photos).size, 2);
  assert.equal(done.checks[0].photo, 2);
});
test('refus atomique si contenu relu, référence ancienne, photo stockée ou texte de remplacement divergent', async (t) => {
  const { db, item, submit, original } = await prepared(t);
  const payload = bundle(item);
  for (const alter of [
    (b) => {
      delete b.finish.reviewed;
    },
    (b) => {
      b.summary = 'Conclusion modifiée';
    },
    (b) => {
      b.lines[0].photos = [];
    },
    (b) => {
      b.lines[0].action = 'Correction après signature';
    },
    (b) => {
      b.lines[0].changes[0].qty++;
    },
    (b) => {
      b.lines[0].checks[0].note = 'Autre vérification';
    },
    (b) => {
      b.lines[0].photos.push(specimen);
    },
  ]) {
    const changed = structuredClone(payload);
    alter(changed);
    assert.throws(() => submit(changed), { status: 409 });
    assert.deepEqual(db.get('jobs', original.id), original);
    assert.equal(db.db.prepare('SELECT count(*) n FROM receipts WHERE id=?').get(original.id).n, 0);
    assert.equal(db.db.prepare('SELECT count(*) n FROM photos WHERE jobId=?').get(original.id).n, 1);
  }
  const altered = structuredClone(item);
  altered.job.lines[0].replacement.description += ' Texte local.';
  altered.finish.reviewed = await tour.reviewDigest(altered);
  assert.throws(() => submit(bundle(altered)), { status: 409 });
  db.db.prepare('UPDATE photos SET jpeg=? WHERE jobId=?').run(Buffer.from([255, 216, 255, 217]), original.id);
  assert.throws(() => submit(payload), { status: 409 });
  assert.deepEqual(db.get('jobs', original.id), original);
});
test('droit de remplacement ou droit SIM retiré, copie restreinte et clôture refusée sans perdre le dossier', async (t) => {
  const { db, tech, item, copy, submit, original, serial, change } = await prepared(t, {
    photo: false,
    withSim: true,
  });
  const salt = tour.random(16);
  const scope = await tour.scope(copy, salt);
  change({ remplacer_materiel: false });
  const restricted = prepare(db, tech, original.date);
  assert.ok(!JSON.stringify(restricted).includes(serial));
  assert.equal(
    await tour.permitted({ scope, salt }, require('../lib/business').state(db, tech, true)),
    false,
  );
  await assert.rejects(tour.reviewDigest(restricted.items.find((i) => i.job.id === original.id)), /droits/);
  assert.throws(() => submit(bundle(item)), { status: 403 });
  change({ modifier_cartes_sim: false });
  assert.ok(!JSON.stringify(prepare(db, tech, original.date)).includes(serial));
  assert.throws(() => submit(bundle(item)), { status: 403 });
  assert.deepEqual(db.get('jobs', original.id), original);
  change({});
  assert.deepEqual(submit(bundle(item)), { ok: true });
});
test('pose et remplacement créés hors connexion, comparaison des libellés de rapport avec les références locales', async (t) => {
  const { item, copy, submit } = setup(t);
  const { add, swap } = pending(copy, item);
  const model = copy.catalog[0],
    former = item.equipment.find((e) => e.id === swap.oldId);
  item.equipment.push({ ...model, id: add.localId, serial: add.serial, location: add.location, local: true });
  item.job.lines[1].replacement = { local: true, description: tour.description(former, swap, swap.reason) };
  item.finish.reviewed = await tour.reviewDigest(item);
  assert.deepEqual(submit(bundle(item)), { ok: true });
});

test('fiches hors ligne consultables avec ou sans droit de pose, référence inactive limitée au parc de la journée', (t) => {
  const { db, tech, job, change } = setup(t);
  const model = (name, active) => ({
    kind: 'Alarme',
    name,
    brand: 'Modèle de test',
    model: name,
    library: { supplier: 'Fournisseur interne', active },
    sheet: { description: 'Notice de terrain', url: 'https://example.invalid/fiche' },
    power: [
      {
        kind: 'pile',
        qty: 1,
        ref: 'AA',
        months: 5,
        autonomyMonths: 30,
        replacementMonths: 12,
        source: 'Notice fictive',
      },
    ],
    photo: 'illustration-interne',
  });
  const activeId = db.insert('catalog', model('Actif', true));
  const inactiveId = db.insert('catalog', model('Inactif installé', false));
  const absentId = db.insert('catalog', model('Inactif absent', false));
  const e = db.get('equipment', 'e1-1');
  db.update('equipment', e.id, { ...e, catalogId: inactiveId });
  const read = () => prepare(db, tech, job.date);
  function verify(copy, models) {
    assert.ok(models.some((m) => m.id === activeId && m.library.active));
    assert.ok(!models.some((m) => m.id === absentId));
    const installed = models.find((m) => m.id === inactiveId);
    assert.equal(installed.library.active, false);
    assert.equal(installed.sheet.description, 'Notice de terrain');
    assert.equal(installed.power[0].months, 5);
    assert.equal(installed.power[0].autonomyMonths, 30);
    assert.equal(installed.power[0].replacementMonths, 12);
    assert.ok(
      copy.items.find((i) => i.job.id === job.id).equipment.some((item) => item.catalogId === inactiveId),
    );
    assert.doesNotMatch(JSON.stringify(copy), /Fournisseur interne|illustration-interne/);
  }
  const full = read();
  verify(full, full.catalog);
  change({ ajouter_materiel_en_visite: false, remplacer_materiel: false, modifier_catalogue: false });
  const readOnly = read();
  assert.equal(readOnly.catalog, undefined);
  verify(readOnly, readOnly.catalogSheets);
});
test('un modèle désactivé après téléchargement ne peut pas être posé avec la copie hors ligne', (t) => {
  const { db, tech, job, submit } = setup(t);
  const catalogId = db.insert('catalog', {
    kind: 'Vidéo',
    brand: 'Essai',
    model: 'CAM',
    name: 'Caméra fictive',
    power: [],
    library: { supplier: 'Fournisseur interne', active: true },
  });
  const copy = prepare(db, tech, job.date);
  const item = copy.items.find((i) => i.job.id === job.id),
    model = copy.catalog.find((m) => m.id === catalogId);
  const localId = randomUUID();
  item.dirty = true;
  item.pending = [{ localId, catalogId, catalogVersion: model.version, serial: randomUUID() }];
  item.job.lines.push({ equipmentId: localId, action: 'Installation du matériel.', photos: [] });
  const current = db.get('catalog', catalogId);
  db.update('catalog', catalogId, { ...current, library: { ...current.library, active: false } });
  assert.throws(() => submit(bundle(item)), { status: 409 });
  item.pending[0].catalogVersion = db.get('catalog', catalogId).version;
  assert.throws(() => submit(bundle(item)), { status: 409 });
  assert.equal(db.get('jobs', job.id).status, 'planned');
  assert.equal(db.list('equipment').filter((e) => e.catalogId === catalogId).length, 0);
});

test('relecture de la deuxième photo créée par le canevas avec profil ICC APP2, archive et signature concordantes', async (t) => {
  const { db, item, submit } = await prepared(t, { swap: false });
  const pixel = Buffer.from(specimen.split(',')[1], 'base64');
  const profile = Buffer.alloc(470);
  profile.write('ICC_PROFILE\0', 'ascii');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(profile.length + 2);
  const tagged = Buffer.concat([
    pixel.subarray(0, 20),
    Buffer.from([255, 226]),
    length,
    profile,
    pixel.subarray(20),
  ]);
  const image = 'data:image/jpeg;base64,' + tagged.toString('base64');
  assert.equal(tagged.length, pixel.length + 474);
  assert.equal(tour.reportPhoto(image), specimen);
  assert.equal(
    tour.reportPhoto(image).split(',')[1],
    require('../lib/photos').decode(image).toString('base64'),
  );
  const line = item.job.lines[0];
  line.photos.push(image);
  item.finish.reviewed = await tour.reviewDigest(item);
  const payload = bundle(item);
  assert.deepEqual(submit(payload), { ok: true });
  assert.equal(submit(payload).replayed, true);
  const done = db.get('jobs', item.job.id);
  assert.ok(done.signed);
  assert.equal(new Set(done.lines[0].photos).size, 2);
});
