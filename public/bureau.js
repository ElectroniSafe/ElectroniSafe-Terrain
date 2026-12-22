// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Bureau = (() => {
  const enabled = () => admin && db?.simplicite && db.suite && !db.suspended;
  const modules = () => db.simplicite.modules;
  const api = (name, data) => request('bureau/' + name, data);
  const amount = (c) => (Number.isFinite(c) ? money(c / 100) : 'Non renseigné');
  const visits = () => {
    const active = new Set(db.clients.filter((site) => !site.archivedOn).map((site) => site.id));
    return db.jobs.filter((j) => !j.formerOwner && !j.archivedOn && active.has(j.clientId));
  };
  const available = () => db.users.filter((x) => x.active);
  const button = (name, label, id = '', primary = false) =>
    `<button type="button" class="btn slim${primary ? ' primary' : ''}" data-bu="${name}" data-id="${esc(id)}">${esc(label)}</button>`;
  const actions = (...parts) => `<div class="bu-actions">${parts.join('')}</div>`;
  const item = (title, desc, buttons = '') =>
    `<div class="bu-item"><div><strong>${title}</strong><small>${desc}</small></div>${buttons}</div>`;
  function events(root, handlers) {
    root.onclick = async (e) => {
      const el = e.target.closest('button[data-bu]');
      if (!enabled() || !el || el.disabled) return;
      const { bu, id } = el.dataset;
      el.disabled = true;
      try {
        if (bu === 'open') await open(id);
        else if (handlers[bu]) await handlers[bu](id);
      } catch (err) {
        failure(err);
      } finally {
        el.disabled = false;
      }
    };
  }
  function sheet(title, body, handlers = {}, back = null) {
    show(title, `<div class="bu-sheet">${body}</div>`, back, 'wide');
    const root = modal.querySelector('.bu-sheet');
    events(root, handlers);
    return root;
  }
  function form(title, body, save, submitFn, back) {
    const root = sheet(
      title,
      `<form class="metier-form" id="bu-form">${body}${errorBox}<div class="actions">${btn('close', 'Retour')}${submit(save)}</div></form>`,
      {},
      back,
    );
    const f = root.querySelector('form');
    onSubmit(f, submitFn);
    return f;
  }
  async function change(name, data, after) {
    const owner = db.me.id,
      result = await api(name, data);
    if (!enabled() || db.me.id !== owner) return;
    hide();
    await load();
    render();
    if (enabled() && db.me.id === owner) await after(result);
  }
  function summary() {
    const m = modules(),
      all = visits(),
      assigned = all.filter((j) => j.date === now() && !waiting(j)),
      pending = all.filter(waiting),
      lateJobs = all.filter(late);
    const card = (tab, label, n, hint) =>
      `<button type="button" class="bu-stat" data-bu="open" data-id="${tab}"><span>${label}</span><b data-bu-count="${tab}">${n}</b><small>${esc(hint)}</small></button>`;
    return `<section class="bu-home" aria-label="Résumé du jour">
    <div class="bu-stats">
      ${card('planning', 'Aujourd’hui', assigned.length, many(assigned.filter((j) => j.status === 'done').length, 'visite terminée', 'visites terminées'))}
      ${card('attente', 'À affecter', pending.length, pending.length ? 'Échéance le ' + format(pending[0].date) : 'Planning à jour')}
      ${card('retard', 'En retard', lateJobs.length, 'Visites non clôturées')}
      ${m.facturation ? card('factures', 'À facturer', '…', 'Visites à vérifier') : ''}
      ${m.stocks ? card('commandes', 'À commander', '…', 'Références sur 30 jours') : ''}
    </div>
    ${actions(button('open', 'Répartir les visites', 'planning', true), button('open', 'Modèles d’installation', 'modeles'), m.facturation && m.statistiques ? button('open', 'Rentabilité par client', 'marges') : '', btn('alerts', 'Alertes', '', 'btn slim'))}
    <section class="panel">${panelHead('Visites du jour', 'page:planning', 'Planning complet')}${
      assigned
        .slice(0, 5)
        .map((j) => jobRow(j))
        .join('') || empty('Aucune visite affectée aujourd’hui')
    }</section>
    </section>`;
  }
  function renderHome() {
    if (!enabled()) return '';
    return `${titlebar('Tableau de bord', longDate(now()), newJob())}${Licence.dashboard()}${summary()}${Conservation.dashboard()}`;
  }
  async function bind(root = $('main .bu-home')) {
    if (!root || !enabled()) return;
    events(root, {});
    const owner = db.me.id;
    const counters = root.querySelectorAll('[data-bu-count="factures"],[data-bu-count="commandes"]');
    if (!counters.length) return;
    let counts;
    try {
      counts = await api('state');
    } catch {
      counts = {};
    }
    if (!enabled() || db.me.id !== owner || !root.isConnected) return;
    for (const element of counters) element.textContent = counts[element.dataset.buCount] ?? '—';
  }
  const movable = (j) => j.status === 'planned' && !j.timer && !j.summary && !j.lines?.length && !j.next;
  function move(j, userId, date, back) {
    const chosen = userId || j.userId;
    form(
      'Confirmer le créneau',
      `<p class="span"><strong>${siteName(j)}</strong><br>${join(j.type, dur(j.duration), worker(j)?.name || 'À affecter', format(j.date), j.time)}</p>` +
        select(
          'userId',
          'Intervenant',
          option('', 'Choisir') +
            available()
              .map((u) => option(u.id, u.name, chosen))
              .join(''),
          true,
        ) +
        field('date', 'Nouvelle date', date < now() ? now() : date, 'date', `min="${now()}" required`) +
        field('time', 'Début', j.time, 'time', 'required') +
        '<small class="span">Vérifiez la disponibilité du client. Ce déplacement ne lui envoie aucun message.</small>',
      'Valider le déplacement',
      (d) =>
        change(
          'deplacer',
          { id: j.id, version: j.version, userId: d.userId, date: d.date, time: d.time, confirm: true },
          () => {
            planning(d.date);
            toast('Planning mis à jour.');
          },
        ),
      back,
    );
  }
  function waitingList(kind) {
    const rows = visits().filter(kind === 'attente' ? waiting : late);
    sheet(
      kind === 'attente' ? 'Maintenances à affecter' : 'Visites en retard',
      rows
        .map((j) =>
          item(
            siteName(j),
            join(j.type, format(j.date), j.userId ? j.time : 'À affecter', worker(j)?.name, dur(j.duration)),
            movable(j) ? button('move', 'Planifier', j.id) : btn('job:' + j.id, 'Ouvrir'),
          ),
        )
        .join('') || empty('Aucune visite en attente.'),
      {
        move: (id) => {
          const j = rows.find((x) => x.id === id);
          move(j, '', j.date, () => waitingList(kind));
        },
      },
    );
  }
  function planning(date = now()) {
    const jobs = visits().filter((j) => j.date === date);
    const card = (j) =>
      movable(j)
        ? `<button type="button" class="bu-job" draggable="true" data-bu="move" data-id="${esc(j.id)}"><strong>${esc(j.time)} · ${siteName(j)}</strong><small>${join(j.type, dur(j.duration), 'Déplacer')}</small></button>`
        : `<div class="bu-job">${esc(j.time)} · ${siteName(j)}<small>${join(statusName[j.status], dur(j.duration))}</small></div>`;
    const lane = (name, rows, id) =>
      `<section class="bu-lane"${id ? ` data-worker="${esc(id)}"` : ''}><h3>${esc(name)} · ${rows.length}</h3>${rows.map(card).join('') || '<small>Aucune visite</small>'}</section>`;
    const crew = available(),
      ids = new Set(crew.map((x) => x.id));
    const unassigned = jobs.filter((j) => !ids.has(j.userId));
    const root = sheet(
      'Répartir les visites',
      actions(
        button('prev', 'Veille'),
        field('day', 'Jour', date, 'date', 'required'),
        button('next', 'Lendemain'),
      ) +
        `<p>Glissez une visite sur un intervenant ou touchez la visite pour choisir son créneau. Vérifiez le changement avant de valider.</p>
      <div class="bu-grid">${unassigned.length ? lane('Sans intervenant actif', unassigned) : ''}${crew
        .map((u) =>
          lane(
            u.name,
            jobs.filter((j) => j.userId === u.id),
            u.id,
          ),
        )
        .join('')}</div>
      ${button('open', 'Toutes les maintenances à affecter', 'attente')}`,
      {
        prev: () => planning(shift(date, -1)),
        next: () => planning(shift(date, 1)),
        move: (id) => choose(id),
      },
    );
    function choose(id, userId) {
      const j = jobs.find((x) => x.id === id);
      if (j && movable(j)) move(j, userId, date, () => planning(date));
    }
    const input = root.querySelector('[name=day]');
    input.onchange = () => {
      if (input.value && input.checkValidity()) planning(input.value);
    };
    let dragging = '';
    root.ondragstart = (e) => {
      const el = e.target.closest('[draggable=true]');
      if (!el) return;
      dragging = el.dataset.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', 'Visite');
    };
    root.ondragend = () => {
      dragging = '';
      for (const lane of root.querySelectorAll('.bu-drop')) lane.classList.remove('bu-drop');
    };
    for (const el of root.querySelectorAll('[data-worker]')) {
      el.ondragover = (e) => {
        if (!dragging) return;
        e.preventDefault();
        el.classList.add('bu-drop');
      };
      el.ondragleave = (e) => {
        if (!el.contains(e.relatedTarget)) el.classList.remove('bu-drop');
      };
      el.ondrop = (e) => {
        if (!dragging) return;
        e.preventDefault();
        choose(dragging, el.dataset.worker);
      };
    }
  }
  function billing(rows) {
    const line = (x) => {
      const ref = x.conflict
        ? 'Risque de doublon'
        : x.project
          ? 'Chantier · ' + x.project
          : x.pieces
            ? 'Facturation par lot'
            : x.quote
              ? 'Devis ' + x.quote
              : x.contract
                ? 'Vérifier la couverture du contrat'
                : '';
      return item(
        siteName(x),
        join(x.kind, format(x.date), ref),
        x.conflict || x.pieces || x.project
          ? actions(
              button('review', 'Contrôler'),
              x.project && modules().chantiers ? button('project', 'Chantiers') : '',
            )
          : button('invoice', 'Préparer', x.jobId, true),
      );
    };
    sheet(
      'À facturer',
      `<p>Vérifiez les visites clôturées et la couverture des contrats avant émission. Les visites écartées restent consultables dans les encaissements.</p>
      ${actions(button('review', 'Encaissements et exclusions'), button('bills', 'Factures et avoirs'))}
      ${rows.map(line).join('') || empty('Aucune visite à vérifier.')}`,
      {
        review: () => Engagements.open('finance'),
        project: () => Chantiers.open('work'),
        bills: () => Facturation.open(),
        invoice: (id) => Facturation.fromJob(id),
      },
    );
  }
  function margins(rows) {
    const entry = (
      x,
    ) => `<details class="bu-margin"><summary><strong>${esc(x.name)}</strong> · ${x.unpriced ? 'Coûts incomplets' : amount(x.invoicedMargin)}</summary>
      <p>${join(many(x.sites, 'site'), many(x.visits, 'visite'), x.unpriced ? many(x.unpriced, 'visite sans coût', 'visites sans coût') : '')}</p>
      <p>Facturé HT après avoirs · ${amount(x.invoiced)}</p>
      <p>Coûts saisis · ${amount(x.parts)} de matériel, ${amount(x.work)} de travail et ${amount(x.travel)} de trajet</p>
      ${modules().contrats && x.contracts ? `<p>Marge des contrats · ${amount(x.contractMargin)}</p>` : ''}</details>`;
    const root = sheet(
      'Rentabilité par client',
      `<p>Marge sur facturation HT, tous sites et toutes périodes conservées. Les coûts des visites clôturées sont déduits. La marge des contrats se lit séparément.</p>
      ${field('client', 'Rechercher un client', '', 'search', 'maxlength="180"')}<div class="bu-results"></div>`,
    );
    const search = root.querySelector('[name=client]');
    function display() {
      root.querySelector('.bu-results').innerHTML =
        rows
          .filter((x) => x.name.toLowerCase().includes(search.value.trim().toLowerCase()))
          .map(entry)
          .join('') || empty('Aucun client.');
    }
    search.oninput = display;
    display();
  }
  function orders(d) {
    const groups = new Map();
    for (const row of d.rows) {
      if (!groups.has(row.supplier)) groups.set(row.supplier, []);
      groups.get(row.supplier).push(row);
    }
    const list = [];
    for (const [supplier, rows] of groups) {
      for (let i = 0; i < rows.length; i += 150) list.push([supplier, rows.slice(i, i + 150)]);
    }
    const group = ([supplier, rows], i) =>
      item(
        esc(supplier || 'Fournisseur à préciser'),
        many(rows.length, 'référence'),
        button('order', 'Préparer', i, true),
      );
    sheet(
      'Besoins à commander',
      `<p>Jusqu’au ${format(d.until)}, seuil du dépôt compris. Contrôlez les échéances et les livraisons en retard dans les stocks.</p>
      ${button('stock', 'Commandes et réceptions')}
      ${list.map(group).join('') || empty('Aucune référence à commander.')}`,
      { stock: () => Logistique.open('orders'), order: (i) => prepare(d, ...list[i]) },
    );
  }
  function prepare(d, supplier, rows) {
    const line = (x, i) => `<div class="bu-order" data-line="${i}">
      ${check('pick' + i, [x.ref, x.supplierRef].filter(Boolean).join(' · '), true)}
      <small>Besoin ${x.demand} · Disponible ${x.free} · En livraison ${x.incoming} · Seuil ${x.minDepot}<br>Prix unitaire HT · ${amount(x.cost)}</small>
      ${field('qty' + i, 'Quantité', Math.min(99999, x.qty), 'number', `required min="1" max="${Math.min(99999, x.qty)}"`)}</div>`;
    const f = form(
      'Préparer la commande',
      field(
        'supplier',
        'Fournisseur',
        supplier,
        'text',
        `required maxlength="180" ${supplier ? 'readonly' : ''}`,
      ) +
        field('expected', 'Réception prévue', '', 'date', `min="${d.date}" max="${d.until}" required`) +
        `<div class="span">${rows.map(line).join('')}</div><output class="span"></output><small class="span">Le bon reste dans Terrain. Aucun envoi au fournisseur.</small>`,
      'Créer le bon de commande',
      (v) =>
        change(
          'commande',
          { revision: d.revision, supplier: v.supplier, expected: v.expected, lines: selected() },
          ({ code }) => {
            toast('Bon créé · ' + code);
            return Logistique.open('orders');
          },
        ),
      () => open('commandes'),
    );
    function selected() {
      let total = 0,
        unknown = false;
      const lines = [];
      rows.forEach((x, i) => {
        const qty = f.elements['qty' + i];
        qty.disabled = !f.elements['pick' + i].checked;
        if (!qty.disabled) {
          lines.push({ itemId: x.itemId, qty: Number(qty.value) });
          if (Number.isFinite(x.cost)) total += x.cost * Number(qty.value);
          else unknown = true;
        }
      });
      f.querySelector('output').textContent =
        many(lines.length, 'référence') + ' · ' + (unknown ? 'Prix incomplets' : amount(total) + ' HT');
      return lines;
    }
    f.oninput = selected;
    selected();
  }
  // Création et pose des ensembles.
  function catalogName(x) {
    return x ? [x.name, x.brand, x.model].filter(Boolean).join(' · ') : 'Référence absente';
  }
  function modelViews(rows) {
    function line(m) {
      const parts = m.lines.map((x) => `${x.qty} × ${catalogName(byId('catalog', x.id))}`);
      const content =
        parts.map(esc).join('<br>') +
        `<br>Expiration le ${format(m.expires)}` +
        (m.usable ? '' : '<br>À revoir · référence modifiée, masquée ou absente.');
      return item(
        esc(m.name),
        content,
        actions(
          m.usable ? button('install', 'Installer', m.id, true) : '',
          button('edit', 'Modifier', m.id),
          button('remove', 'Supprimer', m.id),
        ),
      );
    }
    const find = (id) => rows.find((x) => x.id === id);
    sheet(
      'Modèles d’installation',
      `<p>Préparez les références communes. Saisissez les numéros de série et emplacements seulement à la pose.</p>
      ${actions(button('create', 'Créer un modèle', '', true), rows.length ? button('export', 'Exporter en JSON') : '')}
      ${rows.map(line).join('') || empty('Aucun modèle enregistré.')}`,
      {
        create: () => editModel(),
        edit: (id) => editModel(find(id)),
        remove: (id) => {
          const m = find(id);
          if (
            confirm(
              'Supprimer le modèle « ' + m.name + ' » ? Les installations déjà réalisées restent inchangées.',
            )
          )
            return change('retirer', { id, version: m.version }, () => open('modeles'));
        },
        install: (id) => install(find(id)),
        export: () => {
          const models = rows.map(({ id, name, version, expires, usable, lines }) => ({
            id,
            name,
            version,
            expires,
            usable,
            lines: lines.map(({ id, version, qty }) => {
              const x = byId('catalog', id);
              return { id, version, qty, label: x?.version === version ? catalogName(x) : null };
            }),
          }));
          const a = document.createElement('a');
          a.download = 'modeles-installation-' + now() + '.json';
          a.href = URL.createObjectURL(
            new Blob([JSON.stringify(models, null, 2)], { type: 'application/json' }),
          );
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        },
      },
    );
  }
  function editModel(m) {
    const choices = db.catalog.filter(
      (x) =>
        x.library?.active !== false &&
        (x.kind === 'Alarme' ? modules().alarmes : x.kind === 'Vidéo' ? modules().video : true),
    );
    if (!choices.length) throw Error('Ajoutez ou activez des références dans le catalogue.');
    const line = (x = {}) => `<div class="bu-model">${select(
      'reference',
      'Référence',
      option('', x.id ? 'Remplacer la référence indisponible' : 'Choisir') +
        choices.map((c) => option(c.id, catalogName(c), x.id)).join(''),
    )}
      ${field('qty', 'Quantité', x.qty || 1, 'number', 'min="1" max="50" required')}${button('remove', 'Retirer')}</div>`;
    const f = form(
      m ? 'Modifier le modèle' : 'Créer un modèle',
      field('label', 'Nom du modèle', m?.name, 'text', 'required maxlength="100"', true) +
        `<p class="span">50 appareils maximum. Ne saisissez aucune information sur un client dans le modèle. Vérifiez les références actuelles du catalogue.</p>
      <div class="span bu-models">${(m?.lines || [{}]).map(line).join('')}</div>${button('add', 'Ajouter une référence')}`,
      'Enregistrer le modèle',
      (v) => {
        const lines = [...f.querySelectorAll('.bu-model')].map((row) => {
          const x = byId('catalog', row.querySelector('select').value);
          return { id: x.id, version: x.version, qty: Number(row.querySelector('[name=qty]').value) };
        });
        return change('modele', { id: m?.id, version: m?.version, name: v.label, lines }, () =>
          open('modeles'),
        );
      },
      () => open('modeles'),
    );
    const list = f.querySelector('.bu-models');
    f.onclick = (e) => {
      const cmd = e.target.closest('[data-bu]')?.dataset.bu;
      if (cmd === 'add' && list.children.length < 50) {
        list.insertAdjacentHTML('beforeend', line());
        list.lastElementChild.querySelector('select').focus();
        editing = true;
      }
      if (cmd === 'remove' && list.children.length > 1) {
        e.target.closest('.bu-model').remove();
        editing = true;
      }
    };
  }
  function install(m) {
    const jobs = visits().filter(
      (j) => j.type === 'Installation' && j.status === 'active' && j.date <= now(),
    );
    if (!jobs.length) throw Error('Démarrez une intervention de type Installation avant la pose.');
    const rows = m.lines.flatMap((x) => Array(x.qty).fill(x.id));
    const device = (id, i) => `<h3 class="span">${i + 1} · ${esc(catalogName(byId('catalog', id)))}</h3>
      ${field('serial' + i, 'Numéro de série', '', 'text', 'required maxlength="180" autocomplete="off"')}
      ${field('place' + i, 'Emplacement', '', 'text', 'required maxlength="350"')}`;
    form(
      'Installer · ' + m.name,
      select(
        'job',
        'Installation en cours',
        option('', 'Choisir le site') +
          jobs
            .map((j) =>
              option(
                j.id,
                [customer(j).name, format(j.date), j.time, worker(j)?.name].filter(Boolean).join(' · '),
              ),
            )
            .join(''),
        true,
      ) + rows.map(device).join(''),
      'Ajouter à l’installation',
      (v) => {
        const devices = rows.map((catalogId, i) => ({
          catalogId,
          serial: v['serial' + i],
          location: v['place' + i],
        }));
        const job = jobs.find((j) => j.id === v.job);
        return change(
          'installer',
          { id: m.id, version: m.version, jobId: job.id, jobVersion: job.version, devices },
          () => {
            toast('Installation mise à jour.');
            return action('job:' + job.id);
          },
        );
      },
      () => open('modeles'),
    );
  }
  async function open(tab = 'resume') {
    if (!enabled()) return;
    if (tab === 'resume') {
      const root = sheet('Résumé du jour', summary());
      return bind(root.querySelector('.bu-home'));
    }
    if (tab === 'planning') return planning();
    if (tab === 'attente' || tab === 'retard') return waitingList(tab);
    const views = { factures: billing, marges: margins, commandes: orders, modeles: modelViews };
    if (!Object.prototype.hasOwnProperty.call(views, tab)) return;
    const owner = db.me.id;
    try {
      const data = await api(tab);
      if (enabled() && db.me.id === owner) views[tab](data);
    } catch (err) {
      failure(err);
    }
  }
  return { render: renderHome, bind, open };
})();
