// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { day, number, choice, object, identifier, ensure, text } = require('./validation');
const { json, readJson } = require('./http');
const { mutate, today } = require('./business');
const geo = require('./geographie');
const { propose } = require('./optimisation');
const departures = require('./departs');
const { amplitude } = require('./amplitude');
const settingsKey = 'tournees.v1';
function settings(s) {
  const saved = JSON.parse(s.setting(settingsKey) || 'null');
  return {
    mode: s.setting('mode') === 'demo' ? 'demo' : 'road',
    base: saved?.base || null,
    version: saved?.version || 0,
  };
}
const stale = 'Le planning ou une fiche a changé. Recalculez la proposition.';
const minutes = (time) => {
  ensure(typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time), 400, 'Horaire invalide.');
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
};
const ordered = (a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id);
function saveSettings(s, body) {
  const previous = settings(s);
  ensure(previous.version === body.version, 409, stale);
  if (body.mode !== undefined) choice(body.mode, ['local', 'ign', 'demo', 'road'], 'Mode de calcul');
  let base = null;
  if (body.base) {
    const b = object(body.base);
    const city = text(b.city, 'Ville de départ', 120);
    base = { id: 'base', city, name: 'Agence', ...departures.position(b), precision: 'gps' };
  }
  s.set(settingsKey, JSON.stringify({ base, version: previous.version + 1 }));
}
function stop(s, j, actor) {
  const site = s.get('clients', j.clientId);
  ensure(site && !site.archivedOn, 409, 'Site indisponible.');
  // Une ancienne visite ne doit pas dévoiler la position actuelle du client.
  const history = j.status === 'done' && j.snapshot;
  const here =
    history &&
    (history.position || (actor.role === 'tech' && !require('./perimetre').site(s, actor, j.clientId)))
      ? { ...history.client, ...history.position }
      : site;
  const { id, clientId, date, time, duration, type, status, version } = j;
  return {
    id,
    clientId,
    date,
    time,
    duration,
    type,
    status,
    version,
    siteVersion: here?.version,
    name: here?.name || 'Site',
    city: here?.city || '',
    country: here?.country || 'FR',
    ...(s.setting('mode') === 'demo'
      ? geo.position(here || {})
      : geo.located(here)
        ? { lat: here.lat, lng: here.lng, precision: here.precision || 'manual' }
        : { precision: 'unknown' }),
  };
}
function snapshot(s, actor, q) {
  const user = s.get('users', q.userId);
  ensure(user?.active, 409, 'Intervenant inactif ou inconnu.');
  const options = settings(s);
  const personal = departures.read(s, user.id);
  if (personal)
    options.base = {
      id: 'base',
      personal: true,
      name: 'Point personnel',
      precision: 'gps',
      ...personal,
    };
  const fixed = s
    .where('SELECT * FROM jobs WHERE userId=? AND day=?', user.id, q.date)
    .filter((j) => !j.archivedOn && require('./perimetre').canReadJob(s, actor, j))
    .map((j) => stop(s, j, actor))
    .sort(ordered);
  const sites = new Set();
  const candidates = q.ids
    .map((id) => {
      const j = s.get('jobs', id);
      ensure(
        j && j.userId === null && j.type === 'Maintenance' && j.status === 'planned' && !j.archivedOn,
        409,
        stale,
      );
      ensure(!sites.has(j.clientId), 400, 'Choisissez une seule échéance par site.');
      sites.add(j.clientId);
      ensure(
        !fixed.some((f) => f.clientId === j.clientId && f.type === 'Maintenance'),
        409,
        'Ce site a déjà une maintenance ce jour-là.',
      );
      if (j.contractId) {
        const c = s.get('contracts', j.contractId);
        ensure(
          c && !c.archivedOn && q.date >= c.start && q.date <= c.end,
          409,
          'La journée choisie sort de la période d’un contrat.',
        );
      }
      return stop(s, j, actor);
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return { fixed, candidates, options, userVersion: user.version };
}
const fingerprint = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function earliest(date) {
  const d = new Date();
  return date === today() ? d.getHours() * 60 + d.getMinutes() : 0;
}
function query(body, actor, preview) {
  const date = day(body.date, true);
  const userId = identifier(body.userId);
  ensure(actor.role === 'admin' || userId === actor.id, 403, 'Cette tournée est privée.');
  if (!preview) return { date, userId, ids: [] };
  ensure(date >= today(), 400, 'Choisissez aujourd’hui ou une date future.');
  const { ids } = body;
  ensure(
    Array.isArray(ids) && ids.length >= 1 && ids.length <= 30 && new Set(ids).size === ids.length,
    400,
    'Sélectionnez de 1 à 30 visites distinctes.',
  );
  const start = minutes(body.start),
    end = minutes(body.end);
  ensure(start < end, 400, 'La fin doit suivre le début de journée.');
  return {
    date,
    userId,
    ids: ids.map(identifier),
    start,
    end,
    limit: number(body.limit, 1, 10, 'Nombre de visites'),
  };
}
function describe(stops, base, leg) {
  const points = base && stops.length ? [base, ...stops, base] : stops;
  const legs = [];
  let km = 0,
    travel = 0,
    incomplete = false;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const edge = leg(a, b);
    const conflict =
      edge && a !== base && b !== base && minutes(a.time) + a.duration + edge.minutes > minutes(b.time);
    legs.push({ from: a.id, to: b.id, km: null, minutes: null, ...edge, conflict: !!conflict });
    if (!edge) incomplete = true;
    else {
      km += edge.km;
      travel += edge.minutes;
    }
  }
  const route = {
    stops,
    base,
    legs,
    incomplete,
    km: incomplete ? null : km,
    minutes: incomplete ? null : travel,
    work: stops.reduce((sum, j) => sum + j.duration, 0),
    towns: geo.neighbours(points),
  };
  return { ...route, service: amplitude(route) };
}

function service({ database: s, signedIn, security, fetcher, cache, services, availability }) {
  const period = require('./periode').service({
    database: s,
    security,
    settings,
    stop,
    earliest,
    availability,
    services,
    cache,
    fetcher,
  });
  // Un jeton garde la sélection et les heures proposées, jamais un droit d’accès.
  const offers = new Map();
  function keep(offer) {
    for (const [key, val] of offers) if (val.until <= Date.now()) offers.delete(key);
    if (offers.size >= 32) offers.delete(offers.keys().next().value);
    const token = randomUUID();
    offers.set(token, { ...offer, until: Date.now() + 10 * 60000 });
    return token;
  }
  function apply(actor, body) {
    const o = offers.get(identifier(body.token));
    ensure(
      o && o.actor === actor.id && o.until > Date.now(),
      409,
      'Proposition expirée. Relancez le calcul.',
    );
    const result = s.atomic(() => {
      ensure(o.q.date >= today() && o.leaveBy >= earliest(o.q.date), 409, stale);
      ensure(fingerprint(snapshot(s, actor, o.q)) === o.hash, 409, stale);
      for (const { id, time } of o.scheduled) {
        const job = s.get('jobs', id);
        mutate(s, actor, 'jobs', 'PUT', id, { ...job, date: o.q.date, time, userId: o.q.userId });
        security.log(actor, 'affectation-tournee', 'jobs', id);
      }
      return { count: o.scheduled.length };
    });
    offers.delete(body.token);
    return result;
  }
  return async function route(req, res, path) {
    const before = signedIn(req);
    ensure(path === '/api/routes/day' || before.role === 'admin', 403, 'Accès réservé au responsable.');
    if (path.startsWith('/api/routes/period/')) return period(req, res, path, before, current);
    if (path.startsWith('/api/routes/departure/')) {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      const id = identifier(path.slice('/api/routes/departure/'.length));
      const user = s.get('users', id);
      ensure(user?.active, 404, 'Intervenant inactif ou inconnu.');
      return json(res, { version: user.version, point: departures.read(s, id) });
    }
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const body = await readJson(req);
    function current() {
      const actor = signedIn(req);
      ensure(actor.id === before.id && actor.role === before.role, 403, 'Session modifiée.');
      return actor;
    }
    const actor = current();
    if (path === '/api/routes/settings') {
      s.atomic(() => {
        saveSettings(s, body);
        security.log(actor, 'reglages-tournees', 'planning', 'tournees');
      });
      return json(res, settings(s));
    }
    if (path === '/api/routes/search') {
      const items = await geo.search(body.q, fetcher);
      current();
      return json(res, { items });
    }
    if (path === '/api/routes/apply') return json(res, apply(actor, body));
    const preview = path === '/api/routes/preview';
    ensure(preview || path === '/api/routes/day', 404, 'Commande inconnue.');
    const q = query(body, actor, preview);
    const data = snapshot(s, actor, q);
    const {
      fixed,
      candidates,
      options: { base, mode },
    } = data;
    const hash = fingerprint(data);
    const check = () => {
      ensure(!res.destroyed && fingerprint(snapshot(s, current(), q)) === hash, 409, stale);
    };
    const nodes = preview ? [...fixed, ...candidates] : fixed;
    const abroad =
      mode !== 'demo' && (nodes.some((s) => s.country !== 'FR') || (base?.country && base.country !== 'FR'));
    const provider = services().routes;
    const foreignWarning = !!(abroad && !provider);
    if (preview) {
      ensure(mode === 'demo' || !foreignWarning, 409, 'Aucun service routier configuré pour ce pays.');
      ensure(
        mode === 'demo' || nodes.every(geo.located),
        409,
        'Position manquante. Recalculez les adresses ou placez les repères avant de planifier.',
      );
    }
    const leg = await geo.network(
      base && nodes.length ? [base, ...nodes, base] : nodes,
      mode,
      preview,
      check,
      fetcher,
      cache,
      provider,
    );
    check();
    let extra = [],
      reason,
      token;
    if (preview) {
      const result = propose({ ...q, fixed, candidates, base, leg, earliest: earliest(q.date) });
      const { scheduled } = result;
      reason = result.reason;
      extra = scheduled.map(({ id, time }) => {
        const item = candidates.find((j) => j.id === id);
        const added = { ...item, due: item.date, date: q.date, time, proposed: true };
        require('./periode').checkAssignment(s, { ...added, userId: q.userId });
        return added;
      });
      if (extra.length) {
        // Ne pas confirmer une nouvelle première visite si le départ est déjà passé.
        const first = extra[0];
        const fromBase = base && (!fixed.length || ordered(first, fixed[0]) < 0);
        const leaveBy = minutes(first.time) - (fromBase ? leg(base, first).minutes : 0);
        token = keep({ q, hash, actor: actor.id, scheduled, leaveBy });
      }
    }
    const stops = [...fixed, ...extra].sort(ordered);
    return json(res, {
      ...describe(stops, stops.length ? base : null, leg),
      mode,
      foreignWarning,
      reason,
      token,
    });
  };
}
module.exports = { service, settings, describe };
