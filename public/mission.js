// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
let draft,
  processing = 0;
function mission(id) {
  const j = byId('jobs', id);
  if (!j) {
    hide();
    return toast('Cette intervention ne fait plus partie de votre planning.');
  }
  if (j.status === 'done') return report(j);
  if (waiting(j)) {
    const site = customer(j);
    return show(
      'Maintenance à affecter',
      `<div class="jobtop">${status(j)}<b>Échéance du ${format(j.date)}</b><span>${dur(j.duration)}</span></div>
      <div class="site"><h2>${siteName(j)}</h2><p>${esc(fullAddress(site))}</p></div>
      ${j.notes ? `<div class="note preserve">${esc(j.notes)}</div>` : ''}
      <p>Cette visite ne réserve aucun créneau. Choisissez un intervenant et confirmez la date et l’heure avant de la démarrer.</p>
      <div class="actions">${btn('page:planning', 'Voir le planning')}${btn('reschedule:' + id, 'Affecter ou modifier', 'calendar-plus', 'btn primary')}</div>`,
    );
  }
  if (j.teamOnly) {
    const schedule = can('creer_modifier_rendez_vous') && j.status === 'planned' && j.clientId;
    return show(
      'Planning de l’équipe',
      `<div class="jobtop">${status(j)}<b>${format(j.date)} · ${esc(j.time)}</b><span>${dur(j.duration)}</span></div>
    <div class="site"><h2>${siteName(j)}</h2><p>${join(j.type, worker(j)?.name)}</p></div>
    <p>Les travaux et les photos de cette visite sont réservés à l’intervenant affecté.</p>
    ${schedule ? btn('reschedule:' + id, 'Modifier le rendez-vous', 'pencil') : ''}`,
    );
  }
  const c = customer(j);
  draft = structuredClone(j);
  show(
    j.type,
    `<div class="jobtop">${status(j)}<b>${format(j.date)} · ${j.time}</b><span>${dur(j.duration)}</span></div>
 <div class="site"><h2>${esc(c.name)}</h2><p>${esc(fullAddress(c))}</p><p>${esc(c.contact)}</p>${directions(c)}</div>
 <div class="jobtop">${avatar(worker(j))}<b>${esc(worker(j)?.name)}</b><span>${j.contractId ? 'Sous contrat' : 'À la demande'}</span>${admin || (can('creer_modifier_rendez_vous') && j.status === 'planned') ? ib('reschedule:' + id, 'pencil', 'Modifier le rendez-vous') : ''}</div>
 ${db.simplicite ? Journee.notices(c, j) : j.notes || c.notes ? `<div class="note preserve">${esc([c.notes, j.notes].filter(Boolean).join('\n'))}</div>` : ''}
 ${Bibliotheque.reader()}
 ${
   j.status === 'planned'
     ? `<div class="actions">${j.date > now() ? `<p>Démarrage disponible le ${format(j.date)}.</p>` : btn('start:' + id, 'Démarrer l’intervention', 'play', 'btn primary')}</div><h3>Équipements du site</h3>${
         forSite('equipment', j.clientId)
           .map((e) => entry('equipment', e))
           .join('') || empty('Aucun équipement sur le site')
       }`
     : `${Temps.timer(j)}<form id="work"><div class="panelHead"><h3>Travaux par équipement</h3>${can('ajouter_materiel_en_visite') ? btn('install', 'Ajouter', 'plus', 'link') : ''}</div>
 <p>Ne photographiez que le matériel, sans visage, écran ni code d’accès. Les photos seront jointes au rapport.</p>
 <div id="lines">${Remplacements.heading(forSite('equipment', j.clientId), j.lines, !!db.simplicite)}${
   forSite('equipment', j.clientId)
     .map((e) => lineForm(e))
     .join('') || empty('Ajoutez un équipement pour détailler les travaux.')
 }</div>
 ${field('summary', 'Conclusion du rapport', j.summary, 'area', 'maxlength="10000" placeholder="Tests effectués, résultat et recommandations…"')}
 ${field('next', 'Prochaine maintenance souhaitée', j.next, 'date', `min="${shift(j.date, 1)}"`)}
 <div class="next-visit" role="group" aria-label="Échéance à partir du jour de l’intervention">
   ${[3, 6, 12].map((n) => btn('next-visit:' + n, n === 12 ? 'Dans 1 an' : 'Dans ' + n + ' mois', '', 'btn slim')).join('')}
   ${btn('next-visit:0', 'Effacer', '', 'link')}
 </div>
 <p>À la clôture, la date choisie ajoute une maintenance à affecter au planning, sauf si une visite est déjà prévue à cette échéance ou après.</p>
 ${can('envoyer_rapport_client') && db.automaticReports && c.autoReport ? check('autoSend', 'Envoyer le rapport ' + (c.email ? 'à ' + c.email : 'au destinataire enregistré') + ' après clôture', true) : ''}${errorBox}
 <div class="actions sticky">${btn('save', 'Enregistrer', 'save')}${btn('review', 'Signer', 'pencil', 'btn')}${can('cloturer_sans_signature') ? submit('Clôturer', 'circle-check') : ''}</div></form>`
 }`,
    null,
    'wide',
  );
  Bibliotheque.bindReader(modal);
  if (j.status === 'active') {
    Temps.bind(j);
    Remplacements.bind($('#lines'), !!db.simplicite);
    Controles.bind($('#lines'), forSite('equipment', j.clientId), draft.lines, db.controls);
    onSubmit($('#work'), async () => saveWork(true));
    Dictee.bind($('#work [name=summary]'));
    if (db.simplicite) Journee.bindMission($('#work'), j);
    for (const input of $$('#work input[type=file]')) input.onchange = () => addPhotos(input);
  }
}
function lineFor(id) {
  let line = draft.lines.find((l) => l.equipmentId === id);
  if (!line) {
    line = { equipmentId: id, action: '', photos: [], battery: false };
    draft.lines.push(line);
  }
  return line;
}
function lineForm(e) {
  const line = lineFor(e.id);
  return `<details class="workline" data-equip="${e.id}"${line.action || line.checks?.length || line.replacement || line.battery || line.changes?.length || line.photos.length ? ' open' : ''}>
 <summary><span class="tile blue">${icon(e.kind === 'Vidéo' ? 'cctv' : 'siren')}</span><span class="info"><b>${esc(e.name)}</b><small>${join(e.brand, e.model, e.serial, e.location)}</small><small class="repl-badge"></small></span>${icon('chevron-down')}</summary>
 ${Remplacements.dates(e)}
 ${Bibliotheque.forDevice(e)}${Materiel.remplacer(e, line)}${Controles.editor(e, line, db.controls)}
 ${field('action-' + e.id, 'Travail effectué', line.action, 'area', 'maxlength="5000"')}${Remplacements.controls(e, line, 'battery-' + e.id)}
 <div class="photos" id="photos-${e.id}">${previews(line)}</div>
 <div class="directions"><label class="btn slim">${icon('camera')}Prendre une photo<input type="file" data-id="${e.id}" accept="image/*" capture="environment" hidden></label>
 <label class="btn slim">${icon('image')}Galerie<input type="file" data-id="${e.id}" accept="image/*" multiple hidden></label></div>
 </details>`;
}
function previews(line) {
  if ($('#work')) Controles.photos($('#work'), line);
  return line.photos
    .map(
      (src, i) =>
        `<span><img src="${esc(src)}" alt="Photo ${i + 1}">${ib('remove-photo:' + line.equipmentId + ':' + i, 'x', 'Retirer la photo')}</span>`,
    )
    .join('');
}
async function convertPhoto(file) {
  if (!file.type.startsWith('image/') || file.size > 25 * 1024 * 1024)
    throw Error('Choisissez une image de moins de 25 Mo.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw Error('Image non lisible. Essayez un fichier JPEG ou PNG.');
  }
  // Réencodage local sur un canevas vierge pour retirer les métadonnées EXIF.
  const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.78);
}
async function addPhotos(input) {
  const current = draft,
    id = input.dataset.id,
    line = lineFor(id);
  processing++;
  try {
    for (const file of input.files) {
      const src = await convertPhoto(file);
      if (current !== draft || !input.isConnected) return;
      if (line.photos.length >= 6) throw Error('Six photos maximum par équipement.');
      line.photos.push(src);
      Controles.photos($('#work'), line, Number(input.dataset.checkIndex));
      $('#photos-' + id).innerHTML = previews(line);
      if (db.simplicite) Journee.compare($('#photos-' + id));
      editing = true;
    }
  } catch (e) {
    if (input.isConnected) failure(e);
  } finally {
    processing--;
    input.value = '';
  }
}
async function saveWork(done = false, adding = false, sign = false) {
  if (processing) throw Error('Une photo est en cours de traitement.');
  const form = $('#work');
  const { records } = Remplacements.collect(form);
  if (!form.reportValidity()) return;
  if (done && !form.elements.summary.value.trim()) {
    form.elements.summary.focus();
    throw Error('Renseignez la conclusion avant de clôturer.');
  }
  const record = {
    ...draft,
    summary: form.elements.summary.value,
    next: form.elements.next.value,
    status: done ? 'done' : 'active',
  };
  record.lines = draft.lines
    .map((l) => ({
      ...l,
      action: form.elements['action-' + l.equipmentId].value.trim(),
      ...records.get(l.equipmentId),
      checks: Controles.read(form, l),
    }))
    .filter(
      (l) => l.action || l.checks !== undefined || l.replacement || l.changes.length || l.photos.length,
    );
  if (done && form.elements.autoSend?.checked)
    record.autoRecipient = can('voir_coordonnees_client') ? customer(record).email : true;
  if (done && !can('cloturer_sans_signature')) sign = true;
  if (done && sign) return Rapports.review(record);
  if (
    done &&
    !confirm(
      'Clôturer sans signature ? Le rapport sera en lecture seule.' +
        (record.autoRecipient === true
          ? ' Il sera envoyé au destinataire enregistré.'
          : record.autoRecipient
            ? ' Il sera envoyé à ' + record.autoRecipient + '.'
            : ''),
    )
  )
    return;
  await mutate('jobs', record, record.id);
  editing = false;
  if (typeof adding === 'function') return adding();
  if (adding) {
    edit('equipment', '', record.clientId, { installJobId: record.id }, () => mission(record.id));
  } else {
    mission(record.id);
    if (!done) toast('Intervention enregistrée');
  }
}
function report(j) {
  const snap = j.snapshot,
    c = snap.client;
  const linked =
    !j.archivedOn && j.lines.some((l) => l.checks?.some((c) => c.state === 'defaut' && !c.resolved));
  const title = `Rapport ${j.type === 'Installation' ? 'd’installation' : j.type === 'Maintenance' ? 'de maintenance' : 'de dépannage'}`;
  show(
    'Rapport archivé',
    `<div class="report">
 <div class="reportHeader"><strong>${esc(snap.company)}</strong><small>Réf. ${esc(j.id.slice(0, 8).toUpperCase())} · ${format(j.date)}</small></div>
 <h1>${title}</h1>
 <div class="reportMeta"><div><small>Client et site</small><h3>${join(snap.customerName !== c.name ? snap.customerName : null, c.name)}</h3>${esc(fullAddress(c))}</div>
 <div><small>Intervenant</small><h3>${esc(snap.user.name)}</h3>${esc(j.time)} · Durée prévue ${dur(j.duration)}<br>${j.contractId ? 'Sous contrat ' + esc(snap.contractNumber) : 'À la demande'}</div></div>
 ${j.lines.length ? '<h2>Travaux réalisés</h2>' : ''}
 ${j.lines
   .map((l) => {
     const e = snap.equipment.find((e) => e.id === l.equipmentId);
     return `<div class="reportLine"><b>${esc(e?.name)}</b><p>${join(e?.brand, e?.model, e?.serial && 'N° ' + e.serial, e?.location)}</p>
  ${Materiel.rapport(l)}${l.checks?.length ? Controles.report(l) : ''}
  <div class="preserve">${esc(l.action)}</div>${Remplacements.details(l, format(j.date))
    .map((s) => `<b class="repl-text">${esc(s)}</b>`)
    .join('')}
  <div class="proof">${l.photos.map((src, i) => `<img alt="Photo du matériel ${i + 1}" src="${esc(src)}">`).join('')}</div>
  ${Array.from(
    { length: l.removedPhotos?.count || 0 },
    (_, i) => `<p>${i + 1}. Photo effacée le ${esc(format(l.removedPhotos.day))}</p>`,
  ).join('')}</div>`;
   })
   .join('')}
 ${Remplacements.summary(j.lines)}${Temps.report(j)}<h2>Conclusion</h2><div class="preserve">${esc(j.summary)}</div>
 ${j.next ? `<p><b>Prochaine visite recommandée le ${format(j.next)}</b></p>` : ''}
 <div id="ink"></div><div class="reportFoot">ElectroniSafe Terrain · ${db.demo ? 'Démonstration · ' : ''}Document destiné au client</div></div>
 <div id="dispatch" class="noprint"></div>
 ${linked ? '<button id="linked-sav" class="btn slim noprint" type="button">Suivi SAV du rapport</button>' : ''}
 <div class="actions">${j.next && admin && byId('clients', j.clientId) && !j.archivedOn && !hasFollowup(j) ? btn('follow:' + j.id, 'Planifier la suite', 'calendar-plus') : ''}${can('telecharger_pdf') ? `${btn('print', 'Imprimer', 'printer')}<a class="btn primary" download href="/api/reports/${j.id}/pdf">Télécharger le PDF</a>` : ''}</div>`,
    null,
    'wide',
  );
  if (db.simplicite) for (const list of modal.querySelectorAll('.reportLine .proof')) Journee.compare(list);
  if (snap.brand) Marque.decorate(modal.querySelector('.report'), j);
  if (linked) $('#linked-sav').onclick = () => void Controles.open(j.id);
  if (db.extensions) Parc.bindReceipt(j);
  Rapports.loadReceipt(j);
}

// Certains navigateurs impriment une page blanche si le rapport reste dans
// la boîte de dialogue modale. Déplacer le document avec ses images chargées,
// puis le remettre en place, y compris si l'impression est annulée.
window.addEventListener('beforeprint', () => {
  const sheet = modal.open && modal.querySelector('.report');
  if (!sheet) return;
  const marker = document.createComment('rapport');
  const display = modal.style.display;
  sheet.replaceWith(marker);
  document.body.append(sheet);
  modal.style.display = 'none';
  window.addEventListener(
    'afterprint',
    () => {
      if (marker.isConnected) marker.replaceWith(sheet);
      else sheet.remove();
      modal.style.display = display;
    },
    { once: true },
  );
});

async function missionAction(a, k, id) {
  switch (a) {
    case 'reschedule':
      if (editing && !confirm('Abandonner la saisie non enregistrée ?')) return;
      return edit('jobs', k, '', {}, () => mission(k));
    case 'start':
      if (!byId('jobs', k)?.userId) throw Error('Affectez cette visite avant de la démarrer.');
      await mutate('jobs', { ...byId('jobs', k), status: 'active' }, k);
      mission(k);
      break;
    case 'next-visit': {
      const field = $('#work').elements.next;
      field.value = k === '0' ? '' : Temps.nextVisit(draft.date, Number(k));
      field.dispatchEvent(new Event('input', { bubbles: true }));
      break;
    }
    case 'save':
      return saveWork();
    case 'install':
      return saveWork(false, true);
    case 'remove-photo': {
      const l = lineFor(k);
      l.photos.splice(Number(id), 1);
      $('#photos-' + k).innerHTML = previews(l);
      if (db.simplicite) Journee.compare($('#photos-' + k));
      editing = true;
      break;
    }
    case 'print':
      if (!can('telecharger_pdf')) return;
      await Promise.all(
        $$('.proof img, .report-logo').map((img) =>
          img.decode().catch(() => {
            throw Error('Image inaccessible. Rechargez la fiche avant impression.');
          }),
        ),
      );
      window.print();
  }
}
