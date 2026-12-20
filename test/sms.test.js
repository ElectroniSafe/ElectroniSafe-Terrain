// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { service, gateway, mobile } = require('../lib/sms');
const espace = require('../lib/espace');
const hour = 3600000;
const start = Date.parse('2099-02-02T09:00:00');
const origin = new URL('https://terrain.example.invalid');
const number = '+33600000000';
function fixture(t, overrides = {}) {
  const s = store(':memory:', () => ({
    company: 'Entreprise test',
    users: [
      { id: 'u0', role: 'admin', active: true },
      { id: 'u1', role: 'tech', active: true },
    ],
    customers: [{ id: 'org', name: 'Test' }],
    clients: ['a', 'b'].map((id) => ({
      id,
      customerId: 'org',
      name: 'Site interne ' + id,
      country: 'FR',
      phone: '06 00 00 00 00',
      address: 'Adresse interne',
    })),
    jobs: ['a', 'b'].map((id) => ({
      id: 'job-' + id,
      clientId: id,
      userId: 'u1',
      date: '2099-02-02',
      time: '09:00',
      type: 'Maintenance',
      status: 'planned',
      duration: 45,
      notes: 'Consigne interne',
      lines: [],
    })),
  }));
  const events = [],
    messages = [];
  let now = start - 25 * hour;
  const base = {
    database: s,
    demo: false,
    schedule: false,
    clock: () => now,
    publicOrigin: origin,
    env: { TERRAIN_SMS_ENABLED: '1', TERRAIN_SMS_PROVIDER: 'Passerelle test', TERRAIN_SMS_COUNTRY: 'FR' },
    signedIn: (req) => s.get('users', req.user),
    security: {
      log: (actor, action, resource, id) => events.push({ actor: actor.id, action, resource, id }),
    },
    transport: async (packet) => {
      messages.push(packet);
      return true;
    },
    ...overrides,
  };
  let sms, space;
  function connect() {
    sms = service(base);
    space = espace.service({ ...base, sms });
  }
  connect();
  t.after(async () => {
    await sms.stop();
    s.db.close();
  });
  async function request(path, b = {}, user = 'u0', token) {
    const req = Readable.from([Buffer.from(JSON.stringify(b))]);
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json' };
    req.user = user;
    if (token) req.headers.authorization = 'Bearer ' + token;
    let result;
    const route = path.startsWith('/api/sms/') ? sms.route : space;
    await route(
      req,
      { writeHead: (code) => assert.equal(code, 200), end: (data) => (result = JSON.parse(data)) },
      path,
    );
    return result;
  }
  const admin = (action, b = {}, user = 'u0') => request('/api/sms/' + action, { clientId: 'a', ...b }, user);
  const view = () => admin('status');
  async function context() {
    const { revision, siteVersion } = await view();
    return { revision, siteVersion, confirm: true };
  }
  async function consent(value = true) {
    return admin('consent', { ...(await context()), consent: value, method: 'written' });
  }
  async function program(hours = 24) {
    return admin('schedule', { ...(await context()), hours });
  }
  const send = async (kind = 'confirmation', fields = {}) =>
    admin('send', { ...(await context()), kind, id: 'job-a', version: 1, ...fields });
  const issue = async (clientId = 'a', previous = null) =>
    request('/api/espace/issue', { clientId, previous, days: 2 });
  const client = (token, action, b = {}) => request('/api/espace/client/' + action, b, undefined, token);
  return {
    s,
    events,
    messages,
    admin,
    request,
    view,
    consent,
    program,
    send,
    issue,
    client,
    context,
    pump: () => sms.pump(),
    move: (value) => (now = value),
    restart: async () => {
      await sms.stop();
      connect();
    },
  };
}

test('Passerelle HTTPS privée, contrat de transport et refus des réglages incomplets', async () => {
  const token = randomBytes(32).toString('base64url');
  const configured = { TERRAIN_SMS_ENABLED: '1', TERRAIN_SMS_URL: 'https://gateway.example.invalid/sms' };
  const packet = { to: number, text: 'Message test', id: 'essai' };
  let called = 0;
  const stub = async (url, params) => {
    called++;
    assert.equal(url, configured.TERRAIN_SMS_URL);
    assert.equal(params.method, 'POST');
    assert.equal(params.redirect, 'error');
    assert.equal(params.cache, 'no-store');
    assert.equal(params.headers['Idempotency-Key'], packet.id);
    assert.ok(params.headers.Authorization === 'Bearer ' + token);
    assert.deepEqual(JSON.parse(params.body), { to: packet.to, text: packet.text });
    return { status: 202 };
  };
  assert.equal(
    gateway({}, stub, () => token),
    null,
  );
  assert.equal(
    gateway(configured, stub, () => null),
    null,
  );
  for (const url of [
    'http://example.invalid',
    'https://gateway.example.invalid/sms?param=test',
    'https://gateway.example.invalid/#test',
    'https://test@gateway.example.invalid',
  ]) {
    assert.equal(
      gateway({ ...configured, TERRAIN_SMS_URL: url }, stub, () => token),
      null,
    );
  }
  assert.equal(called, 0);
  assert.equal(await gateway(configured, stub, () => token)(packet), true);
  assert.equal(called, 1);
  for (const status of [200, 301, 401, 429, 503]) {
    assert.equal(
      await gateway(
        configured,
        async () => ({ status }),
        () => token,
      )(packet),
      false,
    );
  }
  assert.equal(mobile({ phone: '06 00-00-00-00' }), number);
  assert.equal(mobile({ phone: '0033600000000' }), number);
  assert.equal(mobile({ phone: '01 00 00 00 00' }), null);
  assert.equal(mobile({ country: 'BE', phone: '0600000000' }), null);
  assert.equal(mobile({ phone: '+33600000000;test' }), null);
});
test('Aucun envoi par défaut, en démonstration, en suspension ou sans origine HTTPS', async (t) => {
  for (const overrides of [
    { env: {} },
    { demo: true },
    { suspended: true },
    { publicOrigin: null },
    { publicOrigin: new URL('http://example.invalid') },
  ]) {
    const f = fixture(t, overrides);
    assert.equal((await f.view()).configured, false);
    await assert.rejects(f.consent(), { status: 409 });
    await assert.rejects(f.send(), { status: 409 });
    await f.pump();
    assert.equal(f.messages.length, 0);
  }
});
test('Consentement explicite et réservé, contrôle du rendez-vous, retrait et changement du téléphone', async (t) => {
  const f = fixture(t);
  for (const path of ['status', 'consent', 'schedule', 'send'])
    await assert.rejects(f.admin(path, {}, 'u1'), { status: 403 });
  await assert.rejects(f.send(), { status: 409 });
  await assert.rejects(
    f.admin('consent', { ...(await f.context()), consent: true, confirm: false, method: 'written' }),
    { status: 400 },
  );
  await assert.rejects(f.admin('consent', { ...(await f.context()), consent: true }), { status: 400 });
  await f.consent();
  await assert.rejects(f.send('confirmation', { id: 'job-b' }), { status: 409 });
  await assert.rejects(f.send('confirmation', { version: 2 }), { status: 409 });
  await assert.rejects(f.send('confirmation', { confirm: false }), { status: 400 });
  await f.send('confirmation', { to: 'autre', text: 'Personnalisé' });
  assert.equal(f.messages.length, 1);
  const [packet] = f.messages;
  assert.equal(packet.to, number);
  assert.match(packet.text, /02\/02\/2099.*09h00/);
  assert.doesNotMatch(packet.text, /interne|Personnalisé|espace\.html/);
  assert.equal((await f.view()).visits[0].confirmation.status, 'accepted');
  await assert.rejects(f.send(), { status: 409 });
  await f.program();
  const before = await f.context();
  await f.consent(false);
  await assert.rejects(f.admin('schedule', { ...before, hours: 48 }), { status: 409 });
  assert.equal((await f.view()).hours, 0);
  await f.consent();
  await f.program();
  const site = f.s.get('clients', 'a');
  f.s.update('clients', 'a', { ...site, phone: '07 00 00 00 00' });
  f.move(start - 24 * hour);
  await f.pump();
  assert.equal((await f.view()).consented, false);
  assert.equal(f.messages.length, 1);
  const log = JSON.stringify(f.events);
  assert.doesNotMatch(log, /336000|interne|espace\.html/);
  assert.ok(f.events.some((e) => e.action === 'sms-confirmation' && e.id === 'job-a' && e.actor === 'u0'));
});
test('Invitation limitée au lien courant du site, retrait par le client et confidentialité', async (t) => {
  const f = fixture(t);
  const a = await f.issue(),
    b = await f.issue('b');
  const view = await f.client(a.token, 'view');
  assert.equal(view.sms.masked, '•••• 0000');
  assert.ok(!JSON.stringify(view).includes(number));
  // Le détenteur du lien n’est pas forcément le titulaire du mobile : l’accord
  // passe par le responsable, qui en garde l’origine ; le portail ne fait que le retirer.
  await assert.rejects(
    f.client(a.token, 'sms', { ...view.sms, confirm: true, consent: true, clientId: 'b' }),
    { status: 403 },
  );
  assert.equal((await f.view()).consented, false);
  await f.consent();
  assert.equal((await f.view()).method, 'written');
  assert.equal((await f.admin('status', { clientId: 'b' })).consented, false);
  await assert.rejects(f.send('invitation', { linkId: b.id, token: b.token }), { status: 409 });
  await f.send('invitation', { linkId: a.id, token: a.token });
  assert.ok(f.messages[0].text.includes('/espace.html#' + a.token));
  await assert.rejects(f.send('invitation', { linkId: a.id, token: a.token }), { status: 409 });
  const tables = ['sms_optins', 'sms_deliveries'].map((table) =>
    f.s.db.prepare('SELECT * FROM ' + table).all(),
  );
  const recorded = JSON.stringify([tables, f.events]);
  assert.ok(!recorded.includes(a.token) && !recorded.includes(number));
  const replaced = await f.issue('a', a.id);
  await assert.rejects(f.send('invitation', { linkId: a.id, token: a.token }), { status: 409 });
  await f.program();
  const next = await f.client(replaced.token, 'view');
  await f.client(replaced.token, 'sms', { ...next.sms, confirm: true, consent: false });
  f.move(start - 24 * hour);
  await f.pump();
  assert.equal(f.messages.length, 1);
  const site = f.s.get('clients', 'a');
  f.s.update('clients', 'a', { ...site, phone: '' });
  await assert.rejects(f.client(replaced.token, 'view'), { status: 403 });
});
test('Rappel à échéance, sans doublon simultané ou au redémarrage, nouvelle date recalculée', async (t) => {
  const f = fixture(t);
  await f.consent();
  await f.program();
  await f.pump();
  assert.equal(f.messages.length, 0);
  f.move(start - 24 * hour);
  await Promise.all([f.pump(), f.pump(), f.pump()]);
  await f.restart();
  await f.pump();
  assert.equal(f.messages.length, 1);
  assert.ok(f.events.some((e) => e.actor === 'service-sms' && e.action === 'sms-rappel'));
  await assert.rejects(f.send('reminder'), { status: 409 });
  const job = f.s.get('jobs', 'job-a');
  f.s.update('jobs', job.id, { ...job, time: '12:00' });
  f.move(start - 21 * hour);
  await f.pump();
  assert.equal(f.messages.length, 2);
  assert.notEqual(f.messages[0].id, f.messages[1].id);
  assert.match(f.messages[1].text, /12h00/);
});
test('Les rappels tardifs, déjà envoyés, en attente de changement ou sans intervenant sont écartés', async (t) => {
  for (const key of ['late', 'manual', 'pending', 'unassigned', 'inactive', 'revoked', 'archived', 'off']) {
    const f = fixture(t);
    await f.consent();
    await f.program();
    const j = f.s.get('jobs', 'job-a');
    if (key === 'manual') await f.send('reminder');
    if (key === 'pending')
      f.s.db
        .prepare(
          "INSERT INTO espace_visits(id,clientId,jobId,version,status,date,time,at) VALUES('test','a','job-a',1,'pending','2099-02-02','11:00',?)",
        )
        .run(start);
    if (key === 'unassigned') f.s.update('jobs', j.id, { ...j, userId: null });
    if (key === 'inactive') f.s.update('users', 'u1', { ...f.s.get('users', 'u1'), active: false });
    if (key === 'revoked') await f.consent(false);
    if (key === 'archived') f.s.update('jobs', j.id, { ...j, archivedOn: '2099-02-01' });
    if (key === 'off') await f.program(0);
    f.move(start - (key === 'late' ? 22 : 24) * hour);
    await f.pump();
    assert.equal(f.messages.length, key === 'manual' ? 1 : 0, key);
  }
});
test('Une erreur de transport reste confidentielle et ne déclenche pas une seconde tentative', async (t) => {
  let count = 0;
  const f = fixture(t, {
    transport: async () => {
      count++;
      throw Error('Information fournisseur ' + number);
    },
  });
  await f.consent();
  await f.program();
  await assert.rejects(f.send('reminder'), { status: 502, message: /Envoi non confirmé/ });
  await f.restart();
  f.move(start - 24 * hour);
  await f.pump();
  await assert.rejects(f.send('reminder'), { status: 409 });
  assert.equal(count, 1);
  const status = await f.view();
  assert.equal(status.visits[0].reminder.status, 'uncertain');
  assert.doesNotMatch(JSON.stringify([f.events, status]), /Information fournisseur|33600000000/);
  assert.ok(f.events.some((e) => e.action === 'sms-echec'));
});
test('Une tentative interrompue est signalée au redémarrage et protégée des doublons', async (t) => {
  const f = fixture(t);
  await f.consent();
  await f.program();
  await f.send('reminder');
  f.s.db.exec("UPDATE sms_deliveries SET status='sending'");
  await f.restart();
  f.move(start - 24 * hour);
  await f.pump();
  assert.equal((await f.view()).visits[0].reminder.status, 'uncertain');
  assert.equal(f.messages.length, 1);
  f.move(start + 91 * 24 * hour);
  await f.pump();
  assert.equal((await f.view()).recent.length, 0);
});
test('Le consentement est vérifié à nouveau avant chaque départ, y compris au milieu d’une file', async (t) => {
  let release, started;
  const first = new Promise((ok) => (started = ok));
  const hold = new Promise((ok) => (release = ok));
  let count = 0;
  const f = fixture(t, {
    transport: async () => {
      count++;
      started();
      await hold;
      return true;
    },
  });
  await f.consent();
  await f.program();
  const j = f.s.get('jobs', 'job-a');
  f.s.insert('jobs', { ...j, time: '09:15' }, 'job-c');
  f.move(start - 23.5 * hour);
  const pumping = f.pump();
  await first;
  try {
    await assert.rejects(f.send('reminder'), { status: 409 });
    await f.consent(false);
  } finally {
    release();
  }
  await pumping;
  assert.equal(count, 1);
});
test('La confirmation réservée suit la version courante du créneau et le refus du relais reste sans seconde tentative', async (t) => {
  let count = 0;
  const f = fixture(t, {
    transport: async () => {
      count++;
      return false;
    },
  });
  await f.consent();
  await assert.rejects(f.send('confirmation'), { status: 502 });
  await assert.rejects(f.send('confirmation'), { status: 409 });
  const [entry] = (await f.view()).recent;
  assert.equal(entry.kind, 'confirmation');
  assert.equal(entry.status, 'uncertain');
  assert.equal(count, 1);
});
