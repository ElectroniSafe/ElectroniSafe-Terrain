// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash } = require('node:crypto');
const { isIPv4 } = require('node:net');
const { ensure, text, day, choice, identifier, object, bool } = require('./validation');
const { records } = require('./dossiers');
const { json, readJson } = require('./http');
const { currentOwner } = require('./sites');
const { site } = require('./perimetre');
const team = require('./equipe');
const rights = require('./droits');
const { plus } = require('./conservation');
const { today } = require('./business');
const { anniversary } = require('../public/consommation');
const logistics = require('./logistique');
const atelier = require('./atelier');
const access = 'Accès indisponible pour ce compte.';
const obsolete = 'Données modifiées ou expirées. Rechargez cet écran.';
const age = { days: 1095 };
const rFor = (s) => records(s, 'patrimoine');
const hash = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
const key = (t) =>
  String(t || '')
    .trim()
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .toUpperCase();
const modelKey = (e) => JSON.stringify([key(e.brand), key(e.model)]);
const clean = (value, label, n = 150, required = true) => {
  const out = text(value, label, n, required);
  ensure(
    !/[\p{Cf}\u0000-\u0008\u000b-\u001f]|(?:mot de passe|password|token|secret|clé privée|code d’accès)\s*[=:]|:\/\/\S+@/iu.test(
      out,
    ),
    400,
    'Retirez les données d’accès et caractères de contrôle.',
  );
  return out;
};
const allowed = (s, u, c) => currentOwner(s.get('clients', c)) && site(s, u, c);
const live = (e) => currentOwner(e) && !e.retiredOn;
const userList = (s) =>
  s
    .list('users')
    .filter((u) => u.active && u.role === 'tech' && !team.limit(s, u.id))
    .map(({ id, name }) => ({ id, name }));
const position = (s, id) => {
  const e = s.get('equipment', identifier(id));
  ensure(live(e), 409, obsolete);
  return e;
};
const publicDevice = ({ id, name, model, brand, location, serial, catalogId }) => ({
  id,
  name,
  model,
  brand,
  location,
  serial,
  catalogId,
});
const own = (s, b) => {
  const e = position(s, b.equipmentId);
  ensure(e.clientId === b.clientId, 403, access);
  return e;
};
const catalog = (s) => s.list('catalog').filter((c) => c.library?.active !== false && c.model);
function find(rows, id) {
  const x = rows.find((x) => x.id === identifier(id));
  ensure(x, 409, obsolete);
  return x;
}
const currentEquipment = (s, id) => s.where('SELECT * FROM equipment WHERE clientId=?', id).filter(live);
function model({ s, b, r, now }) {
  const c = find(catalog(s), b.catalogId);
  const sale = day(b.sale),
    support = day(b.support),
    known = day(b.known, true);
  ensure(known <= now, 400, 'Date de vérification future.');
  const target = b.target ? find(catalog(s), b.target) : null;
  ensure(!target || target.id !== c.id, 400, 'Choisissez une autre référence.');
  const data = {
    catalogId: c.id,
    modelKey: modelKey(c),
    known,
    sale,
    support,
    parts: choice(b.parts, ['Non vérifié', 'Disponibles', 'Indisponibles'], 'Pièces'),
    firmware: clean(b.firmware, 'Version de référence', 80, false),
    source: clean(b.source, 'Source vérifiée', 300),
    target: target?.id || '',
    targetKey: target ? modelKey(target) : '',
    conditions: clean(b.conditions, 'Contraintes et preuve de compatibilité', 800, !!target),
    verified: !!target && bool(b.verified),
  };
  const prior = r.list('model').find((o) => o.catalogId === c.id);
  return prior ? r.update('model', prior.id, prior.version, data, age) : r.insert('model', data, age);
}
function device({ s, b, r, now }) {
  const e = own(s, b),
    old = r.list('device', e.clientId).find((x) => x.equipmentId === e.id);
  const details = {
    equipmentId: e.id,
    modelKey: modelKey(e),
    generation: clean(b.generation, 'Génération', 60, false),
    firmware: clean(b.firmware, 'Version observée', 80, false),
    environment: choice(
      b.environment,
      ['Non précisé', 'Intérieur', 'Extérieur', 'Milieu humide', 'Milieu poussiéreux'],
      'Environnement',
    ),
    date: now,
  };
  return old
    ? r.update('device', old.id, old.version, details, age)
    : r.insert('device', details, { ...age, clientId: e.clientId });
}
function cycle({ s, r, b, user, now }) {
  const job = s.get('jobs', identifier(b.jobId));
  ensure(
    job &&
      currentOwner(job) &&
      job.clientId === b.clientId &&
      job.status !== 'done' &&
      job.date === now &&
      (user.role === 'admin' || job.userId === user.id),
    403,
    access,
  );
  const row = find(records(s, 'parc').list('cycle', b.clientId), b.id);
  const device = position(s, row.equipmentId);
  ensure(
    row.operation === 'Remplacer' && row.base < job.date && device.clientId === job.clientId,
    409,
    obsolete,
  );
  const old = r.list('pending', b.clientId).find((x) => x.jobId === job.id && x.cycleId === row.id);
  if (b.cancel && old) return r.remove('pending', old.id, old.version);
  ensure(!old && b.confirm === true, 409, 'Remplacement déjà préparé ou non confirmé.');
  return r.insert(
    'pending',
    { cycleId: row.id, jobId: job.id, userId: job.userId, date: now, original: row.version },
    { clientId: job.clientId, days: 2 },
  );
}
function finishCycles(s, job, id) {
  if (!s.suite || !s.extensions || !require('./dossiers').present(s) || job.status !== 'done') return;
  const r = rFor(s),
    parc = records(s, 'parc');
  for (const x of r.list('pending', job.clientId).filter((x) => x.jobId === id)) {
    const c = parc.get('cycle', x.cycleId);
    if (
      c &&
      c.clientId === job.clientId &&
      c.version === x.original &&
      c.operation === 'Remplacer' &&
      x.userId === job.userId &&
      job.date === x.date &&
      job.lines.some((l) => l.equipmentId === c.equipmentId && l.action?.trim())
    ) {
      parc.update('cycle', c.id, c.version, { ...c, base: job.date }, { days: 3650 });
      r.insert(
        'performed',
        { jobId: id, component: c.component, equipmentId: c.equipmentId, date: job.date },
        { days: 1095, clientId: job.clientId },
      );
    }
    r.remove('pending', x.id, x.version);
  }
}
function profile(s, now) {
  const models = catalog(s),
    refs = rFor(s).list('model'),
    settings = new Map(
      rFor(s)
        .list('device')
        .map((x) => [x.equipmentId, x]),
    );
  const sites = new Map(
    s
      .list('clients')
      .filter(currentOwner)
      .map((c) => [c.id, c.name]),
  );
  const grouped = new Map();
  for (const c of models) {
    const code = modelKey(c);
    grouped.set(code, grouped.has(code) ? null : c);
  }
  return s
    .list('equipment')
    .filter((e) => currentOwner(e) && sites.has(e.clientId))
    .map((e) => {
      const k = modelKey(e);
      const c = e.catalogId ? models.find((c) => c.id === e.catalogId && modelKey(c) === k) : grouped.get(k);
      const source = c && refs.find((x) => x.catalogId === c.id && x.modelKey === k);
      const item = settings.get(e.id),
        local = item?.modelKey === k && item.clientId === e.clientId ? item : null;
      const alerts = [];
      if (source?.support && source.support <= now) alerts.push('Fin de support documentée');
      if (source?.sale && source.sale <= now) alerts.push('Fin de commercialisation documentée');
      if (source?.parts === 'Indisponibles') alerts.push('Pièces indisponibles');
      if (source?.firmware && local?.firmware && source.firmware !== local.firmware)
        alerts.push('Version à vérifier');
      const candidate =
        source?.target && models.find((z) => z.id === source.target && modelKey(z) === source.targetKey);
      return {
        id: e.id,
        clientId: e.clientId,
        site: sites.get(e.clientId),
        ...publicDevice(e),
        catalogId: c?.id || '',
        retired: e.retiredOn || '',
        installed: e.installed || '',
        local,
        alerts,
        source,
        candidate: candidate ? [candidate.brand, candidate.model].filter(Boolean).join(' ') : '',
        verified: !!(candidate && source.verified),
      };
    });
}
function campaign({ r, b, d, now }) {
  const batch = d.devices.filter(
    (e) => !e.retired && e.catalogId === identifier(b.catalogId) && e.alerts.length,
  );
  ensure(batch.length && b.confirm === true, 409, 'Aucun appareil concerné ou validation absente.');
  const description = clean(b.description, 'Objet', 300);
  const existing = r.list('proposal');
  const bySite = new Map();
  for (const e of batch) {
    if (!bySite.has(e.clientId)) bySite.set(e.clientId, []);
    bySite.get(e.clientId).push(e.id);
  }
  let id;
  for (const [clientId, ids] of bySite) {
    if (
      existing.some(
        (p) => p.clientId === clientId && p.catalogId === b.catalogId && p.description === description,
      )
    )
      continue;
    id = r.insert(
      'proposal',
      { catalogId: b.catalogId, equipment: ids, description, date: now },
      { clientId, days: 180 },
    );
  }
  ensure(id, 409, 'Propositions déjà préparées.');
  return id;
}
function analysis(s, devices, now) {
  const jobs = s
    .list('jobs')
    .filter((j) => currentOwner(j) && j.status === 'done' && j.date <= now)
    .sort((a, b) => a.date.localeCompare(b.date));
  const grouped = new Map(),
    index = new Map(),
    durations = new Map(),
    last = new Map();
  const diff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const series = (id, p) => JSON.stringify([id, p.kind, key(p.ref)]);
  const add = (m, k, n) => m.set(k, (m.get(k) || 0) + n);
  for (const x of devices) {
    const tag = [x.brand, x.model, x.local?.generation, x.local?.environment]
      .map((y) => y || '—')
      .join(' · ');
    if (!grouped.has(tag))
      grouped.set(tag, { label: tag, units: 0, defects: 0, replaced: 0, days: 0, lives: 0, visits: 0 });
    const g = grouped.get(tag);
    g.units++;
    if (x.retired && x.installed && x.installed <= x.retired) {
      g.days += diff(x.retired, x.installed);
      g.lives++;
    }
    index.set(x.id, { g, x });
  }
  for (const j of jobs)
    for (const l of j.lines || []) {
      const record = index.get(l.equipmentId);
      if (!record || record.x.clientId !== j.clientId) continue;
      const { g, x } = record;
      g.visits++;
      if (!g.first) g.first = j.date;
      g.last = j.date;
      if (l.replacement) g.replaced++;
      g.defects += (l.checks || []).filter((c) => c.state === 'defaut').length;
      for (const p of l.changes || []) {
        const id = series(x.id, p),
          base = last.get(id);
        if (base && j.date > base) {
          const k = JSON.stringify([modelKey(x), p.kind, key(p.ref)]);
          const value = durations.get(k) || { sum: 0, n: 0 };
          value.sum += diff(j.date, base);
          value.n++;
          durations.set(k, value);
        }
        last.set(id, j.date);
      }
    }
  const horizon = plus(now, 0, 90);
  const inv = logistics.inventory(s);
  const stock = new Map(inv.items.map((i) => [i.norm, i])),
    incoming = new Map();
  for (const o of records(s, 'logistique').list('order'))
    if (!o.cancelled && o.expected <= horizon)
      for (const l of o.lines) add(incoming, l.itemId, l.qty - l.received);
  const rows = new Map();
  for (const e of s.list('equipment')) {
    if (!live(e) || !index.has(e.id)) continue;
    for (const p of e.power || []) {
      const ref = p.kind + ':' + key(p.ref);
      const it = stock.get(ref);
      if (!rows.has(ref))
        rows.set(ref, {
          ref: p.ref,
          kind: p.kind,
          scheduled: 0,
          estimated: 0,
          unknown: 0,
          free: it ? Math.max(0, it.free) : 0,
          incoming: incoming.get(it?.id) || 0,
          reserved: inv.held.filter((h) => h.itemId === it?.id).reduce((n, x) => n + x.qty, 0),
          tracked: !!it,
          samples: 0,
        });
      const row = rows.get(ref);
      const alone = e.power.filter((q) => q.kind === p.kind).length === 1;
      const base = [
        last.get(series(e.id, p)),
        e.installed,
        alone && (p.kind === 'pile' ? e.battery : e.accumulator),
      ]
        .filter(Boolean)
        .sort()
        .pop();
      const duration = p.months || (p.source?.trim() && p.replacementMonths);
      const observed = durations.get(JSON.stringify([modelKey(e), p.kind, key(p.ref)]));
      const expected = duration && base && anniversary(base, duration);
      row.samples = Math.max(row.samples, observed?.n || 0);
      if (expected && expected <= horizon) row.scheduled += p.qty;
      else if (base && observed?.n >= 3 && plus(base, 0, Math.round(observed.sum / observed.n)) <= horizon)
        row.estimated += p.qty;
      else if (!expected && (!base || !observed || observed.n < 3)) row.unknown += p.qty;
    }
  }
  return {
    horizon,
    history: [...grouped.values()],
    demand: [...rows.values()].map((x) => ({
      ...x,
      net: Math.max(0, x.scheduled + x.estimated - x.free - x.incoming),
    })),
  };
}
function article({ s, b, r, now }) {
  const c = find(catalog(s), b.catalogId);
  const title = clean(b.title, 'Titre');
  const base = {
    catalogId: c.id,
    modelKey: modelKey(c),
    title,
    body: clean(b.body, 'Procédure', 4000),
    offline: bool(b.offline),
    validUntil: day(b.validUntil, true),
  };
  ensure(
    base.validUntil >= now && base.validUntil <= plus(now, 0, 1094),
    400,
    'Validité de la procédure hors période.',
  );
  const old = r.list('article').find((x) => x.catalogId === c.id && key(x.title) === key(title));
  const data = { ...base, revision: (old?.revision || 0) + 1, date: now };
  const id = old ? r.update('article', old.id, old.version, data, age) : r.insert('article', data, age);
  if (b.suggestionId) {
    const note = r.get('suggestion', b.suggestionId);
    ensure(note?.articleId === old?.id && note?.revision === old?.revision && note, 409, obsolete);
    r.remove('suggestion', note.id, note.version);
  }
  return id;
}
function relevant(s, r, equipment, now) {
  const models = new Map(catalog(s).map((c) => [c.id, modelKey(c)]));
  return r
    .list('article')
    .filter(
      (a) =>
        models.get(a.catalogId) === a.modelKey &&
        a.validUntil >= now &&
        equipment.some((e) => e.catalogId === a.catalogId && modelKey(e) === a.modelKey),
    );
}
// L’empreinte est transmise dans l’état connecté, jamais la liste globale des procédures.
function stamp(s, actor) {
  if (!s.suite || !s.extensions || !actor?.id || !require('./dossiers').present(s)) return '';
  const user = s.get('users', actor.id);
  if (
    !user?.active ||
    user.role !== 'tech' ||
    team.limit(s, user.id) ||
    !rights.has(s, user, 'tournee_hors_ligne')
  )
    return '';
  const jobs = s
    .where('SELECT * FROM jobs WHERE userId=?', user.id)
    .filter((x) => currentOwner(x) && x.status !== 'done' && allowed(s, user, x.clientId));
  const ids = new Set(jobs.map((x) => x.clientId));
  const equipment = s.list('equipment').filter((e) => ids.has(e.clientId) && live(e));
  const docs = relevant(s, rFor(s), equipment, today()).filter((x) => x.offline);
  return hash([
    user.id,
    jobs.map((x) => [x.id, x.clientId, x.date]),
    equipment.map((x) => [x.id, x.clientId, x.catalogId, modelKey(x)]),
    docs.map((x) => [x.id, x.version, x.validUntil]),
  ]);
}
function offline(s, actor, tour) {
  const user = s.get('users', actor.id);
  ensure(user?.role === 'tech' && user.active && rights.has(s, user, 'tournee_hors_ligne'), 403, access);
  const until = Date.now() + 86400000,
    docs = [];
  if (!s.suite || !s.extensions || team.limit(s, user.id)) return { until, docs };
  const visited = new Set();
  let bytes = 0,
    skipped = 0;
  for (const item of tour.items) {
    const clientId = item.site.id,
      job = s.get('jobs', item.job.id);
    if (
      visited.has(clientId) ||
      !currentOwner(job) ||
      job.userId !== user.id ||
      job.clientId !== clientId ||
      job.status === 'done' ||
      !allowed(s, user, clientId)
    )
      continue;
    visited.add(clientId);
    const equipment = currentEquipment(s, clientId).filter((e) => item.equipment.some((x) => x.id === e.id));
    for (const a of relevant(s, rFor(s), equipment, today())) {
      if (!a.offline) continue;
      const doc = { clientId, title: a.title, body: a.body, revision: a.revision, validUntil: a.validUntil };
      const n = Buffer.byteLength(JSON.stringify(doc));
      if (bytes + n > 300 * 1024) {
        skipped++;
        continue;
      }
      docs.push(doc);
      bytes += n;
    }
  }
  return { until, docs, skipped, stamp: stamp(s, actor) };
}
function suggestion({ b, d, r, user }) {
  const a = find(d.articles, b.id);
  ensure(
    !r
      .list('suggestion')
      .some((x) => x.userId === user.id && x.articleId === a.id && x.revision === a.revision),
    409,
    'Correction déjà transmise.',
  );
  return r.insert(
    'suggestion',
    { userId: user.id, articleId: a.id, revision: a.revision, body: clean(b.body, 'Correction', 4000) },
    { clientId: b.clientId, days: 90 },
  );
}
function grant({ s, b, r }) {
  const tech = find(userList(s), b.userId);
  const old = r.list('grant', b.clientId).find((g) => g.userId === tech.id);
  if (old) return r.remove('grant', old.id, old.version);
  return r.insert('grant', { userId: tech.id }, { clientId: b.clientId, days: 90 });
}
function folder({ b, r, now }) {
  const category = choice(
    b.category,
    ['Plan', 'Réception', 'Schéma', 'Notice', 'Essais', 'Garantie', 'Réserve'],
    'Catégorie',
  );
  const building = clean(b.building, 'Bâtiment', 80),
    title = clean(b.title, 'Titre');
  const previous = r
    .list('document', b.clientId)
    .filter(
      (x) => x.category === category && key(x.building) === key(building) && key(x.title) === key(title),
    )
    .pop();
  ensure(
    !b.shared || (!['Plan', 'Schéma'].includes(category) && b.confirm === true),
    400,
    'Les plans et schémas sont internes. Confirmez les documents destinés au client.',
  );
  const body = clean(b.body, 'Contenu vérifié', 5000);
  if (b.shared)
    ensure(
      !/\b(?:\d{1,3}\.){3}\d{1,3}\b|https?:\/\//i.test(body + ' ' + title + ' ' + building),
      400,
      'Retirez les adresses techniques du document partagé.',
    );
  return r.insert(
    'document',
    {
      title,
      category,
      building,
      body,
      revision: (previous?.revision || 0) + 1,
      date: now,
      shared: bool(b.shared),
    },
    { clientId: b.clientId, days: 1095 },
  );
}
function network({ s, b, r, d, now }) {
  const e = own(s, b),
    old = b.id ? find(d.links, b.id) : null;
  if (b.id)
    ensure(old.equipmentId === e.id || old.alert, 409, 'Réaffectation réservée à une liaison à vérifier.');
  const cabinet = clean(b.cabinet, 'Coffret', 80, false),
    port = clean(b.port, 'Port', 80, false);
  const net = clean(b.net, 'Réseau', 80, false),
    ip = clean(b.ip, 'Adresse', 15, false);
  const zone = clean(b.zone, 'Zone ou entrée', 100, false),
    area = clean(b.area, 'Groupe ou pièce', 100, false);
  const cable = clean(b.cable, 'Repère du câble', 100, false);
  ensure(zone || ip || port || cable, 400, 'Renseignez un raccordement, une adresse ou une zone.');
  ensure(!ip || (net && isIPv4(ip)), 400, 'Réseau et adresse IPv4 déclarée requis.');
  ensure(!port || cabinet, 400, 'Précisez le coffret ou le panneau.');
  const rest = d.links.filter((x) => x.id !== b.id);
  ensure(
    !rest.some((x) => ip && x.ip === ip && key(x.net) === key(net)),
    409,
    'Cette adresse est déjà affectée sur le réseau déclaré.',
  );
  ensure(
    !rest.some((x) => port && key(x.port) === key(port) && key(x.cabinet) === key(cabinet)),
    409,
    'Port déjà raccordé sur ce coffret.',
  );
  ensure(!old || b.confirm === true, 400, 'Confirmez cette nouvelle correspondance.');
  const data = {
    equipmentId: e.id,
    device: e.name || e.model,
    location: e.location || '',
    date: now,
    cabinet,
    port,
    cable,
    net,
    ip,
    zone,
    area,
  };
  const settings = { ...age, clientId: e.clientId };
  if (!old) return r.insert('network', data, settings);
  r.insert(
    'lineHistory',
    {
      lineId: old.id,
      from: old.equipmentId,
      device: old.device,
      location: old.location,
      area: old.area,
      net: old.net,
      ip: old.ip,
      to: e.id,
      cabinet: old.cabinet,
      port: old.port,
      zone: old.zone,
      cable: old.cable,
      date: now,
    },
    settings,
  );
  return r.update('network', old.id, old.version, data, age);
}
function erase({ b, r }) {
  const kind = choice(b.kind, ['network', 'document', 'article', 'suggestion'], 'Nature');
  const row = r.get(kind, identifier(b.id));
  ensure(row && (row.clientId || '') === (b.clientId || ''), 403, access);
  if (kind === 'article')
    for (const note of r.list('suggestion'))
      if (note.articleId === row.id) r.remove('suggestion', note.id, note.version);
  if (kind === 'network')
    for (const prior of r.list('lineHistory', b.clientId))
      if (prior.lineId === row.id) r.remove('lineHistory', prior.id, prior.version);
  return r.remove(kind, row.id, row.version);
}
function permittedDocuments(d) {
  const map = new Map();
  for (const x of d.docs) map.set(JSON.stringify([key(x.title), key(x.building), x.category]), x);
  return [...map.values()].filter((x) => x.shared && !['Plan', 'Schéma'].includes(x.category));
}
function delivery({ b, d }) {
  ensure(
    Array.isArray(b.documents) &&
      b.documents.length &&
      b.documents.length <= 50 &&
      new Set(b.documents).size === b.documents.length,
    400,
    'Sélectionnez entre un et cinquante documents.',
  );
  const eligible = permittedDocuments(d);
  const rows = b.documents.map((id) => find(eligible, id));
  const lines = ['Dossier de remise', d.name, d.date];
  for (const doc of rows)
    lines.push(
      '',
      `${doc.building} · ${doc.category} · ${doc.title}`,
      `Version ${doc.revision} du ${doc.date}`,
      doc.body,
    );
  return { content: lines.join('\n') };
}
function state(s, user, clientId, now) {
  const admin = user.role === 'admin',
    r = rFor(s);
  if (clientId) {
    const c = s.get('clients', identifier(clientId));
    ensure(allowed(s, user, clientId), 403, access);
    const machines = currentEquipment(s, clientId);
    const cycles = records(s, 'parc')
      .list('cycle', clientId)
      .filter((x) => x.operation === 'Remplacer' && machines.some((e) => e.id === x.equipmentId));
    const jobs = s
      .where('SELECT * FROM jobs WHERE clientId=? AND day=?', clientId, now)
      .filter((j) => currentOwner(j) && j.status !== 'done' && j.userId && (admin || j.userId === user.id))
      .map(({ id, type, time }) => ({ id, type, time }));
    const pending = r
      .list('pending', clientId)
      .filter((x) => jobs.some((j) => j.id === x.jobId))
      .map(({ jobId, cycleId }) => ({ jobId, cycleId }));
    const grants = r.list('grant', clientId);
    const technical = admin || grants.some((x) => x.userId === user.id);
    const links = technical
      ? r.list('network', clientId).map((x) => {
          const e = machines.find((e) => e.id === x.equipmentId);
          return { ...x, alert: !e || x.location !== (e.location || '') };
        })
      : [];
    const d = {
      admin,
      clientId,
      name: c.name,
      date: now,
      technical,
      cycles,
      jobs,
      pending,
      devices: machines.map(publicDevice),
      articles: relevant(s, r, machines, now),
      links,
      history: technical ? r.list('lineHistory', clientId) : [],
      docs: technical ? r.list('document', clientId) : [],
    };
    if (admin) {
      d.devices = profile(s, now).filter((e) => e.clientId === clientId && !e.retired);
      d.users = userList(s);
      d.grants = grants;
      d.eligible = permittedDocuments(d).map(({ id }) => id);
    }
    return { ...d, version: hash(d) };
  }
  const sites = s
    .list('clients')
    .filter((c) => currentOwner(c) && (admin || site(s, user, c.id)))
    .map((c) => ({ id: c.id, name: c.name }));
  const d = { admin, date: now, sites, ...atelier.select(s, user, now) };
  if (admin) {
    const devices = profile(s, now);
    Object.assign(d, {
      devices,
      models: catalog(s).map(({ id, name, model, brand }) => ({ id, name, model, brand })),
      reviews: r.list('model'),
      proposals: r.list('proposal'),
      articles: r.list('article'),
      suggestions: r.list('suggestion'),
      ...analysis(s, devices, now),
    });
  }
  return { ...d, version: hash(d) };
}
const ops = {
  ...atelier.actions,
  model,
  device,
  cycle,
  campaign,
  article,
  suggestion,
  grant,
  folder,
  network,
  erase,
  export: delivery,
};
const siteOps = ['trace', 'device', 'cycle', 'suggestion', 'grant', 'folder', 'network', 'export'];
function service({ database: s, signedIn, security, suspended = false }) {
  if (!s.suite || !s.extensions) return async () => ensure(false, 403, access);
  const r = rFor(s);
  if (!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='stock_items'").get())
    require('./stocks').service({ database: s, signedIn, security });
  function read(req) {
    const id = signedIn(req)?.id;
    const actor = id && s.get('users', id);
    ensure(
      s.suite &&
        s.extensions &&
        !suspended &&
        actor?.active &&
        ['admin', 'tech'].includes(actor.role) &&
        !team.limit(s, id),
      403,
      access,
    );
    return actor;
  }
  return async (req, res, path) => {
    const actor = read(req),
      action = path.slice('/api/patrimoine/'.length);
    const check = () => {
      const next = read(req);
      ensure(next.id === actor.id && next.role === actor.role, 403, access);
      return next;
    };
    const admin = actor.role === 'admin';
    if (req.method === 'GET') {
      if (action === 'state') return json(res, state(s, actor, null, today()));
      if (action.startsWith('site/')) {
        const result = state(s, actor, identifier(action.slice(5)), today());
        if (result.technical) security.log(actor, 'pat-lecture', 'patrimoine', result.clientId);
        return json(res, result);
      }
      if (action.startsWith('loanpdf/')) {
        ensure(admin, 403, access);
        const id = identifier(action.slice(8)),
          loan = r.get('loan', id);
        ensure(loan && allowed(s, actor, loan.clientId), 403, access);
        const client = s.get('clients', loan.clientId);
        const pdf = await atelier.pdf(loan, client);
        check();
        ensure(
          r.get('loan', id)?.version === loan.version &&
            s.get('clients', loan.clientId)?.version === client.version,
          409,
          obsolete,
        );
        security.log(actor, 'pat-loanpdf', 'patrimoine', id);
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Cache-Control': 'private, no-store',
          'Content-Disposition': 'attachment; filename="pret.pdf"',
        });
        return res.end(pdf);
      }
      ensure(false, 404, 'Page inconnue.');
    }
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    ensure(Object.prototype.hasOwnProperty.call(ops, action), 404, 'Opération inconnue.');
    ensure(admin || ['accept', 'cycle', 'suggestion', 'trace'].includes(action), 403, access);
    const b = object(await readJson(req, 220 * 1024));
    const user = check();
    return json(
      res,
      s.atomic(() => {
        const isSite = siteOps.includes(action) || (action === 'erase' && !!b.clientId);
        const d = state(s, user, isSite ? identifier(b.clientId) : null, today());
        ensure(d.version === b.version, 409, obsolete);
        const result = ops[action]({ s, r, l: records(s, 'logistique'), b, d, user, now: d.date });
        security.log(user, 'pat-' + action, 'patrimoine', action === 'export' ? d.clientId : result);
        return action === 'export' ? result : { id: result };
      }),
    );
  };
}
module.exports = { service, finishCycles, offline, stamp };
