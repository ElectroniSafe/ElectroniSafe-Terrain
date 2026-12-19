// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const derive = require('node:util').promisify(scrypt);
const { ensure } = require('./validation');
const { clientAddress } = require('./http');

const sessionSeconds = 12 * 60 * 60;
const random = () => randomBytes(32).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const dummy = 's1.' + random() + '.' + random();
let running = 0;

// Paramètres s1 figés pour garantir la lecture des empreintes existantes.
// Deux dérivations simultanées au plus pour borner la mémoire consommée.
async function key(password, salt) {
  ensure(running < 2, 429, 'Authentification occupée, réessayez dans quelques secondes.');
  running++;
  try {
    return await derive(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
  } finally {
    running--;
  }
}

async function hashPassword(password) {
  ensure(
    typeof password === 'string' && password.trim().length >= 12 && password.length <= 256,
    400,
    'Choisissez un mot de passe de 12 à 256 caractères.',
  );
  const salt = random();
  return 's1.' + salt + '.' + (await key(password, salt)).toString('base64url');
}

async function verify(password, hash, message = 'Identifiants incorrects.') {
  ensure(typeof password === 'string' && password.length <= 256, 401, message);
  const [scheme, salt, expected] = (hash || dummy).split('.');
  const actual = await key(password, salt);
  ensure(
    scheme === 's1' && timingSafeEqual(actual, Buffer.from(expected, 'base64url')) && hash,
    401,
    message,
  );
}

function sessions(db, demo, secure, hosted = false) {
  const name =
    (secure ? '__Host-' : '') + (demo ? 'terrain_demo' : hosted ? 'terrain_heberge' : 'terrain_session');
  const flags = '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '');
  const attempts = new Map();

  function limit(identity, maximum) {
    const now = Date.now();
    for (const [k, v] of attempts) if (v.reset <= now) attempts.delete(k);
    const counter = attempts.get(identity) || { reset: now + 15 * 60 * 1000, count: 0 };
    // Mémoire bornée : au-delà, aucune nouvelle identité n'est suivie pendant la fenêtre.
    ensure(
      counter.count < maximum && (attempts.has(identity) || attempts.size < 10000),
      429,
      'Trop de tentatives. Réessayez dans 15 minutes.',
    );
    counter.count++;
    attempts.set(identity, counter);
  }

  function token(req) {
    const prefix = name + '=';
    const item = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(prefix));
    return item && digest(item.slice(prefix.length));
  }

  function current(req) {
    const id = token(req);
    return (
      id && db.prepare('SELECT userId FROM sessions WHERE id=? AND expires>?').get(id, Date.now())?.userId
    );
  }

  function replace(req, res, userId) {
    const previous = token(req);
    db.prepare('DELETE FROM sessions WHERE id=? OR expires<=?').run(previous || '', Date.now());
    if (!userId) {
      res.setHeader('Set-Cookie', name + '=; Max-Age=0' + flags);
      return;
    }
    const value = random();
    db.prepare('INSERT INTO sessions(id, userId, expires) VALUES(?, ?, ?)').run(
      digest(value),
      userId,
      Date.now() + sessionSeconds * 1000,
    );
    res.setHeader('Set-Cookie', name + '=' + value + '; Max-Age=' + sessionSeconds + flags);
  }

  function beginAttempt(req, email) {
    limit('ip:' + clientAddress(req, secure), 75);
    limit('email:' + digest(email), 8);
  }

  function success(email) {
    attempts.delete('email:' + digest(email));
  }

  return { current, replace, beginAttempt, success };
}

module.exports = { hashPassword, verify, sessions };
