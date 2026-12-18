'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, randomUUID } = require('node:crypto');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');
const { createServer } = require('../server');
const { store } = require('../lib/store');
const { mutate, state } = require('../lib/business');
const { service, inspect, publicKey } = require('../lib/licence');
const { localDay, plus } = require('../lib/conservation');
function signer(company = 'Atelier') {
  const pair = generateKeyPairSync('ed25519');
  return {
    key: pair.publicKey,
    file: (changes = {}) => {
      const payload = Buffer.from(
        JSON.stringify({
          version: 1,
          id: randomUUID(),
          company,
          options: ['envoi_auto'],
          technicians: 5,
          expires: '2030-07-31',
          ...changes,
        }),
      ).toString('base64url');
      return {
        payload,
        signature: sign(null, Buffer.from(payload, 'ascii'), pair.privateKey).toString('base64url'),
      };
    },
  };
}
function start(t) {
  const database = store(':memory:');
  const admin = { id: 'a', name: 'Administration', role: 'admin', active: true };
  database.insert('users', admin, admin.id);
  database.set('company', 'Atelier');
  const issuer = signer();
  let time = '2030-06-01';
  const actions = [];
  const licence = service({
    database,
    security: { log: (...args) => actions.push(args) },
    licencePublicKey: issuer.key,
    clock: () => new Date(time + 'T12:00:00'),
  });
  database.licence = licence;
  t.after(() => {
    licence.stop();
    database.db.close();
  });
  const activate = (file) => licence.change(admin, 'import', file);
  const seat = (record = {}, id) =>
    database.atomic(() =>
      mutate(database, admin, 'users', id ? 'PUT' : 'POST', id, {
        name: 'Technicien',
        active: true,
        email: randomUUID() + '@example.org',
        ...record,
      }),
    ).id;
  return { database, admin, licence, issuer, activate, setDay: (day) => (time = day), seat, actions };
}
test('fichier public externe uniquement, format, société et options strictement vérifiés', (t) => {
  const issuer = signer();
  const folder = mkdtempSync(join(tmpdir(), 'terrain-verification-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const pub = join(folder, 'verification.pem');
  assert.equal(publicKey(pub), null);
  writeFileSync(pub, issuer.key.export({ type: 'spki', format: 'pem' }));
  const key = publicKey(pub);
  const valid = issuer.file();
  assert.equal(inspect(valid, key, 'Atelier').technicians, 5);
  assert.throws(() => inspect(valid, null, 'Atelier'));
  assert.throws(() => inspect(valid, signer().key, 'Atelier'));
  assert.throws(() => inspect(valid, key, 'Autre'));
  assert.throws(() => inspect({ ...valid, key: 'refus' }, key, 'Atelier'));
  for (const bad of [
    { version: 2 },
    { expires: '2030-02-31' },
    { options: ['inconnue'] },
    { options: ['envoi_auto', 'envoi_auto'] },
    { technicians: 0 },
    { technicians: 4.5 },
    { machine: 'refus' },
  ])
    assert.throws(() => inspect(issuer.file(bad), key, 'Atelier'));
});
test('refus des signatures falsifiées ou expirées sans écraser une licence valide', (t) => {
  const { licence, issuer, activate } = start(t);
  const valid = issuer.file();
  activate(valid);
  const initial = licence.info();
  assert.equal(initial.state, 'active');
  assert.equal(initial.warning, false);
  const forged = { ...valid, payload: issuer.file({ technicians: 50 }).payload };
  assert.throws(() => activate(forged), /Signature/);
  assert.throws(() => activate(issuer.file({ expires: '2030-05-31' })), /expirée/);
  assert.throws(() => licence.change({ role: 'tech' }, 'remove', {}), { status: 403 });
  assert.deepEqual(licence.info(), initial);
});
test('préavis à 30 jours, dernier jour inclus, retour libre et retrait après 90 jours révolus', (t) => {
  const { licence, issuer, activate, setDay, actions } = start(t);
  activate(issuer.file());
  setDay('2030-06-30');
  assert(!licence.info().warning);
  setDay('2030-07-01');
  assert(licence.info().warning);
  setDay('2030-07-31');
  assert(licence.has('envoi_auto'));
  setDay('2030-08-01');
  assert(!licence.has('envoi_auto'));
  assert.equal(licence.info().state, 'expired');
  assert.equal(licence.info().limit, 3);
  setDay('2030-10-29');
  licence.sweep();
  assert(licence.installed());
  setDay('2030-10-30');
  licence.sweep();
  assert(!licence.installed());
  assert.equal(actions.at(-1)[1], 'licence-expired');
});
test('trois techniciens libres, places payantes, illimité et aucune désactivation au retrait', (t) => {
  const { database, admin, licence, issuer, activate, seat } = start(t);
  seat();
  seat();
  const existing = seat();
  assert.throws(() => seat(), /Limite/);
  assert.throws(() => seat({ role: 'admin' }), { status: 403 });
  const dormant = seat({ active: false });
  assert.throws(() => seat({}, dormant), /Limite/);
  activate(issuer.file({ technicians: 4, options: ['multi_agences'] }));
  assert(!licence.has('envoi_auto'));
  seat({}, dormant);
  assert.throws(() => seat(), /Limite/);
  activate(issuer.file({ options: ['techniciens_illimites'] }));
  assert.equal(licence.info().limit, null);
  seat();
  seat();
  licence.change(admin, 'remove', {});
  assert.equal(licence.info().active, 6);
  assert.equal(state(database, admin, false).users.filter((u) => u.active).length, 7);
  seat({ name: 'Changement de nom' }, existing);
  assert.equal(database.get('users', existing).name, 'Changement de nom');
  assert.throws(() => seat(), /Limite/);
});
test('import par le responsable et autorisation d’envoi conditionnée au relais et à l’option', async (t) => {
  const issuer = signer();
  const server = createServer({
    filename: ':memory:',
    licencePublicKey: issuer.key,
    mailTransport: {
      simulated: true,
      from: 'test@example.org',
      transport: {
        sendMail() {
          throw Error('Pas de remise dans cet essai');
        },
      },
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  async function api(route, body, status = 200) {
    const headers = { origin: base, 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const r = await fetch(base + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
    });
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    const value = await r.json();
    assert.equal(r.status, status, value.error);
    return value;
  }
  assert.equal((await api('state')).licence, undefined);
  await api('licence/import', {}, 401);
  await api('setup', {
    company: 'Atelier',
    name: 'Direction',
    password: randomUUID(),
    email: 'admin@example.org',
  });
  const expires = plus(localDay(), 1);
  assert.equal((await api('state')).automaticReports, false);
  await api('licence/import', issuer.file({ options: [], expires }));
  assert.equal((await api('state')).automaticReports, false);
  await api('licence/import', issuer.file({ expires }));
  const active = await api('state');
  assert.equal(active.automaticReports, true);
  assert(!JSON.stringify(active).includes('signature'));
  await api('licence/remove', {});
  assert.equal((await api('state')).automaticReports, false);
  const worker = { name: 'Équipe', password: randomUUID(), email: 'equipe@example.org' };
  await api('users', worker);
  cookie = null;
  await api('login', worker);
  assert.equal((await api('state')).licence, undefined);
  await api('licence/import', issuer.file({ expires }), 403);
});
