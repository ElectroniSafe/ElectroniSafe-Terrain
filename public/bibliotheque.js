// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Bibliotheque = (() => {
  const active = (model) => model?.library?.active !== false;
  const models = () => db.catalogSheets || db.catalog || [];
  const documented = (model) =>
    !!(model?.library || model?.sheet?.description || model?.sheet?.url || model?.power?.length);
  function match(model, text, brand = '', family = '') {
    if ((brand && brand !== model.brand) || (family && family !== model.kind)) return false;
    const content = [
      model.name,
      model.brand,
      model.kind,
      model.model,
      ...(model.power || []).map((p) => p.ref),
    ].join(' ');
    return text
      .trim()
      .split(/\s+/)
      .every((token) => findText(content, token));
  }
  function safeUrl(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href;
    } catch {}
    return '';
  }
  const months = (n) => (n ? `${n} mois` : 'Non indiqué');
  function sheet(model, offline = false, device = null) {
    if (!model) return '';
    const url = safeUrl(model.sheet?.url);
    const blocks = (model.power || [])
      .map((p) => {
        const custom = device?.power?.find((other) => other.kind === p.kind && other.ref === p.ref);
        return `<div class="lib-power"><b>${esc(p.qty)} × ${esc(p.ref)} · ${p.kind === 'pile' ? 'Pile' : 'Batterie'}</b>
      <dl><div><dt>Seuil entreprise${custom ? ' de cet appareil' : ''}</dt><dd>${(custom?.months ?? p.months) ? months(custom?.months ?? p.months) : 'Désactivé'}</dd></div>
      <div><dt>Remplacement préconisé par le fabricant</dt><dd>${months(p.replacementMonths)}</dd></div>
      <div><dt>Autonomie annoncée</dt><dd>${months(p.autonomyMonths)}</dd></div></dl>
      ${p.source ? `<small>Source · ${esc(p.source)}</small>` : ''}</div>`;
      })
      .join('');
    return `<section class="lib-sheet">
     <b>${join(model.name, model.brand, model.model)}</b>
     ${active(model) ? '' : '<small>Référence désactivée pour les nouvelles poses. Fiche du parc conservée.</small>'}
     ${model.sheet?.description ? `<p class="preserve">${esc(model.sheet.description)}</p>` : ''}
     ${blocks || '<p>Aucune alimentation renseignée.</p>'}
     ${url ? (offline ? `<small>Document externe à consulter en ligne · ${esc(url)}</small>` : `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Consulter le document externe · ${esc(new URL(url).hostname)}</a>`) : ''}
   </section>`;
  }
  function details(model, offline = false, device = null) {
    if (!documented(model)) return '';
    return `<details class="lib-details"><summary>Fiche technique${!active(model) ? ' · Référence désactivée' : ''}</summary>${sheet(model, offline, device)}</details>`;
  }
  const forDevice = (device, catalog = models(), offline = false) =>
    details(
      catalog.find((m) => m.id === device.catalogId),
      offline,
      device,
    );
  function reader(catalog = models()) {
    if (!catalog.some((m) => active(m) && documented(m))) return '';
    return `<details class="lib-reader lib-details"><summary>Fiches techniques des modèles</summary>
     <label class="field"><span>Rechercher un modèle, même non installé</span><input type="search" data-lib-search placeholder="Marque, modèle, référence…"></label>
     <label class="field"><span>Référence</span><select data-lib-model></select></label>
     <div data-lib-sheet></div></details>`;
  }
  function bindReader(root, catalog = models(), offline = false) {
    const box = root.querySelector('.lib-reader');
    if (!box) return;
    const input = box.querySelector('[data-lib-search]'),
      select = box.querySelector('[data-lib-model]');
    const showSheet = () => {
      const selected = catalog.find((m) => m.id === select.value);
      box.querySelector('[data-lib-sheet]').innerHTML = selected ? sheet(selected, offline) : '';
    };
    const update = () => {
      const list = catalog.filter((m) => active(m) && documented(m) && match(m, input.value));
      select.innerHTML =
        option('', list.length ? `Choisir une fiche · ${list.length}` : 'Aucun modèle correspondant') +
        list.map((m) => option(m.id, [m.brand, m.model, m.name].filter(Boolean).join(' · '))).join('');
      if (list.length === 1) select.value = list[0].id;
      showSheet();
    };
    box.oninput = (e) => {
      e.stopPropagation();
      if (e.target === input) update();
    };
    box.onchange = (e) => {
      e.stopPropagation();
      if (e.target === select) showSheet();
    };
    box.onkeydown = (e) => {
      if (e.key === 'Enter' && e.target === input) e.preventDefault();
    };
    box.addEventListener('toggle', () => {
      if (box.open && select.options.length === 0) update();
    });
  }
  function view(model) {
    const edit = admin && model.library && active(model) && model.power.length;
    show(
      'Fiche technique',
      `${sheet(model)}
     ${
       edit
         ? `<form id="lib-threshold">
      <h3>Seuils de l’entreprise</h3>
      <p>En mois. Zéro désactive l’alerte locale. Les données documentées restent celles du fabricant.</p>
      ${model.power.map((p, i) => field('threshold-' + i, `${p.kind} · ${p.ref}`, p.months ?? 0, 'number', 'min="0" max="240" required')).join('')}
      ${errorBox}<div class="actions">${submit('Enregistrer les seuils')}</div></form>`
         : ''
     }`,
      null,
      'wide',
    );
    if (edit)
      onSubmit($('#lib-threshold'), async (values) => {
        const items = model.power.map(({ kind, ref }, i) => ({
          kind,
          ref,
          months: Number(values['threshold-' + i]),
        }));
        await request('bibliotheque/threshold', { id: model.id, version: model.version, items });
        await load();
        render();
        hide();
        toast('Seuils enregistrés.');
      });
  }
  function template() {
    const data = {
      supplier: '',
      items: [
        {
          kind: 'Alarme',
          name: '',
          brand: '',
          model: '',
          sheet: { description: '', url: '' },
          power: [
            { kind: 'pile', ref: '', qty: 1, months: 0, replacementMonths: 0, autonomyMonths: 0, source: '' },
          ],
        },
      ],
    };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    link.download = 'modele-bibliotheque.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function open(preview = null) {
    if (!admin) return;
    const rows = preview ? preview.rows : db.catalog.filter((m) => m.library);
    const brands = [...new Set(rows.map((r) => r.brand).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'fr'),
    );
    const suppliers = [...new Set(rows.map((r) => r.library?.supplier).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'fr'),
    );
    const selected = new Set();
    const disabled = (row) => !!preview && (!!row.warning || (!row.update && row.active && row.existingId));
    const canApply = (row) => !disabled(row);
    const title = preview ? `Vérifier l’import · ${preview.supplier}` : 'Bibliothèque constructeurs';
    show(
      title,
      `<section id="lib-manager">
    ${
      preview
        ? `<p>Les références cochées seront créées ou réactivées dans le catalogue. Une mise à jour nécessite votre accord et conserve les seuils de l’entreprise.</p>`
        : `<section class="lib-import"><h3>Importer un catalogue constructeur</h3>
       <p>JSON de 2 Mio ou CSV de 1 Mio en UTF-8. Jusqu’à 500 lignes. Vous pourrez choisir les références avant enregistrement.</p>
       <div class="directions"><label class="btn primary">Choisir un fichier<input id="lib-file" type="file" accept=".json,.csv,.tsv,application/json,text/csv" hidden></label>
       <button id="lib-csv" type="button" class="link">Modèle CSV pour tableur</button><button id="lib-template" type="button" class="link">Modèle JSON</button></div>
       <p>Renseignez le fournisseur, les noms, marques, familles et références. Pour chaque délai ou autonomie du fabricant, indiquez une source documentaire.</p></section>
       <h3>Références importées</h3><p>Une référence désactivée disparaît des choix de pose. Sa fiche reste accessible sur les appareils déjà installés.</p>`
    }
    ${errorBox}
    ${preview ? '<label class="checkbox lib-reserve"><input type="checkbox" id="lib-reserve"> Conserver aussi les nouvelles références non cochées dans la bibliothèque, désactivées. Les conflits sont ignorés.</label>' : ''}
 <div class="lib-filters">
 ${!preview && suppliers.length ? `<label class="field"><span>Fournisseur</span><select id="lib-supplier">${option('', 'Tous') + suppliers.map((s) => option(s, s)).join('')}</select></label>` : ''}
      <label class="field lib-search"><span>Rechercher</span><input id="lib-query" type="search" placeholder="Nom, modèle ou pile…"></label>
      <label class="field"><span>Marque</span><select id="lib-brand">${option('', 'Toutes') + brands.map((b) => option(b, b)).join('')}</select></label>
      <label class="field"><span>Famille</span><select id="lib-family">${option('', 'Toutes') + ['Alarme', 'Vidéo', 'Autre'].map((k) => option(k, k)).join('')}</select></label>
      ${preview ? '' : `<label class="field"><span>État</span><select id="lib-state"><option value="">Tous</option><option value="yes">Actives</option><option value="no">Désactivées</option></select></label>`}
    </div>
    <div class="lib-choice"><label class="checkbox"><input type="checkbox" id="lib-all"> Cocher les résultats</label><button class="link" id="lib-clear" type="button">Tout décocher</button></div>
    <div id="lib-rows"></div>
    <div class="actions sticky lib-actions"><small id="lib-count" role="status"></small>
      ${
        preview
          ? `<label class="checkbox" id="lib-agree-box" hidden><input type="checkbox" id="lib-agree"> J’accepte de modifier les fiches et préconisations sélectionnées.</label>
      <button class="btn" type="button" id="lib-cancel">Annuler</button>
      <button class="btn primary" type="button" id="lib-save">Importer la sélection</button>`
          : `
      <button class="btn" type="button" id="lib-disable">Désactiver</button>
      <button class="btn primary" type="button" id="lib-enable">Activer</button>`
      }
    </div>
   </section>`,
      preview ? () => open() : null,
      'wide',
    );
    const root = $('#lib-manager');
    let filtered = [];
    const chosen = () => [...selected].map((index) => rows[index]);
    const available = () => filtered.filter((i) => canApply(rows[i]));
    const count = () => {
      const list = chosen();
      const possible = available();
      const marked = possible.filter((i) => selected.has(i)).length;
      $('#lib-all').disabled = !possible.length;
      $('#lib-all').checked = !!marked && marked === possible.length;
      $('#lib-all').indeterminate = marked > 0 && marked < possible.length;
      $('#lib-count').textContent =
        `Résultats · ${filtered.length}  /  Sélection totale · ${list.length}${list.length > 500 ? ' · Limite de 500' : ''}`;
      if (preview) {
        const changes = list.some((row) => row.update);
        $('#lib-agree-box').hidden = !changes;
        const reserve = $('#lib-reserve').checked
          ? rows.filter((row, i) => !selected.has(i) && !row.existingId && !row.warning).length
          : 0;
        if (reserve) $('#lib-count').textContent += ' · ' + reserve + ' en réserve';
        $('#lib-save').disabled = (!list.length && !reserve) || (changes && !$('#lib-agree').checked);
      } else {
        $('#lib-enable').disabled = list.length > 500 || !list.some((m) => !active(m));
        $('#lib-disable').disabled = list.length > 500 || !list.some(active);
      }
    };
    const draw = () => {
      const q = $('#lib-query').value,
        b = $('#lib-brand').value,
        k = $('#lib-family').value,
        supplier = $('#lib-supplier')?.value,
        state = $('#lib-state')?.value;
      filtered = rows
        .map((_, i) => i)
        .filter(
          (i) =>
            match(rows[i], q, b, k) &&
            (!supplier || rows[i].library?.supplier === supplier) &&
            (!state || (state === 'yes') === active(rows[i])),
        );
      const box = $('#lib-rows');
      box.innerHTML =
        filtered
          .map((i) => {
            const row = rows[i];
            const status = preview
              ? row.warning ||
                (row.update
                  ? 'Mise à jour proposée'
                  : row.existingId
                    ? row.active
                      ? 'Déjà active'
                      : 'Réactiver'
                    : 'Nouvelle référence')
              : active(row)
                ? 'Active'
                : 'Désactivée';
            return `<article class="lib-row">
         <label class="checkbox"><input data-lib-item="${i}" type="checkbox" ${disabled(row) ? 'disabled' : ''} ${selected.has(i) ? 'checked' : ''}>
           <span><b>${join(row.brand, row.model)}</b><small>${join(row.name, row.kind, !preview && row.library.supplier)}</small></span></label>
         <strong class="lib-state">${esc(status)}</strong>
         <details class="lib-details" data-lib-detail="${i}"><summary>Fiche technique</summary></details>
       </article>`;
          })
          .join('') || empty(rows.length ? 'Aucun résultat' : 'Aucune référence importée');
      count();
    };
    function mark(index, checked) {
      if (!canApply(rows[index])) return;
      if (checked) selected.add(index);
      else selected.delete(index);
      if (preview) $('#lib-agree').checked = false;
    }
    for (const input of root.querySelectorAll('.lib-filters input,.lib-filters select')) input.oninput = draw;
    // Un import peut contenir plusieurs centaines de longues fiches.
    // Ne construire le contenu d’une fiche qu’au moment où elle est ouverte.
    $('#lib-rows').addEventListener(
      'toggle',
      (event) => {
        const entry = event.target;
        if (!entry.matches('[data-lib-detail]') || !entry.open || entry.childElementCount > 1) return;
        entry.insertAdjacentHTML('beforeend', sheet(rows[Number(entry.dataset.libDetail)]));
      },
      true,
    );
    $('#lib-rows').onchange = (e) => {
      if (e.target.matches('[data-lib-item]')) {
        mark(Number(e.target.dataset.libItem), e.target.checked);
        count();
      }
    };
    $('#lib-all').onchange = (e) => {
      for (const i of available()) mark(i, e.target.checked);
      draw();
    };
    $('#lib-clear').onclick = () => {
      selected.clear();
      draw();
    };
    async function run(task) {
      if (root.inert || !root.isConnected) return;
      root.inert = true;
      try {
        await task();
      } catch (e) {
        if (root.isConnected) failure(e);
      } finally {
        root.inert = false;
      }
    }
    async function finish(result) {
      await load();
      render();
      if (!root.isConnected) return;
      open();
      toast(result);
    }
    if (preview) {
      $('#lib-cancel').onclick = () => open();
      $('#lib-agree').onchange = count;
      $('#lib-reserve').onchange = count;
      $('#lib-save').onclick = () =>
        void run(async () => {
          const list = chosen();
          const confirmUpdates = list.some((r) => r.update) && $('#lib-agree').checked;
          if (list.some((r) => r.update) && !confirmUpdates) throw Error('Confirmez les mises à jour.');
          const result = await request('bibliotheque/save', {
            token: preview.token,
            keepInactive: $('#lib-reserve').checked,
            selected: list.map((row) => row.index),
            confirmUpdates,
          });
          await finish(
            `${result.created} création(s) · ${result.activated} activation(s) · ${result.updated || 0} mise(s) à jour${result.inactive ? ' · ' + result.inactive + ' en réserve' : ''}`,
          );
        });
    } else {
      $('#lib-template').onclick = template;
      $('#lib-csv').onclick = () => {
        const link = document.createElement('a');
        link.download = 'modeles-fournisseur.csv';
        link.href = URL.createObjectURL(
          new Blob(
            [
              '\uFEFFFournisseur;Marque;Modèle;Famille;Nom;Description;Lien;Type;Référence;Quantité;Seuil interne;Remplacement;Autonomie;Source\r\n',
            ],
            { type: 'text/csv;charset=utf-8' },
          ),
        );
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      };
      $('#lib-file').onchange = (e) =>
        void run(async () => {
          const file = e.target.files[0];
          e.target.value = '';
          if (!file) return;
          if (file.size > 2 * 1024 * 1024) throw Error('Fichier trop volumineux. Limite de 2 Mio.');
          if (/\.(csv|tsv)$/i.test(file.name)) {
            if (file.size > 1024 * 1024) throw Error('Limitez le tableau à 1 Mio.');
            const result = await request('bibliotheque/preview', { csv: await file.text() });
            if (root.isConnected) open(result);
            return;
          }
          let parsed;
          try {
            parsed = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
          } catch {
            throw Error('Fichier JSON illisible. Vérifiez le format du modèle.');
          }
          if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length || parsed.items.length > 500)
            throw Error('Choisissez un catalogue de 1 à 500 modèles.');
          const result = await request('bibliotheque/preview', parsed);
          if (root.isConnected) open(result);
        });
      function toggle(value) {
        const items = chosen()
          .filter((m) => active(m) !== value)
          .map((m) => ({ id: m.id, version: m.version, active: value }));
        if (
          !items.length ||
          !confirm(`${value ? 'Activer' : 'Désactiver'} ${items.length} référence(s) dans le catalogue ?`)
        )
          return;
        void run(async () => {
          await request('bibliotheque/toggle', { items });
          await finish(`${items.length} référence(s) ${value ? 'activée(s)' : 'désactivée(s)'}.`);
        });
      }
      $('#lib-enable').onclick = () => toggle(true);
      $('#lib-disable').onclick = () => toggle(false);
    }
    draw();
  }
  return { active, details, forDevice, reader, bindReader, open, view };
})();
