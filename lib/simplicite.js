// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, identifier, object, choice, bool, number } = require('./validation');
const { readJson, json } = require('./http');
const { records } = require('./dossiers');
const team = require('./equipe');
const ledger = (s) => records(s, 'simplicite');
const modulesList = [
  'alarmes',
  'video',
  'contrats',
  'stocks',
  'facturation',
  'flotte',
  'chantiers',
  'prospection',
  'supervision',
  'portail',
  'statistiques',
];
const pages = [
  'home',
  'planning',
  'jobs',
  'reports',
  'clients',
  'equipment',
  'catalog',
  'consumption',
  'contracts',
  'users',
];
const defaults = Object.fromEntries(modulesList.map((k) => [k, true]));
const denied = 'Cette opération n’est pas autorisée.';
const stale = 'Ce réglage a changé. Rechargez la page.';
function settings(s) {
  const row = ledger(s).list('agence')[0];
  return {
    modules: { ...defaults, ...row?.modules },
    version: row?.version || 0,
    expires: row?.expires || '',
  };
}
function grant(s, u) {
  if (!s.simplicite || !u?.active || u.role !== 'tech' || team.limit(s, u.id)) return null;
  return (
    ledger(s)
      .list('acces')
      .find((x) => x.userId === u.id) || null
  );
}
function view(s, u) {
  const r = ledger(s),
    prefs = r.list('vue').find((x) => x.userId === u.id);
  const access = grant(s, u);
  const admin = u.role === 'admin';
  return {
    ...settings(s),
    prefs: prefs || { version: 0, theme: 'systeme', help: true, favorites: [], order: pages, classic: false },
    proximite: access?.mode || false,
    advance: access?.advance || 0,
    ...(admin ? { pending: r.list('demande').filter((d) => d.until > Date.now()).length } : {}),
  };
}
function actor(s, session, suspended) {
  const u = s.get('users', session.id);
  ensure(s.simplicite && !suspended && team.allowed(s, u) && session.role === u.role, 403, denied);
  return u;
}
function listPages(arr, max) {
  ensure(
    Array.isArray(arr) && arr.length <= max && new Set(arr).size === arr.length,
    400,
    'Choix de pages invalide.',
  );
  return arr.map((p) => choice(p, pages, 'Page'));
}
function eraseUser(s, id) {
  if (!require('./dossiers').present(s)) return;
  s.db
    .prepare("DELETE FROM extension_records WHERE domain='simplicite' AND json_extract(data,'$.userId')=?")
    .run(id);
}
function removeRequests(r, userId) {
  for (const d of r.list('demande')) if (d.userId === userId) r.remove('demande', d.id, d.version);
}
// Corbeille volontaire et réduite aux brouillons sans historique, échéance ni pièce jointe.
function linked(s, id) {
  return ['espace_visits', 'stock_reservations', 'stock_installations', 'sms_deliveries'].some(
    (table) =>
      s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table) &&
      s.db.prepare('SELECT 1 FROM ' + table + ' WHERE jobId=?').get(id),
  );
}
function trash(s, u, r, b) {
  const j = s.get('jobs', identifier(b.id));
  ensure(
    require('./sites').currentOwner(j) &&
      j.version === b.version &&
      j.userId === null &&
      j.status === 'planned' &&
      j.type === 'Maintenance' &&
      !j.contractId &&
      !j.timer &&
      !j.summary &&
      !j.signature &&
      !j.next &&
      !j.lines?.length &&
      !j.followupId &&
      !j.hourlyRate &&
      !linked(s, j.id) &&
      !s.db.prepare('SELECT 1 FROM photos WHERE jobId=?').get(j.id) &&
      !s.db
        .prepare('SELECT 1 FROM extension_records WHERE clientId=? AND instr(data,?)>0')
        .get(j.clientId, j.id),
    409,
    'Seule une maintenance libre sans contrat, travaux ou dossier lié peut rejoindre la corbeille.',
  );
  const { date, time, duration, notes } = j;
  require('./business').mutate(s, u, 'jobs', 'DELETE', j.id, { version: j.version });
  return r.insert('corbeille', { date, time, duration, notes }, { clientId: j.clientId, days: 7 });
}
function change(s, u, key, b) {
  const r = ledger(s);
  function save(kind, data, userId, days) {
    const old = r.list(kind).find((x) => !userId || x.userId === userId);
    ensure(b.version === (old?.version || 0), 409, stale);
    if (!data) {
      if (old) r.remove(kind, old.id, old.version);
      return;
    }
    if (old) r.update(kind, old.id, old.version, data, { days });
    else r.insert(kind, data, { days });
  }
  if (key === 'vue') {
    const order = listPages(b.order, pages.length);
    save(
      'vue',
      {
        userId: u.id,
        theme: choice(b.theme, ['systeme', 'clair', 'sombre'], 'Thème'),
        classic: bool(b.classic),
        help: bool(b.help, true),
        favorites: listPages(b.favorites, 4),
        order: [...order, ...pages.filter((p) => !order.includes(p))],
      },
      u.id,
      180,
    );
    return u.id;
  }
  if (key === 'oublier') {
    save('vue', null, u.id);
    removeRequests(r, u.id);
    return u.id;
  }
  ensure(u.role === 'admin', 403, denied);
  if (key === 'agence') {
    const input = object(b.modules);
    const modules = Object.fromEntries(modulesList.map((k) => [k, bool(input[k], true)]));
    ensure(modules.alarmes || modules.video, 400, 'Gardez au moins une activité.');
    save('agence', { modules }, null, 365);
  } else if (key === 'initialiser') save('agence', null);
  else if (key === 'acces') {
    const user = s.get('users', identifier(b.userId));
    ensure(user?.role === 'tech', 400, 'Compte inconnu.');
    const mode = choice(b.mode, ['non', 'proposer', 'prendre'], 'Mode');
    if (mode !== 'non') ensure(user.active && !team.limit(s, user.id), 403, 'Compte inactif ou temporaire.');
    save(
      'acces',
      mode === 'non' ? null : { userId: user.id, mode, advance: number(b.advance, 0, 30, 'Anticipation') },
      user.id,
      mode === 'non' ? 1 : number(b.days, 1, 365, 'Validité'),
    );
    removeRequests(r, user.id);
    return user.id;
  } else if (key === 'retirer') {
    eraseUser(s, identifier(b.userId));
    return b.userId;
  } else if (key === 'corbeille') return trash(s, u, r, b);
  else if (key === 'restaurer' || key === 'vider') {
    const d = r.get('corbeille', b.id);
    ensure(d && d.version === b.version, 409, stale);
    r.remove('corbeille', d.id, d.version);
    if (key === 'restaurer') {
      const { clientId, date, time, duration, notes } = d;
      return require('./business').mutate(s, u, 'jobs', 'POST', null, {
        clientId,
        date,
        time,
        duration,
        notes,
        status: 'planned',
        userId: null,
        type: 'Maintenance',
        lines: [],
      }).id;
    }
    return d.id;
  } else ensure(false, 404, 'Commande inconnue.');
  return 'agence';
}
function service({ database: s, signedIn, security, suspended, clock = Date.now }) {
  const user = (req) => actor(s, signedIn(req), suspended);
  return async (req, res, path) => {
    const before = user(req),
      key = path.slice('/api/simplicite/'.length);
    if (req.method === 'GET') {
      const r = ledger(s);
      if (key === 'export') {
        const data = {};
        for (const kind of ['vue', 'demande', 'acces', 'agence', 'corbeille'])
          data[kind] = r
            .list(kind)
            .filter((x) => kind !== 'demande' || x.until > clock())
            .filter((x) => before.role === 'admin' || x.userId === before.id)
            .map((x) => {
              if (before.role === 'admin' || kind !== 'demande') return x;
              return { id: x.id, date: x.date, time: x.time, until: x.until };
            });
        return json(res, data);
      }
      ensure(before.role === 'admin', 403, denied);
      ensure(key === 'reglages', 404, 'Commande inconnue.');
      return json(res, { access: r.list('acces'), trash: r.list('corbeille') });
    }
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req, 8000));
    const id = s.atomic(() => {
      const current = user(req);
      ensure(current.id === before.id, 403, denied);
      const result = change(s, current, key, b);
      security.log(
        current,
        'interface-' + (key === 'acces' ? key + '-' + b.mode : key),
        'simplicite',
        result,
      );
      return result;
    });
    return json(res, { ok: true, id });
  };
}
module.exports = { service, actor, settings, view, grant, ledger, eraseUser };
