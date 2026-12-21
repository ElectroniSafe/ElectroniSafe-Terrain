// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');
const { store } = require('../lib/store');
const { service, apply, appearance, signals, channel } = require('../lib/liaison');
const { records } = require('../lib/dossiers');
const now = Date.now(),
  day = 86400000;
function setup(t, box = false) {
  const s = store(':memory:', require('../seed'));
  s.extensions = true;
  const log = [];
  const actor = s.get('users', 'u0'),
    tech = s.get('users', 'u2');
  let dir,
    env = {};
  if (box) {
    const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'liaison-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    dir = path.join(temp, 'formation');
    fs.mkdirSync(dir);
    env = { TERRAIN_DOSSIER_ECHANGES: dir, TERRAIN_CODE_AGENCE: 'formation' };
  }
  const options = {
    database: s,
    signedIn: (req) => req.user,
    security: { log: (...x) => log.push(x) },
    clock: () => now,
    schedule: false,
    env,
  };
  const listener = service(options);
  t.after(() => {
    listener.stop();
    s.db.close();
  });
  async function call(key, user = actor, body) {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
      user,
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
    });
    let result;
    await listener.route(
      req,
      {
        writeHead() {},
        end(data) {
          result = JSON.parse(data);
        },
      },
      '/api/liaison/' + key,
    );
    return result;
  }
  const send = (name, data) =>
    fs.writeFileSync(
      path.join(dir, 'service-' + name + '.json'),
      JSON.stringify({ code: 'formation', version: 1, at: now, ...data }),
    );
  return { s, log, actor, tech, options, call, send, dir, env, ...listener };
}
const event = { equipmentId: 'e1-1', kind: 'batterie', value: 18, at: now };
test('Accueil réservé au responsable, données limitées, restauration et conflit', async (t) => {
  const { s, call, tech, actor, log } = setup(t);
  const b = { title: 'Fictif', message: 'Essai', color: '#123ABC', hours: '', version: 0, cardId: '' };
  assert.equal((await call('state')).active, false);
  await assert.rejects(call('state', tech), { status: 403 });
  await assert.rejects(call('refresh', actor, {}), { status: 409 });
  await assert.rejects(call('appearance', tech, b), { status: 403 });
  await assert.rejects(call('appearance', actor, { ...b, color: 'rouge' }), { status: 400 });
  await call('appearance', actor, b);
  assert.deepEqual(Object.keys(appearance(s)).sort(), ['color', 'hours', 'message', 'title']);
  await assert.rejects(call('appearance', actor, b), { status: 409 });
  const { cardId, version } = await call('state');
  await call('appearance', actor, { cardId, version, clear: true });
  assert.equal(appearance(s), null);
  assert.equal(log.length, 2);
});
test('Alertes de session sans adresse ni intitulé, refus si compte désactivé', async (t) => {
  const { s, call, tech } = setup(t);
  const reply = await call('notifications', tech);
  assert.deepEqual(Object.keys(reply).sort(), ['count', 'owner', 'revision']);
  assert.equal(reply.owner, tech.id);
  const { today } = require('../lib/business');
  const { plus } = require('../lib/conservation');
  const visit = { clientId: 'c1', userId: tech.id, status: 'planned' };
  s.insert('jobs', { ...visit, date: plus(today(), 0, 7) });
  assert.deepEqual(await call('notifications', tech), reply);
  s.insert('jobs', { ...visit, date: plus(today(), 0, 6) });
  const updated = await call('notifications', tech);
  assert.equal(updated.count, reply.count + 1);
  assert.notEqual(updated.revision, reply.revision);
  await assert.rejects(call('notifications', { ...tech, active: false }), { status: 403 });
});
test('Alerte du parc, non-rejeu, retrait du matériel et purge réelle des signaux à 24 heures', (t) => {
  const { s } = setup(t);
  assert.equal(apply(s, { events: [event] }, now), 1);
  assert.equal(signals(s, now)[0].fault, true);
  assert.ok(
    require('../lib/parc')
      .overview(s)
      .some((d) => d.label.includes('18 %')),
  );
  assert.equal(apply(s, { events: [event] }, now), 0);
  assert.throws(() => apply(s, { events: [{ ...event, value: 102 }] }, now), { status: 400 });
  assert.equal(signals(s, now + day).length, 0);
  const e = s.get('equipment', event.equipmentId);
  s.update('equipment', e.id, { ...e, retiredOn: '2026-01-01' });
  assert.equal(signals(s, now).length, 0);
  s.db
    .prepare("UPDATE extension_records SET data=json_set(data,'$.at',?) WHERE domain='liaison'")
    .run(now - day);
  const c = require('../lib/conservation').conservation({
    database: s,
    security: { log() {} },
    schedule: false,
  });
  c.run();
  c.stop();
  assert.equal(records(s, 'liaison').list('signal').length, 0);
});
test('Fichiers dédiés, refus de croisement, catalogue fictif sans activation et bilan agrégé', async (t) => {
  const { env, call, send, tick, dir, options } = setup(t, true);
  assert.throws(() => channel({ ...env, TERRAIN_HOSTED: '1', TERRAIN_SLUG: 'autre' }));
  assert.throws(() => channel({ ...env, TERRAIN_DOSSIER_ECHANGES: __dirname }));
  send('signaux', { code: 'autre', events: [event] });
  tick();
  assert.equal((await call('state')).problem, true);
  assert.equal(fs.existsSync(path.join(dir, 'terrain-etat.json')), false);
  send('signaux', { events: [event] });
  for (const flag of ['suspended', 'demo']) service({ ...options, [flag]: true }).tick();
  assert.equal(fs.existsSync(path.join(dir, 'terrain-etat.json')), false);
  tick();
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'terrain-etat.json')));
  assert.equal(data.metrics.alerts, 1);
  assert.deepEqual(Object.keys(data.metrics).sort(), [
    'alerts',
    'cents',
    'done',
    'late',
    'overdue',
    'pending',
    'sites',
  ]);
  send('bilan', data);
  send('catalogue', {
    catalogue: {
      supplier: 'FICTIF',
      revision: 1,
      items: [{ kind: 'Alarme', name: 'Détecteur FICTIF', model: 'FICTIF-A', brand: 'FICTIF' }],
    },
  });
  const response = await call('state');
  assert.equal(response.problem, false);
  assert.equal(response.pack.items.length, 1);
  assert.equal(response.report.alerts, 1);
  send('bilan', { ...data, at: now - 32 * day });
  assert.equal((await call('state')).report, null);
  fs.unlinkSync(path.join(dir, 'service-signaux.json'));
  tick();
  assert.equal((await call('state')).events.length, 0);
  send('signaux', { events: [event] });
  tick();
  assert.equal((await call('state')).events.length, 1);
  send('signaux', { events: [event, { ...event, kind: 'commission' }] });
  tick();
  assert.equal((await call('state')).events.length, 0);
  assert.equal((await call('state')).problem, true);
});
test('F109 · avis limité aux échanges de l’agence et rapprochement local sans écriture', async (t) => {
  const { s, send, call } = setup(t, true);
  const bulletin = {
    provider: 'fictif',
    source: 'FICTIF',
    items: [{ model: 'FICTIF-A', reference: 'AVIS-FICTIF', campaign: false, end: '2030-07-01' }],
  };
  send('support', bulletin);
  assert.equal((await call('state')).support, undefined);
  s.suite = true;
  const id = s.insert('catalog', { brand: 'Fictif', model: 'FICTIF-A', name: 'Fictif' });
  records(s, 'patrimoine').insert('model', { catalogId: id, support: '2031-07-01' });
  const [info] = (await call('state')).support;
  assert.equal(info.local, '2031-07-01');
  assert.notEqual(info.end, info.local);
  send('support', { ...bulletin, code: 'autre' });
  assert.deepEqual((await call('state')).support, []);
  send('support', { ...bulletin, at: now - day });
  assert.deepEqual((await call('state')).support, []);
});
test('F113 · tâche de fond sur consentement, arrêt immédiat et aucune donnée métier transmise au téléphone', async (t) => {
  const { s, call, tech, actor } = setup(t);
  const ask = (action, id, consent) => call('fond', tech, { action, id, consent });
  await assert.rejects(ask('activer'), { status: 404 });
  s.suite = true;
  await assert.rejects(ask('activer'), { status: 409 });
  const { id, expires } = await ask('activer', null, true);
  await assert.rejects(call('fond', actor, { action: 'verifier', id }), { status: 403 });
  assert.deepEqual(await ask('verifier', id), { changed: false });
  s.insert('jobs', {
    clientId: 'c1',
    userId: tech.id,
    status: 'planned',
    date: require('../lib/business').today(),
  });
  assert.deepEqual(await ask('verifier', id), { changed: true });
  assert.deepEqual(await ask('verifier', id), { changed: false });
  assert.equal(records(s, 'liaison').get('fond', id).expires, expires);
  await ask('arreter', id);
  await assert.rejects(ask('verifier', id), { status: 403 });
});
test('F113 · notification générique hors page, retrait avant affichage et session expirée', async () => {
  const actions = {},
    shown = [];
  let tags = [],
    status = 200;
  const tag = 'terrain-planning-' + require('node:crypto').randomUUID();
  const self = {
    location: { origin: 'https://example.invalid' },
    addEventListener: (k, fn) => (actions[k] = fn),
    registration: {
      periodicSync: {
        getTags: () => tags,
        unregister: () => {
          tags = [];
        },
      },
      showNotification: (title, options) => shown.push(options),
    },
  };
  require('node:vm').runInNewContext(fs.readFileSync(path.resolve(__dirname, '../public/sw.js'), 'utf8'), {
    self,
    URL,
    fetch: async () => ({ ok: status === 200, status, json: async () => ({ changed: true }) }),
  });
  async function check() {
    let task;
    actions.periodicsync({ tag, waitUntil: (p) => (task = p) });
    await task;
  }
  await check();
  assert.equal(shown.length, 0);
  tags = [tag];
  await check();
  assert.equal(shown[0].body, 'Votre planning a changé. Consultez votre tournée.');
  status = 403;
  await check();
  assert.equal(shown.length, 1);
  assert.deepEqual(tags, []);
});
