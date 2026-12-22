// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomBytes, createHash } = require('node:crypto');
const { hashPassword, verify } = require('./auth');
const v = require('./validation');
const { ensure, identifier, number, text, object, choice } = v;
const { currentOwner } = require('./sites');
const { records, present } = require('./dossiers');
const { json, readJson } = require('./http');
const { today } = require('./business');
const relation = require('./relation');
const minute = (t) => 60 * Number(t.slice(0, 2)) + Number(t.slice(3));
const rights = ['visits', 'support', 'accounts', 'approval', 'reports'];
const events = ['rappel', 'depart', 'retard', 'fin', 'retour', 'rapport', 'reception'];
const proof = (t) => createHash('sha256').update(t).digest('hex');
const denied = 'Cet accès client est fermé ou ne permet pas cette action.';
const ledger = (s) => records(s, 'portail');
function site(s, id) {
  const c = s.get('clients', identifier(id));
  ensure(currentOwner(c) && currentOwner(s.get('customers', c.customerId)), 403, denied);
  return c;
}
function grants(s, account) {
  return ledger(s)
    .list('droit')
    .filter(
      (d) =>
        d.accountId === account.id &&
        d.until >= today() &&
        s.get('clients', d.clientId)?.customerId === account.customerId,
    );
}
function overlap(s, j, now = Date.now()) {
  if (!s.suite || !present(s) || !j.time || !j.userId || j.status === 'done') return false;
  return ledger(s)
    .list('option')
    .some(
      (d) =>
        d.jobId !== j.id &&
        d.until > now &&
        d.date === j.date &&
        (d.userId === j.userId || d.clientId === j.clientId) &&
        minute(j.time) < minute(d.time) + d.duration &&
        minute(d.time) < minute(j.time) + j.duration,
    );
}
// Par défaut, le client ne choisit qu’un horaire : l’intervenant affecté reste le même.
// Un remplaçant n’est proposé qu’après activation explicite, s’il est technicien actif,
// hors mission temporaire et déjà habilité sur le site. Le responsable le voit avant de valider.
const others = 'portail.intervenants.autres';
function substitute(s, u, j) {
  return (
    s.setting(others) === '1' &&
    !!u?.active &&
    u.role === 'tech' &&
    !require('./equipe').limit(s, u.id) &&
    require('./perimetre').site(s, u, j.clientId)
  );
}
function reserve(s, j, b, slots, now) {
  const found = [
    s.get('users', j.userId),
    ...s
      .list('users')
      .filter((u) => u.id !== j.userId && substitute(s, u, j))
      .sort((a, b) => a.id.localeCompare(b.id)),
  ];
  const result = new Map();
  for (const u of found) {
    if (!u?.active) continue;
    for (const o of slots(s, { ...j, userId: u.id })) {
      if (overlap(s, { ...j, ...o, userId: u.id }, now)) continue;
      if (!result.has(o.date + o.time)) result.set(o.date + o.time, { ...o, userId: u.id });
    }
  }
  const list = Array.from(result.values()).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (!b) return list.map(({ date, time }) => ({ date, time })).slice(0, 18);
  const slot = list.find((x) => x.date === b.date && x.time === b.time);
  ensure(slot, 409, 'Créneau indisponible. Actualisez les propositions.');
  const r = ledger(s);
  for (const d of r.list('option', j.clientId)) if (d.jobId === j.id) r.remove('option', d.id, d.version);
  const until = now + 15 * 60000;
  r.insert(
    'option',
    { jobId: j.id, versionJob: j.version, ...slot, until, duration: j.duration },
    { days: 2, clientId: j.clientId },
  );
  return until;
}
function held(s, j, now) {
  const hold = ledger(s)
    .list('option', j.clientId)
    .find((d) => d.jobId === j.id);
  return hold && hold.until > now && hold.versionJob === j.version ? hold : null;
}
function option(s, j, now) {
  const r = ledger(s);
  const hold = r.list('option', j.clientId).find((d) => d.jobId === j.id);
  if (hold) r.remove('option', hold.id, hold.version);
  return hold && hold.until > now && hold.versionJob === j.version ? hold : null;
}
function validRights(b) {
  ensure(
    Array.isArray(b.rights) && b.rights.length && b.rights.length <= rights.length,
    400,
    'Choisissez des autorisations.',
  );
  return [...new Set(b.rights.map((k) => choice(k, rights, 'Droit client')))];
}
function days(until) {
  const n = (Date.parse(v.day(until, true)) - Date.parse(today())) / 86400000 + 1;
  return number(n, 1, 365, 'Fin de la délégation dans les 365 jours');
}
function has(ctx, key) {
  return !ctx.grant || ctx.grant.rights.includes(key);
}
function restrict(ctx, path) {
  if (ctx.assistance) ensure(['view', 'sav', 'devis', 'thread', 'seen', 'leave'].includes(path), 403, denied);
  const needed = {
    invoice: 'accounts',
    accept: 'approval',
    pdf: 'reports',
    sav: 'support',
    devis: 'support',
    thread: 'support',
    seen: 'support',
    change: 'visits',
    slots: 'visits',
    confirm: 'visits',
    sms: 'visits',
    rating: 'reports',
    withdraw: 'reports',
  }[path];
  if (needed) ensure(has(ctx, needed), 403, denied);
}
function cleanView(s, ctx, data) {
  const r = ledger(s),
    siteId = ctx.site.id;
  const allow = (key) => has(ctx, key);
  if (!allow('visits')) {
    data.visits = [];
    delete data.sms;
  }
  if (!allow('support')) data.tickets = [];
  if (!allow('reports')) {
    data.reports = [];
    data.receipts = [];
  }
  if (!allow('accounts')) {
    data.invoices = [];
    data.contracts = [];
  }
  data.documents = data.documents.filter((d) =>
    d.kind === 'facture' ? allow('accounts') : allow('approval'),
  );
  const statuses = r.list('avis', siteId);
  for (const j of data.visits)
    j.notice = statuses
      .filter(
        (x) => x.jobId === j.id && x.assigned === s.get('jobs', j.id)?.userId && x.jobVersion === j.version,
      )
      .map((x) => ({ kind: x.event, minutes: x.minutes, at: x.at }));
  const ratings = r.list('satisfaction', siteId);
  for (const j of data.reports) j.feedback = ratings.find((x) => x.jobId === j.id)?.state || '';
  data.allowed = ctx.grant?.rights || rights;
  data.scopes = ctx.scopes || [];
  data.selected = siteId;
  if (ctx.assistance) return data;
  data.preferences = r.list('preference', siteId).find((x) => x.person === ctx.actor.id)?.enabled || [];
  const tomorrow = require('./conservation').plus(today(), 0, 1);
  if (data.preferences.includes('rappel')) {
    const previous = r.list('alerte', siteId);
    for (const j of data.visits)
      if (
        j.date === tomorrow &&
        !previous.some((a) => a.event === 'rappel' && a.person === ctx.actor.id && a.jobId === j.id)
      )
        r.insert(
          'alerte',
          { event: 'rappel', person: ctx.actor.id, jobId: j.id, at: Date.now() },
          { days: 2, clientId: siteId },
        );
  }
  const shares = new Set(
    records(s, 'chantiers')
      .list('suivi', siteId)
      .filter(
        (x) =>
          x.shared && !records(s, 'parc').get('pv', x.pv)?.cancelled && records(s, 'parc').get('pv', x.pv),
      )
      .map((x) => x.jobId),
  );
  data.alerts = r
    .list('alerte', siteId)
    .filter(
      (x) =>
        x.person === ctx.actor.id &&
        data.preferences.includes(x.event) &&
        (x.event !== 'reception' || shares.has(x.jobId)) &&
        (x.event !== 'rappel' || data.visits.some((j) => j.id === x.jobId && j.date === tomorrow)) &&
        (!['depart', 'retard'].includes(x.event) ||
          data.visits.some((j) => j.id === x.jobId && j.notice.some((n) => n.at === x.at))) &&
        (x.jobId
          ? data.visits.some((j) => j.id === x.jobId) || data.reports.some((j) => j.id === x.jobId)
          : true),
    )
    .map(({ event, at }) => ({ event, at }))
    .slice(-20);
  return data;
}
function thread(s, siteId, id, admin = false) {
  return ledger(s)
    .list('message', siteId)
    .filter((m) => m.ticket === id)
    .map((m) => ({
      at: m.at,
      body: m.body,
      author: m.author,
      read: !!m.read,
      ...(admin ? { id: m.id } : {}),
    }));
}
function discussion(s, c, id, author, body, now) {
  const r = ledger(s),
    ticket = s.db
      .prepare('SELECT * FROM espace_requests WHERE id=? AND clientId=?')
      .get(identifier(id), c.id);
  ensure(ticket, 404, 'Demande introuvable.');
  const msgs = r.list('message', c.id).filter((m) => m.ticket === id);
  ensure(msgs.length < 150, 409, 'Ouvrez une nouvelle demande.');
  if (ticket.response && !msgs.some((m) => m.author === 'entreprise' && m.body === ticket.response))
    r.insert(
      'message',
      { ticket: id, author: 'entreprise', at: ticket.updated, body: ticket.response },
      { clientId: c.id, days: 180 },
    );
  r.insert(
    'message',
    { ticket: id, author, at: now, body: text(body, 'Message', 3000, true) },
    { clientId: c.id, days: 180 },
  );
  if (author === 'client')
    s.db
      .prepare("UPDATE espace_requests SET status='new',updated=? WHERE id=?")
      .run(Math.max(now, ticket.updated + 1), id);
}
function seen(s, siteId, id, author) {
  for (const row of ledger(s).list('message', siteId))
    if (row.ticket === id && row.author !== author && !row.read)
      s.db
        .prepare("UPDATE extension_records SET data=json_set(data,'$.read',1),version=version+1 WHERE id=?")
        .run(row.id);
}
function preference(s, ctx, b) {
  const r = ledger(s),
    clientId = ctx.site.id,
    person = ctx.actor.id;
  ensure(Array.isArray(b.enabled) && b.enabled.length <= events.length, 400, 'Préférences incorrectes.');
  const enabled = [...new Set(b.enabled.map((x) => choice(x, events, 'Événement')))];
  const previous = r.list('preference', clientId).find((x) => x.person === person);
  if (previous) r.remove('preference', previous.id, previous.version);
  for (const a of r.list('alerte', clientId))
    if (a.person === person && !enabled.includes(a.event)) r.remove('alerte', a.id, a.version);
  if (enabled.length) r.insert('preference', { person, enabled }, { clientId, days: 180 });
}
function alert(s, clientId, event, jobId, now) {
  if (!s.suite) return;
  const r = ledger(s);
  for (const pref of r.list('preference', clientId))
    if (pref.enabled.includes(event))
      r.insert('alerte', { person: pref.person, event, jobId, at: now }, { clientId, days: 14 });
}
function completion(s, job, jobId, now = Date.now()) {
  if (!s.suite || job.status !== 'done' || !job.snapshot?.client) return;
  for (const event of ['fin', 'rapport']) alert(s, job.clientId, event, jobId, now);
  const checks = records(s, 'chantiers').list('essai', job.clientId);
  if (checks.some((x) => x.jobId === jobId && x.completed && x.test && x.returned && !x.failed))
    alert(s, job.clientId, 'retour', jobId, now);
}
function customer(s, ctx, path, b, security, now, support) {
  const { site: c, actor } = ctx,
    clientId = c.id,
    r = ledger(s);
  restrict(ctx, path);
  if (path === 'preferences') {
    ensure(ctx.grant, 403, denied);
    preference(s, ctx, b);
  } else if (path === 'thread') discussion(s, c, b.id, 'client', b.body, now);
  else if (path === 'seen') seen(s, clientId, identifier(b.id), 'client');
  else if (['rating', 'withdraw'].includes(path)) {
    const j = s.get('jobs', identifier(b.id));
    ensure(
      currentOwner(j) && j.status === 'done' && j.clientId === clientId && j.snapshot?.client,
      403,
      denied,
    );
    const old = r.list('satisfaction', clientId).find((x) => x.jobId === j.id);
    if (path === 'withdraw') {
      ensure(old && old.state === 'answered' && old.person === actor.id, 403, denied);
      r.update('satisfaction', old.id, old.version, { jobId: j.id, state: 'withdrawn' }, { days: 180 });
    } else {
      ensure(!old, 409, 'Cette invitation a déjà été utilisée.');
      const data = {
        jobId: j.id,
        person: actor.id,
        state: 'answered',
        score: number(b.score, 1, 5, 'Note'),
        comment: text(b.comment, 'Avis', 750),
      };
      if (b.contact === true) {
        ensure(has(ctx, 'support'), 403, denied);
        data.ticket = support(
          s,
          c,
          actor,
          {
            subject: 'Demande de rappel',
            detail: 'Après intervention du ' + j.date + '. Merci de me rappeler.',
          },
          security,
          now,
        ).id;
      }
      r.insert('satisfaction', data, { clientId, days: 180 });
    }
  } else return null;
  security.log(actor, 'client-' + path, 'clients', clientId);
  return { ok: true };
}
function reportDeparture(s, user, b, now) {
  const j = s.get('jobs', identifier(b.id));
  ensure(
    currentOwner(j) &&
      j.userId &&
      j.status !== 'done' &&
      j.version === b.version &&
      (user.role === 'admin' || j.userId === user.id),
    403,
    denied,
  );
  site(s, j.clientId);
  const event = choice(b.event, ['depart', 'retard'], 'Avis');
  const minutes = event === 'retard' ? number(b.minutes, 1, 720, 'Retard') : 0;
  const r = ledger(s);
  for (const a of r.list('avis', j.clientId))
    if (a.jobId === j.id && a.event === event) r.remove('avis', a.id, a.version);
  r.insert(
    'avis',
    { jobId: j.id, assigned: j.userId, jobVersion: j.version, event, minutes, at: now },
    { days: 2, clientId: j.clientId },
  );
  alert(s, j.clientId, event, j.id, now);
}
function purge(s, now) {
  const db = s.db;
  if (!present(s)) return 0;
  let count = db
    .prepare(
      "DELETE FROM extension_records WHERE domain='portail' AND kind='option' AND json_extract(data,'$.until')<=?",
    )
    .run(now).changes;
  count += db
    .prepare(
      "DELETE FROM extension_records AS a WHERE domain='portail' AND kind='compte' AND NOT EXISTS (SELECT 1 FROM extension_records d WHERE d.domain='portail' AND d.kind='droit' AND json_extract(d.data,'$.accountId')=a.id)",
    )
    .run().changes;
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='espace_requests'").get())
    count += db
      .prepare(
        "DELETE FROM extension_records WHERE domain='portail' AND kind='message' AND json_extract(data,'$.ticket') NOT IN (SELECT id FROM espace_requests)",
      )
      .run().changes;
  return count;
}
function service({ database: s, auth, security, signedIn, clock = Date.now }) {
  const r = ledger(s),
    sessions = new Map(),
    invites = new Map();
  const code = () => randomBytes(32).toString('base64url');
  function sweep() {
    const now = clock();
    for (const map of [sessions, invites]) for (const [k, val] of map) if (val.expires <= now) map.delete(k);
  }
  function end(id) {
    for (const map of [sessions, invites]) for (const [k, val] of map) if (val.id === id) map.delete(k);
  }
  function account(id) {
    const a = r.get('compte', id);
    ensure(a && grants(s, a).length, 403, denied);
    return a;
  }
  function start(id) {
    end(id);
    sweep();
    ensure(invites.size < 1024, 429, 'Trop d’invitations en attente.');
    const invitation = code();
    invites.set(proof(invitation), { id, expires: clock() + 900000 });
    return { id, invitation };
  }
  async function login(req, res, mode, b) {
    const email = v.email(b.email);
    const tag = 'client-' + email;
    auth.beginAttempt(req, tag);
    sweep();
    const found = r.list('compte').find((a) => a.email === email);
    if (mode === 'ouvrir') {
      const key = proof(text(b.invitation, 'Invitation', 80, true));
      const invite = invites.get(key);
      ensure(found && invite && invite.id === found.id && invite.expires > clock(), 403, denied);
      const hash = await hashPassword(b.password);
      ensure(
        invites.get(key) === invite &&
          invite.expires > clock() &&
          account(found.id).version === found.version,
        403,
        denied,
      );
      r.update('compte', found.id, found.version, { ...found, hash }, { days: 365 });
      end(found.id);
    } else {
      await verify(b.password, found?.hash);
      ensure(found && account(found.id).version === found.version, 403, denied);
    }
    const a = account(found.id);
    // Identifiants corrects : le compteur d'essais est remis à zéro avant tout contrôle d'étiquette.
    auth.success(tag);
    // Sans le portail QR activé, le champ assistance est ignoré, exactement comme en 0.7.
    let assistance =
      mode === 'connexion' && relation.active(s) && b.assistance !== undefined ? b.assistance : undefined;
    let closed = false;
    if (assistance !== undefined) {
      try {
        site(s, relation.resolve(s, assistance, grants(s, a)).clientId);
      } catch (error) {
        if (error?.status !== 403) throw error;
        // Étiquette fermée, remplacée ou hors des sites du compte : session normale, refus tracé.
        security.log({ id: a.id }, 'client-connexion-etiquette-refusee', 'portail', a.id);
        assistance = undefined;
        closed = true;
      }
    }
    ensure(sessions.size < 3000, 429, 'Trop de sessions en cours.');
    const value = code(),
      expires = clock() + 1200000;
    end(a.id);
    sessions.set(proof(value), { id: a.id, expires, version: a.version, assistance });
    security.log({ id: a.id }, 'client-connexion', 'portail', a.id);
    return json(res, {
      value,
      expires,
      ...(assistance ? { assistance: true } : {}),
      ...(closed ? { etiquette: 'fermee' } : {}),
    });
  }
  function access(req) {
    sweep();
    const raw = /^Client ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '');
    const sig = raw && proof(raw[1]),
      session = sessions.get(sig);
    ensure(session, 403, denied);
    const a = account(session.id);
    ensure(session.version === a.version, 403, denied);
    const all = grants(s, a);
    const list = session.assistance ? [relation.resolve(s, session.assistance, all)] : all;
    const grant = req.headers['x-terrain-site']
      ? list.find((d) => d.clientId === req.headers['x-terrain-site'])
      : list[0];
    ensure(grant, 403, denied);
    const c = site(s, grant.clientId);
    return {
      site: c,
      link: { id: a.id, expires: session.expires },
      grant,
      assistance: !!session.assistance,
      scopes: list.map((d) => ({ id: d.clientId, name: site(s, d.clientId).name })),
      actor: { id: a.id },
      leave: () => sessions.delete(sig),
    };
  }
  function admin(user, key, b) {
    if (key === 'notice') {
      reportDeparture(s, user, b, clock());
      security.log(user, 'visite-avis', 'jobs', b.id);
      return { ok: true };
    }
    ensure(user.role === 'admin', 403, denied);
    if (key === 'etiquette') return relation.change(s, user, site(s, b.clientId).id, b, security);
    if (key === 'state') {
      const people = r.list('compte').map(({ id, version, name, email, customerId, expires, hash }) => ({
        id,
        version,
        name,
        email,
        customerId,
        expires,
        active: !!hash,
      }));
      return {
        ...relation.state(s),
        people,
        grants: r.list('droit'),
        ratings: r.list('satisfaction').filter((x) => x.state === 'answered'),
        others: s.setting(others) === '1',
      };
    }
    if (key === 'intervenants') {
      s.set(others, b.enabled === true ? '1' : '0');
      security.log(user, 'client-intervenants', 'settings', others);
      return { ok: true };
    }
    if (key === 'revoke' || key === 'invite') {
      const a = account(identifier(b.id));
      ensure(a.version === b.version, 409, 'Compte modifié.');
      security.log(user, 'client-' + key, 'portail', a.id);
      if (key === 'invite') {
        r.update('compte', a.id, a.version, { ...a, hash: null }, { days: 365 });
        return start(a.id);
      }
      for (const d of grants(s, a)) r.remove('droit', d.id, d.version);
      r.remove('compte', a.id, a.version);
      end(a.id);
      return { ok: true };
    }
    if (key === 'remove') {
      const d = r.get('droit', identifier(b.id));
      ensure(d, 404, 'Délégation introuvable.');
      r.remove('droit', d.id, b.version);
      for (const kind of ['preference', 'alerte'])
        for (const x of r.list(kind, d.clientId))
          if (x.person === d.accountId) r.remove(kind, x.id, x.version);
      if (!r.list('droit').some((x) => x.accountId === d.accountId)) {
        const a = r.get('compte', d.accountId);
        if (a) r.remove('compte', a.id, a.version);
        end(d.accountId);
      }
      security.log(user, 'client-retrait', 'clients', d.clientId);
      return { ok: true };
    }
    ensure(key === 'grant', 404, 'Commande inconnue.');
    const c = site(s, b.clientId),
      n = days(b.until);
    let a;
    if (b.accountId) {
      a = account(identifier(b.accountId));
      ensure(a.customerId === c.customerId, 403, denied);
    } else {
      const email = v.email(b.email);
      ensure(
        !r.list('compte').some((x) => x.email === email),
        409,
        'Adresse déjà rattachée à un compte client.',
      );
      const id = r.insert(
        'compte',
        { customerId: c.customerId, name: text(b.name, 'Nom', 120, true), email },
        { days: 365 },
      );
      a = r.get('compte', id);
    }
    const old = r.list('droit', c.id).find((x) => x.accountId === a.id);
    ensure(
      !old || b.version === old.version,
      409,
      'Cette délégation existe déjà. Retirez-la avant de la remplacer.',
    );
    const data = { accountId: a.id, until: v.day(b.until, true), rights: validRights(b) };
    ensure(data.until < a.expires, 400, 'La délégation dépasse la date d’expiration du compte.');
    if (old) r.update('droit', old.id, old.version, data, { days: n });
    else r.insert('droit', data, { days: n, clientId: c.id });
    if (s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='espace_links'").get()) {
      const exists = s.db.prepare('SELECT 1 FROM espace_links WHERE clientId=?').get(c.id);
      ensure(
        !exists || b.replaceLink === true,
        409,
        'Ce site a un lien. Confirmez sa révocation avant de passer aux comptes.',
      );
      if (exists) s.db.prepare('DELETE FROM espace_links WHERE clientId=?').run(c.id);
    }
    security.log(user, 'client-delegation', 'clients', c.id);
    return b.accountId ? { ok: true } : start(a.id);
  }
  async function route(req, res, path) {
    if (path === '/api/portail/actif' && req.method === 'GET')
      return json(res, { actif: true, ...(relation.active(s) ? { assistance: true } : {}) });
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const mode = path.slice('/api/portail/'.length);
    if (['connexion', 'ouvrir'].includes(mode))
      return login(req, res, mode, object(await readJson(req, 3000)));
    const before = signedIn(req);
    const b = object(await readJson(req));
    const user = signedIn(req);
    ensure(before.id === user.id && user.active, 403, denied);
    return json(
      res,
      s.atomic(() => admin(user, mode, b)),
    );
  }
  return { access, route };
}
module.exports = {
  service,
  restrict,
  has,
  cleanView,
  thread,
  discussion,
  seen,
  customer,
  overlap,
  reserve,
  substitute,
  held,
  option,
  alert,
  completion,
  purge,
  events,
};
