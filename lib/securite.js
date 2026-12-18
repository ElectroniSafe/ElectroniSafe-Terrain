// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verify } = require('./auth');
const { json, readJson } = require('./http');
const { ensure, identifier, RequestError } = require('./validation');

const schema = `
CREATE TABLE IF NOT EXISTS user_mfa(
  id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sealed TEXT NOT NULL, lastStep INTEGER NOT NULL, recovery TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
  actor TEXT NOT NULL, action TEXT NOT NULL, resource TEXT NOT NULL, target TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_time ON audit_log(at);`;
const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const minute = 60_000;
const period = 30_000;
const codeError = 'Code incorrect ou déjà utilisé. Attendez le suivant ou utilisez un code de secours.';

function base32(bytes) {
  let bits = 0,
    value = 0,
    out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) out += digits[(value >>> (bits -= 5)) & 31];
  }
  return bits ? out + digits[(value << (5 - bits)) & 31] : out;
}

// TOTP RFC 6238, profil SHA-1 de compatibilité avec les applications d’authentification.
function totp(seed, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', seed).update(counter).digest();
  const value = mac.readUInt32BE(mac[19] & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

function checkCode(seed, code, lastStep) {
  ensure(/^\d{6}$/.test(code), 401, codeError);
  const current = Math.floor(Date.now() / period);
  let accepted = -1;
  for (const step of [current - 1, current, current + 1]) {
    const equal = timingSafeEqual(Buffer.from(totp(seed, step)), Buffer.from(code));
    if (equal && step > lastStep) accepted = step;
  }
  ensure(accepted !== -1, 401, codeError);
  return accepted;
}

function readKey(text) {
  const raw = Buffer.from(text.trim(), 'base64');
  if (raw.length !== 32 || raw.toString('base64') !== text.trim()) throw Error('Clé 2FA invalide.');
  return raw;
}

function privateKey(env, create) {
  if (env.TERRAIN_MFA_KEY && env.TERRAIN_MFA_KEY_FILE) throw Error('Deux clés définies.');
  if (env.TERRAIN_MFA_KEY) return readKey(env.TERRAIN_MFA_KEY);
  const folder = env.LOCALAPPDATA || env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  const file = env.TERRAIN_MFA_KEY_FILE || path.join(folder, 'ElectroniSafe', 'Terrain', 'totp.key');
  const root = fs.realpathSync(path.resolve(__dirname, '..'));
  if (!path.isAbsolute(file)) throw Error('Chemin absolu exigé.');
  const external = (dir) => {
    const relative = path.relative(root, dir);
    if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
      throw Error('Clé dans le projet.');
  };
  external(path.dirname(file));
  if (create) fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  external(fs.realpathSync(path.dirname(file)));
  if (create && !fs.existsSync(file)) {
    fs.writeFileSync(file, randomBytes(32).toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
  }
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 128 || (process.platform !== 'win32' && stat.mode & 0o077))
    throw Error('Fichier de clé invalide.');
  return readKey(fs.readFileSync(file, 'utf8'));
}

function seal(seed, key, id) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from('terrain-mfa-v1:' + id));
  const ciphertext = Buffer.concat([cipher.update(seed), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64');
}

function openSeed(sealed, key, id) {
  const buf = Buffer.from(sealed, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  cipher.setAAD(Buffer.from('terrain-mfa-v1:' + id));
  cipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]);
}

function normalize(code) {
  ensure(typeof code === 'string' && code.length <= 64, 401, codeError);
  return code.replace(/[\s-]/g, '').toUpperCase();
}
const digest = (id, code) =>
  createHash('sha256')
    .update('terrain-recovery:' + id + ':' + code)
    .digest('hex');
function recoveryCodes(id) {
  const codes = Array.from({ length: 8 }, () =>
    randomBytes(12).toString('hex').toUpperCase().match(/.{4}/g).join('-'),
  );
  return { codes, hashes: JSON.stringify(codes.map((code) => digest(id, normalize(code)))) };
}

function security({ database, auth, demo, signedIn, env = process.env }) {
  const { db } = database;
  db.exec(schema);
  const retention = Number(env.TERRAIN_AUDIT_DAYS || 185);
  if (!Number.isInteger(retention) || retention < 1 || retention > 3650)
    throw Error('TERRAIN_AUDIT_DAYS doit être compris entre 1 et 3650.');
  const pending = new Map();
  const active = (id) => db.prepare('SELECT * FROM user_mfa WHERE id=?').get(id);
  const trimAudit = () =>
    db.prepare('DELETE FROM audit_log WHERE at < ?').run(Date.now() - retention * 86400000);
  trimAudit();

  // Aucun corps de requête dans les traces. Le nom est résolu lors de la consultation.
  function log(actor, action, resource, id) {
    trimAudit();
    db.prepare('INSERT INTO audit_log(at,actor,action,resource,target) VALUES (?,?,?,?,?)').run(
      Date.now(),
      identifier(actor.id),
      identifier(action),
      identifier(resource),
      identifier(id),
    );
  }

  function journal(req, user) {
    ensure(user.role === 'admin', 403, 'Journal réservé au responsable.');
    const url = new URL(req.url, 'http://localhost');
    const before = Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER);
    ensure(Number.isSafeInteger(before) && before > 0, 400, 'Page invalide.');
    trimAudit();
    const records = db
      .prepare(
        `SELECT a.*,json_extract(u.data,'$.name') AS name FROM audit_log a
   LEFT JOIN users u ON u.id=a.actor WHERE a.id<? ORDER BY a.id DESC LIMIT 21`,
      )
      .all(before);
    const items = records.slice(0, 20);
    return { items, next: records.length > 20 ? items.at(-1).id : null, retention };
  }

  function checkFactor(record, raw) {
    const code = normalize(raw);
    if (/^[0-9A-F]{24}$/.test(code)) {
      const remaining = JSON.parse(record.recovery);
      const entered = digest(record.id, code);
      const kept = remaining.filter((value) => !timingSafeEqual(Buffer.from(value), Buffer.from(entered)));
      ensure(kept.length === remaining.length - 1, 401, codeError);
      db.prepare('UPDATE user_mfa SET recovery=? WHERE id=?').run(JSON.stringify(kept), record.id);
      log({ id: record.id }, 'recovery', 'users', record.id);
      return;
    }
    let secret;
    try {
      secret = openSeed(record.sealed, privateKey(env, false), record.id);
    } catch {
      throw new RequestError(
        503,
        'Clé 2FA inaccessible. Utilisez un code de secours ou contactez le responsable.',
      );
    }
    const accepted = checkCode(secret, code, record.lastStep);
    db.prepare('UPDATE user_mfa SET lastStep=? WHERE id=?').run(accepted, record.id);
  }

  // Appel après vérification du mot de passe, dans la transaction créant la session.
  function login(id, code) {
    const record = active(id);
    if (record) {
      ensure(code, 401, 'Saisissez aussi le code de double authentification ou un code de secours.');
      checkFactor(record, code);
    }
    log({ id }, 'login', 'users', id);
  }

  function begin(id, hash) {
    ensure(!active(id), 409, 'Double authentification déjà activée.');
    const secret = randomBytes(20);
    const token = randomBytes(24).toString('base64url');
    let sealed;
    try {
      const allowCreate = !db.prepare('SELECT 1 FROM user_mfa LIMIT 1').get();
      const key = privateKey(env, allowCreate);
      // Ne jamais accepter une autre clé si un compte est déjà protégé.
      const first = db.prepare('SELECT id,sealed FROM user_mfa LIMIT 1').get();
      if (first) openSeed(first.sealed, key, first.id);
      sealed = seal(secret, key, id);
    } catch {
      throw new RequestError(
        503,
        'Activation impossible. Vérifiez la clé serveur et les permissions du fichier de clé.',
      );
    }
    for (const [uid, p] of pending) if (p.until < Date.now()) pending.delete(uid);
    pending.set(id, { token, hash, sealed, until: Date.now() + 10 * minute });
    return { secret: base32(secret), token };
  }

  function enable(id, account, body) {
    const draft = pending.get(id);
    ensure(
      !active(id) &&
        draft &&
        draft.until > Date.now() &&
        draft.hash === account.hash &&
        draft.token === body.token,
      409,
      'Activation expirée ou modifiée. Recommencez depuis les paramètres.',
    );
    let secret;
    try {
      secret = openSeed(draft.sealed, privateKey(env, false), id);
    } catch {
      throw new RequestError(503, 'Clé serveur indisponible. Recommencez après restauration de la clé.');
    }
    const step = checkCode(secret, normalize(body.code), -1);
    const { codes, hashes } = recoveryCodes(id);
    db.prepare('INSERT INTO user_mfa(id,sealed,lastStep,recovery) VALUES(?,?,?,?)').run(
      id,
      draft.sealed,
      step,
      hashes,
    );
    pending.delete(id);
    return { codes };
  }

  function change(kind, user, account, body) {
    if (kind === 'enable') return enable(user.id, account, body);
    const record = active(user.id);
    ensure(record, 409, 'Double authentification non activée.');
    checkFactor(record, body.code);
    if (kind === 'disable') {
      db.prepare('DELETE FROM user_mfa WHERE id=?').run(user.id);
      return { ok: true };
    }
    const { codes, hashes } = recoveryCodes(user.id);
    db.prepare('UPDATE user_mfa SET recovery=? WHERE id=?').run(hashes, user.id);
    return { codes };
  }

  async function route(req, res, pathname) {
    const user = signedIn(req);
    if (req.method === 'GET' && pathname === '/api/security/audit') return json(res, journal(req, user));
    ensure(!demo, 404, 'Double authentification indisponible en démonstration.');
    const kind = pathname.slice('/api/security/'.length);
    if (req.method === 'GET' && kind === 'status') {
      const record = active(user.id);
      return json(res, { enabled: !!record, remaining: record ? JSON.parse(record.recovery).length : 0 });
    }
    ensure(
      req.method === 'POST' && ['begin', 'enable', 'renew', 'disable'].includes(kind),
      404,
      'Opération inconnue.',
    );
    const body = await readJson(req, 4096);
    auth.beginAttempt(req, user.email);
    const account = database.credentials(user.email);
    if (kind !== 'enable') await verify(body.password, account?.hash, 'Mot de passe actuel incorrect.');
    const result = database.atomic(() => {
      const current = signedIn(req);
      ensure(
        current.id === user.id &&
          current.email === user.email &&
          database.credentials(user.email)?.hash === account?.hash,
        409,
        'Compte modifié. Reconnectez-vous.',
      );
      if (kind === 'begin') return begin(user.id, account.hash);
      const response = change(kind, user, account, body);
      database.revoke(user.id);
      auth.replace(req, res, user.id);
      log(user, 'mfa-' + kind, 'users', user.id);
      return response;
    });
    // Une préparation ne remet pas à zéro le compteur des codes invalides.
    if (kind !== 'begin') auth.success(user.email);
    json(res, result);
  }

  return { login, log, route };
}

module.exports = { security, totp };
