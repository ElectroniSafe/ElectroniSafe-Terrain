// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHmac } = require('node:crypto');
const { Readable } = require('node:stream');
const { security, totp } = require('../lib/securite');
const { sessions, hashPassword } = require('../lib/auth');
const { store } = require('../lib/store');

// Générateur de contrôle indépendant, comme une application d’authentification.
function generated(secret, offset = 0) {
  const bits = Array.from(secret, (c) =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'),
  ).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((s) => parseInt(s, 2)));
  const n = Buffer.alloc(8);
  n.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const mac = createHmac('sha1', key).update(n).digest();
  return String((mac.readUInt32BE(mac[19] % 16) & 0x7fffffff) % 1000000).padStart(6, '0');
}

function fixtures(t) {
  const database = store(':memory:');
  const { db } = database;
  t.after(() => db.close());
  const auth = sessions(db, false, false);
  const actor = {
    id: randomUUID(),
    email: 'a@example.org',
    name: 'Référent atelier',
    role: 'admin',
    active: true,
  };
  const tech = { id: randomUUID(), email: 'b@example.org', name: 'Technicien', role: 'tech', active: true };
  for (const a of [actor, tech]) database.insert('users', a, a.id);
  const env = { TERRAIN_MFA_KEY: randomBytes(32).toString('base64') };
  const sec = security({ database, auth, demo: false, signedIn: (req) => req.actor, env });
  async function request(route, payload, who = actor) {
    const req = Readable.from([Buffer.from(JSON.stringify(payload || {}))]);
    req.headers = { 'content-type': 'application/json' };
    req.socket = { remoteAddress: '127.0.0.1' };
    req.url = '/api/security/' + route;
    req.method = payload ? 'POST' : 'GET';
    req.actor = who;
    let answer;
    await sec.route(
      req,
      {
        setHeader() {},
        writeHead() {},
        end(data) {
          answer = JSON.parse(data);
        },
      },
      req.url.split('?')[0],
    );
    return answer;
  }
  return { sec, database, db, request, env, actor, tech };
}

test('TOTP avec les six derniers chiffres des exemples de la RFC 6238', () => {
  const sample = Buffer.from(Array.from({ length: 20 }, (_, i) => 48 + ((i + 1) % 10)));
  assert.equal(totp(sample, 1), '287082');
  assert.equal(totp(sample, Math.floor(1111111109 / 30)), '081804');
});

test('enrôlement TOTP, protection du secret, rejet du rejeu et secours à usage unique', async (t) => {
  const { database, db, request, sec, actor, env } = fixtures(t);
  const password = randomUUID();
  database.assignPassword(actor.id, await hashPassword(password));
  assert.deepEqual(await request('status'), { enabled: false, remaining: 0 });
  await assert.rejects(request('begin', { password: randomUUID() }), { status: 401 });
  const { secret, token } = await request('begin', { password });
  assert.equal(secret.length, 32);
  const code = generated(secret, -1);
  await assert.rejects(request('enable', { code, token: randomUUID() }), { status: 409 });
  const { codes } = await request('enable', { token, code: generated(secret) });
  assert.equal(new Set(codes).size, 8);
  assert.deepEqual(await request('status'), { enabled: true, remaining: 8 });
  const login = (code) => database.atomic(() => sec.login(actor.id, code));
  assert.throws(() => login(), { status: 401 });
  assert.throws(() => login(code), { status: 401 });
  const stored = db.prepare('SELECT * FROM user_mfa').get();
  assert.ok(!JSON.stringify(stored).includes(secret));
  assert.ok(!JSON.stringify(stored).includes(codes[0]));
  const key = env.TERRAIN_MFA_KEY;
  env.TERRAIN_MFA_KEY = randomBytes(32).toString('base64');
  assert.throws(() => login(generated(secret)), { status: 503 });
  env.TERRAIN_MFA_KEY = key;
  login(generated(secret, 1));
  login(codes[0]);
  assert.throws(() => login(codes[0]), { status: 401 });
  assert.equal((await request('status')).remaining, 7);
  const traces = JSON.stringify((await request('audit')).items);
  for (const value of [password, secret, stored.sealed, codes[0], stored.recovery, actor.email])
    assert.ok(!traces.includes(value));
  const renewed = await request('renew', { password, code: codes[1] });
  assert.throws(() => login(codes[2]), { status: 401 });
  await request('disable', { password, code: renewed.codes[0] });
  assert.equal((await request('status')).enabled, false);
  login();
});

test('journal réservé au responsable, pagination stable et suppression des anciennes traces', async (t) => {
  const { db, request, actor, tech, sec } = fixtures(t);
  await assert.rejects(request('audit', null, tech), { status: 403 });
  await assert.rejects(request('audit?before=bad'), { status: 400 });
  for (let i = 0; i < 42; i++) sec.log(actor, 'POST', 'clients', randomUUID());
  const first = await request('audit');
  assert.equal(first.items.length, 20);
  assert.equal(first.items[0].name, actor.name);
  sec.log(tech, 'PUT', 'jobs', randomUUID());
  const second = await request('audit?before=' + first.next);
  assert.equal(first.items.at(-1).id - 1, second.items[0].id);
  assert.equal((await request('audit?before=' + second.next)).items.length, 2);
  db.prepare('UPDATE audit_log SET at=0').run();
  assert.equal((await request('audit')).items.length, 0);
});
