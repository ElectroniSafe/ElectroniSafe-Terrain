// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID } = require('node:crypto');
const { today } = require('./business');
const { currentOwner } = require('./sites');
const { ensure, text, day, identifier: ID, object, bool } = require('./validation');
const { json, readJson } = require('./http');
const { records } = require('./dossiers');
const e = require('./etudes');
const w = require('./travaux');
const reg = (s) => records(s, 'chantiers');
const admin = (user) => ensure(user.role === 'admin', 403, 'Accès réservé au responsable.');
const clean = (s, id) => currentOwner(s.get('clients', id));
const testJobs = (s, user) =>
  s
    .list('jobs')
    .filter(
      (j) =>
        currentOwner(j) &&
        j.status !== 'done' &&
        j.userId &&
        (user.role === 'admin' || j.userId === user.id) &&
        clean(s, j.clientId),
    );
function receipts(s) {
  return records(s, 'parc')
    .list('pv')
    .filter((p) => {
      const job = s.get('jobs', p.jobId);
      return (
        !p.cancelled &&
        clean(s, p.clientId) &&
        currentOwner(job) &&
        job.clientId === p.clientId &&
        job.status === 'done'
      );
    });
}
function published(s, site, list) {
  if (!s.suite || !s.extensions || !currentOwner(site)) return [];
  const allowed = new Map(
    list
      .filter((j) => currentOwner(j) && j.clientId === site.id && j.status === 'done')
      .map((j) => [j.id, j]),
  );
  const follow = reg(s).list('suivi', site.id);
  const published = [];
  for (const p of records(s, 'parc').list('pv', site.id)) {
    const j = allowed.get(p.jobId),
      f = follow.find((f) => f.pv === p.id);
    if (p.cancelled || !j || !f?.shared) continue;
    published.push({
      date: j.date,
      title: 'Procès-verbal de réception',
      decision: p.decision,
      trained: p.trained,
      details: p.details,
      reserves: p.reserves,
      signedBy: p.ink.name,
      documents: f.documents,
      issues: f.issues.map(({ label, stage, proof, closedOn }) => ({ label, stage, proof, closedOn })),
    });
  }
  return published;
}
function aftercare(s, b) {
  const pv = receipts(s).find((p) => p.id === ID(b.pv));
  ensure(pv, 404, 'Réception inconnue.');
  const r = reg(s);
  const old = r.list('suivi', pv.clientId).find((f) => f.pv === pv.id);
  ensure((old?.version || 0) === b.version, 409, 'Suivi déjà modifié.');
  const check = r.list('essai', pv.clientId).find((x) => x.jobId === pv.jobId);
  const f = old || {
    pv: pv.id,
    jobId: pv.jobId,
    shared: false,
    issues: [],
    documents: check?.documents || [],
  };
  const x = f.issues.find((i) => i.id === b.issueId);
  if (b.action === 'add') {
    ensure(f.issues.length < 50, 409, 'Limite de réserves atteinte.');
    const u = e.active(s, 'users', b.owner);
    ensure(u.active, 409, 'Responsable inactif.');
    const due = day(b.due, true);
    ensure(due >= today(), 400, 'Échéance passée.');
    f.issues.push({
      id: randomUUID(),
      label: text(b.label, 'Réserve', 240, true),
      owner: u.id,
      due,
      stage: 'Ouverte',
      proof: '',
      closedOn: '',
    });
  } else if (b.action === 'proof') {
    ensure(x?.stage === 'Ouverte', 409, 'Réserve non modifiable.');
    x.proof = text(b.proof, 'Justification client', 450, true);
    if (b.revisit) {
      const j = e.active(s, 'jobs', b.revisit);
      ensure(j.clientId === pv.clientId && j.id !== pv.jobId, 409, 'Contre-visite incompatible.');
      x.revisit = j.id;
    }
    x.stage = 'Corrigée';
  } else if (b.action === 'sign') {
    ensure(x?.stage === 'Corrigée', 409, 'Correction non justifiée.');
    if (x.revisit) {
      const j = e.active(s, 'jobs', x.revisit);
      ensure(j.clientId === pv.clientId && j.status === 'done', 409, 'Terminez la contre-visite.');
    }
    const ink = JSON.parse(require('./rapports').signature(b.signature) || 'null');
    ensure(ink && b.consent === true, 400, 'Accord signé requis.');
    x.ink = ink;
    x.closedOn = today();
    x.stage = 'Levée';
  } else if (b.action === 'documents') {
    ensure(Array.isArray(b.documents) && b.documents.length <= 40, 400, 'Liste invalide.');
    f.documents = b.documents.map((d) => ({
      label: text(object(d).label, 'Document', 120, true),
      done: bool(d.done),
    }));
  } else {
    ensure(b.action === 'share', 400, 'Action inconnue.');
    const publish = bool(b.shared);
    if (publish && !f.shared) require('./portail').alert(s, pv.clientId, 'reception', pv.jobId, Date.now());
    f.shared = publish;
  }
  // Nouvelle version examinée avant partage. Le procès-verbal signé n’est jamais réécrit.
  if (b.action !== 'share') f.shared = false;
  const opts = { clientId: pv.clientId, days: 3650 };
  return { id: old ? r.update('suivi', f.id, f.version, f, opts) : r.insert('suivi', f, opts) };
}
function project(s, user, c) {
  const chief = user.role === 'admin';
  ensure(w.access(s, user, c), 403, 'Chantier non attribué.');
  const visits = c.visits
    .map((v) => {
      const group = w.jobs(s, c, v);
      const mine = group.find((j) => j.userId === user.id);
      const lead = chief || (mine && mine.status !== 'done' && v.leaderJob === mine.id);
      const responses = w.submissions(s, c, v);
      const crew = group.map((j) => ({
        id: j.id,
        userId: j.userId,
        name: s.get('users', j.userId)?.name || 'Compte retiré',
        status: j.status,
        minutes: Math.round(w.duration(j) / 60000),
        provided: responses.some((d) => d.jobId === j.id && d.author === j.userId),
      }));
      const valid =
        group.length === v.jobIds.length &&
        group.every(
          (j) =>
            j.date === v.date && j.time === v.time && j.duration === v.duration && j.type === 'Installation',
        ) &&
        group.some((j) => j.id === v.leaderJob && j.userId === v.leader);
      return {
        id: v.id,
        phaseId: v.phaseId,
        date: v.date,
        time: v.time,
        duration: v.duration,
        mine: mine?.id,
        lead,
        valid,
        crew: lead ? crew : crew.filter((x) => x.userId === user.id),
        ...(lead
          ? {
              leaderJob: v.leaderJob,
              presenceMs: w.presence(s, c, v),
              report: v.report,
              submissions: responses.flatMap((d) =>
                group.some((j) => j.id === d.jobId && j.userId === d.author)
                  ? [{ work: d.work, photo: d.photo, jobId: d.jobId }]
                  : [],
              ),
            }
          : {}),
      };
    })
    .filter((v) => chief || v.mine);
  return {
    id: c.id,
    version: c.version,
    title: c.title,
    clientId: c.clientId,
    phases: w.progress(s, c),
    visits,
    positions: w.positions(s, c),
    ...(chief
      ? {
          budget: w.budget(s, c),
          costsConfirmed: c.costsConfirmed,
          receipts: receipts(s)
            .filter((p) => c.visits.some((v) => v.jobIds.includes(p.jobId)))
            .map((p) => ({ id: p.id, decision: p.decision, date: s.get('jobs', p.jobId).date })),
          unused: c.unused || [],
        }
      : {}),
  };
}
function state(s, user) {
  const owner = user.role === 'admin';
  const r = reg(s),
    open = testJobs(s, user),
    myJobs = new Set(open.map((j) => j.id));
  const tests = r.list('essai').filter((x) => {
    const j = s.get('jobs', x.jobId);
    return (
      clean(s, x.clientId) && currentOwner(j) && j.clientId === x.clientId && (owner || myJobs.has(x.jobId))
    );
  });
  const result = {
    projects: r
      .list('chantier')
      .filter((c) => clean(s, c.clientId) && w.access(s, user, c))
      .map(({ id, clientId, title }) => ({ id, clientId, title })),
    visits: open.map(({ id, date, time, type, clientId }) => ({ id, date, time, type, clientId })),
    tests: tests.map((x) =>
      owner ? x : { ...x, owner: undefined, operator: undefined, by: undefined, fixedBy: undefined },
    ),
  };
  if (!owner) return result;
  const qs = e.quotes(s);
  const reminders = qs
    .filter(
      (x) => x.reminder && x.reminder <= today() && !x.opposed && !x.accepted && x.validUntil >= today(),
    )
    .map((x) => x.id);
  const quotes = qs.map(
    ({
      id,
      clientId,
      number,
      amount,
      description,
      accepted,
      validUntil,
      opposed,
      reminder,
      optionGroup,
      supplementOf,
    }) => ({
      id,
      clientId,
      number,
      amount,
      description,
      accepted,
      validUntil,
      opposed,
      reminder,
      optionGroup,
      supplementOf,
    }),
  );
  const follow = r.list('suivi');
  return {
    ...result,
    quotes,
    reminders,
    leads: r.list('piste'),
    templates: r.list('trame'),
    studies: r
      .list('etude')
      .filter((x) => clean(s, x.clientId))
      .map(({ id, version, clientId, title, building, level, zones }) => ({
        id,
        version,
        clientId,
        title,
        building,
        level,
        unvisited: zones.filter((z) => !z.visited).map((z) => z.label),
      })),
    pvs: receipts(s).map((p) => {
      const x = follow.find((f) => f.pv === p.id);
      const test = tests.find((t) => t.jobId === p.jobId);
      return {
        id: p.id,
        jobId: p.jobId,
        clientId: p.clientId,
        date: s.get('jobs', p.jobId).date,
        decision: p.decision,
        reserves: p.reserves,
        documents: x?.documents || test?.documents || [],
        issues: (x?.issues || []).map(({ ink, ...rest }) => rest),
        shared: !!x?.shared,
        version: x?.version || 0,
      };
    }),
  };
}
function service({ database: s, signedIn, security, suspended = false }) {
  require('./gestion').init(s);
  reg(s);
  const actor = (req) => {
    const session = signedIn(req);
    const user = session && s.get('users', session.id);
    ensure(
      s.extensions &&
        s.suite &&
        !suspended &&
        user?.active &&
        ['admin', 'tech'].includes(user.role) &&
        !require('./equipe').limit(s, user.id),
      403,
      'Compte interne actif requis.',
    );
    return user;
  };
  return async function (req, res, path) {
    const user = actor(req);
    const key = path.slice('/api/chantiers/'.length);
    if (req.method === 'GET') {
      if (key === 'state') return json(res, state(s, user));
      const match = /^(study|project|control)\/([a-zA-Z0-9_-]+)$/.exec(key);
      ensure(match, 404, 'Dossier inconnu.');
      const [, kind, id] = match;
      if (kind === 'control') {
        const j = testJobs(s, user).find((j) => j.id === id);
        ensure(j, 403, 'Visite non attribuée.');
        const { points, version, opened, completed, test } = w.checklist(s, j);
        return json(res, { points, version, opened, completed, test });
      }
      if (kind === 'study') admin(user);
      const row = reg(s).get(kind === 'study' ? 'etude' : 'chantier', id);
      ensure(row && clean(s, row.clientId), 404, 'Dossier indisponible.');
      if (kind === 'study') return json(res, { ...row, totals: e.breakdown(row) });
      return json(res, project(s, user, row));
    }
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req, ['study', 'contribution'].includes(key) ? 2800 * 1024 : 180 * 1024));
    const fresh = actor(req);
    ensure(fresh.id === user.id && fresh.role === user.role, 403, 'Session modifiée.');
    const shared = ['progress', 'install', 'contribution', 'compose', 'control', 'resolve'];
    if (!shared.includes(key)) admin(fresh);
    if (key === 'sizing') return json(res, e.sizing(b));
    if (key === 'preview') {
      const { stamp, out } = e.prepareQuote(s, b);
      return json(res, { stamp, description: out.doc.description });
    }
    const operations = {
      lead: () => e.lead(s, b),
      'lead-extract': () => e.leadExtract(s, b),
      'lead-erase': () => e.leadErase(s, b),
      convert: () => e.convert(s, fresh, b),
      study: () => e.save(s, b),
      quote: () => e.quote(s, fresh, b),
      remind: () => e.reminders(s, b),
      create: () => w.create(s, fresh, b),
      template: () => w.template(s, fresh, b),
      control: () => w.control(s, fresh, b),
      resolve: () => w.resolve(s, fresh, b),
      aftercare: () => aftercare(s, b),
    };
    const projects = {
      schedule: w.schedule,
      release: w.release,
      unused: w.unused,
      progress: w.advance,
      cost: w.charge,
      install: w.install,
      contribution: w.contribute,
      compose: w.compose,
    };
    return json(
      res,
      s.atomic(() => {
        let result;
        if (Object.prototype.hasOwnProperty.call(operations, key)) result = operations[key]();
        else {
          ensure(Object.prototype.hasOwnProperty.call(projects, key), 404, 'Commande inconnue.');
          const c = e.get(s, 'chantier', b);
          ensure(w.access(s, fresh, c), 403, 'Chantier non attribué.');
          result = projects[key](s, fresh, c, b, security);
        }
        security.log(fresh, 'chantier-' + key, 'chantiers', result.id);
        return result;
      }),
    );
  };
}
module.exports = { service, published, budgets: w.budgets, closeGuard: w.closeGuard, state };
