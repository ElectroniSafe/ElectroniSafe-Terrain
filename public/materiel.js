// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Materiel = (() => {
  let nextIcon = 0;
  function visuel(o) {
    if (o.photo) return `<img class="device-thumb" alt="" loading="lazy" src="${esc(o.photo)}">`;
    const uid = 'device' + ++nextIcon;
    const white = `url(#${uid}-body)`,
      lens = `url(#${uid}-lens)`;
    const name = (o.name + ' ' + o.model).toLowerCase();
    let shape = `<rect x="17" y="13" width="54" height="62" rx="13" fill="${white}"/><path d="M22 22h45" stroke="#fff"/><rect x="39" y="58" width="10" height="3" rx="1.5" fill="#109475"/>`;
    if (/caméra|camera|dôme/.test(name))
      shape = `<circle cx="44" cy="45" r="32" fill="${white}"/><circle cx="44" cy="45" r="25" fill="#7e8ba0"/><circle cx="44" cy="45" r="23" fill="${lens}"/><circle cx="44" cy="45" r="12" fill="#090e18" stroke="#65758d" stroke-width="2"/><circle cx="44" cy="45" r="7" fill="#25436a"/><circle cx="41" cy="42" r="3" fill="#78e4ff"/><circle cx="62" cy="39" r="2" fill="#ff9388"/>`;
    else if (/sirène|siren/.test(name))
      shape = `<rect x="12" y="12" width="64" height="64" rx="14" fill="${white}"/><rect x="17" y="17" width="54" height="54" rx="10" fill="#e1eaf2" stroke="#a3afbf" stroke-width="2"/>${Array.from({ length: 10 }, (_, i) => `<rect x="27" y="${25 + i * 4}" width="34" height="1.7" fill="#617890" rx="1"/>`).join('')}<path d="M29 73h30" stroke="#32d399" stroke-width="3"/>`;
    else if (/centrale|hub/.test(name))
      shape = `<rect x="12" y="16" width="64" height="60" rx="15" fill="#9babc1"/><rect x="12" y="12" width="64" height="60" rx="15" fill="${white}"/><path d="M33 44h7l4-7 4 7h7" fill="none" stroke="#10b981" stroke-width="3" stroke-linecap="round"/><circle cx="44" cy="62" r="1.7" fill="#17ac84"/>`;
    else if (/fumée|smoke/.test(name))
      shape = `<circle cx="44" cy="46" r="32" fill="${white}"/><circle cx="44" cy="46" r="24" fill="none" stroke="#70849a" stroke-dasharray="2 3" stroke-width="6"/><circle cx="44" cy="46" r="13" fill="${white}" stroke="#c3cfda"/><circle cx="44" cy="28" r="2" fill="#e46d63"/>`;
    else if (/contact|porte|door/.test(name))
      shape = `<rect x="20" y="10" width="27" height="68" rx="9" fill="${white}"/><rect x="52" y="17" width="15" height="54" rx="6" fill="${white}"/><circle cx="34" cy="20" r="2" fill="#0ab982"/>`;
    else if (/enregistreur|nvr|dvr/.test(name))
      shape = `<path d="M8 43l9-21h54l9 21z" fill="#6a7d95"/><rect x="8" y="43" width="72" height="21" rx="4" fill="${lens}"/><path d="M16 53h29" stroke="#8293a8" stroke-width="3"/><circle cx="69" cy="53" r="3" fill="#46efbe"/>`;
    else if (/détect|motion/.test(name))
      shape = `<rect x="23" y="8" width="42" height="72" rx="14" fill="${white}"/><rect x="28" y="25" width="32" height="38" rx="12" fill="#abbdd0"/><path d="M31 53q13 6 26 0M31 45q13 6 26 0M31 37q13 6 26 0" stroke="#c6d6e8" fill="none"/><rect x="40" y="16" width="8" height="2.5" rx="1.25" fill="#10b981"/>`;
    return `<svg class="device-thumb" viewBox="0 0 88 88" aria-hidden="true"><defs><linearGradient id="${uid}-body" x2="95%" y2="100%"><stop stop-color="#fff"/><stop offset="60%" stop-color="#e7edf4"/><stop offset="100%" stop-color="#9fadc4"/></linearGradient><linearGradient id="${uid}-lens" x2="80%" y2="100%"><stop stop-color="#677e97"/><stop offset="66%" stop-color="#142134"/></linearGradient></defs>${shape}</svg>`;
  }
  function dates(item) {
    return `<span class="power-dates">${item.battery ? `<small>Piles · ${format(item.battery)}</small>` : ''}${item.accumulator ? `<small>Batteries · ${format(item.accumulator)}</small>` : ''}</span>`;
  }
  function rapport(line) {
    return line.replacement ? `<div class="swap-recap">${esc(line.replacement.description)}</div>` : '';
  }
  function remplacer(e, line) {
    if (line.replacement)
      return `<div class="swap-notice"><b>Remplacement à la clôture</b>${rapport(line)}${can('remplacer_materiel') ? btn('cancel-device:' + e.id, 'Annuler le remplacement', 'x', 'link') : ''}</div>`;
    return `<div class="swap-actions">${can('remplacer_materiel') ? btn('replace-device:' + e.id, 'Remplacer', 'repeat-2', 'btn slim') : ''}${can('modifier_cartes_sim') ? btn('edit-sim:' + e.id, e.sim || e.sim2 ? 'Modifier la SIM' : 'Carte SIM', 'pencil', 'btn slim') : ''}</div>`;
  }
  function preparer(id, cancel) {
    const jobId = draft.id;
    if (cancel && !confirm('Annuler le remplacement et conserver cet équipement sur le site ?')) return;
    return saveWork(false, async () => {
      const job = byId('jobs', jobId),
        e = byId('equipment', id);
      if (cancel) {
        await mutate('jobs', { ...job, cancelReplacement: id }, jobId);
        mission(jobId);
        toast('Remplacement annulé');
        return;
      }
      edit(
        'equipment',
        '',
        job.clientId,
        {
          location: e.location,
          installed: job.date,
          replaceJobId: jobId,
          replaceEquipmentId: id,
          replaceVersion: e.version,
          jobVersion: job.version,
          replaceLabel: [e.name, e.brand, e.model, e.serial, e.location].filter(Boolean).join(' · '),
        },
        () => mission(jobId),
      );
    });
  }
  function sim(id) {
    const jobId = draft.id;
    return saveWork(false, () => {
      const e = byId('equipment', id),
        job = byId('jobs', jobId);
      const attrs = 'inputmode="numeric" maxlength="36" autocomplete="off"';
      show(
        'Carte SIM',
        `<div class="site"><b>${esc(e.name)}</b><p>${join(e.brand, e.model, e.serial, e.location)}</p></div>
        <form id="sim-card"><p>Recopiez le numéro au dos de la carte. Les espaces et tirets sont acceptés. Gardez les zéros en début de numéro.</p>
        ${field('sim', 'N° de carte SIM (ICCID)', e.sim, 'text', attrs)}
        ${field('sim2', 'Seconde SIM (facultatif)', e.sim2, 'text', attrs)}
        <p>La fiche est mise à jour immédiatement. Le rapport affiche uniquement les quatre derniers chiffres. Pour retirer une carte, effacez son numéro.</p>
        ${errorBox}<div class="actions">${btn('close', 'Annuler')}${submit('Enregistrer')}</div></form>`,
        () => mission(jobId),
      );
      TerrainMobile.simCards($('#sim-card'));
      onSubmit($('#sim-card'), async (data) => {
        await request('equipment/' + id + '/sim', {
          ...data,
          version: e.version,
          jobId,
          jobVersion: job.version,
        });
        editing = false;
        await load();
        render();
        mission(jobId);
        toast('Fiche SIM enregistrée');
      });
    });
  }
  return { visuel, dates, remplacer, rapport, preparer, sim };
})();
