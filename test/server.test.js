'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');
const { gunzipSync } = require('node:zlib');
const { createServer } = require('../server');
const { exclusive, snapshot, restore, exportSite, purge } = require('../donnees');

const jpeg =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z';

async function running(t, demo = true, filename = ':memory:') {
  const server = createServer({ demo, filename });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const stop = async () => {
    if (!server.listening) return;
    server.close();
    await once(server, 'close');
  };
  t.after(stop);
  const base = 'http://127.0.0.1:' + server.address().port;

  function client() {
    let cookie;
    const raw = async (path, method, body, extra) => {
      const headers = { origin: base, 'content-type': 'application/json', ...extra };
      if (cookie) headers.cookie = cookie;
      const result = await fetch(base + path, { method, body: JSON.stringify(body), headers });
      const replace = result.headers.get('set-cookie');
      if (replace) cookie = replace.split(';')[0];
      return result;
    };
    const request = async (method, path, body, status = 200) => {
      const response = await raw('/api/' + path, method, body);
      const data = await response.json();
      assert.equal(response.status, status, method + ' ' + path + ' → ' + JSON.stringify(data).slice(0, 250));
      if (status >= 400) assert.equal(typeof data.error, 'string');
      return data;
    };
    return {
      raw,
      state: () => request('GET', 'state'),
      post: (path, data, status) => request('POST', path, data, status),
      put: (path, data, status) => request('PUT', path, data, status),
      del: (path, status) => request('DELETE', path, undefined, status),
    };
  }
  return { client, stop };
}

test('rejet des origines tierces et protection des fichiers privés', async (t) => {
  const { client } = await running(t);
  const c = client();
  const response = await c.raw('/api/state', 'GET');
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const foreign = await c.raw('/api/demo', 'POST', { id: 'u1' }, { origin: 'https://exemple.invalid' });
  assert.equal(foreign.status, 403);
  for (const path of ['/data/demo.sqlite', '/server.js', '/.env', '/lib/store.js']) {
    assert.equal((await c.raw(path, 'GET')).status, 404);
  }
  assert.equal((await c.raw('/api/demo', 'POST', {}, { 'content-type': 'text/plain' })).status, 415);
  await c.post('password', {}, 404);
  assert.throws(() =>
    createServer({ filename: ':memory:', demo: true, publicOrigin: new URL('https://example.org') }),
  );
});

test('licence et archive limitée aux sources distribuables', async (t) => {
  const { client } = await running(t);
  const c = client();
  assert.match(await (await c.raw('/LICENSE', 'GET')).text(), /GNU AFFERO GENERAL PUBLIC LICENSE/);
  const archive = await c.raw('/source.tar.gz', 'GET');
  assert.equal(archive.headers.get('content-type'), 'application/gzip');
  const buffer = gunzipSync(await archive.arrayBuffer());
  const entries = [];
  let offset = 0;
  while (buffer[offset]) {
    const name = buffer.toString('utf8', offset, offset + 100).split('\0')[0];
    const size = parseInt(buffer.toString('ascii', offset + 124, offset + 136), 8);
      if (name === 'terrain/.npmrc') {
        assert.equal(buffer.toString('utf8', offset + 512, offset + 512 + size), 'ignore-scripts=true\n');
      }
    entries.push(name);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  assert.ok(entries.includes('terrain/server.js'));
    assert.ok(entries.includes('terrain/.npmrc'));
  assert.ok(entries.includes('terrain/lib/auth.js'));
  assert.ok(entries.includes('terrain/public/index.html'));
  assert.ok(
    entries.every((file) => file.startsWith('terrain/') && !/\/data\/|\.env|\.sqlite|\.key|\.pem/.test(file)),
  );
});

test('création initiale, authentification, révocation, persistance et séparation de la démo', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'terrain-test-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const file = join(directory, 'essai.sqlite');
  const { client, stop } = await running(t, false, file);
  const admin = client(),
    tech = client();
  const account = {
    company: 'Test',
    name: 'Responsable',
    email: 'admin@example.org',
    password: randomUUID(),
  };
  const worker = { name: 'Jean', email: 'jean@example.org', password: randomUUID(), role: 'tech' };
  assert.equal((await admin.state()).setup, true);
  await admin.post('demo', { id: 'u0' }, 404);
  await admin.post('users', worker, 401);
  await admin.post('setup', { ...account, password: '' }, 400);
  await admin.post('setup', account);
  await admin.post('setup', account, 409);
  const initial = await admin.state();
  assert.equal(initial.company, 'Test');
  assert.equal(initial.setup, false);
  assert.equal(initial.me.role, 'admin');
  assert.equal(initial.clients.length, 0);
  assert.equal(JSON.stringify(initial).includes('password'), false);
  assert.equal(JSON.stringify(initial).includes('hash'), false);

  await admin.post('users', { ...worker, role: 'admin' }, 403);
  const { id } = await admin.post('users', worker);
  await admin.post('users', { ...worker, email: worker.email.toUpperCase() }, 409);
  await tech.post('login', { ...worker, password: randomUUID() }, 401);
  await tech.post('login', worker);
  const workerState = await tech.state();
  assert.equal(workerState.users.length, 1);
  assert.equal(workerState.me.id, id);
  await tech.post('users', worker, 403);
  await admin.put('users/' + id, { ...workerState.me, active: false });
  assert.equal((await tech.state()).me, null);
  await tech.post('login', worker, 401);
  await admin.del('users/' + id);
  await admin.del('users/' + initial.me.id, 409);
  await admin.post('logout', {});
  assert.equal((await admin.state()).me, null);
  await stop();

  const reopened = await running(t, false, file);
  const user = reopened.client();
  await user.post('login', account);
  assert.equal((await user.state()).me.id, initial.me.id);
  await reopened.stop();
});

test('validation des liens, créneaux, dates et versions', async (t) => {
  const { client } = await running(t);
  const c = client();
  const { me } = await c.state();
  const person = { name: 'Client', address: 'Rue du Test', city: 'Lyon' };
  const { id: clientId } = await c.post('clients', person);
  const old = (await c.state()).clients.find((row) => row.id === clientId);
  await c.put('clients/' + clientId, { ...old, city: 'Grenoble' });
  await c.put('clients/' + clientId, old, 409);
  const { id: contractId } = await c.post('contracts', {
    clientId,
    number: 'TEST',
    start: '2027-01-01',
    end: '2027-12-31',
    paid: true,
    visits: 2,
    amount: 299.5,
  });
  const job = {
    clientId,
    contractId,
    userId: me.id,
    type: 'Maintenance',
    status: 'planned',
    date: '2027-01-31',
    time: '23:30',
    duration: 90,
  };
  await c.post('jobs', { ...job, date: '2027-02-29' }, 400);
  await c.post('jobs', { ...job, date: '2028-01-01' }, 400);
  await c.post('jobs', { ...job, clientId: 'c1' }, 400);
  const { id } = await c.post('jobs', job);
  await c.post('jobs', { ...job, date: '2027-02-01', time: '00:59' }, 409);
  const other = await c.post('jobs', { ...job, date: '2027-02-01', time: '01:00' });
  await c.del('contracts/' + contractId, 409);
  await c.del('clients/' + clientId, 409);
  await c.del('jobs/' + id);
  await c.del('jobs/' + other.id);
  await c.del('contracts/' + contractId);
  await c.del('clients/' + clientId);
});

test('changement du mot de passe personnel et révocation des anciennes sessions', async (t) => {
  const { client } = await running(t, false);
  const admin = client(),
    tech = client(),
    other = client();
  const account = { company: 'Test', name: 'Dirigeant', email: 'admin@example.org', password: randomUUID() };
  const worker = { name: 'Sami', email: 'sami@example.org', password: randomUUID() };
  await tech.post('password', {}, 401);
  await admin.post('setup', account);
  const me = (await admin.state()).me;
  await admin.put('users/' + me.id, { ...me, password: randomUUID() }, 403);
  await admin.post('password', { currentPassword: account.password, password: randomUUID() });
  assert.equal((await admin.state()).me.id, me.id);
  const { id } = await admin.post('users', worker);
  const login = await tech.raw('/api/login', 'POST', worker);
  const previous = login.headers.get('set-cookie').split(';')[0];
  await other.post('login', worker);
  const change = { currentPassword: worker.password, password: randomUUID() };
  await tech.post('password', { ...change, currentPassword: randomUUID() }, 401);
  await tech.post('password', { ...change, password: worker.password }, 400);
  await tech.post('password', { ...change, password: '' }, 400);
  assert.equal((await other.state()).me.id, id);
  const response = await tech.raw('/api/password', 'POST', change);
  assert.deepEqual(await response.json(), { ok: true });
  assert.notEqual(response.headers.get('set-cookie').split(';')[0], previous);
  assert.equal((await tech.state()).me.id, id);
  assert.equal((await other.state()).me, null);
  const replay = await client().raw('/api/state', 'GET', undefined, { cookie: previous });
  assert.equal((await replay.json()).me, null);
  await other.post('login', worker, 401);
  await other.post('login', { ...worker, password: change.password });
  assert.equal((await other.state()).me.id, id);
  assert.equal((await admin.state()).me.id, me.id);
});

test('une intervention future reste planifiée et les piles ne peuvent être datées à l’avance', async (t) => {
  const { client } = await running(t);
  const admin = client(),
    tech = client();
  const data = await admin.state();
  const today = data.jobs.find((j) => j.status === 'active').date;
  const job = data.jobs.find((j) => j.status === 'planned' && j.date > today);
  await tech.post('demo', { id: job.userId });
  const path = 'jobs/' + job.id;
  for (const status of ['active', 'done']) {
    const body = { ...job, status, summary: 'Test' };
    await tech.put(path, body, 400);
    await admin.put(path, body, 400);
  }
  const item = data.equipment.find((e) => e.clientId === job.clientId);
  await admin.put('equipment/' + item.id, { ...item, battery: job.date }, 400);
  await tech.post('equipment', { ...item, battery: job.date }, 400);
  await admin.put('equipment/' + item.id, { ...item, battery: today });
  assert.equal((await tech.state()).jobs.find((j) => j.id === job.id).status, 'planned');
});

test('périmètre technicien, photos privées et archivage transactionnel', async (t) => {
  const { client } = await running(t);
  const tech = client(),
    admin = client(),
    stranger = client();
  const full = await admin.state();
  const job = full.jobs.find((j) => j.status === 'active');
  await tech.post('demo', { id: job.userId });
  await stranger.post('demo', { id: full.users.find((u) => u.role === 'tech' && u.id !== job.userId).id });
  const scope = await tech.state();
  assert.equal(scope.contracts.length, 0);
  assert.ok(scope.jobs.every((j) => j.userId === job.userId));
  assert.ok(scope.clients.every((c) => scope.jobs.some((j) => j.clientId === c.id)));

  await tech.post('clients', {}, 403);
  await tech.post('jobs', job, 403);
  await admin.del('jobs/' + job.id, 409);
  await tech.put('jobs/' + job.id, { ...job, status: 'done', summary: '' }, 400);
  await tech.post('equipment', { clientId: 'inconnu' }, 403);
  await tech.put('jobs/' + job.id, { ...job, userId: 'u0' }, 403);
  await stranger.put('jobs/' + job.id, job, 403);
  const { id: equipmentId } = await tech.post('equipment', {
    clientId: job.clientId,
    name: 'Détecteur',
    kind: 'Alarme',
    serial: 'XYZ',
  });
  const line = { equipmentId, action: 'Remplacement', battery: true, photos: [jpeg] };
  await tech.put('jobs/' + job.id, { ...job, lines: [{ ...line, photos: [jpeg, 'invalide'] }] }, 400);
  await tech.put('jobs/' + job.id, { ...job, lines: [line] });
  const active = (await tech.state()).jobs.find((j) => j.id === job.id);
  const url = active.lines[0].photos[0];
  assert.match(url, /^\/api\/photos\//);
  const photo = await tech.raw(url, 'GET');
  assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  assert.equal(Buffer.from(await photo.arrayBuffer()).toString('base64'), jpeg.split(',')[1]);
  assert.equal((await stranger.raw(url, 'GET')).status, 404);
  await tech.put('jobs/' + job.id, { ...active, status: 'done', summary: 'Essais effectués.' });
  const final = await admin.state();
  const report = final.jobs.find((j) => j.id === job.id);
  assert.equal(final.equipment.find((e) => e.id === equipmentId).battery, job.date);
  assert.equal(report.snapshot.equipment.find((e) => e.id === equipmentId).battery, job.date);
  assert.equal(report.snapshot.user.id, job.userId);
  assert.deepEqual(Object.keys(report.snapshot.user).sort(), ['id', 'name']);
  assert.deepEqual(Object.keys(report.snapshot.client).sort(), ['address', 'city', 'id', 'name', 'zip']);
  assert.equal(report.snapshot.equipment.length, 1);
  assert.equal(report.lines[0].photos[0], url);
  await admin.put('jobs/' + job.id, active, 409);
  await admin.del('jobs/' + job.id, 409);
  await admin.del('equipment/' + equipmentId, 409);
  const original = report.snapshot.client;
  const current = final.clients.find((c) => c.id === job.clientId);
  await admin.put('clients/' + job.clientId, { ...current, name: 'Autre nom' });
  const archived = (await tech.state()).jobs.find((j) => j.id === job.id);
  assert.equal(archived.snapshot.client.name, original.name);
  assert.equal(archived.snapshot.client.phone, undefined);
  assert.equal(archived.snapshot.client.notes, undefined);
  assert.equal(archived.snapshot.user.email, undefined);
  assert.equal(archived.snapshot.equipment.length, 1);
  await tech.post('demo', { id: full.me.id });
  assert.equal((await tech.state()).me.role, 'admin');
});

test('outils hors ligne, sauvegarde vérifiée, export, purge ciblée et restauration', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'terrain-outils-'));
  const file = join(directory, 'demo.sqlite');
  const backup = join(directory, 'copie.sqlite');
  const folder = join(directory, 'export');
  const restored = join(directory, 'restauration');
  const { client, stop } = await running(t, true, file);
  const admin = client();
  const data = await admin.state();
  assert.throws(() => exclusive(file, 'demo'), /Base utilisée/);
  const active = data.jobs.find((j) => j.status === 'active');
  const equipmentId = data.equipment.find((e) => e.clientId === active.clientId).id;
  const lines = [{ equipmentId, action: 'Contrôle', photos: [jpeg] }];
  await admin.put('jobs/' + active.id, { ...active, lines, status: 'done', summary: 'Contrôle réussi.' });
  await stop();
  const id = active.clientId;
  const original = data.clients.find((c) => c.id === id);
  const db = exclusive(file, 'demo');
  try {
    snapshot(db, backup, 'demo');
    assert.throws(() => snapshot(db, backup, 'demo'), /EEXIST/);
    exportSite(db, id, folder);
    const extracted = JSON.parse(readFileSync(join(folder, 'site.json')));
    assert.equal(extracted.client.name, original.name);
    assert.ok(extracted.jobs.every((j) => j.clientId === id));
    const job = extracted.jobs.find((j) => j.id === active.id);
    assert.equal(job.snapshot.client.phone, undefined);
    assert.equal(job.snapshot.user.email, undefined);
    assert.equal(job.snapshot.equipment.length, 1);
    const image = job.lines[0].photos[0];
    assert.equal(readFileSync(join(folder, image)).toString('base64'), jpeg.split(',')[1]);
    assert.throws(() => purge(db, id, '', backup, 'demo'), /Nom différent/);
    assert.throws(() => purge(db, id, original.name, file, 'demo'), /distincte/);
    purge(db, id, original.name, backup, 'demo');
    for (const table of ['jobs', 'equipment', 'contracts']) {
      assert.equal(db.prepare(`SELECT 1 FROM ${table} WHERE clientId=?`).get(id), undefined);
    }
    assert.equal(db.prepare('SELECT 1 FROM photos').get(), undefined);
    assert.equal(db.prepare('SELECT count(*) AS n FROM clients').get().n, data.clients.length - 1);
    const remaining = data.clients.find((c) => c.id !== id);
    assert.throws(() => purge(db, remaining.id, remaining.name, backup, 'demo'), /Sauvegarde différente/);
  } finally {
    db.close();
  }
  restore(backup, restored, 'demo');
  assert.throws(() => restore(backup, restored, 'demo'), /EEXIST/);
  const reopened = exclusive(join(restored, 'demo.sqlite'), 'demo');
  try {
    assert.equal(reopened.prepare('SELECT count(*) AS n FROM clients').get().n, data.clients.length);
    assert.equal(reopened.prepare('SELECT count(*) AS n FROM photos').get().n, 1);
    assert.equal(reopened.prepare('SELECT 1 FROM sessions').get(), undefined);
  } finally {
    reopened.close();
  }
  rmSync(directory, { force: true, recursive: true });
});
