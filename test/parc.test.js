// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { state, today } = require('../lib/business');
const { records } = require('../lib/dossiers');
const { prepare } = require('../lib/tournee');
const { service, overview } = require('../lib/parc');
const seed = require('../seed');

const site = { clientId: 'c1' };
const item = { ...site, equipmentId: 'e1-1' };
function image(width = 10) {
  const note = Buffer.from('Information EXIF à supprimer');
  return (
    'data:image/jpeg;base64,' +
    Buffer.concat([
      Buffer.from([255, 216, 255, 225, 0, note.length + 2]),
      note,
      Buffer.from([255, 192, 0, 8, 8, 0, 10, width >> 8, width & 255, 1, 255, 218, 0, 2, 255, 217]),
    ]).toString('base64')
  );
}
const plan = {
  ...site,
  building: 'Atelier',
  floor: 'RDC',
  image: image(),
  offline: true,
  grants: ['u2'],
  points: [{ equipmentId: 'e1-2', x: 2500, y: 6100, cone: { angle: 300, width: 88, reach: 35 } }],
};
function setup(t) {
  const s = store(':memory:', seed);
  s.extensions = true;
  t.after(() => s.db.close());
  const admin = s.get('users', 'u0'),
    tech = s.get('users', 'u2'),
    other = s.get('users', 'u3');
  const logs = [];
  const route = service({
    database: s,
    signedIn: (req) => (req.auth ? req.auth() : req.user),
    security: { log: (u, ...args) => logs.push([u.id, ...args]) },
  });
  async function call(user, key, body, auth) {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Object.assign(Readable.from(body ? [data] : []), {
      user,
      auth,
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'content-length': data?.length || 0 },
      url: '/api/parc/' + key,
    });
    let result;
    const headers = {};
    await route(
      req,
      {
        setHeader(k, v) {
          headers[k] = v;
        },
        writeHead(status, values) {
          assert.equal(status, 200);
          Object.assign(headers, values);
        },
        end(bytes) {
          result = headers['Content-Type'] === 'application/pdf' ? { bytes, headers } : JSON.parse(bytes);
        },
      },
      req.url,
    );
    return result;
  }
  const day = s.get('jobs', 'j002').date;
  const r = records(s, 'parc');
  return { s, admin, tech, other, logs, call, r, day };
}
function installation(s, e, changes = []) {
  const j = s.get('jobs', 'j002');
  s.update('jobs', j.id, {
    ...j,
    type: 'Installation',
    status: 'done',
    date: '2024-02-10',
    lines: [{ equipmentId: e.id, changes, checks: [{ label: 'Essai', state: 'conforme' }], photos: [] }],
    summary: 'Démonstration',
    snapshot: {
      company: 'Entreprise fictive',
      user: { name: 'Technicien' },
      client: { id: 'c1', name: 'Site' },
      equipment: [e],
    },
  });
  return j.id;
}
test('cycles par composant, fin de mois, mise à jour concurrente et suppression', async (t) => {
  const { s, admin, tech, call, logs } = setup(t);
  const e = s.get('equipment', item.equipmentId);
  s.update('equipment', e.id, { ...e, installed: '2024-01-01' });
  const cycle = { ...item, component: 'Disque 1', operation: 'Tester', base: '2024-01-31', months: 1 };
  await assert.rejects(call(tech, 'cycle', cycle), { status: 403 });
  await assert.rejects(call(admin, 'cycle', { ...cycle, months: 0 }), { status: 400 });
  await assert.rejects(call(admin, 'cycle', { ...cycle, base: '2023-12-31' }), { status: 400 });
  const { id } = await call(admin, 'cycle', cycle);
  await assert.rejects(call(admin, 'cycle', { ...cycle, component: '  DISQUE  1 ' }), { status: 409 });
  const machine = (await call(tech, 'site', site)).machines.find((m) => m.id === e.id);
  assert.equal(machine.cycles.find((c) => c.id === id).due, '2024-02-29');
  assert.equal(machine.level, 'danger');
  assert.ok(
    overview(s).some((m) => m.equipmentId === e.id && m.day === '2024-02-29' && m.label.includes('Disque 1')),
  );
  await call(admin, 'cycle', { ...cycle, id, version: 1, base: today(), months: 12 });
  await assert.rejects(call(admin, 'cycle', { ...cycle, id, version: 1 }), { status: 409 });
  await assert.rejects(call(tech, 'delete-cycle', { ...site, id, version: 2 }), { status: 403 });
  await call(admin, 'delete-cycle', { ...site, id, version: 2 });
  assert.ok(logs.some(([, event]) => event === 'parc-cycle'));
  assert.ok(!overview(s).some((m) => m.label.includes('Disque 1')));
});
test('carnet de santé, dernière consommation par référence, seuil documenté et garantie interne', async (t) => {
  const { s, admin, call } = setup(t);
  const e = s.get('equipment', item.equipmentId);
  e.installed = '2024-01-01';
  e.battery = '';
  e.accumulator = '';
  e.power = [
    { kind: 'pile', ref: 'P1', qty: 1, replacementMonths: 6, source: 'Exemple fictif' },
    { kind: 'pile', ref: 'P2', qty: 1, months: 4, replacementMonths: 9, source: 'Exemple fictif' },
    { kind: 'batterie', ref: 'B1', qty: 1, autonomyMonths: 36, source: 'Exemple fictif' },
  ];
  s.update('equipment', e.id, e);
  installation(s, e, [{ kind: 'pile', ref: 'P1', qty: 2 }]);
  records(s, 'logistique').insert(
    'warranty',
    {
      equipmentId: e.id,
      serial: e.serial,
      model: e.model,
      date: '2024-01-01',
      until: '2025-01-01',
      supplier: 'Masqué',
    },
    { ...site, days: 365 },
  );
  const m = (await call(admin, 'site', site)).machines.find((x) => x.id === e.id);
  assert.deepEqual(m.warranty, { date: '2024-01-01', until: '2025-01-01' });
  assert.ok(m.signals.some((x) => x.label.includes('2 au lieu de 1') && x.label.includes('avant le seuil')));
  assert.equal(m.cycles[0].due, '2024-08-10');
  assert.equal(m.cycles[1].due, '2024-05-01');
  assert.equal(m.cycles[2].due, '');
  assert.equal(m.history[0].changes[0].qty, 2);
});
test('étiquette opaque, accès par site, seules les étiquettes de la tournée et retrait d’appareil', async (t) => {
  const { s, admin, tech, other, call, day } = setup(t);
  await assert.rejects(call(tech, 'label', item), { status: 403 });
  const q = await call(admin, 'label', item);
  assert.match(q.code, /^ET-[0-9A-F]{24}$/);
  assert.deepEqual(await call(admin, 'label', item), q);
  assert.deepEqual(await call(tech, 'lookup', q), item);
  await assert.rejects(call(other, 'lookup', q), { status: 404 });
  await assert.rejects(call(null, 'lookup', q), { status: 403 });
  await assert.rejects(call(tech, 'lookup', { code: 'non valide' }), { status: 400 });
  assert.equal(prepare(s, tech, day).parcCodes[q.code], item.equipmentId);
  s.extensions = false;
  assert.equal(prepare(s, tech, day).parcCodes, undefined);
  s.extensions = true;
  const e = s.get('equipment', item.equipmentId);
  s.update('equipment', e.id, { ...e, retiredOn: today() });
  await assert.rejects(call(tech, 'lookup', q), { status: 404 });
  assert.equal(prepare(s, tech, day).parcCodes[q.code], undefined);
});
test('plans multi-niveaux, exclusion des autres sites, fichiers bornés et contrôle des cônes', async (t) => {
  const { call, admin, tech, other } = setup(t);
  await assert.rejects(call(tech, 'save-plan', plan), { status: 403 });
  await assert.rejects(call(admin, 'save-plan', { ...plan, image: image(2049) }), { status: 400 });
  const p = plan.points[0];
  for (const point of [
    { ...p, equipmentId: item.equipmentId },
    { ...p, x: -1 },
    { ...p, cone: { ...p.cone, angle: 360 } },
    { ...p, cone: { ...p.cone, reach: 0 } },
  ])
    await assert.rejects(call(admin, 'save-plan', { ...plan, points: [point] }), { status: 400 });
  await assert.rejects(call(admin, 'save-plan', { ...plan, points: [{ ...p, equipmentId: 'e2-1' }] }), {
    status: 404,
  });
  const { id } = await call(admin, 'save-plan', plan);
  await assert.rejects(call(admin, 'save-plan', plan), { status: 409 });
  await call(admin, 'save-plan', { ...plan, floor: 'Étage', grants: [] });
  await call(admin, 'save-plan', { ...plan, building: 'Annexe', grants: [] });
  assert.equal((await call(admin, 'site', site)).plans.length, 3);
  assert.equal((await call(tech, 'site', site)).plans.length, 1);
  const query = { ...site, id, version: 1 };
  const level = await call(tech, 'plan', query);
  assert.equal(level.grants, undefined);
  assert.deepEqual(level.points[0].cone, p.cone);
  assert.doesNotMatch(Buffer.from(level.image.split(',')[1], 'base64').toString(), /EXIF/);
  await assert.rejects(call(other, 'plan', query), { status: 403 });
  await assert.rejects(call(tech, 'verify', { ...query, version: 2 }), { status: 409 });
  await assert.rejects(call(admin, 'save-plan', { ...plan, ...query }), { status: 409 });
  await call(admin, 'delete-plan', query);
  await assert.rejects(call(admin, 'plan', query), { status: 404 });
});
test('hors connexion sur demande, autorisation révocable, contrôle après lecture du corps', async (t) => {
  const { call, admin, tech, other, s, day } = setup(t);
  const { id } = await call(admin, 'save-plan', plan);
  await call(admin, 'save-plan', { ...plan, offline: false, floor: 'Étage' });
  for (const scope of [state(s, admin, false), state(s, tech, false), prepare(s, tech, day)])
    assert.doesNotMatch(JSON.stringify(scope), /data:image\/jpeg|EXIF|pc-board/);
  const maps = [{ ...site, id, version: 1 }];
  const bundle = await call(tech, 'offline', { day });
  assert.deepEqual(
    bundle.maps.map((x) => x.id),
    [id],
  );
  assert.equal(bundle.skipped, 0);
  assert.ok(bundle.until > Date.now() && bundle.until <= Date.now() + 86400000);
  assert.deepEqual((await call(other, 'offline', { day })).maps, []);
  assert.deepEqual(await call(tech, 'check', { day, maps }), { ok: [id] });
  await call(admin, 'save-plan', { ...plan, id, version: 1, image: null, grants: [] });
  assert.deepEqual(await call(tech, 'check', { day, maps }), { ok: [] });
  assert.deepEqual((await call(tech, 'offline', { day })).maps, []);
  await assert.rejects(call(tech, 'plan', { ...site, id, version: 2 }), { status: 403 });
  let count = 0;
  await assert.rejects(
    call(admin, 'save-plan', { ...plan, floor: 'Autre' }, () => (++count === 1 ? admin : tech)),
    { status: 403 },
  );
});
test('PV après installation, aperçu lié aux choix, signature distincte, PDF et effacement lié', async (t) => {
  const { call, admin, other, s, r } = setup(t);
  const { id } = await call(admin, 'save-plan', plan);
  const b = {
    ...site,
    jobId: 'j002',
    trained: true,
    details: 'Essai',
    decision: 'Avec réserves',
    reserves: 'Revoir le réglage',
    warranty: '2024-02-20',
    maps: [id],
  };
  await assert.rejects(call(admin, 'preview', b), { status: 403 });
  installation(s, s.get('equipment', item.equipmentId));
  await assert.rejects(call(admin, 'preview', { ...b, reserves: '' }), { status: 400 });
  const { view, stamp } = await call(admin, 'preview', b);
  assert.equal(view.equipment.length, 1);
  assert.equal(view.lines[0].checks[0].state, 'conforme');
  await assert.rejects(call(admin, 'receipt', { ...b, confirm: true, stamp }), { status: 400 });
  const doc = {
    ...b,
    confirm: true,
    stamp,
    signature: {
      name: 'Signataire fictif',
      strokes: [
        [
          [0, 0],
          [1, 1],
          [2, 2],
          [4, 2],
        ],
      ],
    },
  };
  await assert.rejects(call(admin, 'receipt', { ...doc, details: 'Changement' }), { status: 409 });
  const pv = await call(admin, 'receipt', doc);
  await assert.rejects(call(admin, 'receipt', doc), { status: 409 });
  await assert.rejects(call(other, 'pdf/' + pv.id), { status: 403 });
  await call(admin, 'delete-plan', { ...site, id, version: 1 });
  const { bytes, headers } = await call(admin, 'pdf/' + pv.id);
  assert.equal(headers['Cache-Control'], 'private, no-store');
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert.ok(r.get('pv', pv.id).ink);
  s.db.prepare('DELETE FROM jobs WHERE id=?').run('j002');
  assert.equal(r.get('pv', pv.id), null);
});

test('la dernière visite clôturée permet son PV, sans rétablir les droits du site', async (t) => {
  const { s, admin, tech, call } = setup(t);
  const { id } = await call(admin, 'save-plan', plan);
  s.db.prepare('DELETE FROM jobs WHERE id=?').run('j016');
  const jobId = installation(s, s.get('equipment', item.equipmentId));
  const b = {
    ...site,
    jobId,
    trained: false,
    details: '',
    decision: 'Sans réserve',
    reserves: '',
    warranty: '',
    maps: [],
  };
  await assert.rejects(call(tech, 'site', site), { status: 403 });
  assert.deepEqual((await call(tech, 'reception', b)).plans, []);
  await assert.rejects(call(tech, 'preview', { ...b, maps: [id] }), { status: 403 });
  const { stamp } = await call(tech, 'preview', b);
  const result = await call(tech, 'receipt', {
    ...b,
    confirm: true,
    stamp,
    signature: {
      name: 'Signataire fictif',
      strokes: [
        [
          [0, 0],
          [1, 1],
          [2, 2],
          [4, 2],
        ],
      ],
    },
  });
  const { bytes } = await call(tech, 'pdf/' + result.id);
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await call(tech, 'reception', b)).visits[0].pv, result.id);
});

const ink = {
  name: 'Signataire fictif',
  strokes: [
    [
      [0, 0],
      [1, 1],
      [2, 2],
      [4, 2],
    ],
  ],
};
test('le responsable annule un PV avec motif, l’archive reste et une nouvelle réception est possible', async (t) => {
  const { call, admin, tech, s, r, logs } = setup(t);
  const jobId = installation(s, s.get('equipment', item.equipmentId));
  const b = {
    ...site,
    jobId,
    trained: true,
    details: 'Essai',
    decision: 'Refusée',
    reserves: 'Motif erroné',
    warranty: '',
    maps: [],
  };
  const first = await call(admin, 'receipt', {
    ...b,
    confirm: true,
    ...(await call(admin, 'preview', b)),
    signature: ink,
  });
  await assert.rejects(call(admin, 'preview', b), { status: 409 });
  const before = r.get('pv', first.id);
  const cancel = { ...site, id: first.id, version: before.version, reason: 'Décision saisie par erreur' };
  await assert.rejects(call(tech, 'cancel-receipt', cancel), { status: 403 });
  await assert.rejects(call(admin, 'cancel-receipt', { ...cancel, reason: '  ' }), { status: 400 });
  await assert.rejects(call(admin, 'cancel-receipt', { ...cancel, version: 2 }), { status: 409 });
  await assert.rejects(call(admin, 'cancel-receipt', { ...cancel, clientId: 'c2' }), { status: 404 });
  assert.ok(!logs.some(([, event]) => event === 'parc-reception-annulee'));
  assert.deepEqual(await call(admin, 'cancel-receipt', cancel), { id: first.id });
  assert.deepEqual(logs.at(-1), [admin.id, 'parc-reception-annulee', 'clients', site.clientId]);
  await assert.rejects(call(admin, 'cancel-receipt', { ...cancel, version: 2 }), { status: 409 });
  const archived = r.get('pv', first.id);
  assert.equal(archived.expires, before.expires);
  assert.equal(archived.cancelled.reason, 'Décision saisie par erreur');
  assert.equal(archived.cancelled.by, admin.id);
  assert.equal(archived.decision, 'Refusée');
  assert.deepEqual(archived.ink, before.ink);
  const listed = (await call(admin, 'reception', b)).visits[0];
  assert.equal(listed.pv, undefined);
  assert.deepEqual(
    listed.cancelled.map((p) => p.id),
    [first.id],
  );
  const { bytes } = await call(admin, 'pdf/' + first.id);
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  const fixed = { ...b, decision: 'Sans réserve', reserves: '' };
  const second = await call(admin, 'receipt', {
    ...fixed,
    confirm: true,
    ...(await call(admin, 'preview', fixed)),
    signature: ink,
  });
  assert.notEqual(second.id, first.id);
  const site1 = (await call(admin, 'site', site)).visits.find((v) => v.id === jobId);
  assert.equal(site1.pv, second.id);
  assert.equal(site1.version, 1);
  assert.equal(site1.cancelled.length, 1);
  await assert.rejects(call(admin, 'preview', fixed), { status: 409 });
  s.db.prepare('DELETE FROM jobs WHERE id=?').run(jobId);
  assert.equal(r.get('pv', first.id), null);
});

test('la démonstration propose une installation clôturée sans procès-verbal', async (t) => {
  const { call, admin, s } = setup(t);
  const jobs = s.list('jobs').filter((j) => j.type === 'Installation' && j.status === 'done' && j.snapshot);
  assert.equal(jobs.length, 1);
  const [job] = jobs;
  const visits = (await call(admin, 'site', { clientId: job.clientId })).visits;
  assert.deepEqual(
    visits.map((v) => [v.id, v.pv]),
    [[job.id, undefined]],
  );
  const b = {
    clientId: job.clientId,
    jobId: job.id,
    trained: false,
    details: '',
    decision: 'Sans réserve',
    reserves: '',
    warranty: '',
    maps: [],
  };
  const { view } = await call(admin, 'preview', b);
  assert.equal(view.equipment.length, job.snapshot.equipment.length);
});

test('la copie chiffrée des niveaux expire même sans déverrouillage, le brouillon reste intact', async () => {
  const tour = require('../public/mobile');
  const phrase = require('node:crypto').randomUUID();
  const salt = tour.random(16),
    key = await tour.derive(phrase, salt);
  const data = {
    day: '2024-01-10',
    items: [{ note: 'brouillon fictif' }],
    floors: { maps: [plan], until: Date.now() + 86400000 },
  };
  const saved = await tour.seal(data, key, salt);
  assert.doesNotMatch(JSON.stringify(saved), /Atelier|EXIF|fictif/);
  assert.equal(tour.purgePlans(saved), false);
  assert.deepEqual((await tour.open(saved, phrase)).data, data);
  const separate = await tour.seal(data, key, salt);
  separate.levels = saved.levels;
  assert.equal((await tour.open(separate, phrase)).data.floors, undefined);
  saved.levels.until = 0;
  assert.equal(tour.purgePlans(saved), true);
  assert.equal(saved.levels, undefined);
  const clear = await tour.open(saved, phrase);
  assert.deepEqual(clear.data.items, data.items);
  assert.equal(clear.data.floors, undefined);
});
