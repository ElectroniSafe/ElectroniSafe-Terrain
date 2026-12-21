// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Administration locale. Aucune commande de ce fichier n’est accessible par HTTP.
const vault = require('./lib/coffre');
const transfer = require('./lib/transfert');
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
  const db = vault.open(file, { secure: vault.encrypted(file) });
  try {
    db.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA foreign_keys=ON; BEGIN EXCLUSIVE; COMMIT;');
    verify(db, mode);
    return db;
  } catch (error) {
    db.close();
    if (error.errcode === 5 || error.code === 'SQLITE_BUSY')
      throw new Error('Base utilisée. Arrêtez le serveur et les autres accès.');
    throw error;
  }
}

// Comparer les enregistrements plutôt que les octets du fichier, réorganisés par VACUUM.
// Les sessions ne sont jamais restaurées. Les images sont parcourues une par une.
// options.conversion ajoute les tables recopiées par chiffrer seulement,
// options.unknown les tables d’une autre version acceptées par --tables-inconnues.
function fingerprint(db, options = {}) {
  const sha = createHash('sha256');
  for (const table of transfer.tableNames(db, options)) {
    sha.update(table);
    const order =
      table === 'settings'
        ? 'key'
        : db
              .prepare(`PRAGMA table_info(${table})`)
              .all()
              .some((c) => c.name === 'id')
          ? 'id'
          : 'rowid';
    for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).iterate()) {
      if (transfer.isImage(table))
        row.jpeg = createHash('sha256')
          .update(vault.photoBytes(db, row.id, row.jpeg))
          .digest('hex');
      if (['site_plans', 'espace_photos', 'report_logos'].includes(table) && row.jpeg)
        row.jpeg = createHash('sha256').update(row.jpeg).digest('hex');
      if (table === 'billing_docs' && row.pdf) row.pdf = createHash('sha256').update(row.pdf).digest('hex');
      sha.update(JSON.stringify(row));
    }
  }
  // Contenu inconnu : empreinte de chaque ligne, indépendante de l’ordre de stockage.
  // Les blocs binaires sont résumés pour comparer une base en clair et sa copie chiffrée.
  const blob = (value) =>
    ArrayBuffer.isView(value) ? 'blob:' + createHash('sha256').update(value).digest('hex') : value;
  for (const table of transfer.extraTables(db, options)) {
    const lines = [];
    for (const row of db.prepare(`SELECT * FROM "${table}"`).iterate())
      lines.push(
        createHash('sha256')
          .update(JSON.stringify(Object.entries(row).map(([key, value]) => [key, blob(value)])))
          .digest('hex'),
      );
    sha.update(table + '\n' + lines.sort().join('\n'));
  }
  return sha.digest('hex');
}

function snapshot(db, file, mode, options = {}) {
  check(path.extname(file) === '.sqlite', 'Utilisez un nouveau fichier .sqlite.');
  check(!fs.existsSync(file + '.photos'), 'EEXIST · Dossier de photos déjà présent.');
  const fd = fs.openSync(file, 'wx', 0o600);
  fs.closeSync(fd);
  const created = fs.statSync(file, { bigint: true });
  try {
    db.prepare('VACUUM INTO ?').run(file);
    const copy = vault.open(file, { secure: !!vault.storage(db).photoKey });
    try {
      copy.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM sessions;');
      for (const table of [
        'mobile_tickets',
        'password_resets',
        'espace_links',
        'route_cache',
        'sms_optins',
      ]) {
        if (copy.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(table))
          copy.exec('DELETE FROM ' + table);
      }
      transfer.files(db, copy, options);
      verify(copy, mode);
      check(fingerprint(db, options) === fingerprint(copy, options), 'La sauvegarde diffère de la base.');
    } finally {
      copy.close();
    }
  } catch (error) {
    // Ne jamais retirer un fichier existant ou substitué par un autre processus.
    const current = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (current?.isFile() && current.ino === created.ino && current.dev === created.dev) fs.unlinkSync(file);
    throw error;
  }
}

function restore(backup, folder, mode, options = {}) {
  const source = exclusive(backup, mode);
  try {
    // Contrôler les tables avant de créer le dossier de destination.
    transfer.tableNames(source, options);
    fs.mkdirSync(folder, { mode: 0o700 });
    snapshot(source, path.join(folder, mode === 'demo' ? 'demo.sqlite' : 'terrain.sqlite'), mode, options);
    reportUnknown(source, options);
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
  if (client.customerId) {
    const row = db.prepare('SELECT data FROM customers WHERE id=?').get(client.customerId);
    if (row) data.customer = JSON.parse(row.data);
  }
  for (const table of ['equipment', 'contracts', 'jobs']) {
    data[table] = db
      .prepare(`SELECT id,data FROM ${table} WHERE clientId=? ORDER BY id`)
      .all(id)
      .map((row) => ({ ...JSON.parse(row.data), id: row.id }));
  }
  fs.mkdirSync(folder, { mode: 0o700 });
  const options = { flag: 'wx', mode: 0o600 };
  const tables = transfer.tableNames(db);
  const receipts = tables.includes('receipts');
  for (const job of data.jobs) {
    if (receipts) {
      const r = db.prepare('SELECT * FROM receipts WHERE id=?').get(job.id);
      if (r) job.remise = { ...r, ink: r.ink ? JSON.parse(r.ink) : null };
    }
    for (const line of job.lines) {
      line.photos = line.photos.map((url) => {
        const match = /^\/api\/photos\/([a-f0-9-]+)$/.exec(url);
        check(match, 'Référence de photo invalide.');
        const photo = db
          .prepare('SELECT jpeg FROM photos WHERE id=? AND jobId=? AND equipmentId=?')
          .get(match[1], job.id, line.equipmentId);
        check(photo, 'Photo manquante.');
        const filename = match[1] + '.jpg';
        fs.writeFileSync(path.join(folder, filename), vault.photoBytes(db, match[1], photo.jpeg), options);
        return filename;
      });
    }
  }
  // Pièces commerciales du site : devis, avenants et documents de gestion.
  if (tables.includes('gestion_docs'))
    data.documents = db
      .prepare('SELECT id,contractId,number,data FROM gestion_docs WHERE clientId=? ORDER BY rowid')
      .all(id)
      .map((row) => ({
        ...JSON.parse(row.data),
        id: row.id,
        contractId: row.contractId,
        number: row.number,
      }));
  // Dossiers des outils métier rattachés au site ou à l’une de ses visites, y compris ceux
  // dont l’échéance est passée mais pas encore purgée. Images des plans en fichiers JPEG.
  if (tables.includes('extension_records'))
    data.dossiers = db
      .prepare(
        `SELECT * FROM extension_records WHERE clientId=? OR (clientId IS NULL AND domain='parc'
         AND json_extract(data,'$.jobId') IN (SELECT id FROM jobs WHERE clientId=?)) ORDER BY rowid`,
      )
      .all(id, id)
      .map((row) => {
        // Contenu à part : certains dossiers (signaux) ont leur propre champ kind.
        const content = JSON.parse(row.data);
        const prefix = 'data:image/jpeg;base64,';
        if (typeof content.image === 'string' && content.image.startsWith(prefix)) {
          const filename = 'plan-' + row.id + '.jpg';
          const bytes = Buffer.from(content.image.slice(prefix.length), 'base64');
          fs.writeFileSync(path.join(folder, filename), bytes, options);
          content.image = filename;
        }
        return {
          id: row.id,
          domain: row.domain,
          kind: row.kind,
          version: row.version,
          expires: row.expires,
          data: content,
        };
      });
  // Comptes nominatifs du portail : titulaire du site et délégation sur ce site, sans secret.
  if (tables.includes('extension_records') && client.customerId)
    data.comptes = db
      .prepare(
        `SELECT a.id,a.data,a.expires FROM extension_records a WHERE a.domain='portail' AND a.kind='compte'
         AND json_extract(a.data,'$.customerId')=? AND EXISTS (SELECT 1 FROM extension_records d
         WHERE d.domain='portail' AND d.kind='droit' AND d.clientId=? AND json_extract(d.data,'$.accountId')=a.id)
         ORDER BY a.rowid`,
      )
      .all(client.customerId, id)
      .map((row) => {
        const { name, email } = JSON.parse(row.data);
        return { id: row.id, name, email, expires: row.expires };
      });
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
  const copy = vault.open(saved, { readOnly: true, secure: vault.encrypted(saved) });
  try {
    verify(copy, mode);
    check(fingerprint(db) === fingerprint(copy), 'Sauvegarde différente. Refaites une sauvegarde.');
  } finally {
    copy.close();
  }
  if (mode === 'production') {
    const protectedData = db
      .prepare(
        `SELECT 1 FROM jobs WHERE clientId=? AND json_extract(data,'$.status')='done'
      UNION ALL SELECT 1 FROM contracts WHERE clientId=? LIMIT 1`,
      )
      .get(id, id);
    check(
      !protectedData,
      'Des rapports ou contrats sont encore conservés. Utilisez les échéances de conservation.',
    );
    const holds = JSON.parse(
      db.prepare("SELECT value FROM settings WHERE key='retention.holds'").get()?.value || '{}',
    );
    check(
      !(holds['site/' + id]?.until > require('./lib/conservation').localDay()),
      'Une conservation du site est en cours.',
    );
  }
  db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE;');
  try {
    for (const row of db
      .prepare('SELECT id FROM photos WHERE jobId IN (SELECT id FROM jobs WHERE clientId=?)')
      .all(id))
      vault.markRemoved(db, row.id);
    for (const table of ['jobs', 'contracts', 'equipment']) {
      db.prepare(`DELETE FROM ${table} WHERE clientId=?`).run(id);
    }
    db.prepare('DELETE FROM settings WHERE key=?').run('contraintes.v1.site.' + id);
    check(db.prepare('DELETE FROM clients WHERE id=?').run(id).changes === 1, 'Site introuvable.');
    db.exec('COMMIT');
    vault.finish(db, true);
  } catch (error) {
    db.exec('ROLLBACK');
    vault.finish(db, false);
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
    console.log(JSON.stringify({ id, name: name || 'Archive administrative', city }));
    return await io.question('Recopiez le nom exact du site pour confirmer > ');
  } finally {
    io.close();
  }
}

// Seules ces commandes acceptent les tables d’une autre version (retour arrière).
const tolerant = ['chiffrer', 'externaliser', 'sauvegarder', 'restaurer'];

function reportUnknown(db, options) {
  const names = options.unknown ? transfer.unknownTables(db) : [];
  if (names.length)
    console.log('Tables d’une autre version recopiées sans contrôle métier :', names.join(', '));
}

async function main(args) {
  const mode = args.includes('--demo') ? 'demo' : 'production';
  const options = { unknown: args.includes('--tables-inconnues') };
  const [command, first, second, extra] = args.filter(
    (arg) => arg !== '--demo' && arg !== '--tables-inconnues',
  );
  const directory = process.env.TERRAIN_DATA_DIR || path.join(__dirname, 'data');
  const file = path.resolve(directory, mode === 'demo' ? 'demo.sqlite' : 'terrain.sqlite');
  const count = {
    chiffrer: 1,
    externaliser: 1,
    sites: 0,
    sauvegarder: 1,
    restaurer: 2,
    exporter: 2,
    purger: 2,
  };
  check(
    !extra && Object.hasOwn(count, command) && count[command] === [first, second].filter(Boolean).length,
    'Consultez DONNEES.md pour les commandes sites, sauvegarder, restaurer, exporter et purger.',
  );
  check(
    !options.unknown || tolerant.includes(command),
    '--tables-inconnues est réservé à chiffrer, externaliser, sauvegarder et restaurer.',
  );
  if (command === 'restaurer') {
    restore(first, second, mode, options);
    console.log('Base restaurée et vérifiée dans un nouveau dossier. Sessions révoquées.');
    return;
  }
  const db = exclusive(file, mode);
  try {
    switch (command) {
      case 'chiffrer': {
        check(!vault.storage(db).photoKey, 'Base déjà chiffrée.');
        transfer.tableNames(db, options);
        fs.mkdirSync(first, { mode: 0o700 });
        if (!fs.existsSync(vault.keyPath())) vault.generateKey(vault.keyPath());
        const target = vault.open(path.join(first, path.basename(file)), { secure: true });
        try {
          transfer.copyInto(db, target, options);
          verify(target, mode);
          const scope = { ...options, conversion: true };
          check(
            fingerprint(db, scope) === fingerprint(target, scope),
            'Échec de la vérification des données.',
          );
        } finally {
          target.close();
        }
        reportUnknown(db, options);
        console.log(
          'Copie chiffrée et vérifiée, accords SMS, liens espace client et tickets de tournée compris.',
          'Sauvegardez séparément la clé',
          vault.keyPath(),
        );
        break;
      }
      case 'externaliser': {
        check(fs.realpathSync(file) !== fs.realpathSync(first), 'Sauvegarde distincte requise.');
        const bak = vault.open(first, { readOnly: true, secure: vault.encrypted(first) });
        try {
          verify(bak, mode);
          check(fingerprint(db, options) === fingerprint(bak, options), 'Sauvegarde différente.');
        } finally {
          bak.close();
        }
        console.log('Photos transférées sur disque', transfer.separate(db));
        break;
      }
      case 'sites':
        for (const { id, data } of db.prepare('SELECT id,data FROM clients ORDER BY id').iterate()) {
          const { name, city } = JSON.parse(data);
          console.log(JSON.stringify({ id, name, city }));
        }
        break;
      case 'sauvegarder':
        snapshot(db, first, mode, options);
        reportUnknown(db, options);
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
module.exports = { exclusive, fingerprint, snapshot, restore, exportSite, purge };
