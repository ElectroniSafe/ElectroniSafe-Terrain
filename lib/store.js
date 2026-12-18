// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const vault = require('./coffre');
const { randomUUID } = require('node:crypto');
const { ensure } = require('./validation');

const resources = ['users', 'customers', 'clients', 'catalog', 'equipment', 'contracts', 'jobs'];

// Les colonnes générées permettent les requêtes de périmètre et les clés étrangères.
// Le document JSON ne contient ni mots de passe, ni octets des photos.
const schema = `
  PRAGMA busy_timeout=5000;
  PRAGMA journal_mode=WAL;
  PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    email TEXT GENERATED ALWAYS AS (lower(json_extract(data, '$.email'))) UNIQUE,
    hash TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(userId);
  CREATE TABLE IF NOT EXISTS password_resets (
    userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    request TEXT UNIQUE NOT NULL, proof TEXT NOT NULL, expires INTEGER NOT NULL, tries INTEGER NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS reset_invalidate AFTER UPDATE OF data,hash ON users BEGIN
    DELETE FROM password_resets WHERE userId=NEW.id;
  END;
  CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS catalog (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS catalog_images (
    id TEXT PRIMARY KEY,
    catalogId TEXT UNIQUE NOT NULL REFERENCES catalog(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    jpeg BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS equipment (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    clientId TEXT GENERATED ALWAYS AS (json_extract(data, '$.clientId')) REFERENCES clients(id)
  );
  CREATE INDEX IF NOT EXISTS equipment_site ON equipment(clientId);
  CREATE TABLE IF NOT EXISTS contracts (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    clientId TEXT GENERATED ALWAYS AS (json_extract(data, '$.clientId')) REFERENCES clients(id),
    number TEXT GENERATED ALWAYS AS (lower(json_extract(data, '$.number'))) UNIQUE
  );
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    clientId TEXT GENERATED ALWAYS AS (json_extract(data, '$.clientId')) REFERENCES clients(id),
    userId TEXT GENERATED ALWAYS AS (json_extract(data, '$.userId')) REFERENCES users(id),
    contractId TEXT GENERATED ALWAYS AS (nullif(json_extract(data, '$.contractId'), '')) REFERENCES contracts(id),
    day TEXT GENERATED ALWAYS AS (json_extract(data, '$.date'))
  );
  CREATE INDEX IF NOT EXISTS jobs_assignment ON jobs(userId, day);
  CREATE INDEX IF NOT EXISTS jobs_site ON jobs(clientId);
  CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    jobId TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    equipmentId TEXT NOT NULL REFERENCES equipment(id),
    jpeg BLOB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS photos_job ON photos(jobId);
  CREATE TABLE IF NOT EXISTS receipts(
    id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    ink TEXT, recipient TEXT NOT NULL, sentAt TEXT, delivery TEXT NOT NULL DEFAULT 'manual'
  );
`;

function unpack(row) {
  return row && { ...JSON.parse(row.data), id: row.id, version: row.version };
}

function store(filename, seed) {
  const db = vault.open(filename);
  // Une ancienne base peut ne pas avoir de politique, ni même de table settings.
  const emptySchema = !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
  db.exec(schema);

  // Aucune attente asynchrone entre le contrôle d'accès et le commit.
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      vault.finish(db, true);
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      vault.finish(db, false);
      if (error.errcode === 2067 || error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        ensure(false, 409, 'E-mail ou référence de contrat déjà utilisé.');
      }
      if (error.errcode === 787 || error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY')
        ensure(false, 409, 'Un autre enregistrement utilise cette fiche.');
      throw error;
    }
  }

  function setting(key) {
    return db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
  }

  function set(key, value) {
    db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)').run(key, value);
  }

  // Les noms SQL sont exclusivement des constantes internes, jamais des valeurs de requête.
  const statements = Object.fromEntries(
    resources.map((table) => [
      table,
      {
        get: db.prepare(`SELECT id,data,version FROM ${table} WHERE id=?`),
        list: db.prepare(`SELECT id,data,version FROM ${table}`),
        insert: db.prepare(`INSERT INTO ${table}(id,data) VALUES(?,?)`),
        update: db.prepare(`UPDATE ${table} SET data=?, version=version+1 WHERE id=?`),
        remove: db.prepare(`DELETE FROM ${table} WHERE id=?`),
      },
    ]),
  );

  function get(table, id) {
    return unpack(statements[table].get.get(id));
  }

  function list(table) {
    return statements[table].list.all().map(unpack);
  }

  function insert(table, record, id = randomUUID()) {
    statements[table].insert.run(id, JSON.stringify(record));
    return id;
  }

  function update(table, id, { id: ignored, version, ...record }) {
    statements[table].update.run(JSON.stringify(record), id);
  }

  function remove(table, id) {
    statements[table].remove.run(id);
  }

  function where(sql, ...params) {
    return db
      .prepare(sql)
      .all(...params)
      .map(unpack);
  }

  function assignPassword(id, hash) {
    db.prepare('UPDATE users SET hash=? WHERE id=?').run(hash, id);
    revoke(id);
  }

  function revoke(id) {
    db.prepare('DELETE FROM sessions WHERE userId=?').run(id);
  }

  function credentials(email) {
    return db.prepare('SELECT id,hash FROM users WHERE email=?').get(email);
  }

  function initialize() {
    const mode = seed ? 'demo' : 'production';
    if (setting('mode')) {
      if (setting('mode') !== mode) throw new Error('Cette base appartient à un autre mode.');
      return;
    }
    set('mode', mode);
    // Le premier démarrage du service peut avoir lieu après la fermeture de cette connexion.
    if (emptySchema) set('retention.new', '1');
    if (!seed) return;
    const data = seed();
    set('company', data.company);
    for (const resource of resources) {
      for (const { id, ...record } of data[resource] || []) insert(resource, record, id);
    }
  }
  atomic(() => {
    initialize();
    require('./sites').migrate(db);
    require('./temps').migrate(db);
  });
  return {
    db,
    atomic,
    setting,
    set,
    get,
    list,
    insert,
    update,
    remove,
    where,
    assignPassword,
    revoke,
    credentials,
  };
}

module.exports = { store, resources };
