// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Stocks = (() => {
  const families = { pile: 'Pile', batterie: 'Batterie', piece: 'Pièce ou appareil' };
  const motions = {
    entree: 'Entrée au dépôt',
    sortie: 'Sortie du dépôt',
    transfert: 'Dépôt vers véhicule',
    retour: 'Véhicule vers dépôt',
    chargement: 'Chargement',
    consommation: 'Utilisation en visite',
    restitution: 'Restitution du véhicule',
  };
  const name = (id) => byId('users', id)?.name || '';
  const label = (item) => families[item.kind] + ' · ' + item.ref;
  const tag = (text, bad) => badge(text, bad ? 'amber' : 'green');
  const cost = (value) => (value == null ? 'Non renseigné' : money(value / 100));
  const number = (key, name, value = 0, limit = 99999) =>
    field(key, name, value, 'number', `required min="0" max="${limit}" step="1" inputmode="numeric"`);
  const button = (id, text, main = false) =>
    `<button class="btn${main ? ' primary' : ''}" type="button" id="st-${id}">${esc(text)}</button>`;
  const submit = (text) =>
    db.suspended ? '' : `<button type="submit" class="btn primary">${esc(text)}</button>`;
  const emptyState = (text) => `<p class="st-note">${esc(text)}</p>`;
  function jobName(j) {
    return [j.time, j.type, customer(byId('jobs', j.id) || {})?.name].filter(Boolean).join(' · ');
  }
  function inventory(data) {
    const shortages = data.items.filter((item) => item.free <= item.minDepot);
    return `<div class="st-bar"><h3>Stock disponible</h3>${db.suspended ? '' : button('add', 'Ajouter une référence', true)}</div>
  ${
    !data.items.length
      ? emptyState(
          'Ajoutez les références des piles, batteries et appareils, puis enregistrez une entrée au dépôt.',
        )
      : `
  <p>${tag(`${shortages.length} alerte(s) dépôt`, shortages.length)}
  ${tag(`${data.alerts.length} alerte(s) véhicules`, data.alerts.length)}</p>
  ${shortages.length ? `<p class="st-warn">À réapprovisionner · ${shortages.map((i) => join(i.ref, `${i.free} disponible(s)`)).join(' / ')}</p>` : ''}
  ${data.alerts.length ? `<details><summary>Stocks bas des véhicules</summary>${data.alerts.map((a) => `<p>${join(name(a.userId), data.items.find((i) => i.id === a.itemId)?.ref, `${a.qty} en véhicule`)}</p>`).join('')}</details>` : ''}
  <label class="field"><span>Rechercher une référence ou un fournisseur</span><input id="st-search" type="search"></label>
  ${data.items
    .map(
      (
        row,
        i,
      ) => `<article class="st-row" data-st-filter="${esc([row.ref, row.supplier, row.supplierRef].join(' ').toLowerCase())}">
   <div><b>${esc(label(row))}</b>
   <small>${join(row.supplier || 'Fournisseur à renseigner', row.supplierRef, row.warranty ? `Garantie ${row.warranty} mois` : '')}</small>
   <small>Achat HT · ${cost(row.cost)} / Vente HT · ${cost(row.sale)}</small></div>
   <div>${tag(`${row.free} disponible(s)`, row.free <= row.minDepot)}
   <small>${row.depot} au dépôt · ${row.reserved} réservé(s) · ${row.van} en véhicule</small></div>
   ${db.suspended ? '' : `<button type="button" class="btn slim" data-st-edit="${i}">Modifier</button>`}</article>`,
    )
    .join('')}`
  }`;
  }
  function reference(item = {}) {
    const options = Object.entries(families)
      .map(([v, n]) => option(v, n, item.kind))
      .join('');
    const price = (k, title) =>
      field(
        k,
        title,
        item[k] == null ? '' : item[k] / 100,
        'number',
        'min="0" max="1000000" step="0.01" inputmode="decimal"',
      );
    return `<h3>${item.id ? 'Modifier une référence' : 'Nouvelle référence'}</h3>
   <p>Pour une pièce ou un appareil, utilisez la référence du modèle du catalogue. Pour une pile ou une batterie, utilisez la référence d’alimentation de la fiche.</p>
   <form id="st-reference"><div class="st-grid">
   ${select('kind', 'Famille', options, false, !!item.id)}
   ${field('ref', 'Référence', item.ref, 'text', 'required maxlength="180"' + (item.id ? ' readonly' : ''))}
   ${field('supplier', 'Fournisseur', item.supplier, 'text', 'maxlength="180"')}
   ${field('supplierRef', 'Code fournisseur', item.supplierRef, 'text', 'maxlength="180"')}
   ${price('cost', 'Prix d’achat unitaire HT (€)')}${price('sale', 'Prix de vente unitaire HT (€)')}
   ${number('warranty', 'Garantie en mois', item.warranty, 600)}
   ${number('minDepot', 'Alerte dépôt dès', item.minDepot)}
   ${number('minVan', 'Alerte par véhicule (0 pour désactiver)', item.minVan)}</div>
   <p>Laissez les prix vides si vous ne les connaissez pas. Un prix à zéro indique une pièce gratuite.</p>
   <div class="actions">${button('cancel', 'Annuler')}${submit('Enregistrer la référence')}</div></form>`;
  }
  const choices = (items, selected) =>
    select(
      'itemId',
      'Référence',
      items
        .map((i) =>
          option(i.id, `${label(i)} · ${i.free} disponible(s) au dépôt · ${i.van} en véhicule`, selected),
        )
        .join(''),
      true,
    );
  function transfers(data, last) {
    return `${
      data.items.length && !db.suspended
        ? `
  <h3>Mouvement de stock</h3>
  <form id="st-move"><div class="st-grid">
  ${choices(data.items, last)}
  ${select('action', 'Mouvement', ['entree', 'sortie', 'transfert', 'retour'].map((a) => option(a, motions[a])).join(''))}
  ${field('qty', 'Quantité', 1, 'number', 'required min="1" max="99999" step="1" inputmode="numeric"')}</div>
  <p>Les transferts et retours concernent le véhicule sélectionné. Une sortie quitte définitivement le stock.</p>
  ${submit('Valider le mouvement')}</form>`
        : emptyState('Aucune opération manuelle disponible.')
    }
  <h3>Derniers mouvements</h3>${
    data.movements
      .map(
        (m) => `<div class="st-row"><div>
  <b>${join(motions[m.action], data.items.find((i) => i.id === m.itemId)?.ref)}</b>
  <small>${join(new Date(m.at).toLocaleString('fr-FR'), name(m.source || m.destination))}</small></div><b>× ${m.qty}</b></div>`,
      )
      .join('') || emptyState('Aucun mouvement enregistré.')
  }`;
  }
  function reserves(data) {
    const held = data.reservations
      .map(
        (h) =>
          `<div class="st-row"><b>${join(jobName(data.jobs.find((j) => j.id === h.jobId)), data.items.find((i) => i.id === h.itemId)?.ref)}</b><b>× ${h.qty}</b></div>`,
      )
      .join('');
    return `<h3>Réserver au dépôt</h3>${
      !data.jobs.length
        ? emptyState('Aucune visite ouverte pour ce véhicule à cette date.')
        : !data.items.length
          ? emptyState('Ajoutez une référence au stock.')
          : db.suspended
            ? ''
            : `
  <p>La quantité remplace la réservation de cette référence pour la visite. Saisissez zéro pour la libérer.</p>
  <form id="st-reserve"><div class="st-grid">
   ${choices(data.items)}
   ${select('jobId', 'Intervention', data.jobs.map((j) => option(j.id, jobName(j))).join(''))}
   ${number('qty', 'Quantité réservée', 1)}
   </div>${submit('Enregistrer la réservation')}</form>`
    }
  ${held ? `<h3>Réservations de la tournée</h3>${held}` : ''}`;
  }
  function route(data) {
    const me = data.userId === db.me.id;
    const tracked = data.list.some((row) => row.itemId);
    const allow = me && tracked && !db.suspended;
    const previous = data.confirmed;
    const summary = previous
      ? `<section class="st-card"><h3>Chargement confirmé</h3>
   <small>Dernière confirmation le ${esc(new Date(previous.at).toLocaleString('fr-FR'))}</small>
   ${previous.lines
     .map(
       (r) => `<div class="st-row"><div><b>${esc(label(r))}</b>
    <small>${r.taken} pris · ${r.after} en véhicule pour ${r.target} prévu(s)</small></div>
    ${tag(r.delta ? `Écart ${r.delta > 0 ? '+' : ''}${r.delta}` : 'Complet', r.delta !== 0)}</div>`,
     )
     .join('')}</section>`
      : '';
    const vehicle = data.vehicle.length
      ? `<details><summary>Contenu du véhicule</summary>${data.vehicle.map((r) => `<p>${esc(label(r))} · ${r.qty}${r.qty < 0 ? ' · à régulariser' : ''}</p>`).join('')}</details>`
      : emptyState('Véhicule sans stock enregistré.');
    return `${summary}${vehicle}<h3>${many(data.jobs.length, 'visite')} à préparer</h3>
   ${
     !data.list.length
       ? emptyState('Aucune alimentation à prévoir ou référence réservée pour ces visites.')
       : `<p>Les besoins regroupent les réservations et les alimentations arrivées à échéance ou sans date fiable. Vérifiez les quantités avant le départ.</p>
   <form id="st-confirm">${data.list
     .map(
       (row, i) => `<article class="st-line">
   <div class="st-row"><div><b>${esc(label(row))}</b>
   <small>${row.target} prévu(s) · ${row.carried} en véhicule${row.reserved ? ` · ${row.reserved} réservé(s)` : ''}</small>
   ${row.itemId ? `${row.short ? tag(`${row.short} manquant(s) au dépôt`, true) : ''}` : tag('Référence non suivie', true)}</div>
   ${row.itemId ? (allow ? `<label class="field"><span>À prendre</span><input type="number" data-st-take="${i}" inputmode="numeric" step="1" min="0" max="${row.max}" value="${row.take}" required></label>` : `<b>${row.take} à prendre</b>`) : ''}</div>
   ${row.details.length ? `<details><summary>Voir les besoins</summary>${row.details.map((d) => `<small>${join(jobName(data.jobs.find((j) => j.id === d.jobId)), d.device, d.location, `× ${d.qty}`, d.due ? 'Échéance ' + format(d.due) : 'Date à vérifier')}</small>`).join('')}</details>` : ''}
   </article>`,
     )
     .join('')}
   ${
     allow
       ? `<p>La confirmation transfère les quantités saisies du dépôt au véhicule et libère les réservations de la tournée. Les écarts resteront visibles.</p>
   ${submit(previous ? 'Confirmer le complément' : 'Confirmer mon chargement')}`
       : !me
         ? emptyState('La confirmation revient au conducteur du véhicule.')
         : ''
   }</form>`
   }`;
  }
  function open() {
    let current = admin ? 'inventory' : 'route',
      userId = db.me.id,
      date = now(),
      data,
      selected,
      editingItem,
      seq = 0;
    const tabs = admin
      ? { inventory: 'Dépôt', transfers: 'Mouvements', reserves: 'Réservations', route: 'Chargement' }
      : { route: 'Chargement' };
    show(admin ? 'Stocks et chargement' : 'Mon chargement', '<div id="st-root"></div>', null, 'wide');
    const root = $('#st-root');
    const valid = () => root.isConnected && db?.me;
    const loadView = async () => {
      const requestId = ++seq;
      editingItem = null;
      root.innerHTML = '<p>Chargement…</p>';
      try {
        const fresh = await request(`stocks/state/${userId}/${date}`);
        if (!valid() || seq !== requestId) return;
        data = fresh;
        draw();
      } catch (e) {
        if (valid() && seq === requestId) {
          root.innerHTML = '';
          failure(e);
        }
      }
    };
    function draw() {
      const nav = Object.entries(tabs)
        .map(
          ([id, title]) =>
            `<button type="button" class="btn slim ${current === id ? 'primary' : ''}" data-st-tab="${id}" aria-pressed="${current === id}">${esc(title)}</button>`,
        )
        .join('');
      const page = editingItem
        ? reference(editingItem)
        : current === 'inventory'
          ? inventory(data)
          : current === 'transfers'
            ? transfers(data, selected)
            : current === 'reserves'
              ? reserves(data)
              : route(data);
      root.innerHTML = `${
        editingItem
          ? ''
          : `<div class="st-grid" id="st-filters">
    ${
      admin
        ? select(
            'userId',
            'Véhicule de',
            db.users
              .filter((u) => u.active)
              .map((u) => option(u.id, u.name, userId))
              .join(''),
          )
        : ''
    }
    ${field('date', 'Jour de la tournée', date, 'date', 'required')}</div>
    ${admin ? `<nav class="st-bar" aria-label="Gestion des stocks">${nav}</nav>` : ''}`
      }
    <p class="error" role="alert"></p>${page}`;
      const filters = $('#st-filters');
      if (filters)
        filters.onchange = () => {
          const day = filters.querySelector('[name=date]').value;
          if (!day) return;
          date = day;
          if (admin) userId = filters.querySelector('[name=userId]').value;
          loadView();
        };
      for (const el of root.querySelectorAll('[data-st-tab]'))
        el.onclick = () => {
          current = el.dataset.stTab;
          draw();
        };
      const search = $('#st-search');
      if (search)
        search.oninput = () => {
          for (const row of root.querySelectorAll('[data-st-filter]'))
            row.hidden = !row.dataset.stFilter.includes(search.value.trim().toLowerCase());
        };
      if ($('#st-add'))
        $('#st-add').onclick = () => {
          editingItem = {};
          draw();
        };
      for (const el of root.querySelectorAll('[data-st-edit]'))
        el.onclick = () => {
          editingItem = data.items[el.dataset.stEdit];
          draw();
        };
      if ($('#st-cancel'))
        $('#st-cancel').onclick = () => {
          editingItem = null;
          draw();
        };
      const form = root.querySelector('form');
      if (!form) return;
      const f = form.elements;
      if (form.id === 'st-reserve') {
        const held = () => {
          f.qty.value =
            data.reservations.find((r) => r.jobId === f.jobId.value && r.itemId === f.itemId.value)?.qty || 1;
        };
        f.itemId.onchange = held;
        f.jobId.onchange = held;
        held();
      }
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (db.suspended || !valid()) return;
        const command = form.id.slice(3);
        const body = { userId, date, version: data.version };
        const price = (k) => (f[k].value === '' ? null : Math.round(Number(f[k].value) * 100));
        if (command === 'reference') {
          Object.assign(body, {
            id: editingItem.id,
            kind: f.kind.value,
            ref: f.ref.value,
            supplier: f.supplier.value,
            supplierRef: f.supplierRef.value,
            cost: price('cost'),
            sale: price('sale'),
            warranty: +f.warranty.value,
            minDepot: +f.minDepot.value,
            minVan: +f.minVan.value,
          });
        } else if (command === 'confirm') {
          body.lines = [...form.querySelectorAll('[data-st-take]')].map((el) => ({
            itemId: data.list[el.dataset.stTake].itemId,
            qty: +el.value,
          }));
        } else {
          body.itemId = f.itemId.value;
          body.qty = +f.qty.value;
          if (command === 'move') body.action = f.namedItem('action').value;
          else body.jobId = f.jobId.value;
        }
        const save = form.querySelector('button[type=submit]');
        if (!save || save.disabled) return;
        save.disabled = true;
        try {
          const result = await request('stocks/' + command, body);
          if (!valid() || !form.isConnected) return;
          if (command === 'reference' || command === 'move') selected = body.itemId || result.id;
          editing = false;
          toast(command === 'confirm' ? 'Chargement confirmé' : 'Stock mis à jour');
          await loadView();
        } catch (error) {
          if (valid() && form.isConnected) failure(error);
        } finally {
          save.disabled = false;
        }
      };
    }
    loadView();
  }
  return { open };
})();
