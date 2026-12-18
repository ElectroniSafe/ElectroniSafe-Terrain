// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, hkdfSync, createCipheriv, createDecipheriv } = require('node:crypto');
const active = new WeakMap();
const defaultKey = () =>
  path.join(
    process.env.LOCALAPPDATA || process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'),
    'ElectroniSafe',
    'Terrain',
    'stockage.key',
  );
function keyPath() {
  return path.resolve(process.env.TERRAIN_DB_KEY_FILE || defaultKey());
}
function generateKey(file) {
  file = path.resolve(file);
  if (
    !file.endsWith('.key') ||
    file.toLowerCase().startsWith(path.resolve(__dirname, '..').toLowerCase() + path.sep)
  )
    throw Error('Choisissez un fichier .key hors du logiciel.');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, randomBytes(32).toString('base64'), { flag: 'wx', mode: 0o600 });
}
function keyBytes() {
  const s = fs.readFileSync(keyPath(), 'utf8').trim();
  const key = Buffer.from(s, 'base64');
  if (key.length !== 32 || s !== key.toString('base64')) throw Error('Clé de stockage invalide.');
  return key;
}
function encrypted(file) {
  const f = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(16);
    const n = fs.readSync(f, header, 0, 16, 0);
    return n > 0 && header.toString('ascii') !== 'SQLite format 3\0';
  } finally {
    fs.closeSync(f);
  }
}
// Le lanceur protège par défaut les créations de production. Une installation
// historique est reconnue en lecture seule sur son en-tête, jamais réécrite ici.
function prepareProduction(file) {
  const existing = fs.existsSync(file) && fs.statSync(file).size > 0;
  if (existing && !encrypted(file)) {
    if (process.env.TERRAIN_DB_KEY_FILE)
      throw Error('Base non chiffrée. Convertissez une copie avec donnees.js chiffrer.');
    console.warn('Base historique non chiffrée. Migration conseillée, voir DONNEES.md.');
    return;
  }
  if (!existing && !fs.existsSync(keyPath())) {
    generateKey(keyPath());
    console.log('Sauvegardez séparément la clé de stockage située dans', keyPath());
  }
  process.env.TERRAIN_DB_KEY_FILE = keyPath();
}
function open(file, { readOnly = false, secure } = {}) {
  const disk = file !== ':memory:';
  const exists = disk && fs.existsSync(file) && fs.statSync(file).size > 0;
  const protect = secure ?? (disk && (!!process.env.TERRAIN_DB_KEY_FILE || (exists && encrypted(file))));
  let db, photoKey;
  if (protect) {
    if (exists && !encrypted(file))
      throw Error('Base en clair. Créez une copie chiffrée avant de la rouvrir avec une clé.');
    const secret = keyBytes();
    const Driver = require('better-sqlite3-multiple-ciphers');
    db = new Driver(file, { readonly: readOnly, timeout: 0 });
    try {
      db.key(secret);
      db.exec('PRAGMA temp_store=MEMORY; SELECT count(*) FROM sqlite_schema;');
      photoKey = hkdfSync('sha256', secret, Buffer.alloc(0), 'terrain.photos.v1', 32);
    } catch {
      db.close();
      throw Error('Base chiffrée inaccessible. Vérifiez le fichier de clé et la sauvegarde.');
    } finally {
      secret.fill(0);
    }
  } else {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(file, { readOnly });
  }
  active.set(db, {
    folder: disk ? path.resolve(file) + '.photos' : null,
    photoKey,
    created: [],
    removed: [],
  });
  return db;
}
function storage(db) {
  return active.get(db);
}
function photoPath(db, id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Référence photo invalide.');
  return path.join(storage(db).folder, id + '.photo');
}
function writePhoto(db, id, bytes) {
  const st = storage(db);
  if (!st?.folder) return bytes;
  fs.mkdirSync(st.folder, { recursive: true, mode: 0o700 });
  const target = photoPath(db, id);
  if (st.photoKey) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', st.photoKey, iv);
    cipher.setAAD(Buffer.from(id));
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
    bytes = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  }
  fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600, flush: true });
  st.created.push(target);
  return Buffer.alloc(0);
}
function photoBytes(db, id, jpeg) {
  if (jpeg?.length) return Buffer.from(jpeg);
  const st = storage(db);
  const bytes = fs.readFileSync(photoPath(db, id));
  if (!st.photoKey) return bytes;
  const decipher = createDecipheriv('aes-256-gcm', st.photoKey, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}
function markRemoved(db, id) {
  if (storage(db)?.folder) storage(db).removed.push(photoPath(db, id));
}
function finish(db, committed) {
  const st = storage(db);
  if (!st) return;
  // Une interruption peut laisser un fichier isolé. Ne jamais retirer l'original avant COMMIT.
  for (const file of committed ? st.removed : st.created) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      console.warn('Un fichier isolé doit être vérifié par l’administrateur.');
    }
  }
  st.created.length = 0;
  st.removed.length = 0;
}
function eraseDetached(db, id) {
  if (!storage(db).folder) return;
  if (
    db
      .prepare('SELECT 1 FROM photos WHERE id=? UNION ALL SELECT 1 FROM catalog_images WHERE id=?')
      .get(id, id)
  )
    return;
  fs.rmSync(photoPath(db, id), { force: true });
}
module.exports = {
  eraseDetached,
  open,
  storage,
  generateKey,
  encrypted,
  prepareProduction,
  writePhoto,
  photoBytes,
  markRemoved,
  finish,
  keyPath,
};
