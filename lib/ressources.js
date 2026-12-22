// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, text, day, identifier, object, number, choice } = require('./validation');
const { currentOwner } = require('./sites');
const { plus } = require('./conservation');
const p = require('./periode');
const { mutate } = require('./business');
const geo = require('./geographie');
const { records } = require('./dossiers');
const digest = (x) => require('node:crypto').createHash('sha256').update(JSON.stringify(x)).digest('hex');
const clean = (v, label) => text(v, label, 90, true).normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
const staff = (s, id) => {
  const u = s.get('users', identifier(id));
  ensure(u?.active, 409, 'Intervenant inactif.');
  return u;
};
const checkSite = (s, id) =>
  ensure(currentOwner(s.get('clients', identifier(id))), 409, 'Site absent ou archivé.');
const jobAt = (s, id) => {
  const j = s.get('jobs', identifier(id));
  ensure(currentOwner(j) && j.status === 'planned', 409, 'Intervention planifiée requise.');
  checkSite(s, j.clientId);
  return j;
};
function required(s, r, clientId) {
  const rules = p.read(s, 'site', clientId);
  return [
    ...new Set([
      ...(rules?.skills || []).map((x) => x.toUpperCase()),
      ...r.list('exigence', clientId).map((x) => x.label),
    ]),
  ];
}
function missing(s, r, j) {
  const certs = r.list('habilitation');
  const supported = new Set([
    ...r.list('exigence', j.clientId).map((x) => x.label),
    ...certs.map((x) => x.label),
  ]);
  return required(s, r, j.clientId).filter(
    (x) =>
      supported.has(x) &&
      !certs.some((h) => h.label === x && h.userId === j.userId && h.from <= j.date && h.to >= j.date),
  );
}
function validateAssignment(s, j) {
  const r = records(s, 'engagements');
  ensure(!missing(s, r, j).length, 409, 'Une habilitation obligatoire est absente ou expirée à cette date.');
  if (j.id)
    for (const h of r.list('reservation').filter((x) => x.jobId === j.id)) {
      ensure(
        h.date === j.date && h.time === j.time && h.duration === j.duration,
        409,
        'Libérez la ressource réservée avant de déplacer le créneau.',
      );
    }
}
function stamp(day, time) {
  return Date.parse(day) / 60000 + p.minute(time);
}
const conflict = (a, b) => a.start < b.end && a.end > b.start;
const validDate = (now, value) => {
  const d = day(value, true);
  ensure(d >= now && d <= plus(now, 12), 400, 'Sélectionnez une date dans les douze mois à venir.');
  return d;
};
function add({ s, r, b, now, verb }) {
  if (verb === 'annuler') {
    const kind = choice(b.kind, ['reservation', 'astreinte', 'habilitation', 'exigence', 'attente'], 'Type');
    const item = r.get(kind, b.id);
    ensure(item, 409, 'Dossier absent.');
    r.remove(kind, b.id, b.version);
    return b.id;
  }
  if (verb === 'habilitation' || verb === 'exigence') {
    const label = clean(b.label, 'Habilitation');
    const site = verb === 'exigence';
    if (site) checkSite(s, b.clientId);
    else staff(s, b.userId);
    const from = site ? null : day(b.from, true),
      to = site ? null : day(b.to, true);
    if (!site)
      ensure(
        from <= to && to >= now && to <= plus(now, 120),
        400,
        'Validité incohérente ou au-delà de dix ans.',
      );
    ensure(
      !r
        .list(verb)
        .some(
          (x) =>
            x.label === label &&
            (site ? x.clientId === b.clientId : x.userId === b.userId && from <= x.to && to >= x.from),
        ),
      409,
      'Cette règle existe déjà.',
    );
    return r.insert(
      verb,
      site
        ? { label }
        : { label, userId: b.userId, from, to, proof: text(b.proof, 'Référence justificative', 120, true) },
      {
        clientId: site ? b.clientId : '',
        days: site ? 3650 : Math.min(3650, 365 + Math.ceil((Date.parse(to) - Date.parse(now)) / 86400000)),
      },
    );
  }
  if (verb === 'astreinte') {
    const date = validDate(now, b.date);
    const endDate = validDate(now, b.endDate);
    const team = clean(b.team, 'Secteur ou spécialité');
    const start = stamp(date, b.time),
      end = stamp(endDate, b.endTime);
    ensure(
      b.owner !== b.backup && end > start && end - start <= 7 * 1440,
      400,
      'Vérifiez les dates et choisissez deux personnes distinctes.',
    );
    for (const id of [b.owner, b.backup]) {
      const u = staff(s, id);
      ensure(
        require('./equipe').allowed(s, u, date) && require('./equipe').allowed(s, u, endDate),
        409,
        'Mission hors période.',
      );
    }
    ensure(
      !r.list('astreinte').some((h) => h.team === team && conflict(h, { start, end })),
      409,
      'Permanence déjà couverte.',
    );
    return r.insert(
      verb,
      { date, time: b.time, endTime: b.endTime, endDate, start, end, owner: b.owner, backup: b.backup, team },
      { days: 550 },
    );
  }
  if (verb === 'reservation') {
    const name = clean(b.name, 'Ressource');
    const maintenance = b.mode === 'maintenance';
    const j = maintenance ? null : jobAt(s, b.jobId);
    const date = validDate(now, maintenance ? b.date : j.date),
      time = maintenance ? b.time : j.time;
    const duration = maintenance ? number(b.duration, 1, 7 * 1440, 'Durée') : j.duration;
    const transfer = number(b.transfer, 0, 1440, 'Transfert');
    const start = stamp(date, time),
      end = start + duration + transfer;
    ensure(
      !r.list('reservation').some((x) => x.name === name && conflict(x, { start, end })),
      409,
      'Ressource déjà réservée, en transfert ou indisponible.',
    );
    return r.insert(
      'reservation',
      { name, date, time, duration, transfer, start, end, jobId: j?.id || '', maintenance },
      { clientId: j?.clientId || '', days: 550 },
    );
  }
  if (verb === 'attente') {
    const j = jobAt(s, b.jobId);
    ensure(
      !j.userId && !r.list('attente').some((a) => a.jobId === j.id),
      409,
      'Choisissez une visite en attente sans intervenant.',
    );
    const from = validDate(now, b.from),
      to = validDate(now, b.to);
    ensure(from <= to, 400, 'Dates inversées.');
    return r.insert(
      verb,
      { jobId: j.id, from, to, contact: text(b.contact, 'Préférence de rappel', 100) },
      { clientId: j.clientId, days: 550 },
    );
  }
  ensure(verb === 'depart', 404, 'Commande inconnue.');
  const j = jobAt(s, b.jobId);
  ensure(
    j.userId && j.date >= now && j.date <= plus(now, 12),
    409,
    'Visite attribuée à venir requise dans les douze mois.',
  );
  const checks = {};
  for (const k of ['access', 'docs', 'tools', 'rdv']) checks[k] = b[k] === true;
  return r.insert(
    verb,
    { jobId: j.id, userId: j.userId, revision: j.version, at: now, checks },
    { clientId: j.clientId, days: 550 },
  );
}
function prep(s, r, j) {
  const checks =
    r
      .list('depart', j.clientId)
      .reverse()
      .find((x) => x.jobId === j.id && x.revision === j.version && x.userId === j.userId)?.checks || {};
  const causes = missing(s, r, j).map((x) => 'Habilitation · ' + x);
  for (const [k, label] of Object.entries({
    access: 'Accès',
    docs: 'Documents',
    tools: 'Outillage',
    rdv: 'Rendez-vous',
  }))
    if (!checks[k]) causes.push(label + ' à confirmer');
  for (const x of stockMissing(s, j)) causes.push('Charger · ' + x);
  if (!p.available(s, j)) causes.push('Disponibilité à revoir');
  return { id: j.id, userId: j.userId, clientId: j.clientId, date: j.date, checks, causes };
}
function stockMissing(s, j) {
  const norm = (x) => x.trim().toUpperCase().normalize('NFC');
  const stock = require('./stocks').availability(s, j.userId);
  return (p.read(s, 'site', j.clientId)?.parts || [])
    .filter((part) => {
      const x = stock.filter((x) => norm(x.ref) === norm(part.ref));
      return x.length !== 1 || x[0].qty < part.qty;
    })
    .map((x) => x.ref);
}
function coupled(s) {
  return new Set(
    records(s, 'chantiers')
      .list('chantier')
      .flatMap((c) => (c.visits || []).filter((v) => v.jobIds?.length > 1).flatMap((v) => v.jobIds)),
  );
}
function ready(s, j) {
  if (!p.available(s, j) || stockMissing(s, j).length) return false;
  if (j.contractId) {
    const c = s.get('contracts', j.contractId);
    if (!currentOwner(c) || j.date < c.start || j.date > c.end) return false;
  }
  return p.fitsDay(s, j);
}
function routeCost(s, userId, date, extra) {
  const worker = {
    ...p.profile(p.read(s, 'worker', userId) || p.defaultWorker),
    base: require('./departs').read(s, userId) || require('./routes').settings(s).base,
  };
  const map = (j) => ({
    ...geo.position(s.get('clients', j.clientId)),
    id: j.id,
    duration: j.duration,
    at: p.minute(j.time),
  });
  const stops = s
    .where('SELECT * FROM jobs WHERE day=? AND userId=?', date, userId)
    .filter((j) => currentOwner(j) && j.status !== 'done')
    .map(map);
  if (extra) stops.push(map(extra));
  if (!stops.every(geo.located)) return null;
  const metrics = p.line(
    { worker, now: 0 },
    stops.sort((a, b) => a.at - b.at),
    geo.local,
  );
  return metrics
    ? { km: Math.round(metrics.km * 10) / 10, minutes: metrics.minutes, partial: !worker.base }
    : null;
}
function propose({ s, r, b, now }) {
  const date = validDate(now, b.date);
  const mode = choice(b.mode, ['absence', 'attente'], 'Simulation');
  const owner = staff(s, b.userId);
  const groups = coupled(s);
  const blocked = [],
    rows = [];
  if (mode === 'attente') {
    const duration = number(b.duration, 1, 1440, 'Durée');
    p.minute(b.time);
    for (const entry of r.list('attente').filter((h) => h.from <= date && h.to >= date)) {
      const j = s.get('jobs', entry.jobId);
      if (!currentOwner(j) || j.status !== 'planned' || j.userId || j.duration > duration || groups.has(j.id))
        continue;
      const next = { ...j, date, time: b.time, userId: owner.id };
      if (!ready(s, next)) continue;
      const cost = routeCost(s, owner.id, date, next);
      if (!cost) continue;
      rows.push({
        id: j.id,
        version: j.version,
        userId: owner.id,
        clientId: j.clientId,
        date,
        time: b.time,
        waitId: entry.id,
        cost,
      });
    }
    rows.sort((a, b) => a.cost.km - b.cost.km);
  } else {
    const team = s
      .list('users')
      .filter((u) => u.active && u.id !== owner.id && (!b.workerId || u.id === b.workerId));
    ensure(team.length <= 60, 400, 'Sélectionnez un remplaçant.');
    const work = s
      .where('SELECT * FROM jobs WHERE day=? AND userId=? ORDER BY id', date, owner.id)
      .filter((j) => currentOwner(j) && j.status === 'planned');
    ensure(work.length <= 40, 400, 'Trop de visites le même jour.');
    const deadlines = r.list('incident').filter((t) => !t.resolved);
    for (const j of work) {
      const refuse = (reason) => blocked.push({ id: j.id, clientId: j.clientId, reason });
      if (groups.has(j.id)) {
        refuse('Binôme ou équipe · revoir le chantier ensemble');
        continue;
      }
      const options = [];
      for (const u of team) {
        const next = { ...j, userId: u.id };
        if (!ready(s, next)) continue;
        const cost = routeCost(s, u.id, date, next);
        if (!cost) continue;
        const due = deadlines
          .filter((t) => t.clientId === j.clientId && !t.arrival && !t.breaks.some((b) => !b.to))
          .map((t) => t.due?.arrival)
          .filter(Boolean)
          .sort((a, b) => a - b)[0];
        const late = !!due && Date.parse(date + 'T' + j.time) > due;
        options.push({ userId: u.id, cost, late });
      }
      if (!options.length) {
        refuse('Horaires, trajets, habilitation ou stock incompatibles');
        continue;
      }
      options.sort((a, b) => a.cost.km - b.cost.km);
      rows.push({ id: j.id, version: j.version, date, time: j.time, clientId: j.clientId, options });
    }
  }
  return { mode, rows, blocked, stamp: digest([b.mode, b.date, b.time, rows, blocked]) };
}
function confirm({ s, r, b, now, actor, security }) {
  const input = object(b.input);
  const plan = propose({ s, r, b: input, now });
  ensure(
    b.confirm === true &&
      plan.stamp === b.stamp &&
      Array.isArray(b.assignments) &&
      b.assignments.length > 0 &&
      b.assignments.length <= (plan.mode === 'attente' ? 1 : plan.rows.length),
    409,
    'Simulation périmée ou vide.',
  );
  const selected = new Set();
  for (const a of b.assignments) {
    const { id, userId } = object(a);
    const item = plan.rows.find((x) => x.id === id);
    ensure(
      item &&
        !selected.has(id) &&
        (item.options ? item.options.some((o) => o.userId === userId) : item.userId === userId),
      409,
      'Proposition incorrecte.',
    );
    selected.add(id);
    const next = { ...jobAt(s, id), userId, date: item.date, time: item.time };
    ensure(ready(s, next), 409, 'La combinaison retenue crée un conflit de planning.');
    mutate(s, actor, 'jobs', 'PUT', id, next);
    if (item.waitId) {
      const wait = r.get('attente', item.waitId);
      r.remove('attente', wait.id, wait.version);
    }
    security.log(actor, 'engagement-planning', 'jobs', id);
  }
  return 'planning';
}
// Essai de chaque répartition dans une transaction systématiquement annulée, journal compris.
function compare(ctx) {
  const { s, b, r, now } = ctx;
  const input = object(b.input);
  const plan = propose({ s, r, b: input, now });
  ensure(
    plan.mode === 'absence' &&
      b.stamp === plan.stamp &&
      Array.isArray(b.scenarios) &&
      b.scenarios.length === 2,
    409,
    'Recalculez la simulation.',
  );
  return b.scenarios.map((items) => {
    ensure(Array.isArray(items) && items.length <= plan.rows.length, 400, 'Répartition incorrecte.');
    const people = [...new Set(items.map((a) => identifier(object(a).userId)))];
    const sum = () => {
      const costs = people.map((id) => routeCost(s, id, input.date));
      ensure(costs.every(Boolean), 409, 'Itinéraire indisponible.');
      return {
        km: Math.round(10 * costs.reduce((n, x) => n + x.km, 0)) / 10,
        minutes: costs.reduce((n, x) => n + x.minutes, 0),
        partial: costs.some((x) => x.partial),
      };
    };
    if (!items.length) return { error: 'Aucune visite retenue.' };
    s.db.exec('SAVEPOINT engagement_comparaison');
    try {
      const before = sum();
      confirm({
        ...ctx,
        b: { input, stamp: b.stamp, confirm: true, assignments: items },
        security: { log() {} },
      });
      const after = sum();
      const omitted = [...plan.blocked, ...plan.rows.filter((x) => !items.some((y) => y.id === x.id))];
      const late = plan.rows.filter((x) =>
        x.options.some((o) => o.late && items.some((y) => y.id === x.id && o.userId === y.userId)),
      );
      return {
        km: Math.round((after.km - before.km) * 10) / 10,
        minutes: after.minutes - before.minutes,
        partial: before.partial || after.partial,
        omitted: omitted.map((x) => x.clientId),
        late: late.map((x) => x.clientId),
      };
    } catch (e) {
      if (e.status === 409 || e.status === 400) return { error: e.message };
      throw e;
    } finally {
      s.db.exec('ROLLBACK TO engagement_comparaison; RELEASE engagement_comparaison');
    }
  });
}
function snapshot(s, r, now) {
  return {
    skills: r.list('habilitation'),
    rules: r.list('exigence'),
    duties: r.list('astreinte'),
    assets: r.list('reservation'),
    waiting: r.list('attente'),
    checks: s
      .list('jobs')
      .filter(
        (j) =>
          currentOwner(j) &&
          j.status === 'planned' &&
          j.userId &&
          j.date >= now &&
          j.date <= plus(now, 0, 30),
      )
      .map((j) => prep(s, r, j)),
  };
}
module.exports = { stockMissing, add, prep, compare, validateAssignment, confirm, propose, snapshot, stamp };
