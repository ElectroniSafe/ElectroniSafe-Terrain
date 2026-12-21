// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Gestion = (() => {
  const euros = (c) => money(c / 100);
  const action = (name, label, id = '') =>
    `<button type="button" class="btn slim" data-gestion="${name}" data-id="${esc(id)}">${esc(label)}</button>`;
  const price = (key, label, value = '') =>
    field(key, label, value, 'number', 'min="0" step="0.01" required');
  function form(title, html, save, back) {
    show(
      title,
      `<form id="gestion-form" class="metier-form">${html}${errorBox}<div class="actions">${btn('close', 'Annuler')}${submit('Enregistrer')}</div></form>`,
      back,
      'wide',
    );
    onSubmit($('#gestion-form'), save);
  }
  function csv(rows) {
    const body = rows
      .map((row) =>
        row
          .map((cell) => {
            const val = String(cell ?? '');
            return (
              '"' +
              (typeof cell === 'string' && /^[\s]*[=@+\-]/.test(val) ? "'" : '') +
              val.replaceAll('"', '""') +
              '"'
            );
          })
          .join(';'),
      )
      .join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', body], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'facturation-' + now() + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function open(tab = 'contrats') {
    if (!admin) return;
    const d = await request('gestion/state');
    if (!admin) return;
    const back = () => open(tab);
    const post = async (verb, data, destination = tab) => {
      await request('gestion/' + verb, data);
      await load();
      paint();
      await open(destination);
    };
    const documentForm = (c) => {
      const start = c ? shift(c.end, 1) : '';
      const until = c ? shift(Number(start.slice(0, 4)) + 1 + start.slice(4), -1) : '';
      form(
        c ? 'Proposer un renouvellement' : 'Nouveau document',
        (c
          ? `<p class="span">${siteName(c)} · ${esc(c.number)} · ${c.visits} visite(s) par an · ${money(c.hourlyRate || 0)}/h HT</p>` +
            field('start', 'Du', start, 'date', 'required') +
            field('end', 'Au', until, 'date', 'required')
          : select(
              'clientId',
              'Site',
              option('', 'Choisir') + db.clients.map((o) => option(o.id, o.name + ' · ' + o.city)).join(''),
            ) +
            select('kind', 'Document', option('devis', 'Devis') + option('facture', 'Facture déjà émise'))) +
          field('number', c ? 'N° du futur contrat' : 'Référence', '', 'text', 'maxlength="80" required') +
          price('amount', 'Montant HT (€)', c?.amount) +
          field('description', 'Détail destiné au client', '', 'area', 'required maxlength="3000"', true) +
          check('shared', 'Présenter dans l’espace client') +
          '<p class="span metier-notice">Le montant est exprimé hors taxes. Pour une facture, reportez les références du document comptable existant.</p>',
        (b) =>
          post(
            'document',
            {
              ...b,
              ...(c
                ? { kind: 'renouvellement', contractId: c.id, version: c.version, clientId: c.clientId }
                : {}),
              amount: +b.amount,
              shared: !!b.shared,
            },
            'documents',
          ),
        back,
      );
    };
    const costs = (j) => {
      const g = j.detail;
      form(
        'Coût de la visite',
        `<p class="span metier-notice">${siteName(j)} · ${format(j.day)} · ${j.estimate} min prévues · ${j.measured == null ? 'sans pointage' : j.measured + ' min mesurées'}<br>${j.parts ? `Pièces valorisées ${euros(j.parts.cents)} · ${j.parts.unknown} unité(s) à vérifier` : 'Saisir le coût des pièces.'} Vérifiez les coûts avant validation.</p>` +
          field('minutes', 'Sur place (min)', g?.minutes ?? j.measured ?? '', 'number', 'min="0" required') +
          field('drive', 'Route (min)', g?.drive ?? '', 'number', 'min="0" required') +
          price('km', 'Distance imputée (km)', g?.km) +
          price('perKm', 'Coût au km (€)', g ? g.perKm / 100 : '') +
          price('hour', 'Coût horaire chargé (€)', g ? g.hour / 100 : '') +
          price(
            'parts',
            'Total pièces HT (€)',
            g ? g.parts / 100 : j.parts && !j.parts.unknown ? j.parts.cents / 100 : '',
          ) +
          (j.contractId && j.amount
            ? check('extra', `Ajouter ${euros(j.amount)} de main-d’œuvre facturée en supplément`, g?.extra)
            : ''),
        (b) =>
          post('cost', {
            id: j.id,
            minutes: +b.minutes,
            drive: +b.drive,
            km: +b.km,
            hour: +b.hour,
            perKm: +b.perKm,
            parts: +b.parts,
            extra: !!b.extra,
          }),
        back,
      );
    };
    const tabs = [
      ['contrats', 'Contrats'],
      ['visites', 'Coûts des visites'],
      ['documents', 'Devis et factures'],
    ];
    const result =
      tab === 'contrats'
        ? d.contracts
            .map((row) => {
              const c = byId('contracts', row.id);
              if (!c) return '';
              const proposed = d.docs.find((x) => x.contractId === c.id && !x.cancelled);
              return `<section class="metier-item"><b>${siteName(c)} · ${esc(c.number)}</b> <strong class="metier-note">${row.alert}</strong>
  <small>Fin le ${format(c.end)} · ${c.paid ? 'Payé' : 'À encaisser'}${row.last ? ' · Relancé le ' + format(row.last) : ''}</small>
  <p>Revenu HT ${euros(row.revenue)} · Coûts renseignés ${euros(row.costs)}<br>${row.margin == null ? `Marge en attente de ${row.incomplete} coût(s) de visite` : `Marge sur coûts saisis ${euros(row.margin)}`}</p>
  <div class="metier-bar">${proposed ? action('documents', proposed.renewed ? 'Renouvelé' : 'Offre existante') : action('propose', 'Renouveler', c.id)}${!c.paid && c.amount > 0 && d.mail ? action('remind', 'Relancer par courriel', c.id) : ''}</div></section>`;
            })
            .join('')
        : tab === 'visites'
          ? d.jobs
              .map(
                (j) => `<section class="metier-item"><b>${siteName(j)} · ${format(j.day)}</b>
 <small>Prévu ${j.estimate} min · ${j.measured == null ? 'Sans pointage' : j.measured + ' min mesurées'} · ${j.cost === null ? 'Coûts manquants' : euros(j.cost)}</small><div class="metier-bar">${action('cost', 'Renseigner les coûts', j.id)}</div></section>`,
              )
              .join('')
          : d.docs
              .map(
                (
                  o,
                ) => `<section class="metier-item"><b>${siteName(o)} · ${esc(cap(o.kind))} ${esc(o.number)}</b> · ${money(o.amount)} HT
 <small>${format(o.date)} · ${o.cancelled ? 'Retiré' : o.shared ? 'Visible dans l’espace client' : 'Interne'}${o.accepted ? ' · Accord du ' + format(o.accepted.slice(0, 10)) : ''}${o.renewed ? ' · Contrat créé' : ''}</small>
 <p class="preserve">${esc(o.description)}</p><div class="metier-bar">${o.cancelled ? '' : action('share', o.shared ? 'Masquer' : 'Partager dans l’espace client', o.id) + (!o.accepted ? action('cancel', 'Retirer', o.id) + (o.kind !== 'facture' ? action('proof', 'Accord reçu hors portail', o.id) : '') : o.kind === 'renouvellement' && !o.renewed ? action('renew', 'Créer le contrat', o.id) : '')}</div></section>`,
              )
              .join('');
    show(
      'Contrats et facturation',
      `<div class="metier-bar">${tabs.map(([k, t]) => (k === tab ? `<b class="metier-note">${t}</b>` : action(k, t))).join('')}</div>
 <div class="metier-bar">${action('new', 'Ajouter un document')}${db.extensions ? action('commerce', 'Devis détaillés et prévisions') : ''}${action('billing', 'Facturation et avoirs')}${action('csv', 'Export de facturation')}</div>${errorBox}
 ${tab === 'contrats' ? `<p class="metier-notice">Échéances à 90, 60 et 30 jours. La marge utilise les coûts saisis pour les visites clôturées. ${d.mail ? '' : 'Relais de courriel indisponible.'}</p>` : ''}${result || empty('Aucun élément')}`,
      Outils.open,
      'wide',
    );
    modal.querySelectorAll('[data-gestion]').forEach(
      (button) =>
        (button.onclick = async () => {
          const { gestion: a, id } = button.dataset;
          const doc = d.docs.find((o) => o.id === id);
          const c = byId('contracts', id);
          button.disabled = true;
          try {
            if (tabs.some(([k]) => k === a)) await open(a);
            if (a === 'new') documentForm();
            if (a === 'billing') await Facturation.open();
            if (a === 'commerce' && db.extensions) await Commerce.open();
            if (a === 'propose') documentForm(c);
            if (a === 'cost') costs(d.jobs.find((j) => j.id === id));
            if (a === 'proof')
              form(
                'Accord hors portail',
                field('proof', 'Référence de l’accord écrit', '', 'text', 'required maxlength="160"', true),
                (b) => post('agreement', { id, proof: b.proof }),
                back,
              );
            if (
              a === 'renew' &&
              confirm('Créer ce contrat et générer les visites prévues sans les affecter ?')
            )
              await post(a, { id }, 'contrats');
            if (
              a === 'share' &&
              confirm(doc.shared ? 'Masquer ce document ?' : 'Rendre ce document visible aux accès du site ?')
            )
              await post(a, { id, shared: !doc.shared });
            if (a === 'cancel' && confirm('Retirer ce document ?')) await post(a, { id });
            if (a === 'remind') {
              // Destinataire choisi par le serveur : courriel du client, sinon celui du site.
              const email = d.contracts.find((x) => x.id === id)?.recipient;
              if (!email) throw Error('Aucun courriel du client ni du site.');
              if (confirm(`Relancer ${email} pour le contrat ${c.number} de ${money(c.amount)} HT ?`))
                await post(a, { id, version: c.version, confirm: email });
            }
            if (a === 'csv')
              csv([
                ['Type', 'Site', 'Référence', 'Date', 'Montant HT (€)', 'Statut'],
                ...db.contracts.map((k) => [
                  'Contrat',
                  customer(k)?.name,
                  k.number,
                  k.start,
                  k.amount,
                  k.paid ? 'Payé' : 'À encaisser',
                ]),
                ...d.jobs
                  .filter((j) => j.amount)
                  .map((j) => [
                    'Visite',
                    customer(j)?.name,
                    j.id,
                    j.day,
                    j.amount / 100,
                    j.contractId && !j.detail?.extra ? 'Vérifier couverture' : 'Temps facturable',
                  ]),
                ...d.docs
                  .filter((o) => !o.cancelled && o.kind !== 'renouvellement')
                  .map((o) => [
                    o.kind,
                    customer(o)?.name,
                    o.number,
                    o.date,
                    o.amount,
                    o.accepted ? 'Accepté' : 'Référencé',
                  ]),
              ]);
          } catch (e) {
            failure(e);
          } finally {
            button.disabled = false;
          }
        }),
    );
  }
  return { open };
})();
Outils.register(
  'Contrats et facturation',
  'Échéances, marges, devis et relances.',
  'wallet',
  Gestion.open,
  () => admin,
);
