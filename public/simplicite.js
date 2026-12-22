// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Simplicite = (() => {
  const names = {
    alarmes: 'Alarmes',
    video: 'Vidéosurveillance',
    contrats: 'Contrats',
    stocks: 'Stocks et chargement',
    facturation: 'Facturation',
    flotte: 'Achats et flotte',
    chantiers: 'Études et chantiers',
    prospection: 'Commerce et prévisions',
    supervision: 'Relevés fabricants',
    portail: 'Espace et relation client',
    statistiques: 'Pilotage de l’activité',
  };
  const presets = {
    Essentiel: ['alarmes', 'video', 'contrats'],
    Équipe: ['alarmes', 'video', 'contrats', 'stocks', 'chantiers', 'portail', 'facturation'],
    Complet: Object.keys(names),
  };
  const tools = {
    'Stocks et chargement': 'stocks',
    'Achats, flotte et garanties': 'flotte',
    'Commerce et prévisions': 'prospection',
    'Études et chantiers': 'chantiers',
    'Espace client': 'portail',
    'Relation client': 'portail',
    'Accueil client et échanges': 'portail',
    'Contrats et organisation': 'contrats',
    'Pilotage de l’activité': 'statistiques',
    'Relevés fabricants': 'supervision',
    Facturation: 'facturation',
  };
  const tool = (title) => !tools[title] || db.simplicite.modules[tools[title]];
  const prefs = () => db.simplicite.prefs;
  const label = (k) => (k === 'home' && !admin ? 'Ma journée' : pages[k][1]);
  const ordered = () => [...new Set([...prefs().favorites, ...prefs().order])].filter(allowedPage);
  const mobile = () => [
    ...ordered()
      .slice(0, 3)
      .map((k) => [
        k,
        pages[k][0],
        k === 'home' ? (admin ? 'Accueil' : 'Journée') : k === 'clients' ? 'Clients' : label(k),
      ]),
    ['more', 'menu', 'Plus'],
  ];
  const actionBtn = (k, t, i = '', cls = 'btn') => btn('simple:' + k, t, i, cls);
  function nav(links) {
    const fav = prefs().favorites.filter(allowedPage);
    return (
      (fav.length ? '<h4>Favoris</h4>' + links(fav) : '') +
      '<h4>' +
      (admin ? 'Entreprise' : 'Terrain') +
      '</h4>' +
      links(ordered().filter((k) => !fav.includes(k))) +
      btn('outils', 'Outils métier', 'box', 'navlink')
    );
  }
  const media = window.matchMedia('(prefers-color-scheme: light)');
  function theme() {
    const mode = prefs().theme;
    document.documentElement.dataset.mode = mode === 'systeme' ? (media.matches ? 'clair' : 'sombre') : mode;
  }
  media.addListener(() => {
    if (db?.simplicite) theme();
  });
  function afterPaint() {
    if (db.suspended) return;
    const hints = {
      planning:
        'Sélectionnez un jour pour ouvrir sa liste. Les maintenances sans technicien restent à affecter.',
      jobs: 'Ouvrez une visite pour consulter les consignes et le matériel.',
      reports: 'Sélectionnez une intervention terminée pour ouvrir son rapport.',
      equipment: 'Recherchez un appareil par référence ou numéro de série.',
      clients: 'Sélectionnez un client pour retrouver ses sites et les visites associées.',
    };
    const main = $('main');
    if (page === 'home' && !prefs().classic) {
      if (admin) Bureau.bind();
      else Journee.bind();
    }
    let html = '';
    if (prefs().classic && ((page === 'home' && admin) || (page === 'planning' && !admin)))
      html += actionBtn('resume', admin ? 'Résumé du jour' : 'Ma journée', 'calendar-days', 'btn slim');
    if (page === 'home' && admin && db.simplicite.pending)
      html += btn(
        'proximite',
        many(db.simplicite.pending, 'demande de proximité', 'demandes de proximité'),
        'map-pin',
        'btn primary',
      );
    if (page === 'home' && admin && !db.simplicite.version && prefs().help)
      html += actionBtn('agence', 'Configurer mon espace', 'settings-2', 'btn slim');
    if (page === 'planning' && prefs().classic && db.simplicite.proximite)
      html += btn('proximite', 'Maintenances à proximité', 'map-pin');
    if (prefs().help && hints[page]) html += `<small>${esc(hints[page])}</small>`;
    if (html) main.insertAdjacentHTML('afterbegin', `<div class="simple-strip">${html}</div>`);
  }
  const norm = (v) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[\s.()/-]+/g, '');
  function search(q) {
    const tokens = q.split(/\s+/).map(norm).filter(Boolean);
    const textFor = (o) => {
      const site = o.clientId ? customer(o) : o;
      const account = site?.customerId ? byId('customers', site.customerId) : null;
      return [
        o.name,
        o.model,
        o.serial,
        o.sim,
        o.sim2,
        o.brand,
        o.number,
        o.location,
        o.type,
        o.kind,
        o.date,
        ...(o.power || []).map((x) => x.ref),
        site?.name,
        site?.address,
        site?.city,
        site?.zip,
        site?.phone,
        site?.contact,
        site?.email,
        account?.name,
        account?.phone,
        account?.email,
        o.userId && worker(o)?.name,
      ]
        .map(norm)
        .join('|');
    };
    $('#quick').innerHTML =
      ['clients', 'equipment', 'contracts', 'jobs', 'users']
        .filter(allowedPage)
        .map((k) => {
          const results = [];
          for (const o of db[k]) {
            const line = textFor(o);
            if (tokens.every((t) => line.includes(t))) results.push(entry(k, o));
            if (results.length === 5) break;
          }
          return results.length ? `<h3>${esc(label(k))}</h3>${results.join('')}` : '';
        })
        .join('') || empty('Aucun résultat', 'Essayez une commune, un numéro de série ou une référence.');
  }
  function screen() {
    if (db.suspended) return '';
    return `<h3>Mon espace</h3><div class="simple-strip">${actionBtn('vue', 'Menus et apparence', 'settings-2')}${admin ? actionBtn('agence', 'Configurer l’entreprise', 'building-2') + actionBtn('acces', 'Accès aux visites proches', 'map-pin') + actionBtn('corbeille', 'Corbeille', 'inbox') : ''}${admin || db.simplicite.proximite ? btn('proximite', admin ? 'Demandes de proximité' : 'Maintenances à proximité', 'map-pin') : ''}${actionBtn('export', 'Exporter ces réglages')}</div>`;
  }
  function form(title, body, save, handler) {
    show(
      title,
      `<form class="simple-form">${body}${errorBox}<div class="actions">${btn('close', 'Retour')}${submit(save)}</div></form>`,
      settings,
    );
    const f = modal.querySelector('.simple-form');
    onSubmit(f, handler);
    return f;
  }
  async function send(key, data, message) {
    const owner = db.me.id;
    await request('simplicite/' + key, data);
    if (db?.me?.id !== owner) return;
    hide();
    await load();
    render();
    toast(message || 'Préférences enregistrées');
  }
  const check = (k, t, on) =>
    `<label class="simple-check"><input type="checkbox" name="${k}" ${on ? 'checked' : ''}> ${esc(t)}</label>`;
  function personal() {
    const p = prefs();
    const rows = p.order
      .filter(allowedPage)
      .map(
        (k) =>
          `<div data-page="${k}">${check(k, label(k), p.favorites.includes(k))}<button type="button" class="btn slim" data-step="-1" aria-label="Monter ${esc(label(k))}">↑</button><button type="button" class="btn slim" data-step="1" aria-label="Descendre ${esc(label(k))}">↓</button></div>`,
      )
      .join('');
    const f = form(
      'Menus et apparence',
      `<label>Thème<select name="theme">${['systeme', 'clair', 'sombre'].map((k, i) => option(k, ['Selon l’appareil', 'Clair', 'Sombre'][i], p.theme)).join('')}</select></label>${check('classic', 'Retrouver l’accueil classique', p.classic)}${check('help', 'Afficher les conseils sur les pages', p.help)}<h3>Mes raccourcis</h3><p>Cochez jusqu’à quatre favoris. Les trois premières pages du menu apparaissent au bas de l’écran sur mobile.</p><div class="simple-sort">${rows}</div><p>Réglages personnels conservés 180 jours après modification.</p>${actionBtn('oublier', 'Effacer mes choix et mes demandes')}`,
      'Enregistrer',
      async (b) => {
        const order = [...f.querySelectorAll('[data-page]')].map((e) => e.dataset.page);
        await send('vue', {
          version: p.version,
          theme: b.theme,
          classic: !!b.classic,
          help: !!b.help,
          order,
          favorites: order.filter((k) => b[k]),
        });
      },
    );
    f.onclick = (e) => {
      const el = e.target.closest('[data-step]');
      if (!el) return;
      const row = el.parentElement;
      if (el.dataset.step === '-1' && row.previousElementSibling) row.previousElementSibling.before(row);
      if (el.dataset.step === '1' && row.nextElementSibling) row.nextElementSibling.after(row);
      el.focus();
    };
  }
  function company() {
    const state = db.simplicite;
    const f = form(
      'Configurer l’entreprise',
      `<h3>1 · Choisir un point de départ</h3><p>Ces modèles de menu sont indépendants de votre abonnement. Ils ne modifient ni les droits ni les données.</p><div class="simple-strip">${Object.keys(
        presets,
      )
        .map((k) => `<button type="button" class="btn" data-preset="${k}">${k}</button>`)
        .join('')}</div>
<h3>2 · Affiner les rubriques visibles</h3><div class="simple-grid">${Object.entries(names)
        .map(([k, t]) => check(k, t, state.modules[k]))
        .join('')}</div>
<h3>3 · Vérifier avant validation</h3><p id="simple-summary" role="status"></p><p>Les dossiers existants restent consultables par le responsable. Le réglage de l’entreprise reste en place jusqu’à sa modification ou sa réinitialisation. Le portail client est éteint tant que vous ne l’avez pas coché. Chaque technicien personnalise ensuite ses raccourcis.</p>${state.version ? actionBtn('initialiser', 'Réinitialiser les rubriques') : ''}`,
      'Appliquer à l’équipe',
      (b) =>
        send('agence', {
          version: state.version,
          modules: Object.fromEntries(Object.keys(names).map((k) => [k, !!b[k]])),
        }),
    );
    const summary = () => {
      f.querySelector('#simple-summary').textContent =
        Object.keys(names)
          .filter((k) => f.elements[k].checked)
          .map((k) => names[k])
          .join(' · ') || 'Choisissez une activité.';
    };
    f.onchange = summary;
    for (const el of f.querySelectorAll('[data-preset]'))
      el.onclick = () => {
        for (const k of Object.keys(names)) f.elements[k].checked = presets[el.dataset.preset].includes(k);
        summary();
      };
    summary();
  }
  async function access() {
    const { access } = await request('simplicite/reglages');
    const techs = db.users.filter((u) => u.active && u.role === 'tech');
    if (!techs.length)
      return show(
        'Accès aux visites proches',
        empty('Ajoutez un technicien actif pour commencer.'),
        settings,
      );
    const f = form(
      'Accès aux visites proches',
      `<p>Chaque technicien commence sans accès. Une proposition reste à valider jusqu’au début du créneau proposé, 24 heures au plus ; l’heure d’arrivée est recalculée à la validation. En prise directe, le technicien doit avoir l’accord du client. Sans le droit de voir tous les sites, la prise directe devient une proposition à valider.</p>
<label>Technicien<select name="userId">${techs.map((u) => option(u.id, u.name)).join('')}</select></label>
<label>Autorisation<select name="mode">${option('non', 'Désactivée') + option('proposer', 'Proposer au responsable') + option('prendre', 'Prendre après accord du client')}</select></label>
<p id="simple-expiry"></p>
${field('advance', 'Avance maximale sur l’échéance en jours', 0, 'number', 'min="0" max="30" required')}${field('days', 'Validité en jours à compter de cet enregistrement', 90, 'number', 'min="1" max="365" required')}
<p>0 jour limite la recherche aux visites dues ou en retard. Les missions externes temporaires sont exclues.</p>${actionBtn('retirer', 'Effacer aussi ses préférences')}`,
      'Enregistrer l’accès',
      (b) =>
        send(
          'acces',
          {
            userId: b.userId,
            version: lookup()?.version || 0,
            mode: b.mode,
            advance: +b.advance,
            days: +b.days,
          },
          'Autorisation mise à jour',
        ),
    );
    const lookup = () => access.find((x) => x.userId === f.elements.userId.value);
    function fill() {
      const old = lookup();
      f.elements.mode.value = old?.mode || 'non';
      f.elements.advance.value = old?.advance || 0;
      f.elements.days.value = 90;
      f.querySelector('#simple-expiry').textContent = old
        ? 'Accès actuel jusqu’au ' + format(old.expires) + ' exclu.'
        : 'Aucun accès actif.';
    }
    f.elements.userId.onchange = fill;
    fill();
  }
  async function trash() {
    const { trash } = await request('simplicite/reglages');
    const drafts = db.jobs.filter(
      (j) => waiting(j) && j.type === 'Maintenance' && !j.contractId && !j.followupId && !j.hourlyRate,
    );
    const line = (j) => `<b>${siteName(j)} · ${esc(format(j.date))}</b>`;
    show(
      'Corbeille des maintenances',
      `<p>Réservée aux visites libres sans contrat, historique ni dossier lié. Les suppressions ordinaires restent définitives.</p><h3>À restaurer</h3>${trash.map((d) => `<div class="simple-box">${line(d)}<p>Effacement le ${esc(format(d.expires))}</p>${actionBtn('restaurer:' + d.id, 'Restaurer')}${actionBtn('vider:' + d.id, 'Effacer définitivement')}</div>`).join('') || '<p>Corbeille vide.</p>'}
<h3>Brouillons à mettre de côté</h3>${drafts.map((j) => `<div class="simple-box">${line(j)} ${actionBtn('jeter:' + j.id, 'Mettre à la corbeille 7 jours')}</div>`).join('') || '<p>Aucune maintenance libre.</p>'}${errorBox}`,
      settings,
    );
  }
  async function action(key, id) {
    if (key === 'resume' && !db.suspended) return admin ? Bureau.open() : Journee.open();
    if (key === 'vue') return personal();
    if (key === 'export') {
      const data = await request('simplicite/export');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = 'organisation-terrain.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      return;
    }
    if (
      key === 'oublier' &&
      confirm('Effacer vos préférences et annuler vos demandes de proximité en attente ?')
    )
      return send(key, { version: prefs().version }, 'Préférences effacées');
    if (!admin) return;
    if (key === 'agence') return company();
    if (key === 'acces') return access();
    if (key === 'corbeille') return trash();
    if (key === 'initialiser' && confirm('Rétablir toutes les rubriques pour l’équipe ?'))
      return send(key, { version: db.simplicite.version });
    if (
      key === 'retirer' &&
      confirm('Effacer les choix personnels, l’accès et les demandes du technicien sélectionné ?')
    )
      return send(key, { userId: modal.querySelector('[name=userId]').value }, 'Réglages supprimés');
    if (['restaurer', 'vider', 'jeter'].includes(key)) {
      if (
        key !== 'restaurer' &&
        !confirm(
          key === 'vider'
            ? 'Effacer définitivement cette visite ?'
            : 'Mettre cette maintenance à la corbeille pendant sept jours ?',
        )
      )
        return;
      await send(
        key === 'jeter' ? 'corbeille' : key,
        { id, version: key === 'jeter' ? byId('jobs', id).version : 1 },
        'Corbeille mise à jour',
      );
      return trash();
    }
  }
  return { label, ordered, mobile, theme, nav, afterPaint, settings: screen, action, tool, search };
})();
