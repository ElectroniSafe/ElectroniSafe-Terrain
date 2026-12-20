// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID } = require('node:crypto');
const { readJson, json } = require('./http');
const { decode } = require('./photos');
const rights = require('./droits');
const { ensure, identifier } = require('./validation');
const { ink } = require('../public/marque');
const setting = 'report.brand';
const used = `NOT EXISTS (SELECT 1 FROM jobs WHERE json_extract(data,'$.snapshot.brand.logoId')=report_logos.id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE key='report.brand' AND json_extract(value,'$.brand.logoId')=report_logos.id)`;
const schema = `
CREATE TABLE IF NOT EXISTS report_logos(id TEXT PRIMARY KEY, jpeg TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS release_report_logo AFTER DELETE ON jobs
WHEN json_extract(OLD.data,'$.snapshot.brand.logoId') IS NOT NULL BEGIN
 DELETE FROM report_logos WHERE id=json_extract(OLD.data,'$.snapshot.brand.logoId') AND ${used};
END;`;
function read(s) {
  return JSON.parse(s.setting(setting) || '{"version":0}');
}
function snapshot(s) {
  return read(s).brand;
}
function logo(db, brand) {
  if (!brand?.logoId) return null;
  const row = db.prepare('SELECT jpeg FROM report_logos WHERE id=?').get(brand.logoId);
  ensure(row, 409, 'Logo archivé indisponible. Vérifiez la sauvegarde du rapport.');
  return Buffer.from(row.jpeg, 'base64');
}
function validate(source) {
  const invalid = 'Logo JPEG invalide. Réimportez le fichier d’origine.';
  const prefix = 'data:image/jpeg;base64,';
  ensure(typeof source === 'string' && source.startsWith(prefix), 400, invalid);
  const encoded = source.slice(prefix.length);
  ensure(encoded.length <= 240 * 1024, 413, 'Logo trop volumineux. Limite de 180 Kio.');
  ensure(Buffer.from(encoded, 'base64').toString('base64') === encoded, 400, invalid);
  const bytes = decode(source);
  // Le navigateur réencode en JPEG séquentiel. Écarter les autres formats, les
  // miniatures et les métadonnées, y compris les segments après le premier scan.
  const parts = [bytes.subarray(0, 2)];
  let p = 2,
    components = 0,
    quantization = false,
    huffman = false;
  while (p + 4 <= bytes.length) {
    const marker = bytes[p + 1],
      size = bytes.readUInt16BE(p + 2),
      end = p + 2 + size;
    ensure(bytes[p] === 255 && size >= 2 && end <= bytes.length, 400, invalid);
    if (marker === 0xc0) {
      ensure(!components && size >= 11 && bytes[p + 4] === 8, 400, invalid);
      components = bytes[p + 9];
      ensure([1, 3].includes(components) && size === 8 + 3 * components, 400, invalid);
      const width = bytes.readUInt16BE(p + 7),
        height = bytes.readUInt16BE(p + 5);
      ensure(
        width > 0 && height > 0 && width <= 720 && height <= 240,
        400,
        'Logo limité à 720 × 240 pixels.',
      );
    } else if (marker === 0xdb) {
      ensure(size >= 67, 400, invalid);
      quantization = true;
    } else if (marker === 0xc4) {
      ensure(size >= 20, 400, invalid);
      huffman = true;
    } else if (marker === 0xda) {
      ensure(
        components &&
          quantization &&
          huffman &&
          size === 6 + components * 2 &&
          bytes[p + 4] === components &&
          end + 2 < bytes.length,
        400,
        invalid,
      );
      for (let i = end; i < bytes.length - 2; i++) {
        if (bytes[i] !== 255) continue;
        const c = bytes[++i];
        ensure(c === 0 || (c >= 0xd0 && c <= 0xd7), 400, invalid);
      }
      parts.push(bytes.subarray(p));
      return Buffer.concat(parts).toString('base64');
    } else ensure(marker === 0xe0 || (marker === 0xdd && size === 4), 400, invalid);
    if (marker !== 0xe0) parts.push(bytes.subarray(p, end));
    p = end;
  }
  ensure(false, 400, invalid);
}
function service({ database: s, signedIn, security }) {
  const { db } = s;
  db.exec(schema);
  function view() {
    const { brand, version } = read(s);
    return { version, custom: !!brand, color: brand?.color || '#10b981', logo: !!brand?.logoId };
  }
  function admin(user) {
    ensure(user.role === 'admin', 403, 'Accès réservé au responsable.');
  }
  function save(actor, body) {
    const current = read(s);
    ensure(body.version === current.version, 409, 'Personnalisation modifiée. Rouvrez les réglages.');
    const next = { version: current.version + 1 };
    const old = current.brand?.logoId;
    if (body.reset !== true) {
      ensure(
        typeof body.color === 'string' && /^#[a-fA-F0-9]{6}$/.test(body.color),
        400,
        'Choisissez une couleur valide.',
      );
      const color = body.color.toLowerCase();
      const brand = { color, ink: ink(color) };
      if (body.logo === undefined && old) brand.logoId = old;
      if (body.logo != null) {
        const jpeg = validate(body.logo);
        const existing = db.prepare('SELECT id FROM report_logos WHERE jpeg=? LIMIT 1').get(jpeg);
        brand.logoId = existing?.id || randomUUID();
        if (!existing) db.prepare('INSERT INTO report_logos(id,jpeg) VALUES(?,?)').run(brand.logoId, jpeg);
      }
      next.brand = brand;
    }
    s.set(setting, JSON.stringify(next));
    if (old && old !== next.brand?.logoId)
      db.prepare('DELETE FROM report_logos WHERE id=? AND ' + used).run(old);
    security.log(actor, 'marque-rapport', 'marque', 'rapports');
    return view();
  }
  return async function route(req, res, path) {
    const actor = signedIn(req);
    const action = path.slice('/api/marque/'.length);
    if (action.startsWith('logo/')) {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      const id = identifier(action.slice('logo/'.length));
      let brand;
      if (id === 'current') {
        admin(actor);
        brand = snapshot(s);
      } else {
        const job = s.get('jobs', id);
        const site = job && s.get('clients', job.clientId);
        ensure(job?.status === 'done', 404, 'Rapport introuvable.');
        ensure(
          actor.active !== false &&
            (actor.role === 'admin' || (site && !site.archivedOn && !job.archivedOn)) &&
            rights.canReadJob(s, actor, job),
          403,
          'Accès refusé.',
        );
        brand = job.snapshot?.brand;
      }
      const bytes = logo(db, brand);
      ensure(bytes, 404, 'Logo introuvable.');
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'no-store',
        'Content-Length': bytes.length,
      });
      return res.end(bytes);
    }
    admin(actor);
    if (action === 'state') {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      return json(res, view());
    }
    ensure(action === 'save', 404, 'Commande inconnue.');
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const body = await readJson(req, 260 * 1024);
    const user = signedIn(req);
    admin(user);
    ensure(actor.id === user.id, 403, 'Session modifiée.');
    return json(
      res,
      s.atomic(() => save(user, body)),
    );
  };
}
module.exports = { service, snapshot, logo };
