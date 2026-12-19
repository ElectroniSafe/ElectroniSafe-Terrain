// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { mkdtempSync, rmSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { createServer } = require('../server');
const { clientAddress } = require('../lib/http');
const { sessions } = require('../lib/auth');
const { service } = require('../lib/recuperation');

const request = (address, forwarded) => ({
  socket: { remoteAddress: address },
  headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
});

test('adresse du client : celle du proxy local seulement quand un proxy est déclaré, jamais celle annoncée par le visiteur', () => {
  // Sans proxy déclaré, l’en-tête est ignoré, même sur la boucle locale.
  assert.equal(clientAddress(request('127.0.0.1', '203.0.113.9'), false), '127.0.0.1');
  // Connexion directe depuis Internet : l’en-tête fourni par le visiteur ne compte pas.
  assert.equal(clientAddress(request('198.51.100.4', '203.0.113.9'), true), '198.51.100.4');
  // Derrière le proxy local, seule la dernière adresse, écrite par le proxy, est retenue.
  assert.equal(clientAddress(request('127.0.0.1', '203.0.113.9'), true), '203.0.113.9');
  assert.equal(clientAddress(request('::1', '10.0.0.1, 203.0.113.9'), true), '203.0.113.9');
  assert.equal(clientAddress(request('::ffff:127.0.0.1', '192.0.2.1,198.51.100.7'), true), '198.51.100.7');
  // En-tête absent ou inexploitable : repli sur l’adresse du socket.
  assert.equal(clientAddress(request('127.0.0.1'), true), '127.0.0.1');
  assert.equal(clientAddress(request('127.0.0.1', 'inconnu'), true), '127.0.0.1');
  // Une plage IPv6 /64 compte pour un seul client.
  assert.equal(
    clientAddress(request('127.0.0.1', '2001:db8:1:2:aaaa::1'), true),
    clientAddress(request('127.0.0.1', '2001:0db8:0001:0002:bbbb:cccc:dddd:eeee'), true),
  );
  assert.notEqual(
    clientAddress(request('127.0.0.1', '2001:db8:1:2::1'), true),
    clientAddress(request('127.0.0.1', '2001:db8:1:3::1'), true),
  );
  assert.equal(clientAddress(request('127.0.0.1', '::ffff:203.0.113.9'), true), '203.0.113.9');
});

test('derrière le proxy, les tentatives d’un visiteur ne ferment pas la connexion des autres', () => {
  const auth = sessions(null, false, true, true);
  for (let i = 0; i < 75; i++)
    auth.beginAttempt(request('127.0.0.1', '203.0.113.9'), `inconnu${i}@example.org`);
  assert.throws(() => auth.beginAttempt(request('127.0.0.1', '203.0.113.9'), 'autre@example.org'), {
    status: 429,
  });
  auth.beginAttempt(request('127.0.0.1', '198.51.100.20'), 'patron@example.org');
  // Le visiteur ne choisit pas son compteur : une adresse ajoutée en tête de l’en-tête est ignorée.
  assert.throws(
    () => auth.beginAttempt(request('127.0.0.1', '192.0.2.77, 203.0.113.9'), 'encore@example.org'),
    { status: 429 },
  );
});

test('le nombre d’identités suivies est borné', () => {
  const auth = sessions(null, false, true, true);
  for (let i = 0; i < 5000; i++)
    auth.beginAttempt(request('127.0.0.1', `10.${i >> 8}.${i & 255}.1`), `a${i}@example.org`);
  assert.throws(() => auth.beginAttempt(request('127.0.0.1', '203.0.113.9'), 'nouveau@example.org'), {
    status: 429,
  });
});

test('récupération derrière le proxy : la limite par adresse suit le visiteur, pas le proxy', async (t) => {
  const database = store(':memory:');
  t.after(() => database.db.close());
  const user = { active: true, email: 'patron@example.org', name: 'Direction', role: 'admin' };
  user.id = database.insert('users', user);
  const sent = [];
  const recovery = service({
    database,
    security: { log() {} },
    mail: { from: 'terrain@example.org', transport: { sendMail: async (m) => sent.push(m) } },
    publicOrigin: new URL('https://terrain.example.org'),
  });
  const ask = async (forwarded, email) => {
    const req = Readable.from([Buffer.from(JSON.stringify({ email }))]);
    Object.assign(req, {
      method: 'POST',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { 'content-type': 'application/json', 'x-forwarded-for': forwarded },
    });
    await recovery.route(req, { writeHead() {}, end() {} }, '/api/forgot');
  };
  await Promise.all(Array.from({ length: 60 }, (_, i) => ask('203.0.113.9', `inconnu${i}@example.org`)));
  await ask('198.51.100.20', user.email);
  await recovery.stop();
  assert.equal(sent.length, 1);
});

test('instance derrière son proxy HTTPS : 75 tentatives d’un visiteur, le responsable se connecte toujours', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'terrain-debit-'));
  // La base se ferme avec le serveur : attendre sa fermeture avant de retirer le dossier.
  const stop = async (server) => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  };
  const filename = path.join(dir, 'terrain.sqlite');
  const password = randomUUID();
  const local = createServer({ filename });
  local.listen(0, '127.0.0.1');
  await once(local, 'listening');
  const first = 'http://127.0.0.1:' + local.address().port;
  const setup = await fetch(first + '/api/setup', {
    method: 'POST',
    headers: { origin: first, 'content-type': 'application/json' },
    body: JSON.stringify({
      company: 'Entreprise fictive',
      name: 'Patron',
      email: 'patron@example.org',
      password,
    }),
  });
  assert.equal(setup.status, 200);
  await stop(local);

  const server = createServer({ filename, publicOrigin: new URL('https://terrain.example.org') });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await stop(server);
    rmSync(dir, { recursive: true, force: true });
  });
  const login = (forwarded, email, secret) =>
    new Promise((resolve, reject) => {
      const body = JSON.stringify({ email, password: secret });
      const req = http.request(
        {
          host: '127.0.0.1',
          port: server.address().port,
          path: '/api/login',
          method: 'POST',
          headers: {
            host: 'terrain.example.org',
            origin: 'https://terrain.example.org',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            'x-forwarded-for': forwarded,
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  // Adresses mal formées : refusées avant tout calcul, mais comptées pour le visiteur.
  for (let i = 0; i < 75; i++) assert.equal(await login('203.0.113.9', 'x', 'x'), 400);
  assert.equal(await login('203.0.113.9', 'x', 'x'), 400);
  for (let i = 0; i < 75; i++) assert.equal(await login('203.0.113.9', `inconnu${i}@example.org`, 1), 401);
  assert.equal(await login('203.0.113.9', 'encore@example.org', 1), 429);
  assert.equal(await login('198.51.100.20', 'patron@example.org', password), 200);
});
