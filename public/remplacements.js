// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Le PDF et l'écran regroupent exclusivement les remplacements déclarés.
// Les quantités du catalogue ne doivent jamais modifier un ancien rapport.
const Remplacements = (() => {
  const kinds = ['pile', 'batterie'];
  const labels = { pile: 'Piles', batterie: 'Batteries' };
  const normalize = (ref) => ref.trim().normalize('NFC').replace(/\s+/g, ' ');
  const key = ({ kind, ref }) => kind + ':' + normalize(ref).toUpperCase();
  function totals(lines) {
    const groups = new Map();
    for (const { changes = [] } of lines) {
      for (const change of changes) {
        const id = key(change);
        if (!groups.has(id)) groups.set(id, { kind: change.kind, ref: normalize(change.ref), qty: 0 });
        groups.get(id).qty += change.qty;
      }
    }
    return [...groups.values()].sort(
      (a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.ref.localeCompare(b.ref, 'fr'),
    );
  }
  const qtyText = (qty, kind) => qty + ' ' + kind + (qty > 1 ? 's' : '');
  function counts(groups) {
    return kinds
      .map((kind) => {
        const sum = groups.reduce((n, c) => n + (c.kind === kind ? c.qty : 0), 0);
        return sum ? qtyText(sum, kind) : '';
      })
      .filter(Boolean)
      .join(' · ');
  }
  function details(line, date) {
    const result = [];
    for (const kind of kinds) {
      const entries = (line.changes || []).filter((c) => c.kind === kind);
      if (entries.length || (kind === 'pile' && line.battery)) {
        const text = entries.map((c) => c.qty + ' × ' + c.ref).join(' · ');
        result.push(labels[kind] + ' remplacées le ' + date + (text ? ' · ' + text : ''));
      }
    }
    return result;
  }
  function summary(lines) {
    const groups = totals(lines);
    if (!groups.length) return '';
    return `<section class="repl-report"><b>Consommation par référence</b>
      <div>${esc(counts(groups))}</div>
      ${groups.map((c) => `<div class="repl-total"><span>${labels[c.kind]} · ${esc(c.ref)}</span><strong>× ${c.qty}</strong></div>`).join('')}
    </section>`;
  }
  function heading(equipment, lines, grouped = false) {
    if (!equipment.length) return '';
    const pending = new Set(lines.filter((l) => l.replacement).map((l) => l.equipmentId));
    const boxes = kinds
      .map((kind) => {
        const n = equipment.filter((e) => !pending.has(e.id) && e.power?.some((p) => p.kind === kind)).length;
        if (!n) return '';
        return `<label class="checkbox"><input type="checkbox" data-bulk="${kind}">
        Toutes les ${kind}s${grouped ? ' remplacées' : ''} · ${many(n, 'équipement')}</label>`;
      })
      .join('');
    return `<section class="repl-head">
      <b>${icon('battery', 17)} Piles et batteries</b>
      ${
        boxes
          ? `<div class="repl-bulk">${boxes}</div>
        <small>La sélection groupée concerne les équipements configurés${pending.size ? ', hors appareils à remplacer' : ''}. Ajustez chaque ligne si nécessaire.</small>`
          : ''
      }
      <div data-repl-live role="status"></div>
    </section>`;
  }
  function options(e, line) {
    // Au retour sur un brouillon, une référence substituée conserve la
    // quantité saisie. Donner la priorité aux correspondances exactes.
    const extra = (line.changes || []).slice();
    const result = (e.power || []).map((preset) => {
      const i = extra.findIndex((c) => key(c) === key(preset));
      return { preset, saved: i < 0 ? null : extra.splice(i, 1)[0] };
    });
    for (const entry of result) {
      if (entry.saved) continue;
      const i = extra.findIndex((c) => c.kind === entry.preset.kind);
      if (i >= 0) entry.saved = extra.splice(i, 1)[0];
    }
    for (const saved of extra) result.push({ saved });
    if (line.battery && !line.changes?.some((c) => c.kind === 'pile')) {
      // Une ancienne case cochée n'indique ni quantité ni référence.
      const row = result.find((r) => r.preset?.kind === 'pile');
      const saved = { kind: 'pile', ref: '', qty: '' };
      if (row) row.saved = saved;
      else result.push({ saved });
    }
    for (const kind of kinds) {
      if (!result.some((r) => (r.preset || r.saved || r).kind === kind)) result.push({ kind });
    }
    return result;
  }
  function row({ preset, saved, kind }, name) {
    const value = saved || preset || { kind, ref: '', qty: 1 };
    const title = labels[value.kind] + ' remplacées';
    const suffix = preset
      ? ` <span class="repl-preset">· Prévu ${preset.qty} × ${esc(preset.ref)}</span>`
      : '';
    const disabled = saved ? '' : 'disabled';
    return `<div class="repl-row" data-kind="${value.kind}" ${preset ? 'data-preset' : ''}>
      <label class="checkbox"><input type="checkbox" ${name ? 'name="' + esc(name) + '"' : ''} ${saved ? 'checked' : ''}>
        <span>${title}${suffix}</span></label>
      <div class="repl-fields" ${saved ? '' : 'hidden'}>
        <label class="field"><span>Quantité</span><input type="number" inputmode="numeric" min="1" max="99" step="1" required data-qty value="${esc(value.qty)}" ${disabled}></label>
        <label class="field"><span>Référence</span><input type="text" maxlength="80" required data-ref value="${esc(value.ref)}" placeholder="${value.kind === 'pile' ? 'Ex. CR123A' : 'Ex. 12 V 7 Ah'}" ${disabled}></label>
      </div>
    </div>`;
  }
  function controls(e, line, name) {
    let first = true;
    const entries = options(e, line).map((entry) => {
      const named = first && (entry.preset || entry.saved || entry).kind === 'pile';
      if (named) first = false;
      return row(entry, named && name);
    });
    return `<div class="repl-editor" data-repl="${esc(e.id)}" ${line.replacement ? 'data-old-device' : ''}>
      ${line.replacement ? '<small class="repl-warning">Les cases cochées ici concernent l’ancien appareil. Décochez-les si vous avez seulement remplacé l’appareil.</small>' : ''}
      <div class="repl-list">${entries.join('')}</div>
      <div class="repl-more">${kinds.map((kind) => `<button class="link" data-add-repl="${kind}" type="button" hidden>${icon('plus', 14)} Autre ${kind}</button>`).join('')}</div>
    </div>`;
  }
  function dates(e) {
    return [
      e.battery && 'Piles le ' + format(e.battery),
      e.accumulator && 'Batteries le ' + format(e.accumulator),
    ]
      .filter(Boolean)
      .map((text) => `<small class="repl-last">${esc(text)}</small>`)
      .join('');
  }
  const rows = (box) => [...box.querySelectorAll('.repl-row')];
  const check = (r) => r.querySelector('input[type=checkbox]');
  function show(r) {
    const enabled = check(r).checked;
    r.querySelector('.repl-fields').hidden = !enabled;
    for (const input of r.querySelectorAll('[data-ref],[data-qty]')) input.disabled = !enabled;
  }
  function read(box, permissive = false) {
    const changes = [],
      seen = new Set();
    let incomplete = false;
    for (const r of rows(box)) {
      if (!check(r).checked) continue;
      const qty = r.querySelector('[data-qty]'),
        ref = r.querySelector('[data-ref]');
      const c = { kind: r.dataset.kind, ref: ref.value.trim(), qty: Number(qty.value) };
      const error = !qty.validity.valid
        ? 'Indiquez une quantité entière de 1 à 99.'
        : !c.ref
          ? 'Précisez la référence utilisée.'
          : seen.has(key(c))
            ? 'Référence en double. Regroupez les quantités sur une seule ligne.'
            : changes.length >= 8
              ? 'Huit références maximum par équipement.'
              : '';
      if (error && !permissive) {
        const line = box.closest('details');
        line.open = true;
        const target = !qty.validity.valid ? qty : ref;
        target.focus();
        target.scrollIntoView({ block: 'center' });
        throw Error(line.querySelector('.info b').textContent + ' · ' + error);
      }
      if (error) incomplete = true;
      seen.add(key(c));
      changes.push(c);
    }
    return { changes, incomplete, battery: changes.some((c) => c.kind === 'pile') };
  }
  function collect(root, permissive = false) {
    const records = new Map();
    let incomplete = false;
    for (const box of root.querySelectorAll('[data-repl]')) {
      const values = read(box, permissive);
      if (values.incomplete) incomplete = true;
      records.set(box.dataset.repl, { changes: values.changes, battery: values.battery });
    }
    return { records, incomplete };
  }
  function bind(root, grouped = false) {
    const live = root?.querySelector('[data-repl-live]');
    if (!live) return;
    const groups = [...root.querySelectorAll('[data-bulk]')].map((control) => ({
      control,
      targets: [
        ...root.querySelectorAll(
          `[data-repl]:not([data-old-device]) [data-preset][data-kind="${control.dataset.bulk}"]`,
        ),
      ],
    }));
    const values = new Map();
    function update(box) {
      const entry = read(box, true);
      values.set(box, entry);
      const badge = box.closest('.workline').querySelector('.repl-badge');
      badge.textContent = entry.incomplete ? 'À compléter' : counts(entry.changes);
      for (const add of box.querySelectorAll('[data-add-repl]')) {
        const typeRows = rows(box).filter((r) => r.dataset.kind === add.dataset.addRepl);
        add.hidden = entry.changes.length >= 8 || !typeRows.every((r) => check(r).checked);
      }
    }
    function refresh() {
      for (const { control, targets } of groups) {
        const n = targets.filter((r) => check(r).checked).length;
        control.checked = n === targets.length;
        control.indeterminate = n > 0 && n < targets.length;
      }
      const lines = [...values.values()];
      live.textContent = lines.some((l) => l.incomplete)
        ? 'Renseignez les lignes à compléter.'
        : counts(totals(lines)) || 'Aucun remplacement saisi';
    }
    root.addEventListener('input', (event) => {
      const { target } = event;
      const group = groups.find((g) => g.control === target);
      if (group) {
        if (grouped) {
          const changed = group.targets.filter((r) => check(r).checked !== target.checked);
          const action = target.checked
            ? 'Confirmer le remplacement'
            : 'Annuler la déclaration de remplacement';
          const question =
            action +
            ' des ' +
            target.dataset.bulk +
            's sur ' +
            many(changed.length, 'ligne') +
            ' ? Vérifiez ensuite les quantités et les références.';
          if (!confirm(question)) {
            // La sélection a été annulée, le formulaire n’a pas changé.
            event.stopPropagation();
            refresh();
            return;
          }
        }
        const touched = new Set();
        for (const r of group.targets) {
          check(r).checked = target.checked;
          show(r);
          touched.add(r.closest('[data-repl]'));
        }
        touched.forEach(update);
      } else {
        const box = target.closest('[data-repl]');
        if (!box) return;
        if (target.type === 'checkbox') show(target.closest('.repl-row'));
        update(box);
      }
      refresh();
    });
    root.addEventListener('click', (event) => {
      const button = event.target.closest('[data-add-repl]');
      if (!button) return;
      const list = button.closest('[data-repl]').querySelector('.repl-list');
      list.insertAdjacentHTML('beforeend', row({ kind: button.dataset.addRepl }));
      const added = list.lastElementChild;
      check(added).click();
      added.querySelector('[data-ref]').focus();
    });
    for (const box of root.querySelectorAll('[data-repl]')) update(box);
    refresh();
  }
  return { totals, counts, details, summary, options, heading, controls, dates, bind, collect };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Remplacements;
