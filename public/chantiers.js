// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Chantiers = (() => {
  const api = (k, b) => request('chantiers/' + k, b);
  const siteName = (id) => byId('clients', id)?.name || 'Site';
  const tabs = [
    ['work', 'Chantiers'],
    ['tests', 'Remise en service'],
    ['leads', 'Prospects'],
    ['design', 'Études et offres'],
    ['calc', 'Dimensionnement'],
    ['handover', 'Réception'],
  ];
  const button = (a, title, id = '', main = false) =>
    `<button type="button" class="btn slim${main ? ' primary' : ''}" data-ch="${a}" data-id="${esc(id)}">${esc(title)}</button>`;
  const input = (k, label, v = '', required = true, limit = 120) =>
    field(k, label, v, 'text', `maxlength="${limit}"${required ? ' required' : ''}`);
  const area = (k, label, v = '', req = false) =>
    field(k, label, v, 'area', `${req ? 'required ' : ''}maxlength="1000"`, true);
  const date = (k, title, val, req = true) => field(k, title, val, 'date', req ? 'required' : '');
  const number = (k, title, val, req = true, step = '0.01', min = 0) =>
    field(k, title, val ?? '', 'number', `min="${min}" step="${step}"${req ? ' required' : ''}`);
  const int = (k, title, val, min = 0) => number(k, title, val, true, '1', min);
  const choose = (k, title, values, picked = '', optional = false) =>
    `<label class="field"><span>${esc(title)}</span><select name="${k}" ${optional ? '' : 'required'}>${optional ? option('', 'Aucun') : ''}${values.map((o) => option(o[0], o[1], picked)).join('')}</select></label>`;
  const choices = (k, title, list, picked) =>
    choose(
      k,
      title,
      list.map((x) => [x, x]),
      picked,
    );
  const sites = (id) =>
    choose(
      'clientId',
      'Site',
      db.clients.map((c) => [c.id, c.name + ' · ' + c.city]),
      id,
    );
  const users = () => db.users.filter((u) => u.active).map((u) => [u.id, u.name]);
  const catalog = () =>
    db.catalog
      .filter((c) => c.library?.active !== false)
      .map((c) => [c.id, [c.name, c.brand, c.model].filter(Boolean).join(' · ')]);
  const block = (title, sub = '', actions = '') =>
    `<article class="ch-card"><strong>${esc(title)}</strong>${sub ? `<div>${sub}</div>` : ''}${actions ? `<div class="ch-actions">${actions}</div>` : ''}</article>`;
  const section = (t) => `<h3 class="span">${esc(t)}</h3>`;
  const hint = (t) => `<p class="span ch-hint">${esc(t)}</p>`;
  const state = (x) => ({ id: x.id, version: x.version });
  const empty = '<p>Aucun dossier dans cette rubrique.</p>';
  const tag = (t) => `<span class="ch-tag">${esc(t)}</span>`;
  const rows = (k, html, title) =>
    `<section class="span ch-rows" data-rows="${k}">${html}</section><div class="span">${button('add-' + k, title)}</div>`;
  const line = (h, remove = true) =>
    `<fieldset class="ch-row">${h}${remove ? button('remove', 'Retirer') : ''}</fieldset>`;
  const read = (root, excludeRows = true) => {
    const result = {};
    for (const f of root.querySelectorAll('[name]')) {
      if (excludeRows && f.closest('.ch-rows')) continue;
      result[f.name] =
        f.type === 'checkbox'
          ? f.checked
          : f.type === 'number'
            ? f.value === ''
              ? null
              : Number(f.value)
            : f.value;
    }
    return result;
  };
  const collection = (root, k) =>
    Array.from(root.querySelectorAll(`[data-rows="${k}"]>.ch-row`)).map((row) => read(row, false));
  function bind(handler) {
    $('#ch-root').onclick = async (ev) => {
      const b = ev.target.closest('[data-ch]');
      if (!b || b.disabled) return;
      const action = b.dataset.ch;
      if (action === 'remove') {
        b.closest('.ch-row').remove();
        return;
      }
      b.disabled = true;
      try {
        if (action === 'tab') await open(b.dataset.id);
        else await handler(action, b.dataset.id, b);
      } catch (err) {
        failure(err);
      } finally {
        b.disabled = false;
      }
    };
  }
  function draw(title, html, handler, back) {
    show(title, `<div id="ch-root">${html}${errorBox}</div>`, back, 'wide');
    bind(handler);
  }
  function form(title, html, cta, run, back, actions = {}) {
    draw(
      title,
      `<form class="metier-form" id="ch-form">${html}<div class="span ch-actions">${submit(cta)}</div></form>`,
      async (a, id, b) => {
        if (a.startsWith('add-')) {
          const k = a.slice(4);
          $(`[data-rows="${k}"]`).insertAdjacentHTML('beforeend', actions[k]());
        } else if (actions[a]) await actions[a](id, b);
      },
      back,
    );
    const f = $('#ch-form');
    onSubmit(f, () => run(read(f), f));
    return f;
  }
  async function saved(k, data, go) {
    const resp = await api(k, data);
    await load();
    paint();
    if (db?.extensions && db.suite) await go(resp);
  }
  async function jpeg(file) {
    if (!file) return null;
    if (file.size > 20 * 1024 * 1024 || !['image/jpeg', 'image/webp', 'image/png'].includes(file.type))
      throw Error('JPEG, PNG ou WebP jusqu’à 20 Mio.');
    const img = await createImageBitmap(file);
    const canvas = document.createElement('canvas'),
      ratio = Math.min(1, 1400 / Math.max(img.width, img.height));
    canvas.width = Math.round(img.width * ratio);
    canvas.height = Math.round(img.height * ratio);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close();
    return { width: canvas.width, height: canvas.height, picture: canvas.toDataURL('image/jpeg', 0.76) };
  }
  const filebox = () =>
    `<label class="field span">Image autorisée · sans code, visage ni image de vidéosurveillance<input type="file" id="ch-photo" accept="image/jpeg,image/png,image/webp"></label>${check('consent', 'Je peux utiliser cette image et j’ai masqué les données inutiles.')}`;
  async function open(tab = 'work') {
    if (!db?.extensions || !db.suite) return;
    const d = await api('state');
    if (!db?.extensions || !db.suite) return;
    const root = () => open(tab);
    const nav = `<div class="ch-tabs">${tabs
      .filter(([k]) => admin || ['work', 'tests'].includes(k))
      .map(([k, label]) => button('tab', label, k, k === tab))
      .join('')}</div>`;
    const pick = (name, id) => d[name].find((a) => a.id === id);
    const home = (html, handler) => draw('Études et chantiers', nav + html, handler);
    if (tab === 'work') {
      const cards = d.projects
        .map((c) => block(c.title, esc(siteName(c.clientId)), button('project', 'Ouvrir', c.id)))
        .join('');
      home(
        (admin ? button('new', 'Créer depuis un devis accepté', '', true) : '') +
          hint(
            'Les visites et les chronomètres restent dans le planning. Ouvrez un chantier pour contrôler les étapes et préparer le rapport commun.',
          ) +
          (cards || empty),
        (k, id) => (k === 'new' ? createProject(d) : project(id)),
      );
    } else if (tab === 'leads') {
      const remind = (x) => x.stage !== 'Perdue' && x.stage !== 'Gagnée' && !x.opposed && x.next <= now();
      const stages = ['Contact', 'Étude', 'Offre', 'Négociation', 'Gagnée', 'Perdue'];
      home(
        button('new', 'Nouveau prospect', '', true) +
          section('Actions à reprendre') +
          (d.leads
            .filter(remind)
            .map((x) => block(x.name, join(x.next, x.need), button('edit', 'Revoir', x.id)))
            .join('') || empty) +
          stages
            .map((stage) => {
              const rows = d.leads.filter((x) => x.stage === stage);
              return rows.length
                ? section(stage) +
                    rows
                      .map((x) =>
                        block(
                          x.name,
                          join(
                            x.origin,
                            x.owner ? byId('users', x.owner)?.name : '',
                            x.need,
                            x.next,
                            x.reason,
                            x.opposed ? 'Opposition aux relances' : '',
                          ),
                          (stage === 'Gagnée'
                            ? ''
                            : button('edit', 'Modifier', x.id) +
                              (stage === 'Perdue' ? '' : button('convert', 'Convertir en client', x.id))) +
                            button('extract', 'Extrait personnel', x.id) +
                            button('erase', 'Effacer', x.id),
                        ),
                      )
                      .join('')
                : '';
            })
            .join(''),
        async (k, id) => {
          const x = pick('leads', id);
          if (k === 'extract') {
            const { extract } = await api('lead-extract', state(x));
            return show(
              'Extrait à vérifier',
              hint('Contrôlez chaque champ avant la remise par canal privé.') +
                `<textarea readonly rows="12">${esc(JSON.stringify(extract, null, 2))}</textarea>`,
              root,
            );
          }
          if (k === 'erase') {
            if (
              !confirm(
                'Effacer définitivement ce prospect ? Une opposition éventuelle reste enregistrée sans coordonnées.',
              )
            )
              return;
            return saved('lead-erase', state(x), root);
          }
          return k === 'convert' ? convert(x) : lead(x);
        },
      );
    } else if (tab === 'design') {
      const pending = d.quotes.filter((q) => !q.accepted && q.validUntil >= now());
      home(
        button('new', 'Nouvelle étude', '', true) +
          section('Études par niveau') +
          (d.studies
            .map((x) =>
              block(
                x.title,
                join(
                  siteName(x.clientId),
                  x.building,
                  x.level,
                  x.unvisited.length ? 'Non visité · ' + x.unvisited.join(', ') : '',
                ),
                button('edit', 'Plan et quantités', x.id) +
                  button('quote', 'Chiffrer', x.id) +
                  button('calc', 'Dimensionner', x.id),
              ),
            )
            .join('') || empty) +
          section('Comparer les offres') +
          (d.quotes
            .map((q) =>
              block(
                q.number + ' · ' + siteName(q.clientId),
                tag(money(q.amount) + ' HT') +
                  ' ' +
                  join(
                    q.accepted
                      ? 'Accord reçu'
                      : q.validUntil < now()
                        ? 'Expirée'
                        : q.opposed
                          ? 'Relance interdite'
                          : d.reminders.includes(q.id)
                            ? 'À relancer'
                            : q.reminder
                              ? 'Relance le ' + q.reminder
                              : 'Valable au ' + q.validUntil,
                    q.supplementOf ? 'Avenant' : '',
                  ) +
                  `<details><summary>Détail</summary><p class="ch-pre">${esc(q.description)}</p></details>`,
                (pending.includes(q) ? button('remind', 'Régler la relance', q.id) : '') +
                  button('commerce', 'Accord et partage'),
              ),
            )
            .join('') || empty),
        async (k, id) => {
          if (k === 'quote') return quote(pick('studies', id), d);
          if (k === 'commerce') return Commerce.open();
          if (k === 'remind') {
            const q = pick('quotes', id);
            return form(
              'Relance de devis',
              date('next', 'Prochain rappel interne', q.reminder, false) +
                check('opposed', 'Ne plus relancer', q.opposed) +
                hint('La liste exclut les accords reçus et les offres expirées. Aucun envoi automatique.'),
              'Enregistrer',
              (b) => saved('remind', { id, ...b }, root),
              root,
            );
          }
          const x = id ? await api('study/' + id) : null;
          return k === 'calc' ? calculator(x) : design(x);
        },
      );
    } else if (tab === 'calc') calculator();
    else if (tab === 'tests') checks(d, home);
    else if (tab === 'handover') {
      home(
        hint(
          'Enregistrez d’abord la réception signée depuis le rapport d’installation. Chaque modification du suivi suspend le partage jusqu’à nouvelle validation.',
        ) +
          (d.pvs
            .map((x) =>
              block(
                siteName(x.clientId),
                join(
                  x.date,
                  x.decision,
                  x.issues.length + ' réserve(s) suivie(s)',
                  x.shared ? 'Résumé partagé' : '',
                ),
                button('pv', 'Documents et réserves', x.id),
              ),
            )
            .join('') || empty),
        (k, id) => follow(pick('pvs', id)),
      );
    }
  }
  function lead(x = {}) {
    const back = () => open('leads');
    form(
      'Affaire commerciale',
      input('name', 'Prospect', x.name) +
        input('origin', 'Origine', x.origin) +
        input('contact', 'Contact', x.contact, false) +
        field('email', 'Courriel', x.email, 'email') +
        input('phone', 'Téléphone', x.phone, false) +
        choose('owner', 'Interlocuteur interne', users(), x.owner) +
        choices('stage', 'Étape', ['Contact', 'Étude', 'Offre', 'Négociation', 'Perdue'], x.stage) +
        area('need', 'Besoin', x.need, true) +
        date('next', 'Prochaine action sauf perte', x.next || now(), false) +
        input('reason', 'Motif si perdue', x.reason, false) +
        check('opposed', 'Ne pas relancer', x.opposed) +
        check('lift', 'La personne retire son opposition (à cocher seulement sur sa demande)'),
      'Enregistrer',
      (b) =>
        saved('lead', { ...state(x), ...b }, (r) => {
          if (r?.opposition)
            alert('Cette personne s’est opposée aux relances. La fiche reste marquée « Ne pas relancer ».');
          return back();
        }),
      back,
    );
  }
  function convert(x) {
    const site = () =>
      line(
        choose(
          'siteId',
          'Site existant',
          db.clients.map((c) => [c.id, c.name + ' · ' + c.city]),
          '',
          true,
        ) +
          input('name', 'Ou nom du nouveau site', '', false) +
          input('address', 'Adresse', '', false) +
          input('city', 'Ville', '', false) +
          input('zip', 'Code postal', '', false),
      );
    form(
      'Rattacher ' + x.name,
      choose(
        'customerId',
        'Titulaire existant',
        db.customers.map((c) => [c.id, c.name]),
        '',
        true,
      ) +
        check('distinct', 'Créer un titulaire distinct malgré une correspondance possible') +
        rows('sites', site(), 'Autre site') +
        hint(
          'Choisissez un titulaire ou laissez « Aucun » pour en créer un. Choisissez les sites existants de ce titulaire ou remplissez les nouvelles adresses.',
        ),
      'Convertir',
      (_, f) =>
        saved('convert', { ...state(x), ...read(f), sites: collection(f, 'sites') }, () => open('leads')),
      () => open('leads'),
      { sites: site },
    );
  }
  const sizingLabels = {
    hours: 'Enregistrement (h/jour)',
    days: 'Conservation souhaitée (jours)',
    storageTB: 'Capacité utile (To)',
    uplink: 'Liaison distante principale (Mbit/s)',
    poeBudget: 'Budget PoE (W)',
    channels: 'Canaux disponibles',
    recorderRate: 'Débit maximal (Mbit/s)',
    disks: 'Disques prévus',
    maxDisks: 'Logements',
    baseWatts: 'Autres charges hors caméras (W)',
    baseHours: 'Fonctionnement des autres charges (h/jour)',
    targetHours: 'Autonomie requise (h)',
    backupWh: 'Secours (Wh)',
    efficiency: 'Rendement (%)',
    zones: 'Zones prévues',
    zoneLimit: 'Limite de zones',
    partitions: 'Partitions prévues',
    partitionLimit: 'Limite de partitions',
    extensions: 'Extensions prévues',
    extensionLimit: 'Limite d’extensions',
    devices: 'Périphériques prévus',
    deviceLimit: 'Limite de périphériques',
  };
  const metricLabels = {
    load: 'Débit d’enregistrement (Mbit/s)',
    local: 'Affichages locaux (Mbit/s)',
    remote: 'Débit distant (Mbit/s)',
    poe: 'Charge PoE (W)',
    watts: 'Puissance (W)',
    requested: 'Stockage requis (To)',
    availableDays: 'Autonomie de stockage (jours)',
    energy24h: 'Énergie quotidienne estimée (kWh)',
    backupHours: 'Secours estimé (h)',
  };
  const fmt = (n) => (n == null ? 'Inconnu' : n.toLocaleString('fr-FR', { maximumFractionDigits: 3 }));
  function calculator(study) {
    const prior = study?.sizing || {};
    const back = study ? () => open('design') : () => open();
    const cam = (x = {}) =>
      line(
        input('label', 'Caméra', x.label) +
          number('rate', 'Débit moyen (Mbit/s)', x.rate, false) +
          number('views', 'Vues locales simultanées', x.views, false, '1') +
          number('remote', 'Vues distantes simultanées', x.remote, false, '1') +
          number('watts', 'Charge caméra (W)', x.watts, false) +
          number('runHours', 'Fonctionnement (h/jour)', x.runHours === undefined ? 24 : x.runHours, false) +
          check('poe', 'Alimentation par PoE', x.poe) +
          number('port', 'Limite de ce port (W)', x.port, false) +
          input('link', 'Autre liaison distante (vide = principale)', x.link, false, 80),
      );
    const link = (x = {}) =>
      line(
        input('label', 'Autre liaison distante', x.label, true, 80) +
          number('rate', 'Débit disponible (Mbit/s)', x.rate, false),
      );
    let last;
    const f = form(
      'Dimensionnement',
      hint(
        'Valeurs déclarées uniquement. Laissez vide ce que vous ignorez. La variation de débit agit proportionnellement sur le stockage et la bande passante.',
      ) +
        rows('cameras', (prior.cameras || []).map(cam).join(''), 'Ajouter une caméra') +
        rows('links', (prior.links || []).map(link).join(''), 'Ajouter une liaison distante') +
        Object.entries(sizingLabels)
          .map(([k, label]) =>
            number(k, label, k === 'baseHours' && prior[k] === undefined ? 24 : prior[k], false, 'any'),
          )
          .join('') +
        input('source', 'Source technique vérifiée', prior.source, false, 240) +
        '<div class="span" id="ch-results"></div>',
      'Calculer',
      async (b, f) => {
        const value = await api('sizing', {
          ...b,
          cameras: collection(f, 'cameras'),
          links: collection(f, 'links'),
        });
        last = value.input;
        $('#ch-results').innerHTML =
          section('Estimations') +
          Object.entries(value.estimates)
            .map(([k, v]) => `<p>${esc(metricLabels[k])} · <strong>${esc(fmt(v))}</strong></p>`)
            .join('') +
          section('Capacités déclarées') +
          value.checks
            .map((x) => block(x.label, join(x.level, fmt(x.value) + ' / ' + fmt(x.limit))))
            .join('') +
          hint(
            'Une capacité inconnue ne vaut pas compatibilité. Ces estimations ne remplacent ni les notices ni un essai d’autonomie sur site.',
          ) +
          (study ? button('keep', 'Enregistrer les hypothèses dans l’étude', '', true) : '');
        $('#ch-results').scrollIntoView();
      },
      back,
      {
        cameras: cam,
        links: link,
        keep: () =>
          saved(
            'study',
            { ...state(study), clientId: study.clientId, data: { ...study, sizing: last, consent: true } },
            back,
          ),
      },
    );
    f.oninput = () => {
      $('#ch-results').innerHTML = '';
    };
  }
  function design(study) {
    const x = study || {},
      back = () => open('design'),
      p = x.plan || {};
    const zone = (z = {}) =>
      line(
        input('label', 'Zone', z.label) +
          check('visited', 'Visitée', z.visited) +
          input('notes', 'Observations', z.notes, false, 400),
      );
    const device = (m = {}) =>
      line(
        choose('modelId', 'Élément du catalogue', catalog(), m.modelId) +
          input('zone', 'Lieu prévu', m.zone, false) +
          int('prep', 'Préparation (min)', m.prep || 0) +
          int('minutes', 'Pose (min)', m.minutes || 0) +
          int('config', 'Programmation (min)', m.config || 0) +
          number('price', 'Vente HT (€)', m.price) +
          area(
            'extras',
            'Accessoires par ligne · référence / quantité / prix HT (€)',
            (m.extras || []).map((a) => [a.label, a.qty, a.price].join(' / ')).join('\n'),
          ) +
          `<input type="hidden" name="x" value="${esc(m.x ?? '')}"><input type="hidden" name="y" value="${esc(m.y ?? '')}">` +
          button('locate', 'Placer ou déplacer sur le plan'),
      );
    const cable = (c = {}) =>
      line(
        input('label', 'Liaison', c.label) +
          number('manual', 'Longueur manuelle (m)', c.manual, false) +
          number('rise', 'Montées (m)', c.rise || 0) +
          number('reserve', 'Réserve (m)', c.reserve || 0) +
          `<input type="hidden" name="path" value="${esc(JSON.stringify(c.path || []))}">` +
          button('trace', 'Retracer le câble') +
          button('end', 'Terminer le tracé') +
          hint(c.total == null ? 'Métrage à vérifier' : 'Longueur enregistrée · ' + fmt(c.total) + ' m'),
      );
    const totals = x.totals;
    const summary = totals
      ? section('Dernière nomenclature enregistrée') +
        hint(`${totals.minutes} minutes · Câbles ${fmt(totals.cableMeters)} m`) +
        totals.materials
          .map((a) => block(a.label, join('Quantité ' + a.qty, money(a.price) + ' HT')))
          .join('')
      : '';
    let picture = x.picture || '',
      mode = null,
      target,
      scale = p.scale || [];
    const f = form(
      'Étude d’implantation',
      summary +
        (study ? hint(siteName(x.clientId)) : sites()) +
        input('title', 'Étude et variante', x.title) +
        input('building', 'Bâtiment', x.building) +
        input('level', 'Niveau', x.level) +
        area('notes', 'Contraintes et accès, sans code confidentiel', x.notes) +
        rows('zones', (x.zones || []).map(zone).join(''), 'Ajouter une zone') +
        section('Plan ou photo de découverte') +
        filebox() +
        hint(
          'Étalonnez sur deux points de distance connue. Utilisez ensuite les commandes sous chaque appareil et chaque câble pour les situer.',
        ) +
        number('meters', 'Distance réelle entre repères (m)', p.meters, false) +
        button('scale', 'Choisir les deux repères') +
        `<strong class="span" id="ch-action"></strong><canvas class="span" id="ch-map" width="${p.width || 900}" height="${p.height || 600}" aria-label="Plan de l’étude"></canvas>` +
        button('end', 'Terminer le tracé') +
        section('Éléments projetés') +
        rows('items', (x.items || []).map(device).join(''), 'Ajouter un appareil') +
        section('Chemins de câble') +
        rows('cables', (p.cables || []).map(cable).join(''), 'Ajouter une liaison'),
      'Enregistrer et recalculer',
      async (b) => {
        const devices = collection(f, 'items').map((m) => {
          if (!m.x || !m.y) throw Error('Placez chaque appareil sur le plan.');
          const extras = m.extras
            .split('\n')
            .filter((a) => a.trim())
            .map((a) => {
              const cells = a.split('/').map((k) => k.trim());
              if (cells.length !== 3 || cells.some((a) => !a))
                throw Error('Indiquez référence / quantité / prix par accessoire.');
              return { label: cells[0], qty: Number(cells[1]), price: Number(cells[2].replace(',', '.')) };
            });
          return { ...m, extras, x: +m.x, y: +m.y };
        });
        const cables = collection(f, 'cables').map((c) => ({ ...c, path: JSON.parse(c.path) }));
        const data = {
          ...b,
          consent: picture === x.picture || b.consent,
          picture,
          items: devices,
          zones: collection(f, 'zones'),
          plan: { width: canvas.width, height: canvas.height, scale, meters: b.meters, cables },
          sizing: x.sizing,
        };
        await saved('study', { ...state(x), clientId: x.clientId || b.clientId, data }, async ({ id }) => {
          toast('Nomenclature mise à jour');
          design(await api('study/' + id));
        });
      },
      back,
      {
        zones: zone,
        items: device,
        cables: cable,
        scale: () => {
          scale = [];
          start('scale', 'Touchez les deux extrémités de la distance connue.');
        },
        locate: (id, btn) => start('item', 'Touchez le nouvel emplacement.', btn),
        trace: (id, btn) => {
          btn.closest('fieldset').querySelector('[name=path]').value = '[]';
          start('cable', 'Touchez les extrémités et les coudes du câble.', btn);
        },
        end: () => start(null, 'Tracé terminé.'),
      },
    );
    const canvas = $('#ch-map'),
      ctx = canvas.getContext('2d'),
      img = new Image();
    function start(key, label, b) {
      mode = key;
      target = b?.closest('fieldset');
      $('#ch-action').textContent = label;
      if (mode) canvas.scrollIntoView({ block: 'center' });
      redraw();
    }
    const pos = (v) => [(v.x * canvas.width) / 10000, (v.y * canvas.height) / 10000];
    function redraw() {
      ctx.fillStyle = '#e3eeec';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (img.naturalWidth) ctx.drawImage(img, 0, 0);
      const radius = Math.max(2, canvas.width / 60);
      function path(values, color) {
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = radius / 3;
        ctx.beginPath();
        values.forEach((v, i) => {
          const [x, y] = pos(v);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          ctx.fillRect(x - 2, y - 2, 5, 5);
        });
        ctx.stroke();
      }
      path(scale, '#ac3500');
      for (const cable of collection(f, 'cables')) path(JSON.parse(cable.path), '#00775e');
      collection(f, 'items').forEach((m, i) => {
        if (!m.x || !m.y) return;
        const [x, y] = pos(m);
        ctx.fillStyle = '#132e49';
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `bold ${radius}px sans-serif`;
        ctx.fillText(String(i + 1), x, y);
      });
    }
    canvas.onclick = (ev) => {
      const rect = canvas.getBoundingClientRect();
      const p = {
        x: Math.round(((ev.clientX - rect.left) * 10000) / rect.width),
        y: Math.round(((ev.clientY - rect.top) * 10000) / rect.height),
      };
      if (mode === 'scale') {
        scale.push(p);
        if (scale.length === 2) start(null, 'Repères placés.');
      } else if (target?.isConnected) {
        if (mode === 'item') {
          target.querySelector('[name=x]').value = p.x;
          target.querySelector('[name=y]').value = p.y;
          start(null, 'Appareil placé.');
        } else if (mode === 'cable') {
          const input = target.querySelector('[name=path]');
          input.value = JSON.stringify(JSON.parse(input.value).concat(p));
        }
      }
      redraw();
    };
    $('#ch-photo').onchange = async (ev) => {
      try {
        const im = await jpeg(ev.target.files[0]);
        if (!im) return;
        if (
          (f.querySelector('[name=x]') || scale.length || f.querySelector('[name=path]')) &&
          !confirm('Changer le fond efface l’étalonnage et les positions. Continuer ?')
        )
          return;
        picture = im.picture;
        canvas.width = im.width;
        canvas.height = im.height;
        scale = [];
        for (const p of f.querySelectorAll('[name=x],[name=y]')) p.value = '';
        for (const p of f.querySelectorAll('[name=path]')) p.value = '[]';
        img.src = picture;
      } catch (err) {
        failure(err);
      }
    };
    img.onload = redraw;
    if (picture) img.src = picture;
    f.addEventListener('click', () => setTimeout(redraw, 0));
    redraw();
  }
  function quote(x, d) {
    const back = () => open('design');
    const linked = d.quotes.filter((q) => q.clientId === x.clientId);
    const others = d.studies.filter((o) => o.clientId === x.clientId && o.id !== x.id);
    form(
      'Chiffrer l’étude',
      hint(join(x.title, x.level)) +
        choices('kind', 'Type de proposition', ['Initial', 'Variante', 'Révision', 'Avenant']) +
        choose(
          'parent',
          'Offre de référence si nécessaire',
          linked.map((q) => [q.id, q.number + (q.accepted ? ' · accord' : '')]),
          '',
          true,
        ) +
        hint(
          'Une révision retire l’offre remplacée. Une variante reste en concurrence. Un avenant porte uniquement sur les ajouts validés après accord initial.',
        ) +
        others.map((o) => check('level-' + o.id, 'Ajouter ' + o.title + ' · ' + o.level)).join('') +
        input('number', 'Référence du devis', '', true, 80) +
        date('validUntil', 'Valable jusqu’au', now()) +
        number('rate', 'Tarif horaire HT (€)') +
        number('vat', 'TVA (%)') +
        number('cablePrice', 'Câble au mètre HT (€)', 0) +
        check('excludeCables', 'Exclure les câbles de cette offre') +
        area('terms', 'Objet et conditions', '', true),
      'Vérifier le devis',
      async (b) => {
        const q = { ...b, ...state(x), levels: others.filter((y) => b['level-' + y.id]).map(state) };
        const preview = await api('preview', q);
        if (confirm(preview.description + '\n\nEnregistrer ce devis sans le partager ?'))
          await saved('quote', { ...q, stamp: preview.stamp, confirm: true }, back);
      },
      back,
    );
  }
  function createProject(d) {
    const p = (label = '', after = '') =>
      line(
        input('label', 'Phase', label) +
          number('after', 'N° préalable', after === '' ? null : after, false, '1', 1) +
          int('qty', 'Quantité à réaliser', 1, 1) +
          input('unit', 'Unité', 'lot', true, 32),
      );
    const qs = d.quotes.filter((x) => x.accepted && !x.supplementOf);
    form(
      'Ouvrir un chantier',
      choose(
        'quoteId',
        'Devis accepté',
        qs.map((x) => [x.id, x.number + ' · ' + siteName(x.clientId)]),
      ) +
        input('title', 'Nom du chantier') +
        number('hourly', 'Coût interne par heure de travail (€)') +
        hint(
          'Numérotez les préalables selon l’ordre des lignes, en commençant par 1. Laisser vide pour une phase indépendante.',
        ) +
        rows('phases', p('Préparation') + p('Pose', 1) + p('Essais et réception', 2), 'Ajouter une phase'),
      'Créer le chantier',
      (b, f) =>
        saved(
          'create',
          {
            ...b,
            phases: collection(f, 'phases').map((x) => ({
              ...x,
              after: x.after === null ? null : x.after - 1,
            })),
          },
          (r) => project(r.id),
        ),
      () => open(),
      { phases: p },
    );
  }
  async function project(id) {
    const c = await api('project/' + id);
    if (!db?.extensions || !db.suite) return;
    const back = () => project(id);
    const action = (k, b) => saved(k, { ...state(c), ...b }, back);
    const phase = (id) => c.phases.find((p) => p.id === id);
    const budget = c.budget;
    const daily = c.visits
      .map((v) => {
        const group = v.crew
          .map((j) => `${j.name} · ${j.minutes} min · ${j.provided ? 'contribution reçue' : 'à renseigner'}`)
          .join('\n');
        const done = v.crew.every((j) => j.status === 'done');
        return block(
          `${phase(v.phaseId).label} · ${v.date} ${v.time}`,
          `<p class="ch-pre">${esc(group)}</p>` +
            (v.lead
              ? hint(
                  'Main-d’œuvre cumulée · ' +
                    v.crew.reduce((n, j) => n + j.minutes, 0) +
                    ' min · Présence commune · ' +
                    Math.round(v.presenceMs / 60000) +
                    ' min · Créneau prévu · ' +
                    v.duration +
                    ' min',
                )
              : '') +
            (!v.valid ? hint('Affectation ou créneau modifié. Vérifiez le planning.') : '') +
            (v.report ? `<p class="ch-pre">${esc(v.report.summary)}</p>` : ''),
          (admin && v.valid && v.crew.every((x) => x.status === 'planned')
            ? button('release', 'Libérer ce créneau', v.id)
            : '') +
            (!done && v.valid
              ? button('progress', 'Avancement', v.id) +
                button('install', 'Pose', v.id) +
                (v.mine ? button('contribution', 'Ma contribution', v.id) : '')
              : '') +
            (v.lead ? button('report', 'Rapport commun', v.id) : ''),
        );
      })
      .join('');
    draw(
      c.title,
      hint(siteName(c.clientId)) +
        (admin
          ? button('schedule', 'Planifier une équipe', '', true) + button('tests', 'Remise en service')
          : '') +
        section('Phases') +
        c.phases
          .map((p, i) =>
            block(
              `${i + 1} · ${p.label}`,
              tag(p.completed + ' / ' + p.qty + ' ' + p.unit) +
                ' ' +
                esc(p.done ? 'Terminé' : p.after ? 'Après ' + phase(p.after).label : 'Libre') +
                p.history
                  .map((a) => `<div>${join(a.date, a.area, a.qty + ' ' + p.unit, a.note)}</div>`)
                  .join(''),
            ),
          )
          .join('') +
        section('Visites et travaux') +
        (daily || empty) +
        hint(
          'Chaque participant démarre et arrête son chronomètre dans sa visite du planning. Enregistrez les contributions avant la clôture. Le chef reprend le rapport commun dans sa conclusion.',
        ) +
        section('Matériel du devis et des avenants acceptés') +
        (c.positions
          .map((p) =>
            block(
              p.label,
              join(
                `${p.installed} posé(s) sur ${p.qty}`,
                `Reste ${p.remaining}`,
                `Non utilisé · ${p.unused}`,
                `${p.substitutions} substitution(s)`,
                admin ? c.unused.find((x) => x.key === p.key)?.reason : '',
              ),
              admin ? button('unused', 'Signaler le matériel non utilisé', p.key) : '',
            ),
          )
          .join('') || empty) +
        (budget
          ? section('Pièces du chantier') +
            hint(
              'Devis et avenants acceptés · ' +
                budget.references.join(' · ') +
                ' · Temps prévu ' +
                budget.plannedMinutes +
                ' min',
            ) +
            c.receipts
              .map((p) => block(p.decision, esc(p.date), button('pv', 'Réception et réserves', p.id)))
              .join('') +
            section('Budget du chantier') +
            block(
              'Accords · ' + (budget.net == null ? 'à vérifier' : money(budget.net / 100)),
              hint(
                `Main-d’œuvre ${money(budget.work / 100)} · Frais saisis ${money(budget.charges / 100)} · ${budget.durations} durée(s) à vérifier · ${budget.unpriced} pièce(s) posée(s) ou consommée(s) sans prix`,
              ) +
                budget.costs
                  .map((x) => `<div>${join(x.category, x.ref, money(x.cents / 100))}</div>`)
                  .join('') +
                hint(
                  budget.margin == null
                    ? 'Marge en attente des durées et de la confirmation des coûts'
                    : 'Marge HT · ' + money(budget.margin / 100),
                ),
              button('cost', 'Imputer un coût') + button('confirm', 'Confirmer tous les coûts'),
            )
          : ''),
      async (k, ref) => {
        const v = c.visits.find((x) => x.id === ref);
        if (k === 'tests') return open('tests');
        if (
          k === 'release' &&
          confirm('Supprimer toutes les visites de ce créneau pour pouvoir le replanifier ?')
        )
          return action('release', { visitId: ref });
        if (k === 'pv') {
          const data = await api('state');
          const pv = data.pvs.find((p) => p.id === ref);
          if (!pv) throw Error('Réception indisponible.');
          return follow(pv);
        }
        if (k === 'unused') {
          const x = c.positions.find((a) => a.key === ref);
          return form(
            'Matériel non utilisé',
            hint(x.label) +
              int('qty', 'Quantité laissée de côté', x.unused) +
              input(
                'reason',
                'Motif pour toute quantité positive',
                c.unused.find((a) => a.key === ref)?.reason,
                false,
                200,
              ),
            'Recalculer le reste à poser',
            (b) => action('unused', { ...b, key: ref }),
            back,
          );
        }
        if (k === 'schedule')
          return form(
            'Visite de chantier',
            choose(
              'phaseId',
              'Phase',
              c.phases.map((p) => [p.id, p.label]),
            ) +
              date('date', 'Jour', now()) +
              field('time', 'Début', '09:00', 'time', 'required') +
              int(
                'duration',
                'Durée en minutes',
                Math.min(
                  720,
                  budget?.plannedMinutes || byId('clients', c.clientId)?.installationMinutes || 60,
                ),
                1,
              ) +
              hint(
                'Le devis et ses avenants représentent ' +
                  budget.plannedMinutes +
                  ' minutes. Ajustez ce créneau selon le nombre de visites et de participants.',
              ) +
              choose('leader', 'Chef de chantier', users()) +
              section('Participants, chef compris') +
              users()
                .map(([id, name]) => check('team-' + id, name))
                .join('') +
              area('notes', 'Consignes communes'),
            'Vérifier et réserver ensemble',
            (b) =>
              action('schedule', {
                ...b,
                team: users()
                  .filter(([id]) => b['team-' + id])
                  .map(([id]) => id),
              }),
            back,
          );
        if (k === 'cost')
          return form(
            'Coût réellement engagé',
            choices('category', 'Catégorie', ['Matières', 'Trajet', 'Location', 'Sous-traitance']) +
              input('reference', 'Référence unique de pièce') +
              number('amount', 'Montant HT (€)') +
              choose(
                'jobId',
                'Visite dont les pièces sans prix sont chiffrées (matières)',
                c.visits.flatMap((x) => x.crew.map((m) => [m.id, x.date + ' · ' + m.name])),
                '',
                true,
              ) +
              hint(
                'Une référence par pièce ou ventilation. La main-d’œuvre provient des chronos. Ne la ressaisissez pas.',
              ),
            'Imputer',
            (b) => action('cost', b),
            back,
          );
        if (k === 'confirm' && confirm('Tous les coûts sont-ils saisis, y compris les déplacements ?'))
          return action('cost', { confirm: true });
        if (k === 'progress')
          return form(
            'Journal de chantier',
            input('area', 'Bâtiment ou zone') +
              int('qty', 'Quantité terminée · ' + phase(v.phaseId).unit, 0) +
              area('note', 'Travail, difficultés ou consigne pour la relève', '', true),
            'Ajouter',
            (b) => action('progress', { ...b, visitId: ref }),
            back,
          );
        if (k === 'install') {
          const f = form(
            'Réaliser une pose',
            choose(
              'jobId',
              'Intervention en cours',
              v.crew.filter((j) => j.status === 'active').map((j) => [j.id, j.name]),
            ) +
              choose(
                'key',
                'Matériel prévu',
                c.positions
                  .filter((x) => x.remaining > 0)
                  .map((x) => [x.key, x.label + ' · reste ' + x.remaining]),
              ) +
              choose('modelId', 'Modèle réellement posé', catalog()) +
              input('serial', 'Numéro de série') +
              input('location', 'Emplacement') +
              (admin ? check('approved', 'Valider la substitution de référence') : '') +
              hint(
                'Pose définitive sur le site. Les substitutions nécessitent la validation du responsable.',
              ),
            'Ajouter au parc',
            (b) => action('install', { ...b, visitId: ref }),
            back,
          );
          window.TerrainMobile.serial(f);
          f.elements.key.onchange = () => {
            f.elements.modelId.value = c.positions.find((x) => x.key === f.elements.key.value)?.modelId || '';
          };
          f.elements.key.onchange();
          return;
        }
        if (k === 'contribution')
          return form(
            'Ma contribution',
            area('work', 'Travail et observations à remettre au client', '', true) +
              filebox() +
              hint(
                'Cette contribution remplace la précédente. Le chef et le responsable la verront pour assembler le rapport.',
              ),
            'Transmettre au chef',
            async (b, f) =>
              action('contribution', {
                work: b.work,
                consent: b.consent,
                visitId: ref,
                photo: (await jpeg(f.querySelector('#ch-photo').files[0]))?.picture,
              }),
            back,
          );
        if (k === 'report')
          return draw(
            'Rapport commun',
            hint(
              'Relisez les contributions et leurs photos. Pour la conclusion du rapport d’intervention, reprenez le texte validé. Les photos de coordination ne sont pas publiées au client.',
            ) +
              v.crew
                .map((j, i) => {
                  const sub = v.submissions.find((a) => a.jobId === j.id);
                  return block(
                    'Contribution ' + (i + 1),
                    sub
                      ? esc(sub.work) +
                          (sub.photo
                            ? `<img class="ch-img" src="${esc(sub.photo)}" alt="Photo de coordination">`
                            : '')
                      : tag('En attente'),
                  );
                })
                .join('') +
              (v.report
                ? area('summary', 'Conclusion à reprendre', v.report.summary)
                : button('accept', 'Valider le texte commun', '', true)),
            async () => action('compose', { visitId: ref }),
            back,
          );
      },
      () => open(),
    );
  }
  function checks(d, home) {
    const back = () => open('tests');
    const cards = d.visits
      .map((j) => {
        const x = d.tests.find((a) => a.jobId === j.id);
        return block(
          `${siteName(j.clientId)} · ${j.type}`,
          join(
            j.date,
            j.time,
            x?.completed
              ? x.failed
                ? 'Défaut déclaré'
                : 'Contrôles terminés'
              : x?.test
                ? 'Retour de test à confirmer'
                : '',
          ),
          button('test', x?.completed ? 'Voir le constat' : 'Contrôler', j.id),
        );
      })
      .join('');
    const faults = d.tests
      .filter((x) => x.failed && !x.fixed)
      .map((x) =>
        block(
          siteName(x.clientId),
          join(x.statement, x.notice, admin && x.owner ? byId('users', x.owner)?.name : ''),
          admin ? button('fix', 'Justifier le rétablissement', x.id) : '',
        ),
      )
      .join('');
    const docs = d.tests
      .map((x) => ({ ...x, documents: d.pvs?.find((p) => p.jobId === x.jobId)?.documents || x.documents }))
      .filter((x) => x.documents?.some((a) => !a.done))
      .map((x) =>
        block(
          siteName(x.clientId),
          join('À remettre', ...x.documents.filter((a) => !a.done).map((a) => a.label)),
        ),
      )
      .join('');
    home(
      (admin
        ? button('template', 'Configurer des contrôles', '', true) +
          d.templates
            .map((a) =>
              block(
                siteName(a.clientId),
                join(a.type, byId('catalog', a.modelId)?.name, a.items.join(' · ')),
              ),
            )
            .join('')
        : '') +
        section('Alertes et remises en attente') +
        (faults + docs || empty) +
        section('Visites attribuées') +
        (cards || empty),
      async (k, id) => {
        if (k === 'template')
          return form(
            'Trame de remise en service',
            sites() +
              choose('modelId', 'Limiter au modèle présent sur le site', catalog(), '', true) +
              choices('type', 'Type de visite', ['Installation', 'Maintenance', 'Dépannage']) +
              check('alarm', 'Contrôles alarme') +
              check('video', 'Contrôles vidéo') +
              area('custom', 'Contrôles complémentaires, un par ligne') +
              hint(
                'Chaque point doit être renseigné pour clore la visite. La trame se fige à l’ouverture des essais.',
              ),
            'Créer la trame',
            (b) =>
              saved(
                'template',
                {
                  ...b,
                  lines: b.custom
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean),
                },
                back,
              ),
            back,
          );
        if (k === 'fix')
          return form(
            'Justifier la remise en service',
            area('proof', 'Action et vérification effectuées', '', true),
            'Clore le suivi',
            (b) => saved('resolve', { ...state(d.tests.find((x) => x.id === id)), ...b }, back),
            back,
          );
        const old = d.tests.find((a) => a.jobId === id);
        const j = d.visits.find((a) => a.id === id);
        if (old?.completed)
          return draw(
            'Constat',
            hint('En cas de défaut, commencez la conclusion par la mention ci-dessous avant signature.') +
              (old.statement ? area('mention', 'Mention à reprendre', old.statement) : '') +
              old.rows.map((r, i) => block(old.points[i], join(r.state, r.detail))).join('') +
              hint(old.training || 'Formation non renseignée.'),
            () => {},
            back,
          );
        const current = await api('control/' + id);
        if (!current.opened)
          return form(
            'Ouverture du registre',
            hint(
              'Démarrez cette visite dans le planning. La déclaration ci-dessous ne commande aucun appareil.',
            ) +
              check('test', 'Je déclare le système mis en test') +
              current.points.map((p) => hint(p)).join(''),
            'Ouvrir les essais',
            (b) => saved('control', { ...b, jobId: id, begin: true, version: 0 }, back),
            back,
          );
        const doc = () => line(input('label', 'Document remis ou attendu') + check('done', 'Remis'));
        const f = form(
          'Vérifications avant clôture',
          hint(
            'Toute anomalie ou absence de retour de test impose un suivi, une échéance et un avis au client. Ne joignez aucun code confidentiel.',
          ) +
            (current.test ? check('returned', 'Retour de test confirmé par mes soins') : '') +
            `<div class="ch-rows span" data-rows="checks">${current.points
              .map((label) =>
                line(
                  choose('state', label, [
                    ['', 'Choisir…'],
                    ['Vérifié', 'Vérifié'],
                    ['Défaut', 'Défaut'],
                    ['Sans objet', 'Sans objet'],
                  ]) + input('detail', 'Justification si nécessaire', '', false, 400),
                  false,
                ),
              )
              .join('')}</div>` +
            section('Si le service est dégradé') +
            area('reason', 'Nature du défaut') +
            choose(
              'owner',
              'Responsable du suivi',
              users().filter(([id]) => admin || id === db.me.id),
              byId('jobs', j.id)?.userId,
              true,
            ) +
            date('due', 'Échéance', now(), false) +
            input('notice', 'Avis donné au client, date et moyen', '', false, 220) +
            area('training', 'Formation dispensée') +
            rows('documents', '', 'Ajouter un document') +
            hint('Les contrôles seront figés à la validation.'),
          'Arrêter le constat',
          (b, f) =>
            saved(
              'control',
              {
                ...b,
                version: current.version,
                jobId: id,
                rows: collection(f, 'checks'),
                documents: collection(f, 'documents'),
              },
              back,
            ),
          back,
          { documents: doc },
        );
        return f;
      },
    );
  }
  function signature(canvas) {
    const ctx = canvas.getContext('2d');
    const lines = [];
    let active = null;
    canvas.onpointerdown = (e) => {
      if (active) return;
      canvas.setPointerCapture(e.pointerId);
      active = { id: e.pointerId, line: [] };
      lines.push(active.line);
      canvas.onpointermove(e);
    };
    canvas.onpointermove = (e) => {
      if (active?.id !== e.pointerId) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(800, Math.round(((e.clientX - rect.left) * 800) / rect.width)));
      const y = Math.max(0, Math.min(240, Math.round(((e.clientY - rect.top) * 240) / rect.height)));
      const prev = active.line[active.line.length - 1];
      if (prev) {
        ctx.beginPath();
        ctx.moveTo(...prev);
        ctx.lineTo(x, y);
        ctx.strokeStyle = '#112334';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      active.line.push([x, y]);
    };
    canvas.onpointerup =
      canvas.onlostpointercapture =
      canvas.onpointercancel =
        () => {
          active = null;
        };
    return {
      read: () => lines.filter((l) => l.length > 1),
      clear: () => {
        lines.length = 0;
        ctx.clearRect(0, 0, 800, 240);
      },
    };
  }
  function follow(x) {
    const back = () => open('handover');
    const apply = (action, b) => saved('aftercare', { ...b, action, pv: x.id, version: x.version }, back);
    draw(
      'Suivi de réception',
      block(
        x.decision,
        join(x.date, x.reserves, x.shared ? 'Résumé partagé avec le client' : 'Non partagé'),
      ) +
        button('add', 'Ajouter une réserve') +
        button('docs', 'Documents remis') +
        x.documents.map((d) => block(d.label, tag(d.done ? 'Remis' : 'À remettre'))).join('') +
        x.issues
          .map((i) =>
            block(
              i.label,
              join(i.stage, i.due, i.proof, i.closedOn),
              i.stage === 'Ouverte'
                ? button('proof', 'Noter la correction', i.id)
                : i.stage === 'Corrigée'
                  ? button('sign', 'Signer la levée', i.id)
                  : '',
            ),
          )
          .join('') +
        hint(
          'Le résumé visible par les titulaires du lien client comprend la décision, la formation, le nom du signataire, les réserves, leur état et preuve de correction, et les documents. Aucune note interne ni plan. Toute modification suspend le partage.',
        ) +
        button('share', x.shared ? 'Retirer le partage' : 'Partager le résumé du PV', '', true),
      (k, id) => {
        if (
          k === 'share' &&
          confirm(
            x.shared
              ? 'Retirer le partage ?'
              : 'Autoriser la consultation de ce résumé dans l’espace de ce site ?',
          )
        )
          return apply('share', { shared: !x.shared });
        if (k === 'add')
          return form(
            'Nouvelle réserve',
            input('label', 'Réserve') +
              choose('owner', 'Responsable', users()) +
              date('due', 'Échéance', now()),
            'Créer',
            (b) => apply('add', b),
            () => follow(x),
          );
        if (k === 'docs') {
          const doc = (d = {}) => line(input('label', 'Document', d.label) + check('done', 'Remis', d.done));
          return form(
            'Documents',
            rows('documents', x.documents.map(doc).join(''), 'Ajouter un document'),
            'Enregistrer',
            (b, f) => apply('documents', { documents: collection(f, 'documents') }),
            () => follow(x),
            { documents: doc },
          );
        }
        if (k === 'proof')
          return form(
            'Correction de réserve',
            area('proof', 'Preuve destinée au client', '', true) +
              choose(
                'revisit',
                'Contre-visite associée',
                db.jobs
                  .filter((j) => j.clientId === x.clientId && j.id !== x.jobId)
                  .map((j) => [j.id, j.date + ' · ' + j.type]),
                '',
                true,
              ),
            'Justifier',
            (b) => apply('proof', { ...b, issueId: id }),
            () => follow(x),
          );
        if (k === 'sign') {
          const i = x.issues.find((a) => a.id === id);
          let pad;
          form(
            'Levée de réserve',
            hint(siteName(x.clientId)) +
              block(i.label, esc(i.proof)) +
              input('name', 'Signataire') +
              '<canvas class="span" id="ch-pad" width="800" height="240" aria-label="Signature du client"></canvas>' +
              button('clear', 'Effacer') +
              check('consent', 'Je confirme la levée de cette réserve et son archivage signé.'),
            'Valider la levée',
            (b) =>
              apply('sign', {
                signature: { name: b.name, strokes: pad.read() },
                issueId: id,
                consent: b.consent,
              }),
            () => follow(x),
            { clear: () => pad.clear() },
          );
          pad = signature($('#ch-pad'));
        }
      },
      back,
    );
  }
  return { open };
})();
