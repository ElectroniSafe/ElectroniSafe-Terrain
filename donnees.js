'use strict';

// Administration locale. Aucune commande de ce fichier n’est accessible par HTTP.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createInterface } = require('node:readline/promises');

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function verify(db, mode) {
  check(db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'Intégrité SQLite en défaut.');
  check(!db.prepare('PRAGMA foreign_key_check').get(), 'Liens entre enregistrements invalides.');
  check(
    db.prepare("SELECT value FROM settings WHERE key='mode'").get()?.value === mode,
    'Mauvais mode de base. Vérifiez le choix production ou démonstration.',
  );
}

function exclusive(file, mode) {
  check(fs.existsSync(file), 'Aucune base trouvée. Vérifiez TERRAIN_DATA_DIR.');
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA foreign_keys=ON; BEGIN EXCLUSIVE; COMMIT;');
    verify(db, mode);
    return db;
  } catch (error) {
    db.close();
    if (error.errcode === 5) throw new Error('Base utilisée. Arrêtez le serveur et les autres accès.');
    throw error;
  }
}

// Comparer les enregistrements plutôt que les octets du fichier, réorganisés par VACUUM.
// Les sessions ne sont jamais restaurées. Les images sont parcourues une par une.
function fingerprint(db) {
  const sha = createHash('sha256');
  for (const table of ['settings', 'users', 'clients', 'equipment', 'contracts', 'jobs', 'photos']) {
    sha.update(table);
    const order = table === 'settings' ? 'key' : 'id';
    for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).iterate()) {
      if (table === 'photos') row.jpeg = createHash('sha256').update(row.jpeg).digest('hex');
      sha.update(JSON.stringify(row));
    }
  }
  return sha.digest('hex');
}

function snapshot(db, file, mode) {
  check(path.extname(file) === '.sqlite', 'Utilisez un nouveau fichier .sqlite.');
  const fd = fs.openSync(file, 'wx', 0o600);
  fs.closeSync(fd);
  db.prepare('VACUUM INTO ?').run(file);
  const copy = new DatabaseSync(file);
  try {
    copy.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM sessions;');
    verify(copy, mode);
    check(fingerprint(db) === fingerprint(copy), 'La sauvegarde diffère de la base.');
  } finally {
    copy.close();
  }
}

function restore(backup, folder, mode) {
  const source = exclusive(backup, mode);
  try {
    fs.mkdirSync(folder, { mode: 0o700 });
    snapshot(source, path.join(folder, mode === 'demo' ? 'demo.sqlite' : 'terrain.sqlite'), mode);
  } finally {
    source.close();
  }
}

function getClient(db, id) {
  const row = db.prepare('SELECT data FROM clients WHERE id=?').get(id);
  check(row, 'Site introuvable.');
  return { ...JSON.parse(row.data), id };
}

function exportSite(db, id, folder) {
  const client = getClient(db, id);
  const data = { client };
  for (const table of ['equipment', 'contracts', 'jobs']) {
    data[table] = db
      .prepare(`SELECT id,data FROM ${table} WHERE clientId=? ORDER BY id`)
      .all(id)
      .map((row) => ({ ...JSON.parse(row.data), id: row.id }));
  }
  fs.mkdirSync(folder, { mode: 0o700 });
  const options = { flag: 'wx', mode: 0o600 };
  for (const job of data.jobs) {
    for (const line of job.lines) {
      line.photos = line.photos.map((url) => {
        const match = /^\/api\/photos\/([a-f0-9-]+)$/.exec(url);
        check(match, 'Référence de photo invalide.');
        const photo = db
          .prepare('SELECT jpeg FROM photos WHERE id=? AND jobId=? AND equipmentId=?')
          .get(match[1], job.id, line.equipmentId);
        check(photo, 'Photo manquante.');
        const filename = match[1] + '.jpg';
        fs.writeFileSync(path.join(folder, filename), photo.jpeg, options);
        return filename;
      });
    }
  }
  fs.writeFileSync(path.join(folder, 'site.json'), JSON.stringify(data, null, 2), options);
}

function purge(db, id, name, backup, mode) {
  const client = getClient(db, id);
  check(client.name === name, 'Nom différent. Aucune suppression.');
  const source = fs.realpathSync(db.prepare('PRAGMA database_list').get().file);
  const saved = fs.realpathSync(backup);
  const a = fs.statSync(source, { bigint: true });
  const b = fs.statSync(saved, { bigint: true });
  check(a.dev !== b.dev || a.ino !== b.ino, 'Une sauvegarde distincte est requise.');
  const copy = new DatabaseSync(saved, { readOnly: true });
  try {
    verify(copy, mode);
    check(fingerprint(db) === fingerprint(copy), 'Sauvegarde différente. Refaites une sauvegarde.');
  } finally {
    copy.close();
  }
  db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE;');
  try {
    for (const table of ['jobs', 'contracts', 'equipment']) {
      db.prepare(`DELETE FROM ${table} WHERE clientId=?`).run(id);
    }
    check(db.prepare('DELETE FROM clients WHERE id=?').run(id).changes === 1, 'Site introuvable.');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
}

async function confirmSite(db, id) {
  check(process.stdin.isTTY, 'La confirmation exige un terminal interactif.');
  const { name, city } = getClient(db, id);
  const io = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log(
      'Effacement irréversible du site, de ses contrats, matériels, interventions, archives et photos.',
    );
    console.log(JSON.stringify({ id, name, city }));
    return await io.question('Recopiez le nom exact du site pour confirmer > ');
  } finally {
    io.close();
  }
}

async function main(args) {
  const mode = args.includes('--demo') ? 'demo' : 'production';
  const [command, first, second, extra] = args.filter((arg) => arg !== '--demo');
  const directory = process.env.TERRAIN_DATA_DIR || path.join(__dirname, 'data');
  const file = path.resolve(directory, mode === 'demo' ? 'demo.sqlite' : 'terrain.sqlite');
  const count = { sites: 0, sauvegarder: 1, restaurer: 2, exporter: 2, purger: 2 };
  check(
    !extra && Object.hasOwn(count, command) && count[command] === [first, second].filter(Boolean).length,
    'Consultez DONNEES.md pour les commandes sites, sauvegarder, restaurer, exporter et purger.',
  );
  if (command === 'restaurer') {
    restore(first, second, mode);
    console.log('Base restaurée et vérifiée dans un nouveau dossier. Sessions révoquées.');
    return;
  }
  const db = exclusive(file, mode);
  try {
    switch (command) {
      case 'sites':
        for (const { id, data } of db.prepare('SELECT id,data FROM clients ORDER BY id').iterate()) {
          const { name, city } = JSON.parse(data);
          console.log(JSON.stringify({ id, name, city }));
        }
        break;
      case 'sauvegarder':
        snapshot(db, first, mode);
        console.log('Sauvegarde vérifiée. Protégez ce fichier confidentiel.');
        break;
      case 'exporter':
        exportSite(db, first, second);
        console.log('Export interne créé. Vérifiez les données de tiers avant toute transmission.');
        break;
      case 'purger':
        purge(db, first, await confirmSite(db, first), second, mode);
        console.log('Site et archives supprimés de la base active. Gérez les copies séparément.');
        break;
    }
  } finally {
    db.close();
  }
}

if (require.main === module)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { exclusive, snapshot, restore, exportSite, purge };
