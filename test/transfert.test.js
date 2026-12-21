// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, existsSync } = require('node:fs');
const { join, dirname, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { once } = require('node:events');
const { store } = require('../lib/store');
const { createServer } = require('../server');
const { fingerprint } = require('../donnees');
const { tableNames, unknownTables } = require('../lib/transfert');
const vault = require('../lib/coffre');

const script = resolve(__dirname, '..', 'donnees.js');
const converted = ['sms_optins', 'espace_links', 'mobile_tickets'];

function environment(t) {
  const parent = resolve(tmpdir());
  const folder = mkdtempSync(join(parent, 'terrain-transfert-'));
  // La base de départ est historique, donc en clair : aucune clé dans ce processus.
  const old = process.env.TERRAIN_DB_KEY_FILE;
  delete process.env.TERRAIN_DB_KEY_FILE;
  const key = join(folder, 'stockage.key');
  t.after(() => {
    if (old === undefined) delete process.env.TERRAIN_DB_KEY_FILE;
    else process.env.TERRAIN_DB_KEY_FILE = old;
    assert.equal(dirname(folder), parent);
    rmSync(folder, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  });
  return { folder, key, file: join(folder, 'demo.sqlite') };
}

// Commande réelle, comme l’administrateur la lance, serveur arrêté.
function run({ folder, key }, ...args) {
  const env = { ...process.env, TERRAIN_DATA_DIR: folder, TERRAIN_DB_KEY_FILE: key };
  const result = spawnSync(process.execPath, [script, ...args, '--demo'], { env, encoding: 'utf8' });
  return { ok: result.status === 0, out: result.stdout + result.stderr };
}

// Les tables des modules sont créées à l’initialisation du serveur, sans écoute réseau.
async function prepare(file) {
  store(file, require('../seed')).db.close();
  const server = createServer({ filename: file, demo: true, mapEnv: {}, hostingEnv: {}, mapFetch: null });
  const closed = once(server, 'close');
  server.close();
  await closed;
  const s = store(file, require('../seed'));
  try {
    // Une vraie préparation de tournée crée la table des tickets avec son schéma.
    const planned = s.db
      .prepare(
        "SELECT json_extract(data,'$.userId') userId, json_extract(data,'$.date') date FROM jobs WHERE json_extract(data,'$.status')='planned' ORDER BY id",
      )
      .all();
    const ready = planned.some(({ userId, date }) => {
      try {
        require('../lib/tournee').prepare(s, s.get('users', userId), date);
        return true;
      } catch {
        return false;
      }
    });
    assert.ok(ready, 'Aucune tournée de démonstration préparable.');
    require('../lib/dossiers').records(s, 'parc').insert('cycle', { label: 'Fictif' }, { clientId: 'c1' });
    const now = Date.now();
    s.db.exec("DELETE FROM mobile_tickets; DELETE FROM sms_optins WHERE clientId='c1'");
    s.db.prepare("INSERT INTO sms_optins VALUES('c1','revision',1,'direct',?,24)").run(now);
    s.db
      .prepare("INSERT INTO espace_links(id,clientId,proof,expires,created) VALUES('lien','c1',?,?,?)")
      .run('a'.repeat(64), now + 86400000, now);
    s.db
      .prepare(
        "INSERT INTO mobile_tickets(token,actor,job,issued,stamp,ack,intervals) VALUES('ticket','u1','j002',?,'empreinte',NULL,NULL)",
      )
      .run(now);
  } finally {
    s.db.close();
  }
}

// La clé générée par la commande ne sert qu’à rouvrir les copies chiffrées.
function openCopy(file, key, secure) {
  if (!secure) return vault.open(file, { secure: false });
  process.env.TERRAIN_DB_KEY_FILE = key;
  try {
    return vault.open(file, { secure: true });
  } finally {
    delete process.env.TERRAIN_DB_KEY_FILE;
  }
}
const rows = (db, table) =>
  db
    .prepare(`SELECT * FROM ${table} ORDER BY rowid`)
    .all()
    .map((row) => ({ ...row }));

test('chiffrer recopie les accords SMS, les liens espace client et les tickets de tournée', async (t) => {
  const env = environment(t);
  await prepare(env.file);
  const source = vault.open(env.file);
  let expected, extensions;
  try {
    extensions = rows(source, 'extension_records');
    assert.equal(extensions.length, 1);
    expected = Object.fromEntries(converted.map((name) => [name, rows(source, name)]));
  } finally {
    source.close();
  }
  for (const name of converted) assert.equal(expected[name].length, 1, name);
  const target = join(env.folder, 'coffre');
  const result = run(env, 'chiffrer', target);
  assert.ok(result.ok, result.out);
  assert.match(result.out, /accords SMS/);
  const copy = openCopy(join(target, 'demo.sqlite'), env.key, true);
  try {
    assert.deepEqual(rows(copy, 'extension_records'), extensions);
    for (const name of converted) assert.deepEqual(rows(copy, name), expected[name], name);
    assert.equal(copy.prepare('SELECT count(*) n FROM sessions').get().n, 0);
  } finally {
    copy.close();
  }
  // Les sauvegardes, elles, continuent d’écarter ces accès temporaires.
  const backup = join(env.folder, 'sauvegarde.sqlite');
  assert.ok(run(env, 'sauvegarder', backup).ok);
  const saved = vault.open(backup);
  try {
    assert.deepEqual(rows(saved, 'extension_records'), extensions);
    for (const name of converted) assert.equal(rows(saved, name).length, 0, name);
  } finally {
    saved.close();
  }
});

test('une table d’une autre version est listée et refusée sans accord explicite', async (t) => {
  const env = environment(t);
  await prepare(env.file);
  const db = vault.open(env.file);
  try {
    db.exec(
      "CREATE TABLE module_futur(id TEXT PRIMARY KEY, data TEXT, piece BLOB); INSERT INTO module_futur VALUES('a','{}',x'ffd8ff'),('b','[]',NULL)",
    );
    assert.deepEqual(unknownTables(db), ['module_futur']);
    assert.throws(() => tableNames(db), /Table inconnue : module_futur/);
    assert.ok(tableNames(db, { unknown: true }).includes('jobs'));
  } finally {
    db.close();
  }
  const backup = join(env.folder, 'refus.sqlite');
  const refused = run(env, 'sauvegarder', backup);
  assert.equal(refused.ok, false);
  assert.match(refused.out, /module_futur/);
  assert.equal(existsSync(backup), false);
  // L’effacement et l’export pourraient oublier des données du site : jamais tolérés.
  for (const args of [
    ['exporter', 'c1', join(env.folder, 'export')],
    ['purger', 'c1', backup],
  ]) {
    const result = run(env, ...args, '--tables-inconnues');
    assert.equal(result.ok, false);
    assert.match(result.out, /réservé/);
  }
  assert.equal(existsSync(join(env.folder, 'export')), false);
});

test('retour arrière : sauvegarde, restauration et chiffrement acceptés avec --tables-inconnues', async (t) => {
  const env = environment(t);
  await prepare(env.file);
  const db = vault.open(env.file);
  try {
    db.exec(
      "CREATE TABLE module_futur(id TEXT PRIMARY KEY, data TEXT, piece BLOB); INSERT INTO module_futur VALUES('a','{}',x'ffd8ff'),('b','[]',NULL)",
    );
  } finally {
    db.close();
  }
  const backup = join(env.folder, 'avant-retour.sqlite');
  const saved = run(env, 'sauvegarder', backup, '--tables-inconnues');
  assert.ok(saved.ok, saved.out);
  assert.match(saved.out, /module_futur/);
  const restoredFolder = join(env.folder, 'retour');
  const restored = run(env, 'restaurer', backup, restoredFolder, '--tables-inconnues');
  assert.ok(restored.ok, restored.out);
  assert.equal(run(env, 'restaurer', backup, join(env.folder, 'sans-accord')).ok, false);
  assert.equal(existsSync(join(env.folder, 'sans-accord')), false);
  const target = join(env.folder, 'coffre');
  const encrypted = run(env, 'chiffrer', target, '--tables-inconnues');
  assert.ok(encrypted.ok, encrypted.out);
  for (const [file, secure] of [
    [backup, false],
    [join(restoredFolder, 'demo.sqlite'), false],
    [join(target, 'demo.sqlite'), true],
  ]) {
    const copy = openCopy(file, env.key, secure);
    try {
      const found = rows(copy, 'module_futur').map((r) => [
        r.id,
        r.data,
        r.piece && Buffer.from(r.piece).toString('hex'),
      ]);
      assert.deepEqual(found, [
        ['a', '{}', 'ffd8ff'],
        ['b', '[]', null],
      ]);
    } finally {
      copy.close();
    }
  }
  // Une ligne inconnue modifiée change bien l’empreinte de contrôle.
  const a = vault.open(env.file);
  const b = vault.open(backup);
  try {
    const scope = { unknown: true };
    assert.equal(fingerprint(a, scope), fingerprint(b, scope));
    b.exec("UPDATE module_futur SET data='{\"x\":1}' WHERE id='a'");
    assert.notEqual(fingerprint(a, scope), fingerprint(b, scope));
  } finally {
    a.close();
    b.close();
  }
});
