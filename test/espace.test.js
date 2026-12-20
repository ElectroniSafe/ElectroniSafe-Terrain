// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { service, clientReport } = require('../lib/espace');
const { randomUUID } = require('node:crypto');
const { mutate } = require('../lib/business');
const { init } = require('../lib/gestion');

function fixture(t, options = {}) {
  const s = store(':memory:', () => ({
    company: 'Entreprise test',
    users: [
      { id: 'u0', active: true, role: 'admin', name: 'Direction' },
      { id: 'u1', active: true, role: 'tech', name: 'Équipe' },
    ],
  }));
  t.after(() => s.db.close());
  init(s);
  const customerId = s.insert('customers', { name: 'Compte test' });
  const newSite = (name) =>
    s.insert('clients', { customerId, name, email: 'site@example.invalid', notes: 'INTERNE' });
  const clientId = newSite('Site A'),
    other = newSite('Site B');
  const events = [],
    messages = [];
  let now = Date.now();
  const route = service({
    database: s,
    signedIn: (req) => s.get('users', req.user),
    security: { log: (...e) => events.push(e) },
    clock: () => now,
    demo: true,
    publicOrigin: new URL('https://terrain.example.invalid'),
    mail: {
      from: 'test@example.invalid',
      transport: {
        sendMail: async (m) => {
          messages.push(m);
          return { accepted: [m.to.address] };
        },
      },
    },
    ...options,
  });
  const send = async (path, b = {}, token, user = 'u0') => {
    const req = Readable.from([Buffer.from(JSON.stringify(b))]);
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json' };
    req.user = user;
    if (token) req.headers.authorization = 'Bearer ' + token;
    let result;
    await route(
      req,
      {
        writeHead: (code) => assert.equal(code, 200),
        end: (data) => (result = Buffer.isBuffer(data) ? data : JSON.parse(data)),
      },
      '/api/espace/' + path,
    );
    return result;
  };
  const issue = (previous = null, days = 7) => send('issue', { clientId, previous, days });
  const portal =
    (token) =>
    (key = 'view', body = {}) =>
      send('client/' + key, body, token);
  const job = (fields = {}) =>
    mutate(s, s.get('users', 'u0'), 'jobs', 'POST', null, {
      clientId,
      status: 'planned',
      userId: 'u1',
      type: 'Maintenance',
      date: '2099-02-02',
      time: '09:00',
      duration: 60,
      notes: 'INTERNE',
      ...fields,
    }).id;
  const advance = (days) => (now += days * 86400000);
  return { s, send, issue, portal, job, advance, clientId, other, events, messages };
}
test('Accès temporaire par site, preuve seule, sans authentification administrative ni divulgation au journal', async (t) => {
  const { s, send, issue, portal, clientId, advance, events } = fixture(t);
  await assert.rejects(send('status', { clientId }, null, 'u1'), { status: 403 });
  await assert.rejects(send('client/view', {}), { status: 403 });
  await assert.rejects(issue(null, 31), { status: 400 });
  const a = await issue();
  const get = portal(a.token);
  assert.equal((await get()).site.name, 'Site A');
  const stored = s.db.prepare('SELECT * FROM espace_links').all();
  assert.equal(stored[0].proof.length, 64);
  assert.ok(!JSON.stringify([stored, events, await send('status', { clientId })]).includes(a.token));
  await assert.rejects(issue(), { status: 409 });
  const b = await issue(a.id);
  await assert.rejects(get(), { status: 403 });
  await send('revoke', { clientId, previous: b.id });
  await assert.rejects(portal(b.token)(), { status: 403 });
  const c = await issue(null, 1);
  advance(1);
  await assert.rejects(portal(c.token)(), { status: 403 });
  assert.equal((await send('status', { clientId })).link, null);
  const d = await issue();
  s.update('clients', clientId, { ...s.get('clients', clientId), email: 'changed@example.invalid' });
  await assert.rejects(portal(d.token)(), { status: 403 });
});
test('Rapports PDF et contrats du site uniquement, sans données techniques privées', async (t) => {
  const { s, clientId, other, issue, portal } = fixture(t);
  const reportId = (where) =>
    s.insert('jobs', {
      clientId: where,
      userId: 'u1',
      status: 'done',
      date: '2020-03-10',
      time: '09:00',
      type: 'Maintenance',
      duration: 45,
      summary: 'Fonctionnement vérifié\nSIM 1 enregistrée (fin 1234).',
      notes: 'INTERNE',
      snapshot: {
        company: 'Test',
        user: { name: 'INTERNE' },
        client: { name: 'Test', contact: 'INTERNE' },
        equipment: [{ id: 'e', name: 'Détecteur', sim: 'INTERNE', location: 'INTERNE' }],
      },
      lines: [
        {
          equipmentId: 'e',
          photos: ['INTERNE'],
          action: 'Test\nSIM 1 enregistrée (fin 1234).',
          replacement: { description: 'Capteur remplacé', next: { sim: 'INTERNE' } },
        },
      ],
    });
  const a = reportId(clientId),
    b = reportId(other);
  s.insert('contracts', { clientId, number: 'C-A', notes: 'INTERNE', amount: 150 });
  s.insert('contracts', { clientId: other, number: 'C-B' });
  const p = portal((await issue()).token);
  const data = await p();
  assert.equal(data.reports.length, 1);
  assert.equal(data.contracts[0].amount, 150);
  assert.doesNotMatch(
    JSON.stringify([data, clientReport(s.get('jobs', a))]),
    /INTERNE|SIM|1234\.|C-B|Site B/,
  );
  await assert.rejects(p('pdf', { id: b }), { status: 404 });
  const pdf = await p('pdf', { id: a });
  assert.equal(pdf.toString('ascii', 0, 4), '%PDF');
  s.update('jobs', a, { ...s.get('jobs', a), archivedOn: '2021-01-01' });
  await assert.rejects(p('pdf', { id: a }), { status: 404 });
});
test('Un créneau est proposé, recontrôlé et accepté uniquement par le responsable', async (t) => {
  const { s, clientId, other, issue, portal, send, job } = fixture(t);
  const id = job(),
    fixed = job({ clientId: other, time: '11:00' });
  const p = portal((await issue()).token);
  const q = { id, version: 1 };
  await assert.rejects(p('confirm', { id: fixed, version: 1 }), { status: 404 });
  await p('confirm', q);
  assert.equal((await p()).visits[0].answer.status, 'confirmed');
  const { slots } = await p('slots', q);
  assert.ok(slots.length > 1);
  assert.ok(!slots.some((o) => o.date === '2099-02-02' && o.time === '11:00'));
  await assert.rejects(p('change', { ...q, date: '2099-02-02', time: '11:00' }), { status: 409 });
  const propose = async (slot) => {
    await p('change', { ...q, ...slot });
    const { visits } = await send('status', { clientId });
    assert.equal(visits[0].answer.status, 'pending');
    return { ...q, clientId, decision: 'approve', ...slot, at: visits[0].answer.at };
  };
  const request = await propose(slots[0]);
  assert.equal(s.get('jobs', id).time, '09:00');
  await assert.rejects(send('decide', request, null, 'u1'), { status: 403 });
  await assert.rejects(p('decide', request), { status: 404 });
  job({ clientId: other, ...slots[0] });
  await assert.rejects(send('decide', request), { status: 409 });
  await send('decide', { ...request, decision: 'decline' });
  assert.equal((await p()).visits[0].answer.status, 'declined');
  // Le conflit a pu aussi modifier la faisabilité des trajets suivants.
  const refreshed = await p('slots', q);
  assert.ok(!refreshed.slots.some((v) => v.time === slots[0].time && v.date === slots[0].date));
  const next = await propose(refreshed.slots[0]);
  await send('decide', next);
  assert.equal(s.get('jobs', id).time, next.time);
  assert.equal((await p()).visits[0].answer.status, 'approved');
  await assert.rejects(p('confirm', q), { status: 409 });
});
test('SAV, retrait des métadonnées, réponse au client et effacement sur archivage du site', async (t) => {
  const { s, clientId, other, issue, portal, send } = fixture(t);
  const p = portal((await issue()).token);
  const ticket = { subject: 'Défaut', detail: 'Sur le détecteur' };
  await assert.rejects(p('sav', { ...ticket, photos: ['incorrect'] }), { status: 400 });
  assert.equal((await p()).tickets.length, 0);
  const encoded =
    'data:image/jpeg;base64,' +
    Buffer.from('ffd8ffe1000601020304ffc00008080001000101ffda0002ffd9', 'hex').toString('base64');
  await p('sav', { ...ticket, photos: [encoded] });
  const [entry] = (await send('status', { clientId })).tickets;
  assert.equal(entry.images.length, 1);
  const { jpeg } = await send('photo', { clientId, id: entry.images[0] });
  assert.ok(!Buffer.from(jpeg.split(',')[1], 'base64').includes(Buffer.from([1, 2, 3, 4])));
  await assert.rejects(send('photo', { clientId: other, id: entry.images[0] }), { status: 404 });
  await assert.rejects(p('photo', { id: entry.images[0] }), { status: 404 });
  const response = {
    clientId,
    id: entry.id,
    updated: entry.updated,
    response: 'Contrôle à prévoir',
    status: 'working',
  };
  await send('respond', response);
  await assert.rejects(send('respond', response), { status: 409 });
  const [saved] = (await p()).tickets;
  assert.equal(saved.response, response.response);
  assert.equal(saved.images, undefined);
  s.update('clients', clientId, { ...s.get('clients', clientId), archivedOn: '2026-02-01' });
  await assert.rejects(p(), { status: 403 });
  for (const name of ['espace_links', 'espace_requests', 'espace_photos'])
    assert.equal(s.db.prepare('SELECT count(*) n FROM ' + name).get().n, 0);
});
test('Accord explicite, document partagé et inchangé, aucune acceptation de facture', async (t) => {
  const { s, clientId, other, issue, portal } = fixture(t);
  function doc(kind, where = clientId, shared = true) {
    const id = randomUUID();
    s.db
      .prepare('INSERT INTO gestion_docs(id,clientId,number,data) VALUES(?,?,?,?)')
      .run(
        id,
        where,
        id,
        JSON.stringify({ kind, date: '2026-01-01', amount: 150, shared, description: 'Intervention' }),
      );
    return id;
  }
  const devis = doc('devis'),
    renew = doc('renouvellement'),
    invoice = doc('facture'),
    elsewhere = doc('devis', other),
    hidden = doc('devis', clientId, false);
  const p = portal((await issue()).token);
  const { documents } = await p();
  assert.equal(documents.length, 3);
  const accept = (id) => ({ id, stamp: documents.find((d) => d.id === id)?.stamp, consent: true });
  for (const id of [invoice, hidden, elsewhere])
    await assert.rejects(p('accept', accept(id)), { status: 404 });
  await assert.rejects(p('accept', { ...accept(devis), consent: false }), { status: 409 });
  s.db.prepare("UPDATE gestion_docs SET data=json_set(data,'$.amount',200) WHERE id=?").run(devis);
  await assert.rejects(p('accept', accept(devis)), { status: 409 });
  await p('accept', accept(renew));
  assert.ok((await p()).documents.find((d) => d.id === renew).accepted);
  await assert.rejects(p('accept', accept(renew)), { status: 409 });
});
test('Courriel uniquement sur demande, au destinataire enregistré et sans envoi en démo', async (t) => {
  for (const demo of [true, false]) {
    const { job, send, clientId, issue, messages } = fixture(t, { demo });
    const { token, id: linkId } = await issue();
    const b = { linkId, token, clientId, recipient: 'site@example.invalid', id: job(), version: 1 };
    await assert.rejects(send('invite', { ...b, recipient: 'other@example.invalid' }), { status: 409 });
    assert.equal(messages.length, 0);
    if (demo) await assert.rejects(send('invite', b), { status: 409 });
    else {
      await send('invite', b);
      assert.equal(messages.length, 1);
      assert.ok(messages[0].text.includes('/espace.html#' + token));
      assert.ok(messages[0].text.includes('09:00'));
    }
  }
});
test('Demandes limitées, puis nettoyage des demandes et pièces jointes au bout de 180 jours', async (t) => {
  const { s, issue, portal, send, advance } = fixture(t);
  const p = portal((await issue()).token);
  for (let i = 0; i < 5; i++) await p('sav', { subject: 'Test', detail: 'Demande de test' });
  await assert.rejects(p('sav', { subject: 'Test', detail: 'Demande de test' }), { status: 429 });
  advance(181);
  assert.deepEqual((await send('inbox')).requests, []);
  assert.equal(s.db.prepare('SELECT count(*) n FROM espace_requests').get().n, 0);
});
test('Portail isolé, fragment supprimé, contenu échappé et fermeture à la sortie', async (t) => {
  const { issue, portal } = fixture(t);
  const { token } = await issue();
  const data = await portal(token)();
  data.company = '<Titre test>';
  const vm = require('node:vm');
  const script = require('node:fs').readFileSync(require.resolve('../public/espace.js'), 'utf8');
  const root = {},
    events = {},
    records = [];
  vm.runInNewContext(script, {
    document: { getElementById: (id) => id === 'es-client' && root },
    location: { hash: '#' + token, pathname: '/espace.html' },
    history: { replaceState: (state, title, path) => records.push(path) },
    window: { addEventListener: (key, fn) => (events[key] = fn) },
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: async (path, options) => {
      records.push({ path, options });
      return { ok: true, json: async () => data };
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(records[0], '/espace.html');
  const { path, options } = records[1];
  assert.equal(path, '/api/espace/client/view');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.headers.Authorization, 'Bearer ' + token);
  assert.ok(!root.innerHTML.includes(token));
  assert.match(root.innerHTML, /&lt;Titre test&gt;/);
  events.pagehide();
  assert.doesNotMatch(root.innerHTML, /Titre test/);
});

test('L’espace client tient compte des trajets et garde privés les autres arrêts', async (t) => {
  const { s, clientId, other, issue, portal, job } = fixture(t);
  s.update('clients', clientId, { ...s.get('clients', clientId), lat: 45.56, lng: 5.92 });
  s.update('clients', other, { ...s.get('clients', other), lat: 48.85, lng: 2.34 });
  const id = job();
  job({ clientId: other, time: '10:00' });
  const p = portal((await issue()).token);
  const { slots } = await p('slots', { id, version: 1 });
  assert.ok(slots.length);
  assert(!slots.some((o) => o.date === '2099-02-02' && o.time === '11:00'));
  assert.deepEqual(Object.keys(slots[0]).sort(), ['date', 'time']);
});
