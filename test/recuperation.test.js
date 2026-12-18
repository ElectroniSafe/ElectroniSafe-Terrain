// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { store } = require('../lib/store');
const { createServer } = require('../server');
const { service } = require('../lib/recuperation');
const email = 'patron@example.org';
const parse = (msg) => ({
  id: new URL(msg.text.match(/https?:\/\/\S+/)[0]).searchParams.get('recuperation'),
  code: msg.text.match(/^Code personnel à saisir dans le formulaire : (\d{12})$/m)[1],
});
async function start(t, smtp = true) {
  const sent = [];
  const server = createServer({
    filename: ':memory:',
    mailTransport: smtp
      ? { from: 'terrain@example.org', transport: { sendMail: async (m) => sent.push(m) } }
      : null,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  function client() {
    let cookie;
    return async (path, body, expected = 200) => {
      const headers = { origin, 'content-type': 'application/json' };
      if (cookie) headers.cookie = cookie;
      const res = await fetch(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      assert.equal(res.status, expected, path + ' ' + JSON.stringify(data.error));
      return data;
    };
  }
  const pwd = randomUUID(),
    boss = client(),
    other = client(),
    visitor = client();
  await boss('setup', { company: 'Essai', name: 'Direction', email, password: pwd });
  return { sent, boss, other, visitor, pwd };
}
test('récupération neutre, code distinct du lien, consommation atomique, révocation de toutes les sessions et journal', async (t) => {
  const { sent, boss, other, visitor, pwd } = await start(t);
  await other('login', { email, password: pwd });
  assert.equal((await visitor('state')).recovery, true);
  const ok = await visitor('forgot', { email });
  assert.deepEqual(await visitor('forgot', { email: 'absent@example.org' }), ok);
  assert.equal(sent.length, 1);
  const { id, code } = parse(sent[0]);
  assert.ok(id);
  // La fin d’un UUID peut aussi être composée de douze chiffres.
  assert.equal(parse({ text: sent[0].text.replace(id, id.slice(0, -12) + '123456789012') }).code, code);
  assert.ok(!sent[0].text.match(/http\S+/)[0].includes(code));
  const password = randomUUID();
  await visitor('reset', { id, code: '0', password }, 400);
  await visitor('reset', { id, code, password });
  await visitor('reset', { id, code, password: randomUUID() }, 400);
  for (const fn of [boss, other, visitor]) assert.equal((await fn('state')).me, null);
  await boss('login', { email, password: pwd }, 401);
  await boss('login', { email, password });
  const audit = await boss('security/audit');
  assert.ok(audit.items.some((e) => e.action === 'reset-termine'));
  assert.ok(!JSON.stringify(audit).includes(code));
  for (let n = 0; n < 4; n++) assert.deepEqual(await visitor('forgot', { email }), ok);
  assert.equal(sent.length, 3);
});
test('récupération désactivée sans relais', async (t) => {
  const { visitor } = await start(t, false);
  assert.equal((await visitor('state')).recovery, false);
  await visitor('forgot', { email }, 404);
  await visitor('reset', {}, 404);
});
test('expiration à 30 minutes, empreinte seule, tentative limitée, remplacement et changement de compte', async (t) => {
  const database = store(':memory:');
  t.after(() => database.db.close());
  const user = { active: true, email, name: 'Direction', role: 'admin' };
  user.id = database.insert('users', user);
  let now = 0,
    msg;
  const recovery = service({
    database,
    security: { log() {} },
    mail: {
      from: email,
      transport: {
        sendMail: async (m) => {
          msg = m;
        },
      },
    },
    clock: () => now,
  });
  const issue = async () => {
    await recovery.deliver(user, 'https://terrain.example.org');
    return parse(msg);
  };
  const row = () => database.db.prepare('SELECT * FROM password_resets').get();
  const invalid = async (data) => {
    const req = require('node:stream').Readable.from([
      Buffer.from(JSON.stringify({ ...data, password: randomUUID() })),
    ]);
    Object.assign(req, {
      method: 'POST',
      socket: { remoteAddress: 'local' },
      headers: { 'content-type': 'application/json' },
    });
    await assert.rejects(recovery.route(req, {}, '/api/reset'), /Lien ou code/);
  };
  const a = await issue();
  assert.ok(!JSON.stringify(row()).includes(a.code));
  assert.equal(row().expires, 1800000);
  const b = await issue();
  await invalid(a);
  for (let i = 0; i < 5; i++) await invalid({ ...b, code: '0' });
  assert.equal(row().tries, 5);
  await invalid(b);
  const c = await issue();
  now = 1800000;
  await invalid(c);
  await issue();
  database.update('users', user.id, { ...user, active: false });
  assert.ok(!row());
});
