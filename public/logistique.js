// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Logistique = (() => {
  const tabs = {
    orders: 'Achats',
    lots: 'Lots et rappels',
    warranty: 'Garanties',
    fleet: 'Flotte',
    missions: 'Sous-traitance',
  };
  const labels = { pile: 'Pile', batterie: 'Batterie', piece: 'Pièce' };
  const title = (x) => labels[x.kind] + ' · ' + x.ref;
  const key = (s) =>
    String(s || '')
      .trim()
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .toUpperCase();
  const by = (rows, id) => rows.find((x) => x.id === id);
  const euros = (c) => (c == null ? 'Prix inconnu' : money(c / 100));
  const cents = (value) => Math.round(Number(value) * 100);
  const device = (e) => [e.site, e.location, e.name, e.model, e.serial].filter(Boolean).join(' · ');
  const action = (key, title, id = '', primary = false) =>
    `<button type="button" class="btn slim${primary ? ' primary' : ''}" data-lg="${key}" data-id="${esc(id)}">${esc(title)}</button>`;
  const badge = (s, warn = false) => `<span class="lg-tag${warn ? ' lg-alert' : ''}">${esc(s)}</span>`;
  const bar = (html) => `<div class="metier-bar">${html}</div>`;
  const intro = (html) => `<p class="metier-notice span">${html}</p>`;
  const card = (heading, tag, body) =>
    `<article class="lg-card"><div class="lg-heading"><b>${esc(heading)}</b>${tag}</div>${body}</article>`;
  const line = (...parts) => `<small>${join(...parts)}</small>`;
  const text = (k, s, v = '', n = 120, required = true) =>
    field(k, s, v, 'text', `maxlength="${n}"${required ? ' required' : ''}`);
  const qty = (k, s, v = '', min = 0, max = 9999999) =>
    field(k, s, v, 'number', `required min="${min}" max="${max}" step="1"`);
  const cost = (value = '') =>
    field('cost', 'Montant HT (€)', value, 'number', 'required min="0" max="1000000" step="0.01"');
  const date = (k, s, v = '', required = true, extra = '') =>
    field(k, s, v, 'date', (required ? 'required ' : '') + extra);
  const list = (k, s, rows, label, selected = '', blank = 'Choisir') =>
    select(k, s, option('', blank) + rows.map((o) => option(o.id, label(o), selected)).join(''), true);
  const pick = (k, s, opts, selected = '') => select(k, s, opts.map((o) => option(o, o, selected)).join(''));
  const all = (k, s, opts) =>
    `<label class="field span"><span>${esc(s)}</span><select name="${k}">${opts}</select></label>`;
  const ordered = (rows) => rows.slice().reverse();
  const sum = (rows, fn) => rows.reduce((n, r) => n + fn(r), 0);
  const total = (o) =>
    o.lines.some((l) => l.cost == null)
      ? 'Total incomplet'
      : euros(sum(o.lines, (l) => l.qty * l.cost)) + ' HT';
  const lotName = (l) => `${l.ref} · Lot ${l.code}`;
  const pending = (o) => !o.cancelled && o.lines.some((l) => l.qty > l.received);
  const vehicleAlert = (v, today) =>
    !!((v.dueKm && v.km >= v.dueKm) || (v.due && v.due <= today) || v.inspection <= today);
  function download(o) {
    const rows = [
      [
        'Commande',
        'Date',
        'Fournisseur',
        'Livraison attendue',
        'Famille',
        'Référence',
        'Code fournisseur',
        'Quantité',
        'PU HT EUR',
        'Total HT EUR',
      ],
      ...o.lines.map((l) => [
        o.code,
        o.date,
        o.supplier,
        o.expected,
        labels[l.kind],
        l.ref,
        l.supplierRef,
        l.qty,
        ...[l.cost, l.cost == null ? null : l.cost * l.qty].map((n) =>
          n == null ? '' : (n / 100).toFixed(2).replace('.', ','),
        ),
      ]),
    ];
    const csv = rows
      .map((row) =>
        row
          .map((cell) => {
            const value = String(cell);
            return '"' + (/^[\s]*[=@+\-]/.test(value) ? "'" : '') + value.replace(/"/g, '""') + '"';
          })
          .join(';'),
      )
      .join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    a.download = o.code + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  function purchases(d) {
    const f = d.forecast,
      groups = new Map();
    for (const x of f.list) {
      if (!groups.has(x.supplier)) groups.set(x.supplier, []);
      groups.get(x.supplier).push(x);
    }
    const suggestions = Array.from(groups, ([supplier, items]) =>
      card(
        supplier || 'Fournisseur à préciser',
        badge(items.length + ' réf.'),
        items
          .map(
            (i) =>
              `<div class="lg-row"><span><strong>${esc(title(i))}</strong>${line('Disponible ' + i.free, 'Besoins ' + i.demand, 'En commande ' + i.incoming, 'Seuil ' + i.minDepot)}</span><b>+ ${i.qty}</b></div>`,
          )
          .join('') + bar(action('suggest', 'Préparer le bon', supplier, true)),
      ),
    ).join('');
    return (
      `<div class="lg-heading"><div><h3>Propositions d’achat</h3><small>Jusqu’au ${format(f.until)} inclus</small></div>
 <label class="field"><span>Période</span><select id="lg-days">${[7, 14, 30, 60, 90].map((n) => option(n, n + ' jours', f.horizon)).join('')}</select></label></div>
 ${bar(action('new', 'Commande libre') + action('stock', 'Stocks et chargement'))}
 <details class="lg-help"><summary>Comment lire les quantités ?</summary><p>Le calcul couvre les visites en attente ou planifiées, hors installations. Les réservations, le stock embarqué et les livraisons attendues sont déjà déduits. La cible dépasse d’une unité le seuil du dépôt. Vérifiez le calendrier des réceptions avant de valider.</p></details>
 ${f.warnings.length ? `<details class="lg-help"><summary>À vérifier · ${f.warnings.length}</summary>${f.warnings.map((x) => line(x)).join('')}</details>` : ''}
 ${suggestions || intro('Aucun manque identifié parmi les références en stock.')}
 <h3>Commandes et réceptions</h3>` +
      (ordered(d.orders)
        .map((o) => {
          const open = pending(o),
            progress = sum(o.lines, (x) => x.received),
            n = sum(o.lines, (x) => x.qty);
          const status = o.cancelled
            ? 'Reliquat annulé'
            : open
              ? `${progress} / ${n} reçus`
              : 'Réception complète';
          return card(
            o.code + ' · ' + o.supplier,
            badge(status, open && o.expected < d.date),
            line('Le ' + format(o.date), 'Attendue le ' + format(o.expected), total(o)) +
              o.lines
                .map(
                  (l) =>
                    `<div class="lg-row"><span>${join(title(l), l.supplierRef)}${line(euros(l.cost) + ' l’unité', l.received + ' / ' + l.qty + ' reçus')}</span>${open && l.received < l.qty ? action('receive', 'Réceptionner', o.id + '/' + l.itemId) : ''}</div>`,
                )
                .join('') +
              (o.cancelled ? line('Annulation du ' + format(o.cancelled), o.reason) : '') +
              d.receipts
                .filter((r) => r.orderId === o.id)
                .map((r) =>
                  line(
                    format(r.date),
                    r.voucher,
                    `${r.qty} × ${o.lines.find((l) => l.itemId === r.itemId).ref}`,
                    r.invoice,
                    r.lot && 'Lot ' + r.lot,
                  ),
                )
                .join('') +
              bar(
                (!o.cancelled ? action('csv', 'Bon CSV', o.id) : '') +
                  (open ? action('cancel', 'Annuler le reliquat', o.id) : ''),
              ),
          );
        })
        .join('') || intro('Aucune commande enregistrée.'))
    );
  }
  function lots(d) {
    const rows = ordered(d.lots).sort((a, b) => Number(!!b.recalled) - Number(!!a.recalled));
    return (
      bar(action('lot', 'Lot déjà en stock', '', true)) +
      intro(
        'Les lots de commande sont créés à la réception. Déclarez les poses pour retrouver les sites concernés en cas de rappel. La traçabilité ne modifie pas les quantités en stock.',
      ) +
      (rows
        .map((l) => {
          const traces = d.traces.filter((t) => t.lotId === l.id),
            pending = traces.filter((t) => !t.checked).length;
          return card(
            lotName(l),
            l.recalled
              ? badge(`Rappel · ${pending} à vérifier`, true)
              : badge(`${l.used} / ${l.qty} associés`),
            line(labels[l.kind], format(l.date), 'Sans pose déclarée ' + (l.qty - l.used)) +
              (l.recalled
                ? `<p>Rappel du ${format(l.recalled)} · ${esc(l.reason)}</p>`
                : bar(
                    (l.qty > l.used ? action('trace', 'Déclarer une pose', l.id) : '') +
                      action('recall', 'Rappeler le lot', l.id),
                  )) +
              (traces
                .map((t) => {
                  const e = by(d.devices, t.equipmentId);
                  return `<div class="lg-row"><span>${esc(device(e))}${line(format(t.date), t.qty + ' unité(s)', e.retired ? 'Appareil déposé' : '')}${t.checked ? line('Vérifié le ' + format(t.checked), t.result) : ''}</span>${l.recalled && !t.checked ? action('review', 'Vérifier', t.id) : ''}</div>`;
                })
                .join('') || line('Aucune pose consultable sur un site actif.')),
          );
        })
        .join('') || intro('Aucun lot enregistré.'))
    );
  }
  function warranties(d) {
    return (
      bar(
        action('warranty', 'Saisir une garantie', '', true) +
          action('stock', 'Garanties indicatives et retours'),
      ) +
      intro(
        'La date limite est calculée depuis l’achat, sur la durée saisie d’après la facture du fournisseur. Vérifiez les conditions de garantie avant un retour.',
      ) +
      (ordered(d.warranties)
        .map((w) => {
          const e = by(d.devices, w.equipmentId);
          const same = e.serial === w.serial && e.model === w.model,
            expired = w.until < d.date;
          return card(
            [e.site, w.model, w.serial].filter(Boolean).join(' · '),
            badge(
              !same
                ? 'Série modifiée'
                : w.rma
                  ? 'Retour enregistré'
                  : expired
                    ? 'Échue'
                    : 'Jusqu’au ' + format(w.until),
              !same || expired,
            ),
            line(w.supplier, 'Facture ' + w.invoice, 'Achat du ' + format(w.date), w.months + ' mois') +
              line('Échéance ' + format(w.until), e.location, e.retired && 'Déposé le ' + format(e.retired)) +
              (w.rma
                ? line('Retour ' + w.rma, format(w.returned))
                : same && e.retired
                  ? bar(
                      action(
                        'return',
                        e.returned ? 'Renseigner le n° de retour' : 'Retour fournisseur',
                        w.id,
                      ),
                    )
                  : ''),
          );
        })
        .join('') || intro('Aucune garantie individuelle renseignée.'))
    );
  }
  function vehicles(d) {
    return (
      bar(action('vehicle', 'Ajouter un véhicule', '', true)) +
      intro(
        'Saisie manuelle du compteur. Une affectation à un intervenant expire après 180 jours. Le stock reste lié au compte et doit être transféré dans Stocks et chargement.',
      ) +
      (ordered(d.fleet)
        .sort((a, b) => Number(vehicleAlert(b, d.date)) - Number(vehicleAlert(a, d.date)))
        .map((x) => {
          const events = ordered(d.events.filter((e) => e.vehicleId === x.id)),
            driver = by(d.users, d.drivers.find((t) => t.vehicleId === x.id)?.userId);
          return card(
            x.label + ' · ' + x.plate,
            x.retired
              ? badge('Retiré')
              : vehicleAlert(x, d.date)
                ? badge('Échéance atteinte', true)
                : badge('En service'),
            line(
              `${x.km} km`,
              driver?.name || 'Sans conducteur',
              'Dépenses enregistrées ' + euros(sum(events, (e) => e.cost)) + ' HT',
            ) +
              line(
                'Contrôle technique le ' + format(x.inspection),
                x.due && 'Entretien le ' + format(x.due),
                x.dueKm ? 'Entretien à ' + x.dueKm + ' km' : '',
              ) +
              (x.retired
                ? ''
                : bar(
                    action('event', 'Opération', x.id) +
                      action('vehicle', 'Modifier', x.id) +
                      action('retire', 'Retirer', x.id),
                  )) +
              (events.length
                ? `<details class="lg-help"><summary>Historique · ${events.length}</summary>${events.map((e) => line(format(e.date), e.type, e.km + ' km', euros(e.cost) + ' HT', e.ref)).join('')}</details>`
                : ''),
          );
        })
        .join('') || intro('Aucun véhicule enregistré.'))
    );
  }
  const visit = (j) => `${format(j.date)} à ${j.time} · ${j.site} · ${j.type}`;
  function missions(d) {
    const labels = { approved: 'Validée', rejected: 'Refusée', withdrawn: 'Réattribuée' };
    return (
      bar(action('mission', 'Confier une visite', '', true) + action('team', 'Missions temporaires')) +
      intro(
        'Préparez un compte technicien limité à la durée de la mission. Vérifiez les documents avant affectation et le rapport avant validation des travaux.',
      ) +
      (ordered(d.missions)
        .map((m) => {
          const j = by(d.jobs, m.jobId),
            linked = j && j.userId === m.userId,
            waiting = m.status === 'assigned';
          return card(
            m.firm + ' · ' + (by(d.users, m.userId)?.name || 'Compte inactif'),
            badge(
              labels[m.status] || (!linked ? 'À retirer' : j.status === 'done' ? 'À valider' : 'Affectée'),
              waiting && (!linked || m.validThrough < j.date),
            ),
            line(linked ? visit(j) : 'Visite déplacée ou retirée', euros(m.cost) + ' HT') +
              line(
                'Contrat ' + m.contract,
                'Assurance ' + m.insurance,
                'Documents au ' + format(m.validThrough),
              ) +
              (m.decisionDate ? line(format(m.decisionDate), m.result) : '') +
              (waiting && (!linked || j.status === 'done')
                ? bar(action('decision', linked ? 'Contrôler les travaux' : 'Retirer de la liste', m.id))
                : ''),
          );
        })
        .join('') || intro('Aucun dossier de sous-traitance.'))
    );
  }
  function editor(title, body, save, back, label = 'Enregistrer') {
    show(
      title,
      `<form id="lg-form" class="metier-form">${body}${errorBox}<div class="actions">${btn('close', 'Retour')}${submit(label)}</div></form>`,
      back,
      'wide',
    );
    const f = $('#lg-form');
    onSubmit(f, save);
    return f;
  }
  function prepare(d, edit, send, supplier) {
    if (!d.items.length) return toast('Créez d’abord une référence dans Stocks et chargement.');
    const proposals = d.forecast.list.filter((x) => x.supplier === supplier);
    const row = (x = {}) =>
      `<div class="lg-line">${list('itemId', 'Référence', d.items, (i) => [title(i), i.supplier, i.supplierRef].filter(Boolean).join(' · '), x.itemId)}${qty('qty', 'Quantité', Math.min(99999, x.qty || 1), 1, 99999)}<span class="lg-subtotal"></span>${action('remove', 'Retirer')}</div>`;
    const f = edit(
      'Préparer une commande',
      text('supplier', 'Fournisseur', supplier, 180) +
        date('expected', 'Livraison attendue', d.date, true, `min="${d.date}"`) +
        `<section class="span" id="lg-lines">${(proposals.length ? proposals.slice(0, 150) : [{}]).map(row).join('')}</section>` +
        bar(action('add', 'Ajouter une ligne')) +
        '<strong id="lg-total" role="status"></strong>' +
        intro(
          (proposals.length > 150 ? 'Les 150 premières références sont proposées ici. ' : '') +
            'Le bon sera enregistré dans Terrain. Vérifiez-le puis remettez son export CSV au fournisseur. Aucune commande ne part automatiquement.',
        ),
      (b) => send('achat-commande', { supplier: b.supplier, expected: b.expected, lines: entries() }),
      'Créer le bon',
    );
    const rows = $('#lg-lines');
    function entries() {
      return [...rows.children].map((c) => ({
        itemId: c.querySelector('select').value,
        qty: Number(c.querySelector('input').value),
      }));
    }
    const draw = () => {
      const lines = entries();
      let value = 0,
        unknown = false;
      lines.forEach((l, i) => {
        const item = by(d.items, l.itemId),
          cost = item?.cost;
        if (item && !f.elements.supplier.value) f.elements.supplier.value = item.supplier;
        if (cost == null) unknown = true;
        else value += cost * l.qty;
        const node = rows.children[i];
        node.querySelector('.lg-subtotal').textContent =
          cost == null ? 'Prix inconnu' : euros(cost * l.qty) + ' HT';
        node.querySelector('[data-lg=remove]').disabled = lines.length < 2;
      });
      $('#lg-total').textContent = unknown ? 'Total incomplet' : 'Total ' + euros(value) + ' HT';
      f.querySelector('[data-lg=add]').disabled = lines.length >= 150;
    };
    f.onclick = (e) => {
      const b = e.target.closest('[data-lg]');
      if (!b) return;
      if (b.dataset.lg === 'add') rows.insertAdjacentHTML('beforeend', row());
      if (b.dataset.lg === 'remove') b.closest('.lg-line').remove();
      draw();
    };
    rows.oninput = draw;
    draw();
  }
  function warrantyEditor(d, edit, send) {
    const available = d.devices.filter(
      (e) =>
        e.serial &&
        !e.retired &&
        !d.warranties.some((w) => w.equipmentId === e.id && e.serial === w.serial && e.model === w.model),
    );
    if (!available.length) return toast('Aucun appareil en service avec numéro de série sans garantie.');
    const f = edit(
      'Garantie individuelle',
      list('equipmentId', 'Équipement avec série', available, device) +
        all('receiptId', 'Réception de la pièce', option('', 'Achat séparé')) +
        text('supplier', 'Fournisseur', '', 180) +
        text('invoice', 'N° de facture') +
        date('date', 'Date d’achat', '', true, `max="${d.date}"`) +
        qty('months', 'Durée en mois', '', 1, 600) +
        intro(
          'Contrôlez la référence et la couverture sur la facture. Une durée au-delà de dix ans dépasse la durée de conservation de ce suivi.',
        ),
      (b) => send('garantie-enregistrement', { ...b, months: +b.months }),
    );
    const field = f.elements;
    field.equipmentId.onchange = () => {
      const e = by(available, field.equipmentId.value);
      const item = e && d.items.find((i) => i.kind === 'piece' && key(e.model) === key(i.ref));
      const matches = item ? d.receipts.filter((r) => r.itemId === item.id) : [];
      field.receiptId.innerHTML =
        option('', 'Achat séparé') +
        matches
          .map((r) =>
            option(r.id, format(r.date) + ' · ' + r.voucher + ' · ' + (r.invoice || 'Facture non précisée')),
          )
          .join('');
      field.months.value = item?.warranty || '';
      field.receiptId.onchange();
    };
    field.receiptId.onchange = () => {
      const r = by(d.receipts, field.receiptId.value);
      field.supplier.value = r ? by(d.orders, r.orderId)?.supplier || '' : '';
      field.invoice.value = r?.invoice || '';
      field.date.value = r?.date || '';
    };
  }
  function vehicleEditor(d, edit, send, id) {
    const x = by(d.fleet, id) || {},
      driver = d.drivers.find((o) => o.vehicleId === id);
    edit(
      'Fiche véhicule',
      text('label', 'Nom du véhicule', x.label, 80) +
        text('plate', 'Immatriculation', x.plate, 24) +
        all(
          'userId',
          'Véhicule attribué à',
          option('', 'Sans affectation') + d.users.map((u) => option(u.id, u.name, driver?.userId)).join(''),
        ) +
        qty('km', 'Compteur en km', x.km, x.km || 0) +
        date('inspection', 'Prochain contrôle technique', x.inspection) +
        date('due', 'Entretien prévu le', x.due, false) +
        qty('dueKm', 'Ou au compteur en km', x.dueKm || 0) +
        intro(
          'Une date ou un kilométrage est nécessaire pour l’entretien. Saisissez zéro pour un suivi par date uniquement.',
        ),
      (b) => send('flotte-vehicule', { ...b, id, km: +b.km, dueKm: +b.dueKm }),
    );
  }
  function vehicleEvent(d, edit, send, id) {
    const x = by(d.fleet, id);
    const f = edit(
      'Opération · ' + x.label,
      pick('type', 'Opération', [
        'Relevé',
        'Carburant',
        'Entretien',
        'Contrôle technique',
        'Réparation',
        'Autre',
      ]) +
        date('date', 'Date', d.date, true, `max="${d.date}"`) +
        qty('km', 'Compteur en km', x.km, x.km) +
        cost(0) +
        text('ref', 'N° de justificatif', '', 100, false) +
        '<div id="lg-due" class="span metier-form"></div>',
      (b) => send('flotte-releve', { ...b, id, km: +b.km, cost: cents(b.cost), dueKm: +b.dueKm || 0 }),
    );
    f.elements.type.onchange = () => {
      const type = f.elements.type.value;
      $('#lg-due').innerHTML =
        type === 'Entretien'
          ? date('due', 'Prochain entretien', '', false) + qty('dueKm', 'Ou au compteur en km', 0)
          : type === 'Contrôle technique'
            ? date('inspection', 'Prochain contrôle technique')
            : '';
    };
  }
  function subcontract(d, edit, send) {
    const users = d.users.filter((u) => u.range && u.role === 'tech' && u.range.to >= d.date);
    if (!users.length) return toast('Définissez une mission temporaire sur un compte technicien actif.');
    const f = edit(
      'Confier une visite',
      list(
        'userId',
        'Compte temporaire',
        users,
        (u) => `${u.name} · du ${format(u.range.from)} au ${format(u.range.to)}`,
      ) +
        select('jobId', 'Intervention prévue', option('', 'Choisir le compte en premier'), true) +
        text('firm', 'Entreprise') +
        text('contract', 'Référence du contrat') +
        text('insurance', 'Référence assurance') +
        date('validThrough', 'Pièces valables au moins jusqu’au') +
        cost() +
        intro(
          'Le planning change dès la validation. En cas de changement de technicien, les réservations de stock seront libérées. Aucune invitation ne sera envoyée.',
        ) +
        '<label class="checkbox span"><input type="checkbox" required> J’ai vérifié les documents, les droits et la disponibilité. Je confirme l’affectation.</label>',
      (b) => send('prestataire-mission', { ...b, cost: cents(b.cost), confirm: true }),
      'Confirmer l’affectation',
    );
    f.elements.userId.onchange = () => {
      const u = by(users, f.elements.userId.value);
      const jobs = u
        ? d.jobs.filter(
            (j) =>
              j.status === 'planned' &&
              j.date >= d.date &&
              j.date >= u.range.from &&
              j.date <= u.range.to &&
              !d.missions.some((m) => m.jobId === j.id && m.status !== 'withdrawn'),
          )
        : [];
      f.elements.jobId.innerHTML =
        option('', jobs.length ? 'Choisir' : 'Aucune visite disponible sur cette période') +
        jobs
          .map((j) => option(j.id, visit(j) + ' · ' + (by(d.users, j.userId)?.name || 'À affecter')))
          .join('');
    };
    f.elements.jobId.onchange = () => {
      f.elements.validThrough.min = by(d.jobs, f.elements.jobId.value)?.date || d.date;
    };
  }
  async function open(tab = 'orders', horizon = 30) {
    if (!admin) return;
    const owner = db.me.id,
      stillHere = () => admin && db?.me?.id === owner;
    const d = await request('logistique/state/' + horizon);
    if (!stillHere()) return;
    const view = { orders: purchases, lots, warranty: warranties, fleet: vehicles, missions };
    show(
      'Achats et logistique',
      `<section id="lg-home"><div class="metier-bar lg-tabs">${Object.entries(tabs)
        .map(([k, label]) => action('tab', label, k, k === tab))
        .join('')}</div>
 ${errorBox}<div class="lg-search"><input type="search" aria-label="Filtrer les fiches" placeholder="Filtrer les fiches…">${action('refresh', 'Actualiser')}</div>
 <div id="lg-content">${view[tab](d)}</div></section>`,
      Outils.open,
      'wide',
    );
    const home = $('#lg-home');
    const refresh = () => open(tab, horizon).catch(failure);
    const edit = (title, body, save, label) => editor(title, body, save, refresh, label);
    const send = async (name, body) => {
      const form = $('#lg-form');
      if (!stillHere()) return;
      await request('logistique/' + name, { ...body, horizon, version: d.version });
      if (!stillHere() || !form?.isConnected) return;
      if (name.startsWith('prestataire-')) {
        await load();
        render();
      }
      if (stillHere() && form.isConnected) await open(tab, horizon);
      toast('Opération enregistrée.');
    };
    const days = home.querySelector('#lg-days');
    if (days) days.onchange = () => open(tab, Number(days.value)).catch(failure);
    home.querySelector('input[type=search]').oninput = (e) => {
      for (const card of home.querySelectorAll('.lg-card'))
        card.hidden = !findText(card.textContent, e.target.value);
    };
    home.onclick = async (event) => {
      const button = event.target.closest('[data-lg]');
      if (!button || !stillHere() || button.disabled) return;
      const { lg: k, id } = button.dataset;
      button.disabled = true;
      try {
        if (k === 'tab') return await open(id, horizon);
        if (k === 'refresh') return await open(tab, horizon);
        if (k === 'stock') return await Stocks.open();
        if (k === 'team') return await Equipe.open();
        if (k === 'suggest' || k === 'new') return prepare(d, edit, send, k === 'new' ? undefined : id);
        if (k === 'csv') return download(by(d.orders, id));
        if (k === 'cancel')
          return edit(
            'Annuler le reliquat de ' + by(d.orders, id).code,
            intro('Les réceptions déjà enregistrées sont conservées. Informez le fournisseur séparément.') +
              text('reason', 'Motif', '', 250),
            (b) => send('achat-annulation', { ...b, id }),
            'Annuler le reliquat',
          );
        if (k === 'receive') {
          const [orderId, itemId] = id.split('/'),
            o = by(d.orders, orderId),
            l = o.lines.find((x) => x.itemId === itemId);
          return edit(
            'Réception · ' + o.code,
            intro(
              `${esc(title(l))} · Saisissez une ligne par bon et par lot. La quantité entre immédiatement au dépôt.`,
            ) +
              qty('qty', 'Quantité reçue', l.qty - l.received, 1, l.qty - l.received) +
              date('date', 'Reçu le', d.date, true, `min="${o.date}" max="${d.date}"`) +
              text('voucher', 'N° de bon de livraison') +
              text('invoice', 'N° de facture', '', 120, false) +
              text('lot', 'N° de lot', '', 100, false),
            (b) => send('achat-reception', { ...b, id: orderId, itemId, qty: +b.qty }),
            'Entrer au dépôt',
          );
        }
        if (k === 'lot') {
          if (!d.items.length) return toast('Créez d’abord une référence dans Stocks et chargement.');
          return edit(
            'Déclarer un lot existant',
            intro(
              'Cette saisie n’augmente pas le stock. Pour un nouvel achat, utilisez la réception de commande.',
            ) +
              list('itemId', 'Article en stock', d.items, title) +
              text('code', 'N° de lot', '', 100) +
              qty('qty', 'Quantité initiale', '', 1, 99999) +
              date('date', 'Reçu le', d.date, true, `max="${d.date}"`),
            (b) => send('lot-creation', { ...b, qty: +b.qty }),
          );
        }
        if (k === 'trace') {
          const l = by(d.lots, id),
            isPiece = l.kind === 'piece';
          const devices = d.devices.filter(
            (e) =>
              !e.retired &&
              (isPiece
                ? key(e.model) === key(l.ref)
                : e.power.some((p) => p.kind === l.kind && key(p.ref) === key(l.ref))),
          );
          if (!devices.length) return toast('Aucun équipement actif compatible avec cette référence.');
          return edit(
            'Pose · ' + lotName(l),
            list('equipmentId', 'Équipement concerné', devices, device) +
              qty('qty', 'Quantité utilisée', 1, 1, isPiece ? 1 : Math.min(99999, l.qty - l.used)) +
              date('date', 'Pose le', d.date, true, `min="${l.date}" max="${d.date}"`),
            (b) => send('lot-pose', { ...b, id, qty: +b.qty }),
          );
        }
        if (k === 'recall')
          return edit(
            'Rappel · ' + lotName(by(d.lots, id)),
            intro(
              'Isolez les articles restants. Le rappel ferme définitivement les nouvelles poses de ce lot. Les sites à vérifier seront affichés ici. Aucun client ne sera contacté automatiquement.',
            ) + text('reason', 'Motif du rappel', '', 250),
            (b) => send('lot-rappel', { ...b, id }),
            'Confirmer le rappel',
          );
        if (k === 'review')
          return edit(
            'Contrôle après rappel',
            intro(esc(device(by(d.devices, by(d.traces, id).equipmentId)))) +
              text('result', 'Action menée sur cet appareil', '', 250),
            (b) => send('lot-verification', { ...b, id }),
            'Marquer vérifié',
          );
        if (k === 'warranty') return warrantyEditor(d, edit, send);
        if (k === 'return') {
          const w = by(d.warranties, id);
          const { rows } = await request('stocks/guarantees');
          if (!stillHere() || !home.isConnected) return;
          const e = by(rows, w.equipmentId);
          if (!e || !e.retired || e.serial !== w.serial)
            throw Error('Matériel modifié. Actualisez la liste.');
          return edit(
            'Retour fournisseur',
            intro(join(w.supplier, w.serial, w.invoice)) +
              text('rma', 'N° de retour') +
              (e.returned
                ? ''
                : select(
                    'condition',
                    'État de la pièce',
                    option('defect', 'Défectueuse') +
                      option('check', 'À vérifier') +
                      option('intact', 'Intacte'),
                  )) +
              '<label class="checkbox span"><input type="checkbox" required> Je confirme le retour au fournisseur.</label>',
            (b) => send('garantie-retour', { ...b, id, token: e.token, confirm: true }),
          );
        }
        if (k === 'vehicle') return vehicleEditor(d, edit, send, id);
        if (k === 'event') return vehicleEvent(d, edit, send, id);
        if (k === 'retire')
          return edit(
            'Retirer le véhicule',
            intro(
              'L’affectation conducteur sera retirée. Contrôlez séparément la restitution du stock de ' +
                esc(by(d.fleet, id).label) +
                '.',
            ),
            () => send('flotte-retrait', { id }),
            'Retirer de la flotte',
          );
        if (k === 'mission') return subcontract(d, edit, send);
        if (k === 'decision') {
          const m = by(d.missions, id),
            j = by(d.jobs, m.jobId),
            linked = j && j.userId === m.userId;
          return edit(
            'Décision · ' + m.firm,
            intro(linked ? esc(visit(j)) : 'La visite a été réattribuée ou supprimée.') +
              select(
                'status',
                'Décision',
                linked
                  ? option('', 'Choisir') +
                      option('approved', 'Valider les travaux') +
                      option('rejected', 'Refuser les travaux')
                  : option('withdrawn', 'Retirer la mission'),
              ) +
              text('result', 'Motif de la décision', '', 250),
            (b) => send('prestataire-decision', { ...b, id }),
          );
        }
      } catch (err) {
        failure(err);
      } finally {
        button.disabled = false;
      }
    };
  }
  return { open };
})();
