// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Facturation = (() => {
  const euros = (c) => money(c / 100);
  const button = (key, title, id = '', primary = false) =>
    `<button type="button" class="btn slim${primary ? ' primary' : ''}" data-bill="${key}" data-id="${esc(id)}">${esc(title)}</button>`;
  const api = (action, data) => request('facturation/' + action, data);
  const form = (title, body, label, save, back = open) => {
    show(
      title,
      `<form class="metier-form" id="bill-form">${body}${errorBox}<div class="actions">${btn('close', 'Retour')}${submit(label)}</div></form>`,
      back,
      'wide',
    );
    onSubmit($('#bill-form'), save);
    return $('#bill-form');
  };
  const txt = (key, label, value, limit = 180, required = false) =>
    field(
      key,
      label,
      value,
      limit > 180 ? 'area' : 'text',
      `maxlength="${limit}"${required ? ' required' : ''}`,
      limit > 180,
    );
  function issuer(state) {
    const s = state.seller || {};
    form(
      'Émetteur des factures',
      txt('name', 'Raison sociale', s.name, 180, true) +
        txt('registration', 'SIRET (14 chiffres)', s.registration, 24, true) +
        txt('address', 'Adresse complète', s.address, 350, true) +
        txt('vat', 'TVA intracommunautaire', s.vat, 50) +
        (state.initial
          ? field(
              'first',
              'Premier numéro de la série',
              state.next,
              'number',
              'min="1" max="999999999" required',
            )
          : `<p>Prochain numéro de série ${state.next}</p>`) +
        txt('legal', 'Mentions de l’entreprise (forme, capital, immatriculation…)', s.legal, 380, true) +
        txt('terms', 'Règlement, escompte et pénalités de retard', s.terms || state.terms, 700, true) +
        `<small class="span">Mention ajoutée automatiquement sur les factures des clients professionnels, jamais sur celles des particuliers : « ${esc(state.recovery)} » Ne la recopiez pas dans ce texte.</small>` +
        '<small class="span">Faites vérifier les mentions et la numérotation avant toute émission. Aucun renseignement bancaire confidentiel.</small>',
      'Enregistrer',
      async (b) => {
        await api('seller', { ...b, previous: state.previous, first: b.first ? Number(b.first) : undefined });
        await open();
      },
    );
  }
  function row(r = {}) {
    return `<div class="bill-line">${txt('label', 'Désignation', r.label, 220, true)}${select('unit', 'Unité', ['unité', 'forfait', 'km', 'minutes'].map((u) => option(u, u === 'minutes' ? 'Minutes (tarif / h)' : u, r.unit)).join(''))}
 ${field('qty', 'Quantité', r.qty ?? 1, 'number', 'min="0.001" max="100000" required step="0.001"')}
 ${field('price', 'Prix HT (€)', r.price, 'number', 'min="0" max="1000000" required step="0.01"')}
 ${field('discount', 'Remise (%)', r.discount ?? 0, 'number', 'min="0" max="100" step="0.01" required')}
 ${field('vat', 'TVA (%)', r.vat, 'number', 'min="0" max="100" step="0.01" required')}${button('remove', 'Retirer')}</div>`;
  }
  const readLines = (f) =>
    [...f.querySelectorAll('.bill-line')].map((line) =>
      Object.fromEntries(
        [...line.querySelectorAll('[name]')].map((e) => [
          e.name,
          e.type === 'number' ? Number(e.value) : e.value,
        ]),
      ),
    );
  const kindOf = (consumer) => (consumer === true ? 'particulier' : consumer === false ? 'pro' : '');
  // Reprend le type du client choisi lors de sa dernière facture.
  const lastKind = (state, siteId) => {
    const customerId = byId('clients', siteId)?.customerId;
    const last = state.bills.find(
      (d) => !d.original && d.customerId === customerId && typeof d.buyer.consumer === 'boolean',
    );
    return kindOf(last && last.buyer.consumer);
  };
  function create(state, b = {}) {
    const sites = db.clients.filter((c) => !c.archivedOn);
    const kind = b.consumer === undefined ? lastKind(state, b.clientId) : kindOf(b.consumer);
    const origin = b.job ? 'job/' + b.job : b.quote ? 'quote/' + b.quote : 'free';
    const f = form(
      'Préparer une facture',
      select(
        'clientId',
        'Site',
        option('', 'Choisir un site') +
          sites
            .map((c) =>
              option(
                c.id,
                [byId('customers', c.customerId)?.name, c.name, c.city].filter(Boolean).join(' · '),
                b.clientId,
              ),
            )
            .join(''),
        true,
      ) +
        select(
          'buyerType',
          'Type de client',
          option('', 'Choisir') +
            option('pro', 'Professionnel (entreprise, association, administration)', kind) +
            option('particulier', 'Particulier', kind),
          true,
        ) +
        '<small class="span">L’indemnité forfaitaire de recouvrement figure seulement sur les factures des clients professionnels.</small>' +
        select('origin', 'Origine', option('free', 'Saisie libre'), true) +
        field(
          'delivery',
          'Date de prestation',
          b.delivery || state.date,
          'date',
          `max="${state.date}" required`,
        ) +
        field('due', 'Échéance', b.due || shift(state.date, 30), 'date', `min="${state.date}" required`) +
        txt('address', 'Adresse de facturation à vérifier', b.address, 350, true) +
        txt('registration', 'Identifiant client', b.registration, 80) +
        txt('vatBuyer', 'TVA client', b.vat, 50) +
        txt('order', 'Référence de commande', b.order, 100) +
        (b.stage
          ? `<p class="span">${join(b.stage.mode, b.stage.name, b.stage.approval)} · Le serveur déduit les pièces émises pour ce lot au moment de l’aperçu.</p>`
          : '') +
        `<section class="span" ${b.stage ? 'hidden' : ''}><h3>Prestations et matériel</h3><small>Pour une durée en minutes, saisissez le prix d’une heure. Indiquez le taux de TVA applicable sur chaque ligne.</small>
 <div id="bill-lines">${(b.lines || [{}]).map(row).join('')}</div>${button('add', 'Ajouter une ligne')}</section>` +
        txt('exemption', 'Mention à faire figurer si TVA à zéro', b.exemption, 240) +
        txt('note', 'Complément sur la facture', b.note, 500),
      'Vérifier la facture',
      async (raw) => {
        const {
          clientId,
          buyerType,
          origin,
          address,
          registration,
          vatBuyer,
          order,
          delivery,
          due,
          exemption,
          note,
        } = raw;
        const [type, id] = (b.stage ? 'free' : origin).split('/');
        const input = {
          clientId: b.stage ? b.clientId : clientId,
          consumer: buyerType ? buyerType === 'particulier' : undefined,
          address,
          registration,
          vat: vatBuyer,
          order,
          delivery,
          due,
          exemption,
          note,
          ...(b.stage ? { stage: b.stage } : { lines: readLines(f) }),
        };
        if (type === 'job' || type === 'quote') input[type] = id;
        await preview(input, () => create(state, input));
      },
    );
    const e = f.elements,
      lines = $('#bill-lines');
    function sync() {
      for (const line of lines.children) {
        const timed = line.querySelector('[name=unit]').value === 'minutes';
        line.querySelector('[name=price]').previousElementSibling.textContent = timed
          ? 'Tarif HT (€/h) *'
          : 'Prix HT (€) *';
        const qty = line.querySelector('[name=qty]');
        qty.step = qty.min = timed ? '1' : '0.001';
        line.querySelector('[data-bill=remove]').disabled = lines.children.length === 1;
      }
      f.querySelector('[data-bill=add]').disabled = lines.children.length >= 60;
    }
    const init = (selected) => {
      const site = e.clientId.value;
      const used = new Set(state.bills.filter((d) => !d.credit).map((d) => d.reference));
      for (const d of state.bills)
        if (d.quotedVisit && !d.original && !d.credit) used.add('visite/' + d.quotedVisit);
      e.origin.innerHTML =
        option('free', 'Saisie libre') +
        db.jobs
          .filter(
            (j) =>
              !j.formerOwner &&
              j.clientId === site &&
              j.status === 'done' &&
              !used.has('visite/' + j.id) &&
              !state.quotes.some((q) => q.visitId === j.id),
          )
          .map((j) => option('job/' + j.id, `${j.type} du ${format(j.date)} · ${j.id.slice(0, 8)}`, selected))
          .join('') +
        state.quotes
          .filter(
            (q) =>
              q.clientId === site &&
              !used.has('devis/' + q.id) &&
              (!q.lines ||
                db.jobs.some(
                  (j) => j.id === q.visitId && !j.formerOwner && j.clientId === site && j.status === 'done',
                )),
          )
          .map((q) => option('quote/' + q.id, `Devis ${q.number} · ${money(q.amount)} HT`, selected))
          .join('');
    };
    init(origin);
    if (b.stage) {
      e.origin.disabled = e.clientId.disabled = true;
      lines.querySelectorAll('input,textarea,select').forEach((el) => (el.disabled = true));
      return;
    }
    e.clientId.onchange = () => {
      const c = byId('clients', e.clientId.value);
      e.address.value = c ? [c.address, c.zip, c.city].filter(Boolean).join(' ') : '';
      e.registration.value = e.vatBuyer.value = e.order.value = e.note.value = e.exemption.value = '';
      e.delivery.value = state.date;
      e.due.value = shift(state.date, 30);
      e.buyerType.value = lastKind(state, e.clientId.value);
      init('free');
      lines.innerHTML = row();
      sync();
    };
    e.origin.onchange = () => {
      const [type, id] = e.origin.value.split('/');
      const j = type === 'job' && byId('jobs', id),
        q = type === 'quote' && state.quotes.find((d) => d.id === id);
      if (q?.lines) {
        e.delivery.value = byId('jobs', q.visitId)?.date || state.date;
        lines.innerHTML = q.lines.map(row).join('');
        sync();
        return;
      }
      e.delivery.value = j ? j.date : state.date;
      const timed = j?.timer?.billedMinutes > 0 && j.hourlyRate > 0;
      lines.innerHTML = row(
        q
          ? { unit: 'forfait', label: q.description.slice(0, 220), price: q.amount }
          : j
            ? {
                unit: timed ? 'minutes' : 'forfait',
                label: j.type,
                qty: timed ? j.timer.billedMinutes : 1,
                price: timed ? j.hourlyRate : '',
              }
            : {},
      );
      sync();
    };
    if (b.prefillVisit && db.simplicite && e.origin.value === origin) e.origin.onchange();
    lines.onchange = sync;
    f.onclick = (event) => {
      const key = event.target.closest('[data-bill]')?.dataset.bill;
      if (key === 'add' && lines.children.length < 60) lines.insertAdjacentHTML('beforeend', row());
      if (key === 'remove' && lines.children.length > 1) event.target.closest('.bill-line').remove();
      if (key) sync();
    };
    sync();
  }
  function documentHtml(d) {
    return `<article class="bill-preview span">${d.demo ? '<small>DÉMONSTRATION · SANS VALEUR COMMERCIALE</small>' : ''}
 <header><h3>${d.original ? 'Avoir' : 'Facture'} ${esc(d.number)}</h3><strong>${format(d.date)}</strong></header>
 <p>${join(d.seller.name, d.seller.address, d.seller.registration, d.seller.vat)}<br>${esc(d.seller.legal)}</p>
 <p><b>${esc(d.buyer.name)}</b>${d.buyer.consumer ? ' · Particulier' : ''}<br>${join(d.buyer.address, d.buyer.registration, d.buyer.vat)}</p>
 <p>${join(d.site, d.origin, d.order, d.originalNumber, d.reason)}</p>
 <p>Prestation du ${format(d.delivery)} · Échéance du ${format(d.due)}</p>
 ${d.lines.map((l) => `<div><span>${esc(l.label)}<small>${l.qty} ${esc(l.unit)} · ${euros(l.price)}${l.unit === 'minutes' ? '/h' : ''} HT · Remise ${l.rebate / 100} % · TVA ${l.rate / 100} %</small></span><b>${euros(l.net)}</b></div>`).join('')}
 <div>Total HT<b>${euros(d.net)}</b></div>
 ${d.taxes.map((t) => `<div>TVA ${t.rate / 100} % sur ${euros(t.net)}<b>${euros(t.tax)}</b></div>`).join('')}
 <footer>Total TTC<strong>${euros(d.total)}</strong></footer>
 <p>${join(d.exemption, d.note, d.seller.terms, d.recovery)}</p></article>`;
  }
  async function preview(input, back) {
    const { id, stamp, doc } = await api('preview', input);
    form(
      'Vérifier avant émission',
      documentHtml(doc) +
        '<label class="checkbox span"><input type="checkbox" required> Je confirme l’émission définitive du document. La correction d’une facture passe par un avoir.</label>',
      doc.original ? 'Émettre l’avoir' : 'Émettre la facture',
      async () => {
        await api('issue', { id, stamp, input, confirm: true });
        await open();
      },
      back,
    );
  }
  function payment(d, today) {
    const label = d.balance < 0 ? 'Remboursement' : 'Règlement';
    form(
      label + ' · ' + d.number,
      field(
        'amount',
        'Montant (€)',
        Math.abs(d.balance) / 100,
        'number',
        `required min="0.01" step="0.01" max="${Math.abs(d.balance) / 100}"`,
      ) +
        field('date', 'Date', today, 'date', `min="${d.date}" max="${today}" required`) +
        select(
          'method',
          'Mode',
          ['Virement', 'Carte', 'Chèque', 'Espèces', 'Autre'].map((u) => option(u, u)).join(''),
        ) +
        txt('ref', 'Référence interne', undefined, 100),
      'Enregistrer',
      async (b) => {
        await api('payment', { ...b, id: d.id, balance: d.balance, amount: Number(b.amount) });
        await open();
      },
    );
  }
  function milestone(state, previous) {
    const sites = db.clients.filter((c) => !c.archivedOn && (!previous || c.id === previous.clientId));
    const st = previous?.stage;
    const f = form(
      'Facturer un lot de chantier',
      select('site', 'Site', sites.map((c) => option(c.id, c.name)).join('')) +
        select(
          'projectId',
          'Chantier accepté',
          option('-', 'Lot indépendant') +
            (state.projects || [])
              .filter((p) => !st || p.id === st.projectId)
              .map((p) =>
                option(
                  p.id,
                  [byId('clients', p.clientId)?.name, p.title, euros(p.net)].join(' · '),
                  st?.projectId,
                ),
              )
              .join(''),
        ) +
        select(
          'mode',
          'Pièce',
          ['Acompte', 'Situation', 'Solde'].map((k) => option(k, k, st ? 'Situation' : 'Acompte')).join(''),
        ) +
        txt('lot', 'Référence unique du chantier et lot', st?.name, 80, true) +
        txt('approval', 'Accord de cette étape', undefined, 90, true) +
        field(
          'budget',
          'Prix total convenu du lot HT (€)',
          st ? st.budget / 100 : '',
          'number',
          'required min="0.01" max="1000000" step="0.01"',
        ) +
        field(
          'rate',
          'TVA du lot (%)',
          st ? st.rate / 100 : '',
          'number',
          'required min="0" max="100" step="0.01"',
        ) +
        field(
          'progress',
          'Montant cumulé validé HT (€)',
          undefined,
          'number',
          'min="0.01" max="1000000" step="0.01"',
        ) +
        '<p class="span">Un seul taux par lot. Inclure les acomptes précédents dans le cumul. Pour le solde, le total convenu sera repris. Évitez les documents déjà facturés séparément.</p>',
      'Préparer la facture',
      (raw) => {
        const site = byId('clients', raw.site);
        const stage = {
          projectId: st ? st.projectId : raw.projectId === '-' ? '' : raw.projectId,
          name: raw.lot,
          mode: raw.mode,
          approval: raw.approval,
          budget: Number(raw.budget),
          vat: Number(raw.rate),
          progress: Number(raw.progress),
        };
        create(state, {
          clientId: site.id,
          address: [site.address, site.zip, site.city].filter(Boolean).join(' '),
          stage,
        });
      },
    );
    f.elements.projectId.onchange = () => {
      const p = state.projects?.find((o) => o.id === f.elements.projectId.value);
      if (p) {
        f.elements.site.value = p.clientId;
        f.elements.budget.value = p.net / 100;
      }
    };
    if (st) {
      f.elements.projectId.disabled = true;
      for (const key of ['lot', 'budget', 'rate']) f.elements[key].readOnly = true;
    }
    f.elements.mode.onchange = () => {
      f.elements.progress.disabled = f.elements.mode.value === 'Solde';
      f.elements.progress.required = !f.elements.progress.disabled;
    };
    f.elements.mode.onchange();
  }
  function adjust(d) {
    form(
      'Correction partielle · ' + d.number,
      '<p class="span">Indiquez les quantités à créditer. Les lignes vides ou à zéro seront conservées.</p>' +
        d.lines
          .map((l, i) => {
            const max = d.remaining ? d.remaining[i] : l.qty;
            return max
              ? field(
                  'q' + i,
                  l.label + ' · reste ' + max + ' ' + l.unit,
                  0,
                  'number',
                  'min="0" max="' + max + '" step="' + (l.unit === 'minutes' ? '1' : '0.001') + '"',
                )
              : '';
          })
          .join('') +
        txt('reason', 'Motif de la correction', '', 350, true),
      'Vérifier l’avoir',
      (b) =>
        preview(
          {
            original: d.id,
            reason: b.reason,
            corrections: d.lines
              .map((l, index) => ({ index, qty: Number(b['q' + index] || 0) }))
              .filter((l) => l.qty > 0),
          },
          () => adjust(d),
        ),
    );
  }
  function credit(d) {
    form(
      (d.remaining ? 'Créditer le reliquat · ' : 'Avoir intégral · ') + d.number,
      `<p class="span">L’avoir annule le reliquat de la facture. Le partage de la facture sera retiré. Si une somme a déjà été encaissée, le solde à rembourser sera indiqué.</p>` +
        txt('reason', 'Motif de l’annulation', '', 350, true),
      'Vérifier l’avoir',
      (b) => preview({ original: d.id, reason: b.reason }, () => credit(d)),
    );
  }
  function card(d, today) {
    const balance = d.balance < 0 ? 'À rembourser' : d.due < today ? 'En retard' : 'À régler';
    return `<article class="bill-item">
 <header><b>${esc(d.number)} · ${esc(d.buyer.name)}</b><strong>${euros(d.total)} TTC</strong></header>
 <small>${join(format(d.date), d.site, d.originalNumber && 'Avoir sur ' + d.originalNumber, d.credit && 'Annulée par ' + d.credit, d.partialNumbers && 'Corrections ' + d.partialNumbers.join(', '))}</small>
 ${d.original ? '' : `<p>${d.balance ? balance + ' · ' + euros(Math.abs(d.balance)) + ' · échéance du ' + format(d.due) : 'Soldée'}</p>${d.history.map((p) => `<small>${join(format(p.day), euros(p.cents), p.method, p.ref)}</small>`).join('')}`}
 <div class="metier-bar"><a class="btn slim" href="/api/facturation/pdf/${encodeURIComponent(d.id)}" download>PDF</a>
 ${!d.original && d.balance ? button('payment', d.balance > 0 ? 'Règlement' : 'Remboursement', d.id) : ''}
 ${d.credit ? '' : button('share', d.shared ? 'Retirer de l’espace client' : 'Partager au client', d.id)}
 ${!d.credit && !d.original && db.suite ? (d.stage ? (d.stage.mode === 'Solde' ? '' : button('stage', 'Poursuivre le lot', d.id)) : button('adjust', 'Avoir partiel', d.id)) : ''}
${!d.credit && !d.original ? button('credit', 'Établir un avoir', d.id) : ''}</div></article>`;
  }
  async function open() {
    if (!admin) return;
    const state = await api('state');
    if (!admin) return;
    show(
      'Facturation',
      `<section id="billing"><div class="metier-bar">${state.seller ? button('new', 'Nouvelle facture', '', true) : ''}${db.suite && state.seller ? button('stage', 'Acompte ou situation') : ''}${button('seller', state.seller ? 'Émetteur' : 'Configurer l’émetteur', '', !state.seller)}</div>
 <p>${state.seller ? esc(state.seller.name) + ' · Les PDF sont privés jusqu’au partage.' : 'Renseignez votre entreprise et vos conditions de règlement avant la première facture.'}</p>
 ${errorBox}${state.bills.length ? '<input type="search" aria-label="Rechercher une facture" placeholder="Numéro, client, site…">' : ''}
 <div id="bill-list"></div></section>`,
      null,
      'wide',
    );
    const draw = (query = '') =>
      ($('#bill-list').innerHTML =
        state.bills
          .filter((d) => findText([d.site, d.number, d.buyer.name].join(' '), query))
          .map((d) => card(d, state.date))
          .join('') || '<p>Aucune facture à afficher.</p>');
    draw();
    const search = $('#billing input');
    if (search) search.oninput = () => draw(search.value);
    $('#billing').onclick = async (event) => {
      const item = event.target.closest('[data-bill]');
      if (!item) return;
      const { bill: key, id } = item.dataset;
      const d = state.bills.find((o) => o.id === id);
      try {
        if (key === 'seller') issuer(state);
        if (key === 'new') create(state);
        if (key === 'payment') payment(d, state.date);
        if (key === 'credit') credit(d);
        if (key === 'adjust') adjust(d);
        if (key === 'stage') milestone(state, d);
        if (
          key === 'share' &&
          confirm(
            d.shared
              ? 'Retirer ce document de l’espace client ?'
              : `Partager ${d.number} avec tous les accès de ce site ?`,
          )
        ) {
          await api('share', { id, shared: !d.shared });
          await open();
        }
      } catch (e) {
        failure(e);
      }
    };
  }
  async function fromQuote(id) {
    if (!admin || !db.extensions) return;
    const state = await api('state');
    if (!admin) return;
    if (!state.seller) return issuer(state);
    const q = state.quotes.find((d) => d.id === id);
    const site = q && byId('clients', q.clientId),
      visit = q && byId('jobs', q.visitId);
    if (
      !q ||
      !site ||
      !visit ||
      visit.clientId !== site.id ||
      visit.status !== 'done' ||
      visit.formerOwner ||
      state.bills.some((b) => !b.credit && b.reference === 'devis/' + id)
    )
      throw Error('Devis déjà facturé ou visite non clôturée.');
    const buyer = byId('customers', site.customerId);
    const source = buyer?.address ? buyer : site;
    create(state, {
      clientId: site.id,
      quote: q.id,
      delivery: visit.date,
      address: [source.address, source.zip, source.city].filter(Boolean).join(' '),
      lines: q.lines,
    });
  }
  async function fromJob(id) {
    if (!admin || !db.simplicite?.modules.facturation) return;
    const owner = db.me.id;
    const state = await api('state');
    const pending = (await request('bureau/factures')).find((x) => x.jobId === id);
    if (!admin || db.me?.id !== owner) return;
    const visit = byId('jobs', id);
    const site = visit && byId('clients', visit.clientId);
    if (
      !pending ||
      pending.conflict ||
      pending.project ||
      pending.pieces ||
      !site ||
      site.archivedOn ||
      visit.formerOwner ||
      visit.status !== 'done' ||
      visit.clientId !== pending.clientId ||
      state.bills.some(
        (d) => !d.credit && (d.reference === 'visite/' + id || (!d.original && d.quotedVisit === id)),
      )
    )
      throw Error('Vérifiez la visite et les pièces déjà émises avant de facturer.');
    if (!state.seller) return issuer(state);
    const q = state.quotes.find((d) => d.visitId === id);
    if (q) return fromQuote(q.id);
    if (pending.quote) throw Error('Vérifiez le devis lié à cette visite.');
    const buyer = byId('customers', site.customerId);
    const source = buyer?.address ? buyer : site;
    create(state, {
      clientId: site.id,
      job: id,
      prefillVisit: true,
      delivery: visit.date,
      address: [source.address, source.zip, source.city].filter(Boolean).join(' '),
    });
  }
  return { open, fromQuote, fromJob };
})();
