// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const app = $('#app'),
  modal = $('#modal');
const esc = (s) =>
  String(s ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icon = (key, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[key] || ''}</svg>`;
const act = (key, content, cls = '', title = '') =>
  `<button type="button" class="${cls}" data-action="${esc(key)}" ${title ? `aria-label="${esc(title)}" title="${esc(title)}"` : ''}>${content}</button>`;
const btn = (a, t, i = '', cls = 'btn') => act(a, (i ? icon(i) : '') + esc(t), cls);
const ib = (a, i, t) => act(a, icon(i), 'ib', t);
const empty = (title, desc = '', cta = '') =>
  `<div class="empty">${icon('inbox', 28)}<b>${esc(title)}</b>${esc(desc)}${cta}</div>`;
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const dateObj = (s) => new Date(s + 'T12:00:00');
const iso = (d) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
    '-',
  );
const shift = (day, n) => {
  let d = dateObj(day);
  d.setDate(d.getDate() + n);
  return iso(d);
};
const now = () => iso(new Date());
const format = (s, opts = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  s ? dateObj(s).toLocaleDateString('fr-FR', opts) : '—';
const longDate = (s) => cap(format(s, { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' }));
const smallDate = (s) => format(s, { day: 'numeric', month: 'short' });
const dur = (m) =>
  m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? String(m % 60).padStart(2, '0') : ''}`;
const money = (n) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const many = (n, s, p = s + 's') => `${n} ${n > 1 ? p : s}`;
const fullAddress = (c) => [c.address, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
const byId = (entity, id) => db[entity].find((x) => x.id === id);
const customer = (o) =>
  byId('clients', o.clientId) ||
  o.snapshot?.client ||
  (o.teamOnly ? { name: 'Site hors de votre périmètre', city: '' } : undefined);
const worker = (j) => byId('users', j.userId) || j.snapshot?.user;
const siteName = (o) => esc(customer(o)?.name);
const assigned = (id) => db.jobs.filter((j) => j.userId === id);
const forSite = (table, id) => db[table].filter((o) => o.clientId === id);
const byDate = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
const inForce = (k, d = now()) => k.start <= d && k.end >= d;
const statusName = { done: 'Terminée', active: 'En cours', planned: 'Planifiée' };
const color = { done: 'green', planned: 'blue', active: 'amber' };
const badge = (label, cls = '') => `<span class="badge ${cls}">${esc(label)}</span>`;
const late = (j) => j.status !== 'done' && j.date < now();
const waiting = (j) => j.status === 'planned' && !j.userId;
const status = (j) => {
  if (waiting(j)) return badge('À affecter', late(j) ? 'red' : 'amber');
  return late(j) ? badge('En retard', 'red') : badge(statusName[j.status], color[j.status]);
};
const join = (...items) => items.filter(Boolean).map(esc).join(' · ');
const kinds = { Installation: 'cctv', Maintenance: 'wrench', Dépannage: 'zap' };
const avatar = (u) =>
  `<span class="avatar av${
    Math.max(
      0,
      db.users.findIndex((v) => v.id === u?.id),
    ) % 6
  }" title="${esc(u?.name)}">${esc(
    u?.name
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0])
      .join('')
      .toUpperCase(),
  )}</span>`;
const brand = `<div class="brand"><img src="/logo.png" width="42" height="42" alt=""><div><strong>Terrain</strong><small>ElectroniSafe</small></div></div>`;
const wordmark = () =>
  db.hosted
    ? brand.replace(
        '<strong>Terrain</strong>',
        '<strong>Terrain <span style="color:var(--mint)">Pro</span></strong>',
      )
    : brand;
const todayJobs = () => db.jobs.filter((j) => !waiting(j) && j.date === now()).sort(byDate);
let db,
  admin,
  page = '',
  day = now(),
  filter = '',
  tech = '',
  query = '',
  modalBack,
  toastId,
  editing = false;
function can(name) {
  const value = db?.me?.rights?.[name];
  return admin || value === true || value === 'tous';
}
function allowedPage(key) {
  if (db?.simplicite) {
    // Rubrique masquée pour l’équipe ; le responsable garde l’accès aux contrats existants.
    if (key === 'contracts' && !db.simplicite.modules.contrats && !admin) return false;
    if (key === 'home' && !admin) return !db.suspended && !db.simplicite.prefs.classic;
  }
  if (admin) return true;
  if (['home', 'users'].includes(key)) return false;
  const grant = {
    contracts: 'voir_contrats',
    catalog: 'modifier_catalogue',
    consumption: 'exporter_consommations',
  }[key];
  return !grant || can(grant);
}
const pages = {
  home: ['layout-dashboard', 'Tableau de bord'],
  planning: ['calendar-days', 'Planning'],
  jobs: ['clipboard-list', 'Interventions'],
  reports: ['file-text', 'Rapports'],
  clients: ['users', 'Clients & sites'],
  equipment: ['cctv', 'Équipements'],
  catalog: ['box', 'Catalogue'],
  consumption: ['battery', 'Piles & batteries'],
  contracts: ['file-check-2', 'Contrats'],
  users: ['hard-hat', 'Techniciens'],
};
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').className = 'shown';
  clearTimeout(toastId);
  toastId = setTimeout(() => ($('#toast').className = ''), 4000);
}
async function request(path, data, method = 'POST') {
  const r = await fetch(
    '/api/' + path,
    data === undefined
      ? { cache: 'no-store' }
      : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
  );
  const res = await r.json();
  if (!r.ok) {
    if (r.status === 403 && path !== 'state' && db?.me?.role === 'tech') void refresh();
    throw Error(res.error || 'Échec de la demande.');
  }
  return res;
}
// Aucun identifiant ni donnée de la tournée n'est diffusé entre les fenêtres.
const sessionChannel =
  typeof BroadcastChannel === 'function' ? new BroadcastChannel('terrain-session') : null;
let ending = false;
async function endSession(announce = false) {
  if (typeof Liaison !== 'undefined') Liaison.stop();
  if (ending) return;
  ending = true;
  if (announce) sessionChannel?.postMessage('logout');
  db = null;
  admin = false;
  hide();
  app.replaceChildren();
  $('#toast').replaceChildren();
  // Masquer immédiatement, même si une sauvegarde locale ou le rechargement prend du temps.
  document.documentElement.hidden = true;
  try {
    await window.TerrainMobile?.endSession();
  } finally {
    location.reload();
  }
}
if (sessionChannel)
  sessionChannel.onmessage = ({ data }) => {
    if (data === 'logout') void endSession();
  };
window.addEventListener('pagehide', (event) => {
  if (event.persisted) document.documentElement.hidden = true;
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) void endSession();
});
async function load() {
  const fresh = await request('state');
  if (ending) throw Error('Session terminée.');
  await window.TerrainMobile?.refresh?.(fresh);
  if (db?.me && !db.demo && db.me.id !== fresh.me?.id) {
    await endSession();
    throw Error('Session modifiée.');
  }
  db = fresh;
  admin = db.me?.role === 'admin';
  db.jobs.sort(byDate);
}
async function mutate(entity, data, id = '', remove = false) {
  const r = await request(entity + (id ? '/' + id : ''), data, remove ? 'DELETE' : id ? 'PUT' : 'POST');
  await load();
  render();
  return r.id;
}
function hide() {
  draft = null;
  modal.close();
  modal.innerHTML = '';
  modalBack = null;
  editing = false;
}
function leave(force = false) {
  if (!force && editing && !confirm('Fermer sans enregistrer vos modifications ?')) return;
  const fn = modalBack;
  hide();
  if (fn) fn();
}
function show(title, html, back = null, cls = '') {
  modalBack = back;
  editing = false;
  modal.className = cls;
  modal.setAttribute('aria-label', title);
  modal.innerHTML = `<div class="dialogHead">${back ? ib('close', 'arrow-left', 'Retour') : ''}<h2>${esc(title)}</h2>${ib('dismiss', 'x', 'Fermer')}</div><div class="inside">${html}</div>`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  modal.querySelector('[autofocus]')?.focus();
}
function failure(e) {
  const msg = e.message === 'Failed to fetch' ? 'Serveur inaccessible. Vérifiez votre connexion.' : e.message;
  const box = modal.open
    ? modal.querySelector('.error') ||
      modal.querySelector('.inside').insertAdjacentElement('afterbegin', document.createElement('p'))
    : $('.error');
  if (box) {
    box.className = 'error';
    box.textContent = msg;
    box.scrollIntoView({ block: 'nearest' });
  } else toast(msg);
}
function navigate(key, f = '', value = '') {
  hide();
  page = key;
  filter = f;
  query = value;
  tech = '';
  day = now();
  render();
  window.scrollTo(0, 0);
}
function hasFollowup(j) {
  return (
    j.archivedOn ||
    db.jobs.some(
      (k) =>
        k.clientId === j.clientId && k.type === 'Maintenance' && (k.followupId === j.id || k.date >= j.next),
    )
  );
}
function alarms() {
  const a = [];
  const warn = (action, i, title, sub, cls = 'amber') => a.push({ action, i, title, sub, cls });
  db.jobs
    .filter(late)
    .forEach((j) =>
      warn(
        'job:' + j.id,
        'clock-alert',
        customer(j).name,
        (waiting(j) ? 'Maintenance à affecter · échéance dépassée' : j.type + ' en retard') +
          ' · ' +
          smallDate(j.date),
        'red',
      ),
    );
  if (admin) {
    db.contracts
      .filter((k) => inForce(k) && k.end <= shift(now(), 30))
      .sort((a, b) => a.end.localeCompare(b.end))
      .forEach((k) =>
        warn(
          'edit:contracts:' + k.id,
          'file-clock',
          customer(k).name,
          'Contrat à renouveler le ' + smallDate(k.end),
          'amber',
        ),
      );
    db.contracts
      .filter((k) => !k.paid)
      .forEach((k) =>
        warn(
          'edit:contracts:' + k.id,
          'wallet',
          customer(k).name,
          `Règlement en attente · ${money(k.amount)}`,
          'violet',
        ),
      );
    db.jobs
      .filter((j) => j.status === 'done' && j.next && j.next <= shift(now(), 30) && !hasFollowup(j))
      .forEach((j) =>
        warn(
          'follow:' + j.id,
          'calendar-clock',
          customer(j).name,
          'Visite à planifier · ' + smallDate(j.next),
          'blue',
        ),
      );
  }
  if (admin) Consommation.alerts(warn);
  db.equipment
    .filter((e) => e.battery && e.battery <= Consommation.anniversary(now(), -24))
    .forEach((e) =>
      warn(
        'edit:equipment:' + e.id,
        'battery-low',
        customer(e).name,
        `${e.name} · piles de 2 ans ou plus (repère d’âge)`,
        'red',
      ),
    );
  return a;
}
function warnings(all = false) {
  const list = alarms();
  return (
    (all ? list : list.slice(0, 4))
      .map((a) =>
        act(
          a.action,
          `<span class="tile ${a.cls}">${icon(a.i)}</span><span class="info"><b>${esc(a.title)}</b><small>${esc(a.sub)}</small></span>${icon('chevron-right', 16)}`,
          'row',
        ),
      )
      .join('') || empty('Aucun point à signaler')
  );
}
function render() {
  if (!db.me) return login();
  if (db.simplicite) Simplicite.theme();
  else document.documentElement.removeAttribute('data-mode');
  if (!page || !allowedPage(page)) page = allowedPage('home') ? 'home' : 'planning';
  const nav = (keys) =>
    keys
      .filter((k) => allowedPage(k))
      .map((k) =>
        btn(
          'page:' + k,
          db.simplicite ? Simplicite.label(k) : pages[k][1],
          pages[k][0],
          'navlink' + (page === k ? ' chosen' : ''),
        ),
      )
      .join('');
  const who = db.me;
  app.innerHTML = `
 <aside>
 ${wordmark()}
 <nav>${
   db.simplicite
     ? Simplicite.nav(nav)
     : `<h4>Activité</h4>${nav(['home', 'planning', 'jobs', 'reports'])}
 <h4>Gestion</h4>${nav(['clients', 'equipment', 'catalog', 'consumption', 'contracts', 'users'])}${btn('outils', 'Outils métier', 'box', 'navlink')}`
 }</nav>
 <div class="sidefoot">
 ${db.demo ? act('profile', `${icon('repeat-2', 17)} Mode démo ${icon('chevrons-up-down', 14)}`, 'demo', 'Changer de profil en démonstration') : ''}
 ${btn('settings', 'Paramètres', 'settings-2', 'navlink')}
 ${btn('help', 'Aide & support', 'circle-help', 'navlink')}
 </div>
 </aside>
 <div class="shell">
 <header>
 <div class="mobileBrand">${wordmark()}</div>
 ${act('search', `${icon('search', 19)}<span>Rechercher un client, un site, un équipement…</span><kbd>Ctrl K</kbd>`, 'search', 'Rechercher')}
 <div class="right">
 ${act('alerts', `${icon('bell', 21)}${alarms().length ? '<i></i>' : ''}`, 'ib bell', 'Notifications')}
 ${act('profile', `${avatar(who)}<span><b>${esc(who.name)}</b><small>${admin ? 'Administrateur' : 'Technicien'}</small></span>${icon('chevron-down', 16)}`, 'profile', 'Mon profil')}
 </div>
 </header>
 ${Conservation.banner()}
 <main></main>
 <div class="bottomnav">${(db.simplicite
   ? Simplicite.mobile()
   : [
       ['planning', 'calendar-days', 'Planning'],
       ['jobs', 'clipboard-list', 'Interventions'],
       ['clients', 'users', 'Clients'],
       ['more', 'menu', 'Plus'],
     ]
 )
   .map(([k, i, t]) => btn(k === 'more' ? k : 'page:' + k, t, i, k === page ? 'on' : ''))
   .join('')}</div>
 </div>`;
  paint();
}
function titlebar(title, sub, actions = '') {
  return `<div class="titlebar"><div><h1>${esc(title)}</h1><p>${sub}</p></div>${actions}</div>`;
}
const newJob = () =>
  can('creer_modifier_rendez_vous') ? btn('edit:jobs', 'Nouvelle intervention', 'plus', 'btn primary') : '';
function paint() {
  $('main').innerHTML =
    page === 'home'
      ? db.simplicite && !db.simplicite.prefs.classic && !db.suspended
        ? admin
          ? Bureau.render()
          : Journee.render()
        : dashboard()
      : page === 'planning'
        ? planning()
        : page === 'catalog'
          ? Catalogue.page()
          : page === 'consumption'
            ? Consommation.page()
            : directory();
  if (db.suspended)
    $('main').insertAdjacentHTML(
      'afterbegin',
      '<p class="rt-warning" role="status">Abonnement suspendu · consultation et export uniquement</p>',
    );
  if (db.rightsAlerts?.late || db.rightsAlerts?.soon)
    $('main').insertAdjacentHTML(
      'afterbegin',
      `<p class="rt-warning" role="status">Demandes de droits · ${db.rightsAlerts.late} en retard · ${db.rightsAlerts.soon} à rendre sous 7 jours · Outils métier, Passations et contrôles</p>`,
    );
  if (page === 'catalog') Catalogue.bind();
  if (page === 'consumption') Consommation.bind();
  if (db.simplicite) Simplicite.afterPaint();
  if (page === 'home' && (!db.simplicite || db.simplicite.prefs.classic || db.suspended)) positionPins();
  if (page === 'planning') Tournees.mount();
}
function stats() {
  const week = Array.from({ length: 7 }, (_, i) => shift(now(), i - 6));
  const dates = (fn) => week.map((d) => db.jobs.filter((j) => j.date === d && fn(j)).length);
  const nextDates = week.map((d) => shift(d, 7));
  const coming = nextDates.map(
    (d) => db.jobs.filter((j) => !waiting(j) && j.date === d && j.status !== 'done').length,
  );
  const current = db.contracts.filter((k) => inForce(k));
  const counts = [
    [
      'Interventions du jour',
      todayJobs().length,
      'calendar-days',
      'green',
      'page:planning',
      dates((j) => !waiting(j)),
      'Interventions par jour sur 7 jours',
    ],
    [
      'Terminées ce mois',
      db.jobs.filter((j) => j.date.startsWith(now().slice(0, 7)) && j.status === 'done').length,
      'circle-check',
      'blue',
      'month',
      dates((j) => j.status === 'done'),
      'Interventions terminées par jour sur 7 jours',
    ],
    [
      'À venir sur 7 jours',
      coming.reduce((a, b) => a + b, 0),
      'calendar-clock',
      'violet',
      'week',
      coming,
      'Interventions par jour à partir de demain',
    ],
    [
      'Contrats actifs',
      current.length,
      'file-check-2',
      'amber',
      'active-contracts',
      week.map((_, i) => db.contracts.filter((k) => inForce(k, shift(now(), (i - 6) * 30))).length),
      'Contrats en vigueur tous les 30 jours sur 180 jours',
    ],
  ];
  return `<div class="stats">${counts.map(([label, count, i, cls, a, values, tip]) => act(a, `<span class="statlabel"><span class="tile ${cls}">${icon(i, 20)}</span>${label}</span><span class="statfoot"><strong>${count}</strong>${spark(values, cls, tip)}</span>`, 'panel stat')).join('')}</div>`;
}
function spark(values, cls, tip) {
  const min = Math.max(0, Math.min(...values) - 1),
    max = Math.max(min + 1, ...values);
  const points = values.map((v, i) => [i * 16, 31 - ((v - min) * 26) / (max - min)]);
  const path = points
    .map(([x, y], i) => (i ? `C${x - 9} ${points[i - 1][1]} ${x - 7} ${y} ${x} ${y}` : `M${x} ${y}`))
    .join(' ');
  return `<svg class="spark ${cls}" viewBox="-2 0 102 39" role="img"><title>${tip} · ${values.join(', ')}</title><defs><linearGradient id="grad${cls}" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".28"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="${path} L96 39 H0 Z" fill="url(#grad${cls})"/><path d="${path}" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>`;
}
function panelHead(label, a = '', text = '', extra = '') {
  return `<div class="panelHead"><h2>${esc(label)}${extra}</h2>${a ? act(a, `${esc(text)} ${icon('arrow-up-right', 16)}`, 'link') : ''}</div>`;
}
function dashboard() {
  const list = todayJobs();
  const pending = db.jobs.filter(waiting);
  const inbox = pending.length
    ? act(
        'waiting',
        `<span class="tile amber">${icon('calendar-clock')}</span><span class="info"><b>${many(pending.length, 'maintenance à affecter', 'maintenances à affecter')}</b><small>Première échéance le ${format(pending[0].date)}</small></span>${icon('chevron-right')}`,
        'panel row waiting-summary',
      )
    : '';
  const activeUsers = db.users.filter((u) => u.active && u.role === 'tech');
  const team = activeUsers
    .map((u) => {
      const items = list.filter((j) => j.userId === u.id);
      return act(
        'schedule:' + u.id,
        `${avatar(u)}<span class="info"><b>${esc(u.name)}</b><small>${many(items.length, 'intervention')} aujourd’hui</small></span>${items.some((j) => j.status === 'active') ? badge('En intervention', 'amber') : badge(items.some((j) => j.status === 'planned') ? 'Planifié' : 'Disponible', items.some((j) => j.status === 'planned') ? 'blue' : 'green')}`,
        'row',
      );
    })
    .join('');
  return `${titlebar('Tableau de bord', longDate(now()), newJob())}${Licence.dashboard()}${admin && db.extensions ? `<div class="pil-home">${btn('pilotage', 'Pilotage de l’activité', 'clipboard-list', 'btn primary')}${btn('pilotage:urgence', 'Insérer une urgence', 'calendar-clock')}${btn('pilotage:regrouper', 'Regrouper des visites', 'map-pin')}</div>` : ''}${stats()}${inbox}
 <div class="dash">
 <section class="panel schedule">${panelHead('Interventions du jour', 'page:planning', 'Voir le planning', `<span class="counter">${list.length}</span>`)}
 ${
   list
     .slice(0, 5)
     .map((j) => jobRow(j))
     .join('') ||
   empty('Aucune intervention aujourd’hui', 'Les rendez-vous de la journée apparaîtront ici.', newJob())
 }</section>
 <section class="panel locations"><div class="panelHead"><h2>${icon('map-pin', 19)} Sites du jour</h2>${ib('map', 'maximize-2', 'Agrandir la vue des sites')}</div>${siteMap(list)}</section>
 <section class="panel">${panelHead('Points de vigilance', 'alerts', 'Tout voir', `<span class="counter orange">${alarms().length}</span>`)}${warnings()}</section>
 <section class="panel">${panelHead('Équipe', 'page:users', 'Gérer')}${team || empty('Ajoutez un technicien', '', btn('edit:users', 'Ajouter', 'plus'))}</section></div>${Conservation.dashboard()}`;
}
function jobRow(j, withDate = false) {
  if (waiting(j))
    return act(
      'edit:jobs:' + j.id,
      `<span class="tile amber">${icon('calendar-clock')}</span><span class="info"><b>${siteName(j)}</b><small>${join(customer(j)?.city, 'Échéance du ' + format(j.date), dur(j.duration))}</small></span>${status(j)}${icon('chevron-right', 16)}`,
      'row',
    );
  let u = worker(j);
  return act(
    'job:' + j.id,
    `<span class="time">${withDate ? `<small>${smallDate(j.date)}</small>` : ''}${j.time}${!withDate ? `<small>${dur(j.duration)}</small>` : ''}</span>
 <span class="info"><b>${siteName(j)}</b><small>${esc(j.type)} <em>·</em> ${esc(customer(j).city)}</small>${can('voir_planning_equipe') ? `<small class="mobile-worker">${esc(u?.name)}</small>` : ''}</span>
 <span class="person">${avatar(u)}<span>${esc(u?.name.split(' ')[0])} ${esc(u?.name.split(' ')[1]?.[0] || '')}${u?.name.includes(' ') ? '.' : ''}</span></span>
 ${status(j)}${icon('chevron-right', 16)}`,
    'job row',
  );
}
const points = {
  c0: [222, 271, 'Chambéry'],
  c1: [125, 194, 'La Motte-Servolex'],
  c2: [313, 296, 'La Ravoire'],
  c3: [91, 65, 'Le Bourget-du-Lac'],
  c4: [311, 233, 'Saint-Alban-Leysse'],
};
function siteMap(jobs, expanded = false) {
  const seen = new Set();
  const mapped = db.demo
    ? jobs.filter((j) => {
        if (points[j.clientId]?.[2] !== customer(j).city || seen.has(j.clientId)) return false;
        seen.add(j.clientId);
        return true;
      })
    : [];
  const legend = `<div class="legend">${['done', 'active', 'planned'].map((st) => `<span class="${color[st]}"><i></i>${statusName[st]}</span>`).join('')}</div>`;
  const routes = () =>
    jobs
      .map((j) =>
        act(
          'job:' + j.id,
          `<span class="tile ${color[j.status]}">${icon('map-pin')}</span><span class="info"><b>${siteName(j)}</b><small>${esc(fullAddress(customer(j)))}</small></span>${icon('chevron-right')}`,
          'row',
        ),
      )
      .join('');
  if (!db.demo && jobs.length)
    return (
      CarteTournee.render({
        stops: jobs.map((j) => ({ ...customer(j), id: j.id })),
        maps: db.maps,
        demo: false,
      }) + routes()
    );
  if (!mapped.length) return routes() || empty('Pas de déplacement prévu');
  return `<div class="map"><div class="mapbg"></div>${mapped.map((j) => act('job:' + j.id, `<svg viewBox="0 0 32 40" width="31" height="39"><path d="M16 39C12 34 1 23 1 16a15 15 0 1 1 30 0c0 7-11 18-15 23Z" fill="currentColor" stroke="#071823" stroke-width="1.2"/><circle cx="16" cy="16" r="6.1" fill="#0b1c2a"/></svg>`, `pin ${color[j.status]} ${j.clientId}`, `${customer(j).name} · ${j.time}`)).join('')}
 <a class="credit" target="_blank" rel="noreferrer" href="https://www.data.gouv.fr/datasets/bd-carto-r-1">© IGN · BD CARTO</a></div>${legend}${expanded ? routes() : mapped.length < jobs.length ? btn('map', 'Tous les sites', 'list', 'link') : ''}`;
}
function positionPins() {
  $$('.map').forEach((map) => {
    const zoom = Math.max(map.clientWidth / 600, map.clientHeight / 350);
    for (const [id, [x, y]] of Object.entries(points)) {
      const pin = map.querySelector('.' + id);
      if (pin) {
        pin.style.left = map.clientWidth / 2 + zoom * (x - 200) + 'px';
        pin.style.top = map.clientHeight / 2 + zoom * (y - 175) + 'px';
      }
    }
  });
}
window.addEventListener('resize', positionPins);

const option = (v, text, selected = '') =>
  `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(text)}</option>`;
const personnel = () =>
  can('voir_planning_equipe')
    ? `<select id="userFilter" aria-label="Technicien">${option('', 'Toute l’équipe')}${db.users.map((u) => option(u.id, u.name, tech)).join('')}</select>`
    : '';
function planning() {
  const monday = shift(day, -((dateObj(day).getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => shift(monday, i));
  const jobs = db.jobs.filter((j) => !waiting(j) && (!tech || j.userId === tech));
  const list = jobs.filter((j) => j.date === day);
  const pending =
    admin && !tech
      ? db.jobs
          .filter((j) => j.status === 'done' && j.next && !hasFollowup(j))
          .sort((a, b) => a.next.localeCompare(b.next))
      : [];
  const nav = `<div class="toolbar">${ib('move:-7', 'chevron-left', 'Semaine précédente')}<b>${smallDate(monday)} – ${format(days[6])}</b>${ib('move:7', 'chevron-right', 'Semaine suivante')}${btn('today', 'Aujourd’hui', '', 'btn slim')}<input id="jump" type="date" value="${day}" aria-label="Choisir la date">${personnel()}</div>`;
  return `${titlebar(can('voir_planning_equipe') ? 'Planning' : 'Mon planning', can('voir_planning_equipe') ? 'Planning de votre équipe.' : esc(db.me.name), newJob())}
 ${admin || !can('tournee_hors_ligne') ? '' : TerrainMobile.tourButton()}
 ${Tournees.planning(day, tech)}
 <section class="panel planner">${nav}<div class="days">${days
   .map((d) => {
     const count = jobs.filter((j) => j.date === d).length;
     return act(
       'day:' + d,
       `<small>${cap(format(d, { weekday: 'short' }))}</small><b>${dateObj(d).getDate()}</b><span>${count || '–'}</span>`,
       `${d === day ? 'selected' : ''} ${d === now() ? 'today' : ''}`,
       longDate(d) + ' · ' + many(count, 'intervention'),
     );
   })
   .join('')}</div>
 ${panelHead(longDate(day), '', '', `<span class="counter">${list.length}</span>`)}
 ${list.map((j) => jobRow(j)).join('') || empty('Journée libre', 'Aucun rendez-vous prévu pour cette sélection.', newJob())}</section>${pending.length ? `<section class="panel pending">${panelHead('Maintenances à planifier')}${pending.map((j) => act('follow:' + j.id, `<span class="tile green">${icon('calendar-plus')}</span><span class="info"><b>${siteName(j)}</b><small>Visite recommandée le ${format(j.next)}</small></span><span class="link">Planifier ${icon('chevron-right', 16)}</span>`, 'row')).join('')}</section>` : ''}`;
}
const addLabels = {
  clients: 'Nouveau client',
  customers: 'Nouveau client',
  equipment: 'Ajouter un équipement',
  users: 'Ajouter un technicien',
  contracts: 'Nouveau contrat',
  jobs: 'Nouvelle intervention',
};
const findText = (value, term) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .includes(
      term
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .trim()
        .toLowerCase(),
    );
const matches = (obj, term) =>
  [
    obj.name,
    obj.customerId ? byId('customers', obj.customerId)?.name : '',
    obj.contact,
    obj.address,
    obj.city,
    obj.phone,
    obj.email,
    obj.zip,
    obj.model,
    obj.serial,
    obj.sim,
    obj.sim2,
    ...(obj.power || []).map((p) => p.ref),
    obj.brand,
    obj.number,
    obj.location,
    obj.type,
    obj.kind,
    obj.date,
    customer(obj)?.name,
    worker(obj)?.name,
  ].some((s) => s && findText(s, term));
function directory() {
  const choices = {
    jobs: [
      ['', 'Toutes'],
      ...(admin ? [['waiting', 'À affecter']] : []),
      ['planned', 'Planifiées'],
      ['active', 'En cours'],
      ['done', 'Terminées'],
      ['late', 'En retard'],
      ['week', '7 prochains jours'],
    ],
    equipment: [
      ['', 'Tous les équipements'],
      ['Alarme', 'Alarme'],
      ['Vidéo', 'Vidéo'],
      ['Autre', 'Autre'],
      ['battery', 'Piles de 2 ans ou plus'],
      ['accumulator', 'Batteries de 2 ans ou plus'],
      ...(admin ? [['retired', 'Équipements remplacés']] : []),
    ],
    contracts: [
      ['', 'Tous les contrats'],
      ['valid', 'En vigueur'],
      ['expiring', 'Échéance sous 30 jours'],
      ['expired', 'Échus'],
      ...(can('voir_paiements') ? [['unpaid', 'À encaisser']] : []),
    ],
    reports: [
      ['', 'Tous les rapports'],
      ['month', 'Ce mois-ci'],
    ],
  };
  const descriptions = {
    clients: 'Un client peut regrouper plusieurs sites et leurs interventions.',
    jobs: 'Suivez les visites et complétez les fiches d’intervention.',
    equipment: 'Parc installé, emplacements et historique des remplacements.',
    users: 'Gérez les comptes et les affectations de votre équipe.',
    contracts: 'Couverture, règlements et échéances.',
    reports: 'Retrouvez et imprimez les rapports de clôture.',
  };
  if (page === 'users' && db.plan)
    descriptions.users += ` ${db.plan.used} / ${db.plan.seats} places utilisées (formule ${db.plan.label}).`;
  return `${titlebar(pages[page][1], descriptions[page], (admin || (page === 'clients' && can('creer_modifier_sites_clients')) || (page === 'jobs' && can('creer_modifier_rendez_vous'))) && addLabels[page] ? btn('edit:' + page, addLabels[page], 'plus', 'btn primary') : '')}
 <section class="panel"><div class="toolbar">${page === 'equipment' && admin ? btn('fabricants', 'Relevés fabricants', 'inbox') : ''}<label class="find">${icon('search')}<input id="query" type="search" placeholder="Rechercher…" aria-label="Rechercher dans cette liste" value="${esc(query)}"></label>
 ${choices[page] ? `<select id="filter" aria-label="Filtre">${choices[page].map(([v, t]) => option(v, t, filter)).join('')}</select>` : ''}${['jobs', 'reports'].includes(page) && filter !== 'waiting' ? personnel() : ''}</div><div id="results">${results()}</div></section>`;
}
function results() {
  const table = page === 'reports' ? 'jobs' : page;
  if (page === 'clients' && can('creer_modifier_sites_clients')) return Sites.list();
  const source = page === 'equipment' && admin && filter === 'retired' ? db.retired : db[table];
  const items = source.filter((o) => {
    if (query && !matches(o, query)) return false;
    if (tech && tech !== o.userId) return false;
    if (page === 'reports' && o.status !== 'done') return false;
    switch (filter) {
      case 'waiting':
        return waiting(o);
      case 'planned':
        return o.status === 'planned' && !waiting(o);
      case 'month':
        return o.date.startsWith(now().slice(0, 7));
      case 'week':
        return !waiting(o) && o.date > now() && o.date <= shift(now(), 7) && o.status !== 'done';
      case 'accumulator':
        return o.accumulator && o.accumulator <= Consommation.anniversary(now(), -24);
      case 'retired':
        return !!o.retiredOn;
      case 'battery':
        return o.battery && o.battery <= Consommation.anniversary(now(), -24);
      case 'valid':
        return inForce(o);
      case 'unpaid':
        return !o.paid;
      case 'expired':
        return o.end < now();
      case 'expiring':
        return inForce(o) && o.end <= shift(now(), 30);
      case 'late':
        return late(o);
      default:
        return !filter || o.status === filter || o.kind === filter;
    }
  });
  if (!items.length)
    return empty(
      'Aucun résultat',
      db[table].length
        ? 'Essayez une autre recherche ou modifiez les filtres.'
        : 'Les nouvelles fiches apparaîtront ici.',
    );
  if (page === 'reports' || filter === 'done') items.reverse();
  if (page === 'jobs' && !filter)
    items.sort(
      (a, b) =>
        (a.status === 'done') - (b.status === 'done') || (a.status === 'done' ? byDate(b, a) : byDate(a, b)),
    );
  if (table === 'clients') items.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  if (table === 'contracts') items.sort((a, b) => a.end.localeCompare(b.end));
  return items.map((o) => entry(page, o)).join('');
}
function entry(table, o) {
  let key = 'edit:' + table + ':' + o.id,
    i = '',
    b = '',
    sub = '',
    end = '',
    cls = 'green';
  switch (table) {
    case 'jobs':
      return jobRow(o, true);
    case 'reports':
      key = 'job:' + o.id;
      i = 'file-text';
      b = esc(o.snapshot?.client.name || customer(o).name);
      sub = join(o.type, format(o.date), o.snapshot?.user.name || worker(o)?.name);
      end = icon('printer');
      break;
    case 'users':
      b = esc(o.name);
      sub = join(
        o.email,
        db.routing?.personal?.includes(o.id) ? 'Départ personnel' : '',
        many(
          assigned(o.id).filter((j) => j.status !== 'done').length,
          'intervention ouverte',
          'interventions ouvertes',
        ),
      );
      end = o.active
        ? badge(o.role === 'tech' ? 'Technicien' : 'Administrateur', 'green')
        : badge('Inactif', 'red');
      break;
    case 'clients':
      key = 'client:' + o.id;
      i = 'building-2';
      b = esc(o.name);
      sub = esc(fullAddress(o));
      end = `<small>${many(forSite('equipment', o.id).length, 'équipement')}</small>`;
      break;
    case 'equipment':
      i = o.kind === 'Vidéo' ? 'cctv' : o.kind === 'Alarme' ? 'siren' : 'box';
      cls = o.kind === 'Vidéo' ? 'blue' : 'violet';
      b = esc(o.name);
      sub = join(customer(o).name, o.location, o.brand, o.model, o.serial);
      if (o.retiredOn) {
        key = 'job:' + o.retiredJob;
        end = badge('Remplacé le ' + format(o.retiredOn), 'amber');
      } else end = Materiel.dates(o);
      break;
    case 'contracts':
      i = 'file-check-2';
      b = siteName(o);
      sub = join(
        o.number,
        `${format(o.start)} → ${format(o.end)}`,
        o.amount !== undefined ? money(o.amount) : '',
      );
      end =
        o.paid === undefined
          ? badge(o.end < now() ? 'Échu' : 'Contrat', 'blue')
          : badge(
              o.end < now() ? 'Échu' : o.paid ? 'Payé' : 'À encaisser',
              o.end < now() ? 'red' : o.paid ? 'green' : 'amber',
            );
      break;
  }
  return act(
    key,
    `${i ? `<span class="tile ${cls}">${icon(i)}</span>` : avatar(o)}<span class="info"><b>${b}</b><small>${sub}</small></span>${end}${icon('chevron-right', 17)}`,
    'row',
  );
}
function search() {
  show(
    'Recherche rapide',
    `<label class="find">${icon('search')}<input type="search" autofocus id="allQuery" placeholder="Nom, ville, téléphone, n° de série…" aria-label="Votre recherche"></label><div id="quick"></div>`,
  );
  searchResults('');
}
function searchResults(q) {
  if (db.simplicite) return Simplicite.search(q);
  $('#quick').innerHTML =
    ['clients', 'equipment', 'contracts', 'jobs', 'users']
      .filter((k) => allowedPage(k))
      .map((k) => {
        const list = db[k].filter((o) => matches(o, q)).slice(0, 4);
        return list.length ? `<h3>${pages[k][1]}</h3>${list.map((o) => entry(k, o)).join('')}` : '';
      })
      .join('') || empty('Aucun résultat');
}
function profile() {
  const who = db.me;
  show(
    'Mon profil',
    `<div class="contact">${avatar(who)}<div><b>${esc(who.name)}</b><p>${esc(who.email)} · ${esc(db.company)}</p></div></div>${TerrainMobile.menu()}
 ${
   db.demo
     ? `<h3>Changer de profil</h3><p>En démonstration, utilisez uniquement des données fictives. Choisissez un technicien pour voir sa tournée.</p>` +
       db.users
         .filter((u) => u.active)
         .map((u) =>
           act(
             'switch:' + u.id,
             `${avatar(u)}<span class="info"><b>${esc(u.name)}</b><small>${u.role === 'admin' ? 'Administrateur' : many(assigned(u.id).filter((j) => j.date === now()).length, 'visite aujourd’hui', 'visites aujourd’hui')}</small></span>${who.id === u.id ? icon('check') : icon('chevron-right')}`,
             'row',
           ),
         )
         .join('')
     : btn('password', 'Changer le mot de passe', 'user') + ' ' + btn('logout', 'Se déconnecter', 'log-out')
 }`,
  );
}
function settings() {
  show(
    'Paramètres',
    `<div class="contact">${icon('building-2')}<b>${esc(db.company)}</b></div>${admin ? btn('edit:users:' + db.me.id, 'Modifier mon accès', 'user') + ' ' + btn('page:users', 'Gérer l’équipe', 'users') : btn('profile', 'Mon profil', 'user')}${admin ? planSummary() + Abonnement.settings() : ''}
 ${db.simplicite ? Simplicite.settings() : ''}
 <h3>Accès et sécurité</h3>${terrainSecurity.buttons()}${admin ? Droits.settings() : ''}${Conservation.settings()}${ExportEntreprise.settings()}${Licence.settings()}${TerrainMobile.menu()}
 <p>Stockage · ${db.encrypted ? 'Base et fichiers photo chiffrés' : 'Base non chiffrée'}${db.hosted ? ' · Terrain Pro Hébergé' : ''}</p>${admin ? `<p id="extensions-state">Outils métier · ${db.extensions ? 'Activés sur ce serveur' : 'Désactivés sur ce serveur. Les dossiers déjà saisis restent conservés'}. Réglage de l’hébergeur ou de l’administrateur du serveur.</p>` : ''}
 <h3>Affichage</h3><p>Les rendez-vous sont saisis en heure locale. Les alertes signalent les contrats à renouveler sous 30 jours, les piles et batteries de 2 ans ou plus et les remplacements à vérifier. Les seuils de consommation se règlent sur les équipements. Vérifiez la durée recommandée par le fabricant.</p>
 ${hostingNotice()}<h3>Confidentialité</h3><p>${db.hosted ? 'Les dossiers sont conservés dans l’espace dédié à votre entreprise.' : 'Les dossiers restent sur le serveur de votre entreprise.'} L’ouverture d’un itinéraire communique l’adresse au service de cartographie choisi. En production, Terrain transmet l’adresse française du site à l’IGN à sa création, lorsqu’elle change ou lors d’un recalcul demandé. Aucun déplacement du technicien n’est suivi. L’IGN reçoit les coordonnées des trajets français et les références des tuiles à afficher. Pour les autres pays, l’entreprise configure ses propres fournisseurs.</p>
 <h3>${db.hosted ? 'Terrain Pro Hébergé' : db.licence?.state === 'active' ? 'Terrain Pro' : 'Terrain Libre'}</h3>${db.hosted ? '<p>Envoi automatique · ' + (db.automaticReports ? 'Disponible pour les sites autorisés' : 'Messagerie à vérifier') + '</p>' : ''}<p>Version ${esc(db.version || '')} · <a href="/LICENSE" target="_blank" rel="noreferrer">Licence AGPL-3.0</a>${db.sourceUrl === '/source.tar.gz' ? ` · <a href="${esc(db.sourceUrl)}" rel="noreferrer" target="_blank">Code source</a>` : ''}</p>`,
  );
}
// Notices d’utilisation servies par Terrain (public/aide). Le serveur réserve aussi le guide du
// responsable à ce seul compte. Ouverture dans la même fenêtre : l’application installée garde sa session.
function notices() {
  const link = (name, label, text) =>
    `<a class="row help-notice" href="/aide/${name}.html">${icon('file-text')}<span class="info"><b>${label}</b><small>${text}</small></span>${icon('chevron-right')}</a>`;
  return `<h3>Notices d’utilisation</h3><div class="help-notices">${
    admin
      ? link(
          'responsable',
          'Guide du responsable',
          'Paramétrage, équipe, clients, planning, rapports, données',
        )
      : ''
  }${link('technicien', 'Guide du technicien', 'Téléphone, journée, intervention de A à Z, hors ligne')}${link(
    'faq',
    'Questions fréquentes',
    'Réponses courtes aux questions les plus courantes',
  )}</div><p>Chaque notice se télécharge aussi en PDF.</p>`;
}
function help() {
  show(
    'Aide & support',
    `${notices()}<h3>Préparer une visite</h3><p>Dans Clients & sites, choisissez un client puis ouvrez le site pour ajouter les équipements et le contrat. Les maintenances automatiques arrivent dans la liste « À affecter » du planning. Le responsable y choisit la date, l’heure et l’intervenant. Pour une demande ponctuelle, sélectionnez « Hors contrat ».</p>
 <h3>Sur place</h3><p>Ouvrez le rendez-vous, puis démarrez l’intervention. Pour chaque référence, saisissez l’action, ajoutez les photos utiles et indiquez les références et quantités de piles ou batteries changées. Pour un équipement hors service, choisissez « Remplacer » puis indiquez le nouveau modèle et son numéro de série. Enregistrez avant de quitter la page.</p>
 <h3>Remettre le rapport</h3><p>Vérifiez les travaux et les photos. « Signer » met le chronomètre en pause et présente le rapport au client. La clôture sans signature reste possible. Le rapport est archivé dans Rapports. Téléchargez le PDF ou utilisez l’envoi au destinataire vérifié si la messagerie est configurée.</p>
 <h3>Accès et assistance</h3><p>Contactez la personne responsable de l’application chez ${esc(db.company)}. Ne communiquez ni codes d’alarme ni photos sensibles.</p>`,
  );
}
async function action(key) {
  const [a, k, id, c] = key.split(':');
  if (db?.simplicite && a === 'simple') return Simplicite.action(k, id);
  if (db?.simplicite && a === 'proximite') return Proximite.open();
  if (a === 'droits' && admin) return Droits.action(k, id);
  if (a === 'export-entreprise' && admin) return ExportEntreprise.open();
  if (a === 'licence' && admin) return Licence.action(k);
  if (a === 'abonnement' && admin) return Abonnement.action(k);
  if (a === 'retention' && admin) return Conservation.action(k, id);
  if (a === 'outils') return Outils.open();
  if (admin && db.extensions && a === 'pilotage') return Pilotage.open(k);
  if (a === 'fabricants' && admin) return Fabricants.open();
  if (a === 'edit-sim') return Materiel.sim(k);
  if (a === 'usage' && can('exporter_consommations')) return navigate('consumption', k);
  if (a === 'replace-device' || a === 'cancel-device') return Materiel.preparer(k, a === 'cancel-device');
  if (a === 'security') return terrainSecurity.open(k);
  if (a === 'account' && can('creer_modifier_sites_clients')) return Sites.view(k);
  if (a === 'new-site' && can('creer_modifier_sites_clients'))
    return edit('clients', '', '', { customerId: k });
  if (a === 'send-report') return Rapports.send(k);
  if (a === 'review') return saveWork(true, false, true);
  switch (a) {
    case 'dismiss':
      if (!editing || confirm('Fermer sans enregistrer vos modifications ?')) hide();
      break;
    case 'close':
      leave();
      break;
    case 'page':
      navigate(k);
      break;
    case 'more':
      show(
        'Menu',
        (db.simplicite
          ? Simplicite.ordered().map((p) => [p, [pages[p][0], Simplicite.label(p)]])
          : Object.entries(pages)
        )
          .filter(([p]) => allowedPage(p))
          .map(([p, [i, t]]) => btn('page:' + p, t, i, 'navlink'))
          .join('') +
          btn('outils', 'Outils métier', 'box', 'navlink') +
          btn('settings', 'Paramètres', 'settings-2', 'navlink') +
          btn('help', 'Aide', 'circle-help', 'navlink'),
      );
      break;
    case 'profile':
      profile();
      break;
    case 'settings':
      settings();
      break;
    case 'help':
      help();
      break;
    case 'search':
      search();
      break;
    case 'alerts':
      show('Points de vigilance', warnings(true));
      break;
    case 'schedule':
      navigate('planning');
      tech = k;
      paint();
      break;
    case 'switch':
      await request('demo', { id: k });
      await load();
      navigate(allowedPage('home') ? 'home' : 'planning');
      break;
    case 'password':
      updatePassword();
      break;
    case 'logout':
      await request('logout', {});
      await endSession(true);
      break;
    case 'month':
      navigate('reports', 'month');
      break;
    case 'week':
      navigate('jobs', 'week');
      break;
    case 'waiting':
      if (admin) navigate('jobs', 'waiting');
      break;
    case 'active-contracts':
      navigate('contracts', 'valid');
      break;
    case 'map':
      show('Sites du jour', siteMap(todayJobs(), true), null, 'wide');
      positionPins();
      break;
    case 'move':
      day = shift(day, Number(k));
      paint();
      break;
    case 'today':
      day = now();
      paint();
      break;
    case 'day':
      day = k;
      paint();
      break;
    case 'job':
      mission(k);
      break;
    case 'edit':
      edit(k, id, c);
      break;
    case 'client':
      clientDetails(k);
      break;
    case 'follow': {
      const j = byId('jobs', k);
      if (admin && j?.next && !hasFollowup(j))
        edit('jobs', '', j.clientId, { date: j.next, userId: null, type: 'Maintenance', followupId: j.id });
      break;
    }
    default:
      await missionAction(a, k, id);
  }
}
document.addEventListener('click', async (e) => {
  const el = e.target.closest('button[data-action]');
  if (!el || el.disabled) return;
  el.disabled = true;
  try {
    await action(el.dataset.action);
  } catch (err) {
    failure(err);
  } finally {
    el.disabled = false;
  }
});
document.addEventListener('input', (e) => {
  if (e.target.closest('dialog form')) editing = true;
  if (e.target.id === 'query') {
    query = e.target.value;
    $('#results').innerHTML = results();
  }
  if (e.target.id === 'allQuery') searchResults(e.target.value);
});
document.addEventListener('change', (e) => {
  const { id, value } = e.target;
  if (id === 'userFilter') {
    tech = value;
    paint();
  }
  if (id === 'jump' && value) {
    day = value;
    paint();
  }
  if (id === 'filter') {
    filter = value;
    if (filter === 'waiting') tech = '';
    paint();
  }
});
modal.addEventListener('cancel', (e) => {
  e.preventDefault();
  leave();
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && db?.me && !modal.open) {
    e.preventDefault();
    search();
  }
});
window.addEventListener('beforeunload', (event) => {
  if (editing) {
    event.preventDefault();
    event.returnValue = true;
  }
});
window.addEventListener('DOMContentLoaded', async () => {
  try {
    await load();
    render();
  } catch (e) {
    app.innerHTML = `<div class="empty">Ouverture impossible. ${esc(e.message)} Actualisez la page pour réessayer.</div>`;
    window.TerrainMobile?.unavailable();
  }
});
// Actualisation légère pour récupérer les nouvelles affectations sans interrompre une saisie.
let refreshing = false;
async function refresh() {
  if (refreshing || ending || !db?.me || document.hidden) return;
  refreshing = true;
  try {
    const previous = db.me;
    const fresh = await request('state');
    if (ending || db?.me !== previous) return;
    await window.TerrainMobile?.refresh?.(fresh);
    if (ending || db?.me !== previous) return;
    if (!db.demo && fresh.me?.id !== previous.id) return await endSession();
    if (
      (!admin && JSON.stringify(previous.rights) !== JSON.stringify(fresh.me?.rights)) ||
      (db.simplicite?.proximite !== fresh.simplicite?.proximite &&
        (!modal.open || !!modal.querySelector('.simple-near'))) ||
      !!db.simplicite !== !!fresh.simplicite
    ) {
      if (!!db.simplicite !== !!fresh.simplicite) {
        location.reload();
        return;
      }
      $('dialog.signature[open]')?.close();
      hide();
      db = fresh;
      db.jobs.sort(byDate);
      tech = filter = query = '';
      render();
      toast('Vos droits ont changé. Les accès ont été actualisés.');
      return;
    }
    if (!modal.open && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      fresh.jobs.sort(byDate);
      const changed = JSON.stringify(fresh) !== JSON.stringify(db);
      if (changed) {
        const changedUser = fresh.me?.id !== db.me?.id;
        db = fresh;
        admin = db.me?.role === 'admin';
        if (changedUser) navigate(allowedPage('home') ? 'home' : 'planning');
        else render();
      }
    }
  } catch {
    toast('Actualisation impossible. Vérifiez votre connexion.');
  } finally {
    refreshing = false;
  }
}
setInterval(refresh, 45000);
document.addEventListener('visibilitychange', refresh);
