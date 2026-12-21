// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash } = require('node:crypto');
const { ensure, identifier, object, choice, text } = require('./validation');
const { json, readJson } = require('./http');
const { records, present } = require('./dossiers');
const { plus } = require('./conservation');
const { currentOwner } = require('./sites');
const { mutate, today } = require('./business');
const team = require('./equipe'),
  rules = require('./droits');
const ledger = (s) => records(s, 'gouvernance');
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const denied = 'Accès réservé au responsable.';
const stale = 'Dossier modifié, expiré ou inaccessible.';
const reserved = [
  'Comptes et accès des autres',
  'Licence et formule',
  'Effacements',
  'Journal',
  'Double authentification des autres',
  'Courrier sortant',
  'Gestion des droits',
];
const open = (j) => currentOwner(j) && ['planned', 'active'].includes(j.status);
function accessReview(s) {
  const { version, profiles, assignments } = rules.config(s);
  const assigned = new Set(
    s
      .list('jobs')
      .filter(open)
      .map((j) => j.userId),
  );
  const users = s
    .list('users')
    .filter((u) => u.role === 'tech')
    .map((u) => {
      const link = Object.prototype.hasOwnProperty.call(assignments, u.id)
        ? assignments[u.id]
        : { profile: 'technicien', overrides: {} };
      const enabled = team.allowed(s, u);
      return {
        id: u.id,
        name: u.name,
        enabled,
        external: team.limit(s, u.id),
        unused: !assigned.has(u.id),
        profile: link.profile,
        exceptions: link.overrides,
        rights: enabled ? rules.effective(s, u) : {},
      };
    });
  return { version, profiles, users, reserved };
}
function transfer(s, user, b) {
  const job = s.get('jobs', identifier(b.id)),
    worker = s.get('users', identifier(b.userId));
  ensure(open(job) && job.version === b.version && job.userId && job.userId !== worker?.id, 409, stale);
  ensure(
    worker?.role === 'tech' && !team.limit(s, worker.id) && team.allowed(s, worker, job.date),
    403,
    'Intervenant indisponible.',
  );
  ensure(
    !job.timer || job.timer.state === 'idle',
    409,
    'Terminez le pointage avant la passation. Conservez les temps dans la visite d’origine et créez une autre visite si nécessaire.',
  );
  const tasks = text(b.tasks, 'Actions restantes', 800, true),
    parts = text(b.parts, 'Pièces à récupérer', 400);
  const note = text(b.note, 'Consignes', 400);
  const { id } = mutate(s, user, 'jobs', 'PUT', job.id, { ...job, userId: worker.id });
  // Les consignes ne sont ni intégrées au rapport du client ni stockées dans les notes historiques.
  const r = ledger(s);
  for (const old of r.list('passation', job.clientId))
    if (old.job === id) r.remove('passation', old.id, old.version);
  r.insert(
    'passation',
    { job: id, worker: worker.id, tasks, parts, note, revision: s.get('jobs', id).version },
    { days: 30, clientId: job.clientId },
  );
  return { id };
}
function handovers(s, user) {
  return ledger(s)
    .list('passation')
    .filter((x) => {
      const job = s.get('jobs', x.job);
      return (
        open(job) &&
        x.clientId === job.clientId &&
        job.userId === x.worker &&
        job.version === x.revision &&
        (user.role === 'admin' || (user.id === x.worker && !team.limit(s, user.id)))
      );
    });
}
function duplicates(s) {
  const rows = [],
    decisions = new Map(
      ledger(s)
        .list('comparaison')
        .map((x) => [x.pair, x.decision]),
    );
  const norm = (x) =>
    String(x || '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const sites = new Map(
    s
      .list('clients')
      .filter(currentOwner)
      .map((x) => [x.id, x]),
  );
  for (const [table, key, label] of [
    ['customers', (x) => norm(x.name), (x) => [x.name, x.city, x.zip]],
    [
      'clients',
      (x) => x.address && x.city && norm(x.address) + '|' + norm(x.city),
      (x) => [x.name, x.address, x.zip, x.city],
    ],
    [
      'equipment',
      (x) => sites.has(x.clientId) && !x.retiredOn && norm(x.serial),
      (x) => [x.brand, x.model, x.serial, sites.get(x.clientId)?.name, x.location],
    ],
  ]) {
    const seen = new Map();
    for (const x of s.list(table).filter(currentOwner)) {
      const k = key(x);
      if (!k) continue;
      const old = seen.get(k);
      if (!old) {
        seen.set(k, x);
        continue;
      }
      const pair = digest([table, old.id, old.version, x.id, x.version]);
      rows.push({
        pair,
        table,
        first: label(old).filter(Boolean).join(' · '),
        second: label(x).filter(Boolean).join(' · '),
        decision: decisions.get(pair) || '',
      });
    }
  }
  return rows;
}
function retention(s) {
  const deadlines = s.db
    .prepare(
      'SELECT domain,kind,COUNT(*) AS total,MIN(expires) AS next FROM extension_records GROUP BY domain,kind ORDER BY next,domain,kind',
    )
    .all();
  const history = s.db
    .prepare(
      "SELECT data FROM extension_records WHERE domain='gouvernance' AND kind='purge' AND expires>? ORDER BY rowid DESC LIMIT 30",
    )
    .all(today())
    .map((x) => JSON.parse(x.data));
  return { deadlines, history };
}
function registerPurge(s, day, result) {
  if (!s.suite) return;
  const db = s.db;
  db.prepare(
    "DELETE FROM extension_records WHERE domain='gouvernance' AND kind='purge' AND json_extract(data,'$.day')=? AND json_extract(data,'$.ok')=?",
  ).run(day, +result.ok);
  db.prepare(
    "INSERT INTO extension_records(id,domain,kind,data,expires) VALUES(?,'gouvernance','purge',?,?)",
  ).run(
    require('node:crypto').randomUUID(),
    JSON.stringify({ day, ...result }),
    require('./conservation').plus(day, 0, 30),
  );
}
const PROOF_DAYS = 1095;
const types = ['Accès', 'Rectification', 'Effacement', 'Opposition'];
const outcomes = [
  'Correction vérifiée',
  'Effacement vérifié',
  'Réponse remise',
  'Obligation de conservation',
  'Droits de tiers',
];
// Réponse due dans un mois (art. 12.3 RGPD), prolongeable une fois de deux mois motivés.
const due = (x) => x.due || plus(x.date, 1, 0);
const SOON_DAYS = 7;
function pending(s) {
  if (!present(s)) return [];
  return s.db
    .prepare("SELECT data FROM extension_records WHERE domain='gouvernance' AND kind='demande'")
    .all()
    .map((x) => JSON.parse(x.data));
}
// Compteurs sans identité pour l'alerte du responsable.
function alerts(s, day = today()) {
  const soon = plus(day, 0, SOON_DAYS);
  const list = pending(s).map(due);
  return { late: list.filter((d) => d < day).length, soon: list.filter((d) => d >= day && d <= soon).length };
}
// Une demande ouverte n'expire jamais : le passage de conservation repousse son échéance.
function keepOpen(s, day) {
  if (!present(s)) return;
  s.db
    .prepare(
      "UPDATE extension_records SET expires=? WHERE domain='gouvernance' AND kind='demande' AND expires<=?",
    )
    .run(plus(day, 0, 365), plus(day, 0, 30));
}
function request(s, b) {
  const r = ledger(s);
  if (b.action === 'ouvrir') {
    const c = s.get('customers', identifier(b.customer));
    ensure(
      currentOwner(c) && b.verified === true,
      400,
      'Vérifiez l’identité de la personne sans joindre de justificatif.',
    );
    const kind = choice(b.kind, types, 'Demande');
    const fields = ['name', 'contact', 'email', 'phone'].filter((k) => b[k] === true && c[k]);
    ensure(fields.length, 400, 'Choisissez uniquement les champs personnels vérifiés.');
    const date = today();
    return {
      id: r.insert(
        'demande',
        { customer: c.id, kind, fields, date, due: plus(date, 1, 0), revision: c.version },
        { days: 365 },
      ),
    };
  }
  const item = r.get('demande', b.id);
  ensure(item && item.version === b.version, 409, stale);
  if (b.action === 'prolonger') {
    const reason = text(b.reason, 'Motif de prolongation', 400, true);
    ensure(
      !item.extended && today() <= due(item),
      409,
      'Prolongation déjà décidée ou délai initial dépassé.',
    );
    r.update(
      'demande',
      item.id,
      item.version,
      { ...item, due: plus(item.date, 3, 0), extended: { reason, date: today() } },
      { days: 365 },
    );
    return { id: item.id };
  }
  if (b.action === 'export') {
    const c = s.get('customers', item.customer);
    ensure(
      b.verified === true && currentOwner(c) && item.revision === c.version && item.kind === 'Accès',
      409,
      'Identité ou fiche à vérifier de nouveau.',
    );
    return { id: item.id, export: Object.fromEntries(item.fields.map((k) => [k, c[k]])) };
  }
  const outcome = choice(b.outcome, outcomes, 'Suite donnée');
  ensure(
    b.action === 'clore' &&
      b.verified === true &&
      (!outcomes.slice(0, 2).includes(outcome) ||
        item.kind === (outcome === outcomes[0] ? types[1] : types[2])),
    400,
    'Vérifiez le traitement effectif avant clôture.',
  );
  r.remove('demande', item.id, item.version);
  // Preuve du traitement sans identité : dates, délai et décision.
  const closed = {
    date: today(),
    received: item.date,
    due: due(item),
    late: today() > due(item),
    extended: !!item.extended,
    kind: item.kind,
    outcome,
  };
  return { id: r.insert('suite', closed, { days: PROOF_DAYS }) };
}
function state(s, user) {
  const passes = handovers(s, user);
  if (user.role !== 'admin') return { passes };
  const r = ledger(s);
  return {
    passes,
    access: accessReview(s),
    pairs: duplicates(s),
    retention: retention(s),
    requests: r.list('demande').map((x) => ({ ...x, due: due(x) })),
    alerts: alerts(s),
    closed: r.list('suite'),
    imports: r.list('lot').map(({ date, stats }) => ({ date, stats })),
    types,
    outcomes,
  };
}
function service({ database: s, signedIn, security, suspended }) {
  const actor = (req) => {
    const session = signedIn(req),
      user = s.get('users', session.id);
    ensure(s.suite && !suspended && team.allowed(s, user) && session.role === user.role, 403, denied);
    return user;
  };
  return async (req, res, path) => {
    const before = actor(req),
      key = path.slice('/api/gouvernance/'.length);
    if (req.method === 'GET' && key === 'state') return json(res, state(s, before));
    ensure(before.role === 'admin', 403, denied);
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req, 12000)),
      user = actor(req);
    ensure(user.role === 'admin' && user.id === before.id, 403, denied);
    const result = s.atomic(() => {
      const r = ledger(s);
      let reply;
      if (key === 'passation') reply = transfer(s, user, b);
      else if (key === 'droits') {
        const u = s.get('users', identifier(b.id));
        ensure(
          u?.role === 'tech' && team.allowed(s, u) && !team.limit(s, u.id),
          403,
          'Le compte est inactif ou temporaire.',
        );
        const entry = accessReview(s).users.find((x) => x.id === u.id);
        ensure(b.confirm === true, 400, 'Confirmez la révision.');
        const overrides = { ...entry.exceptions };
        const right = choice(b.right, Object.keys(rules.defaults), 'Droit');
        overrides[right] = typeof rules.defaults[right] === 'boolean' ? false : rules.defaults[right];
        reply = rules.assign(s, security, user, u.id, {
          profile: entry.profile,
          version: b.version,
          overrides,
        });
        s.revoke(u.id);
      } else if (key === 'demande') reply = request(s, b);
      else if (key === 'comparaison') {
        const pair = duplicates(s).find((x) => x.pair === b.pair);
        ensure(pair && !pair.decision, 409, stale);
        const decision = choice(b.decision, ['Distincts', 'À rapprocher manuellement'], 'Décision');
        reply = { id: r.insert('comparaison', { pair: b.pair, decision }, { days: 90 }) };
      } else ensure(false, 404, 'Commande inconnue.');
      security.log(user, key === 'demande' ? key + '-' + b.action : key, 'gouvernance', reply.id);
      return reply;
    });
    return json(res, result);
  };
}
module.exports = { state, service, registerPurge, transfer, accessReview, duplicates, alerts, keepOpen };
