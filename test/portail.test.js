// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { store } = require('../lib/store');
const { records } = require('../lib/dossiers');
const { today } = require('../lib/business');
const { plus } = require('../lib/conservation');
const api = require('../lib/portail');
function setup(t) {
  const s = store(':memory:', () => ({
    company: 'FICTIF',
    users: ['u0', 'u1', 'u2'].map((id, i) => ({ id, name: id, active: true, role: i ? 'tech' : 'admin' })),
  }));
  t.after(() => s.db.close());
  s.extensions = s.suite = true;
  const customerId = s.insert('customers', { name: 'Compte fictif' });
  const site = (name, id = customerId) =>
    s.insert('clients', { customerId: id, name, city: 'Chambéry', lat: 45.56, lng: 5.92 });
  const a = site('A'),
    b = site('B'),
    c = site('C', s.insert('customers', { name: 'Autre' }));
  const r = records(s, 'portail'),
    log = [];
  require('../lib/gestion').init(s);
  let now = Date.now();
  const opt = {
    database: s,
    clock: () => now,
    auth: require('../lib/auth').sessions(s.db, false, false),
    security: { log: (...x) => log.push(x) },
    signedIn: (req) => s.get('users', req.user),
  };
  const portail = api.service(opt),
    espace = require('../lib/espace').service({ ...opt, portail });
  async function send(path, body = {}, token = '', clientId = '', user = 'u0') {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method: 'POST',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { 'content-type': 'application/json' },
      user,
    });
    if (token) req.headers.authorization = 'Client ' + token;
    if (clientId) req.headers['x-terrain-site'] = clientId;
    let response;
    await (path.startsWith('espace/') ? espace : portail.route)(
      req,
      {
        writeHead() {},
        end: (b) => {
          response = JSON.parse(b);
        },
      },
      '/api/' + path,
    );
    return response;
  }
  const info = {
    email: 'client@example.invalid',
    name: 'Compte de test',
    rights: ['visits', 'support', 'reports'],
    clientId: a,
    until: plus(today(), 0, 1),
  };
  async function open() {
    const { id, invitation } = await send('portail/grant', info);
    const login = { email: info.email, password: randomUUID(), invitation };
    const { value } = await send('portail/ouvrir', login);
    const customer = (path, body = {}, id = a) => send('espace/client/' + path, body, value, id);
    return { id, login, customer, value };
  }
  const job = (fields = {}) =>
    s.insert('jobs', {
      userId: 'u1',
      clientId: a,
      type: 'Maintenance',
      date: plus(today(), 0, 2),
      time: '15:00',
      duration: 30,
      status: 'planned',
      lines: [],
      ...fields,
    });
  return { s, r, a, b, c, send, job, open, info, log, advance: (n) => (now += n) };
}
test('F086 et F087 · invitation unique, compte multisite, retraits immédiats, aucune fuite de prix ou de titulaire', async (t) => {
  const { s, a, b, c, open, info, send } = setup(t);
  const { id, login, customer } = await open();
  await assert.rejects(send('portail/ouvrir', login), { status: 403 });
  await assert.rejects(send('portail/grant', { ...info, accountId: id, clientId: c }), { status: 403 });
  await assert.rejects(send('portail/state', {}, '', '', 'u1'), { status: 403 });
  await assert.rejects(customer('invoice', { id: 'demo' }), { status: 403 });
  await assert.rejects(customer('accept', { id: 'demo' }), { status: 403 });
  await assert.rejects(customer('view', {}, b), { status: 403 });
  await send('portail/grant', { ...info, accountId: id, clientId: b, rights: ['support'] });
  const view = await customer('view', {}, b);
  assert.equal(view.scopes.length, 2);
  assert.deepEqual(view.reports, []);
  await assert.rejects(customer('pdf', { id: 'test' }, b), { status: 403 });
  await assert.rejects(send('espace/issue', { clientId: b, days: 2, previous: null }), { status: 409 });
  const { people, grants } = await send('portail/state');
  assert.equal(people[0].hash, undefined);
  await send(
    'portail/remove',
    grants.find((g) => g.clientId === b),
  );
  await assert.rejects(customer('view', {}, b), { status: 403 });
  const { value } = await send('portail/connexion', login);
  assert.ok(value);
  await assert.rejects(customer('view'), { status: 403 });
  await send('portail/revoke', people[0]);
  await assert.rejects(send('espace/client/view', {}, value, a), { status: 403 });
  assert.equal(records(s, 'portail').list('compte').length, 0);
});
test('F086 · échéance de l’invitation, limitation des tentatives et retrait du dernier site', async (t) => {
  const { s, a, c, info, send, advance, r } = setup(t);
  const { invitation } = await send('portail/grant', info);
  advance(900001);
  for (let i = 0; i < 8; i++)
    await assert.rejects(send('portail/ouvrir', { email: info.email, invitation }), { status: 403 });
  await assert.rejects(send('portail/ouvrir', { email: info.email, invitation }), { status: 429 });
  s.update('clients', a, { ...s.get('clients', a), customerId: s.get('clients', c).customerId });
  api.purge(s, Date.now());
  assert.equal(r.list('compte').length, 0);
});
test('F088 · conversation limitée à la demande du site et états de lecture', async (t) => {
  const { a, open, send } = setup(t);
  const { customer } = await open();
  const { id } = await customer('sav', { subject: 'Essai', detail: 'Demande de test' });
  await customer('thread', { id, body: 'Une précision' });
  const first = (await send('espace/status', { clientId: a })).tickets[0];
  await send('espace/respond', {
    clientId: a,
    id,
    status: 'working',
    updated: first.updated,
    response: 'Bien reçu',
  });
  const next = (await customer('view')).tickets[0];
  assert.equal(next.messages.length, 2);
  assert.equal(next.messages[0].read, true);
  await customer('seen', { id });
  assert.ok((await customer('view')).tickets[0].messages[1].read);
  await assert.rejects(customer('thread', { id: 'absent', body: 'Essai' }), { status: 404 });
});
test('F089 · option bornée, protection des chevauchements et de la visite initiale', (t) => {
  const { s, job, b, r } = setup(t);
  const a = s.get('jobs', job()),
    other = s.get('jobs', job({ clientId: b }));
  const slot = { date: plus(today(), 0, 3), time: '09:00' };
  const now = Date.now();
  const list = () => [slot];
  api.reserve(s, a, slot, list, now);
  assert.equal(api.overlap(s, { ...other, ...slot }, now), true);
  assert.equal(api.overlap(s, { ...other, ...slot }, now + 900000), false);
  assert.equal(s.get('jobs', a.id).date, a.date);
  assert.equal(api.reserve(s, other, null, list, now).length, 0);
  s.set('portail.intervenants.autres', '1');
  job({ clientId: b, userId: 'u2', date: plus(today(), 0, 40) });
  assert.equal(api.reserve(s, other, null, list, now).length, 1);
  api.reserve(s, other, slot, list, now);
  assert.equal(new Set(r.list('option').map((o) => o.userId)).size, 2);
  assert.equal(api.purge(s, now + 900001), 2);
});
test('F090 et F091 · avis sans position, arrêt du canal et disparition après réaffectation', async (t) => {
  const { open, send, job, s } = setup(t),
    { customer } = await open();
  const id = job(),
    j = s.get('jobs', id),
    body = { id, version: j.version, event: 'retard', minutes: 15 };
  await customer('preferences', { enabled: ['retard'] });
  await assert.rejects(send('portail/notice', body, '', '', 'u2'), { status: 403 });
  await send('portail/notice', body, '', '', 'u1');
  const view = await customer('view');
  assert.equal(view.alerts.length, 1);
  assert.equal(view.visits[0].notice[0].minutes, 15);
  await customer('preferences', { enabled: [] });
  assert.deepEqual((await customer('view')).alerts, []);
  s.update('jobs', id, { ...j, userId: 'u2' });
  assert.deepEqual((await customer('view')).visits[0].notice, []);
});
test('F092 · une évaluation par intervention, demande de rappel et retrait du texte', async (t) => {
  const { open, job, r } = setup(t),
    { customer } = await open();
  const id = job({ date: today(), status: 'done', snapshot: { client: { name: 'A' } } });
  const b = { id, score: 4, comment: 'Réponse fictive', contact: true };
  await customer('rating', b);
  await assert.rejects(customer('rating', b), { status: 409 });
  assert.equal((await customer('view')).tickets.length, 1);
  await customer('withdraw', { id });
  assert.equal(r.list('satisfaction')[0].comment, undefined);
});
test('F091 · les avis de clôture et de remise en service dépendent du résultat du contrôle', async (t) => {
  const { open, s, job, a, send } = setup(t),
    { customer } = await open();
  await customer('preferences', { enabled: ['rappel', 'retour', 'fin', 'rapport'] });
  const id = job({ date: today(), status: 'done', snapshot: { client: { name: 'A' } } });
  api.completion(s, s.get('jobs', id), id);
  assert.deepEqual(
    (await customer('view')).alerts.map((x) => x.event),
    ['fin', 'rapport'],
  );
  const second = job({ date: today(), status: 'done', snapshot: { client: { name: 'A' } } });
  records(s, 'chantiers').insert(
    'essai',
    { jobId: second, test: true, completed: true, returned: true, failed: false },
    { clientId: a },
  );
  api.completion(s, s.get('jobs', second), second);
  job({ date: plus(today(), 0, 1) });
  for (let i = 0; i < 2; i++) {
    const events = (await customer('view')).alerts.map((x) => x.event);
    assert.equal(events.filter((x) => x === 'retour').length, 1);
    assert.equal(events.filter((x) => x === 'rappel').length, 1);
  }
  const { grants } = await send('portail/state');
  await send('portail/remove', grants[0]);
  assert.equal(records(s, 'portail').list('preference').length, 0);
});
test('F089 · le créneau proposé garde l’intervenant affecté sauf réglage explicite et remplaçant habilité', async (t) => {
  const { s, a, send, job, open } = setup(t),
    { customer } = await open();
  const id = job(),
    j = s.get('jobs', id);
  s.set(
    'contraintes.v1.worker.u1',
    JSON.stringify({
      start: '08:00',
      end: '18:00',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      absence: [{ from: today(), to: plus(today(), 0, 30) }],
      skills: [],
    }),
  );
  const ask = () => customer('slots', { id, version: j.version });
  const later = job({ userId: 'u2', date: plus(today(), 0, 40) });
  assert.deepEqual((await ask()).slots, []);
  await assert.rejects(send('portail/intervenants', { enabled: true }, '', '', 'u1'), { status: 403 });
  await send('portail/intervenants', { enabled: true });
  assert.equal((await send('portail/state')).others, true);
  s.set('mission.externe.u2', JSON.stringify({ from: today(), to: plus(today(), 0, 60) }));
  assert.deepEqual((await ask()).slots, []);
  s.db.prepare('DELETE FROM settings WHERE key=?').run('mission.externe.u2');
  s.remove('jobs', later, s.get('jobs', later).version);
  assert.deepEqual((await ask()).slots, []);
  job({ userId: 'u2', date: plus(today(), 0, 40) });
  const [slot] = (await ask()).slots;
  assert.ok(slot);
  await customer('change', { id, version: j.version, ...slot });
  const shown = (await send('espace/status', { clientId: a })).visits.find((x) => x.id === id);
  assert.equal(shown.answer.status, 'pending');
  assert.deepEqual(shown.answer.worker, { from: 'u1', to: 'u2', id: 'u2' });
  const decide = { clientId: a, id, version: j.version, ...slot, at: shown.answer.at, decision: 'approve' };
  await assert.rejects(send('espace/decide', decide), { status: 409 });
  await send('espace/decide', { ...decide, userId: 'u2' });
  assert.equal(s.get('jobs', id).userId, 'u2');
});
test('F092 · la demande de rappel exige le droit Assistance', async (t) => {
  const { open, job, r, send, info } = setup(t);
  info.rights = ['reports'];
  const { customer } = await open();
  const id = job({ date: today(), status: 'done', snapshot: { client: { name: 'A' } } });
  await assert.rejects(customer('rating', { id, score: 2, comment: 'Réponse fictive', contact: true }), {
    status: 403,
  });
  assert.equal(r.list('satisfaction').length, 0);
  assert.equal((await send('espace/status', { clientId: info.clientId })).tickets.length, 0);
  await customer('rating', { id, score: 2, comment: 'Réponse fictive' });
  assert.equal(r.list('satisfaction').length, 1);
});
