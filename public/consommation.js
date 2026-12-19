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
  function history(jobs) {
    const last = new Map(),
      previousKind = new Map(),
      rows = [];
    const visits = jobs
      .filter((j) => j.status === 'done' && j.snapshot)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time) || a.id.localeCompare(b.id));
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
        };
        if (line.battery && !line.changes?.some((c) => c.kind === 'pile'))
          rows.push({ ...common, kind: 'pile', ref: '', qty: 0, flags: [] });
        for (const used of line.changes || []) {
          const id = item.id + ':' + key(used);
          const plan = item.power?.find((c) => key(c) === key(used));
          const field = item.id + ':' + used.kind;
          const historicDate = line.previousDates?.[used.kind];
          // Une date globale provenant d’une autre référence n’est pas sa date d’usage.
          const fallback =
            historicDate && previousKind.get(field) !== historicDate && plan ? historicDate : undefined;
          const previous = [last.get(id), fallback].filter(Boolean).sort().slice(-1)[0];
          const flags = [];
          if (plan) {
            if (used.qty > plan.qty) flags.push(`${used.qty} au lieu de ${plan.qty}`);
            if (
              previous &&
              previous <= job.date &&
              plan.months &&
              anniversary(previous, plan.months) > job.date
            ) {
              const days = Math.round((Date.parse(job.date) - Date.parse(previous)) / 86400000);
              flags.push(`${days} j écoulés · seuil ${plan.months} mois`);
            }
          }
          rows.push({ ...common, ...used, previous, flags });
          last.set(id, job.date);
          previousKind.set(field, job.date);
        }
      }
    }
    return rows.reverse();
  }
  function alerts(warn) {
    const seen = new Set(db.retired.map((e) => e.id));
    const recent = anniversary(now(), -12);
    for (const row of history(db.jobs)) {
      if (!row.flags.length || row.date < recent || seen.has(row.item.id)) continue;
      seen.add(row.item.id);
      warn(
        'usage:' + row.item.id,
        'battery-low',
        row.site,
        `${row.item.model || row.item.name} · ${row.ref} à vérifier`,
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
    <button class="link" id="clear-usage">Réinitialiser</button>
   </div>
   <div id="power-body"></div></div>`
    );
  }
  function filtered(rows, { site, device, ref, from, to, flagged }) {
    return rows.filter(
      (row) =>
        (!site || row.clientId === site) &&
        (!device || row.item.id === device) &&
        (!ref || key(row) === ref) &&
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
    for (const row of rows) {
      if (!row.qty) {
        unknown++;
        continue;
      }
      const id = key(row);
      if (!groups.has(id)) groups.set(id, { ref: row.ref, kind: row.kind, qty: 0 });
      groups.get(id).qty += row.qty;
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
      ${refs.map((group) => `<div><div class="usage-count"><b>${esc(group.ref)}</b><strong>${group.qty}</strong></div><small>${group.kind === 'pile' ? 'Piles' : 'Batteries'}</small><div class="usage-bar"><i class="${group.kind}" style="width:${Math.max(1, (group.qty / max) * 100)}%"></i></div></div>`).join('') || '<p>Aucune quantité renseignée.</p>'}
      ${unknown ? `<p>${many(unknown, 'ancien changement', 'anciens changements')} sans quantité, hors totaux.</p>` : ''}
      <div class="usage-key"><b>${icon('battery-low')} À vérifier</b><p>Un signal indique une quantité supérieure à celle prévue ou un délai plus court que le seuil fixé sur l’équipement. Vérifiez le contexte de la visite.</p></div>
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
    return act(
      'job:' + row.id,
      `<div class="usage-info"><small>${join(format(row.date), row.site)}</small><b>${join(e.name, e.location)}</b><small>${join(e.brand, e.model, e.serial)}</small>
     ${row.flags.length ? `<span class="usage-warning">${icon('clock-alert', 14)} ${esc(row.flags.join(' · '))}${row.previous ? ' · précédent le ' + format(row.previous) : ''}</span>` : ''}</div>
     <div class="usage-qty"><b>${row.qty ? row.qty + ' × ' + esc(row.ref) : 'Non précisé'}</b><small>${row.kind === 'pile' ? 'Piles' : 'Batteries'}</small></div>
     ${icon('chevron-right', 17)}`,
      'usage-line',
    );
  }
  function bind() {
    const all = history(db.jobs);
    const site = $('#usage-site'),
      device = $('#usage-device'),
      ref = $('#usage-ref'),
      from = $('#usage-from'),
      to = $('#usage-to');
    function options(selected) {
      device.innerHTML =
        '<option value="">Tous les équipements</option>' +
        [...db.equipment, ...db.retired]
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
    for (const node of [device, ref, from, to]) node.onchange = update;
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
