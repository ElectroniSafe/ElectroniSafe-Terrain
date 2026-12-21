// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const v = require('./validation');
const { ensure, day, text, number, identifier, object } = v;
function list(input, max, label) {
  if (input === undefined) return [];
  ensure(
    Array.isArray(input) && input.length <= max,
    400,
    'Liste invalide ou trop longue pour ' + label + '.',
  );
  return input;
}
const geo = require('./geographie');
const departures = require('./departs');
const { mutate, today } = require('./business');
const { json, readJson } = require('./http');
const { randomUUID, createHash } = require('node:crypto');

const prefix = 'contraintes.v1.';
const revision = prefix + 'version';
const version = (s) => Number(s.setting(revision) || 0);
const key = (kind, id) => prefix + kind + '.' + id;
const table = (kind) => (kind === 'worker' ? 'users' : 'clients');
const normal = (value) => value.trim().toLocaleLowerCase('fr-FR');
const asDay = (date) => Date.parse(date + 'T00:00:00Z') / 86400000;
const dateAt = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
function clock(value) {
  return [Math.floor(value / 60), value % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
function minute(value) {
  ensure(typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value), 400, 'Horaire invalide.');
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}
function validateRule(kind, input) {
  const r = object(input);
  const a = minute(r.start),
    b = minute(r.end);
  ensure(a < b, 400, 'L’heure de fin doit suivre le début.');
  const weekdays = list(r.weekdays, 7, 'jours').map((d) => number(d, 0, 6, 'Jour'));
  ensure(
    weekdays.length && new Set(weekdays).size === weekdays.length,
    400,
    'Sélectionnez des jours distincts.',
  );
  const absence = list(r.absence, 32, 'absences').map((item) => {
    const from = day(object(item).from, true),
      to = day(item.to, true);
    ensure(from <= to, 400, 'Période d’indisponibilité inversée.');
    return { from, to };
  });
  const skills = [
    ...new Set(list(r.skills, 25, 'compétences').map((t) => normal(text(t, 'Compétence', 60, true)))),
  ];
  const rule = { start: r.start, end: r.end, weekdays, absence, skills };
  if (kind === 'worker' && (r.breakStart || r.breakEnd)) {
    const start = minute(r.breakStart),
      end = minute(r.breakEnd);
    ensure(a <= start && start < end && end <= b, 400, 'La pause doit être comprise dans la journée.');
    Object.assign(rule, { breakStart: r.breakStart, breakEnd: r.breakEnd });
  }
  if (kind === 'site') {
    rule.parts = list(r.parts, 30, 'articles').map((part) => ({
      ref: text(object(part).ref, 'Référence', 100, true),
      qty: number(part.qty, 1, 10000, 'Quantité'),
    }));
    ensure(
      new Set(rule.parts.map((p) => normal(p.ref))).size === rule.parts.length,
      400,
      'Regroupez les quantités par référence.',
    );
  }
  return rule;
}
const defaultWorker = {
  start: '08:30',
  end: '17:30',
  breakStart: '12:00',
  breakEnd: '13:00',
  weekdays: [1, 2, 3, 4, 5],
  skills: [],
  absence: [],
};
const defaultSite = {
  start: '00:00',
  end: '23:59',
  weekdays: [1, 2, 3, 4, 5, 6, 0],
  skills: [],
  absence: [],
  parts: [],
};
const read = (s, kind, id) => JSON.parse(s.setting(key(kind, id)) || 'null');
function removeRule(s, name, id) {
  if (name !== 'users' && name !== 'clients') return;
  const k = key(name === 'users' ? 'worker' : 'site', id);
  if (s.db.prepare('DELETE FROM settings WHERE key=?').run(k).changes)
    s.set(revision, String(version(s) + 1));
}
function saveRule(s, actor, security, body) {
  const kind = v.choice(body.kind, ['worker', 'site'], 'Cible');
  const id = identifier(body.id);
  ensure(body.version === version(s), 409, 'Les contraintes ont changé. Rouvrez ce formulaire.');
  const entry = s.get(table(kind), id);
  ensure(entry && !entry.archivedOn && entry.active !== false, 404, 'Intervenant ou site introuvable.');
  if (body.rule === null) removeRule(s, table(kind), id);
  else {
    s.set(key(kind, id), JSON.stringify(validateRule(kind, body.rule)));
    s.set(revision, String(version(s) + 1));
  }
  security.log(actor, 'contraintes-planning', table(kind), id);
}
function profile(rule) {
  return {
    ...rule,
    start: minute(rule.start),
    end: minute(rule.end),
    lunch: rule.breakStart ? minute(rule.breakStart) : 0,
    resume: rule.breakEnd ? minute(rule.breakEnd) : 0,
  };
}
const open = (r, date) =>
  r.weekdays.includes(new Date(date + 'T00:00:00Z').getUTCDay()) &&
  !r.absence.some((p) => date >= p.from && date <= p.to);
const outside = (r, start, end) => start < r.start || end > r.end || (start < r.resume && end > r.lunch);
function validateAssignment(s, j) {
  if (s.suite) require('./engagements').validateAssignment(s, j);
  if (s.suite)
    ensure(
      !require('./portail').overlap(s, j),
      409,
      'Un client détient une option temporaire sur ce créneau.',
    );
  ensure(
    require('./equipe').allowed(s, s.get('users', j.userId), j.date),
    409,
    'Date en dehors de la mission autorisée.',
  );
  const worker = read(s, 'worker', j.userId),
    site = read(s, 'site', j.clientId);
  const start = minute(j.time),
    end = start + j.duration;
  if (worker)
    ensure(
      open(worker, j.date) && !outside(profile(worker), start, end),
      409,
      'Intervenant indisponible sur ce créneau. Vérifiez ses horaires, congés et pauses.',
    );
  if (site) {
    ensure(
      open(site, j.date) && !outside(profile(site), start, end),
      409,
      'Le site est indisponible sur ce créneau.',
    );
    ensure(
      site.skills.every((skill) => worker?.skills.includes(skill)),
      409,
      'Compétences requises manquantes pour ce site.',
    );
  }
}
function checkAssignment(s, job, existing) {
  if (!job.userId || job.status !== 'planned') return;
  if (existing && ['date', 'time', 'duration', 'clientId', 'userId'].every((f) => job[f] === existing[f]))
    return;
  validateAssignment(s, job);
}
function available(s, j) {
  if (!j || typeof j.userId !== 'string' || typeof j.clientId !== 'string') return false;
  if (
    !s.get('users', j.userId)?.active ||
    !s.get('clients', j.clientId) ||
    s.get('clients', j.clientId).archivedOn
  )
    return false;
  try {
    if (j.id !== undefined) identifier(j.id);
    day(j.date, true);
    number(j.duration, 1, 1440, 'Durée');
    validateAssignment(s, j);
  } catch (e) {
    if (e.status) return false;
    throw e;
  }
  const stamp = (job) => asDay(job.date) * 1440 + minute(job.time);
  const start = stamp(j);
  return !s
    .where(
      "SELECT * FROM jobs WHERE userId=? AND id<>? AND day BETWEEN date(?,'-1 day') AND date(?,'+1 day')",
      j.userId,
      j.id || '',
      j.date,
      j.date,
    )
    .some(
      (o) =>
        !o.archivedOn &&
        o.status !== 'done' &&
        stamp(o) < start + j.duration &&
        stamp(o) + o.duration > start,
    );
}
function ids(input, max, name) {
  const values = list(input, max, name).map(identifier);
  ensure(
    values.length && new Set(values).size === values.length,
    400,
    `Choisissez de 1 à ${max} ${name} distincts.`,
  );
  return values;
}
function query(body) {
  const from = day(body.from, true),
    to = day(body.to, true);
  ensure(
    from >= today() && to >= from && asDay(to) - asDay(from) < 30,
    400,
    'Choisissez jusqu’à 30 jours à partir d’aujourd’hui.',
  );
  return {
    from,
    to,
    workers: ids(body.workers, 20, 'intervenants'),
    ids: ids(body.ids, 120, 'rendez-vous'),
    limit: number(body.limit, 1, 10, 'Ajouts par jour'),
    tolerance: number(body.tolerance, 0, 365, 'Écart en jours'),
  };
}
const stale = 'Le planning, le stock ou une fiche a changé. Recalculez la période.';
function snapshot(s, actor, q, { settings, stop, availability, services }) {
  const { base, mode, version: agencyVersion } = settings(s);
  const workers = q.workers.map((id) => {
    const u = s.get('users', id);
    ensure(u?.active, 409, 'Intervenant inactif ou inconnu.');
    const home = departures.read(s, id);
    return {
      id,
      version: u.version,
      range: require('./equipe').limit(s, id),
      rule: read(s, 'worker', id) || defaultWorker,
      base: home ? { ...home, personal: true, id: 'base', precision: 'gps' } : base,
      inventory: availability?.(s, id) ?? null,
    };
  });
  const candidates = q.ids.map((id) => {
    const job = s.get('jobs', id);
    ensure(
      job && job.userId === null && job.type === 'Maintenance' && job.status === 'planned' && !job.archivedOn,
      409,
      stale,
    );
    const contract = job.contractId ? s.get('contracts', job.contractId) : null;
    ensure(
      !job.contractId || (contract && !contract.archivedOn && contract.clientId === job.clientId),
      409,
      stale,
    );
    return {
      ...stop(s, job, actor),
      rule: read(s, 'site', job.clientId) || defaultSite,
      contract: contract ? { start: contract.start, end: contract.end, version: contract.version } : null,
    };
  });
  const fixed = [];
  const occupied = [];
  for (const j of s.where(
    "SELECT * FROM jobs WHERE day BETWEEN date(?,'-1 day') AND ? AND userId IS NOT NULL ORDER BY day,id",
    q.from,
    q.to,
  )) {
    if (j.archivedOn) continue;
    if (j.type === 'Maintenance') occupied.push(j.date + '/' + j.clientId);
    // Une visite affectée non terminée puisera dans le véhicule : ses articles sont déjà pris.
    if (q.workers.includes(j.userId))
      fixed.push({
        ...stop(s, j, actor),
        userId: j.userId,
        parts: j.status === 'done' ? [] : (read(s, 'site', j.clientId) || defaultSite).parts || [],
      });
  }
  return {
    mode,
    agencyVersion,
    workers,
    candidates,
    fixed,
    occupied,
    revision: version(s),
    foreign: !!services().routes,
  };
}
const gap = (row, start, n) => (start < row.resume && start + n > row.lunch ? row.resume : start);
const zero = { km: 0, minutes: 0 };
const cost = (t) => t.km + t.minutes;
function line(dayPlan, order, leg) {
  const { worker, now } = dayPlan;
  let previous = worker.base,
    free = worker.start,
    km = 0,
    minutes = 0,
    work = 0,
    estimated = false;
  const times = [];
  for (const stop of order) {
    const edge = previous ? leg(previous, stop) : zero;
    if (!edge) return null;
    const departure = gap(worker, stop.window ? Math.max(free, now) : free, edge.minutes);
    const arrival = departure + edge.minutes;
    let at;
    if (stop.window) {
      at = gap(worker, Math.max(arrival, stop.window.start), stop.duration);
      if (at + stop.duration > stop.window.end) return null;
    } else {
      at = stop.at;
      if (arrival > at || outside(worker, at, at + stop.duration)) return null;
    }
    free = at + stop.duration;
    if (free > worker.end) return null;
    minutes += edge.minutes;
    km += edge.km;
    work += stop.duration;
    estimated = estimated || !!edge.estimated;
    previous = stop;
    let leaveBy = at - edge.minutes;
    if (leaveBy < worker.resume && at > worker.lunch && edge.minutes > 0)
      leaveBy = worker.lunch - edge.minutes;
    times.push({ id: stop.id, at, leaveBy, proposed: !!stop.window });
  }
  if (worker.base && order.length) {
    const back = leg(previous, worker.base);
    if (!back) return null;
    free = gap(worker, free, back.minutes) + back.minutes;
    if (free > worker.end) return null;
    minutes += back.minutes;
    km += back.km;
    estimated = estimated || !!back.estimated;
  }
  return { km, minutes, work, start: times[0]?.leaveBy, end: free, times, estimated };
}
function estimate() {
  const costs = new Map();
  return (a, b) => {
    if (!costs.has(a)) costs.set(a, new Map());
    const row = costs.get(a);
    if (!row.has(b)) row.set(b, geo.local(a, b));
    return row.get(b);
  };
}
function inventory(rows) {
  const bag = new Map();
  for (const item of rows || []) {
    if (typeof item.ref !== 'string' || !Number.isFinite(item.qty)) continue;
    const name = normal(item.ref);
    bag.set(name, (bag.get(name) || 0) + item.qty);
  }
  return bag;
}
function build(q, data, leg, earliest) {
  const ready = (p) => geo.located(p) && (data.mode === 'demo' || data.foreign || p.country === 'FR');
  const plans = [];
  const omitted = [];
  for (const item of data.workers) {
    const stock = inventory(item.inventory);
    for (const j of data.fixed)
      if (j.userId === item.id)
        for (const part of j.parts || []) {
          const k = normal(part.ref);
          stock.set(k, (stock.get(k) || 0) - part.qty);
        }
    const worker = { id: item.id, ...profile(item.rule), base: item.base, stock };
    if (worker.base && !ready(worker.base)) {
      omitted.push({ userId: worker.id, reason: 'Point de départ hors couverture.' });
      continue;
    }
    for (let n = asDay(q.from); n <= asDay(q.to); n++) {
      const date = dateAt(n);
      const fixed = data.fixed
        .filter((j) => j.userId === worker.id && j.date === date)
        .map((j) => ({ ...j, at: minute(j.time) }))
        .sort((a, b) => a.at - b.at);
      if ((item.range && (date < item.range.from || date > item.range.to)) || !open(worker, date)) {
        if (fixed.length)
          omitted.push({
            date,
            userId: worker.id,
            reason: 'Rendez-vous déjà affectés un jour indisponible.',
          });
        continue;
      }
      const overnight = data.fixed.some(
        (j) => j.userId === worker.id && j.date === dateAt(n - 1) && minute(j.time) + j.duration > 1440,
      );
      const plan = { worker, date, n, order: fixed, count: 0, now: earliest(date) };
      if (!overnight && fixed.length <= 24 && fixed.every(ready)) plan.total = line(plan, fixed, leg);
      if (plan.total) plans.push(plan);
      else
        omitted.push({
          date,
          userId: worker.id,
          reason: 'Vérifiez les visites fixes, leurs trajets et la pause.',
        });
    }
  }
  plans.sort((a, b) => a.n - b.n);
  const jobs = data.candidates.map((item) => {
    const window = profile(item.rule);
    const due = asDay(item.date);
    const job = { ...item, window, due };
    const options = [];
    let reason = plans.length
      ? 'Aucun jour compatible avec la tolérance et le contrat.'
      : 'Aucune journée disponible pour cette équipe.';
    if (!ready(item)) reason = 'Position ou service routier manquant.';
    else
      for (const [index, p] of plans.entries()) {
        if (Math.abs(p.n - due) > q.tolerance) continue;
        if (item.contract && (p.date < item.contract.start || p.date > item.contract.end)) continue;
        if (!open(window, p.date)) {
          reason = 'Site indisponible.';
          continue;
        }
        if (!window.skills.every((skill) => p.worker.skills.includes(skill))) {
          reason = 'Compétences manquantes.';
          continue;
        }
        options.push(index);
      }
    return { job, options, reason };
  });
  return { plans, omitted, jobs };
}

// Ordre de référence par date d'échéance, puis insertion à moindre détour.
// Chaque simulation dispose de son propre décompte des articles du véhicule.
function simulate(q, data, input, leg, optimized) {
  const bags = new Map();
  const plans = input.plans.map((p) => {
    if (!bags.has(p.worker.id)) bags.set(p.worker.id, new Map(p.worker.stock));
    return { ...p, stock: bags.get(p.worker.id) };
  });
  const blocked = [];
  const sites = new Set(data.occupied);
  const jobs = [...input.jobs].sort(
    (a, b) =>
      (optimized ? a.options.length - b.options.length : 0) ||
      a.job.due - b.job.due ||
      a.job.id.localeCompare(b.job.id),
  );
  for (const { job, options, reason } of jobs) {
    const parts = job.window.parts;
    let best;
    let why = reason;
    for (const index of options) {
      const p = plans[index];
      if (p.count >= q.limit || sites.has(p.date + '/' + job.clientId)) {
        why = 'Limite journalière ou autre maintenance du site.';
        continue;
      }
      if (parts.some((part) => (p.stock.get(normal(part.ref)) || 0) < part.qty)) {
        why = 'Matériel requis indisponible dans le véhicule.';
        continue;
      }
      why = 'Aucun créneau suffisant avec les trajets et la pause.';
      for (let j = 0; j <= p.order.length; j++) {
        const pos = optimized ? j : p.order.length - j;
        const order = p.order.slice();
        order.splice(pos, 0, job);
        const total = line(p, order, leg);
        if (!total) continue;
        // Réduire les détours et le nombre de véhicules mobilisés.
        const score = cost(total) - cost(p.total) + (p.order.length ? 0 : 60) + Math.abs(p.n - job.due) * 2;
        if (!best || score < best.score) best = { p, order, total, score };
        if (!optimized) break;
      }
      if (best && !optimized) break;
    }
    if (!best) {
      blocked.push({ id: job.id, reason: why });
      continue;
    }
    const { p, order, total } = best;
    p.order = order;
    p.total = total;
    p.count++;
    sites.add(p.date + '/' + job.clientId);
    for (const part of parts) {
      const k = normal(part.ref);
      p.stock.set(k, p.stock.get(k) - part.qty);
    }
  }
  const stats = plans.reduce(
    (a, p) => ({ km: a.km + p.total.km, minutes: a.minutes + p.total.minutes, count: a.count + p.count }),
    { km: 0, minutes: 0, count: 0 },
  );
  return { plans, blocked, stats };
}
function teamPlan(q, data, earliest) {
  const leg = estimate();
  const input = build(q, data, leg, earliest);
  const before = simulate(q, data, input, leg, false);
  const alternative = simulate(q, data, input, leg, true);
  const better =
    alternative.stats.count !== before.stats.count
      ? alternative.stats.count > before.stats.count
      : cost(alternative.stats) <= cost(before.stats);
  const result = better ? alternative : before;
  const excluded = new Set(before.blocked.map((b) => b.id));
  const comparable =
    excluded.size === result.blocked.length && result.blocked.every((b) => excluded.has(b.id));
  return {
    ...result,
    omitted: input.omitted,
    comparison: { before: before.stats, after: result.stats, comparable },
  };
}
const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function preferences(s, availability) {
  const listFor = (kind) =>
    s.db
      .prepare('SELECT key,value FROM settings WHERE key GLOB ?')
      .all(key(kind, '*'))
      .map((row) => ({ id: row.key.slice(key(kind, '').length), rule: JSON.parse(row.value) }));
  return {
    version: version(s),
    workers: listFor('worker'),
    sites: listFor('site'),
    defaultWorker,
    defaultSite,
    stock: !!availability,
  };
}
function service({
  database: s,
  security,
  settings,
  stop,
  earliest,
  availability,
  services,
  cache,
  fetcher,
}) {
  const offers = new Map();
  const state = (actor, q) => snapshot(s, actor, q, { settings, stop, availability, services });
  function apply(actor, token) {
    const offer = offers.get(identifier(token));
    ensure(
      offer && offer.actor === actor.id && offer.until > Date.now(),
      409,
      'Proposition expirée. Relancez le calcul.',
    );
    const { q, hash, changes } = offer;
    const count = s.atomic(() => {
      ensure(today() <= q.from && hash === digest(state(actor, q)), 409, stale);
      for (const { id, userId, date, time, leaveBy } of changes) {
        ensure(leaveBy >= earliest(date), 409, stale);
        const job = s.get('jobs', id);
        mutate(s, actor, 'jobs', 'PUT', id, { ...job, date, time, userId });
        security.log(actor, 'affectation-tournee', 'jobs', id);
      }
      return changes.length;
    });
    offers.delete(token);
    return { count };
  }
  return async function period(req, res, path, before, current) {
    ensure(before.role === 'admin', 403, 'Accès réservé au responsable.');
    if (path === '/api/routes/period/rules' && req.method === 'GET')
      return json(res, preferences(s, availability));
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const body = object(await readJson(req));
    const actor = current();
    if (path === '/api/routes/period/rules') {
      s.atomic(() => saveRule(s, actor, security, body));
      return json(res, preferences(s, availability));
    }
    if (path === '/api/routes/period/apply') return json(res, apply(actor, body.token));
    ensure(path === '/api/routes/period/preview', 404, 'Commande inconnue.');
    const q = query(body);
    const data = state(actor, q);
    const hash = digest(data);
    const check = () => {
      ensure(!res.destroyed && digest(state(current(), q)) === hash, 409, stale);
    };
    const plan = teamPlan(q, data, earliest);
    const { blocked, comparison, omitted } = plan;
    const changes = [],
      routes = [];
    const provider = services().routes;
    for (const p of plan.plans.filter((p) => p.count)) {
      const { worker, order, date } = p;
      const points = worker.base ? [worker.base, ...order, worker.base] : order;
      const leg = await geo.network(points, data.mode, false, check, fetcher, cache, provider);
      const total = line(p, order, leg);
      if (!total) {
        comparison.comparable = false;
        for (const item of order.filter((o) => o.window))
          blocked.push({
            id: item.id,
            reason: 'Les trajets routiers ne permettent pas cette journée. Réduisez les ajouts.',
          });
        continue;
      }
      const { times, ...summary } = total;
      routes.push({
        userId: worker.id,
        date,
        ...summary,
        stops: times.map((t) => ({ id: t.id, time: clock(t.at), proposed: t.proposed })),
      });
      for (const item of times.filter((t) => t.proposed)) {
        changes.push({ id: item.id, userId: worker.id, date, time: clock(item.at), leaveBy: item.leaveBy });
      }
    }
    check();
    let token;
    if (changes.length) {
      token = randomUUID();
      for (const [key, val] of offers) if (val.until <= Date.now()) offers.delete(key);
      if (offers.size >= 32) offers.delete(offers.keys().next().value);
      offers.set(token, { actor: actor.id, hash, q, changes, until: Date.now() + 600000 });
    }
    return json(res, { routes, blocked, omitted, comparison, token, count: changes.length });
  };
}
// Simulation locale sans communiquer un nouveau trajet à un service externe.
function fitsDay(s, j) {
  const worker = {
    ...profile(read(s, 'worker', j.userId) || defaultWorker),
    base: departures.read(s, j.userId) || require('./routes').settings(s).base,
  };
  const fixed = s
    .where(
      "SELECT * FROM jobs WHERE userId=? AND id<>? AND day=? AND json_extract(data,'$.status')<>'done'",
      j.userId,
      j.id,
      j.date,
    )
    .filter((r) => !r.archivedOn);
  if (fixed.length >= 24) return false;
  const stops = [j, ...fixed]
    .map((o) => {
      const site = s.get('clients', o.clientId);
      return { ...geo.position(site), id: o.id, at: minute(o.time), duration: o.duration };
    })
    .sort((a, b) => a.at - b.at);
  return !!line({ worker, now: 0 }, stops, estimate());
}
// Outils purs de simulation communs aux insertions urgentes et au planning étendu.
module.exports = {
  service,
  checkAssignment,
  available,
  removeRule,
  teamPlan,
  fitsDay,
  line,
  profile,
  open,
  read,
  minute,
  clock,
  defaultSite,
  defaultWorker,
};
