// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { readJson, json } = require('./http');
const { ensure, identifier, day } = require('./validation');
const { randomUUID } = require('node:crypto');
const today = () => require('./business').today();
const setting = (id) => 'mission.externe.' + id;
const limit = (s, id) => JSON.parse(s.setting(setting(id)) || 'null');
function allowed(s, user, date = today()) {
  if (!user?.active) return false;
  if (user.role === 'admin') return true;
  const range = limit(s, user.id);
  return !range || (date >= range.from && date <= range.to);
}
function cap(s, id, rights) {
  if (!limit(s, id)) return rights;
  const r = { ...rights };
  for (const f of Object.keys(r)) if (typeof r[f] === 'boolean') r[f] = false;
  r.voir_sites = 'ouverts';
  r.voir_historique_site = 'miens';
  return r;
}
function init(s) {
  s.db.exec(`CREATE TABLE IF NOT EXISTS service_hours(
 id TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day TEXT NOT NULL,start INTEGER NOT NULL,end INTEGER,pause INTEGER,paused INTEGER NOT NULL DEFAULT 0);
 CREATE UNIQUE INDEX IF NOT EXISTS service_running ON service_hours(userId) WHERE end IS NULL;
 CREATE INDEX IF NOT EXISTS service_day ON service_hours(day);
 CREATE TRIGGER IF NOT EXISTS external_end AFTER DELETE ON users BEGIN
 DELETE FROM settings WHERE key='mission.externe.'||OLD.id; END;`);
}
function restrict(s, b) {
  const worker = s.get('users', identifier(b.id));
  ensure(worker?.role === 'tech', 403, 'Choisissez un compte technicien.');
  if (b.clear === true) {
    ensure(limit(s, b.id), 409, 'Pas de limitation active.');
    s.db.prepare('DELETE FROM settings WHERE key=?').run(setting(b.id));
  } else {
    const from = day(b.from, true),
      to = day(b.to, true);
    ensure(to >= from && to >= today(), 400, 'Période de mission invalide.');
    ensure(
      !s.db
        .prepare(
          "SELECT 1 FROM jobs WHERE userId=? AND json_extract(data,'$.status')<>'done' AND day NOT BETWEEN ? AND ?",
        )
        .get(b.id, from, to),
      409,
      'Réattribuez les visites hors de cette période.',
    );
    s.set(setting(b.id), JSON.stringify({ from, to }));
  }
  s.revoke(b.id);
}
function punch(s, actor, verb, time = Date.now()) {
  const { db } = s;
  const row = db.prepare('SELECT * FROM service_hours WHERE userId=? AND end IS NULL').get(actor.id);
  if (verb === 'start') {
    ensure(!row, 409, 'Service déjà commencé.');
    db.prepare('INSERT INTO service_hours(id,userId,day,start) VALUES(?,?,?,?)').run(
      randomUUID(),
      actor.id,
      today(),
      time,
    );
    return;
  }
  ensure(row && time >= (row.pause ?? row.start), 409, 'Aucun service en cours.');
  if (verb === 'pause' && !row.pause)
    db.prepare('UPDATE service_hours SET pause=? WHERE id=?').run(time, row.id);
  else if (verb === 'resume' && row.pause)
    db.prepare('UPDATE service_hours SET pause=NULL,paused=paused+? WHERE id=?').run(
      time - row.pause,
      row.id,
    );
  else if (verb === 'finish')
    db.prepare('UPDATE service_hours SET end=?,pause=NULL,paused=paused+? WHERE id=?').run(
      time,
      row.pause ? time - row.pause : 0,
      row.id,
    );
  else ensure(false, 409, 'État du pointage modifié.');
}
function view(s, actor, date) {
  const admin = actor.role === 'admin';
  const rows = s.db
    .prepare(
      `SELECT * FROM service_hours WHERE (day=? OR end IS NULL) AND (?=1 OR userId=?) ORDER BY start DESC`,
    )
    .all(date, +admin, actor.id);
  const jobs = s.where(
    'SELECT * FROM jobs WHERE day=? AND userId IS NOT NULL AND (?=1 OR userId=?)',
    date,
    +admin,
    actor.id,
  );
  const users = admin ? s.list('users') : [actor];
  return {
    now: Date.now(),
    rows,
    people: users.map((u) => {
      const assigned = jobs.filter((j) => j.userId === u.id);
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        range: limit(s, u.id),
        scheduled: assigned.reduce((n, j) => n + j.duration, 0),
        timed: assigned.reduce((n, j) => n + (j.timer?.elapsedMs || 0), 0),
      };
    }),
  };
}
function service({ database: s, signedIn, security }) {
  init(s);
  return async (req, res, path) => {
    const actor = signedIn(req);
    if (req.method === 'GET') return json(res, view(s, actor, day(path.slice('/api/equipe/'.length), true)));
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const verb = path.slice('/api/equipe/'.length);
    const b = await readJson(req);
    const user = signedIn(req);
    ensure(actor.id === user.id && allowed(s, user), 403, 'Accès refusé.');
    s.atomic(() => {
      if (verb === 'limit') {
        ensure(user.role === 'admin', 403, 'Réservé au responsable.');
        restrict(s, b);
        security.log(user, b.clear ? 'mission-levee' : 'mission-limite', 'users', b.id);
      } else {
        ensure(['start', 'pause', 'resume', 'finish'].includes(verb), 404, 'Commande inconnue.');
        punch(s, user, verb);
        security.log(user, 'service-' + verb, 'users', user.id);
      }
    });
    return json(res, { ok: true });
  };
}
module.exports = { service, cap, allowed, limit, init, view, punch, restrict };
