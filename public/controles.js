// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Controles = (() => {
  const results = { conforme: 'Conforme', defaut: 'Défaut', non_teste: 'Non testé' };
  const stages = {
    ouvert: 'À traiter',
    piece: 'Pièce à commander',
    devis: 'Devis',
    planifie: 'Dépannage planifié',
    visite: 'Dépannage à vérifier',
    refuse: 'Refusé',
    clos: 'Clôturé',
  };
  const priorities = { normale: 'Normale', haute: 'Haute', urgente: 'Urgente' };
  const choices = (map, value) =>
    Object.entries(map)
      .map(([k, label]) => option(k, label, value))
      .join('');
  const userName = (id) => db.users.find((u) => u.id === id)?.name || 'Non attribué';
  function editor(e, line, models) {
    if (!models?.[e.kind]?.length && !line.checks?.length) return '';
    return `<details class="control-box" data-checks="${esc(e.id)}"><summary>Points de contrôle <small>${line.checks?.length || 0} renseigné(s)</small></summary><div class="control-list"></div></details>`;
  }
  function photos(root, line, linked) {
    const parent = root.querySelector(`[data-checks="${line.equipmentId}"]`);
    if (!parent) return;
    for (const select of parent.querySelectorAll('[data-proof]')) {
      const previous = select.previousImages?.[Number(select.value) - 1];
      const index = Number(select.dataset.proof);
      const pick =
        linked === index
          ? line.photos.length
          : select.previousImages
            ? line.photos.indexOf(previous) + 1
            : Number(select.dataset.initial);
      select.innerHTML =
        option('0', 'Sans photo') +
        line.photos.map((_, n) => option(String(n + 1), `Photo ${n + 1}`, String(pick))).join('');
      select.previousImages = line.photos.slice();
      if (linked === index) select.dispatchEvent(new Event('change'));
    }
  }
  function bind(root, equipment, lines, models, mobile = false) {
    const map = new Map(lines.map((line, i) => [line.equipmentId, { line, i }]));
    const kinds = new Map(equipment.map((e) => [e.id, e.kind]));
    for (const panel of root.querySelectorAll('[data-checks]')) {
      const id = panel.dataset.checks;
      const { line, i } = map.get(id);
      panel.addEventListener('toggle', () => {
        if (!panel.open || panel.dataset.ready) return;
        const defaults = models?.[kinds.get(id)] || [];
        const points = [
          ...defaults,
          ...(line.checks || []).filter((old) => !defaults.some((c) => c.id === old.id)),
        ];
        panel.querySelector('.control-list').innerHTML =
          `<p>Laissez vide pour omettre un point. Un défaut non résolu ouvre un suivi SAV à la clôture.</p>
         ${points
           .map((point, index) => {
             const saved = line.checks?.find((c) => c.id === point.id);
             return `<div class="control-test" data-test="${esc(point.id)}">
            <label class="field"><span>${esc(point.label)}</span><select data-result>${option('', 'Non renseigné')}${choices(results, saved?.state)}</select></label>
            <div class="control-extra" hidden><label class="field"><span>Note pour le rapport</span><textarea data-check-note maxlength="750">${esc(saved?.note || '')}</textarea></label>
            <label class="checkbox"><input type="checkbox" data-fixed ${saved?.resolved ? 'checked' : ''}> Défaut résolu sur place</label>
            <div class="control-picture"><label class="field"><span>Justificatif</span><select data-proof="${index}" data-initial="${saved?.photo || 0}"></select></label>
            <label class="btn slim">${icon('camera')} Photo<input type="file" accept="image/*" capture="environment" data-check-index="${index}" ${mobile ? `data-n="${i}"` : `data-id="${esc(id)}"`} hidden></label></div></div></div>`;
           })
           .join('')}`;
        panel.dataset.ready = 'true';
        photos(root, line);
        const rows = [...panel.querySelectorAll('[data-test]')];
        function update() {
          let count = 0;
          for (const row of rows) {
            const state = row.querySelector('[data-result]').value;
            if (state) count++;
            row.dataset.state = state;
            row.querySelector('.control-extra').hidden = !state;
            row.querySelector('[data-fixed]').closest('label').hidden = state !== 'defaut';
          }
          panel.querySelector('summary small').textContent = `${count} / ${rows.length}`;
        }
        panel.addEventListener('change', update);
        if (!mobile)
          for (const input of panel.querySelectorAll('input[type=file]'))
            input.onchange = () => addPhotos(input);
        update();
      });
    }
  }
  function read(root, line) {
    const panel = root.querySelector(`[data-checks="${line.equipmentId}"]`);
    if (!panel?.dataset.ready) return line.checks;
    const checks = [];
    for (const row of panel.querySelectorAll('[data-test]')) {
      const state = row.querySelector('[data-result]').value;
      if (!state) continue;
      checks.push({
        id: row.dataset.test,
        label: row.querySelector('span').textContent,
        state,
        note: row.querySelector('[data-check-note]').value.trim(),
        resolved: state === 'defaut' && row.querySelector('[data-fixed]').checked,
        photo: Number(row.querySelector('[data-proof]').value),
      });
    }
    return checks.length || line.checks?.length ? checks : undefined;
  }
  function report(line) {
    if (!line.checks?.length) return '';
    return `<div class="control-report">${line.checks.map((test) => `<div><b>${join(test.label, results[test.state], test.state === 'defaut' ? (test.resolved ? 'Résolu sur place' : 'Suivi SAV') : null, test.photo ? `Photo ${test.photo}${line.photos[test.photo - 1] ? '' : ' effacée'}` : null)}</b>${test.note ? `<p class="preserve">${esc(test.note)}</p>` : ''}</div>`).join('')}</div>`;
  }
  function editTemplates() {
    const models = db.controls;
    show(
      'Listes de contrôle',
      `<form id="control-models">
    <p>Un point par ligne, jusqu’à 20 par famille. Les points déjà renseignés sur une intervention gardent leur libellé. N’inscrivez aucune donnée client.</p>
    ${['Alarme', 'Vidéo'].map((kind) => field(kind, kind, models[kind].map((c) => c.label).join('\n'), 'area', 'rows="6"')).join('')}
    ${errorBox}<div class="actions">${submit('Enregistrer les listes')}</div></form>`,
      () => void open(),
    );
    onSubmit($('#control-models'), async (values) => {
      const payload = { version: models.version };
      for (const kind of ['Alarme', 'Vidéo'])
        payload[kind] = values[kind]
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      await request('controles/modeles', payload, 'PUT');
      await load();
      render();
      await open();
    });
  }
  function detail(c, origin) {
    const terminal = ['refuse', 'clos'].includes(c.stage);
    const active = c.work && c.work.status !== 'done';
    const editable = admin || (c.mine && !terminal);
    const meta = admin
      ? `<div class="control-fields">
   ${select('priority', 'Priorité', choices(priorities, c.priority))}
   <label class="field"><span>Responsable</span><select name="ownerId">${option('', 'Non attribué')}${db.users
     .filter((u) => u.active)
     .map((u) => option(u.id, u.name, c.ownerId))
     .join('')}</select></label>
   ${select('stage', 'État du suivi', choices(Object.fromEntries(Object.entries(stages).filter(([id]) => (active ? id === 'planifie' : id !== 'visite' || c.work?.status === 'done'))), c.stage))}
   ${field('part', 'Pièce à commander', c.part, 'text', 'maxlength="250"')}
   ${field('quote', 'Référence du devis', c.quote, 'text', 'maxlength="150"')}</div>
   ${
     active
       ? '<p>Terminez ou retirez le dépannage dans le planning avant de changer d’état.</p>'
       : `<fieldset class="control-fields" id="control-plan"><legend>Nouvelle visite pour le responsable</legend>
     ${field('date', 'Jour', now(), 'date', `min="${now()}"`)}${field('time', 'Heure', '09:00', 'time')}${field('duration', 'Durée en minutes', c.duration, 'number', 'min="1" max="1440"')}</fieldset>`
   }`
      : '';
    show(
      'Suivi SAV',
      `<div class="site"><h3>${esc(c.site)}</h3><p>${join(c.equipment, format(c.date))}</p><b>${esc(c.label)}</b>
    <p class="preserve">${esc(c.note)}</p>${c.photo ? `<img class="control-photo" alt="Justificatif du défaut" src="${esc(c.photo)}">` : c.removed ? '<p>Photo effacée selon la durée de conservation.</p>' : ''}</div>
    <div class="directions">${btn('job:' + c.originId, 'Rapport d’origine', 'file-text', 'btn slim')}${c.work ? btn('job:' + c.work.id, `Dépannage · ${format(c.work.date)} ${c.work.time}`, 'calendar-plus', 'btn slim') : ''}</div>
    ${
      editable
        ? `<form id="control-case">${meta}${field('note', admin ? 'Commentaire ou motif du refus ou de la clôture' : 'Ajouter un commentaire interne', '', 'area', 'maxlength="750"')}
    ${errorBox}<div class="actions">${submit(admin ? 'Enregistrer le suivi' : 'Ajouter au suivi')}</div></form>`
        : ''
    }
    <h3>Historique</h3>${[...c.history]
      .reverse()
      .map(
        (
          h,
        ) => `<section class="control-event"><b>${join(stages[h.stage], new Date(h.at).toLocaleString('fr-FR'), admin && userName(h.actor))}</b>
    ${admin ? `<p>${join(priorities[h.priority], userName(h.ownerId), h.part && 'Pièce ' + h.part, h.quote && 'Devis ' + h.quote)}</p>` : ''}
    <p class="preserve">${esc(h.note)}</p></section>`,
      )
      .join('')}`,
      () => void open(origin),
      'wide',
    );
    if (!editable) return;
    const form = $('#control-case');
    if (admin && !active) {
      const stage = form.elements.stage;
      stage.onchange = () => {
        const plan = $('#control-plan');
        plan.hidden = stage.value !== 'planifie';
        plan.disabled = plan.hidden;
      };
      stage.onchange();
    }
    onSubmit(form, async (values) => {
      await request(
        'controles/sav/' + c.id,
        { ...values, version: c.version, ...(values.duration ? { duration: Number(values.duration) } : {}) },
        'PUT',
      );
      await load();
      render();
      await open(origin);
    });
  }
  async function open(origin = '') {
    try {
      const response = await request('controles/sav');
      const all = response.cases.filter((c) => !origin || c.originId === origin);
      show(
        'Contrôles et SAV',
        `<div class="panelHead"><h3>${origin ? 'Défauts du rapport' : 'Anomalies non résolues sur place'}</h3>
       ${admin ? '<button type="button" class="btn slim" id="control-config">Listes de contrôle</button>' : ''}</div>
       <div class="control-fields"><label class="field"><span>Afficher</span><select id="control-filter"><option value="active">En cours</option><option value="closed">Clôturés ou refusés</option><option value="all" ${origin ? 'selected' : ''}>Tous</option></select></label>${field('control-search', 'Rechercher un site ou un matériel')}</div>
       <div id="control-results"></div>`,
        origin ? () => mission(origin) : null,
        'wide',
      );
      if (admin) $('#control-config').onclick = editTemplates;
      const filter = $('#control-filter'),
        search = $('[name=control-search]');
      const draw = () => {
        const q = search.value.trim().toLowerCase();
        const rows = all
          .filter((c) => {
            const terminal = ['clos', 'refuse'].includes(c.stage);
            return (
              (filter.value === 'all' || (filter.value === 'closed') === terminal) &&
              [c.site, c.label, c.equipment, ...(admin ? [userName(c.ownerId)] : [])]
                .join(' ')
                .toLowerCase()
                .includes(q)
            );
          })
          .sort(
            (a, b) =>
              Object.keys(priorities).indexOf(b.priority) - Object.keys(priorities).indexOf(a.priority),
          );
        const root = $('#control-results');
        root.innerHTML =
          rows
            .map(
              (c, index) => `<button type="button" data-detail="${index}" class="row">
         <span class="info"><b>${join(c.site, c.label)}</b><small>${join(c.equipment, format(c.date), admin && userName(c.ownerId))}</small><small>${esc(stages[c.stage])}</small></span><strong class="control-${c.priority}">${esc(priorities[c.priority])}</strong>${icon('chevron-right')}</button>`,
            )
            .join('') || empty('Aucun suivi pour cette sélection');
        for (const entry of root.querySelectorAll('button'))
          entry.onclick = () => detail(rows[entry.dataset.detail], origin);
      };
      filter.onchange = search.oninput = draw;
      draw();
    } catch (error) {
      failure(error);
    }
  }
  return { editor, bind, photos, read, report, open };
})();
