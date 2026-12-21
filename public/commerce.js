// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Commerce = (() => {
  const tabs = [
    ['dossiers', 'Demandes et devis'],
    ['clients', 'Rentabilité'],
    ['previsions', 'Prévisions'],
    ['revisions', 'Révisions'],
    ['export', 'Comptabilité'],
  ];
  const call = (key, body) => request('commerce/' + key, body);
  const euro = (c) => (c == null ? 'À compléter' : money(c / 100));
  const button = (key, title, id = '', primary = false) =>
    `<button type="button" class="btn slim${primary ? ' primary' : ''}" data-cm="${key}" data-ref="${esc(id)}">${esc(title)}</button>`;
  const site = (id) => byId('clients', id)?.name || 'Site indisponible';
  const required = (key, label, value, n = 180) =>
    field(key, label, value, n > 180 ? 'area' : 'text', `maxlength="${n}" required`, n > 180);
  const num = (key, label, v, min = 0, max = 1000000, step = '0.01', mandatory = true) =>
    field(key, label, v, 'number', `min="${min}" max="${max}" step="${step}"${mandatory ? ' required' : ''}`);
  const date = (key, label, value, min, max) =>
    field(key, label, value, 'date', `min="${min}" max="${max}" required`);
  const view = (name, body, back = () => open()) => show(name, body, back, 'wide');
  function form(title, html, cta, save, back) {
    view(
      title,
      `<form id="cm-form" class="metier-form">${html}${errorBox}<div class="actions">${btn('close', 'Retour')}${submit(cta)}</div></form>`,
      back,
    );
    const f = $('#cm-form');
    onSubmit(f, save);
    return f;
  }
  async function refresh(next = 'dossiers') {
    await load();
    if (!admin || !db.extensions) return;
    paint();
    await open(next);
  }
  function line(list, r = {}) {
    return `<div class="cm-line">
 <label class="field cm-whole"><span>Source</span><select name="modelId">${option('', 'Saisie libre') + list.map((m) => option(m.id, m.label, r.modelId)).join('')}</select></label>
 <div class="cm-wide">${required('label', 'Désignation', r.label, 220)}</div>
 ${select('unit', 'Unité', ['unité', 'forfait', 'km', 'minutes'].map((u) => option(u, u === 'minutes' ? 'Minutes (tarif / h)' : u, r.unit)).join(''))}
 ${num('qty', 'Quantité', r.qty ?? 1, 0.001, 100000, '0.001')}
 ${num('price', 'Vente HT (€)', r.price)}${num('cost', 'Coût HT (€)', r.cost ?? '', 0, 1000000, '0.01', false)}
 ${num('discount', 'Remise (%)', r.discount ?? 0, 0, 100)}${num('vat', 'TVA (%)', r.vat, 0, 100)}
 <div class="cm-buttons">${button('remove', 'Retirer')}</div>
 </div>`;
  }
  const readRows = (f) =>
    [...f.querySelectorAll('.cm-line')].map((row) =>
      Object.fromEntries(
        [...row.querySelectorAll('[name]')].map((el) => [
          el.name,
          el.type === 'number' ? (el.value === '' ? null : Number(el.value)) : el.value,
        ]),
      ),
    );
  function quote(data, req, draft = {}) {
    const fixed = !!req;
    const body =
      (fixed
        ? `<div class="span metier-notice"><b>${esc(site(req.clientId))}</b><p>Demande · ${esc(req.subject)}</p><small>La demande reste interne. Rédigez l’objet destiné au client.</small></div>`
        : select(
            'clientId',
            'Site',
            option('', 'Choisir') +
              db.clients
                .map((c) =>
                  option(
                    c.id,
                    [byId('customers', c.customerId)?.name, c.name, c.city].filter(Boolean).join(' · '),
                    draft.clientId,
                  ),
                )
                .join(''),
            true,
          )) +
      required('number', 'Numéro de devis', draft.number, 80) +
      date(
        'validUntil',
        'Valable jusqu’au',
        draft.validUntil || shift(data.today, 30),
        data.today,
        shift(data.today, 366),
      ) +
      required('terms', 'Objet, conditions et limites de la prestation', draft.terms, 1200) +
      `<section class="span"><h3>Prestations et matériel</h3>
 <p>Pour la main-d’œuvre, choisissez les minutes et indiquez les tarifs horaires. Pour le trajet, choisissez les kilomètres et le prix au kilomètre.</p>
 <small>Les coûts restent privés. Si un coût manque, la marge reste à compléter. Vérifiez les prix proposés à partir du dépôt.</small>
 <div id="cm-lines">${(draft.lines || [{}]).map((r) => line(data.catalog, r)).join('')}</div>${button('add', 'Ajouter une ligne')}</section>
 <div class="span">${check('shared', 'Partager ce devis dans l’espace client dès sa création', draft.shared)}</div>`;
    const f = form('Devis détaillé', body, 'Calculer et relire', async (values) => {
      const input = {
        requestId: req?.id,
        updated: req?.updated,
        clientId: req?.clientId || values.clientId,
        number: values.number,
        validUntil: values.validUntil,
        terms: values.terms,
        shared: !!values.shared,
        lines: readRows(f),
      };
      const { doc, stamp } = await call('preview', input);
      const back = () => quote(data, req, input);
      form(
        'Vérifier le devis',
        `<section class="span cm-card"><h3>${join(doc.number, doc.buyer, doc.site)}</h3><p class="preserve">${esc(doc.description)}</p><strong class="metier-note">${euro(doc.total)} TTC</strong></section>
 <div class="metier-notice span"><b>Interne · Marge prévue ${euro(doc.margin)}</b><p>Coût estimé ${euro(doc.cost)}</p></div>
 <label class="checkbox span"><input type="checkbox" required> Je valide ce devis${doc.shared ? ' et son partage avec tous les accès de ce site' : ''}.</label>`,
        doc.shared ? 'Créer et partager' : 'Créer le devis',
        async () => {
          await call('quote', { input, stamp, confirm: true });
          await refresh();
        },
        back,
      );
    });
    const box = f.querySelector('#cm-lines');
    const sync = () => {
      for (const item of box.children) {
        const unit = item.querySelector('[name=unit]').value;
        const qty = item.querySelector('[name=qty]');
        qty.step = qty.min = unit === 'minutes' || item.querySelector('[name=modelId]').value ? '1' : '0.001';
        item.querySelector('[name=price]').previousElementSibling.textContent =
          unit === 'minutes' ? 'Tarif HT (€/h) *' : 'Vente HT (€) *';
        item.querySelector('[name=cost]').previousElementSibling.textContent =
          unit === 'minutes' ? 'Coût HT (€/h)' : 'Coût HT (€)';
        item.querySelector('[data-cm=remove]').disabled = box.children.length < 2;
      }
      f.querySelector('[data-cm=add]').disabled = box.children.length >= 60;
    };
    box.onchange = (event) => {
      const row = event.target.closest('.cm-line');
      if (!row) return;
      if (event.target.name === 'modelId') {
        const source = data.catalog.find((i) => i.id === event.target.value);
        if (source)
          for (const key of ['label', 'unit', 'price', 'cost'])
            row.querySelector(`[name="${key}"]`).value = key === 'unit' ? 'unité' : (source[key] ?? '');
      }
      sync();
    };
    f.onclick = (e) => {
      const b = e.target.closest('[data-cm]');
      if (!b) return;
      if (b.dataset.cm === 'remove' && box.children.length > 1) b.closest('.cm-line').remove();
      if (b.dataset.cm === 'add' && box.children.length < 60)
        box.insertAdjacentHTML('beforeend', line(data.catalog));
      sync();
    };
    sync();
  }
  function schedule(data, q) {
    const c = byId('clients', q.clientId);
    const defaults = (kind) =>
      kind === 'Installation'
        ? c?.installationMinutes
        : kind === 'Maintenance'
          ? c?.maintenanceMinutes
          : null;
    const f = form(
      'Planifier le devis',
      `<p class="span">${join(q.number, site(q.clientId))} · Accord reçu</p>` +
        select(
          'type',
          'Intervention',
          ['Installation', 'Maintenance', 'Dépannage'].map((t) => option(t, t)).join(''),
        ) +
        select(
          'userId',
          'Intervenant',
          option('', 'Choisir') +
            db.users
              .filter((u) => u.active)
              .map((u) => option(u.id, u.name))
              .join(''),
        ) +
        date('date', 'Jour', data.today, data.today, '9999-12-31') +
        field('time', 'Heure', '', 'time', 'required') +
        num('duration', 'Durée en minutes', defaults('Installation') || '', 1, 1440, 1) +
        field(
          'notes',
          'Consigne visible par le technicien',
          `Travaux selon le devis ${q.number}`,
          'area',
          'maxlength="1000"',
          true,
        ),
      'Créer la visite',
      async (values) => {
        await call('plan', { ...values, id: q.id, clientId: q.clientId, duration: Number(values.duration) });
        await refresh();
      },
    );
    f.elements.type.onchange = () => {
      f.elements.duration.value = defaults(f.elements.type.value) || '';
    };
  }

  function dossiers(data) {
    const requests = data.requests
      .map(
        (r) =>
          `<div class="cm-card"><b>${esc(site(r.clientId))}</b><p>${esc(r.subject)}</p>${button('request', 'Préparer un devis', r.id)}</div>`,
      )
      .join('');
    const docs = data.docs
      .map((d) => {
        const expired = d.validUntil < data.today && !d.accepted;
        const renewal = d.kind === 'renouvellement';
        const stage = d.cancelled
          ? 'Retiré'
          : expired
            ? 'Expiré'
            : !d.accepted
              ? 'En attente d’accord'
              : renewal
                ? d.renewed
                  ? 'Renouvelé'
                  : 'Accord reçu'
                : d.bill
                  ? 'Facturé'
                  : !d.visit
                    ? 'À planifier'
                    : d.visit.status === 'done'
                      ? 'À facturer'
                      : d.visit.status === 'active'
                        ? 'Visite en cours'
                        : 'Visite planifiée';
        let commands = '';
        if (!d.cancelled && !expired) {
          if (!d.accepted) {
            commands +=
              button('share', d.shared ? 'Retirer le partage' : 'Partager au client', d.id) +
              button('agreement', 'Accord écrit reçu', d.id) +
              button('cancel', 'Retirer le document', d.id);
          } else if (renewal && !d.renewed)
            commands = button('renew', 'Valider le renouvellement', d.id, true);
          else if (!renewal && !d.bill && !d.visit) commands = button('plan', 'Planifier', d.id, true);
          else if (!renewal && !d.bill && d.visit?.status === 'done')
            commands = button('bill', 'Préparer la facture', d.id, true);
          else if (d.bill) commands = button('invoices', 'Voir les factures');
        } else if (expired && !d.cancelled) commands = button('cancel', 'Classer sans suite', d.id);
        return `<article class="cm-card">
 <div class="cm-between"><b>${join(d.number, site(d.clientId))}</b><span class="metier-note">${stage}</span></div>
 <p>${join(renewal ? 'Révision annuelle' : 'Devis', money(d.amount) + ' HT', d.total && euro(d.total) + ' TTC', d.shared && !expired ? 'Partagé' : 'Interne', d.bill)}</p>
 <small>Émis le ${format(d.date)} · ${d.accepted ? 'Accord du ' + format(d.accepted.slice(0, 10)) : 'Valable jusqu’au ' + format(d.validUntil)}${d.visit ? ' · Intervention du ' + format(d.visit.date) : ''}</small>
 <details><summary>Détail de la proposition</summary><p class="preserve">${esc(d.description)}</p>${renewal ? '' : `<p>Marge estimée HT · ${euro(d.cost === null ? null : Math.round(d.amount * 100) - d.cost)}</p>`}</details>
 <div class="metier-bar">${commands}</div></article>`;
      })
      .join('');
    return `<div class="metier-bar">${button('new', 'Nouveau devis', '', true)}${button('contacts', 'Accords et documents')}${button('invoices', 'Facturation')}</div>
 ${requests ? `<h3>Demandes sans devis</h3>${requests}` : ''}<h3>Devis détaillés et révisions</h3>${docs || empty('Aucun dossier commercial', 'Créez un devis détaillé pour suivre son passage en intervention puis en facture.')}`;
  }
  function customers(data) {
    return `<p class="metier-notice">Deux lectures indépendantes des marges HT, sur les données conservées des sites rattachés. Les factures Terrain incluent les avoirs. Ne pas additionner les deux marges. Un coût manquant empêche le calcul.</p>
 <div class="metier-bar">${button('costs', 'Renseigner les coûts')}</div>
 ${
   data.clients
     .filter((c) => c.sites || c.invoiced)
     .map(
       (c) => `<article class="cm-card">
 <div class="cm-between"><h3>${esc(c.name)}</h3><span>${c.sites} site(s) · ${c.visits} visite(s)</span></div>
 <p>${c.unpriced ? 'Coûts manquants sur ' + c.unpriced + ' visite(s)' : 'Coûts renseignés'} · Travail ${euro(c.work)} · Déplacements ${euro(c.travel)} · Matériel ${euro(c.parts)}</p>
 <div class="cm-pair"><div><small>Contrats et heures hors forfait</small><p>${euro(c.contractNet + c.extraNet)} HT − ${euro(c.contractCost)}</p><strong>Marge contrats · ${euro(c.contractMargin)}</strong></div><div><small>Facturation interne et toutes les visites</small><p>${euro(c.invoiced)} HT − ${euro(c.contractCost + c.standaloneCost)}</p><strong>Marge facturée · ${euro(c.invoicedMargin)}</strong></div></div></article>`,
     )
     .join('') || empty('Aucun client')
 }`;
  }
  function months(data) {
    const sum = (k) => data.months.reduce((n, m) => n + m[k], 0);
    const card = (m, title) =>
      `<div class="cm-card"><div class="cm-between"><b>${title}</b><strong class="metier-note">${euro(m.earned)} HT</strong></div><p>Visites prévues · ${euro(m.costs)} HT${m.unknown ? ' et ' + m.unknown + ' sans estimation' : ''} · À encaisser ${euro(m.receivable)} TTC</p><small>${m.ends} fin(s) de contrat · ${euro(m.renewalBase)} HT à renouveler</small><small>Propositions de la période · ${euro(m.proposed)} HT en attente · ${euro(m.approved)} HT acceptés à confirmer</small></div>`;
    const filled = (m) =>
      m && ['earned', 'costs', 'unknown', 'receivable', 'ends', 'proposed', 'approved'].some((k) => m[k]);
    return `<div class="cm-pair"><div><small>Contrats répartis sur douze mois</small><h3>${euro(sum('earned'))} HT</h3></div><div><small>Coût estimé des visites prévues</small><h3>${euro(sum('costs'))} HT</h3><p>${sum('unknown')} visite(s) non chiffrée(s)</p></div></div>
 <p class="metier-notice">Le montant des contrats est réparti au jour près sur leur durée. Les renouvellements restent séparés jusqu’à validation. Le coût estimé reprend la moyenne des visites du même contrat lorsque leurs coûts sont complets. Les encaissements présentent les soldes de factures par échéance. Les factures échues, visites non terminées et renouvellements dont la date est passée figurent dans « En retard ». Ce qui suit les douze mois figure dans « Au-delà ».</p>
 ${filled(data.late) ? card(data.late, 'En retard au ' + format(data.today)) : ''}
 ${data.months.map((m) => card(m, format(m.month + '-01', { month: 'long', year: 'numeric' }))).join('')}
 ${filled(data.later) ? card(data.later, 'Au-delà de douze mois') : ''}`;
  }
  function contracts(data) {
    return (
      `<p class="metier-notice">Simulez un renouvellement annuel d’après les coûts des visites terminées. Une proposition séparée demande l’accord du client et votre validation finale. Les contrats déjà proposés se trouvent dans Accords et documents.</p>
 <div class="metier-bar">${button('costs', 'Coûts des visites')}${button('contacts', 'Accords et documents')}</div>` +
      (data.conditions
        .map(
          (c) =>
            `<div class="cm-card"><div class="cm-between"><b>${join(c.number, site(c.clientId))}</b><strong>${euro(c.amount)} HT</strong></div><p>Échéance du ${format(c.end)} · ${c.priced} visite(s) chiffrée(s) sur ${c.closed}</p>${c.avg !== null && c.visits ? button('simulate', 'Simuler', c.id) : '<small>Renseignez le coût de chaque visite et le nombre de visites par an.</small>'}</div>`,
        )
        .join('') || empty('Aucun contrat à réviser'))
    );
  }
  function simulate(data, c) {
    form(
      'Simuler le renouvellement',
      `<section class="metier-notice span"><b>${join(c.number, site(c.clientId))}</b><p>${euro(c.avg)} HT par visite en moyenne sur ${c.closed} visite(s) terminée(s). Projection pour ${c.visits} visite(s) en un an.</p></section>` +
        num('increase', 'Hausse prévue des coûts (%)', 0, 0, 1000) +
        num('target', 'Marge cible sur les ventes (%)', '', 0, 99) +
        num('fixed', 'Autres coûts fixes annuels HT (€)', 0),
      'Calculer la proposition',
      async (b) => {
        const input = {
          id: c.id,
          version: c.version,
          target: +b.target,
          increase: +b.increase,
          fixed: +b.fixed,
        };
        const p = await call('proposal', input);
        const start = p.first > data.today ? p.first : data.today;
        form(
          'Proposition annuelle',
          `<div class="span metier-notice">Budget HT ${euro(p.budget)} · Marge cible ${p.target / 100} %<p>Prix conseillé <b>${euro(p.recommended)} HT</b>. Le client verra le prix retenu et les conditions inscrites ci-dessous.</p></div>` +
            required('number', 'Numéro de renouvellement', '', 80) +
            num('amount', 'Prix proposé HT (€)', p.recommended / 100, 0, 100000000) +
            date('start', 'Début de la nouvelle année', start, start, '9898-12-31') +
            date(
              'validUntil',
              'Offre valable jusqu’au',
              shift(data.today, 30),
              data.today,
              shift(data.today, 366),
            ) +
            required('terms', 'Conditions de renouvellement', '', 1800) +
            `<div class="span">${check('shared', 'Partager la proposition avec le site')}</div><label class="checkbox span"><input type="checkbox" required> Je confirme cette proposition pour douze mois.</label>`,
          'Créer la proposition',
          async (values) => {
            await call('revise', {
              ...input,
              ...values,
              amount: +values.amount,
              shared: !!values.shared,
              stamp: p.stamp,
              confirm: true,
            });
            await refresh();
          },
          () => simulate(data, c),
        );
      },
      () => open('revisions'),
    );
  }

  function journal(data) {
    const account = (key, label) =>
      field(key, label, '', 'text', 'required inputmode="numeric" pattern="[1-9][0-9]{2,11}" maxlength="12"');
    return `<form class="metier-form" id="cm-journal"><h3>Écritures de ventes et trésorerie</h3>
 <p class="span metier-notice">CSV des factures et avoirs émis dans Terrain, règlements et remboursements sur la période. Indiquez les comptes convenus avec votre cabinet. Les comptes saisis ne sont pas conservés.</p>
 ${date('from', 'Du', data.today.slice(0, 7) + '-01', '1900-01-01', data.today)}${date('to', 'Au', data.today, '1900-01-01', data.today)}
 ${account('buyer', 'Compte clients')}${account('sales', 'Compte ventes')}${account('vat', 'Compte TVA')}${account('cash', 'Compte trésorerie')}
 <small class="span">Journal préparatoire à vérifier. Les modes de paiement sont regroupés sur un seul compte. Conservez le fichier dans un emplacement protégé.</small>
 <div class="actions">${submit('Télécharger le CSV')}</div></form>`;
  }
  async function exportLedger({ from, to, ...accounts }) {
    const { csv, count } = await call('ledger', { from, to, accounts });
    if (!count) throw Error('Aucune écriture sur cette période.');
    const a = document.createElement('a');
    a.download = `ventes-${from}-${to}.csv`;
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`${count} écriture(s) exportée(s).`);
  }
  async function open(tab = 'dossiers') {
    if (!admin || !db.extensions) return;
    const data = await call('state');
    if (!admin || !db.extensions) return;
    const pages = { dossiers, clients: customers, previsions: months, revisions: contracts, export: journal };
    if (!tabs.some((t) => t[0] === tab)) tab = 'dossiers';
    const nav = tabs
      .map(([key, title]) => (key === tab ? `<b class="metier-note">${title}</b>` : button(key, title)))
      .join('');
    view(
      'Suivi commercial',
      `<section id="cm-root"><div class="metier-bar">${nav}</div>${errorBox}${pages[tab](data)}</section>`,
      Outils.open,
    );
    if (tab === 'export') onSubmit($('#cm-journal'), exportLedger);
    $('#cm-root').onclick = async (e) => {
      const target = e.target.closest('[data-cm]');
      if (!target || target.disabled) return;
      const { cm: key, ref: id } = target.dataset;
      const q = data.docs.find((d) => d.id === id);
      target.disabled = true;
      try {
        if (tabs.some((t) => t[0] === key)) await open(key);
        if (key === 'contacts') await Gestion.open('documents');
        if (key === 'costs') await Gestion.open('visites');
        if (key === 'invoices') await Facturation.open();
        if (key === 'new') quote(data);
        if (key === 'request')
          quote(
            data,
            data.requests.find((d) => d.id === id),
          );
        if (key === 'plan') schedule(data, q);
        if (key === 'bill') await Facturation.fromQuote(id);
        if (key === 'simulate')
          simulate(
            data,
            data.conditions.find((c) => c.id === id),
          );
        if (key === 'agreement')
          form(
            'Enregistrer un accord écrit',
            required('proof', 'Référence du justificatif', '', 160),
            'Enregistrer',
            async (b) => {
              await request('gestion/agreement', { id, proof: b.proof });
              await refresh();
            },
          );
        const prompt =
          key === 'renew'
            ? 'Créer ce contrat et ses éventuelles maintenances non attribuées ?'
            : key === 'cancel'
              ? 'Retirer cette proposition ?'
              : key === 'share'
                ? q.shared
                  ? 'Retirer le partage ?'
                  : 'Partager ce document avec les accès du site ?'
                : '';
        if (prompt && confirm(prompt)) {
          await request('gestion/' + key, { id, shared: !q.shared });
          await refresh();
        }
      } catch (err) {
        failure(err);
      } finally {
        target.disabled = false;
      }
    };
  }

  return { open };
})();
