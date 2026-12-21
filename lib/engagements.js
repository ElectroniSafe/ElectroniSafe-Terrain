// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, text, day, identifier, object, number, choice } = require('./validation');
const { json, readJson } = require('./http');
const { records } = require('./dossiers');
const { plus, localDay } = require('./conservation');
const { currentOwner } = require('./sites');
const { has } = require('./droits');
const { createHash } = require('node:crypto');
const finance = require('./echeances');
const team = require('./ressources');
const hash = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
const units = ['maintenance', 'depannage', 'minutes', 'trajets', 'piles', 'batteries'];
const metrics = (fn) => Object.fromEntries(units.map((k) => [k, fn(k)]));
const subject = (s, name, id) => {
  const x = s.get(name, identifier(id));
  ensure(currentOwner(x), 409, 'Élément absent ou archivé.');
  return x;
};
const customer = (s, id) => subject(s, 'customers', id);
const site = (s, id) => subject(s, 'clients', id);
const annual = (s, id) => subject(s, 'contracts', id);
const dated = (r, kind, b) => {
  const d = r.get(kind, b.id);
  ensure(d && d.version === b.version, 409, 'Dossier modifié. Rechargez la page.');
  return d;
};
function match(r, client, date) {
  const rules = r
    .list('cadre')
    .filter(
      (d) =>
        d.customerId === client.customerId && (!d.clientId || d.clientId === client.id) && d.from <= date,
    );
  const latest = (a) => a.sort((x, y) => y.from.localeCompare(x.from))[0];
  return latest(rules.filter((x) => x.clientId)) || latest(rules);
}
function framework({ s, r, b, now }) {
  const c = customer(s, b.customerId);
  const clientId = b.clientId || '';
  if (clientId) ensure(site(s, clientId).customerId === c.id, 409, 'Le site appartient à un autre client.');
  const from = day(b.from, true);
  ensure(from >= now && from <= plus(now, 24), 400, 'Choisissez une prise d’effet dans les deux ans.');
  ensure(
    !r.list('cadre').some((x) => x.customerId === c.id && x.clientId === clientId && x.from === from),
    409,
    'Une règle existe déjà à cette date.',
  );
  const limits = metrics((k) => number(b[k], 0, 1e6, k));
  const start = number(b.start, 0, 23, 'Ouverture'),
    end = number(b.end, 1, 24, 'Fermeture');
  ensure(start < end, 400, 'Vérifiez les heures de couverture.');
  const holidays = text(b.holidays, 'Fermetures', 1200)
    .split(/[,;\s]+/)
    .filter(Boolean)
    .map((d) => day(d, true));
  const covered = b.weekend === true;
  const targets = {};
  for (const k of ['ack', 'arrival', 'restore']) targets[k] = number(b[k], 1, 14400, 'Délai en minutes');
  ensure(
    targets.ack <= targets.arrival && targets.arrival <= targets.restore,
    400,
    'Les délais doivent suivre les étapes du dépannage.',
  );
  const pause = ['piece', 'client', 'acces'].filter((k) => b[k] === true);
  const interval = number(b.interval, 1, 12, 'Périodicité');
  ensure([1, 3, 6, 12].includes(interval), 400, 'Périodicité incorrecte.');
  const data = {
    customerId: c.id,
    from,
    limits,
    interval,
    carry: b.carry === true,
    policy: {
      covered,
      holidays,
      start,
      end,
      targets,
      pause,
      urgent: number(b.urgent, 1, 100, 'Part du délai en urgence'),
    },
  };
  return r.insert('cadre', data, { clientId, days: 3650 });
}
function metricsForJob(j) {
  const qty = (kind) =>
    (j.lines || [])
      .flatMap((l) => l.changes || [])
      .filter((x) => x.kind === kind)
      .reduce((a, c) => a + (Number.isInteger(c.qty) ? c.qty : 0), 0);
  return {
    maintenance: +(j.type === 'Maintenance'),
    depannage: +(j.type === 'Dépannage'),
    minutes: Math.ceil((j.timer?.elapsedMs || 0) / 60000),
    trajets: 1,
    piles: qty('pile'),
    batteries: qty('batterie'),
  };
}
function period(c, date) {
  let y = 0;
  while (y < 200 && plus(c.start, (y + 1) * 12) <= date) y++;
  const from = plus(c.start, 12 * y);
  return { from, to: [c.end, plus(plus(c.start, (y + 1) * 12), 0, -1)].sort()[0] };
}
function balance(s, r, c, date) {
  const customerSite = site(s, c.clientId);
  const rule = match(r, customerSite, date);
  if (!rule) return null;
  const { from, to } = period(c, date);
  const between = (d) => d >= from && d <= to;
  const credit = r.list('report', c.clientId).find((d) => d.contractId === c.id && d.from === from);
  const limits = metrics((k) => rule.limits[k] + (credit?.amounts[k] || 0));
  const consumed = metrics(() => 0);
  const jobs = s
    .where('SELECT * FROM jobs WHERE contractId=? AND day>=? AND day<=?', c.id, from, to)
    .filter((j) => currentOwner(j) && j.clientId === c.clientId && j.status === 'done');
  for (const j of jobs) {
    const usage = metricsForJob(j);
    for (const k of units) consumed[k] += usage[k];
  }
  for (const o of r.list('assistance', c.clientId))
    if (o.contractId === c.id && between(o.date)) consumed.minutes += o.minutes;
  const left = metrics((k) => limits[k] - consumed[k]);
  const stamp = hash([c.id, from, rule.id, limits, consumed]);
  const approval = r.list('supplement', c.clientId).find((x) => x.contractId === c.id && x.stamp === stamp);
  return {
    contractId: c.id,
    clientId: c.clientId,
    number: c.number,
    from,
    to,
    limits,
    consumed,
    left,
    stamp,
    approval,
    carry: rule.carry,
    credited: credit?.amounts,
  };
}
function renew({ s, r, b, now }) {
  const c = annual(s, b.contractId),
    previous = annual(s, b.previous);
  ensure(previous.clientId === c.clientId, 409, 'Contrats de sites différents.');
  const { from } = period(c, now);
  const prior = plus(from, 0, -1);
  ensure(
    now >= from &&
      now <= c.end &&
      previous.start <= prior &&
      previous.end >= prior &&
      (previous.id === c.id || previous.end === prior),
    409,
    'Périodes non consécutives.',
  );
  const src = balance(s, r, previous, prior);
  const target = balance(s, r, c, now);
  ensure(
    src?.carry &&
      target &&
      !target.credited &&
      !r.list('report', c.clientId).some((x) => x.previous === previous.id && x.source === src.from),
    409,
    'Report interdit, déjà appliqué ou indisponible.',
  );
  const amounts = metrics((k) => Math.max(0, src.left[k]));
  return r.insert(
    'report',
    { contractId: c.id, from, source: src.from, previous: previous.id, amounts },
    { clientId: c.clientId, days: 3650 },
  );
}
function extra({ s, r, b, now }) {
  const c = annual(s, b.contractId);
  const current = balance(s, r, c, now);
  ensure(
    now >= c.start &&
      now <= c.end &&
      current &&
      current.stamp === b.stamp &&
      !current.approval &&
      units.some((k) => current.left[k] < 0),
    409,
    'Solde différent ou dépassement déjà traité.',
  );
  const accept = b.accept === true;
  return r.insert(
    'supplement',
    {
      contractId: c.id,
      stamp: current.stamp,
      date: now,
      accept,
      amount: accept ? number(b.cents, 1, 1e9, 'Montant') : 0,
      reason: text(b.reason, 'Motif ou référence de l’accord', 180, true),
      over: metrics((k) => Math.max(-current.left[k], 0)),
    },
    { clientId: c.clientId, days: 3650 },
  );
}
function forecast(s, r, c) {
  const client = site(s, c.clientId);
  const days = (start, end) => (Date.parse(end) - Date.parse(start)) / 86400000;
  const total = days(c.start, c.end) + 1;
  const cost = Math.round(c.amount * 100);
  const changes = r
    .list('cadre')
    .filter(
      (d) =>
        d.customerId === client.customerId &&
        (!d.clientId || d.clientId === client.id) &&
        d.from > c.start &&
        d.from <= c.end,
    )
    .map((d) => d.from)
    .sort();
  const list = [];
  let from = c.start;
  for (let i = 0; i < 240 && from <= c.end; i++) {
    const rule = match(r, client, from);
    if (!rule) {
      from = changes.find((d) => d > from);
      if (!from) break;
      continue;
    }
    const end = [plus(from, rule.interval), plus(c.end, 0, 1), changes.find((d) => d > from)]
      .filter(Boolean)
      .sort()[0];
    const cents =
      Math.round((cost * days(c.start, end)) / total) - Math.round((cost * days(c.start, from)) / total);
    list.push({ contractId: c.id, clientId: client.id, number: c.number, from, to: plus(end, 0, -1), cents });
    from = end;
  }
  return list;
}
// Horloge de l’agence. Les bornes de chaque jour sont reconstruites localement pour les changements d’heure.
function work(policy, from, until, remaining) {
  let cursor = new Date(from),
    elapsed = 0;
  for (let i = 0; i < 3700; i++) {
    const d = localDay(cursor);
    if ((policy.covered || ![0, 6].includes(cursor.getDay())) && !policy.holidays.includes(d)) {
      const start = new Date(d + 'T00:00:00').setHours(policy.start);
      const end = new Date(d + 'T00:00:00').setHours(policy.end);
      const first = Math.max(from, start),
        last = Math.min(until, end);
      const span = Math.max(last - first, 0);
      if (remaining !== undefined && span >= remaining) return first + remaining;
      elapsed += span;
      if (remaining !== undefined) remaining -= span;
    }
    cursor.setHours(0, 0, 0, 0);
    cursor.setDate(cursor.getDate() + 1);
    if (+cursor >= until) return elapsed;
  }
  ensure(false, 409, 'Plage de service insuffisante pour calculer le délai.');
}
function deadlines(ticket, now) {
  const extra = ticket.breaks.reduce((sum, h) => sum + work(ticket.policy, h.from, h.to || now), 0);
  return Object.fromEntries(
    Object.entries(ticket.policy.targets).map(([k, n]) => {
      const duration = Math.ceil((n * (ticket.critical ? ticket.policy.urgent : 100)) / 100) * 60000;
      const booked = ticket[k]?.due;
      return [k, booked || work(ticket.policy, ticket.opened, Infinity, duration + extra)];
    }),
  );
}
function ticketView(t, at) {
  const due = deadlines(t, at);
  const next = ['ack', 'arrival', 'restore'].find((k) => !t[k]);
  const left = next ? Math.ceil((due[next] - at) / 60000) : null;
  return {
    ...t,
    due,
    next,
    left,
    alert: !next
      ? 'clos'
      : t.breaks.some((p) => !p.to)
        ? 'suspendu'
        : left < 0
          ? 'dépassé'
          : left <= 30
            ? 'prioritaire'
            : 'ouvert',
  };
}
function open({ s, r, b, now, at }) {
  const client = site(s, b.clientId);
  const contract = annual(s, b.contractId);
  const policy = match(r, client, now)?.policy;
  ensure(
    contract.clientId === client.id && contract.start <= now && contract.end >= now && policy,
    409,
    'Contrat couvert nécessaire pour ouvrir un dossier.',
  );
  const u = subject(s, 'users', b.owner);
  ensure(require('./equipe').allowed(s, u, now), 409, 'Intervenant indisponible.');
  const equipmentId = b.equipmentId || '';
  if (equipmentId) {
    const e = subject(s, 'equipment', equipmentId);
    ensure(e.clientId === client.id && !e.retiredOn, 409, 'Appareil indisponible.');
  }
  const title = text(b.title, 'Symptômes', 300, true);
  const linked = b.linked ? r.get('incident', b.linked) : null;
  ensure(!b.linked || (linked && linked.clientId === client.id), 409, 'Dossier précédent indisponible.');
  const scope = text(b.cause, 'Cause commune', 80);
  const visitId = b.visitId || '';
  if (visitId) {
    const previousVisit = subject(s, 'jobs', visitId);
    ensure(
      previousVisit.clientId === client.id && previousVisit.status === 'done',
      409,
      'Choisissez une visite passée du site.',
    );
  }
  const existing = r
    .list('incident', client.id)
    .find(
      (x) => x.equipmentId === equipmentId && !x.resolved && x.title.toLowerCase() === title.toLowerCase(),
    );
  ensure(
    !existing || linked?.id === existing.id,
    409,
    'Même signalement en cours. Reliez les dossiers pour poursuivre.',
  );
  const doc = {
    title,
    visitId,
    owner: u.id,
    opened: at,
    contractId: contract.id,
    equipmentId,
    policy,
    critical: b.critical === true,
    impact: text(b.impact, 'Impact', 250, true),
    window: text(b.window, 'Disponibilité', 150),
    risk: text(b.risk, 'Risque', 150),
    cause: scope,
    linked: linked?.id || '',
    breaks: [],
    history: [],
  };
  doc.due = deadlines(doc, at);
  return r.insert('incident', doc, { clientId: client.id, days: 1095 });
}
function progress({ s, r, b, at, now }) {
  const t = dated(r, 'incident', b);
  const action = choice(
    b.action,
    ['ack', 'arrival', 'restore', 'suspend', 'resume', 'relay', 'order', 'onsite', 'assist'],
    'Étape',
  );
  ensure(!t.resolved && at >= t.opened && t.history.length < 300, 409, 'Suivi clos ou non modifiable.');
  const view = ticketView(t, at);
  const msg = text(
    b.note,
    'Note de suivi',
    500,
    ['relay', 'suspend', 'resume', 'restore', 'assist', 'onsite'].includes(action),
  );
  const pause = t.breaks.find((p) => !p.to);
  if (action === 'relay') {
    const u = subject(s, 'users', b.owner);
    ensure(require('./equipe').allowed(s, u, now), 409, 'Mission non autorisée.');
    t.owner = u.id;
  } else if (action === 'suspend') {
    ensure(!pause && t.policy.pause.includes(b.reason), 409, 'Suspension exclue de ce contrat.');
    t.breaks.push({ from: at, reason: b.reason });
  } else if (action === 'resume') {
    ensure(pause && pause.from <= at, 409, 'Vérifiez la suspension.');
    pause.to = at;
  } else if (action === 'order') {
    const q = quotes(s).find((q) => q.id === b.quoteId && q.clientId === t.clientId);
    const order = records(s, 'logistique').get('order', b.orderId);
    ensure(
      q && order && !order.cancelled,
      409,
      'Choisissez un devis accepté de ce site et une commande active.',
    );
    t.quoteId = q.id;
    t.orderId = order.id;
  } else if (action === 'assist') {
    ensure(!pause && b.authorized === true, 409, 'Accord préalable nécessaire et suivi actif requis.');
    const minutes = number(b.minutes, 1, 1440, 'Durée');
    const rate = number(b.rate, 0, 100000000, 'Tarif horaire en centimes');
    const assistance = r.insert(
      'assistance',
      {
        incidentId: t.id,
        contractId: t.contractId,
        date: now,
        minutes,
        rate,
        cents: Math.round((minutes * rate) / 60),
        note: msg,
        authorization: text(b.authorization, 'Référence de l’accord', 100, true),
      },
      { clientId: t.clientId, days: 1095 },
    );
    if (b.resolve === true) {
      ensure(!t.arrival, 409, 'Un déplacement a été enregistré.');
      t.remote = assistance;
      t.resolved = at;
      if (!t.ack) t.ack = { at, due: view.due.ack };
      t.arrival = { waived: true, due: view.due.arrival };
      t.restore = { at, due: view.due.restore };
    }
  } else if (action === 'onsite') {
    ensure(t.arrival && !pause, 409, 'Arrivée requise.');
    t.returns = (t.returns || 0) + 1;
  } else {
    ensure(!pause && view.next === action, 409, 'Étape incorrecte ou délai suspendu.');
    t[action] = { at, due: view.due[action] };
    if (action === 'restore') t.resolved = at;
  }
  t.due = deadlines(t, at);
  t.history.push({
    action,
    at,
    note: msg,
    owner: t.owner,
    ...(action === 'order' ? { quoteId: t.quoteId, orderId: t.orderId } : {}),
  });
  return r.update('incident', t.id, t.version, t, { days: 1095 });
}
function reservations(s, doc) {
  if (!doc.visitId || !s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='stock_reservations'").get())
    return [];
  const job = s.get('jobs', doc.visitId);
  if (!currentOwner(job) || job.clientId !== doc.clientId) return [];
  return s.db
    .prepare(
      'SELECT i.ref,r.qty FROM stock_reservations r JOIN stock_items i ON i.id=r.itemId WHERE r.jobId=?',
    )
    .all(job.id);
}
function quotes(s) {
  if (!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='gestion_docs'").get()) return [];
  return s.db
    .prepare("SELECT id,number,clientId,data FROM gestion_docs WHERE json_extract(data,'$.kind')='devis'")
    .all()
    .filter((row) => {
      const d = JSON.parse(row.data);
      return currentOwner(d) && d.accepted && !d.cancelled && (!d.expires || d.expires > localDay());
    })
    .map(({ data, ...row }) => ({
      ...row,
      parts: reservations(s, { ...JSON.parse(data), clientId: row.clientId }),
    }));
}
function summary(list) {
  const closed = list.filter((t) => t.resolved);
  const onsite = closed.filter((t) => !t.remote);
  const waiting = list.flatMap((t) =>
    t.breaks.filter((b) => b.reason === 'piece' && b.to).map((b) => b.to - b.from),
  );
  return {
    total: list.length,
    closed: closed.length,
    remote: closed.length - onsite.length,
    first: onsite.filter((t) => !t.returns).length,
    onsite: onsite.length,
    waiting: Math.round(waiting.reduce((a, n) => a + n, 0) / 60000),
    waits: waiting.length,
    late: closed.filter((t) => ['ack', 'arrival', 'restore'].some((k) => t[k].at > t[k].due)).length,
  };
}
function snapshot(s, r, actor, at) {
  const now = localDay(new Date(at));
  const contracts = s
    .list('contracts')
    .filter((c) => currentOwner(c) && currentOwner(s.get('clients', c.clientId)));
  const active = contracts.filter((c) => c.start <= now && c.end >= now);
  if (actor.role !== 'admin') {
    const owns = s
      .list('jobs')
      .filter(
        (j) =>
          j.userId === actor.id &&
          currentOwner(j) &&
          j.status !== 'done' &&
          j.contractId &&
          require('./equipe').allowed(s, actor, j.date),
      );
    const balances = [];
    if (has(s, actor, 'voir_contrats'))
      for (const c of active.filter((c) => owns.some((j) => j.contractId === c.id))) {
        const item = balance(s, r, c, now);
        if (!item) continue;
        balances.push({
          clientId: item.clientId,
          number: item.number,
          left: item.left,
          from: item.from,
          to: item.to,
          ...(has(s, actor, 'voir_tarifs_montants') && item.approval?.accept
            ? { supplement: item.approval.amount }
            : {}),
        });
      }
    return { date: now, balances };
  }
  const orders = records(s, 'logistique')
    .list('order')
    .filter((o) => !o.cancelled)
    .map((o) => ({
      id: o.id,
      code: o.code,
      lines: o.lines.map((l) => ({ ref: l.ref, qty: l.qty, received: l.received })),
      complete: o.lines.length > 0 && o.lines.every((l) => l.received >= l.qty),
    }));
  const incidents = r
    .list('incident')
    .map((t) => ({
      ...ticketView(t, at),
      ready: !!t.orderId && orders.some((o) => o.id === t.orderId && o.complete),
    }))
    .reverse();
  const balances = active.map((c) => balance(s, r, c, now)).filter(Boolean);
  return {
    date: now,
    balances,
    cadres: r.list('cadre').filter((c) => currentOwner(s.get('customers', c.customerId))),
    forecasts: contracts.filter((c) => c.end >= now).flatMap((c) => forecast(s, r, c)),
    incidents,
    stats: summary(incidents),
    assistances: r.list('assistance'),
    orders,
    quotes: quotes(s),
    planning: team.snapshot(s, r, now),
    finance: finance.snapshot(s, r, now),
  };
}
function service({ database: s, signedIn, security, suspended = false, clock = Date.now }) {
  const r = records(s, 'engagements');
  return async (req, res, path) => {
    const read = () => {
      const actor = signedIn(req);
      const user = actor && s.get('users', actor.id);
      ensure(
        s.extensions &&
          s.suite &&
          !suspended &&
          user?.active &&
          user.role === actor.role &&
          require('./equipe').allowed(s, user),
        403,
        'Accès restreint.',
      );
      return user;
    };
    const actor = read();
    const verb = path.slice('/api/engagements/'.length);
    if (req.method === 'GET') {
      ensure(verb === 'state', 404, 'Commande inconnue.');
      return json(res, snapshot(s, r, actor, clock()));
    }
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    ensure(actor.role === 'admin', 403, 'Accès réservé au responsable.');
    const b = object(await readJson(req, 220 * 1024));
    const user = read();
    ensure(user.id === actor.id && user.role === 'admin', 403, 'Session modifiée.');
    const at = clock();
    const ctx = { s, r, b, at, now: localDay(new Date(at)), verb, actor, security };
    if (verb === 'simulation') return json(res, team.propose(ctx));
    if (verb === 'comparer') return json(res, team.compare(ctx));
    if (verb === 'releve') return json(res, finance.parseRows(s, b, ctx.now));
    const actions = {
      cadre: framework,
      report: renew,
      supplement: extra,
      incident: open,
      suivi: progress,
      affecter: team.confirm,
    };
    for (const v of ['annuler', 'habilitation', 'exigence', 'astreinte', 'reservation', 'attente', 'depart'])
      actions[v] = team.add;
    for (const v of ['rapprocher', 'exclure', 'retablir', 'fractionner', 'litige', 'relance'])
      actions[v] = finance.command;
    ensure(Object.prototype.hasOwnProperty.call(actions, verb), 404, 'Commande inconnue.');
    const id = s.atomic(() => {
      const result = actions[verb](ctx);
      security.log(actor, 'engagement-' + verb, 'engagements', result);
      return result;
    });
    return json(res, { ok: true, id });
  };
}
module.exports = {
  service,
  validateAssignment: team.validateAssignment,
  work,
  deadlines,
  ticketView,
  balance,
  forecast,
  summary,
  metricsForJob,
};
