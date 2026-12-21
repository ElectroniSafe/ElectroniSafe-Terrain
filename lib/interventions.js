// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash } = require('node:crypto');
const v = require('./validation');
const { ensure } = v;
const geo = require('./geographie');
const p = require('./periode');
const { mutate, today } = require('./business');
const { plus } = require('./conservation');
const key = (ref) => ref.normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase();
const rounded = (n) => Math.round(n * 10) / 10;
function requirements(s, c) {
  return (p.read(s, 'site', c) || p.defaultSite).parts || [];
}
function remaining(s, account, visits) {
  const stock = new Map();
  for (const { ref, qty } of require('./stocks').availability(s, account)) {
    const k = key(ref);
    // Plusieurs familles portant la même référence sont ambiguës.
    stock.set(k, stock.has(k) ? 0 : qty);
  }
  for (const j of visits)
    for (const { ref, qty } of requirements(s, j.clientId))
      stock.set(key(ref), (stock.get(key(ref)) || 0) - qty);
  return stock;
}
const mapped = (s, j) => ({
  ...geo.position(s.get('clients', j.clientId)),
  clientId: j.clientId,
  id: j.id,
  duration: j.duration,
  at: p.minute(j.time),
});
function context(s, actor, date, user, now) {
  const range = p.read(s, 'worker', user.id) || p.defaultWorker;
  if (!p.open(range, date) || !require('./equipe').allowed(s, user, date))
    return { error: 'Hors horaires ou mission' };
  const base = require('./departs').read(s, user.id) || require('./routes').settings(s).base;
  const worker = { ...p.profile(range), base };
  const visits = s
    .where(
      "SELECT * FROM jobs WHERE day=? AND userId=? ORDER BY json_extract(data,'$.time'),id",
      date,
      user.id,
    )
    .filter((j) => !j.archivedOn && !j.formerOwner && j.status !== 'done');
  if (visits.length >= 24) return { error: 'Journée déjà complète' };
  if (visits.some((j) => j.status === 'active' && p.minute(j.time) + j.duration <= now))
    return { error: 'Intervention encore en cours au-delà du créneau prévu' };
  const order = visits.map((j) => mapped(s, j));
  if (order.some((x) => !geo.located(x))) return { error: 'Une visite du jour doit être localisée' };
  const profile = { worker, now };
  const total = p.line(profile, order, geo.local);
  if (!total) return { error: 'Tournée actuelle à vérifier (horaires, pauses, trajets)' };
  return {
    profile,
    visits,
    order,
    total,
    stock: remaining(s, user.id, visits),
    sites: new Set(visits.map((j) => j.clientId)),
    partial: !base,
  };
}
function insert(s, ctx, job, userId, date, after, extra) {
  const { profile, order, total, stock } = ctx;
  const site = s.get('clients', job.clientId);
  if (!site || site.archivedOn) return { error: 'Site fermé' };
  const rule = p.read(s, 'site', site.id) || p.defaultSite;
  const plan = p.profile(rule);
  if (!p.open(rule, date)) return { error: 'Site inaccessible ce jour' };
  if (!rule.skills.every((skill) => profile.worker.skills.includes(skill)))
    return { error: 'Compétences manquantes' };
  const needs = new Map();
  for (const { ref, qty } of [...rule.parts, ...extra])
    needs.set(key(ref), Math.max(needs.get(key(ref)) || 0, qty));
  const missing = Array.from(needs)
    .filter(([k, qty]) => (stock.get(k) || 0) < qty)
    .map(([k]) => k);
  if (missing.length) return { error: 'Stock véhicule insuffisant · ' + missing.join(', ') };
  const loc = geo.position(site);
  if (!geo.located(loc)) return { error: 'Localisation du site à compléter' };
  const stop = {
    id: job.id,
    clientId: site.id,
    ...loc,
    window: { start: Math.max(after, plan.start), end: plan.end },
    duration: job.duration,
  };
  let best;
  for (let pos = 0; pos <= order.length; pos++) {
    const next = order.slice();
    next.splice(pos, 0, stop);
    const updated = p.line(profile, next, geo.local);
    if (!updated) continue;
    const at = updated.times[pos].at,
      time = p.clock(at);
    if (!p.available(s, { ...job, date, userId, time })) continue;
    if (best && (job.urgent ? at >= best.at : updated.km >= best.updated.km)) continue;
    best = { pos, at, time, next, updated, needs };
  }
  return best || { error: 'Aucun créneau compatible avec la tournée et les pauses' };
}
function stats(total, rate) {
  return {
    km: rounded(total.km),
    drive: total.minutes,
    work: total.work,
    start: total.start == null ? null : p.clock(total.start),
    end: total.start == null ? null : p.clock(total.end),
    span: total.start == null ? 0 : total.end - total.start,
    cost: rate == null ? null : Math.round(total.km * rate * 100),
  };
}
function plan(s, user, body, clock = new Date()) {
  const date = v.day(body.date, true),
    kind = v.choice(body.kind, ['urgence', 'regrouper'], 'Mode');
  ensure(date >= today() && date <= plus(today(), 0, 366), 400, 'Choisissez une date dans l’année à venir.');
  const now = date === today() ? clock.getHours() * 60 + clock.getMinutes() + 1 : 0;
  const after = body.after ? p.minute(body.after) : 0;
  const rate = body.perKm == null ? null : v.number(body.perKm, 0, 1000, 'Coût kilométrique', false);
  const workers = body.userId
    ? [s.get('users', v.identifier(body.userId))]
    : s.list('users').filter((u) => u.active);
  ensure(
    workers.length && workers.every((u) => u?.active) && workers.length <= 100,
    400,
    'Sélectionnez un intervenant actif.',
  );
  const urgent = kind === 'urgence';
  const jobs = [];
  let extra = [],
    reason,
    caseRow;
  if (urgent) {
    const clientId = v.identifier(body.clientId);
    if (body.caseId) {
      caseRow = s.db.prepare('SELECT * FROM service_cases WHERE id=?').get(v.identifier(body.caseId));
      const origin = caseRow && s.get('jobs', caseRow.originId);
      ensure(
        origin &&
          origin.clientId === clientId &&
          !origin.formerOwner &&
          !origin.archivedOn &&
          !caseRow.workId &&
          ['ouvert', 'piece'].includes(JSON.parse(caseRow.data).stage),
        409,
        'Le dossier SAV ne peut pas être planifié.',
      );
    }
    reason = v.text(body.reason, 'Motif', 350, !caseRow);
    if (body.part)
      extra = [
        { ref: v.text(body.part, 'Pièce requise', 250, true), qty: v.number(body.qty, 1, 10000, 'Quantité') },
      ];
    const required = caseRow && JSON.parse(caseRow.data).part;
    if (required && !extra.some((item) => key(item.ref) === key(required)))
      extra.push({ ref: required, qty: 1 });
    jobs.push({
      id: 'urgence',
      clientId,
      duration: v.number(body.duration, 1, 1440, 'Durée'),
      urgent: true,
      version: caseRow?.version || 0,
    });
  } else {
    const ids = body.ids;
    ensure(
      Array.isArray(ids) && ids.length && ids.length <= 40 && new Set(ids).size === ids.length,
      400,
      'Choisissez de 1 à 40 maintenances différentes.',
    );
    const preventive = ids.some((id) => typeof id === 'string' && id.startsWith('prev-'))
      ? new Set(
          require('./parc')
            .overview(s)
            .filter((e) => e.level !== 'ok')
            .map((e) => e.clientId),
        )
      : new Set();
    if (preventive.size)
      for (const j of s.list('jobs'))
        if (!j.archivedOn && !j.formerOwner && j.status !== 'done') preventive.delete(j.clientId);
    for (const id of ids) {
      v.identifier(id);
      if (id.startsWith('sav-')) {
        const row = s.db.prepare('SELECT * FROM service_cases WHERE id=?').get(id.slice(4));
        const origin = row && s.get('jobs', row.originId),
          info = row && JSON.parse(row.data);
        ensure(
          origin &&
            !origin.formerOwner &&
            !origin.archivedOn &&
            !row.workId &&
            ['ouvert', 'piece'].includes(info.stage),
          409,
          'Vérifiez le suivi SAV.',
        );
        const site = s.get('clients', origin.clientId);
        ensure(
          site?.maintenanceMinutes,
          409,
          'Renseignez la durée de maintenance du site avant regroupement.',
        );
        jobs.push({
          id,
          clientId: site.id,
          version: row.version,
          duration: site.maintenanceMinutes,
          caseId: row.id,
          part: info.part,
        });
        continue;
      }
      if (id.startsWith('prev-')) {
        const site = s.get('clients', id.slice(5));
        ensure(
          site?.maintenanceMinutes && !site.archivedOn && preventive.has(site.id),
          409,
          'Prévention à réexaminer ou durée du site absente.',
        );
        jobs.push({
          id,
          clientId: site.id,
          version: site.version,
          duration: site.maintenanceMinutes,
          preventive: true,
        });
        continue;
      }
      const job = s.get('jobs', v.identifier(id));
      ensure(
        job &&
          job.type === 'Maintenance' &&
          job.status === 'planned' &&
          job.userId === null &&
          !job.archivedOn &&
          !job.formerOwner,
        409,
        'Une maintenance n’est plus disponible.',
      );
      jobs.push(job);
    }
  }
  const offers = [],
    blocked = [];
  for (const worker of workers) {
    const ctx = context(s, user, date, worker, now);
    if (ctx.error) {
      blocked.push({ name: worker.name, error: ctx.error });
      continue;
    }
    const before = stats(ctx.total, rate);
    const changes = [];
    const pending = jobs.slice();
    const rejected = [];
    while (pending.length) {
      let best,
        score = Infinity;
      for (const job of pending) {
        const contract = job.contractId && s.get('contracts', job.contractId);
        const result =
          job.contractId &&
          (!contract ||
            contract.formerOwner ||
            contract.archivedOn ||
            date < contract.start ||
            date > contract.end)
            ? { error: 'Hors période du contrat' }
            : !urgent && ctx.sites.has(job.clientId)
              ? { error: 'Site déjà prévu ce jour' }
              : insert(s, ctx, job, worker.id, date, after, job.part ? [{ ref: job.part, qty: 1 }] : extra);
        if (result.error) {
          rejected.push({ id: job.id, error: result.error });
          continue;
        }
        const weight = result.updated.km - ctx.total.km + (result.updated.minutes - ctx.total.minutes) / 10;
        if (weight < score) {
          score = weight;
          best = { ...result, job };
        }
      }
      if (!best) break;
      const { job, needs, next, updated, time } = best;
      pending.splice(pending.indexOf(job), 1);
      for (const [k, q] of needs) ctx.stock.set(k, (ctx.stock.get(k) || 0) - q);
      ctx.order = next;
      ctx.total = updated;
      ctx.sites.add(job.clientId);
      changes.push({
        id: job.id,
        caseId: job.caseId,
        preventive: job.preventive,
        version: job.version,
        clientId: job.clientId,
        time,
        duration: job.duration,
      });
    }
    const skipped = pending.map((j) => ({
      clientId: j.clientId,
      error: rejected.find((r) => r.id === j.id)?.error || 'À vérifier',
    }));
    if (!changes.length) {
      blocked.push({ name: worker.name, error: skipped[0]?.error });
      continue;
    }
    // L'insertion suivante peut déplacer une proposition, jamais un rendez-vous existant.
    const route = ctx.order.map((o, i) => {
      const time = p.clock(ctx.total.times[i].at),
        change = changes.find((j) => j.id === o.id);
      if (change) change.time = time;
      return { time, clientId: o.clientId, duration: o.duration, added: !!change };
    });
    const offer = {
      userId: worker.id,
      name: worker.name,
      before,
      after: stats(ctx.total, rate),
      changes,
      route,
      skipped,
      partial: ctx.partial,
    };
    offer.stamp = createHash('sha256')
      .update(
        JSON.stringify([
          date,
          kind,
          reason,
          body.caseId,
          extra,
          offer,
          ctx.visits.map((j) => [j.id, j.version]),
        ]),
      )
      .digest('hex');
    offers.push(offer);
  }
  offers.sort((a, b) =>
    urgent
      ? a.changes[0].time.localeCompare(b.changes[0].time) ||
        a.after.km - a.before.km - (b.after.km - b.before.km)
      : b.changes.length - a.changes.length || a.after.km - a.before.km - (b.after.km - b.before.km),
  );
  return { offers, blocked };
}
function confirm(s, user, security, body) {
  ensure(body.confirm === true, 400, 'Confirmation obligatoire.');
  const b = v.object(body.input);
  const offer = plan(s, user, b).offers.find((o) => o.userId === body.userId && o.stamp === body.stamp);
  ensure(offer, 409, 'La tournée a changé. Relancez la simulation.');
  for (const c of offer.changes) {
    const common = { date: b.date, userId: offer.userId, time: c.time, duration: c.duration };
    const caseId = c.caseId || (b.kind === 'urgence' && b.caseId);
    if (caseId) {
      const record = s.db.prepare('SELECT data FROM service_cases WHERE id=?').get(caseId);
      const info = JSON.parse(record.data);
      require('./controles').update(
        s,
        user,
        caseId,
        {
          ...info,
          ...common,
          version: c.version,
          ownerId: common.userId,
          stage: 'planifie',
          priority: c.caseId ? info.priority : 'urgente',
          note: c.caseId ? 'Regroupement validé' : b.reason || '',
        },
        security,
      );
    } else {
      const { id } = c.preventive
        ? mutate(s, user, 'jobs', 'POST', null, {
            ...common,
            clientId: c.clientId,
            type: 'Maintenance',
            status: 'planned',
            notes: 'Contrôle préventif · Consulter le carnet du site',
            lines: [],
          })
        : c.id === 'urgence' && b.kind === 'urgence'
          ? mutate(s, user, 'jobs', 'POST', null, {
              ...common,
              clientId: c.clientId,
              type: 'Dépannage',
              status: 'planned',
              notes: b.reason,
              lines: [],
            })
          : mutate(s, user, 'jobs', 'PUT', c.id, { ...s.get('jobs', c.id), ...common });
      security.log(user, b.kind === 'urgence' ? 'urgence-planifiee' : 'tournee-regroupee', 'jobs', id);
    }
  }
  return { count: offer.changes.length };
}
module.exports = { plan, confirm };
