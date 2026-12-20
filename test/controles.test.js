// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { mutate, today, state } = require('../lib/business');
const { service, templates } = require('../lib/controles');
const { prepare, synchronize } = require('../lib/tournee');
const { bundle } = require('../public/mobile');
const seed = require('../seed');

function setup(t) {
  const db = store(':memory:', seed);
  t.after(() => db.db.close());
  const admin = db.get('users', 'u0'),
    tech = db.get('users', 'u2'),
    other = db.get('users', 'u3');
  const logs = [];
  const api = service({
    database: db,
    signedIn: (req) => req.user,
    security: { log: (...values) => logs.push(values.slice(1)) },
  });
  async function call(user, path = 'sav', body) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, {
      user,
      method: body ? 'PUT' : 'GET',
      headers: { 'content-type': 'application/json' },
    });
    let result;
    await api(
      req,
      {
        writeHead() {},
        end(s) {
          result = JSON.parse(s);
        },
      },
      '/api/controles/' + path,
    );
    return result;
  }
  const current = () => db.get('jobs', 'j002');
  const save = (lines, done = false) => {
    const j = current();
    delete j.hourlyRate;
    db.atomic(() =>
      mutate(db, tech, 'jobs', 'PUT', j.id, {
        ...j,
        lines,
        status: done ? 'done' : 'active',
        summary: 'Test du système',
      }),
    );
    return current();
  };
  const line = (override = {}) => ({
    equipmentId: 'e1-1',
    checks: [{ id: templates(db).Alarme[0].id, state: 'defaut', note: 'Contact à remplacer', ...override }],
  });
  return { admin, tech, other, db, logs, call, current, save, line };
}
test('listes Alarme et Vidéo personnalisables par le seul responsable, contrôle des versions et des doublons', async (t) => {
  const { db, call, admin, tech, logs } = setup(t);
  const original = templates(db);
  const body = { version: original.version, Alarme: ['Autoprotection', 'Portée radio'], Vidéo: ['Cadrage'] };
  await assert.rejects(call(tech, 'modeles', body), { status: 403 });
  await assert.rejects(call(admin, 'modeles', { ...body, Vidéo: ['Cadrage', 'cadrage'] }), { status: 400 });
  const next = await call(admin, 'modeles', body);
  assert.equal(next.Alarme[0].id, original.Alarme[1].id);
  assert.deepEqual(next, state(db, tech, false).controls);
  assert.equal(next.Vidéo[0].label, 'Cadrage');
  await assert.rejects(call(admin, 'modeles', body), { status: 409 });
  assert.ok(logs.some(([action]) => action === 'controle'));
});
test('les notes et libellés validés restent sur les anciennes visites, sans imposer de réponse', async (t) => {
  const { db, call, admin, save, line } = setup(t);
  assert.throws(() => save([line({ state: 'faux' })]), { status: 400 });
  assert.throws(() => save([line({ id: templates(db).Vidéo[0].id })]), { status: 409 });
  assert.throws(() => save([line({ state: 'conforme', resolved: true })]), { status: 400 });
  assert.throws(() => save([line({ photo: 1 })]), { status: 400 });
  const record = line({ state: 'non_teste', label: 'Libellé injecté' });
  const saved = save([record]);
  assert.equal(saved.lines[0].checks[0].label, templates(db).Alarme[0].label);
  await call(admin, 'modeles', { version: 1, Alarme: [], Vidéo: [] });
  assert.deepEqual(save([]).lines[0].checks, saved.lines[0].checks);
  const done = save([{ equipmentId: 'e1-1', action: 'Ancienne saisie' }], true);
  assert.deepEqual(done.lines[0].checks, saved.lines[0].checks);
  assert.deepEqual((await call(admin)).cases, []);
  const pdf = await require('../lib/rapports').createPdf(db.db, done, null, true);
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
});
test('SAV créé exclusivement sur défaut non résolu avec photo de la ligne et historique protégé', async (t) => {
  const { db, call, admin, tech, other, save, line } = setup(t);
  const record = line({ photo: 1 });
  record.photos = [
    'data:image/jpeg;base64,' +
      Buffer.from([255, 216, 255, 192, 0, 8, 8, 0, 1, 0, 1, 1, 255, 218, 0, 2, 255, 217]).toString('base64'),
  ];
  const current = templates(db);
  record.checks.push(
    { id: current.Alarme[1].id, state: 'defaut', resolved: true },
    { id: current.Alarme[2].id, state: 'conforme' },
  );
  save([record]);
  assert.equal((await call(admin)).cases.length, 0);
  const done = save([record], true);
  const [incident, ...others] = (await call(admin)).cases;
  assert.equal(others.length, 0);
  assert.equal(incident.photo, done.lines[0].photos[0]);
  assert.equal(incident.note, 'Contact à remplacer');
  assert.equal(incident.originId, done.id);
  assert.deepEqual((await call(other)).cases, []);
  const path = 'sav/' + incident.id;
  await assert.rejects(call(tech, path, { version: 1, stage: 'clos' }), { status: 403 });
  await call(admin, path, {
    version: 1,
    priority: 'haute',
    ownerId: tech.id,
    stage: 'piece',
    part: 'Contact',
    note: 'Note interne',
  });
  await assert.rejects(call(admin, path, { version: 1 }), { status: 409 });
  await call(admin, path, {
    version: 2,
    priority: 'urgente',
    ownerId: tech.id,
    stage: 'devis',
    part: 'Contact',
    quote: 'DEV-INT',
  });
  const techView = await call(tech);
  assert.doesNotMatch(JSON.stringify(techView), /DEV-INT|Note interne|ownerId|quote|part/);
  await assert.rejects(call(tech, path, { version: 3, note: 'Test', priority: 'normale' }), { status: 403 });
  await call(tech, path, { version: 3, note: 'Contrôle additionnel' });
  const refuse = { version: 4, priority: 'normale', stage: 'refuse' };
  await assert.rejects(call(admin, path, refuse), { status: 400 });
  await call(admin, path, { ...refuse, note: 'Travaux déclinés' });
  const final = (await call(admin)).cases[0];
  assert.equal(final.history.length, 5);
  assert.equal(final.history[2].quote, 'DEV-INT');
  db.update('jobs', done.id, { ...done, lines: done.lines.map((l) => ({ ...l, photos: [] })) });
  const erased = (await call(admin)).cases[0];
  assert.equal(erased.photo, null);
  assert.equal(erased.removed, true);
  db.update('jobs', done.id, { ...done, archivedOn: today() });
  assert.equal(db.db.prepare('SELECT count(*) n FROM service_cases').get().n, 0);
});
test('planification atomique sans doublon, retour de dépannage et clôture motivée', async (t) => {
  const { db, call, admin, other, save, line, logs } = setup(t);
  const original = save([line()], true);
  const list = async () => (await call(admin)).cases[0];
  const id = 'sav/' + (await list()).id;
  const plan = {
    version: 1,
    priority: 'haute',
    ownerId: other.id,
    stage: 'planifie',
    date: today(),
    time: '21:30',
    duration: 30,
  };
  await call(admin, id, plan);
  const scheduled = await list();
  assert.equal(scheduled.work.date, today());
  const work = db.get('jobs', scheduled.work.id);
  assert.equal(work.clientId, original.clientId);
  assert.equal(work.userId, other.id);
  assert.equal(work.type, 'Dépannage');
  assert.equal(work.duration, 30);
  await assert.rejects(call(admin, id, plan), { status: 409 });
  await assert.rejects(call(admin, id, { ...plan, version: 2, stage: 'clos', note: 'Terminé' }), {
    status: 409,
  });
  db.atomic(() =>
    mutate(db, admin, 'jobs', 'PUT', work.id, { ...work, status: 'done', summary: 'Défaut corrigé' }),
  );
  assert.equal((await list()).stage, 'visite');
  await call(admin, id, { ...plan, version: 3, stage: 'clos', note: 'Résolution vérifiée' });
  assert.equal((await list()).stage, 'clos');
  assert.deepEqual(db.get('jobs', original.id), original);
  assert.equal(logs.filter(([action]) => action === 'plan').length, 1);
});
test('le coffre préserve les points existants et la synchronisation génère un seul suivi', async (t) => {
  const { db, call, tech, admin, save, line } = setup(t);
  const active = save([line({ state: 'conforme' })]);
  const copy = prepare(db, tech, active.date);
  const item = copy.items.find((i) => i.job.id === active.id);
  assert.equal(item.job.lines[0].checks[0].state, 'conforme');
  assert.deepEqual(copy.controls, templates(db));
  item.job.lines[0].checks[0].state = 'defaut';
  item.dirty = true;
  item.finish = { at: Date.now() };
  const body = bundle(item);
  synchronize(db, tech, body);
  assert.equal(synchronize(db, tech, body).replayed, true);
  assert.equal((await call(admin)).cases.length, 1);
});
