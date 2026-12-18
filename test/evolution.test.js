// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const fs = require('node:fs');
const { join } = require('node:path');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { store } = require('../lib/store');
const { mutate, state } = require('../lib/business');
const { createServer } = require('../server');
const vault = require('../lib/coffre');
const { copyInto } = require('../lib/transfert');
const { snapshot, restore, exclusive, exportSite } = require('../donnees');
function environment(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'terrain-evo-'));
  const old = process.env.TERRAIN_DB_KEY_FILE;
  delete process.env.TERRAIN_DB_KEY_FILE;
  t.after(() => {
    if (old) process.env.TERRAIN_DB_KEY_FILE = old;
    else delete process.env.TERRAIN_DB_KEY_FILE;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return dir;
}
test('migration 0.1 répétable, deux sites sous un client, pas d’accès à son autre site', (t) => {
  const dir = environment(t);
  const file = join(dir, 'legacy.sqlite');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 INSERT INTO settings VALUES('mode','production'),('company','Société');
 CREATE TABLE clients(id TEXT PRIMARY KEY,data TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1);
 INSERT INTO clients VALUES('siteA','{"name":"Siège","address":"A","city":"Lyon"}',3);`);
  old.close();
  const first = store(file);
  const account = first.list('customers')[0];
  assert.equal(first.get('clients', 'siteA').customerId, account.id);
  assert.equal(first.get('clients', 'siteA').version, 3);
  first.db.close();
  const app = store(file);
  try {
    assert.equal(app.list('customers').length, 1);
    const admin = { id: 'boss', role: 'admin', active: true, email: 'boss@example.org' };
    const tech = { id: 'worker', name: 'A', role: 'tech', active: true, email: 't@example.org' };
    app.insert('users', tech, tech.id);
    const create = (table, body) => app.atomic(() => mutate(app, admin, table, 'POST', undefined, body));
    const site = create('clients', { customerId: account.id, name: 'Annexe', address: 'B', city: 'Paris' });
    assert.equal(app.get('clients', site.id).customerId, account.id);
    assert.throws(() => create('clients', { customerId: 'missing', name: 'X', address: 'C', city: 'Lyon' }));
    assert.throws(() => app.atomic(() => mutate(app, admin, 'customers', 'DELETE', account.id, {})));
    create('jobs', {
      clientId: 'siteA',
      userId: tech.id,
      type: 'Maintenance',
      date: '2025-02-01',
      time: '10:15',
      duration: 30,
      status: 'planned',
    });
    const result = state(app, tech, false);
    assert.deepEqual(result.customers, []);
    assert.deepEqual(
      result.clients.map((c) => c.id),
      ['siteA'],
    );
  } finally {
    app.db.close();
  }
});
test('clé externe, conversion, photos authentifiées, sauvegarde et restauration chiffrées', (t) => {
  const dir = environment(t);
  const file = join(dir, 'legacy.sqlite');
  const plain = store(file, require('../seed'));
  const id = randomUUID();
  const bytes = Buffer.from('image de test confidentielle', 'utf8');
  plain.db
    .prepare('INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES(?,?,?,?)')
    .run(id, 'j002', 'e1-0', bytes);
  const line = { equipmentId: 'e1-0', action: 'Essai', battery: false, photos: ['/api/photos/' + id] };
  plain.update('jobs', 'j002', { ...plain.get('jobs', 'j002'), lines: [line] });
  const key = join(dir, 'stockage.key');
  vault.generateKey(key);
  process.env.TERRAIN_DB_KEY_FILE = key;
  const secure = join(dir, 'protected.sqlite');
  const dst = vault.open(secure, { secure: true });
  try {
    copyInto(plain.db, dst);
  } finally {
    plain.db.close();
    dst.close();
  }
  assert.equal(fs.readFileSync(secure).includes(Buffer.from('Garage du Lac')), false);
  const img = secure + '.photos/' + id + '.photo';
  const original = fs.readFileSync(img);
  assert.ok(!original.includes(bytes));
  const db = exclusive(secure, 'demo');
  const backup = join(dir, 'backup.sqlite');
  try {
    fs.writeFileSync(img, Buffer.alloc(original.length));
    assert.throws(() => vault.photoBytes(db, id, Buffer.alloc(0)));
    fs.writeFileSync(img, original);
    snapshot(db, backup, 'demo');
    assert.equal(vault.encrypted(backup), true);
  } finally {
    db.close();
  }
  const dest = join(dir, 'restored');
  restore(backup, dest, 'demo');
  const restored = exclusive(join(dest, 'demo.sqlite'), 'demo');
  try {
    const path = join(dir, 'export');
    exportSite(restored, 'c1', path);
    assert.deepEqual(fs.readFileSync(join(path, id + '.jpg')), bytes);
  } finally {
    restored.close();
  }
  process.env.TERRAIN_DB_KEY_FILE = join(dir, 'another.key');
  vault.generateKey(process.env.TERRAIN_DB_KEY_FILE);
  assert.throws(() => vault.open(secure), /inaccessible/);
});
test('rapport signé, destinataire figé, envoi volontaire, PDF archivé en lecture seule', async (t) => {
  environment(t);
  const sent = [];
  const app = createServer({
    filename: ':memory:',
    mailTransport: {
      from: 'exemple@example.org',
      transport: {
        async sendMail(item) {
          sent.push(item);
          return { accepted: item.to };
        },
      },
    },
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.close());
  const origin = `http://127.0.0.1:${app.address().port}`;
  let cookie = '';
  const api = async (path, data, method = data ? 'POST' : 'GET', code = 200) => {
    const response = await fetch(origin + '/api/' + path, {
      method,
      headers: { cookie, origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    cookie = response.headers.get('set-cookie')?.split(';')[0] || cookie;
    assert.equal(response.status, code, path);
    return response.headers.get('content-type').includes('pdf')
      ? Buffer.from(await response.arrayBuffer())
      : response.json();
  };
  await api('setup', {
    company: 'Alpes',
    name: 'Test',
    email: 'responsable@example.org',
    password: randomUUID(),
  });
  const { me } = await api('state');
  const recipient = 'site@example.org';
  const { id: clientId } = await api('clients', {
    name: 'Site',
    address: 'A',
    city: 'Lyon',
    email: recipient,
  });
  const job = {
    clientId,
    userId: me.id,
    type: 'Maintenance',
    date: '2025-03-07',
    time: '12:30',
    duration: 60,
    status: 'done',
    summary: 'Test',
    signature: {
      name: 'Test',
      strokes: [
        [
          [11, 22],
          [22, 33],
          [33, 44],
          [44, 55],
        ],
      ],
    },
  };
  await api('jobs', { ...job, signature: { name: 'Test', strokes: [[[0, -10]]] } }, 'POST', 400);
  const { id } = await api('jobs', job);
  const route = 'reports/' + id + '/';
  await api(
    'clients/' + clientId,
    { name: 'Site modifié', city: 'Marseille', address: 'B', email: 'autre@example.org' },
    'PUT',
  );
  const info = await api(route + 'info');
  assert.equal(info.recipient, recipient);
  assert.equal(info.ink.name, 'Test');
  await api(route + 'send', { recipient: 'autre@example.org', confirm: true }, 'POST', 400);
  assert.equal(sent.length, 0);
  const pdf = await api(route + 'pdf');
  assert.equal(pdf.toString('ascii', 0, 5), '%PDF-');
  await api(route + 'send', { recipient, confirm: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to[0].address, recipient);
  assert.equal(sent[0].attachments[0].content.toString('ascii', 0, 5), '%PDF-');
  await api(route + 'send', { recipient, confirm: true }, 'POST', 409);
  assert.equal(sent.length, 1);
});
