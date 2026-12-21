// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const v = require('./validation');
const { ensure } = v;
const { json, readJson } = require('./http');
const { site } = require('./perimetre');
const { decode } = require('./photos');
const { randomUUID } = require('node:crypto');
const denied = 'Plan de site indisponible ou non autorisé.';
const stale = 'Ce plan a changé. Rechargez-le avant de continuer.';

function schema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS site_plans(
   siteId TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
   rev TEXT NOT NULL, jpeg BLOB NOT NULL, points TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS plan_access(
   siteId TEXT NOT NULL REFERENCES site_plans(siteId) ON DELETE CASCADE,
   userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   PRIMARY KEY(siteId,userId)
 );
 CREATE INDEX IF NOT EXISTS plans_user ON plan_access(userId);
 CREATE TRIGGER IF NOT EXISTS plans_archive AFTER UPDATE OF data ON clients
 WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL
 BEGIN DELETE FROM site_plans WHERE siteId=NEW.id; END;
 CREATE TRIGGER IF NOT EXISTS plans_inactive AFTER UPDATE OF data ON users
 WHEN coalesce(json_extract(NEW.data,'$.active'),0)<>1 OR json_extract(NEW.data,'$.role')<>'tech'
 BEGIN DELETE FROM plan_access WHERE userId=NEW.id; END;`);
}
// Un JPEG redimensionné, sans segment de métadonnées ni contenu actif. Le
// serveur contrôle aussi les dimensions indépendamment du navigateur.
function image(source) {
  const jpeg = decode(source);
  ensure(jpeg.length <= 1500 * 1024, 413, 'Plan trop lourd. Limite de 1 500 Kio.');
  let offset = 2,
    frames = 0;
  while (offset + 4 <= jpeg.length) {
    const marker = jpeg[offset + 1];
    if (marker === 0xda) break;
    const size = jpeg.readUInt16BE(offset + 2);
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      const height = jpeg.readUInt16BE(offset + 5),
        width = jpeg.readUInt16BE(offset + 7);
      ensure(
        ++frames === 1 && height > 0 && width > 0 && height <= 2048 && width <= 2048,
        400,
        'Plan limité à 2 048 pixels par côté.',
      );
    }
    offset += size + 2;
  }
  ensure(frames === 1, 400, 'Image invalide.');
  return jpeg;
}
function actor(store, me) {
  const user = me?.id && store.get('users', me.id);
  ensure(user?.active && ['admin', 'tech'].includes(user.role), 403, denied);
  return user;
}
function allowed(store, user, id) {
  const current = store.get('clients', id);
  return (
    current &&
    !current.archivedOn &&
    (user.role === 'admin' ||
      (store.db.prepare('SELECT 1 FROM plan_access WHERE siteId=? AND userId=?').get(id, user.id) &&
        site(store, user, id)))
  );
}
function visible(store, user) {
  const rows =
    user.role === 'admin'
      ? store.db.prepare('SELECT siteId FROM site_plans').all()
      : store.db.prepare('SELECT siteId FROM plan_access WHERE userId=?').all(user.id);
  return rows.filter((r) => allowed(store, user, r.siteId)).map((r) => r.siteId);
}
function available(store, id) {
  return new Set(
    store
      .where('SELECT * FROM equipment WHERE clientId=?', id)
      .filter((e) => !e.retiredOn && !e.archivedOn)
      .map((e) => e.id),
  );
}
function metadata(store, user, id) {
  ensure(allowed(store, user, id), 403, denied);
  const plan = store.db.prepare('SELECT rev,points FROM site_plans WHERE siteId=?').get(id);
  const items = available(store, id);
  const result = {
    rev: plan?.rev || '',
    points: plan ? JSON.parse(plan.points).filter((p) => items.has(p.equipmentId)) : [],
  };
  if (user.role === 'admin')
    result.grants = store.db
      .prepare('SELECT userId FROM plan_access WHERE siteId=?')
      .all(id)
      .map((r) => r.userId);
  return result;
}
function modify(store, user, id, method, part, body, security) {
  ensure(user.role === 'admin' && allowed(store, user, id), 403, denied);
  const db = store.db;
  const old = db.prepare('SELECT rev FROM site_plans WHERE siteId=?').get(id);
  ensure(body.rev === (old?.rev || ''), 409, stale);
  const rev = randomUUID();
  if (method === 'DELETE') {
    ensure(!part && old, 404, denied);
    db.prepare('DELETE FROM site_plans WHERE siteId=?').run(id);
    security.log(user, 'plan-site', 'clients', id);
    return { ok: true };
  }
  if (!part) {
    const jpeg = image(body.image);
    // Une nouvelle image impose de replacer le matériel et reconfirmer les accès.
    if (old) db.prepare('DELETE FROM site_plans WHERE siteId=?').run(id);
    db.prepare('INSERT INTO site_plans(siteId,rev,jpeg,points) VALUES(?,?,?,?)').run(id, rev, jpeg, '[]');
  } else {
    ensure(old, 404, denied);
    if (part === 'points') {
      ensure(Array.isArray(body.points) && body.points.length <= 500, 400, 'Limite de 500 repères par plan.');
      const devices = available(store, id);
      const points = body.points.map((raw) => {
        const { equipmentId, x, y } = v.object(raw);
        ensure(devices.delete(v.identifier(equipmentId)), 400, 'Matériel en double ou absent du site.');
        return { equipmentId, x: v.number(x, 0, 10000, 'Abscisse'), y: v.number(y, 0, 10000, 'Ordonnée') };
      });
      db.prepare('UPDATE site_plans SET points=?,rev=? WHERE siteId=?').run(JSON.stringify(points), rev, id);
    } else {
      const uid = v.identifier(body.userId);
      const target = store.get('users', uid);
      ensure(target?.role === 'tech' && typeof body.granted === 'boolean', 400, 'Choisissez un technicien.');
      if (body.granted) {
        ensure(target.active, 400, 'Compte inactif.');
        db.prepare('INSERT OR IGNORE INTO plan_access(siteId,userId) VALUES(?,?)').run(id, uid);
      } else db.prepare('DELETE FROM plan_access WHERE siteId=? AND userId=?').run(id, uid);
      db.prepare('UPDATE site_plans SET rev=? WHERE siteId=?').run(rev, id);
      security.log(user, body.granted ? 'plan-autorise' : 'plan-retire', 'users', uid);
    }
  }
  security.log(user, part === 'acces' ? 'plan-acces' : 'plan-site', 'clients', id);
  return { ok: true, rev };
}
function service({ database, signedIn, security }) {
  schema(database.db);
  return async function route(req, res, path) {
    const before = actor(database, signedIn(req));
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method === 'GET' && path === '/api/plans/liste')
      return json(res, { sites: visible(database, before) });
    const match = /^\/api\/plans\/site\/([A-Za-z0-9_-]{1,80})(?:\/(points|acces|image))?$/.exec(path);
    ensure(match, 404, denied);
    const [, id, part] = match;
    if (req.method === 'GET') {
      if (!part) return json(res, metadata(database, before, id));
      ensure(part === 'image' && allowed(database, before, id), 403, denied);
      const file = database.db.prepare('SELECT rev,jpeg FROM site_plans WHERE siteId=?').get(id);
      ensure(file, 404, denied);
      const rev = new URLSearchParams(req.url?.split('?')[1]).get('rev');
      ensure(!rev || file.rev === rev, 409, stale);
      security.log(before, 'plan-vu', 'clients', id);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(Buffer.from(file.jpeg));
    }
    ensure(before.role === 'admin', 403, denied);
    ensure(['PUT', 'DELETE'].includes(req.method) && part !== 'image', 405, 'Méthode non autorisée.');
    const body = v.object(await readJson(req, part ? 96 * 1024 : 2200 * 1024));
    const result = database.atomic(() => {
      const current = actor(database, signedIn(req));
      ensure(current.id === before.id, 403, denied);
      return modify(database, current, id, req.method, part, body, security);
    });
    return json(res, result);
  };
}
module.exports = { service, image };
