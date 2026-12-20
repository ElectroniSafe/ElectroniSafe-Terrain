// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash, randomUUID } = require('node:crypto');
const { json, readJson } = require('./http');
const { today } = require('./business');
const v = require('./validation');
const { ensure } = v;
const stale = 'Carte ou abonnement modifié. Actualisez la liste avant de continuer.';
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const slots = ['sim', 'sim2'];
// L'ICCID complet reste dans le parc. Les rapprochements sont bornés au site.
const schema = `
CREATE TABLE IF NOT EXISTS sim_subscriptions(
 id TEXT PRIMARY KEY, clientId TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
 equipmentId TEXT NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
 slot TEXT NOT NULL CHECK(slot IN ('sim','sim2')),fingerprint TEXT NOT NULL,last4 TEXT NOT NULL,
 data TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,detachedAt TEXT,
 UNIQUE(clientId,fingerprint)
);
CREATE INDEX IF NOT EXISTS sim_on_device ON sim_subscriptions(equipmentId);
CREATE TABLE IF NOT EXISTS sim_history(
 id TEXT PRIMARY KEY,subscriptionId TEXT NOT NULL REFERENCES sim_subscriptions(id) ON DELETE CASCADE,
 at TEXT NOT NULL,action TEXT NOT NULL,data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sim_events ON sim_history(subscriptionId,at DESC);
CREATE TRIGGER IF NOT EXISTS sim_keep_latest AFTER INSERT ON sim_history BEGIN
 DELETE FROM sim_history WHERE rowid IN (SELECT rowid FROM sim_history WHERE subscriptionId=NEW.subscriptionId
 ORDER BY rowid DESC LIMIT -1 OFFSET 100);
END;
CREATE TRIGGER IF NOT EXISTS sim_archive_site AFTER UPDATE OF data ON clients
WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL BEGIN
 DELETE FROM sim_subscriptions WHERE clientId=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS sim_archive_device AFTER UPDATE OF data ON equipment
WHEN NEW.clientId IS NOT OLD.clientId OR json_extract(NEW.data,'$.archivedOn') IS NOT NULL BEGIN
 DELETE FROM sim_subscriptions WHERE equipmentId=NEW.id;
END;
${slots
  .map(
    (slot) => `
CREATE TRIGGER IF NOT EXISTS sim_detach_${slot} AFTER UPDATE OF data ON equipment
WHEN json_extract(OLD.data,'$.${slot}') IS NOT json_extract(NEW.data,'$.${slot}') OR
 json_extract(NEW.data,'$.retiredOn') IS NOT NULL BEGIN
 INSERT INTO sim_history(id,subscriptionId,at,action,data)
 SELECT lower(hex(randomblob(16))),id,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'retrait','{}'
 FROM sim_subscriptions WHERE equipmentId=NEW.id AND slot='${slot}' AND detachedAt IS NULL;
 UPDATE sim_subscriptions SET detachedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now'),version=version+1
 WHERE equipmentId=NEW.id AND slot='${slot}' AND detachedAt IS NULL;
END;`,
  )
  .join('\n')}`;
function settings(body, previous) {
  const operator = v.text(body.operator, 'Opérateur', 100, true);
  const phone = v.text(body.phone, 'Ligne téléphonique', 36).replace(/[ .()-]/g, '');
  ensure(!phone || /^\+?\d{6,20}$/.test(phone), 400, 'Numéro de ligne invalide.');
  const start = v.day(body.start, true),
    due = v.day(body.due, true);
  ensure(start <= due && start >= '1900-01-01' && due < '9900-01-01', 400, 'Période d’abonnement invalide.');
  const months = v.number(body.months, 1, 120, 'Durée en mois');
  const notice = v.number(body.notice ?? 30, 0, 180, 'Préavis');
  const price = (value) => (value == null ? null : v.number(value, 0, 100000000, 'Montant en centimes'));
  const anchor = previous?.due === due ? previous.anchor : Number(due.slice(-2));
  return {
    operator,
    phone,
    start,
    due,
    months,
    notice,
    anchor,
    cost: price(body.cost),
    rebill: price(body.rebill),
    auto: v.bool(body.auto),
    ended: '',
  };
}
function renew(plan, day) {
  const current = new Date(plan.due + 'T00:00:00Z');
  let periods = 0;
  let due = plan.due;
  do {
    current.setUTCDate(1);
    current.setUTCMonth(current.getUTCMonth() + plan.months + 1, 0);
    current.setUTCDate(Math.min(plan.anchor, current.getUTCDate()));
    ensure(current.getUTCFullYear() < 9999, 409, 'Échéance hors limites.');
    due = current.toISOString().slice(0, 10);
    periods++;
  } while (due < day);
  return { data: { ...plan, due }, periods };
}
function alertFor(row, day) {
  if (row.conflict) return 'duplicate';
  if (!row.plan) return 'missing';
  if (row.plan.ended) return 'ended';
  if (row.detachedAt) return row.linked ? 'link' : 'detached';
  const days = (Date.parse(row.plan.due) - Date.parse(day)) / 86400000;
  if (days < 0) return row.plan.auto ? 'renew' : 'expired';
  if (days <= row.plan.notice) return 'soon';
  if (row.plan.start > day) return 'future';
  return 'active';
}
function cards(s, day) {
  const subscriptions = s.db.prepare('SELECT * FROM sim_subscriptions').all();
  const byFingerprint = new Map(subscriptions.map((r) => [r.fingerprint, r]));
  const linked = new Set(),
    results = [];
  const active = s
    .list('equipment')
    .filter((e) => !e.retiredOn && !e.archivedOn && slots.some((slot) => e[slot]));
  const counts = new Map();
  for (const device of active)
    for (const slot of slots) {
      const serial = device[slot];
      if (serial) counts.set(serial, (counts.get(serial) || 0) + 1);
    }
  function push(device, slot, serial, prior) {
    const site = s.get('clients', device.clientId);
    if (!site || site.archivedOn) return;
    const row = {
      id: prior?.id || '',
      equipmentId: device.id,
      slot,
      last4: serial?.slice(-4) || prior.last4,
      site: site.name,
      device: device.name,
      location: device.location || '',
      model: device.model || '',
      linked: !!serial,
      conflict: !!serial && counts.get(serial) > 1,
      plan: prior ? JSON.parse(prior.data) : null,
      detachedAt: prior?.detachedAt || '',
      token: hash([device.id, device.version, slot, serial, prior?.id, prior?.version, day]),
    };
    row.alert = alertFor(row, day);
    results.push(row);
  }
  for (const device of active)
    for (const slot of slots) {
      const serial = device[slot];
      if (!serial) continue;
      const prior = byFingerprint.get(hash([device.clientId, serial]));
      if (prior) linked.add(prior.id);
      push(device, slot, serial, prior);
    }
  for (const prior of subscriptions) {
    if (linked.has(prior.id)) continue;
    const device = s.get('equipment', prior.equipmentId);
    if (device) push(device, prior.slot, null, prior);
  }
  return results.sort(
    (a, b) => (a.plan?.due || '').localeCompare(b.plan?.due || '') || a.site.localeCompare(b.site),
  );
}
function change(s, row, action, data, periods = 0) {
  const { db } = s;
  const id = row.id || randomUUID();
  if (action === 'creation' || action === 'rattachement' || action === 'modification') {
    ensure(row.linked && !row.conflict, 409, 'Vérifiez la carte dans le parc avant de l’associer.');
    const device = s.get('equipment', row.equipmentId);
    const serial = device[row.slot];
    db.prepare(
      `INSERT INTO sim_subscriptions(id,clientId,equipmentId,slot,fingerprint,last4,data)
   VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,equipmentId=excluded.equipmentId,
   slot=excluded.slot,detachedAt=NULL,version=version+1`,
    ).run(
      id,
      device.clientId,
      device.id,
      row.slot,
      hash([device.clientId, serial]),
      row.last4,
      JSON.stringify(data),
    );
  } else {
    db.prepare('UPDATE sim_subscriptions SET data=?,version=version+1 WHERE id=?').run(
      JSON.stringify(data),
      id,
    );
  }
  // Les événements de retrait, renouvellement et modification ne recopient jamais la ligne téléphonique.
  const { operator, due, months, cost, rebill, auto } = data;
  db.prepare(`INSERT INTO sim_history(id,subscriptionId,at,action,data) VALUES(?,?,?,?,?)`).run(
    randomUUID(),
    id,
    new Date().toISOString(),
    action,
    JSON.stringify({ operator, due, months, cost, rebill, auto, periods }),
  );
  return id;
}
function service({ database: s, signedIn, security, day = today }) {
  const { db } = s;
  db.exec(schema);
  function admin(req) {
    const user = signedIn(req);
    ensure(user.role === 'admin', 403, 'Accès réservé au responsable.');
    return user;
  }
  function state(date) {
    const rows = cards(s, date);
    return { date, rows };
  }
  function automatic(actor, date) {
    let count = 0;
    for (const row of cards(s, date)) {
      if (row.alert !== 'renew' || !row.linked || row.detachedAt) continue;
      const { data, periods } = renew(row.plan, date);
      const id = change(s, row, 'automatique', data, periods);
      security.log(actor, 'sim-renouvellement', 'abonnements', id);
      count++;
    }
    return count;
  }
  return async function route(req, res, path) {
    const actor = admin(req);
    const action = path.slice('/api/abonnements/'.length);
    if (action === 'state') {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      return json(res, state(day()));
    }
    if (action.startsWith('history/')) {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      const id = v.identifier(action.slice('history/'.length));
      ensure(
        db.prepare('SELECT 1 FROM sim_subscriptions WHERE id=?').get(id),
        404,
        'Abonnement introuvable.',
      );
      const rows = db
        .prepare(
          'SELECT at,action,data FROM sim_history WHERE subscriptionId=? ORDER BY rowid DESC LIMIT 100',
        )
        .all(id)
        .map((r) => ({ at: r.at, action: r.action, ...JSON.parse(r.data) }));
      return json(res, { rows });
    }
    ensure(['save', 'renew', 'end', 'clear', 'refresh'].includes(action), 404, 'Commande inconnue.');
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const body = await readJson(req);
    const answer = s.atomic(() => {
      const user = admin(req);
      ensure(user.id === actor.id, 403, 'Session modifiée.');
      const date = day();
      if (action === 'refresh') return { count: automatic(user, date), ...state(date) };
      const row = cards(s, date).find((r) => r.token === body.token);
      ensure(row, 409, stale);
      ensure(row.id || action === 'save', 409, stale);
      let id = row.id;
      let log = 'sim-abonnement';
      if (action === 'save') {
        ensure(
          !row.plan?.ended || body.reactivate === true,
          409,
          'Confirmez la réactivation de cette ligne.',
        );
        const data = settings(body, row.plan);
        if (row.detachedAt) ensure(body.relink === true, 409, 'Confirmez le rattachement de la carte.');
        id = change(s, row, !id ? 'creation' : row.detachedAt ? 'rattachement' : 'modification', data);
      } else if (action === 'clear') {
        ensure(body.confirm === true, 400, 'Confirmez l’effacement de l’abonnement.');
        db.prepare('DELETE FROM sim_subscriptions WHERE id=?').run(id);
        log = 'sim-effacement';
      } else if (action === 'end') {
        ensure(body.confirm === true && !row.plan.ended, 400, 'Confirmez la fin du suivi.');
        change(s, row, 'arret', { ...row.plan, ended: date, auto: false });
      } else {
        ensure(
          row.linked && !row.conflict && !row.detachedAt && !row.plan.ended,
          409,
          'Cette ligne ne peut pas être renouvelée.',
        );
        const { data, periods } = renew(row.plan, date);
        change(s, row, 'manuel', data, periods);
        log = 'sim-renouvellement';
      }
      security.log(user, log, 'abonnements', id);
      return { id };
    });
    return json(res, answer);
  };
}
module.exports = { service };
