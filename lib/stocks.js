// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { json, readJson } = require('./http');
const v = require('./validation');
const { ensure } = v;
const stale = 'Le stock ou la tournée a changé. Actualisez avant de recommencer.';
const kinds = ['pile', 'batterie', 'piece'];
const normalized = (ref) => ref.trim().normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
const key = ({ kind, ref }) => kind + ':' + normalized(ref);
const schema = `
CREATE TABLE IF NOT EXISTS stock_items(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, norm TEXT NOT NULL UNIQUE,
 supplier TEXT NOT NULL, supplierRef TEXT NOT NULL, cost INTEGER, sale INTEGER,
 warranty INTEGER NOT NULL, minDepot INTEGER NOT NULL, minVan INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_balances(
 id TEXT PRIMARY KEY,itemId TEXT NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
 userId TEXT REFERENCES users(id) ON DELETE CASCADE,qty INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_place ON stock_balances(itemId,ifnull(userId,''));
CREATE TABLE IF NOT EXISTS stock_reservations(
 id TEXT PRIMARY KEY,jobId TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
 itemId TEXT NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
 qty INTEGER NOT NULL CHECK(qty>0),UNIQUE(jobId,itemId)
);
CREATE TABLE IF NOT EXISTS stock_movements(
 id TEXT PRIMARY KEY,at TEXT NOT NULL,action TEXT NOT NULL,qty INTEGER NOT NULL,
 itemId TEXT NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
 source TEXT REFERENCES users(id) ON DELETE SET NULL,destination TEXT REFERENCES users(id) ON DELETE SET NULL,
 jobId TEXT REFERENCES jobs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS stock_job_moves ON stock_movements(jobId);
CREATE INDEX IF NOT EXISTS stock_moved ON stock_movements(at DESC);
CREATE TABLE IF NOT EXISTS stock_usage(
 id TEXT PRIMARY KEY,jobId TEXT NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
 cents INTEGER NOT NULL,unknown INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_installations(
 id TEXT PRIMARY KEY,jobId TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
 equipmentId TEXT NOT NULL UNIQUE REFERENCES equipment(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS stock_fitted ON stock_installations(jobId);
CREATE TABLE IF NOT EXISTS stock_loads(
 id TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(userId,day)
);
CREATE TRIGGER IF NOT EXISTS stock_change_job AFTER UPDATE OF data ON jobs
WHEN NEW.userId IS NOT OLD.userId OR NEW.day IS NOT OLD.day OR NEW.clientId IS NOT OLD.clientId
 OR json_extract(NEW.data,'$.archivedOn') IS NOT NULL OR json_extract(NEW.data,'$.status')='done'
BEGIN
 DELETE FROM stock_reservations WHERE jobId=NEW.id;
 DELETE FROM stock_loads WHERE userId=OLD.userId AND day=OLD.day AND
 (NEW.userId IS NOT OLD.userId OR NEW.day IS NOT OLD.day OR NEW.clientId IS NOT OLD.clientId
 OR json_extract(NEW.data,'$.archivedOn') IS NOT NULL);
 DELETE FROM stock_installations WHERE jobId=NEW.id AND
 (NEW.clientId IS NOT OLD.clientId OR json_extract(NEW.data,'$.status')='done' OR json_extract(NEW.data,'$.archivedOn') IS NOT NULL);
 DELETE FROM stock_usage WHERE jobId=NEW.id AND json_extract(NEW.data,'$.archivedOn') IS NOT NULL;
 DELETE FROM stock_movements WHERE jobId=NEW.id AND json_extract(NEW.data,'$.archivedOn') IS NOT NULL;
END;
CREATE TRIGGER IF NOT EXISTS stock_delete_job AFTER DELETE ON jobs BEGIN
 DELETE FROM stock_loads WHERE userId=OLD.userId AND day=OLD.day;
END;
CREATE TRIGGER IF NOT EXISTS stock_archive_device AFTER UPDATE OF data ON equipment
WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL OR json_extract(NEW.data,'$.retiredOn') IS NOT NULL
BEGIN DELETE FROM stock_installations WHERE equipmentId=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS stock_archive_site AFTER UPDATE OF data ON clients
WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL BEGIN
 DELETE FROM stock_loads WHERE (userId,day) IN (SELECT userId,day FROM jobs WHERE clientId=NEW.id);
 DELETE FROM stock_reservations WHERE jobId IN (SELECT id FROM jobs WHERE clientId=NEW.id);
 DELETE FROM stock_installations WHERE jobId IN (SELECT id FROM jobs WHERE clientId=NEW.id);
 DELETE FROM stock_usage WHERE jobId IN (SELECT id FROM jobs WHERE clientId=NEW.id);
 DELETE FROM stock_movements WHERE jobId IN (SELECT id FROM jobs WHERE clientId=NEW.id);
END;
`;
// Chaque référence dispose toujours d'un solde au dépôt. La désactivation d'un
// véhicule restitue son solde signé, y compris les manques à régulariser.
const handback = `
INSERT INTO stock_movements(id,at,action,qty,itemId,source)
 SELECT lower(hex(randomblob(16))),strftime('%Y-%m-%dT%H:%M:%fZ','now'),'restitution',qty,itemId,OLD.id
 FROM stock_balances WHERE userId=OLD.id AND qty<>0;
UPDATE stock_balances SET qty=qty+ifnull((SELECT b.qty FROM stock_balances b
 WHERE b.userId=OLD.id AND b.itemId=stock_balances.itemId),0) WHERE userId IS NULL;
DELETE FROM stock_balances WHERE userId=OLD.id;
DELETE FROM stock_loads WHERE userId=OLD.id;
DELETE FROM stock_reservations WHERE jobId IN (SELECT id FROM jobs WHERE userId=OLD.id);
`;
const termsSchema = `
CREATE TABLE IF NOT EXISTS stock_terms(
 id TEXT PRIMARY KEY,itemId TEXT NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
 at TEXT,day TEXT,supplier TEXT NOT NULL,supplierRef TEXT NOT NULL,cost INTEGER,sale INTEGER,warranty INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS stock_terms_ref ON stock_terms(itemId,day);
CREATE TABLE IF NOT EXISTS stock_returns(
 id TEXT PRIMARY KEY,equipmentId TEXT UNIQUE NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
 at TEXT NOT NULL,day TEXT NOT NULL,data TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS stock_clear_return AFTER UPDATE OF data ON equipment
WHEN NEW.clientId IS NOT OLD.clientId OR json_extract(NEW.data,'$.archivedOn') IS NOT NULL
 OR json_extract(NEW.data,'$.serial') IS NOT json_extract(OLD.data,'$.serial')
 OR json_extract(NEW.data,'$.model') IS NOT json_extract(OLD.data,'$.model')
BEGIN DELETE FROM stock_returns WHERE equipmentId=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS stock_erase_returns AFTER UPDATE OF data ON clients
WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL
BEGIN DELETE FROM stock_returns WHERE equipmentId IN (SELECT id FROM equipment WHERE clientId=NEW.id); END;
`;
// Ne pas antidater les tarifs présents lors d'une mise à jour.
const importCurrentTerms = `INSERT INTO stock_terms(id,itemId,supplier,supplierRef,cost,sale,warranty)
 SELECT lower(hex(randomblob(16))),id,supplier,supplierRef,cost,sale,warranty FROM stock_items
 WHERE NOT EXISTS(SELECT 1 FROM stock_terms WHERE itemId=stock_items.id);`;
function init(s) {
  s.db.exec(
    schema +
      termsSchema +
      importCurrentTerms +
      `
 CREATE TRIGGER IF NOT EXISTS stock_disable_user AFTER UPDATE OF data ON users
 WHEN coalesce(json_extract(NEW.data,'$.active'),0)=0 BEGIN ${handback} END;
 CREATE TRIGGER IF NOT EXISTS stock_delete_user BEFORE DELETE ON users BEGIN ${handback} END;`,
  );
}
function ready(s) {
  return !!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='stock_items' AND type='table'").get();
}
function balances(s, userId) {
  return new Map(
    s.db
      .prepare('SELECT itemId,qty FROM stock_balances WHERE userId IS ?')
      .all(userId)
      .map((row) => [row.itemId, row.qty]),
  );
}
function quarantine(s) {
  if (!s.suite || !s.extensions || !require('./dossiers').present(s)) return new Set();
  return new Set(
    require('./dossiers')
      .records(s, 'logistique')
      .list('lot')
      .filter((l) => l.recalled && !l.released && l.used < l.qty)
      .map((l) => l.itemId),
  );
}
function availableItem(s, id) {
  ensure(
    !quarantine(s).has(id),
    409,
    'Référence mise en quarantaine à la suite d’un rappel. Vérifiez le lot au dépôt.',
  );
}
function availability(s, userId) {
  if (!ready(s)) return [];
  const locked = quarantine(s);
  return s.db
    .prepare(
      `SELECT i.id,i.kind,i.ref,b.qty FROM stock_items i JOIN stock_balances b ON i.id=b.itemId
 WHERE b.userId=? AND b.qty>0 ORDER BY i.norm`,
    )
    .all(userId)
    .filter((row) => !locked.has(row.id))
    .map(({ id, ...row }) => row);
}
function adjust(s, itemId, userId, delta) {
  const { db } = s;
  const row = db
    .prepare('SELECT id,qty FROM stock_balances WHERE itemId=? AND userId IS ?')
    .get(itemId, userId);
  const qty = (row?.qty || 0) + delta;
  ensure(Number.isSafeInteger(qty), 409, 'Solde incohérent.');
  if (row) db.prepare('UPDATE stock_balances SET qty=? WHERE id=?').run(qty, row.id);
  else
    db.prepare('INSERT INTO stock_balances(id,itemId,userId,qty) VALUES(?,?,?,?)').run(
      randomUUID(),
      itemId,
      userId,
      qty,
    );
}
function movement(s, action, itemId, qty, source = null, destination = null, jobId = null) {
  s.db
    .prepare(
      `INSERT INTO stock_movements(id,at,action,qty,itemId,source,destination,jobId) VALUES(?,?,?,?,?,?,?,?)`,
    )
    .run(randomUUID(), new Date().toISOString(), action, qty, itemId, source, destination, jobId);
}
function costs(s, jobId) {
  const result = ready(s) && s.db.prepare('SELECT cents,unknown FROM stock_usage WHERE jobId=?').get(jobId);
  if (result) return { ...result };
  // Une ancienne visite n'a pas de prix figé. Ne jamais lui attribuer le tarif actuel.
  const prior = s.get('jobs', jobId);
  let unknown = 0;
  if (prior?.status === 'done' && !prior.archivedOn)
    for (const line of prior.lines || []) {
      for (const entry of line.changes || []) unknown += entry.qty;
      if (line.battery && !line.changes?.some((c) => c.kind === 'pile')) unknown++;
      if (line.replacement) unknown++;
    }
  return { cents: 0, unknown };
}
function installed(s, jobId, equipmentId) {
  if (!ready(s)) init(s);
  s.db
    .prepare('INSERT INTO stock_installations(id,jobId,equipmentId) VALUES(?,?,?)')
    .run(randomUUID(), jobId, equipmentId);
}
// Uniquement dans la transaction de clôture. Les faits observés priment sur un solde théorique.
function close(s, job, id) {
  if (!ready(s)) init(s);
  const { db } = s;
  ensure(
    job.status === 'done' && job.userId && !db.prepare('SELECT 1 FROM stock_usage WHERE jobId=?').get(id),
    409,
    'Clôture de stock incohérente.',
  );
  const items = new Map(
    db
      .prepare('SELECT * FROM stock_items')
      .all()
      .map((row) => [row.norm, row]),
  );
  let cents = 0,
    unknown = 0;
  const used = new Map();
  function add(kind, ref, qty) {
    if (!ref) {
      unknown += qty;
      return;
    }
    const item = items.get(key({ kind, ref }));
    if (!item) {
      unknown += qty;
      return;
    }
    used.set(item, (used.get(item) || 0) + qty);
  }
  for (const line of job.lines) {
    for (const entry of line.changes || []) add(entry.kind, entry.ref, entry.qty);
    if (line.battery && !line.changes?.some((entry) => entry.kind === 'pile')) unknown++;
    if (line.replacement) add('piece', line.replacement.next.model, 1);
  }
  for (const row of db.prepare('SELECT equipmentId FROM stock_installations WHERE jobId=?').all(id)) {
    const device = s.get('equipment', row.equipmentId);
    ensure(device?.clientId === job.clientId, 409, 'Appareil installé sur un autre site.');
    add('piece', device.model, 1);
  }
  // Une pièce déjà posée ne se remet pas en stock : la quarantaine n'empêche pas la clôture,
  // le mouvement signale l'utilisation d'une référence rappelée pour la traçabilité.
  const locked = quarantine(s);
  for (const [item, qty] of used) {
    if (item.cost == null) unknown += qty;
    else cents += item.cost * qty;
    adjust(s, item.id, job.userId, -qty);
    movement(
      s,
      locked.has(item.id) ? 'consommation-rappel' : 'consommation',
      item.id,
      qty,
      job.userId,
      null,
      id,
    );
  }
  ensure(Number.isSafeInteger(cents), 409, 'Total des pièces hors limite.');
  db.prepare('INSERT INTO stock_usage(id,jobId,cents,unknown) VALUES(?,?,?,?)').run(
    randomUUID(),
    id,
    cents,
    unknown,
  );
  db.prepare('DELETE FROM stock_reservations WHERE jobId=?').run(id);
  db.prepare('DELETE FROM stock_installations WHERE jobId=?').run(id);
  if (s.suite && s.extensions) require('./patrimoine').finishCycles(s, job, id);
}
function expiry(date, months) {
  const d = new Date(date + 'T00:00:00Z');
  const n = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
  d.setUTCDate(Math.min(n, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
// L'historique précis prime sur la date générale si plusieurs références
// de même type coexistent. Sans échéance fiable, prévoir un jeu à vérifier.
function needs(s, jobs, date) {
  const seen = new Set(),
    rows = [];
  for (const job of jobs) {
    if (job.type === 'Installation' || seen.has(job.clientId)) continue;
    seen.add(job.clientId);
    const last = new Map();
    for (const prior of s.where(
      `SELECT * FROM jobs WHERE clientId=? AND day<=?
    AND json_extract(data,'$.status')='done' AND json_extract(data,'$.archivedOn') IS NULL ORDER BY day`,
      job.clientId,
      date,
    )) {
      for (const line of prior.lines || [])
        for (const unit of line.changes || []) last.set(line.equipmentId + ':' + key(unit), prior.date);
    }
    for (const device of s.where('SELECT * FROM equipment WHERE clientId=?', job.clientId)) {
      if (device.retiredOn || device.archivedOn) continue;
      for (const power of device.power || []) {
        const sole = device.power.filter((p) => p.kind === power.kind).length === 1;
        const hint = sole && (power.kind === 'pile' ? device.battery : device.accumulator);
        const previous = [last.get(device.id + ':' + key(power)), hint, device.installed]
          .filter(Boolean)
          .sort()
          .at(-1);
        const due = previous && power.months ? expiry(previous, power.months) : '';
        if (due && due > date) continue;
        rows.push({
          jobId: job.id,
          ref: power.ref,
          kind: power.kind,
          qty: power.qty,
          due,
          device: device.name,
          location: device.location || '',
        });
      }
    }
  }
  return rows;
}
function active(s, userId) {
  const user = s.get('users', v.identifier(userId));
  ensure(user?.active, 409, 'Intervenant inactif ou inconnu.');
  return user;
}
function view(s, actor, userId, date) {
  const admin = actor.role === 'admin';
  ensure(admin || actor.id === userId, 403, 'Seul votre véhicule est accessible.');
  active(s, userId);
  v.day(date, true);
  const { db } = s;
  const jobs = s
    .where(
      `SELECT * FROM jobs WHERE userId=? AND day=? AND json_extract(data,'$.status')<>'done'
 AND json_extract(data,'$.archivedOn') IS NULL ORDER BY json_extract(data,'$.time'),id`,
      userId,
      date,
    )
    .filter((j) => {
      const c = s.get('clients', j.clientId);
      return c && !c.archivedOn;
    });
  const jobIds = new Set(jobs.map((j) => j.id));
  const held = db.prepare('SELECT itemId,jobId,qty FROM stock_reservations ORDER BY id').all();
  const own = held.filter((r) => jobIds.has(r.jobId));
  const depot = balances(s, null),
    van = balances(s, userId);
  const reserved = new Map(),
    route = new Map();
  for (const r of held) {
    reserved.set(r.itemId, (reserved.get(r.itemId) || 0) + r.qty);
    if (jobIds.has(r.jobId)) route.set(r.itemId, (route.get(r.itemId) || 0) + r.qty);
  }
  const locked = quarantine(s);
  const items = db
    .prepare('SELECT * FROM stock_items ORDER BY norm')
    .all()
    .map((row) => {
      const amount = depot.get(row.id) || 0,
        held = reserved.get(row.id) || 0;
      return {
        ...row,
        depot: amount,
        reserved: held,
        free: locked.has(row.id) ? 0 : amount - held,
        van: van.get(row.id) || 0,
        ...(locked.has(row.id) ? { quarantine: true } : {}),
      };
    });
  const byRef = new Map(items.map((item) => [item.norm, item]));
  const byId = new Map(items.map((item) => [item.id, item]));
  const plan = needs(s, jobs, date);
  const groups = new Map();
  function group(entry) {
    const k = key(entry);
    if (!groups.has(k))
      groups.set(k, { ref: entry.ref, kind: entry.kind, details: [], target: 0, reserved: 0 });
    return groups.get(k);
  }
  for (const entry of plan) {
    const row = group(entry);
    row.details.push(entry);
    row.target += entry.qty;
  }
  for (const hold of own) {
    const item = byId.get(hold.itemId);
    const row = group(item);
    const dueHere = row.details
      .filter((e) => e.jobId === hold.jobId)
      .reduce((total, entry) => total + entry.qty, 0);
    row.target += Math.max(0, hold.qty - dueHere);
    row.reserved += hold.qty;
  }
  const list = [...groups].map(([k, row]) => {
    const item = byRef.get(k);
    const carried = item?.quarantine ? 0 : item?.van || 0;
    const available =
      item && !item.quarantine ? Math.min(99999, Math.max(0, item.free + (route.get(item.id) || 0))) : 0;
    const missing = Math.max(0, row.target - Math.max(0, carried)),
      max = Math.min(missing, available);
    return {
      ...row,
      itemId: item?.id || '',
      carried,
      max,
      take: max,
      short: Math.max(0, missing - max),
    };
  });
  const saved = db.prepare('SELECT data FROM stock_loads WHERE userId=? AND day=?').get(userId, date);
  const result = {
    userId,
    date,
    jobs: jobs.map(({ id, type, time, version }) => ({ id, type, time, version })),
    list,
    confirmed: saved ? JSON.parse(saved.data) : null,
    vehicle: items.filter((i) => i.van !== 0).map((i) => ({ kind: i.kind, ref: i.ref, qty: i.van })),
  };
  if (admin) {
    result.items = items;
    result.reservations = own;
    result.movements = db
      .prepare('SELECT * FROM stock_movements ORDER BY at DESC,rowid DESC LIMIT 100')
      .all();
    result.alerts = db
      .prepare(
        `SELECT i.id AS itemId,u.id AS userId,ifnull(b.qty,0) AS qty FROM stock_items i CROSS JOIN users u LEFT JOIN stock_balances b ON i.id=b.itemId AND u.id=b.userId
   WHERE json_extract(u.data,'$.active')=1 AND (b.qty<0 OR (i.minVan>0 AND ifnull(b.qty,0)<=i.minVan)) ORDER BY i.norm`,
      )
      .all();
  }
  result.version = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  return result;
}

function reference(s, body, state, day) {
  const existing = body.id ? state.items.find((i) => i.id === v.identifier(body.id)) : null;
  ensure(!body.id || existing, 409, stale);
  const kind = v.choice(body.kind, kinds, 'Famille');
  const ref = v.text(body.ref, 'Référence', kind === 'piece' ? 180 : 80, true);
  ensure(
    !existing || (existing.ref === ref && existing.kind === kind),
    409,
    'Référence déjà utilisée. Créez une nouvelle fiche.',
  );
  const norm = key({ kind, ref });
  ensure(
    !state.items.some((i) => i.norm === norm && i.id !== existing?.id),
    409,
    'Cette référence est déjà suivie.',
  );
  const price = (value) => (value == null ? null : v.number(value, 0, 100000000, 'Prix en centimes'));
  const id = existing?.id || randomUUID();
  s.db
    .prepare(
      `INSERT INTO stock_items(id,kind,ref,norm,supplier,supplierRef,cost,sale,warranty,minDepot,minVan)
 VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET supplier=excluded.supplier,supplierRef=excluded.supplierRef,
 cost=excluded.cost,sale=excluded.sale,warranty=excluded.warranty,minDepot=excluded.minDepot,minVan=excluded.minVan`,
    )
    .run(
      id,
      kind,
      ref,
      norm,
      v.text(body.supplier, 'Fournisseur'),
      v.text(body.supplierRef, 'Code fournisseur'),
      price(body.cost),
      price(body.sale),
      v.number(body.warranty ?? 0, 0, 600, 'Garantie'),
      v.number(body.minDepot ?? 0, 0, 99999, 'Seuil dépôt'),
      v.number(body.minVan ?? 0, 0, 99999, 'Seuil véhicule'),
    );
  if (!existing) adjust(s, id, null, 0);
  const updated = s.db.prepare('SELECT * FROM stock_items WHERE id=?').get(id);
  if (
    !existing ||
    ['supplier', 'supplierRef', 'cost', 'sale', 'warranty'].some((k) => existing[k] !== updated[k])
  ) {
    s.db
      .prepare(
        'INSERT INTO stock_terms(id,itemId,at,day,supplier,supplierRef,cost,sale,warranty) VALUES(?,?,?,?,?,?,?,?,?)',
      )
      .run(
        randomUUID(),
        id,
        new Date().toISOString(),
        day,
        updated.supplier,
        updated.supplierRef,
        updated.cost,
        updated.sale,
        updated.warranty,
      );
  }
  return id;
}
function move(s, body, state) {
  const item = state.items.find((i) => i.id === v.identifier(body.itemId));
  ensure(item, 409, stale);
  const qty = v.number(body.qty, 1, 99999, 'Quantité');
  const action = v.choice(body.action, ['entree', 'sortie', 'transfert', 'retour'], 'Mouvement');
  if (action !== 'entree') availableItem(s, item.id);
  const source = action === 'retour' ? state.userId : null;
  const destination = action === 'transfert' ? state.userId : null;
  if (action !== 'entree') {
    ensure((source ? item.van : item.free) >= qty, 409, 'Stock insuffisant ou déjà réservé.');
    adjust(s, item.id, source, -qty);
  }
  if (action !== 'sortie') adjust(s, item.id, destination, qty);
  movement(s, action, item.id, qty, source, destination);
  return item.id;
}
function reserve(s, body, state) {
  const item = state.items.find((i) => i.id === v.identifier(body.itemId));
  ensure(
    item && state.jobs.some((job) => job.id === body.jobId),
    409,
    'Intervention ou référence indisponible.',
  );
  const qty = v.number(body.qty, 0, 99999, 'Quantité à réserver');
  if (qty) availableItem(s, item.id);
  const previous = state.reservations.find((r) => r.jobId === body.jobId && r.itemId === item.id)?.qty || 0;
  ensure(qty <= previous || qty <= item.free + previous, 409, 'Stock disponible au dépôt insuffisant.');
  if (!qty)
    s.db.prepare('DELETE FROM stock_reservations WHERE itemId=? AND jobId=?').run(item.id, body.jobId);
  else
    s.db
      .prepare(
        `INSERT INTO stock_reservations(id,jobId,itemId,qty) VALUES(?,?,?,?)
 ON CONFLICT(jobId,itemId) DO UPDATE SET qty=excluded.qty`,
      )
      .run(randomUUID(), body.jobId, item.id, qty);
  return body.jobId;
}
function confirm(s, body, state) {
  const rows = state.list.filter((row) => row.itemId);
  ensure(
    rows.length && Array.isArray(body.lines) && body.lines.length === rows.length,
    400,
    'Vérifiez chaque référence suivie.',
  );
  const seen = new Set(),
    lines = [];
  for (const entry of body.lines) {
    const id = v.identifier(v.object(entry).itemId);
    const row = rows.find((r) => r.itemId === id);
    ensure(row && !seen.has(id), 400, 'Référence inattendue ou répétée.');
    seen.add(id);
    const qty = v.number(entry.qty, 0, row.max, 'Quantité chargée');
    if (qty) availableItem(s, id);
    if (qty) {
      adjust(s, id, null, -qty);
      adjust(s, id, state.userId, qty);
      movement(s, 'chargement', id, qty, null, state.userId);
    }
    // La confirmation solde la réservation, même si le technicien prend moins que prévu.
    s.db
      .prepare(
        'DELETE FROM stock_reservations WHERE itemId=? AND jobId IN (SELECT id FROM jobs WHERE userId=? AND day=?)',
      )
      .run(id, state.userId, state.date);
    const after = row.carried + qty;
    lines.push({
      kind: row.kind,
      ref: row.ref,
      target: row.target,
      taken: qty,
      after,
      delta: after - row.target,
    });
  }
  const id = randomUUID();
  s.db
    .prepare(`INSERT OR REPLACE INTO stock_loads(id,userId,day,data) VALUES(?,?,?,?)`)
    .run(id, state.userId, state.date, JSON.stringify({ at: new Date().toISOString(), lines }));
  return id;
}
function pricing(s, itemId) {
  const item = s.db.prepare('SELECT kind,ref FROM stock_items WHERE id=?').get(itemId);
  ensure(item, 404, 'Référence introuvable.');
  const entries = s.db
    .prepare(
      `SELECT at,day,supplier,supplierRef,cost,sale,warranty FROM stock_terms WHERE itemId=? ORDER BY rowid DESC`,
    )
    .all(itemId);
  return { item, entries };
}
function guarantees(s, day) {
  const { db } = s;
  const sites = new Map(
    s
      .list('clients')
      .filter((c) => !c.archivedOn)
      .map((c) => [c.id, c.name]),
  );
  const equipment = s.list('equipment').filter((e) => sites.has(e.clientId) && !e.archivedOn);
  const ranges = new Map();
  for (const entry of db
    .prepare(
      `SELECT i.norm,t.day,t.warranty,t.supplier,t.supplierRef FROM stock_terms t JOIN stock_items i ON i.id=t.itemId
   WHERE i.kind='piece' ORDER BY t.day DESC,t.rowid DESC`,
    )
    .all()) {
    if (!ranges.has(entry.norm)) ranges.set(entry.norm, []);
    ranges.get(entry.norm).push(entry);
  }
  const brands = new Map();
  for (const device of equipment) {
    if (!device.model || !device.brand) continue;
    const ref = normalized(device.model);
    if (!brands.has(ref)) brands.set(ref, new Set());
    brands.get(ref).add(normalized(device.brand));
  }
  const returns = new Map(
    db
      .prepare('SELECT equipmentId,at,day,data FROM stock_returns')
      .all()
      .map((row) => [row.equipmentId, { at: row.at, day: row.day, ...JSON.parse(row.data) }]),
  );
  const rows = equipment.map((e) => {
    const installed = e.installed || '';
    const model = e.model || '';
    const terms = ranges.get(key({ kind: 'piece', ref: model })) || [];
    const known = installed && terms.find((t) => t.day && t.day <= installed);
    // Avant le premier tarif daté, seule la première durée connue fournit une estimation.
    const offer = known || (installed ? terms.at(-1) : terms[0]);
    const months = offer?.warranty || 0;
    let reason = '';
    if (!offer) reason = 'Référence non suivie';
    else if (!installed) reason = 'Date de pose inconnue';
    else if (installed > day) reason = 'Pose à venir';
    else if (!months) reason = 'Durée inconnue';
    else if (brands.get(normalized(model))?.size > 1) reason = 'Modèle présent sous plusieurs marques';
    else if (!known) reason = 'Pose antérieure à l’historique tarifaire';
    else if (terms.some((t) => t.day === installed && t.warranty !== months))
      reason = 'Durée modifiée le jour de la pose';
    const until = installed && installed <= day && months ? expiry(installed, months) : '';
    const status = reason ? 'unknown' : until < day ? 'expired' : 'covered';
    const coverage = {
      installed,
      months,
      until,
      reason,
      status,
      supplier: offer?.supplier || '',
      supplierRef: offer?.supplierRef || '',
    };
    const returned = returns.get(e.id) || null;
    const token = createHash('sha256')
      .update(JSON.stringify([e.id, e.version, day, coverage, returned]))
      .digest('hex');
    return {
      id: e.id,
      site: sites.get(e.clientId),
      name: e.name,
      brand: e.brand || '',
      model,
      serial: e.serial || '',
      retired: e.retiredOn || '',
      coverage,
      returned,
      token,
    };
  });
  rows.sort((a, b) => a.site.localeCompare(b.site) || a.name.localeCompare(b.name));
  return { day, rows };
}
function supplierReturn(s, body, day) {
  const id = v.identifier(body.equipmentId);
  const row = guarantees(s, day).rows.find((e) => e.id === id);
  ensure(
    row && row.retired && row.retired <= day && !row.returned && row.token === body.token,
    409,
    'Appareil indisponible ou retour déjà enregistré. Actualisez les garanties.',
  );
  ensure(body.confirm === true, 400, 'Confirmez le retour au fournisseur.');
  const condition = v.choice(body.condition, ['defect', 'check', 'intact'], 'État de l’appareil');
  const returnId = randomUUID();
  s.db
    .prepare('INSERT INTO stock_returns(id,equipmentId,at,day,data) VALUES(?,?,?,?,?)')
    .run(returnId, id, new Date().toISOString(), day, JSON.stringify({ condition, coverage: row.coverage }));
  return returnId;
}
function service({ database: s, signedIn, security, day = require('./business').today }) {
  init(s);
  const handlers = { reference, move, reserve, confirm };
  const names = { reference: 'reference', reserve: 'reservation', confirm: 'chargement' };
  return async function route(req, res, path) {
    const actor = signedIn(req);
    const action = path.slice('/api/stocks/'.length);
    if (action.startsWith('terms/') || action === 'guarantees') {
      ensure(actor.role === 'admin', 403, 'Accès réservé au responsable.');
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      return json(
        res,
        action === 'guarantees'
          ? guarantees(s, day())
          : pricing(s, v.identifier(action.slice('terms/'.length))),
      );
    }
    if (action.startsWith('state/')) {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      const [, userId, date, ...rest] = action.split('/');
      ensure(!rest.length, 404, 'Page introuvable.');
      return json(res, view(s, actor, userId, date));
    }
    ensure(action === 'return' || Object.hasOwn(handlers, action), 404, 'Commande inconnue.');
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    ensure(actor.role === 'admin' || action === 'confirm', 403, 'Accès réservé au responsable.');
    const body = await readJson(req, 512 * 1024);
    const result = s.atomic(() => {
      const user = signedIn(req);
      ensure(user.id === actor.id && user.role === actor.role, 403, 'Session modifiée.');
      ensure(
        action !== 'confirm' || user.id === body.userId,
        403,
        'Seul le conducteur peut confirmer son chargement.',
      );
      if (action === 'return') {
        const id = supplierReturn(s, body, day());
        security.log(user, 'stock-retour-sav', 'stocks', id);
        return { id };
      }
      const state = view(s, user, body.userId, body.date);
      ensure(state.version === body.version, 409, stale);
      const id = handlers[action](s, body, state, day());
      security.log(user, 'stock-' + (names[action] || body.action), 'stocks', id);
      return { id };
    });
    return json(res, result);
  };
}
module.exports = {
  service,
  close,
  costs,
  availability,
  installed,
  move,
  supplierReturn,
  quarantine,
  adjust,
  movement,
  availableItem,
};
