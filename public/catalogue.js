// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Catalogue = (() => {
  const families = ['Alarme', 'Vidéo', 'Autre'];
  const modelFields = ['name', 'kind', 'brand', 'model'];
  const picture = (o) => `<span class="cat-pic">${Materiel.visuel(o)}</span>`;
  const button = (key, label, glyph = '', style = 'link') =>
    `<button type="button" class="${style}" data-cat="${key}">${glyph ? icon(glyph, 17) : ''}${esc(label)}</button>`;
  function searchBox(value = '') {
    return `<label class="find">${icon('search')}<input data-cat-search type="search" aria-label="Rechercher un modèle" value="${esc(value)}" placeholder="Nom, marque, référence…"></label>`;
  }
  function matching(search, family = '') {
    const terms = search.trim().split(/\s+/);
    return db.catalog
      .filter((o) => {
        if (!Bibliotheque.active(o)) return false;
        if (family && o.kind !== family) return false;
        const text = [o.name, o.model, o.brand, o.kind, ...o.power.map((p) => p.ref)].join(' ');
        return terms.every((t) => findText(text, t));
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.model.localeCompare(b.model, 'fr'));
  }
  const description = (o) =>
    `<span class="cat-description"><b>${esc(o.name)}</b><small>${join(o.brand, o.model) || esc(o.kind)}</small></span>`;
  function powerText(list) {
    return list.map((p) => `${many(p.qty, p.kind)} ${p.ref}`).join(' · ');
  }
  function cards() {
    const items = matching(query, filter);
    if (!items.length)
      return db.catalog.length
        ? empty('Aucun modèle correspondant', 'Essayez une autre référence ou une autre famille.')
        : empty(
            'Préparez votre premier modèle',
            'Les techniciens pourront le sélectionner lors de l’installation.',
            button('create', 'Nouveau modèle', 'plus', 'btn'),
          );
    const counts = new Map();
    for (const o of db.equipment)
      if (o.catalogId) counts.set(o.catalogId, (counts.get(o.catalogId) || 0) + 1);
    return `<div class="cat-grid">${items
      .map(
        (o) => `<article class="panel cat-card" data-model="${esc(o.id)}">
      <button class="cat-main" type="button" data-cat="edit">${picture(o)}
        <span><small>${esc(o.kind)}</small>${description(o)}</span>
      </button>
      <div class="cat-power">${icon('battery', 17)}<span>${esc(powerText(o.power) || 'Aucune pile ou batterie indiquée')}</span></div>
      <div class="cat-tools"><small>${many(counts.get(o.id) || 0, 'exemplaire installé', 'exemplaires installés')}</small>
      ${o.library ? button('edit', admin && o.power?.length ? 'Fiche et seuils' : 'Fiche technique', 'file-text') : button('edit', 'Modifier', 'pencil')}${admin ? button('install', 'Installer', 'plus') : ''}</div>
    </article>`,
      )
      .join('')}</div>`;
  }
  function page() {
    return (
      titlebar(
        'Catalogue',
        'Réglez les quantités de piles et de batteries par modèle avant l’installation.',
        `<div class="cat-header-actions">${admin ? button('library', 'Bibliothèque constructeurs', 'box', 'btn') : ''}${button('create', 'Nouveau modèle', 'plus', 'btn primary')}</div>`,
      ) +
      `<div class="toolbar panel cat-bar">${searchBox(query)}
      <select aria-label="Famille d’équipements" data-cat-family>${option('', 'Toutes les familles') + families.map((f) => option(f, f, filter)).join('')}</select>
      <small role="status">${many(matching(query, filter).length, 'modèle')}</small></div>
      <section id="catalogue">${cards()}</section>`
    );
  }
  function bind() {
    const main = $('main');
    const bar = main.querySelector('.cat-bar');
    const update = () => {
      query = bar.querySelector('[data-cat-search]').value;
      filter = bar.querySelector('[data-cat-family]').value;
      $('#catalogue').innerHTML = cards();
      bar.querySelector('[role=status]').textContent = many(matching(query, filter).length, 'modèle');
    };
    bar.querySelector('[data-cat-search]').oninput = update;
    bar.querySelector('[data-cat-family]').onchange = update;
    main.onclick = (event) => {
      if (!can('modifier_catalogue') || !main.querySelector('#catalogue')) return;
      const key = event.target.closest('[data-cat]')?.dataset.cat;
      if (!key) return;
      if (key === 'create') return editor();
      if (admin && key === 'library') return Bibliotheque.open();
      const model = byId('catalog', event.target.closest('[data-model]')?.dataset.model);
      if (!model) return;
      if (key === 'edit') return model.library ? Bibliotheque.view(model) : editor(model);
      if (admin && key === 'install' && Bibliotheque.active(model))
        edit('equipment', '', '', next({ ...model, catalogId: model.id, installed: now() }));
    };
  }
  function identity(o) {
    return (
      select(
        'kind',
        'Famille',
        families
          .filter(
            (k) =>
              !db.simplicite ||
              k === o.kind ||
              k === 'Autre' ||
              (k === 'Alarme' ? db.simplicite.modules.alarmes : db.simplicite.modules.video),
          )
          .map((k) => option(k, k, o.kind))
          .join(''),
      ) +
      field(
        'name',
        'Équipement',
        o.name,
        'text',
        'required maxlength="180" placeholder="Ex. Détecteur de mouvement"',
      ) +
      field('brand', 'Marque', o.brand, 'text', 'maxlength="180"') +
      field('model', 'Modèle / référence', o.model, 'text', 'maxlength="180"')
    );
  }
  function powerLine(p) {
    return `<div class="cat-line">
      <label class="field"><span>Type</span><select data-power="kind">${option('pile', 'Pile', p.kind)}${option('batterie', 'Batterie', p.kind)}</select></label>
      <label class="field"><span>Référence *</span><input data-power="ref" value="${esc(p.ref)}" required maxlength="80" placeholder="Ex. CR123A"></label>
      <label class="field"><span>Quantité *</span><input data-power="qty" type="number" inputmode="numeric" min="1" max="99" required value="${esc(p.qty)}"></label>
      <label class="field"><span>Seuil entreprise (mois)</span><input data-power="months" type="number" inputmode="numeric" min="0" max="240" value="${esc(p.months ?? 0)}"></label>
      <button class="ib" data-cat="remove-row" type="button" title="Retirer cette référence" aria-label="Retirer cette référence">${icon('x')}</button>
      <div class="cat-documentation">
       <label class="field"><span>Remplacement fabricant (mois)</span><input type="number" min="0" max="240" inputmode="numeric" data-power="replacementMonths" value="${esc(p.replacementMonths || '')}"></label>
       <label class="field"><span>Autonomie annoncée (mois)</span><input type="number" min="0" max="240" inputmode="numeric" data-power="autonomyMonths" value="${esc(p.autonomyMonths || '')}"></label>
       <label class="field"><span>Source documentaire</span><input maxlength="500" data-power="source" placeholder="Notice, page ou lien" value="${esc(p.source || '')}"></label>
      </div>
    </div>`;
  }
  function powerEditor(o) {
    return `<section class="cat-cells">
      <div class="cat-heading"><h3>Piles et batteries par appareil</h3>
      <div>${button('pile', 'Pile', 'plus', 'btn')}${button('batterie', 'Batterie', 'plus', 'btn')}</div></div>
      <div class="cat-rows">${(o.power || []).map(powerLine).join('')}</div>
      <small>Le seuil de l’entreprise signale un remplacement anticipé. Zéro désactive cette alerte. Renseignez une source pour les préconisations ou l’autonomie du fabricant. L’autonomie ne détermine pas la date de remplacement.</small>
    </section>`;
  }
  function watchPower(form) {
    const box = form.querySelector('.cat-cells');
    const rows = box.querySelector('.cat-rows');
    const refresh = () => {
      box.querySelector('.cat-heading div').hidden = rows.childElementCount >= 8;
    };
    refresh();
    box.onclick = (e) => {
      const key = e.target.closest('[data-cat]')?.dataset.cat;
      if (key === 'remove-row') {
        e.target.closest('.cat-line').remove();
        box.querySelector('button').focus();
      } else if ((key === 'pile' || key === 'batterie') && rows.childElementCount < 8) {
        rows.insertAdjacentHTML('beforeend', powerLine({ kind: key, ref: '', qty: 1, months: 0 }));
        rows.lastElementChild.querySelector('[data-power=ref]').focus();
      } else return;
      rows.dispatchEvent(new Event('input', { bubbles: true }));
      refresh();
    };
    return refresh;
  }
  function readPower(form) {
    const seen = new Set();
    return Array.from(form.querySelectorAll('.cat-line'), (line) => {
      const val = (key) => line.querySelector(`[data-power="${key}"]`).value.trim();
      const kind = val('kind'),
        ref = val('ref'),
        key = kind + ':' + ref.normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
      if (!ref || seen.has(key)) {
        const panel = line.closest('details');
        if (panel) panel.open = true;
        line.querySelector('[data-power=ref]').focus();
        throw Error(
          !ref ? 'Renseignez la référence.' : 'Regroupez chaque référence de même type sur une seule ligne.',
        );
      }
      seen.add(key);
      const replacementMonths = Number(val('replacementMonths')),
        autonomyMonths = Number(val('autonomyMonths')),
        source = val('source');
      if ((replacementMonths || autonomyMonths) && !source) {
        const panel = line.closest('details');
        if (panel) panel.open = true;
        line.querySelector('[data-power=source]').focus();
        throw Error('Indiquez le document du fabricant qui justifie ces délais.');
      }
      return {
        kind,
        ref,
        qty: Number(val('qty')),
        months: Number(val('months')),
        replacementMonths,
        autonomyMonths,
        source,
      };
    });
  }
  // Réencoder avant envoi pour supprimer les métadonnées et limiter le poids des miniatures.
  async function jpeg(file) {
    if (!file.type.startsWith('image/') || file.size > 25 * 1024 * 1024)
      throw Error('Choisissez une image de moins de 25 Mo.');
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
      throw Error('Photo illisible. Essayez un fichier JPEG ou PNG.');
    });
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { alpha: false });
      for (const size of [680, 480, 320]) {
        const ratio = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const result = canvas.toDataURL('image/jpeg', 0.8);
        if (result.length <= 220 * 1024) return result;
      }
      throw Error('Image trop volumineuse. Choisissez une photo plus simple.');
    } finally {
      bitmap.close();
    }
  }
  function editor(o = {}) {
    const used =
      !!o.id &&
      (db.equipment.some((e) => e.catalogId === o.id) ||
        db.retired?.some((e) => e.catalogId === o.id) ||
        db.jobs.some(
          (j) => j.status !== 'done' && j.lines.some((l) => l.replacement?.next?.catalogId === o.id),
        ));
    show(
      o.id ? 'Modifier le modèle' : 'Nouveau modèle',
      `<form id="cat-edit">
      <div class="cat-photo"><span class="cat-pic"></span>
      <div><input hidden type="file" accept="image/*" aria-label="Photo du modèle">
      ${button('photo', 'Choisir une photo', 'image', 'btn')}${button('clear-photo', 'Retirer', 'trash-2')}
      <small role="status">Photo du matériel seul, sans étiquette ni code d’accès.</small></div></div>
      <div class="grid">${identity(o)}
      ${field('sheetDescription', 'Fiche technique · éléments utiles sur place', o.sheet?.description || '', 'area', 'maxlength="5000" rows="5"', true)}
      ${field('sheetUrl', 'Lien HTTPS vers le document du fabricant', o.sheet?.url || '', 'url', 'maxlength="1000" placeholder="https://…"', true)}
      ${powerEditor(o)}</div>
      ${used ? '<p>Ce modèle est lié à une fiche. Les changements de configuration concernent les prochains ajouts. Les équipements existants conservent leurs réglages.</p>' : ''}
      ${errorBox}
      <div class="actions sticky">${o.id && !used ? '<button type="button" class="ib" data-cat="delete" title="Supprimer le modèle" aria-label="Supprimer le modèle">' + icon('trash-2') + '</button>' : ''}
      ${btn('close', 'Annuler')}${submit(o.id ? 'Enregistrer' : 'Créer le modèle')}</div></form>`,
      null,
      'wide',
    );
    const form = $('#cat-edit');
    watchPower(form);
    const input = form.querySelector('[type=file]');
    const photoBox = form.querySelector('.cat-photo');
    const pick = form.querySelector('[data-cat=photo]');
    const clear = form.querySelector('[data-cat=clear-photo]');
    const status = photoBox.querySelector('[role=status]');
    let photo = o.photo || '';
    const preview = () => {
      photoBox.querySelector('.cat-pic').innerHTML = photo
        ? `<img alt="Aperçu du modèle" src="${esc(photo)}">`
        : icon('camera', 26);
      clear.hidden = !photo;
    };
    preview();
    pick.onclick = () => input.click();
    clear.onclick = () => {
      photo = '';
      preview();
      editing = true;
      status.textContent = 'Photo retirée.';
    };
    input.onchange = async () => {
      if (!input.files.length) return;
      pick.disabled = clear.disabled = true;
      status.textContent = 'Réduction de l’image…';
      try {
        photo = await jpeg(input.files[0]);
        preview();
        status.textContent = 'Photo prête à enregistrer.';
      } catch (e) {
        status.textContent = e.message;
      } finally {
        pick.disabled = clear.disabled = false;
        input.value = '';
      }
    };
    const remove = form.querySelector('[data-cat=delete]');
    if (remove)
      remove.onclick = async () => {
        if (!confirm(`Supprimer le modèle « ${o.name} » ?`)) return;
        remove.disabled = true;
        try {
          await mutate('catalog', { version: o.version }, o.id, true);
          hide();
          toast('Modèle supprimé');
        } catch (e) {
          failure(e);
        } finally {
          remove.disabled = false;
        }
      };
    onSubmit(form, async (data) => {
      if (pick.disabled) throw Error('Patientez pendant le traitement de la photo.');
      const { sheetDescription, sheetUrl, ...model } = data;
      await mutate(
        'catalog',
        {
          ...model,
          sheet: { description: sheetDescription.trim(), url: sheetUrl.trim() },
          version: o.version,
          photo,
          power: readPower(form),
        },
        o.id,
      );
      hide();
      toast(o.id ? 'Modèle enregistré' : 'Modèle ajouté au catalogue');
    });
  }
  function picker(o) {
    const linked = o.catalogId && byId('catalog', o.catalogId);
    if (!db.catalog.length) return Bibliotheque.forDevice(o);
    if (!admin && o.id)
      return linked
        ? `<div class="cat-picked cat-view">${picture(linked)}${description(o)}</div>${Bibliotheque.details(linked, false, o)}`
        : '';
    return `<section class="cat-chooser">
      <div class="cat-choice"></div>
      <div class="cat-menu" ${linked || o.name ? 'hidden' : ''}>
      <div class="cat-heading"><h3>Choisir un modèle</h3>${button('manual', linked || o.id ? 'Fermer le catalogue' : 'Saisie libre')}</div>
      ${searchBox()}
      <div class="cat-items"></div>
      <button type="button" class="link cat-expand" aria-expanded="false" hidden></button></div>
      </section>`;
  }
  function equipment(o) {
    const simAttrs = String.raw`inputmode="numeric" pattern="(?:[ \-]*[0-9]){10,22}[ \-]*" maxlength="36" autocomplete="off" title="10 à 22 chiffres, espaces et tirets acceptés"`;
    const replace = o.replaceJobId
      ? `<div class="cat-swap note"><b>Équipement à remplacer</b>
      <p>${esc(o.replaceLabel)}</p>
      ${field('replaceReason', 'Motif', 'Hors service', 'text', 'required maxlength="250"')}
      <p>Choisissez le nouveau matériel ci-dessous. Le remplacement prendra effet à la clôture de la visite.</p></div>`
      : '';
    return `${replace}<input type="hidden" name="catalogId" value="${esc(o.catalogId)}">${picker(o)}
      <details class="cat-spec" ${o.catalogId && !o.id ? '' : 'open'}>
      <summary>Caractéristiques et alimentation ${icon('chevron-down', 16)}</summary>
      <div class="grid">${identity(o)}${powerEditor(o)}</div></details>
      ${field('serial', 'N° de série', o.serial, 'text', 'maxlength="180" autocomplete="off"' + (o.replaceJobId ? ' required' : ''))}
      ${field('location', 'Lieu d’installation', o.location, 'text', 'maxlength="350" placeholder="Ex. Entrée, au-dessus de la porte"')}
      ${field('installed', 'Installation', o.installed, 'date', o.replaceJobId ? 'readonly title="Date de la visite"' : '')}
      ${field('battery', 'Dernier changement de piles', o.battery, 'date', `max="${now()}"`)}
      ${field('accumulator', 'Dernier changement de batteries', o.accumulator, 'date', `max="${now()}"`)}
      ${can('modifier_cartes_sim') ? field('sim', 'N° de carte SIM (ICCID)', o.sim, 'text', simAttrs) : ''}
      ${can('modifier_cartes_sim') ? field('sim2', 'Seconde SIM (facultatif)', o.sim2, 'text', simAttrs) : ''}
      ${can('exporter_consommations') && o.id ? btn('usage:' + o.id, 'Historique des remplacements', 'battery', 'link') : ''}`;
  }
  function more() {
    return button('another', 'Créer et continuer', 'plus', 'btn');
  }
  function next(o) {
    const { name, kind, brand, model, installed, power, catalogId, installJobId } = o;
    return { name, kind, brand, model, installed, power, catalogId, installJobId };
  }
  function mount(form, o) {
    const f = form.elements;
    const history = form.querySelector('[data-action^="usage:"]');
    if (history && !admin) form.querySelector('.actions').before(history);
    if (history)
      history.onclick = (event) => {
        if (editing && !confirm('Ouvrir l’historique sans enregistrer vos modifications ?'))
          event.stopPropagation();
      };
    const refreshRows = watchPower(form);
    const spec = form.querySelector('.cat-spec');
    spec.addEventListener('invalid', () => (spec.open = true), true);
    const another = form.querySelector('[data-cat=another]');
    if (another)
      another.onclick = () => {
        form.dataset.another = 'true';
        try {
          form.requestSubmit();
        } finally {
          delete form.dataset.another;
        }
      };
    const chooser = form.querySelector('.cat-chooser');
    if (!chooser) return;
    const selected = chooser.querySelector('.cat-choice');
    const menu = chooser.querySelector('.cat-menu');
    const search = chooser.querySelector('[data-cat-search]');
    const list = chooser.querySelector('.cat-items');
    const expand = chooser.querySelector('.cat-expand');
    let modified = !!o.id;
    function summarize() {
      if (!menu.hidden) return;
      const current = f.catalogId.value && byId('catalog', f.catalogId.value);
      const power = Array.from(form.querySelectorAll('.cat-line'), (line) => ({
        kind: line.querySelector('select').value,
        qty: Number(line.querySelector('[data-power=qty]').value),
        ref: line.querySelector('[data-power=ref]').value.trim(),
      })).filter((p) => p.ref && p.qty);
      const actual = Object.fromEntries(modelFields.map((name) => [name, f.namedItem(name).value]));
      selected.innerHTML = current
        ? `<div class="cat-picked">${picture(current)}
        <div>${description(actual)}<small>${esc(powerText(power))}</small></div></div>
        <div class="cat-links">${button('detach', 'Dissocier')}${button('change', 'Changer de modèle', 'repeat-2')}</div>${Bibliotheque.details(current, false, o.id ? o : null)}`
        : button('change', 'Choisir un modèle du catalogue', 'box');
    }
    function showItems(all = false) {
      const items = matching(search.value);
      const visible = all ? items : items.slice(0, 4);
      list.innerHTML =
        visible
          .map(
            (m) => `<button type="button" class="cat-item" data-pick="${esc(m.id)}">
      ${picture(m)}${description(m)}</button>`,
          )
          .join('') || '<p>Aucun modèle trouvé. Essayez une autre référence.</p>';
      expand.hidden = items.length <= 4;
      expand.setAttribute('aria-expanded', String(all));
      expand.innerHTML = all
        ? 'Voir moins de modèles'
        : icon('chevron-down', 16) + 'Voir les ' + items.length + ' modèles';
    }
    expand.onclick = () => {
      const all = expand.getAttribute('aria-expanded') !== 'true';
      showItems(all);
      if (all) list.children[4]?.focus();
      else search.focus();
    };
    function toggle(open) {
      menu.hidden = !open;
      selected.hidden = open;
      if (open) {
        search.value = '';
        showItems();
        menu.querySelector('[data-cat=manual]').textContent =
          o.id || f.catalogId.value ? 'Fermer le catalogue' : 'Saisie libre';
      } else summarize();
    }
    toggle(!menu.hidden);
    spec.addEventListener('input', () => {
      modified = true;
    });
    spec.addEventListener('toggle', () => {
      if (!spec.open && modified) summarize();
    });
    search.addEventListener('input', (event) => {
      event.stopPropagation();
      showItems();
    });
    search.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      list.querySelector('[data-pick]')?.focus();
    });
    chooser.onclick = (e) => {
      const target = e.target.closest('button');
      if (!target) return;
      const key = target.dataset.cat;
      if (key === 'change') {
        toggle(true);
        search.focus();
        return;
      }
      if (key === 'manual' || key === 'detach') {
        if (key === 'detach') {
          f.catalogId.value = '';
          editing = modified = true;
        }
        toggle(false);
        if (!f.catalogId.value) {
          spec.open = true;
          f.namedItem('name').focus();
        }
        return;
      }
      const m = byId('catalog', target.dataset.pick);
      if (!m || !Bibliotheque.active(m)) return;
      if (
        modified &&
        !confirm(
          'Remplacer les caractéristiques et les références d’alimentation par celles du modèle choisi ? Le numéro de série, le lieu et les dates seront conservés.',
        )
      )
        return;
      for (const name of modelFields) f.namedItem(name).value = m[name];
      f.catalogId.value = m.id;
      form.querySelector('.cat-rows').innerHTML = m.power.map(powerLine).join('');
      refreshRows();
      modified = false;
      editing = true;
      spec.open = false;
      toggle(false);
      f.serial.focus();
    };
    if (o.catalogId && o.clientId && !o.id) f.serial.focus();
  }
  return { page, bind, equipment, mount, readPower, more, next };
})();
