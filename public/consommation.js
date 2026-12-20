// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Consommation = (() => {
  const key = (unit) => unit.kind + ':' + unit.ref.trim().normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
  function anniversary(day, months) {
    const d = new Date(day + 'T00:00:00Z');
    const n = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
    d.setUTCDate(Math.min(n, d.getUTCDate()));
    return d.toISOString().slice(0, 10);
  }

  const origins = {
    entreprise: 'Seuil entreprise',
    fabricant: 'Remplacement préconisé par le fabricant',
    inconnu: 'Seuil inconnu',
  };
  const bases = {
    rapport: 'Changement précédent',
    fiche: 'Dernière date enregistrée',
    installation: 'Installation',
    remplacement: 'Pose en remplacement',
    inconnu: 'Date de départ inconnue',
  };
  const modelName = (e) => [e.brand, e.model || e.name].filter(Boolean).join(' · ');
  const modelKey = (e) => modelName(e).normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
  const diff = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  const months = (value) => (Number.isInteger(value) && value > 0 && value <= 240 ? value : null);
  function benchmark(plan) {
    const companyMonths = months(plan?.months);
    const source = typeof plan?.source === 'string' ? plan.source.trim() : '';
    const manufacturerMonths = source ? months(plan?.replacementMonths) : null;
    const autonomyMonths = source ? months(plan?.autonomyMonths) : null;
    const origin = companyMonths ? 'entreprise' : manufacturerMonths ? 'fabricant' : 'inconnu';
    return {
      origin,
      source,
      companyMonths,
      manufacturerMonths,
      autonomyMonths,
      months: companyMonths || manufacturerMonths,
    };
  }
  function comparison(common, used, plan, baseline) {
    const plannedQty = plan?.qty ?? null;
    const excess = plannedQty && used.qty ? Math.max(0, used.qty - plannedQty) : null;
    const threshold = benchmark(plan);
    const previous = baseline?.date;
    const expected = previous && threshold.months ? anniversary(previous, threshold.months) : null;
    const elapsed = previous ? diff(previous, common.date) : null;
    const expectedDays = expected ? diff(previous, expected) : null;
    const early = expected ? Math.max(0, diff(common.date, expected)) : null;
    const flags = [];
    if (excess) flags.push(`${used.qty} au lieu de ${plannedQty}`);
    if (early) flags.push(`Remplacement ${early} j avant le seuil de ${threshold.months} mois`);
    return {
      ...common,
      kind: used.kind,
      ref: used.ref,
      qty: used.qty,
      plannedQty,
      excess,
      ...threshold,
      previous,
      basis: baseline?.basis || 'inconnu',
      expected,
      elapsed,
      expectedDays,
      early,
      flags,
    };
  }
  // Comparer les lignes archivées à la configuration de l'appareil lors de la
  // clôture, même si son modèle ou sa fiche ont changé depuis.
  function history(jobs) {
    const last = new Map(),
      previousKind = new Map(),
      unknownKind = new Map(),
      swaps = new Map(),
      retired = new Set(),
      rows = [];
    const visits = jobs
      .filter((j) => !j.archivedOn && j.status === 'done' && j.snapshot)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time) || a.id.localeCompare(b.id));
    for (const job of visits)
      for (const line of job.lines) {
        const next = line.replacement?.next?.id;
        if (next) {
          swaps.set(next, job.date);
          retired.add(line.equipmentId);
        }
      }
    for (const job of visits) {
      const equipment = new Map(job.snapshot.equipment.map((e) => [e.id, e]));
      for (const line of job.lines) {
        const item = equipment.get(line.equipmentId);
        if (!item) continue;
        const common = {
          id: job.id,
          site: job.snapshot.client.name,
          clientId: job.clientId,
          item,
          date: job.date,
          user: job.snapshot.user.name,
          retired: retired.has(item.id) || !!item.retiredOn,
        };
        const changes = line.changes || [];
        if (line.battery && !changes.some((c) => c.kind === 'pile')) {
          rows.push(comparison(common, { kind: 'pile', ref: '', qty: 0 }));
          previousKind.set(item.id + ':pile', job.date);
          unknownKind.set(item.id + ':pile', job.date);
        }
        for (const used of changes) {
          const id = item.id + ':' + key(used);
          const field = item.id + ':' + used.kind;
          const refs = (item.power || []).filter((p) => p.kind === used.kind);
          const plan = refs.find((c) => key(c) === key(used));
          const swap = swaps.get(item.id);
          const installed = swap || item.installed;
          const baseline = [];
          const prev = last.get(id);
          if (prev && (!unknownKind.has(field) || prev >= unknownKind.get(field)))
            baseline.push({ date: prev, basis: 'rapport' });
          const historic = line.previousDates?.[used.kind];
          // Une date globale ne remplace jamais l'historique d'une autre référence.
          if (
            plan &&
            refs.length === 1 &&
            historic &&
            historic !== previousKind.get(field) &&
            historic < job.date &&
            (!installed || historic >= installed)
          ) {
            baseline.push({ date: historic, basis: 'fiche' });
          }
          // La première pose sert de repère seulement pour une alimentation prévue sur
          // cet appareil. Sa mise en service ne compte pas comme un changement précoce.
          if (plan && installed && installed < job.date && !prev && !unknownKind.has(field)) {
            baseline.push({
              date: installed,
              basis: swap || item.replaces ? 'remplacement' : 'installation',
            });
          }
          const start = baseline.sort((a, b) => b.date.localeCompare(a.date))[0];
          rows.push(comparison(common, used, plan, start));
          last.set(id, job.date);
        }
        // Plusieurs références d'un même type changées dans une seule intervention
        // doivent toutes bénéficier du même repère de mise en service.
        for (const used of changes) previousKind.set(item.id + ':' + used.kind, job.date);
      }
    }
    return rows.reverse();
  }
  function alerts(warn) {
    const excluded = new Set(db.retired.map((e) => e.id));
    const recent = anniversary(now(), -12);
    const items = new Map();
    for (const row of history(db.jobs)) {
      if (!row.flags.length || row.retired || row.date < recent || excluded.has(row.item.id)) continue;
      if (!items.has(row.item.id)) items.set(row.item.id, new Map());
      const alerts = items.get(row.item.id);
      if (!alerts.has(key(row))) alerts.set(key(row), row);
    }
    for (const [id, signals] of items) {
      const row = signals.values().next().value;
      const more = signals.size > 1 ? ' · +' + (signals.size - 1) + ' autre(s) référence(s)' : '';
      warn(
        'usage:' + id,
        'battery-low',
        row.site,
        [row.item.model || row.item.name, row.item.location, row.ref, row.flags.join(' · ')]
          .filter(Boolean)
          .join(' · ') + more,
        'amber',
      );
    }
  }
  function pane() {
    const selected = [...db.equipment, ...db.retired].find((e) => e.id === filter);
    return (
      titlebar(
        'Piles & batteries',
        'Consommation déclarée dans les rapports clôturés.',
        `<button id="export-usage" class="btn">${icon('file-text')}Exporter en CSV</button>`,
      ) +
      `
   <div id="power-view">
   <div class="panel power-filters">
    <label class="field"><span>Du</span><input type="date" id="usage-from" value="${selected ? '' : anniversary(now(), -12)}"></label>
    <label class="field"><span>Au</span><input type="date" id="usage-to" value="${now()}"></label>
    <label class="field"><span>Site</span><select id="usage-site"><option value="">Tous les sites</option>${[
      ...db.clients,
    ]
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
      .map((c) => option(c.id, c.name, selected?.clientId))
      .join('')}</select></label>
    <label class="field"><span>Équipement</span><select id="usage-device"></select></label>
    <label class="field"><span>Référence</span><select id="usage-ref"></select></label>
    <label class="field"><span>Modèle</span><select id="usage-model"></select></label>
    <label class="field"><span>Alimentation</span><select id="usage-kind"><option value="">Tous les types</option><option value="pile">Piles</option><option value="batterie">Batteries</option></select></label>
    <label class="field"><span>Seuil de durée</span><select id="usage-origin"><option value="">Toutes les origines</option><option value="entreprise">Entreprise</option><option value="fabricant">Fabricant documenté</option><option value="inconnu">Inconnu</option></select></label>
    <label class="field"><span>Motif</span><select id="usage-reason"><option value="">Tous les motifs</option><option value="quantity">Quantité dépassée</option><option value="delay">Remplacement précoce</option><option value="incomplete">Comparaison incomplète</option><option value="retired">Matériel remplacé</option></select></label>
    <button class="link" id="clear-usage">Réinitialiser</button>
   </div>
   <div id="power-body"></div></div>`
    );
  }
  function filtered(rows, { site, device, ref, from, to, flagged, model, kind, origin, reason }) {
    return rows.filter(
      (row) =>
        (!site || row.clientId === site) &&
        (!device || row.item.id === device) &&
        (!ref || key(row) === ref) &&
        (!kind || row.kind === kind) &&
        (!model || modelKey(row.item) === model) &&
        (!origin || row.origin === origin) &&
        (!reason ||
          (reason === 'quantity' && row.excess > 0) ||
          (reason === 'delay' && row.early > 0) ||
          (reason === 'incomplete' && (!row.expected || !row.plannedQty)) ||
          (reason === 'retired' && row.retired)) &&
        (!from || row.date >= from) &&
        (!to || row.date <= to) &&
        (flagged !== '1' || row.flags.length),
    );
  }
  function csv(rows) {
    const safe = (s) => {
      const text = String(s ?? '').replace(/[\n\r\t]+/g, ' ');
      return '"' + (/^\s*[=+\-@]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"';
    };
    return (
      '\ufeff' +
      [
        [
          'Date',
          'Site',
          'Équipement',
          'Marque',
          'Modèle',
          'N° de série',
          'Emplacement',
          'Type',
          'Référence',
          'Quantité',
          'Précédent',
          'À vérifier',
          'Intervenant',
          'Rapport',
          'Quantité prévue par élément',
          'Dépassement de quantité',
          'Origine de la date de départ',
          'Durée réelle (j)',
          'Date du seuil',
          'Durée attendue (j)',
          'Avance (j)',
          'Seuil retenu (mois)',
          'Origine du seuil',
          'Seuil entreprise (mois)',
          'Remplacement fabricant (mois)',
          'Autonomie indicative (mois)',
          'Source documentaire',
          'Matériel remplacé',
        ],
        ...rows.map((r) => [
          r.date,
          r.site,
          r.item.name,
          r.item.brand,
          r.item.model,
          r.item.serial,
          r.item.location,
          r.kind,
          r.ref,
          r.qty || '',
          r.previous,
          r.flags.join(' / '),
          r.user,
          r.id,
          r.plannedQty,
          r.excess,
          bases[r.basis],
          r.elapsed,
          r.expected,
          r.expectedDays,
          r.early,
          r.months,
          origins[r.origin],
          r.companyMonths,
          r.manufacturerMonths,
          r.autonomyMonths,
          r.source,
          r.retired ? 'Oui' : '',
        ]),
      ]
        .map((row) => row.map(safe).join(';'))
        .join('\r\n')
    );
  }
  function draw(rows, flagged) {
    const listed = flagged ? rows.filter((r) => r.flags.length) : rows;
    const groups = new Map();
    let piles = 0,
      batteries = 0,
      unknown = 0;
    for (const row of listed) {
      if (!row.qty) {
        unknown++;
        continue;
      }
      const id = key(row);
      if (!groups.has(id)) groups.set(id, { ref: row.ref, kind: row.kind, qty: 0, excess: 0 });
      groups.get(id).qty += row.qty;
      groups.get(id).excess += row.excess || 0;
      if (row.kind === 'pile') piles += row.qty;
      else batteries += row.qty;
    }
    const signals = rows.filter((r) => r.flags.length).length;
    const refs = Array.from(groups.values()).sort((a, b) => b.qty - a.qty);
    const max = refs[0]?.qty || 1;
    const card = (value, title, cls, i) =>
      `<span class="tile ${cls}">${icon(i, 22)}</span><div><small>${title}</small><b>${value}</b></div>`;
    const historyRows = listed.slice(0, 100).map(rowHTML).join('');
    return `<div class="power-kpis">
    <div class="panel">${card(piles, 'Piles remplacées', 'green', 'battery')}</div>
    <div class="panel">${card(batteries, 'Batteries remplacées', 'blue', 'zap')}</div>
    <button type="button" class="panel" id="flag-kpi" aria-pressed="${flagged}">${card(signals, 'Lignes à vérifier', 'amber', 'battery-low')}${icon('chevron-right')}</button>
   </div>
   <div class="power-columns">
    <section class="panel power-mix"><h2>Par référence</h2>
      ${refs.map((group) => `<div><div class="usage-count"><b>${esc(group.ref)}</b><strong>${group.qty}</strong></div><small>${group.kind === 'pile' ? 'Piles' : 'Batteries'}${group.excess ? ' · ' + group.excess + ' en excédent' : ''}</small><div class="usage-bar"><i class="${group.kind}" style="width:${Math.max(1, (group.qty / max) * 100)}%"></i></div></div>`).join('') || '<p>Aucune quantité renseignée.</p>'}
      ${unknown ? `<p>${many(unknown, 'ancien changement', 'anciens changements')} sans quantité, hors totaux.</p>` : ''}
      <div class="usage-key"><b>${icon('battery-low')} À vérifier</b><p>Une quantité supérieure au nombre prévu par appareil ou un remplacement avant le seuil mérite vérification. Le seuil entreprise est prioritaire. À défaut, seule une préconisation de remplacement documentée sert de seuil.</p><p>L’autonomie annoncée reste indicative. Un délai inconnu ne déclenche pas d’alerte.</p></div>
    </section>
    <section class="panel power-history">
      <div class="usage-head"><h2>Historique</h2><label><input id="usage-alerts" type="checkbox" ${flagged ? 'checked' : ''}> À vérifier uniquement</label></div>
      <div id="usage-rows">${historyRows || empty(flagged ? 'Aucun signal pour ces critères' : 'Aucun remplacement pour ces critères', 'Modifiez la période ou les filtres.')}</div>
      ${listed.length > 100 ? '<button type="button" class="link" id="more-usage">Afficher la suite</button>' : ''}
    </section>
   </div>`;
  }

  function rowHTML(row) {
    const e = row.item;
    const quantities = row.plannedQty ? `Prévu · ${row.plannedQty} par élément` : 'Quantité prévue inconnue';
    const actual = row.elapsed != null ? `${row.elapsed} j écoulés` : '';
    const dateSource = row.previous ? `${bases[row.basis]} le ${format(row.previous)}` : bases.inconnu;
    const goal = row.expected ? `${format(row.expected)} · ${row.expectedDays} j attendus` : '';
    const threshold = [origins[row.origin], row.months ? row.months + ' mois' : '', goal]
      .filter(Boolean)
      .join(' · ');
    const extra = [];
    if (row.companyMonths && row.manufacturerMonths)
      extra.push('Remplacement fabricant ' + row.manufacturerMonths + ' mois');
    if (row.autonomyMonths) extra.push('Autonomie indicative ' + row.autonomyMonths + ' mois');
    if (row.source) extra.push('Source · ' + row.source);
    const signals = row.flags.length
      ? `<span class="usage-warning">${icon('clock-alert', 14)} ${esc(row.flags.join(' · '))}</span>`
      : '';
    return act(
      'job:' + row.id,
      `<div class="usage-info"><small>${join(format(row.date), row.site)}</small><b>${join(e.name, e.location, row.retired ? 'Matériel remplacé' : '')}</b><small>${join(e.brand, e.model, e.serial)}</small>
 <span class="usage-reference">${join(dateSource, actual)}</span>
 <span class="usage-threshold">${esc(threshold)}</span>
 ${extra.length ? `<small class="usage-proof">${join(...extra)}</small>` : ''}
 ${signals}</div>
 <div class="usage-qty"><b>${row.qty ? row.qty + ' × ' + esc(row.ref) : 'Non précisé'}</b><small>${row.kind === 'pile' ? 'Piles' : 'Batteries'}</small><small>${esc(quantities)}</small></div>
 ${icon('chevron-right', 17)}`,
      'usage-line',
    );
  }
  function bind() {
    const all = history(db.jobs);
    const site = $('#usage-site'),
      device = $('#usage-device'),
      ref = $('#usage-ref'),
      model = $('#usage-model'),
      kind = $('#usage-kind'),
      origin = $('#usage-origin'),
      reason = $('#usage-reason'),
      from = $('#usage-from'),
      to = $('#usage-to');
    const models = new Map();
    const devices = new Map([...db.equipment, ...db.retired].map((e) => [e.id, e]));
    for (const row of all) {
      if (modelKey(row.item)) models.set(modelKey(row.item), modelName(row.item));
      if (!devices.has(row.item.id)) devices.set(row.item.id, { ...row.item, clientId: row.clientId });
    }
    model.innerHTML =
      '<option value="">Tous les modèles</option>' +
      [...models]
        .sort((a, b) => a[1].localeCompare(b[1], 'fr'))
        .map(([id, name]) => option(id, name))
        .join('');
    function options(selected) {
      device.innerHTML =
        '<option value="">Tous les équipements</option>' +
        [...devices.values()]
          .filter((e) => !site.value || site.value === e.clientId)
          .map((e) =>
            option(
              e.id,
              [e.name, e.location, e.serial, e.retiredOn ? 'Archivé' : ''].filter(Boolean).join(' · '),
              selected,
            ),
          )
          .join('');
    }
    options(filter);
    const refs = new Map();
    for (const r of all) if (r.ref) refs.set(key(r), cap(r.kind) + ' · ' + r.ref);
    ref.innerHTML =
      '<option value="">Toutes les références</option>' +
      [...refs].map(([value, label]) => option(value, label, '')).join('');
    let flagged = false;
    const body = $('#power-body');
    function update() {
      const exportBtn = $('#export-usage');
      if (from.value && to.value && to.value < from.value) {
        exportBtn.disabled = true;
        body.innerHTML = empty('La date de fin doit suivre la date de début.');
        return;
      }
      const criteria = {
        site: site.value,
        device: device.value,
        ref: ref.value,
        model: model.value,
        kind: kind.value,
        origin: origin.value,
        reason: reason.value,
        from: from.value,
        to: to.value,
      };
      const rows = filtered(all, criteria);
      body.innerHTML = draw(rows, flagged);
      const visible = flagged ? rows.filter((row) => row.flags.length) : rows;
      $('#flag-kpi').onclick = $('#usage-alerts').onchange = () => {
        flagged = !flagged;
        update();
      };
      const more = $('#more-usage');
      let shown = 100;
      if (more)
        more.onclick = () => {
          $('#usage-rows').insertAdjacentHTML(
            'beforeend',
            visible
              .slice(shown, shown + 100)
              .map(rowHTML)
              .join(''),
          );
          shown += 100;
          if (shown >= visible.length) more.remove();
        };
      exportBtn.disabled = !visible.length;
      exportBtn.onclick = async () => {
        const params = new URLSearchParams({ ...criteria, flagged: flagged ? '1' : '0' });
        let response;
        try {
          response = await fetch('/api/consommations.csv?' + params, { cache: 'no-store' });
          if (!response.ok) throw Error((await response.json()).error);
        } catch (e) {
          failure(e);
          return;
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(await response.blob());
        a.download = 'Consommation-' + now() + '.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      };
    }
    for (const node of [device, ref, from, to, model, kind, origin, reason]) node.onchange = update;
    site.onchange = () => {
      options('');
      update();
    };
    $('#clear-usage').onclick = () => navigate('consumption');
    update();
  }
  return { alerts, history, anniversary, csv, filtered, page: pane, bind };
})();
if (typeof module !== 'undefined') module.exports = Consommation;
