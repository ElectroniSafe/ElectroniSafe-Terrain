// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID } = require('node:crypto');
const { ensure, object, identifier, number, text } = require('./validation');
const { readJson, json } = require('./http');
const { actor, ledger, grant } = require('./simplicite');
const { currentOwner } = require('./sites');
const { plus } = require('./conservation');
const geo = require('./geographie');
const p = require('./periode');
const denied = 'La recherche à proximité n’est pas autorisée.';
const stale = 'Le créneau ou le planning a changé. Relancez la recherche.';
const min = 60000;
// Délai laissé au responsable pour répondre à une demande, borné par le début du créneau proposé.
const approvalDelay = 24 * 60 * min;
// Heures et jours dans le fuseau de l'entreprise (TERRAIN_TZ, Europe/Paris par défaut),
// jamais dans celui du serveur : un hébergement réglé sur UTC ne décale pas les horaires.
function zone() {
  const wanted = process.env.TERRAIN_TZ || 'Europe/Paris';
  try {
    new Intl.DateTimeFormat('fr-FR', { timeZone: wanted });
    return wanted;
  } catch {
    return 'Europe/Paris';
  }
}
function zoned(at) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone(),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(at))
      .map((x) => [x.type, x.value]),
  );
  return {
    date: parts.year + '-' + parts.month + '-' + parts.day,
    minutes: +parts.hour * 60 + +parts.minute,
  };
}
// Instant correspondant à une date et une heure locales de l'entreprise.
function instant(date, time) {
  const [y, m, d] = date.split('-').map(Number),
    target = p.minute(time);
  const wanted = Date.UTC(y, m - 1, d) + target * min;
  let at = wanted;
  for (let i = 0; i < 3; i++) {
    const seen = zoned(at),
      [sy, sm, sd] = seen.date.split('-').map(Number);
    at -= Date.UTC(sy, sm - 1, sd) + seen.minutes * min - wanted;
  }
  return at;
}
function windowFor(s, u, at) {
  const { date, minutes: start } = zoned(at);
  const worker = p.profile(p.read(s, 'worker', u.id) || p.defaultWorker);
  if (
    !p.open(worker, date) ||
    start < worker.start ||
    start >= worker.end ||
    (start >= worker.lunch && start < worker.resume)
  )
    return null;
  if (s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='service_hours' AND type='table'").get()) {
    const hours = s.db
      .prepare(
        'SELECT day,end,pause FROM service_hours WHERE userId=? AND (day=? OR end IS NULL) ORDER BY start DESC LIMIT 1',
      )
      .get(u.id, date);
    if (hours && (hours.day !== date || hours.end != null || hours.pause != null)) return null;
  }
  const jobs = s
    .where("SELECT * FROM jobs WHERE userId=? AND json_extract(data,'$.status')<>'done'", u.id)
    .filter(currentOwner);
  if (
    jobs.some(
      (j) => j.status === 'active' || j.timer?.runningSince || (j.date === date && p.minute(j.time) <= start),
    )
  )
    return null;
  const next = jobs.filter((j) => j.date === date).sort((a, b) => a.time.localeCompare(b.time))[0];
  let finish = Math.min(worker.end, next ? p.minute(next.time) : 1440);
  if (worker.lunch > start) finish = Math.min(finish, worker.lunch);
  const end = next
    ? s.get('clients', next.clientId)
    : require('./departs').read(s, u.id) || require('./routes').settings(s).base;
  const destination = end && geo.position(end);
  if ((end && !geo.located(destination)) || (next && !end)) return null;
  return {
    date,
    start,
    finish,
    destination,
    returnTo: next ? 'visite suivante' : end ? 'point de retour' : 'point de départ choisi',
  };
}
function origin(s, u, b, date) {
  if (b.from) {
    const j = s.get('jobs', identifier(b.from));
    ensure(currentOwner(j) && j.userId === u.id && j.date === date && j.status === 'done', 403, denied);
    return geo.position(
      j.snapshot ? { ...j.snapshot.client, ...j.snapshot.position } : s.get('clients', j.clientId) || {},
    );
  }
  return geo.position({ city: text(b.city, 'Commune', 100, true), zip: text(b.zip, 'Code postal', 5) });
}
function waitFor(s, j) {
  return require('./dossiers')
    .records(s, 'engagements')
    .list('attente', j.clientId)
    .find((x) => x.jobId === j.id);
}
function eligible(s, j, access, date, at) {
  if (
    !currentOwner(j) ||
    j.status !== 'planned' ||
    j.userId !== null ||
    j.type !== 'Maintenance' ||
    j.date > plus(date, 0, access.advance) ||
    j.timer ||
    j.summary ||
    j.signature ||
    j.lines?.length ||
    j.next
  )
    return;
  const site = s.get('clients', j.clientId);
  if (!currentOwner(site) || !currentOwner(s.get('customers', site.customerId))) return;
  if (j.contractId) {
    const c = s.get('contracts', j.contractId);
    if (!currentOwner(c) || c.clientId !== site.id || c.start > date || c.end < date) return;
  }
  const waiting = waitFor(s, j);
  if (waiting && (date < waiting.from || date > waiting.to)) return;
  if (require('./portail').held(s, j, at)) return;
  if (
    s.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='espace_visits'").get() &&
    s.db.prepare('SELECT 1 FROM espace_visits WHERE jobId=?').get(j.id)
  )
    return;
  if (
    s.db
      .prepare(
        "SELECT 1 FROM extension_records WHERE clientId=? AND domain='chantiers' AND kind='chantier' AND instr(data,?)>0",
      )
      .get(site.id, j.id)
  )
    return;
  return site;
}
function fit(s, u, j, site, w, time, back) {
  const start = p.minute(time),
    end = start + j.duration;
  if (end + back + 10 > w.finish) return false;
  const onsite = s.where(
    "SELECT * FROM jobs WHERE clientId=? AND userId IS NOT NULL AND (day BETWEEN date(?,'-1 day') AND ? OR json_extract(data,'$.status')='active')",
    site.id,
    w.date,
    w.date,
  );
  if (
    onsite.some((x) => {
      if (!currentOwner(x) || x.status === 'done') return false;
      if (x.status === 'active' || x.timer?.runningSince) return true;
      const from = p.minute(x.time) - (x.date === w.date ? 0 : 1440);
      return from < end && from + x.duration > start;
    })
  )
    return false;
  const slot = { ...j, userId: u.id, date: w.date, time };
  return p.available(s, slot) && !require('./ressources').stockMissing(s, slot).length;
}
function suggest(s, u, b, access, at) {
  const radius = number(b.radius, 1, 50, 'Rayon'),
    limit = number(b.minutes, 15, 480, 'Temps libre');
  const w = windowFor(s, u, at);
  if (!w)
    return {
      rows: [],
      reason:
        'Vérifiez la fin de votre visite en cours, les horaires de service, la pause et le lieu de votre prochain rendez-vous.',
    };
  const point = origin(s, u, b, w.date);
  ensure(geo.located(point), 400, 'Lieu inconnu ou ambigu. Précisez la commune et son code postal.');
  w.finish = Math.min(w.finish, w.start + limit);
  const rows = [],
    due = plus(w.date, 0, access.advance);
  const pending = new Set(
    ledger(s)
      .list('demande')
      .filter((d) => d.until > at)
      .map((d) => d.jobId),
  );
  const jobs = s.where(
    "SELECT * FROM jobs WHERE userId IS NULL AND day<=? AND json_extract(data,'$.status')='planned'",
    due,
  );
  for (const j of jobs) {
    if (pending.has(j.id)) continue;
    const site = eligible(s, j, access, w.date, at);
    if (!site) continue;
    const position = geo.position(site),
      go = geo.local(point, position);
    if (!go || go.km > radius) continue;
    const back = geo.local(position, w.destination || point);
    const start = w.start + go.minutes + 10;
    if (start >= w.finish) continue;
    const time = p.clock(start);
    if (!fit(s, u, j, site, w, time, back.minutes)) continue;
    // Le point de départ choisi et les coordonnées ne figurent ni dans le résultat ni dans le dossier.
    const offer = {
      userId: u.id,
      accessId: access.id,
      accessVersion: access.version,
      jobId: j.id,
      jobVersion: j.version,
      siteVersion: site.version,
      date: w.date,
      time,
      back: back.minutes,
      hasReturn: !!w.destination,
      travel: go.minutes,
      until: at + 5 * min,
    };
    rows.push({
      offer,
      city: site.city || 'Secteur proche',
      due: j.date,
      km: Math.ceil(go.km),
      travel: go.minutes,
      back: back.minutes,
      duration: j.duration,
      time,
      total: start + j.duration + back.minutes + 10 - w.start,
    });
  }
  rows.sort((a, b) => a.travel - b.travel || a.due.localeCompare(b.due) || a.total - b.total);
  return {
    rows: rows.slice(0, 10),
    finish: p.clock(w.finish),
    returnTo: w.returnTo,
    reason: rows.length
      ? ''
      : 'Aucune maintenance disponible dans ce rayon et ce créneau, trajets et marge compris.',
  };
}
function verify(s, d, at, late = false) {
  ensure(d && d.until > at, 409, stale);
  const u = s.get('users', d.userId),
    access = grant(s, u);
  ensure(access && access.id === d.accessId && access.version === d.accessVersion, 403, denied);
  const w = windowFor(s, u, at),
    j = s.get('jobs', d.jobId);
  ensure(w && w.date === d.date && j && j.version === d.jobVersion, 409, stale);
  const site = eligible(s, j, access, w.date, at);
  ensure(site && site.version === d.siteVersion && d.hasReturn === !!w.destination, 409, stale);
  const back = w.destination ? geo.local(geo.position(site), w.destination)?.minutes : d.back;
  // Validation tardive par le responsable : l'arrivée est recalculée depuis maintenant
  // (10 min pour partir + aller estimé), jamais avancée, puis le créneau est revérifié.
  const time = late ? p.clock(Math.max(p.minute(d.time), w.start + (d.travel ?? 0) + 10)) : d.time;
  ensure(back != null && back <= d.back && fit(s, u, j, site, w, time, back), 409, stale);
  return { u, access, j, time };
}
function act(s, by, key, b, offers, at, security) {
  const r = ledger(s);
  let d;
  if (key === 'choisir') {
    ensure(grant(s, by), 403, denied);
    d = offers.get(identifier(b.ref));
    ensure(d && d.userId === by.id, 409, stale);
    ensure(
      !r.list('demande').some((x) => x.until > at && (x.jobId === d.jobId || x.userId === by.id)),
      409,
      'Une demande est déjà en cours.',
    );
  } else {
    ensure(['accepter', 'refuser', 'annuler'].includes(key), 404, 'Commande inconnue.');
    d = r.get('demande', b.id);
    ensure(d && d.version === b.version, 409, stale);
    ensure(key === 'annuler' ? by.id === d.userId : by.role === 'admin', 403, denied);
    r.remove('demande', d.id, d.version);
    if (key !== 'accepter') {
      security.log(by, 'proximite-' + key, 'jobs', d.jobId);
      return { ok: true };
    }
  }
  const { u, j, access, time } = verify(s, d, at, key === 'accepter');
  if (key === 'choisir' && (access.mode === 'proposer' || b.requestApproval === true)) {
    // La demande a son propre délai : jusqu'au début du créneau proposé, 24 h au plus.
    const until = Math.min(at + approvalDelay, instant(d.date, d.time));
    ensure(until > at, 409, stale);
    const id = r.insert('demande', { ...d, until }, { clientId: j.clientId, days: 2 });
    security.log(by, 'proximite-demande', 'jobs', j.id);
    return { pending: true, id, until };
  }
  ensure(b.confirm === true, 400, 'Confirmez l’accord du client et le temps de trajet.');
  // Pas de droit d’écriture général sur le planning. Les trois champs viennent du serveur.
  const changed = { ...j, userId: u.id, date: d.date, time };
  require('./business').checkSchedule(s, changed, j.id);
  require('./travaux').transition(s, j, changed);
  s.update('jobs', j.id, changed);
  const waiting = waitFor(s, j);
  if (waiting) require('./dossiers').records(s, 'engagements').remove('attente', waiting.id, waiting.version);
  security.log(by, 'proximite-' + (key === 'choisir' ? 'prise' : 'accord'), 'jobs', j.id);
  return { ok: true, id: j.id };
}
function service({ database: s, signedIn, security, suspended, clock = Date.now }) {
  const user = (req) => actor(s, signedIn(req), suspended);
  const offers = new Map();
  let cleanTimer;
  function trim() {
    for (const [id, d] of offers) if (d.until <= clock()) offers.delete(id);
    clearTimeout(cleanTimer);
    if (offers.size)
      cleanTimer = setTimeout(
        trim,
        Math.max(1, Math.min(...Array.from(offers.values(), (v) => v.until)) - clock()),
      ).unref();
  }
  return async (req, res, path) => {
    const before = user(req),
      key = path.slice('/api/proximite/'.length);
    if (req.method === 'GET' && key === 'demandes') {
      const admin = before.role === 'admin';
      ensure(admin || grant(s, before), 403, denied);
      const now = clock();
      // Le technicien voit aussi ses demandes expirées sans réponse, jusqu'à leur purge (24 h après).
      const rows = ledger(s)
        .list('demande')
        .filter((d) => (admin ? d.until > now : d.userId === before.id))
        .map((d) => {
          const { id, version, until, time, jobId, userId } = d;
          return {
            id,
            version,
            until,
            time,
            ...(until <= now ? { expired: true } : {}),
            ...(admin ? { jobId, userId } : {}),
          };
        });
      return json(res, { rows });
    }
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req, 1700));
    const result = s.atomic(() => {
      const current = user(req),
        at = clock();
      ensure(current.id === before.id, 403, denied);
      trim();
      if (key === 'chercher') {
        const access = grant(s, current);
        ensure(access, 403, denied);
        const answer = suggest(s, current, b, access, at);
        for (const [id, d] of offers) if (d.userId === current.id) offers.delete(id);
        answer.rows = answer.rows.map(({ offer, ...row }) => {
          const ref = randomUUID();
          if (offers.size >= 500) offers.delete(offers.keys().next().value);
          offers.set(ref, offer);
          return { ...row, ref };
        });
        trim();
        return answer;
      }
      return act(s, current, key, b, offers, at, security);
    });
    if (key === 'choisir') offers.delete(b.ref);
    return json(res, result);
  };
}
module.exports = { service, zoned, instant };
