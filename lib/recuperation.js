// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const { ensure, email } = require('./validation');
const { readJson, json, clientAddress } = require('./http');
const { hashPassword } = require('./auth');
const { address } = require('./rapports');
const hash = (s) => createHash('sha256').update(s).digest('hex');
const message = 'Si un compte actif correspond à cette adresse, un courriel vous sera envoyé.';
const invalid = 'Lien ou code non valide. Demandez un nouveau courriel.';
const duration = 30 * 60000;

function service({ database, security, mail, publicOrigin, clock = Date.now }) {
  const { db } = database;
  const limits = new Map();
  function limit(key, max) {
    const at = clock();
    for (const [id, value] of limits) if (value.until <= at) limits.delete(id);
    const item = limits.get(key) || { until: at + 15 * 60000, n: 0 };
    if (item.n >= max || limits.size >= 5000) return false;
    item.n++;
    limits.set(key, item);
    return true;
  }
  function audit(action, id) {
    security.log({ id: 'recuperation' }, action, 'users', id);
  }
  function issue(user, origin) {
    const id = randomUUID(),
      code = String(randomInt(1e12)).padStart(12, '0');
    db.prepare(
      'INSERT OR REPLACE INTO password_resets(userId,request,proof,expires,tries) VALUES(?,?,?,?,0)',
    ).run(user.id, id, hash(id + ':' + code), clock() + duration);
    audit('reset-demande', user.id);
    // La référence du formulaire est publique. Le code n'apparaît jamais dans le lien.
    const link = new URL('/', origin);
    link.searchParams.set('recuperation', id);
    return { id, code, link: link.href };
  }
  async function deliver(user, origin, welcome = false) {
    ensure(mail && user.active && address(user.email), 409, 'Envoi indisponible.');
    const { id, code, link } = database.atomic(() => issue(user, origin));
    try {
      const result = await mail.transport.sendMail({
        from: { name: 'ElectroniSafe Terrain', address: mail.from },
        to: { address: user.email },
        subject: welcome ? 'Bienvenue sur ElectroniSafe Terrain' : 'Définir votre mot de passe Terrain',
        text: [
          welcome
            ? 'Votre espace Terrain est prêt. Définissez votre mot de passe pour votre première connexion.'
            : 'Une demande de changement de mot de passe a été reçue.',
          link,
          'Code personnel à saisir dans le formulaire : ' + code,
          'Ce lien et ce code sont utilisables une fois pendant 30 minutes. Ne les communiquez à personne.',
          'Si vous n’êtes pas à l’origine de cette demande, ignorez ce courriel.',
        ].join('\n\n'),
      });
      if (result?.rejected?.length || result?.accepted?.length === 0) throw Error();
    } catch {
      db.prepare('DELETE FROM password_resets WHERE request=?').run(id);
      audit('reset-echec', user.id);
      throw Error('Envoi du courriel impossible.');
    }
  }
  async function reset(body) {
    const { id, code, password } = body;
    ensure(
      typeof id === 'string' && id.length === 36 && typeof code === 'string' && code.length <= 32,
      400,
      invalid,
    );
    const get = () =>
      db.prepare('SELECT * FROM password_resets WHERE request=? AND expires>? AND tries<5').get(id, clock());
    const row = get();
    ensure(row, 400, invalid);
    if (!timingSafeEqual(Buffer.from(row.proof), Buffer.from(hash(id + ':' + code.trim())))) {
      db.prepare('UPDATE password_resets SET tries=tries+1 WHERE request=?').run(id);
      audit('reset-code-refuse', row.userId);
      ensure(false, 400, invalid);
    }
    const next = await hashPassword(password);
    database.atomic(() => {
      const fresh = get(),
        user = database.get('users', row.userId);
      ensure(fresh?.proof === row.proof && user?.active, 400, invalid);
      database.update('users', user.id, user);
      database.assignPassword(user.id, next);
      audit('reset-termine', user.id);
    });
  }
  const pending = new Set();
  async function route(req, res, path) {
    ensure(mail, 404, 'Récupération indisponible.');
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const body = await readJson(req, 4096);
    db.prepare('DELETE FROM password_resets WHERE expires<=?').run(clock());
    const ip = clientAddress(req, !!publicOrigin);
    if (path === '/api/reset') {
      ensure(limit('validation:' + ip, 60), 429, 'Réessayez plus tard.');
      await reset(body);
      return json(res, { ok: true });
    }
    let who;
    try {
      who = email(body.email);
    } catch {
      who = '';
    }
    const delay = pause(180);
    if (limit('demande:' + ip, 60) && limit('boite:' + hash(who), 3) && pending.size < 20) {
      const account = database.credentials(who);
      const user = account && database.get('users', account.id);
      if (user?.active && address(user.email)) {
        const origin = publicOrigin || new URL('http://127.0.0.1:' + req.socket.localPort);
        const task = deliver(user, origin)
          .catch(() => {})
          .finally(() => pending.delete(task));
        pending.add(task);
      }
    }
    await delay;
    return json(res, { message });
  }
  return { route, deliver, stop: () => (pending.size ? Promise.allSettled(pending) : null) };
}
module.exports = { service };
