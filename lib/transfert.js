// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const { storage, writePhoto, photoBytes, finish } = require('./coffre');
const tables = [
  'settings',
  'users',
  'customers',
  'clients',
  'catalog',
  'catalog_images',
  'equipment',
  // Tables des outils métier.
  'manufacturer_readings',
  'extension_records',
  'billing_docs',
  'billing_payments',
  'sms_deliveries',
  'report_logos',
  'site_plans',
  'plan_access',
  'sim_subscriptions',
  'sim_history',
  'service_hours',
  'espace_visits',
  'espace_requests',
  'espace_photos',
  'service_cases',
  'stock_items',
  'stock_terms',
  'stock_returns',
  'stock_balances',
  'stock_reservations',
  'stock_movements',
  'stock_usage',
  'stock_loads',
  'stock_installations',
  'gestion_docs',
  'gestion_costs',
  'contracts',
  'jobs',
  'photos',
  'receipts',
  'user_mfa',
  'audit_log',
];
const isImage = (table) => table === 'photos' || table === 'catalog_images';
// Jamais recopiées : accès ouverts et caches recalculables.
const transient = ['sessions', 'password_resets', 'route_cache'];
// Retirées des sauvegardes mais recopiées par la conversion chiffrée, qui remplace la base :
// accords SMS (preuve du consentement), liens de l’espace client et tickets de tournée.
const converted = ['sms_optins', 'espace_links', 'mobile_tickets'];
const safeName = (name) => /^\w+$/.test(name);
function present(db) {
  return new Set(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => row.name),
  );
}
// Tables créées par une autre version : listées, jamais ignorées sans accord explicite.
function unknownTables(db) {
  return [...present(db)]
    .filter((name) => !tables.includes(name) && !transient.includes(name) && !converted.includes(name))
    .sort();
}
function tableNames(db, { unknown = false } = {}) {
  const found = present(db);
  const others = unknownTables(db);
  if (others.length && !unknown)
    throw Error(
      `Table inconnue : ${others.join(', ')}. Vérifiez la version avant de sauvegarder, ou consultez DONNEES.md (retour arrière).`,
    );
  return tables.filter((t) => found.has(t));
}
// Tables recopiées en plus des tables connues, contrôlées sans connaître leur contenu.
function extraTables(db, { unknown = false, conversion = false } = {}) {
  const found = present(db);
  const list = [
    ...(conversion ? converted.filter((t) => found.has(t)) : []),
    ...(unknown ? unknownTables(db) : []),
  ];
  if (!list.every(safeName)) throw Error('Schéma inattendu.');
  return list;
}
function files(source, target, options = {}) {
  // Le fichier copié par VACUUM contient encore les anciens JPEG internes.
  try {
    for (const table of tableNames(source, options).filter(isImage)) {
      for (const row of source.prepare(`SELECT id,jpeg FROM ${table} WHERE length(jpeg)=0`).iterate())
        writePhoto(target, row.id, photoBytes(source, row.id, row.jpeg));
    }
    finish(target, true);
  } catch (error) {
    finish(target, false);
    throw error;
  }
}
function copyInto(source, target, options = {}) {
  // Conversion vers un répertoire neuf sans copie intermédiaire en clair.
  if (!storage(target).photoKey) throw Error('La destination doit être chiffrée.');
  const ddl = source
    .prepare(
      "SELECT sql,type FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
    )
    .all();
  target.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
  try {
    for (const entry of ddl.filter((e) => e.type === 'table')) target.exec(entry.sql);
    const names = [
      ...tableNames(source, options),
      ...extraTables(source, { unknown: options.unknown, conversion: true }),
    ];
    for (const name of names) {
      const cols = source
        .prepare(`PRAGMA table_xinfo(${name})`)
        .all()
        .filter((c) => c.hidden === 0)
        .map((c) => c.name);
      if (!cols.every((c) => /^\w+$/.test(c))) throw Error('Schéma inattendu.');
      const insert = target.prepare(
        `INSERT INTO ${name} (${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`,
      );
      for (const row of source.prepare(`SELECT * FROM ${name}`).iterate()) {
        if (isImage(name)) row.jpeg = writePhoto(target, row.id, photoBytes(source, row.id, row.jpeg));
        insert.run(...cols.map((c) => row[c]));
      }
    }
    for (const entry of ddl.filter((e) => e.type !== 'table')) target.exec(entry.sql);
    target.exec('COMMIT;PRAGMA foreign_keys=ON');
    finish(target, true);
  } catch (e) {
    if (target.inTransaction) target.exec('ROLLBACK');
    finish(target, false);
    throw e;
  }
}
function separate(db) {
  const st = storage(db);
  if (!st?.folder) throw Error('Cette opération demande une base sur disque.');
  const replace = db.prepare("UPDATE photos SET jpeg=x'' WHERE id=?");
  const rows = db.prepare('SELECT id FROM photos WHERE length(jpeg)>0').all();
  db.exec('PRAGMA secure_delete=ON;BEGIN IMMEDIATE;');
  try {
    for (const { id } of rows) {
      writePhoto(db, id, db.prepare('SELECT jpeg FROM photos WHERE id=?').get(id).jpeg);
      replace.run(id);
    }
    db.exec('COMMIT');
    finish(db, true);
  } catch (e) {
    db.exec('ROLLBACK');
    finish(db, false);
    throw e;
  }
  if (rows.length) db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE)');
  return rows.length;
}
module.exports = { isImage, tableNames, unknownTables, extraTables, converted, files, copyInto, separate };
