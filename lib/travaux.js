// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID } = require('node:crypto');
const { today, mutate } = require('./business');
const { identifier: ID, text, number, day, choice, object, ensure, bool } = require('./validation');
const { currentOwner } = require('./sites');
const { records } = require('./dossiers');
const e = require('./etudes');
const rights = require('./droits');
const r = (s) => records(s, 'chantiers');
const t = (v, n = 180, required = false) => text(v, 'Texte', n, required);
const arr = (v, max = 50) => {
  ensure(Array.isArray(v) && v.length <= max, 400, 'Liste invalide.');
  return v;
};
const forbid = 'Action non autorisée sur ce chantier.';
const admin = (u) => ensure(u.role === 'admin', 403, forbid);
const client = (s) => (id) => currentOwner(s.get('clients', id));

const member = (s, id) => {
  const u = s.get('users', ID(id));
  ensure(u?.active && !require('./equipe').limit(s, id), 409, 'Compte interne actif requis.');
  return u;
};
function duration(job) {
  return (
    (job.timer?.elapsedMs || 0) +
    (job.timer?.runningSince ? Math.max(0, Date.now() - job.timer.runningSince) : 0)
  );
}
// Une seule plage commune tant qu’au moins un chronomètre d’équipe tourne.
// Ni géolocalisation, ni duplication des intervalles individuels : seules les plages communes fusionnées sont gardées.
function presence(s, c, v) {
  const a = r(s)
    .list('presence', c.clientId)
    .find((x) => x.visitId === v.id);
  return a ? a.elapsedMs + (a.started == null ? 0 : Math.max(0, Date.now() - a.started)) : 0;
}
function transition(s, existing, next) {
  if (!existing || !require('./dossiers').present(s)) return;
  const reg = r(s);
  for (const c of reg.list('chantier', existing.clientId)) {
    const v = c.visits.find((x) => x.jobIds.includes(existing.id));
    if (!v) continue;
    ensure(
      next &&
        ['userId', 'clientId', 'date', 'time', 'duration', 'type'].every((k) => next[k] === existing[k]),
      409,
      'Cette visite appartient à une équipe. Libérez le créneau dans le chantier avant de replanifier.',
    );
    const running = (j) => j?.timer?.state === 'running';
    if (running(existing) === running(next) || jobs(s, c, v).some((j) => j.id !== existing.id && running(j)))
      return;
    const before = reg.list('presence', c.clientId).find((x) => x.visitId === v.id);
    const data = before || { visitId: v.id, elapsedMs: 0, started: null };
    if (running(next)) data.started = next.timer.runningSince;
    else if (data.started != null) {
      data.elapsedMs += Math.max(0, Date.now() - data.started);
      data.spans = merge([...(data.spans || []), [data.started, Math.max(data.started, Date.now())]]);
      data.started = null;
    }
    const opts = { clientId: c.clientId, days: 1095 };
    if (before) reg.update('presence', before.id, before.version, data, opts);
    else reg.insert('presence', data, opts);
    return;
  }
}
// Plages communes déjà comptées, fusionnées pour qu’une période simultanée ne compte qu’une fois.
function merge(spans) {
  const out = [];
  for (const [a, b] of spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
const span = (spans) => spans.reduce((n, [a, b]) => n + b - a, 0);
// Pointage hors ligne synchronisé : mêmes règles qu’en ligne, à partir des plages réelles.
// La part qui suit le début d’une plage commune encore en cours sera comptée à son arrêt.
function offline(s, job, intervals) {
  if (!intervals.length || !require('./dossiers').present(s)) return;
  const reg = r(s);
  for (const c of reg.list('chantier', job.clientId)) {
    const v = c.visits.find((x) => x.jobIds.includes(job.id));
    if (!v) continue;
    const before = reg.list('presence', c.clientId).find((x) => x.visitId === v.id);
    const data = before || { visitId: v.id, elapsedMs: 0, started: null };
    const limit = data.started == null ? Infinity : data.started;
    const known = data.spans || [];
    const spans = merge([...known, ...intervals.map(([a, b]) => [a, Math.min(b, limit)])]);
    data.elapsedMs += span(spans) - span(known);
    data.spans = spans;
    const opts = { clientId: c.clientId, days: 1095 };
    if (before) reg.update('presence', before.id, before.version, data, opts);
    else reg.insert('presence', data, opts);
    return;
  }
}
function release(s, user, c, b, security) {
  admin(user);
  const { v, group } = visit(s, c, b);
  ensure(
    group.every((j) => j.status === 'planned' && !j.lines.length && !j.summary && !j.timer) &&
      !submissions(s, c, v).length,
    409,
    'Une visite commencée ou documentée doit être conservée.',
  );
  c.visits = c.visits.filter((x) => x.id !== v.id);
  persist(s, c);
  for (const j of group) {
    mutate(s, user, 'jobs', 'DELETE', j.id, { version: j.version });
    security.log(user, 'delete', 'jobs', j.id);
  }
  return { id: c.id };
}
function jobs(s, c, v) {
  return v.jobIds.map((id) => s.get('jobs', id)).filter((j) => currentOwner(j) && j.clientId === c.clientId);
}
function access(s, user, c) {
  return (
    user.role === 'admin' ||
    (!require('./equipe').limit(s, user.id) &&
      c.visits.some((v) => jobs(s, c, v).some((j) => j.userId === user.id && j.status !== 'done')))
  );
}
function quotesFor(s, c) {
  return e
    .quotes(s, c.clientId)
    .filter((x) => x.accepted && (x.id === c.quoteId || x.supplementOf === c.quoteId));
}
function summary(s, c) {
  const all = quotesFor(s, c);
  const valid = all.some((q) => q.id === c.quoteId);
  const net = all.reduce((a, q) => a + Math.round(q.amount * 100), 0);
  return {
    id: c.id,
    title: c.title,
    clientId: c.clientId,
    quoteId: c.quoteId,
    quoteIds: all.map((q) => q.id),
    references: all.map((q) => q.number),
    plannedMinutes: all.reduce(
      (n, q) => n + (q.lines || []).filter((l) => l.unit === 'minutes').reduce((n, l) => n + l.qty, 0),
      0,
    ),
    net: valid ? net : null,
  };
}
function budgets(s) {
  if (!s.suite || !s.extensions) return [];
  return r(s)
    .list('chantier')
    .filter((c) => client(s)(c.clientId))
    .map((c) => summary(s, c));
}
function budget(s, c) {
  const parts = summary(s, c);
  const costs = r(s)
    .list('depense', c.clientId)
    .filter((x) => x.project === c.id);
  const charges = costs.reduce((a, x) => a + x.cents, 0);
  const tracked = c.visits.flatMap((v) => jobs(s, c, v));
  const durations =
    tracked.filter((j) => !j.timer || j.status !== 'done').length +
    c.visits.reduce((a, v) => a + v.jobIds.length - jobs(s, c, v).length, 0);
  // Pièces consommées et matériel posé sans prix figé à la clôture, tant qu’aucune
  // dépense de matières ne chiffre la visite. Aucun tarif actuel n’est appliqué.
  const covered = new Set(costs.filter((x) => x.jobId).map((x) => x.jobId));
  const unpriced = tracked
    .filter((j) => j.status === 'done' && !covered.has(j.id))
    .reduce((a, j) => a + require('./stocks').costs(s, j.id).unknown, 0);
  const missing = durations + unpriced;
  const ms = tracked.reduce((a, j) => a + duration(j), 0);
  const work = Math.round((ms * c.hourly) / 3600000);
  return {
    ...parts,
    charges,
    work,
    ms,
    durations,
    unpriced,
    missing,
    costs,
    margin: missing || !c.costsConfirmed || parts.net == null ? null : parts.net - charges - work,
  };
}
function amount(v) {
  const n = number(v, 0, 1e7, 'Montant', false);
  ensure(Math.round(n * 100) / 100 === n, 400, 'Saisir les centimes.');
  return Math.round(n * 100);
}
function create(s, user, b) {
  admin(user);
  const q = e.quotes(s).find((q) => q.id === ID(b.quoteId) && q.accepted && !q.supplementOf);
  ensure(
    q &&
      !r(s)
        .list('chantier', q.clientId)
        .some((c) => c.quoteId === q.id),
    409,
    'Devis accepté sans chantier requis.',
  );
  const phases = [];
  for (const raw of arr(b.phases, 40)) {
    const p = object(raw);
    const label = t(p.label, 140, true);
    const after = p.after === null ? null : number(p.after, 0, phases.length - 1, 'Préalable');
    phases.push({
      id: randomUUID(),
      label,
      after: after == null ? null : phases[after].id,
      qty: number(p.qty, 1, 100000, 'Quantité'),
      unit: t(p.unit, 32, true),
    });
  }
  ensure(phases.length, 400, 'Indiquez les phases du chantier.');
  const data = {
    title: t(b.title, 120, true),
    quoteId: q.id,
    hourly: amount(b.hourly),
    phases,
    visits: [],
    costsConfirmed: false,
  };
  return { id: r(s).insert('chantier', data, { clientId: q.clientId, days: 1095 }) };
}
function phase(s, c, id) {
  const p = c.phases.find((p) => p.id === ID(id));
  ensure(p, 400, 'Phase inconnue.');
  return p;
}
function progress(s, c) {
  const actions = r(s)
    .list('avance', c.clientId)
    .filter((a) => a.project === c.id);
  return c.phases.map((p) => {
    const rows = actions.filter((a) => a.phaseId === p.id);
    const completed = rows.reduce((a, x) => a + x.qty, 0);
    return {
      ...p,
      done: completed >= p.qty,
      completed,
      history: rows.map(({ date, qty, note, area }) => ({ date, qty, note, area })),
    };
  });
}
function ready(s, c, phaseId) {
  const p = phase(s, c, phaseId);
  const steps = progress(s, c);
  ensure(!p.after || steps.some((x) => x.id === p.after && x.done), 409, 'Terminez la phase préalable.');
  return p;
}
function persist(s, c) {
  r(s).update('chantier', c.id, c.version, c, { days: 1095 });
}
function schedule(s, user, c, b, security) {
  admin(user);
  ensure(c.visits.length < 120, 409, 'Limite de visites du chantier.');
  const p = ready(s, c, b.phaseId);
  const team = arr(b.team, 20).map((id) => member(s, id).id);
  ensure(
    new Set(team).size === team.length && team.includes(ID(b.leader)),
    400,
    'Choisissez chaque participant une fois, chef compris.',
  );
  const date = day(b.date, true);
  ensure(date >= today(), 400, 'Jour de visite passé.');
  const common = {
    type: 'Installation',
    clientId: c.clientId,
    date,
    time: b.time,
    duration: b.duration,
    status: 'planned',
    lines: [],
  };
  const jobIds = [];
  for (const id of team) {
    const notes = [c.title, p.label, id === b.leader ? 'Chef de chantier' : 'Équipier', t(b.notes, 400)].join(
      ' · ',
    );
    const job = mutate(s, user, 'jobs', 'POST', null, { ...common, userId: id, notes });
    jobIds.push(job.id);
    security.log(user, 'plan', 'jobs', job.id);
  }
  const v = {
    id: randomUUID(),
    jobIds,
    leader: b.leader,
    leaderJob: jobIds[team.indexOf(b.leader)],
    phaseId: p.id,
    date,
    time: b.time,
    duration: b.duration,
  };
  c.visits.push(v);
  c.costsConfirmed = false;
  persist(s, c);
  return { id: c.id, visitId: v.id, jobIds };
}
function visit(s, c, b) {
  const v = c.visits.find((x) => x.id === ID(b.visitId));
  ensure(v, 404, 'Visite indisponible.');
  const group = jobs(s, c, v);
  ensure(
    group.length === v.jobIds.length &&
      group.every(
        (j) =>
          j.date === v.date && j.time === v.time && j.duration === v.duration && j.type === 'Installation',
      ) &&
      group.some((j) => j.id === v.leaderJob && j.userId === v.leader),
    409,
    'Équipe ou créneau du chantier modifié. Actualisez la visite avec le responsable.',
  );
  return { v, group };
}
function current(s, user, c, b) {
  const { v, group } = visit(s, c, b);
  const j = group.find((j) => j.userId === user.id);
  ensure(user.role === 'admin' || (j && j.status !== 'done'), 403, forbid);
  ensure(
    group.some((x) => x.status !== 'done'),
    409,
    'Visite close.',
  );
  return { v, group, j };
}
function advance(s, user, c, b) {
  const { v } = current(s, user, c, b);
  const p = ready(s, c, v.phaseId);
  const done = progress(s, c).find((x) => x.id === p.id).completed;
  const qty = number(b.qty, 0, p.qty - done, 'Quantité restante');
  const data = {
    project: c.id,
    phaseId: p.id,
    date: today(),
    qty,
    area: t(b.area, 120, true),
    note: t(b.note, 700, true),
  };
  const id = r(s).insert('avance', data, { days: 1095, clientId: c.clientId });
  persist(s, c);
  return { id };
}
function charge(s, user, c, b) {
  admin(user);
  if (b.confirm === true) {
    ensure(
      c.visits.length &&
        c.visits.every(
          (v) => jobs(s, c, v).length === v.jobIds.length && jobs(s, c, v).every((j) => j.status === 'done'),
        ),
      409,
      'Terminez les visites avant de confirmer les coûts.',
    );
    c.costsConfirmed = true;
  } else {
    const ref = t(b.reference, 100, true).toUpperCase().replace(/\s+/g, ' ');
    ensure(
      !r(s)
        .list('depense')
        .some((d) => d.ref === ref),
      409,
      'Cette pièce de coût est déjà imputée.',
    );
    const data = {
      project: c.id,
      category: choice(b.category, ['Matières', 'Trajet', 'Location', 'Sous-traitance'], 'Catégorie'),
      cents: amount(b.amount),
      ref,
    };
    // Facultatif : la dépense de matières chiffre les pièces sans prix de cette visite.
    if (b.jobId) {
      const jobId = ID(b.jobId);
      ensure(
        data.category === 'Matières' && c.visits.some((v) => v.jobIds.includes(jobId)),
        400,
        'Choisissez une visite du chantier et la catégorie Matières.',
      );
      data.jobId = jobId;
    }
    r(s).insert('depense', data, { clientId: c.clientId, days: 1095 });
    c.costsConfirmed = false;
  }
  persist(s, c);
  return { id: c.id };
}
function unused(s, user, c, b) {
  admin(user);
  const line = positions(s, c).find((x) => x.key === b.key);
  ensure(line, 409, 'Matériel prévu inconnu.');
  const qty = number(b.qty, 0, line.qty - line.installed, 'Quantité non utilisée');
  c.unused = (c.unused || []).filter((x) => x.key !== line.key);
  if (qty) c.unused.push({ key: line.key, qty, reason: t(b.reason, 200, true) });
  persist(s, c);
  return { id: c.id };
}
function positions(s, c) {
  const used = r(s)
    .list('pose', c.clientId)
    .filter((d) => d.project === c.id);
  const rows = quotesFor(s, c).flatMap((q) =>
    (q.materials || [])
      .filter((m) => m.modelId)
      .map((m, index) => {
        const key = q.id + '-' + index;
        const linked = used.filter((d) => d.key === key);
        const unused = c.unused?.find((x) => x.key === key)?.qty || 0;
        return {
          key,
          modelId: m.modelId,
          label: m.label,
          qty: m.qty,
          installed: linked.length,
          remaining: m.qty - linked.length - unused,
          unused,
          substitutions: linked.filter((d) => d.substitution).length,
        };
      }),
  );
  return rows;
}
function install(s, user, c, b, security) {
  const { group } = current(s, user, c, b);
  const j = group.find((j) => j.id === ID(b.jobId));
  ensure(
    j && (user.role === 'admin' || j.userId === user.id) && j.status === 'active',
    403,
    'Intervention active attribuée requise.',
  );
  rights.requireRight(s, user, 'ajouter_materiel_en_visite');
  const line = positions(s, c).find((row) => row.key === b.key);
  ensure(line && line.remaining > 0, 409, 'Quantité prévue atteinte.');
  const model = e.active(s, 'catalog', b.modelId);
  const substitution = line.modelId !== model.id;
  if (substitution) {
    admin(user);
    ensure(b.approved === true, 409, 'Validez explicitement la substitution.');
  }
  const serial = t(b.serial, 160, true);
  ensure(
    !s
      .list('equipment')
      .some((d) => !d.retiredOn && !d.archivedOn && d.serial?.toUpperCase() === serial.toUpperCase()),
    409,
    'Série indisponible.',
  );
  const { id } = mutate(s, user, 'equipment', 'POST', null, {
    catalogId: model.id,
    clientId: c.clientId,
    serial,
    location: t(b.location, 240, true),
    installed: j.date,
    installJobId: j.id,
  });
  r(s).insert(
    'pose',
    { project: c.id, key: b.key, equipmentId: id, substitution },
    { days: 1095, clientId: c.clientId },
  );
  security.log(user, 'create', 'equipment', id);
  persist(s, c);
  return { id };
}
function submissions(s, c, v) {
  return r(s)
    .list('contribution', c.clientId)
    .filter((d) => d.visitId === v.id);
}
function contribute(s, user, c, b) {
  const { v, j } = current(s, user, c, b);
  ensure(j && j.status !== 'done' && s.get('jobs', v.leaderJob)?.status !== 'done', 403, forbid);
  const old = submissions(s, c, v).find((x) => x.jobId === j.id);
  const data = {
    visitId: v.id,
    jobId: j.id,
    author: user.id,
    work: t(b.work, 1000, true),
    photo: e.image(b.photo, b.consent),
  };
  const opts = { days: 90, clientId: c.clientId };
  if (old) r(s).update('contribution', old.id, old.version, data, opts);
  else r(s).insert('contribution', data, opts);
  v.report = null;
  persist(s, c);
  return { id: c.id };
}
function compose(s, user, c, b) {
  const { v, group } = current(s, user, c, b);
  ensure(v.leader === user.id || user.role === 'admin', 403, forbid);
  const docs = submissions(s, c, v);
  const rows = group.map((j) => docs.find((d) => d.jobId === j.id && d.author === j.userId));
  ensure(rows.every(Boolean), 409, 'Une contribution manque encore.');
  const summary = rows.map((d, i) => `Contribution ${i + 1} · ${d.work}`).join('\n');
  ensure(summary.length <= 8500, 409, 'Raccourcissez les observations de l’équipe pour le rapport.');
  v.report = { summary, accepted: today() };
  persist(s, c);
  return { id: c.id };
}
const principal = ['Centrale', 'Détection', 'Signalisation', 'Transmission', 'Reprise de télésurveillance'];
const video = ['Présence d’image', 'Enregistrement', 'Relecture', 'Horodatage', 'Stockage'];
function template(s, user, b) {
  admin(user);
  const clientId = e.active(s, 'clients', b.clientId).id;
  const modelId = b.modelId ? e.active(s, 'catalog', b.modelId).id : '';
  const type = choice(b.type, ['Installation', 'Maintenance', 'Dépannage'], 'Visite');
  const lines = arr(b.lines, 30).map((x) => t(x, 150, true));
  const items = [...(b.alarm ? principal : []), ...(b.video ? video : []), ...lines];
  ensure(items.length && new Set(items).size === items.length, 400, 'Renseignez des contrôles distincts.');
  const data = { modelId, type, items };
  return { id: r(s).insert('trame', data, { days: 1095, clientId }) };
}
function checkable(s, user, id) {
  const j = e.active(s, 'jobs', id);
  ensure(
    j.userId &&
      (user.role === 'admin' || user.id === j.userId) &&
      j.status !== 'done' &&
      !require('./equipe').limit(s, user.id),
    403,
    forbid,
  );
  e.active(s, 'clients', j.clientId);
  return j;
}
function checklist(s, j) {
  const old = r(s)
    .list('essai', j.clientId)
    .find((d) => d.jobId === j.id);
  if (old) return old;
  const devices = s
    .where('SELECT * FROM equipment WHERE clientId=?', j.clientId)
    .filter((d) => !d.retiredOn && currentOwner(d));
  const points = [];
  for (const f of r(s).list('trame', j.clientId)) {
    if (f.type !== j.type) continue;
    if (!f.modelId) points.push(...f.items);
    else
      for (const device of devices.filter((d) => d.catalogId === f.modelId)) {
        for (const label of f.items)
          points.push(
            [device.name, device.location, device.id.slice(0, 8), label].filter(Boolean).join(' · '),
          );
      }
  }
  return { jobId: j.id, points: [...new Set(points)], version: 0 };
}
function control(s, user, b) {
  const j = checkable(s, user, b.jobId);
  ensure(j.status === 'active', 409, 'Démarrez cette visite avant de noter les essais.');
  const x = checklist(s, j);
  ensure(x.version === b.version, 409, 'Essais modifiés. Rechargez la visite.');
  if (!x.id) {
    ensure(b.begin === true, 409, 'Initialisez les essais.');
    const id = r(s).insert(
      'essai',
      {
        jobId: j.id,
        points: x.points,
        opened: new Date().toISOString(),
        operator: user.id,
        test: bool(b.test),
      },
      { days: 365, clientId: j.clientId },
    );
    return { id };
  }
  ensure(!x.completed, 409, 'Contrôles déjà arrêtés.');
  const rows = arr(b.rows, x.points.length).map((raw) => {
    const row = object(raw);
    const state = choice(row.state, ['Vérifié', 'Défaut', 'Sans objet'], 'État');
    return { state, detail: t(row.detail, 400, state !== 'Vérifié') };
  });
  ensure(rows.length === x.points.length, 409, 'Renseignez chaque contrôle.');
  const returned = bool(b.returned);
  const failed = rows.some((a) => a.state === 'Défaut') || (x.test && !returned);
  const docs = arr(b.documents || [], 25).map((raw) => ({
    label: t(object(raw).label, 120, true),
    done: bool(raw.done),
  }));
  const data = {
    ...x,
    rows,
    returned,
    failed,
    completed: new Date().toISOString(),
    by: user.id,
    documents: docs,
    training: t(b.training, 500),
  };
  if (failed) {
    data.reason = t(b.reason, 800, true);
    data.owner = member(s, b.owner).id;
    ensure(
      user.role === 'admin' || data.owner === user.id,
      403,
      'Le responsable attribue les suivis à un autre compte.',
    );
    data.due = day(b.due, true);
    ensure(data.due >= today(), 400, 'Échéance passée.');
    data.notice = t(b.notice, 220, true);
    data.faults = rows.flatMap((x, i) =>
      x.state === 'Défaut' ? [{ label: data.points[i], detail: x.detail }] : [],
    );
    if (x.test && !returned) data.faults.push({ label: 'Retour de test non confirmé', detail: data.reason });
    data.statement =
      'SERVICE DÉGRADÉ · ' +
      data.reason +
      ' · ' +
      data.faults.map((x) => x.label).join(', ') +
      ' · Suivi avant le ' +
      data.due;
    ensure(data.statement.length < 1500, 400, 'Trop de défauts. Regroupez les libellés de contrôle.');
  }
  return { id: r(s).update('essai', x.id, x.version, data, { days: 365 }) };
}
function closeGuard(s, j, id) {
  if (!s.suite || !s.extensions || !require('./dossiers').present(s)) return;
  const check = checklist(s, { ...j, id });
  if (check.id || check.points.length) {
    ensure(check.completed, 409, 'Chantiers · Complétez la remise en service avant clôture.');
    if (check.failed)
      ensure(
        j.summary.startsWith(check.statement),
        409,
        'Ajoutez le constat de service dégradé dans la conclusion avant signature.',
      );
  }
  for (const c of r(s).list('chantier', j.clientId)) {
    const v = c.visits.find((v) => v.jobIds.includes(id));
    if (!v) continue;
    if (v.leaderJob !== id) {
      ensure(
        v.report?.summary || submissions(s, c, v).some((x) => x.jobId === id && x.author === j.userId),
        409,
        'Chantiers · Saisissez votre contribution avant de clôturer.',
      );
      continue;
    }
    ensure(
      v.report?.summary && j.summary.includes(v.report.summary),
      409,
      'Chantiers · Validez et reprenez le rapport commun du chef dans la conclusion.',
    );
  }
}
function resolve(s, user, b) {
  const x = e.get(s, 'essai', b);
  ensure(
    x.failed &&
      !x.fixed &&
      (user.role === 'admin' ||
        (x.owner === user.id && require('./perimetre').assigned(s, user, x.clientId))),
    403,
    forbid,
  );
  return {
    id: r(s).update(
      'essai',
      x.id,
      x.version,
      { ...x, fixed: today(), proof: t(b.proof, 400, true), fixedBy: user.id },
      { days: 365 },
    ),
  };
}
module.exports = {
  presence,
  transition,
  offline,
  release,
  unused,
  duration,
  access,
  jobs,
  budgets,
  budget,
  create,
  schedule,
  progress,
  advance,
  charge,
  positions,
  install,
  submissions,
  contribute,
  compose,
  template,
  checklist,
  control,
  closeGuard,
  resolve,
};
