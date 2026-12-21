// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash } = require('node:crypto');
const { records } = require('./dossiers');
const { readJson, json } = require('./http');
const { site } = require('./perimetre');
const rights = require('./droits');
const { today } = require('./business');
const { localDay } = require('./conservation');
const { currentOwner } = require('./sites');
const { ensure, identifier, object, number, day, text, bool, choice } = require('./validation');
const { anniversary, history: consumption } = require('../public/consommation');
const forbidden = 'Accès à ce dossier indisponible.';
const stale = 'Dossier modifié. Rechargez la fiche avant de continuer.';
const admin = (u) => ensure(u.role === 'admin', 403, 'Accès réservé au responsable.');
const active = (e) => e && !e.archivedOn && !e.retiredOn;
const clean = (x) => (x || '').trim().normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const store = (s) => records(s, 'parc');
// Le PV annulé reste archivé. Seul le PV en vigueur bloque une nouvelle réception.
const current = (list, jobId) => list.find((p) => p.jobId === jobId && !p.cancelled);
const cancelled = (list, jobId) =>
  list.filter((p) => p.jobId === jobId && p.cancelled).map((p) => ({ id: p.id, on: p.cancelled.on }));
const exists = (s, table) =>
  !!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table);
function locate(s, actor, id) {
  const client = s.get('clients', identifier(id));
  ensure(currentOwner(client) && site(s, actor, id), 403, forbidden);
  return client;
}
function device(s, clientId, id) {
  const found = s.get('equipment', identifier(id));
  ensure(active(found) && found.clientId === clientId, 404, 'Appareil absent du parc actif de ce site.');
  return found;
}
function scoped(s, actor, kind, clientId, id) {
  const row = store(s).get(kind, id);
  ensure(row && row.clientId === clientId, 404, 'Élément introuvable.');
  locate(s, actor, row.clientId);
  return row;
}
const idRef = (id, p) => JSON.stringify([id, p.kind, clean(p.ref)]);
const simpleEquipment = ({ id, kind, name, model, brand, location, serial }) => ({
  id,
  kind,
  name,
  model,
  brand,
  location,
  serial,
});
function health(s, actor, clientId, now = today()) {
  const one = !!clientId;
  const clients = new Set(
    (one ? [locate(s, actor, clientId)] : s.list('clients').filter(currentOwner)).map((c) => c.id),
  );
  const find = (key) => (one ? s.where('SELECT * FROM ' + key + ' WHERE clientId=?', clientId) : s.list(key));
  const machines = find('equipment').filter((e) => clients.has(e.clientId) && active(e));
  const ids = new Set(machines.map((e) => e.id));
  const jobs = find('jobs').filter(
    (j) =>
      clients.has(j.clientId) &&
      currentOwner(j) &&
      (actor.role === 'admin' || rights.canReadJob(s, actor, j)),
  );
  const visits = new Set(jobs.map((j) => j.id));
  const latest = new Map(),
    placed = new Map(),
    next = new Map(),
    history = new Map();
  const add = (map, key, data) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(data);
  };
  for (const j of jobs) {
    if (j.status !== 'done') {
      if (
        j.date >= now &&
        j.type === 'Maintenance' &&
        (!next.has(j.clientId) || j.date < next.get(j.clientId))
      )
        next.set(j.clientId, j.date);
      continue;
    }
    for (const line of j.lines || []) {
      const key = line.equipmentId;
      if (line.replacement?.next?.id) placed.set(line.replacement.next.id, j.date);
      if (!ids.has(key)) continue;
      for (const p of line.changes || []) {
        const id = idRef(key, p);
        if (j.date > (latest.get(id) || '')) latest.set(id, j.date);
      }
      if (one) add(history, key, { id: j.id, date: j.date, type: j.type, changes: line.changes || [] });
    }
  }
  // Réutiliser la configuration figée dans le rapport, jamais celle d’un modèle modifié depuis.
  const lastChange = new Map();
  for (const row of consumption(
    jobs.filter((j) => j.snapshot?.user && j.snapshot?.client && j.snapshot?.equipment && j.lines),
  )) {
    const key = idRef(row.item.id, row);
    if (!lastChange.has(key)) lastChange.set(key, row);
  }
  const issues = new Map();
  if (exists(s, 'service_cases')) {
    for (const c of s.db
      .prepare(
        'SELECT equipmentId,originId,data FROM service_cases' +
          (one ? ' WHERE equipmentId IN (SELECT id FROM equipment WHERE clientId=?)' : ''),
      )
      .all(...(one ? [clientId] : []))) {
      if (!ids.has(c.equipmentId) || !visits.has(c.originId)) continue;
      const info = JSON.parse(c.data);
      if (
        actor.role !== 'admin' &&
        info.ownerId !== actor.id &&
        s.get('jobs', c.originId)?.userId !== actor.id
      )
        continue;
      if (!['clos', 'refuse'].includes(info.stage))
        issues.set(c.equipmentId, (issues.get(c.equipmentId) || 0) + 1);
    }
  }
  const supervised = new Map();
  if (actor.role === 'admin' && s.extensions)
    for (const e of require('./liaison').signals(s, Date.now(), clientId || undefined)) {
      if (!e.fault) continue;
      if (!supervised.has(e.equipmentId)) supervised.set(e.equipmentId, []);
      supervised.get(e.equipmentId).push(e);
    }
  const readings = new Map();
  if (actor.role === 'admin' && exists(s, 'manufacturer_readings')) {
    for (const row of s.db
      .prepare(
        'SELECT equipmentId,data FROM manufacturer_readings' +
          (one ? ' WHERE equipmentId IN (SELECT id FROM equipment WHERE clientId=?)' : ''),
      )
      .all(...(one ? [clientId] : []))) {
      if (ids.has(row.equipmentId)) readings.set(row.equipmentId, JSON.parse(row.data));
    }
  }
  const warranties = new Map(),
    sim = new Map();
  if (actor.role === 'admin') {
    for (const w of records(s, 'logistique').list('warranty', clientId))
      if (!w.rma) warranties.set(w.equipmentId, w);
    if (exists(s, 'sim_subscriptions'))
      for (const row of s.db
        .prepare(
          'SELECT equipmentId,slot,data FROM sim_subscriptions WHERE detachedAt IS NULL' +
            (one ? ' AND clientId=?' : ''),
        )
        .all(...(one ? [clientId] : []))) {
        if (ids.has(row.equipmentId))
          add(sim, row.equipmentId, { slot: row.slot, due: JSON.parse(row.data).due });
      }
  }
  const routines = new Map();
  for (const c of store(s).list('cycle', clientId))
    if (ids.has(c.equipmentId)) add(routines, c.equipmentId, c);
  const thirty = new Date(now + 'T00:00:00Z');
  thirty.setUTCDate(thirty.getUTCDate() + 30);
  const soon = thirty.toISOString().slice(0, 10);
  return machines.map((e) => {
    const signals = [],
      cycles = [];
    const nextVisit = next.get(e.clientId);
    const warn = (level, label, date) => signals.push({ level, label, ...(date ? { day: date } : {}) });
    const w = warranties.get(e.id);
    const warranty =
      w && w.clientId === e.clientId && w.serial === e.serial && w.model === e.model
        ? { date: w.date, until: w.until }
        : null;
    const subscriptions = sim.get(e.id) || [];
    for (const card of subscriptions)
      if (card.due && card.due <= soon)
        warn(
          card.due < now ? 'danger' : 'warning',
          'Échéance SIM ' + (card.slot === 'sim2' ? 2 : 1),
          card.due,
        );
    for (const ev of supervised.get(e.id) || [])
      warn(
        ev.kind === 'batterie' ? 'warning' : 'danger',
        ev.label + ' · relevé autorisé du ' + new Date(ev.at).toLocaleString('fr-FR'),
      );
    const reading = readings.get(e.id);
    if (issues.has(e.id)) warn('danger', `${issues.get(e.id)} défaut(s) avec SAV en cours`);
    if (reading) {
      const at = new Date(reading.at);
      const seen = Number.isFinite(at.getTime())
        ? ' · relevé du ' + at.toISOString().slice(0, 10).split('-').reverse().join('/')
        : '';
      if (reading.fault) warn('danger', 'Défaut au dernier relevé' + seen);
      if (reading.online === false) warn('danger', 'Hors connexion au dernier relevé' + seen);
      if (Number.isFinite(reading.battery) && reading.battery <= 20)
        warn('warning', `Charge à ${reading.battery} %${seen}`);
    }
    const cycle = (label, base, months, source, custom) => {
      const due = base && months ? anniversary(base, months) : '';
      let level = 'ok',
        reason = '';
      if (!due) {
        level = 'warning';
        reason = months ? 'Date à renseigner' : 'Fréquence à définir';
      } else if (due < now) {
        level = 'danger';
        reason = 'Échéance dépassée';
      } else if (due === now || due <= soon || (nextVisit && due <= nextVisit)) {
        level = 'warning';
        reason =
          nextVisit && due <= nextVisit ? 'À prévoir avant la prochaine visite' : 'À prévoir sous 30 jours';
      }
      if (reason) warn(level, `${reason} · ${label}`, due);
      cycles.push({
        label,
        base: base || '',
        months: months || 0,
        due,
        source,
        level,
        ...(custom
          ? {
              id: custom.id,
              version: custom.version,
              component: custom.component,
              operation: custom.operation,
            }
          : {}),
      });
    };
    for (const p of e.power || []) {
      const others = e.power.filter((q) => q.kind === p.kind);
      const general = others.length === 1 ? (p.kind === 'pile' ? e.battery : e.accumulator) : '';
      const base = [e.installed, placed.get(e.id), latest.get(idRef(e.id, p)), general]
        .filter(Boolean)
        .sort()
        .pop();
      const manufacturer = p.replacementMonths && p.source?.trim();
      const last = lastChange.get(idRef(e.id, p));
      if (last?.flags.length && last.date === base)
        warn('warning', 'Écart au dernier changement · ' + p.ref + ' · ' + last.flags.join(' · '), last.date);
      cycle(
        `${p.qty} × ${p.ref} (${p.kind})`,
        base,
        p.months || (manufacturer ? p.replacementMonths : 0),
        p.months ? 'Seuil entreprise' : manufacturer ? 'Fabricant · ' + p.source : 'Seuil inconnu',
      );
    }
    for (const c of routines.get(e.id) || [])
      cycle(c.operation + ' · ' + c.component, c.base, c.months, 'Périodicité définie par le responsable', c);
    signals.sort(
      (a, b) => a.level.localeCompare(b.level) || (a.day || '9999').localeCompare(b.day || '9999'),
    );
    return {
      clientId: e.clientId,
      equipmentId: e.id,
      ...simpleEquipment(e),
      warranty,
      subscriptions,
      version: e.version,
      installed: e.installed,
      nextVisit,
      history: (history.get(e.id) || []).sort((a, b) => b.date.localeCompare(a.date)),
      cycles,
      signals,
      level: signals[0]?.level || 'ok',
    };
  });
}
function overview(s) {
  return health(s, { role: 'admin' }).flatMap((d) => {
    const name = [d.name, d.location].filter(Boolean).join(' · ');
    const messages = d.signals.length ? d.signals : [{ level: 'ok', label: 'Aucune alerte connue' }];
    return messages.map((row) => ({
      clientId: d.clientId,
      equipmentId: d.id,
      ...row,
      label: name + ' · ' + row.label,
    }));
  });
}
function setCycle(s, actor, b) {
  admin(actor);
  const r = store(s);
  const e = device(s, b.clientId, b.equipmentId);
  const old = b.id && scoped(s, actor, 'cycle', b.clientId, b.id);
  ensure(!old || old.equipmentId === e.id, 409, stale);
  const component = text(b.component, 'Composant', 120, true);
  const base = day(b.base, true);
  const operation = choice(b.operation, ['Vérifier', 'Remplacer', 'Nettoyer', 'Tester'], 'Opération');
  const months = number(b.months, 1, 240, 'Période en mois');
  ensure(
    base <= today() && (!e.installed || base >= e.installed),
    400,
    'La dernière opération doit être comprise entre la pose et aujourd’hui.',
  );
  const current = r.list('cycle', b.clientId).filter((c) => c.equipmentId === e.id && c.id !== b.id);
  ensure(current.length < 32, 400, 'Limite de 32 périodicités par appareil.');
  ensure(
    !current.some((c) => clean(c.component) === clean(component) && c.operation === operation),
    409,
    'Ce cycle existe déjà.',
  );
  const data = { component, base, operation, months, equipmentId: e.id };
  const settings = { clientId: b.clientId, days: 3650 };
  return {
    id: old ? r.update('cycle', old.id, b.version, data, settings) : r.insert('cycle', data, settings),
  };
}
function label(s, actor, b) {
  admin(actor);
  const r = store(s);
  const e = device(s, b.clientId, b.equipmentId);
  let record = r.list('qr', b.clientId).find((x) => x.equipmentId === e.id);
  if (!record) {
    const code = 'ET-' + require('node:crypto').randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase();
    const id = r.insert('qr', { equipmentId: e.id, code }, { clientId: b.clientId, days: 3650 });
    record = r.get('qr', id);
  }
  return { code: record.code };
}
function lookup(s, actor, b) {
  const code = clean(text(b.code, 'Code', 32, true));
  ensure(/^ET-[0-9A-F]{24}$/.test(code), 400, 'Étiquette Terrain invalide.');
  const found = store(s)
    .list('qr')
    .find((q) => q.code === code);
  ensure(found && site(s, actor, found.clientId), 404, 'Étiquette inconnue ou hors de vos sites.');
  locate(s, actor, found.clientId);
  const e = device(s, found.clientId, found.equipmentId);
  return { clientId: e.clientId, equipmentId: e.id };
}
function mobileCodes(s, tour) {
  const labels = {};
  for (const siteId of new Set(tour.items.map((i) => i.site.id))) {
    const available = new Set(
      tour.items.filter((i) => i.site.id === siteId).flatMap((i) => i.equipment.map((e) => e.id)),
    );
    for (const q of store(s).list('qr', siteId))
      if (available.has(q.equipmentId)) labels[q.code] = q.equipmentId;
  }
  return labels;
}

const canSee = (actor, plan) =>
  actor.role === 'admin' || plan.grants.some((g) => g.id === actor.id && g.version === actor.version);
const metadata = ({ id, version, building, floor, offline }) => ({ id, version, building, floor, offline });
function readMap(s, actor, row) {
  ensure(canSee(actor, row), 403, forbidden);
  const ids = new Map(
    s
      .where('SELECT * FROM equipment WHERE clientId=?', row.clientId)
      .filter(active)
      .map((e) => [e.id, e]),
  );
  return {
    ...metadata(row),
    clientId: row.clientId,
    image: row.image,
    points: row.points
      .filter((p) => ids.has(p.equipmentId))
      .map((p) => ({ ...p, kind: ids.get(p.equipmentId).kind, name: ids.get(p.equipmentId).name })),
    ...(actor.role === 'admin'
      ? { grants: row.grants.filter((g) => s.get('users', g.id)?.version === g.version).map((g) => g.id) }
      : {}),
  };
}
function saveMap(s, actor, b) {
  admin(actor);
  const r = store(s);
  const old = b.id && scoped(s, actor, 'niveau', b.clientId, b.id);
  const others = r.list('niveau', b.clientId).filter((m) => m.id !== b.id);
  const building = text(b.building, 'Bâtiment', 80, true);
  const floor = text(b.floor, 'Niveau', 80, true);
  ensure(others.length < 12, 400, 'Limite de douze plans par site.');
  ensure(
    !others.some((m) => clean(m.floor) === clean(floor) && clean(m.building) === clean(building)),
    409,
    'Ce niveau existe déjà.',
  );
  const existing = old && !b.image;
  const image = existing
    ? old.image
    : 'data:image/jpeg;base64,' + require('./plans').image(b.image).toString('base64');
  ensure(
    image.length + others.reduce((sum, m) => sum + m.image.length, 0) <= 10 * 1024 * 1024,
    413,
    'Limite des plans du site atteinte. Réduisez les images.',
  );
  ensure(Array.isArray(b.points) && b.points.length <= 500, 400, 'Maximum de 500 repères par plan.');
  ensure(Array.isArray(b.grants) && b.grants.length <= 500, 400, 'Liste des techniciens incorrecte.');
  ensure(
    !old || !b.image || (!b.points.length && !b.grants.length),
    409,
    'Videz les autorisations et repères avant un changement d’image.',
  );
  const seen = new Set();
  const points = b.points.map((raw) => {
    const p = object(raw),
      equipmentId = identifier(p.equipmentId);
    const e = device(s, b.clientId, equipmentId);
    ensure(!seen.has(e.id), 400, 'Un appareil ne peut être placé qu’une fois par plan.');
    seen.add(e.id);
    const point = { equipmentId, x: number(p.x, 0, 10000, 'Abscisse'), y: number(p.y, 0, 10000, 'Ordonnée') };
    if (p.cone) {
      ensure(e.kind === 'Vidéo', 400, 'Choisissez un équipement vidéo.');
      point.cone = {
        angle: number(p.cone.angle, 0, 359, 'Orientation'),
        width: number(p.cone.width, 1, 180, 'Ouverture'),
        reach: number(p.cone.reach, 1, 100, 'Portée'),
      };
    }
    return point;
  });
  const grants = [...new Set(b.grants)].map((id) => {
    const u = s.get('users', identifier(id));
    ensure(u?.role === 'tech' && u.active, 400, 'Technicien inactif ou inconnu.');
    return { id: u.id, version: u.version };
  });
  const data = { building, floor, image, points, grants, offline: bool(b.offline) };
  const settings = { clientId: b.clientId, days: 1095 };
  return {
    id: old ? r.update('niveau', old.id, b.version, data, settings) : r.insert('niveau', data, settings),
  };
}
function offline(s, actor, b, log) {
  ensure(actor.role === 'tech', 403, forbidden);
  rights.requireRight(s, actor, 'tournee_hors_ligne');
  const date = day(b.day, true);
  const sites = new Set(
    s
      .where('SELECT * FROM jobs WHERE userId=? AND day=?', actor.id, date)
      .filter((j) => currentOwner(j) && ['active', 'planned'].includes(j.status))
      .map((j) => j.clientId),
  );
  const saved = [];
  let bytes = 0,
    skipped = 0;
  for (const clientId of sites) {
    locate(s, actor, clientId);
    for (const row of store(s).list('niveau', clientId)) {
      if (!row.offline || !canSee(actor, row)) continue;
      if (bytes + row.image.length > 6 * 1024 * 1024 || saved.length === 24) {
        skipped++;
        continue;
      }
      bytes += row.image.length;
      saved.push(readMap(s, actor, row));
      log('plan-vu', clientId);
    }
  }
  return { maps: saved, skipped, until: Date.now() + 86400000 };
}
function checkMaps(s, actor, b) {
  ensure(actor.role === 'tech', 403, forbidden);
  rights.requireRight(s, actor, 'tournee_hors_ligne');
  const date = day(b.day, true);
  ensure(Array.isArray(b.maps) && b.maps.length <= 24, 400, forbidden);
  const sites = new Set(
    s
      .where('SELECT * FROM jobs WHERE userId=? AND day=?', actor.id, date)
      .filter((j) => currentOwner(j) && ['active', 'planned'].includes(j.status))
      .map((j) => j.clientId),
  );
  const ok = [];
  for (const m of b.maps) {
    const row = store(s).get('niveau', identifier(object(m).id));
    if (
      row &&
      row.offline &&
      row.version === m.version &&
      row.clientId === m.clientId &&
      canSee(actor, row) &&
      sites.has(row.clientId) &&
      site(s, actor, row.clientId)
    )
      ok.push(row.id);
  }
  return { ok };
}
function jobForReceipt(s, actor, clientId, jobId) {
  rights.requireRight(s, actor, 'telecharger_pdf');
  const job = s.get('jobs', identifier(jobId));
  ensure(
    currentOwner(job) &&
      currentOwner(s.get('clients', clientId)) &&
      job.clientId === clientId &&
      job.status === 'done' &&
      job.type === 'Installation' &&
      job.snapshot &&
      rights.canReadJob(s, actor, job),
    403,
    forbidden,
  );
  return rights.projectJob(s, actor, job);
}
function reception(s, actor, b) {
  // La clôture de la dernière visite retire l'accès courant au site. Le rapport reste
  // consultable selon le périmètre historique. Il ne donne aucun droit sur les plans.
  const job = jobForReceipt(s, actor, identifier(b.clientId), b.jobId);
  const r = store(s);
  const list = r.list('pv', job.clientId);
  const pv = current(list, job.id);
  const plans = site(s, actor, job.clientId)
    ? r
        .list('niveau', job.clientId)
        .filter((m) => canSee(actor, m))
        .map(metadata)
    : [];
  return {
    visits: [
      { id: job.id, date: job.date, pv: pv?.id, version: pv?.version, cancelled: cancelled(list, job.id) },
    ],
    plans,
  };
}
function prepare(s, actor, b) {
  const job = jobForReceipt(s, actor, identifier(b.clientId), b.jobId);
  ensure(!current(store(s).list('pv', b.clientId), job.id), 409, 'Réception déjà enregistrée.');
  const warranty = day(b.warranty);
  ensure(!warranty || warranty >= job.date, 400, 'La garantie ne peut pas commencer avant la pose.');
  const trained = bool(b.trained);
  const details = text(b.details, 'Formation', 1000, trained);
  const reserves = text(b.reserves, 'Réserves', 2500);
  const decision = choice(b.decision, ['Sans réserve', 'Avec réserves', 'Refusée'], 'Réception');
  ensure(
    (decision === 'Sans réserve') === !reserves,
    400,
    'Précisez les réserves ou le motif du refus, ou choisissez une réception sans réserve.',
  );
  const maps = b.maps || [];
  ensure(
    Array.isArray(maps) && maps.length <= 12 && new Set(maps).size === maps.length,
    400,
    'Liste de plans invalide.',
  );
  const plans = maps.map((id) => {
    const row = scoped(s, actor, 'niveau', b.clientId, id);
    ensure(canSee(actor, row), 403, forbidden);
    return { ...metadata(row), marks: hash(readMap(s, actor, row).points) };
  });
  const snap = job.snapshot;
  // Pas de copie durable du plan ni de ses libellés dans le procès-verbal.
  const doc = {
    jobId: job.id,
    trained,
    details,
    reserves,
    warranty,
    decision,
    plans: plans.map(({ id, version, marks }) => ({ id, version, marks })),
  };
  const view = {
    ...doc,
    plans,
    date: job.date,
    company: snap.company,
    site: snap.client.name,
    customer: snap.customerName,
    summary: job.summary,
    equipment: snap.equipment.map(simpleEquipment),
    lines: job.lines.map((l) => ({
      equipmentId: l.equipmentId,
      checks: l.checks || [],
      photos: l.photos || [],
      replacement: l.replacement?.description || '',
    })),
  };
  return { doc, view, stamp: hash([job.version, view]) };
}
function receipt(s, actor, b, demo) {
  const { doc, stamp } = prepare(s, actor, b);
  ensure(b.confirm === true && b.stamp === stamp, 409, 'Relisez le procès-verbal avant signature.');
  const ink = JSON.parse(require('./rapports').signature(b.signature) || 'null');
  ensure(ink, 400, 'La signature du client est obligatoire pour ce document.');
  const id = store(s).insert('pv', { ...doc, ink, demo }, { clientId: b.clientId, days: 3650 });
  return { id };
}
function cancel(s, actor, b) {
  admin(actor);
  const clientId = identifier(b.clientId);
  const r = store(s);
  const doc = r.get('pv', identifier(b.id));
  ensure(doc && doc.clientId === clientId, 404, 'Réception introuvable.');
  jobForReceipt(s, actor, clientId, doc.jobId);
  ensure(!doc.cancelled, 409, 'Réception déjà annulée.');
  const reason = text(b.reason, 'Motif de l’annulation', 500, true);
  // Même échéance qu’à la signature : l’annulation ne prolonge pas la conservation.
  const days = Math.round((Date.parse(doc.expires) - Date.parse(localDay())) / 86400000);
  r.update(
    'pv',
    doc.id,
    b.version,
    { ...doc, cancelled: { on: localDay(), by: actor.id, reason } },
    { days },
  );
  return { id: doc.id };
}
function printable(s, actor, id) {
  const doc = store(s).get('pv', identifier(id));
  ensure(doc, 404, 'Réception introuvable.');
  const job = jobForReceipt(s, actor, doc.clientId, doc.jobId);
  const plans = doc.plans.map((m) => {
    const file = store(s).get('niveau', m.id);
    if (!file || file.clientId !== doc.clientId || file.version !== m.version) return null;
    ensure(
      site(s, actor, doc.clientId) && canSee(actor, file),
      403,
      'Accès à un plan joint révoqué. Contactez le responsable.',
    );
    const plan = readMap(s, actor, file);
    return hash(plan.points) === m.marks ? plan : null;
  });
  return { doc, job, plans, stamp: hash([doc.version, job, plans.map((p) => p?.version || 0)]) };
}
function view(s, actor, clientId) {
  const r = store(s);
  const machines = health(s, actor, clientId);
  const plans = r
    .list('niveau', clientId)
    .filter((m) => canSee(actor, m))
    .map(metadata);
  const pv = r.list('pv', clientId);
  const visits = rights.has(s, actor, 'telecharger_pdf')
    ? s
        .where('SELECT * FROM jobs WHERE clientId=? ORDER BY day DESC', clientId)
        .filter(
          (j) =>
            currentOwner(j) &&
            j.type === 'Installation' &&
            j.status === 'done' &&
            j.snapshot &&
            rights.canReadJob(s, actor, j),
        )
        .map((j) => {
          const doc = current(pv, j.id);
          return {
            id: j.id,
            date: j.date,
            pv: doc?.id,
            version: doc?.version,
            cancelled: cancelled(pv, j.id),
          };
        })
    : [];
  return { machines, plans, visits };
}
function service({ database: s, signedIn, security, demo = false }) {
  store(s);
  return async (req, res, path) => {
    function read() {
      const me = signedIn(req);
      const current = me && s.get('users', me.id);
      ensure(current?.active && ['admin', 'tech'].includes(current.role), 403, forbidden);
      return current;
    }
    const actor = read();
    const check = () => {
      const u = read();
      ensure(actor.id === u.id && actor.role === u.role, 403, forbidden);
      return u;
    };
    const key = path.slice('/api/parc/'.length);
    if (req.method === 'GET') {
      ensure(key.startsWith('pdf/'), 404, 'Document inconnu.');
      const id = identifier(key.slice(4));
      const input = printable(s, actor, id);
      const bytes = await require('./parc-pdf').receipt(s, input);
      ensure(printable(s, check(), id).stamp === input.stamp, 409, stale);
      security.log(actor, 'parc-pdf', 'clients', input.doc.clientId);
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Cache-Control': 'private, no-store',
        'Content-Disposition': `attachment; filename="Reception-${id.slice(0, 8)}.pdf"`,
      });
      return res.end(bytes);
    }
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    if (['cycle', 'delete-cycle', 'label', 'save-plan', 'delete-plan', 'cancel-receipt'].includes(key))
      admin(actor);
    const b = object(await readJson(req, key === 'save-plan' ? 2700 * 1024 : 180 * 1024));
    const user = check();
    const log = (event, id = b.clientId) => security.log(user, 'parc-' + event, 'clients', id);
    const result = s.atomic(() => {
      if (key === 'lookup') return lookup(s, user, b);
      if (key === 'offline') return offline(s, user, b, log);
      if (key === 'check') return checkMaps(s, user, b);
      if (key === 'reception') return reception(s, user, b);
      if (key === 'preview') return (({ stamp, view }) => ({ stamp, view }))(prepare(s, user, b));
      if (key === 'receipt') {
        const result = receipt(s, user, b, demo);
        log('reception');
        return result;
      }
      if (key === 'cancel-receipt') {
        const result = cancel(s, user, b);
        log('reception-annulee');
        return result;
      }
      const id = locate(s, user, b.clientId).id;
      if (key === 'site') return view(s, user, id);
      if (key === 'plan' || key === 'verify') {
        const row = scoped(s, user, 'niveau', id, b.id);
        ensure(canSee(user, row), 403, forbidden);
        ensure(row.version === b.version, 409, stale);
        if (key === 'verify') return { ok: true };
        log('plan-vu');
        return readMap(s, user, row);
      }
      admin(user);
      if (key === 'label') {
        const q = label(s, user, b);
        log('etiquette');
        return q;
      }
      if (key === 'cycle') {
        const result = setCycle(s, user, b);
        log('cycle');
        return result;
      }
      if (key === 'save-plan') {
        const result = saveMap(s, user, b);
        log('plan');
        return result;
      }
      ensure(['delete-cycle', 'delete-plan'].includes(key), 404, 'Opération inconnue.');
      const kind = key === 'delete-cycle' ? 'cycle' : 'niveau';
      const row = scoped(s, user, kind, id, b.id);
      store(s).remove(kind, row.id, b.version);
      log('suppression');
      return { ok: true };
    });
    return json(res, result);
  };
}
module.exports = { service, overview, mobileCodes };
