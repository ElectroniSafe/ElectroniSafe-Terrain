// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { once } = require('node:events');
const { Writable } = require('node:stream');
const { spawnSync } = require('node:child_process');
const { createServer } = require('../server');
const { store } = require('../lib/store');
const vault = require('../lib/coffre');
const { writeArchive } = require('../lib/export');
const { decrypt, magic, saltLength } = require('../public/ouvrir-export');

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z',
  'base64',
);

function workspace(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'terrain-portabilite-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return (name) => join(dir, name);
}
function tar(file) {
  const bytes = fs.readFileSync(file);
  const result = {};
  let pos = 0;
  while (bytes[pos]) {
    const name = bytes.toString('ascii', pos, pos + 100).split('\0')[0];
    assert.match(name, /^[a-zA-Z0-9_/-]+\.(?:txt|json|pdf|jpg)$/);
    assert.equal(Object.hasOwn(result, name), false);
    const length = parseInt(bytes.toString('ascii', pos + 124, pos + 136), 8);
    result[name] = bytes.subarray(pos + 512, pos + 512 + length);
    pos += 512 + Math.ceil(length / 512) * 512;
  }
  assert.equal(pos + 1024, bytes.length);
  return result;
}
async function fixture(t) {
  const server = createServer({ filename: ':memory:', demo: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  return async (path, body, expected = 200) => {
    const headers = { origin, 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const response = await fetch(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: JSON.stringify(body),
    });
    assert.equal(response.status, expected, path);
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return response;
  };
}
test('export réservé au responsable, par POST, avec une phrase robuste et sans journaliser sa valeur', async (t) => {
  const call = await fixture(t);
  const phrase = randomUUID();
  await call('export', { phrase }, 401);
  const state = await (await call('state')).json();
  await call('export', undefined, 405);
  for (const invalid of [null, randomUUID().slice(0, 15), ' '.repeat(24), 'é'.repeat(257), phrase + '\n']) {
    await call('export', { phrase: invalid }, 400);
  }
  const response = await call('export', { phrase });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-disposition'), /attachment; filename="Entreprise\.terrain"/);
  const data = Buffer.from(await response.arrayBuffer());
  assert.ok(data.subarray(0, magic.length).equals(magic));
  for (const text of [state.company, phrase, 'LIRE-MOI.txt', '%PDF-'])
    assert.equal(data.includes(text), false);
  const audit = await (await call('security/audit')).json();
  assert.ok(audit.items.some((item) => item.actor === state.me.id && item.action === 'export-debut'));
  assert.ok(audit.items.some((item) => item.actor === state.me.id && item.action === 'export-fin'));
  assert.equal(JSON.stringify(audit).includes(phrase), false);
  await call('demo', { id: 'u1' });
  await call('export', { phrase }, 403);
});

test('export lisible hors ligne des fiches, archives, photos sur disque, contrats, signatures et PDF sans identifiants de connexion', async (t) => {
  const file = workspace(t);
  const phrase = randomUUID() + ' spéciale';
  const filename = file('instance.sqlite'),
    secret = randomUUID();
  const previous = process.env.TERRAIN_DB_KEY_FILE;
  try {
    process.env.TERRAIN_DB_KEY_FILE = file('base.key');
    vault.generateKey(process.env.TERRAIN_DB_KEY_FILE);
    const database = store(filename);
    try {
      database.set('company', 'Société fictive');
      database.set('licence.pro', secret);
      database.set('contraintes.v1.worker.boss', JSON.stringify({ skills: ['alarme'] }));
      database.set('droits.v1', JSON.stringify({ profiles: [], assignments: {} }));
      database.insert(
        'users',
        { role: 'admin', active: true, name: 'Responsable', email: 'admin@example.org', hash: secret },
        'boss',
      );
      database.assignPassword('boss', secret);
      require('../lib/departs').save(database, 'boss', { lat: 45.618923, lng: 5.978317 });
      database.db
        .prepare('INSERT INTO sessions(id,userId,expires) VALUES(?,?,?)')
        .run(secret, 'boss', Date.now() + 10000);
      database.insert('customers', { name: 'Compte de test' }, 'compte');
      const client = {
        name: 'Centre',
        customerId: 'compte',
        address: 'Rue fictive',
        city: 'Ville',
        archivedOn: '2026-01-02',
      };
      database.insert('clients', client, 'lieu');
      database.insert(
        'contracts',
        { clientId: 'lieu', number: 'REF', amount: 83, paid: true, archivedOn: client.archivedOn },
        'abonnement',
      );
      database.insert(
        'equipment',
        { clientId: 'lieu', name: 'Centrale', serial: 'SERIE', sim: 'SIM' },
        'capteur',
      );
      database.insert('catalog', { name: 'Centrale' }, 'modele');
      const photoId = randomUUID(),
        imageId = randomUUID();
      const ink = {
        name: 'Signature de test',
        at: '2025-01-01T10:00:00Z',
        strokes: [
          [
            [0, 0],
            [12, 10],
            [24, 4],
            [33, 9],
          ],
        ],
      };
      database.insert(
        'jobs',
        {
          clientId: 'lieu',
          contractId: 'abonnement',
          status: 'done',
          userId: 'boss',
          date: '2025-01-01',
          time: '10:00',
          type: 'Maintenance',
          duration: 30,
          archivedOn: client.archivedOn,
          lines: [{ equipmentId: 'capteur', action: 'Essai', photos: ['/api/photos/' + photoId] }],
          snapshot: {
            company: 'Société fictive',
            client,
            user: { name: 'Responsable' },
            equipment: [{ id: 'capteur', name: 'Centrale' }],
          },
        },
        'visite',
      );
      database.insert('jobs', { clientId: 'lieu', status: 'planned', userId: null }, 'avenir');
      database.atomic(() => {
        database.db
          .prepare('INSERT INTO receipts(id,ink,recipient) VALUES(?,?,?)')
          .run('visite', JSON.stringify(ink), '');
        database.db
          .prepare('INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES(?,?,?,?)')
          .run(photoId, 'visite', 'capteur', vault.writePhoto(database.db, photoId, jpeg));
        database.db
          .prepare('INSERT INTO catalog_images(id,catalogId,jpeg) VALUES(?,?,?)')
          .run(imageId, 'modele', vault.writePhoto(database.db, imageId, jpeg));
      });
      require('../lib/fabricants').service({ database, demo: true });
      require('../lib/gestion').init(database);
      require('../lib/sms').service({ database, demo: true, schedule: false });
      require('../lib/facturation').init(database);
      database.set('billing.next', '2');
      database.db
        .exec(`INSERT INTO sms_deliveries VALUES('rappel','lieu',NULL,'invitation','sent',1000,2000,0);
 INSERT INTO sms_optins VALUES('lieu','revision-privee',1,'direct',1000,24);
 INSERT INTO billing_docs VALUES('facture','lieu','compte','2025-01-02','FA-TEST',NULL,NULL,'{"total":1000}',x'255044462d',0);
 INSERT INTO billing_payments VALUES('encaissement','facture','2025-01-02','Carte',300,'');`);
      database.db
        .prepare('INSERT INTO gestion_docs(id,clientId,number,data) VALUES(?,?,?,?)')
        .run('doc', 'lieu', 'REF', JSON.stringify({ kind: 'devis', amount: 35 }));
      require('../lib/marque').service({ database });
      database.db.prepare('INSERT INTO report_logos VALUES(?,?)').run('demo', jpeg.toString('base64'));
      database.db
        .prepare('INSERT INTO manufacturer_readings(equipmentId,data) VALUES(?,?)')
        .run('capteur', JSON.stringify({ battery: 25 }));
      assert.ok(require('../lib/transfert').tableNames(database.db).includes('manufacturer_readings'));
      const path = file('coffre.terrain');
      await writeArchive({
        database,
        filename,
        phrase,
        output: fs.createWriteStream(path, { flags: 'wx', mode: 0o600 }),
      });
      const result = spawnSync(process.execPath, [join(__dirname, '../public/ouvrir-export.js'), path], {
        input: phrase + '\n',
        encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.includes(phrase), false);
      const files = tar(path + '.tar');
      assert.match(files['LIRE-MOI.txt'].toString(), /contrats/);
      assert.equal(JSON.parse(files['entreprise.json']).company, 'Société fictive');
      assert.equal(JSON.parse(files['releves/capteur.json']).battery, 25);
      assert.equal(JSON.parse(files['outils/gestion_docs/1.json']).data.amount, 35);
      assert.equal(JSON.parse(files['entreprise.json']).options['billing.next'], 2);
      const bill = JSON.parse(files['outils/billing_docs/1.json']);
      assert.equal(bill.data.total, 1000);
      assert.equal(bill.pdf, undefined);
      assert.equal(files[bill.document].toString(), '%PDF-');
      assert.equal(JSON.parse(files['outils/billing_payments/1.json']).cents, 300);
      assert.equal(JSON.parse(files['outils/sms_deliveries/1.json']).kind, 'invitation');
      assert.ok(!Object.keys(files).some((n) => n.includes('sms_optins')));
      assert.ok(!Object.values(files).some((b) => b.includes('revision-privee')));
      assert.deepEqual(files['outils/report_logos/1.jpg'], jpeg);
      assert.deepEqual(JSON.parse(files['entreprise.json']).options['contraintes.v1.worker.boss'].skills, [
        'alarme',
      ]);
      for (const folder of ['users', 'customers', 'clients', 'equipment', 'contracts', 'jobs', 'catalog'])
        assert.ok(Object.keys(files).some((n) => n.startsWith('fiches/' + folder + '/')));
      assert.equal(JSON.parse(files['fiches/contracts/abonnement.json']).amount, 83);
      assert.equal(JSON.parse(files['fiches/clients/lieu.json']).archivedOn, client.archivedOn);
      assert.equal(JSON.parse(files['fiches/equipment/capteur.json']).sim, 'SIM');
      assert.deepEqual(JSON.parse(files['remises/visite.json']).ink, ink);
      assert.ok(files['rapports/visite.pdf'].subarray(0, 5).equals(Buffer.from('%PDF-')));
      assert.ok(files['fiches/jobs/avenir.json']);
      assert.equal(files['rapports/avenir.pdf'], undefined);
      assert.deepEqual(files[`photos/${photoId}.jpg`], jpeg);
      assert.deepEqual(files['catalogue/modele.jpg'], jpeg);
      for (const value of [
        phrase,
        secret,
        '45.618923',
        '5.978317',
        fs.readFileSync(process.env.TERRAIN_DB_KEY_FILE),
      ])
        assert.equal(fs.readFileSync(path + '.tar').includes(value), false);
      await assert.rejects(decrypt(path, phrase), { code: 'EEXIST' });
    } finally {
      database.db.close();
    }
  } finally {
    if (previous === undefined) delete process.env.TERRAIN_DB_KEY_FILE;
    else process.env.TERRAIN_DB_KEY_FILE = previous;
  }
});

test('authentification de chaque bloc, du dernier bloc et de l’ordre des données, sans fichier déchiffré laissé après échec', async (t) => {
  const file = workspace(t);
  const database = store(':memory:');
  t.after(() => database.db.close());
  const phrase = randomUUID(),
    path = file('export.terrain');
  database.set('company', 'Entreprise');
  for (let i = 0; i < 20; i++) database.insert('customers', { name: 'X'.repeat(65000) });
  await writeArchive({ database, phrase, output: fs.createWriteStream(path) });
  const data = fs.readFileSync(path);
  const offset = magic.length + saltLength;
  const end = offset + data.readUInt32BE(offset) + 20;
  assert.ok(end + 20 < data.length);
  const altered = Buffer.from(data);
  altered[end + 5] ^= 1;
  for (const [bytes, input] of [
    [data, randomUUID()],
    [altered, phrase],
    [data.subarray(0, -20), phrase],
    [Buffer.concat([data, Buffer.of(1)]), phrase],
    [Buffer.concat([data.subarray(0, offset), data.subarray(end)]), phrase],
  ]) {
    fs.writeFileSync(path, bytes);
    await assert.rejects(decrypt(path, input), /incorrecte|endommagée/);
    assert.equal(fs.existsSync(path + '.tar'), false);
  }
});

test('une révocation pendant la génération bloque la suite du flux', async (t) => {
  const database = store(':memory:');
  t.after(() => database.db.close());
  let frames = 0;
  const output = new Writable({
    write(_chunk, _encoding, done) {
      frames++;
      done();
    },
  });
  await assert.rejects(
    writeArchive({
      database,
      phrase: randomUUID(),
      output,
      guard: () => {
        if (frames) throw Error('Session révoquée.');
      },
    }),
    /révoquée/,
  );
  assert.equal(frames, 1);
});
