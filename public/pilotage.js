// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Pilotage = (() => {
  const siteName = (id) => byId('clients', id)?.name || 'Site indisponible';
  const controls = {
    late: ['Interventions en retard', 'Planning', () => navigate('planning')],
    due: ['Contrats à 90 jours', 'Renouvellements', () => Gestion.open()],
    unpaid: ['Factures échues', 'Voir les soldes', () => Facturation.open()],
    urgent: ['SAV urgents', 'Dossiers SAV', () => Controles.open()],
    shortage: ['Achats à prévoir', 'Préparer les achats', () => Logistique.open()],
    unbilled: ['Visites à facturer ou vérifier', 'Facturation', () => Facturation.open()],
    alerts: ['Alertes du parc', 'Carnet de santé', (id) => Parc.open(id)],
  };
  const action = (k, text, primary = false) =>
    `<button class="btn${primary ? ' primary' : ''}" type="button" data-pil="${k}">${esc(text)}</button>`;
  const tags = () =>
    `<div class="pil-actions">${action('urgence', 'Insérer une urgence', true)}${action('regrouper', 'Regrouper des visites')}</div>`;
  const siteChoice = (id, initial) =>
    db.clients.map((c) => option(c.id, [c.name, c.city].filter(Boolean).join(' · '), id || initial)).join('');
  const groupName = (id) =>
    id.startsWith('sav-') ? 'Dépannage' : id.startsWith('prev-') ? 'Prévention' : 'Maintenance';
  async function open(mode = '', clientId = '', caseId = '') {
    if (!admin || !db.extensions) return;
    const d = await request('pilotage/state');
    if (!admin || !db.extensions) return;
    function overview() {
      show(
        'Pilotage de l’activité',
        `<section id="pil-board">${tags()}<div class="pil-grid">${Object.entries(controls)
          .map(
            ([k, [name]]) =>
              `<button type="button" data-card="${k}" class="${d.cards[k].length ? 'has-value' : ''}"><strong>${d.cards[k].length}</strong><span>${name}</span></button>`,
          )
          .join('')}</div>
 <div id="pil-details"></div>${errorBox}</section>`,
        null,
        'wide',
      );
      const board = $('#pil-board');
      const details = (k) => {
        for (const b of board.querySelectorAll('[data-card]'))
          b.setAttribute('aria-pressed', String(b.dataset.card === k));
        const [title, label, link] = controls[k];
        const rows = d.cards[k];
        $('#pil-details').innerHTML =
          `<div class="pil-actions"><h3>${title}</h3>${action('visit', label)}</div>
 ${k === 'unbilled' ? '<p>Visites sans facture reliée, hors forfaits connus. Vérifiez aussi les documents externes et les factures saisies librement.</p>' : ''}
 ${k === 'shortage' ? '<p>Prévision des besoins du dépôt sur 30 jours.</p>' : ''}
 ${
   rows
     .map(
       (
         r,
         i,
       ) => `<div class="pil-entry"><div><b>${esc(r.clientId ? siteName(r.clientId) : r.label)}</b><small>${join(r.clientId ? r.label : '', r.day ? format(r.day) : '', r.qty ? 'À prévoir · ' + r.qty : '', r.balance ? money(r.balance / 100) : '')}</small></div>
 ${r.clientId ? action('site-' + i, k === 'urgent' && r.available ? 'Dépanner' : 'Voir le site') : ''}</div>`,
     )
     .join('') || '<p>Aucun élément à traiter.</p>'
 }`;
        board.onclick = async (e) => {
          const card = e.target.closest('[data-card]')?.dataset.card;
          if (card) return details(card);
          const task = e.target.closest('[data-pil]')?.dataset.pil;
          try {
            if (task === 'visit') await link(rows[0]?.clientId);
            if (task === 'regrouper' || task === 'urgence') edit(task, {});
            if (task?.startsWith('site-')) {
              const item = rows[Number(task.slice(5))];
              if (k === 'urgent' && item.available)
                edit('urgence', { clientId: item.clientId, caseId: item.id });
              else await Parc.open(item.clientId);
            }
          } catch (err) {
            failure(err);
          }
        };
      };
      details(Object.keys(controls).find((k) => d.cards[k].length) || 'late');
    }
    function edit(kind, initial) {
      const urgent = kind === 'urgence';
      const id = initial.clientId || db.clients[0]?.id;
      const checks = urgent
        ? ''
        : `<section class="span"><h3>Visites à comparer</h3><p>Choisissez les arrêts à tenter sur une seule tournée. Les visites déjà fixées conservent leur horaire. La durée de maintenance du site sert pour les dépannages et les contrôles préventifs.</p>
 <input type="search" class="pil-search" placeholder="Site, ville, type…" aria-label="Filtrer les visites">
 <div class="pil-checks">${d.candidates.map((c) => `<label class="checkbox"><input type="checkbox" name="ids" value="${esc(c.id)}" ${initial.ids?.includes(c.id) ? 'checked' : ''}><span><b>${join(siteName(c.clientId), byId('clients', c.clientId)?.city)}</b><small>${join(c.label, c.duration + ' min', c.day ? 'Échéance ' + format(c.day) : '')}</small></span></label>`).join('') || '<p>Aucune maintenance en attente, alerte ou visite SAV compatible. Vérifiez les durées des sites.</p>'}</div></section>`;
      show(
        urgent ? 'Insérer un dépannage' : 'Regrouper des visites',
        `<form id="pil-form" class="metier-form">
 ${field('date', 'Jour de la tournée', initial.date || d.day, 'date', `min="${d.day}" required`)}
 ${field('after', 'Intervenir à partir de', initial.after, 'time')}
 ${select(
   'userId',
   'Qui comparer ?',
   option('all', 'Toute l’équipe') +
     db.users
       .filter((u) => u.active)
       .map((u) => option(u.id, u.name, initial.userId))
       .join(''),
 )}
 ${field('perKm', 'Coût du véhicule (€ par km)', initial.perKm ?? '', 'number', 'min="0" max="1000" step="0.001"')}
 ${
   urgent
     ? select('clientId', 'Site', siteChoice(id), true) +
       select('caseId', 'Origine', option('new', 'Nouveau dépannage')) +
       field(
         'duration',
         'Durée en minutes',
         initial.duration || byId('clients', id)?.maintenanceMinutes,
         'number',
         'min="1" max="1440" required',
       ) +
       field('part', 'Référence requise dans le véhicule', initial.part, 'text', 'maxlength="250"') +
       field('qty', 'Quantité nécessaire', initial.qty || 1, 'number', 'min="1" max="10000" required') +
       field('reason', 'Consigne', initial.reason, 'area', 'maxlength="350"', true)
     : checks
 }
 <small class="span">Simulation locale sans position en direct. Les règles du planning et les pièces indiquées sur la fiche du site sont prises en compte.</small>
 ${errorBox}<div class="actions">${submit('Comparer les tournées')}</div></form>`,
        overview,
        'wide',
      );
      const form = $('#pil-form'),
        e = form.elements;
      if (urgent) {
        const cases = (caseId) => {
          e.caseId.innerHTML =
            option('new', 'Nouveau dépannage') +
            d.repairs
              .filter((r) => r.available && r.clientId === e.clientId.value)
              .map((r) => option(r.id, 'SAV ' + r.id.slice(0, 8) + ' · ' + r.priority, caseId))
              .join('');
          e.caseId.onchange = () => {
            const repair = d.repairs.find((r) => r.id === e.caseId.value);
            e.part.value = repair?.part || '';
            e.reason.required = !repair;
          };
          e.caseId.onchange();
        };
        cases(initial.caseId);
        if (initial.part !== undefined) e.part.value = initial.part;
        e.clientId.onchange = () => {
          cases('');
          e.duration.value = byId('clients', e.clientId.value)?.maintenanceMinutes || '';
          e.reason.value = '';
        };
      } else {
        const box = form.querySelector('.pil-search');
        box.oninput = () => {
          for (const l of form.querySelectorAll('.pil-checks label'))
            l.hidden = !findText(l.textContent, box.value);
        };
      }
      onSubmit(form, async (raw) => {
        const input = {
          ...raw,
          kind,
          userId: raw.userId === 'all' ? '' : raw.userId,
          perKm: raw.perKm === '' ? null : Number(raw.perKm),
        };
        if (urgent) {
          input.caseId = raw.caseId === 'new' ? '' : raw.caseId;
          input.duration = Number(raw.duration);
          input.qty = Number(raw.qty);
        } else input.ids = new FormData(form).getAll('ids');
        const result = await request('pilotage/preview', input);
        compare(input, result);
      });
    }
    function compare(input, result) {
      const metric = (name, b, a) => `<div><small>${name}</small><del>${esc(b)}</del><b>${esc(a)}</b></div>`;
      const journey = (b, a) =>
        `<div class="pil-metrics">${metric('Kilomètres', b.km, a.km)}${metric('Route', b.drive + ' min', a.drive + ' min')}${metric('Travail sur site', b.work + ' min', a.work + ' min')}${metric('Amplitude', b.span + ' min', a.span + ' min')}${a.cost == null ? '' : metric('Véhicule', money(b.cost / 100), money(a.cost / 100))}</div>`;
      show(
        'Comparaison du ' + format(input.date),
        `<section id="pil-results"><p>Estimations locales, hors trafic. Les chiffres barrés indiquent la situation actuelle. Seuls les arrêts ajoutés en vert seront planifiés après confirmation.</p>
 ${
   result.offers
     .map(
       (o, i) => `<article><h3>${esc(o.name)} · ${o.changes.length} ajout(s)</h3>
 ${o.partial ? '<p class="pil-warn">Départ non renseigné. Trajets du domicile et retour exclus. Vérifiez le délai d’arrivée.</p>' : ''}
 ${journey(o.before, o.after)}<p>Service estimé de ${o.after.start} à ${o.after.end}</p>
 <ol>${o.route.map((r) => `<li class="${r.added ? 'pil-added' : ''}">${join(r.time, siteName(r.clientId), byId('clients', r.clientId)?.city, r.duration + ' min', r.added ? (input.kind === 'urgence' ? 'Dépannage' : groupName(o.changes.find((c) => c.clientId === r.clientId)?.id || '')) : 'Déjà prévu')}</li>`).join('')}</ol>
 ${o.skipped.map((row) => `<small>${join(siteName(row.clientId), row.error)}</small>`).join('')}
 ${action('apply-' + i, 'Retenir cette tournée', true)}</article>`,
     )
     .join('') || '<h3>Aucune insertion possible</h3>'
 }
 ${result.blocked.map((b) => `<p>${join(b.name, b.error)}</p>`).join('')}${errorBox}${action('again', 'Modifier la simulation')}</section>`,
        () => edit(input.kind, input),
        'wide',
      );
      const root = $('#pil-results');
      root.onclick = async (e) => {
        const key = e.target.closest('[data-pil]')?.dataset.pil;
        if (key === 'again') return edit(input.kind, input);
        if (!key?.startsWith('apply-')) return;
        const { name, userId, stamp, changes } = result.offers[Number(key.slice(6))];
        if (!confirm(`Ajouter ${changes.length} visite(s) au planning de ${name} le ${format(input.date)} ?`))
          return;
        const controls = root.querySelectorAll('button');
        controls.forEach((b) => (b.disabled = true));
        try {
          await request('pilotage/apply', { input, userId, stamp, confirm: true });
          await load();
          render();
          hide();
          toast('Planning mis à jour. Pensez à confirmer les rendez-vous avec les clients.');
        } catch (err) {
          failure(err);
          controls.forEach((b) => (b.disabled = false));
        }
      };
    }
    if (mode === 'urgence' || mode === 'regrouper') edit(mode, { clientId, caseId });
    else overview();
  }
  return { open };
})();
