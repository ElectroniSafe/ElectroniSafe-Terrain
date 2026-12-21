// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { ensure } = v;
const { json, readJson } = require('./http');
const { canReadJob } = require('./droits');
const key = 'controls.templates';
const states = ['conforme', 'defaut', 'non_teste'];
const priorities = ['normale', 'haute', 'urgente'];
const stages = ['ouvert', 'piece', 'devis', 'planifie', 'visite', 'refuse', 'clos'];
const stale = 'Le dossier a changé. Actualisez avant d’enregistrer.';
const denied = 'Accès au suivi refusé.';
const defaults = {
  Alarme: [
    'Détection et transmission',
    'Autoprotection',
    'Sirène et signalisation',
    'Alimentation de secours',
  ],
  Vidéo: [
    'Champ de vision et netteté',
    'Vision nocturne',
    'Enregistrement et relecture',
    'Date et heure des images',
  ],
};
function templates(store) {
  const saved = store.setting(key);
  if (saved) return JSON.parse(saved);
  const initial = { version: 1 };
  for (const [kind, labels] of Object.entries(defaults))
    initial[kind] = labels.map((label, i) => ({ id: kind[0] + i, label }));
  return initial;
}
function configure(store, user, body) {
  ensure(user.role === 'admin', 403, denied);
  const current = templates(store);
  ensure(body.version === current.version, 409, stale);
  const updated = { version: current.version + 1 };
  for (const kind of Object.keys(defaults)) {
    const names = body[kind];
    ensure(Array.isArray(names) && names.length <= 20, 400, 'Limite de 20 points par famille.');
    const seen = new Set();
    updated[kind] = names.map((raw) => {
      const label = v.text(raw, 'Point de contrôle', 120, true);
      const normalized = label.normalize('NFKC').toLowerCase();
      ensure(!/[\r\n]/.test(label) && !seen.has(normalized), 400, 'Point de contrôle en double ou invalide.');
      seen.add(normalized);
      return current[kind].find((entry) => entry.label === label) || { id: randomUUID(), label };
    });
  }
  store.set(key, JSON.stringify(updated));
  return updated;
}

function schema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS service_cases(
   id TEXT PRIMARY KEY, originId TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
   equipmentId TEXT NOT NULL, checkId TEXT NOT NULL,
   workId TEXT REFERENCES jobs(id) ON DELETE SET NULL, version INTEGER NOT NULL DEFAULT 1,
   data TEXT NOT NULL, UNIQUE(originId,equipmentId,checkId)
 );
 CREATE INDEX IF NOT EXISTS cases_work ON service_cases(workId);
 CREATE TRIGGER IF NOT EXISTS cases_archive AFTER UPDATE OF data ON jobs
   WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL
   BEGIN DELETE FROM service_cases WHERE originId=NEW.id; END;`);
}
function parseChecks(store, models, raw, line, previous, clientId) {
  const before = previous?.checks || [];
  if (raw === undefined) {
    if (before.length)
      line.checks = before.map((check) => {
        if (!check.photo) return check;
        const src = previous.photos[check.photo - 1];
        const photo = line.photos.indexOf(src) + 1;
        ensure(photo, 409, 'Conservez la photo du contrôle ou modifiez le contrôle avant de la retirer.');
        return { ...check, photo };
      });
    return;
  }
  ensure(Array.isArray(raw) && raw.length <= 40, 400, 'Liste de contrôles invalide.');
  if (!raw.length) return;
  const item = store.get('equipment', line.equipmentId);
  ensure(item?.clientId === clientId && !item.archivedOn && !item.retiredOn, 400, 'Matériel inconnu.');
  const known = [...before, ...(models[item.kind] || [])];
  const seen = new Set();
  line.checks = raw.map((entry) => {
    const { id, state, note, resolved, photo } = v.object(entry);
    const model = known.find((c) => c.id === id);
    ensure(model, 409, 'Les contrôles ont changé. Actualisez la visite.');
    ensure(!seen.has(id), 400, 'Contrôle en double.');
    seen.add(id);
    const record = {
      id,
      label: model.label,
      state: v.choice(state, states, 'Résultat'),
      note: v.text(note, 'Note', 750),
      photo: v.number(photo ?? 0, 0, line.photos.length, 'Photo du contrôle'),
      resolved: v.bool(resolved),
    };
    ensure(!record.resolved || state === 'defaut', 400, 'Seul un défaut peut être corrigé sur place.');
    return record;
  });
}
function event(user, data, note) {
  return {
    at: new Date().toISOString(),
    actor: user.id,
    stage: data.stage,
    ownerId: data.ownerId,
    priority: data.priority,
    note,
    part: data.part,
    quote: data.quote,
  };
}
function write(store, row, data, workId = row.workId) {
  store.db
    .prepare('UPDATE service_cases SET data=?,workId=?,version=version+1 WHERE id=?')
    .run(JSON.stringify(data), workId, row.id);
}
function check(store, user, body, job, existing, id) {
  const models = templates(store);
  const previous = new Map((existing?.lines || []).map((l) => [l.equipmentId, l]));
  const sent = new Map((body.lines || []).map((l) => [l.equipmentId, l]));
  for (const line of job.lines) {
    parseChecks(
      store,
      models,
      sent.get(line.equipmentId)?.checks,
      line,
      previous.get(line.equipmentId),
      job.clientId,
    );
    previous.delete(line.equipmentId);
  }
  // Un ancien client peut omettre complètement une ligne sans travaux libres.
  for (const old of previous.values())
    if (old.checks?.length) {
      ensure(
        job.clientId === existing.clientId && job.lines.length < 500,
        409,
        'Vérifiez les lignes de contrôle avant le changement de site.',
      );
      job.lines.push(structuredClone(old));
    }
  if (job.status !== 'done') return;
  schema(store.db);
  for (const line of job.lines)
    for (const test of line.checks || []) {
      if (test.state !== 'defaut' || test.resolved) continue;
      const data = { stage: 'ouvert', priority: 'normale', ownerId: '', part: '', quote: '', history: [] };
      data.history.push(event(user, data, 'Défaut non résolu à la clôture.'));
      store.db
        .prepare('INSERT INTO service_cases(id,originId,equipmentId,checkId,data) VALUES(?,?,?,?,?)')
        .run(randomUUID(), id, line.equipmentId, test.id, JSON.stringify(data));
    }
  for (const row of store.db.prepare('SELECT * FROM service_cases WHERE workId=?').all(id)) {
    const data = JSON.parse(row.data);
    if (['clos', 'refuse'].includes(data.stage)) continue;
    data.stage = 'visite';
    data.history.push(event(user, data, 'Dépannage réalisé. Vérifier la résolution.'));
    write(store, row, data);
  }
}
function actor(store, user) {
  const current = user?.id && store.get('users', user.id);
  ensure(current?.active && ['admin', 'tech'].includes(current.role), 403, denied);
  return current;
}
function project(store, user, row) {
  const data = JSON.parse(row.data);
  const origin = store.get('jobs', row.originId);
  if (!origin || origin.archivedOn || origin.status !== 'done') return null;
  const site = store.get('clients', origin.clientId);
  if (!site || site.archivedOn) return null;
  const admin = user.role === 'admin';
  if (!admin && (!canReadJob(store, user, origin) || (data.ownerId !== user.id && origin.userId !== user.id)))
    return null;
  const line = origin.lines.find((l) => l.equipmentId === row.equipmentId);
  const check = line?.checks?.find((c) => c.id === row.checkId);
  if (!check) return null;
  const item = origin.snapshot?.equipment.find((e) => e.id === row.equipmentId);
  const work = row.workId && store.get('jobs', row.workId);
  const visible = work && !work.archivedOn && (admin || work.userId === user.id);
  const shared = {
    id: row.id,
    version: row.version,
    originId: row.originId,
    site: origin.snapshot?.client.name || site.name,
    date: origin.date,
    equipment: [item?.name, item?.serial, item?.location].filter(Boolean).join(' · '),
    label: check.label,
    note: check.note,
    photo: check.photo ? line.photos[check.photo - 1] || null : null,
    removed: !!(check.photo && !line.photos[check.photo - 1]),
    stage: data.stage,
    priority: data.priority,
    work: visible ? { id: work.id, status: work.status, date: work.date, time: work.time } : undefined,
  };
  if (!admin)
    return {
      ...shared,
      mine: data.ownerId === user.id,
      history: data.history.map((h) => ({
        at: h.at,
        stage: h.stage,
        note: h.actor === user.id ? h.note : '',
      })),
    };
  return { ...shared, ...data, duration: site.maintenanceMinutes || 60 };
}
function cases(store, me) {
  const user = actor(store, me);
  schema(store.db);
  return store.db
    .prepare('SELECT * FROM service_cases ORDER BY rowid DESC')
    .all()
    .map((row) => project(store, user, row))
    .filter(Boolean);
}
function update(store, user, id, body, security) {
  schema(store.db);
  const row = store.db.prepare('SELECT * FROM service_cases WHERE id=?').get(v.identifier(id));
  ensure(row && project(store, user, row), 403, denied);
  ensure(body.version === row.version, 409, stale);
  const data = JSON.parse(row.data);
  const admin = user.role === 'admin';
  if (!admin)
    ensure(
      data.ownerId === user.id &&
        Object.keys(body).every((k) => ['version', 'note'].includes(k)) &&
        !['clos', 'refuse'].includes(data.stage),
      403,
      denied,
    );
  const note = v.text(body.note, 'Commentaire', 750, !admin);
  let workId = row.workId;
  if (admin) {
    const stage = v.choice(body.stage, stages, 'État SAV');
    const work = row.workId && store.get('jobs', row.workId);
    const active = work && work.status !== 'done';
    ensure(stage !== 'visite' || work?.status === 'done', 409, 'Le dépannage doit être terminé.');
    ensure(
      !active || stage === 'planifie',
      409,
      'Terminez ou retirez le dépannage planifié avant cette transition.',
    );
    ensure(!['clos', 'refuse'].includes(stage) || note, 400, 'Indiquez le motif de clôture ou de refus.');
    ensure(!['clos', 'refuse'].includes(data.stage) || note, 400, 'Indiquez pourquoi ce suivi est modifié.');
    data.priority = v.choice(body.priority, priorities, 'Priorité');
    data.ownerId = body.ownerId ? v.identifier(body.ownerId) : '';
    if (data.ownerId)
      ensure(store.get('users', data.ownerId)?.active, 400, 'Responsable inactif ou inconnu.');
    data.part = v.text(body.part, 'Pièce à commander', 250, stage === 'piece');
    data.quote = v.text(body.quote, 'Référence du devis', 150, stage === 'devis');
    data.stage = stage;
    if (stage === 'planifie' && !active) {
      ensure(data.ownerId, 400, 'Sélectionnez le responsable du dépannage.');
      const origin = store.get('jobs', row.originId);
      const c = project(store, user, row);
      const appointment = {
        clientId: origin.clientId,
        userId: data.ownerId,
        type: 'Dépannage',
        status: 'planned',
        date: v.day(body.date, true),
        time: body.time,
        duration: v.number(body.duration, 1, 1440, 'Durée'),
        lines: [],
        notes: `SAV ${row.id.slice(0, 8).toUpperCase()} · ${c.equipment} · ${c.label}\n${c.note}`,
      };
      ensure(appointment.date >= require('./business').today(), 400, 'Planifiez une date à venir.');
      const created = require('./business').mutate(store, user, 'jobs', 'POST', null, appointment);
      workId = created.id;
      security.log(user, 'plan', 'jobs', workId);
    }
  }
  data.history.push(event(user, data, note));
  write(store, row, data, workId);
  security.log(user, 'sav', 'jobs', row.originId);
  return { ok: true };
}
function service({ database, signedIn, security }) {
  schema(database.db);
  return async function route(req, res, path) {
    const before = actor(database, signedIn(req));
    if (req.method === 'GET' && path === '/api/controles/sav')
      return json(res, { cases: cases(database, before) });
    ensure(req.method === 'PUT', 405, 'Méthode non autorisée.');
    const body = v.object(await readJson(req));
    const result = database.atomic(() => {
      const user = actor(database, signedIn(req));
      ensure(before.id === user.id, 403, denied);
      if (path === '/api/controles/modeles') {
        const config = configure(database, user, body);
        security.log(user, 'controle', 'settings', 'controls');
        return config;
      }
      const match = /^\/api\/controles\/sav\/([a-zA-Z0-9_-]+)$/.exec(path);
      ensure(match, 404, 'Suivi introuvable.');
      return update(database, user, match[1], body, security);
    });
    return json(res, result);
  };
}
module.exports = { templates, check, service, update };
