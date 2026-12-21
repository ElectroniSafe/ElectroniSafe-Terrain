// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Parc = (() => {
  const api = (key, b) => request('parc/' + key, b);
  const label = (p) => [p.building, p.floor].join(' · ');
  const name = (e) => [e.name, e.model, e.location, e.serial].filter(Boolean).join(' · ');
  const date = (d) => (d ? format(d) : 'À renseigner');
  const badge = { danger: 'À traiter', warning: 'À prévoir', ok: 'Aucune alerte connue' };
  const button = (key, title, id = '', primary = false) =>
    `<button class="btn slim${primary ? ' primary' : ''}" type="button" data-parc="${key}" data-ref="${esc(id)}">${esc(title)}</button>`;
  function act(root, dispatch) {
    root.addEventListener('click', async (event) => {
      const node = event.target.closest('[data-parc]');
      if (!node || node.disabled) return;
      node.disabled = true;
      try {
        await dispatch(node.dataset.parc, node.dataset.ref);
      } catch (e) {
        if (root.isConnected) failure(e);
      } finally {
        node.disabled = false;
      }
    });
  }
  function section(title, html, back) {
    show(title, `<div class="parc">${html}${errorBox}</div>`, back, 'wide');
    return modal.querySelector('.parc');
  }
  const qrForm = () =>
    `<details class="pc-scan"><summary>Lire une étiquette Terrain</summary><form id="pc-scan">${field('serial', 'Code Terrain', '', 'text', 'maxlength="32" required placeholder="ET-…"')}${submit('Retrouver l’appareil')}</form></details>`;
  function bindScan() {
    const reader = $('#pc-scan');
    window.TerrainMobile.serial(reader);
    onSubmit(reader, async (b) => {
      const found = await api('lookup', { code: b.serial });
      if (reader.isConnected) await open(found.clientId, found.equipmentId);
    });
  }
  function machine(row) {
    return `<details class="pc-device" data-health="${esc(row.id)}"><summary><span><b>${esc(row.name)}</b><small>${join(row.location, row.brand, row.model)}</small></span><strong class="pc-${row.level}">${badge[row.level]}</strong></summary>
 <p>${join(row.serial && 'N° ' + row.serial, row.installed && 'Pose du ' + date(row.installed), row.nextVisit && 'Prochaine visite le ' + date(row.nextVisit))}</p>
 ${row.warranty ? `<p>Garantie enregistrée du ${date(row.warranty.date)} au ${date(row.warranty.until)}</p>` : ''}
 ${row.subscriptions.map((c) => `<p>Carte SIM ${c.slot === 'sim2' ? 2 : 1} · Échéance ${date(c.due)}</p>`).join('')}
 ${row.signals.map((x) => `<p class="pc-${x.level}">${join(x.label, x.day && date(x.day))}</p>`).join('')}
 <h4>Entretien préventif</h4>
 ${
   row.cycles
     .map(
       (
         c,
       ) => `<div class="pc-cycle"><div><b>${esc(c.label)}</b><small>${esc(c.source)}</small><small>Dernier repère · ${date(c.base)}${c.months ? ' · ' + c.months + ' mois' : ''}</small></div>
 <span class="pc-${c.level}">${c.due ? 'Échéance ' + date(c.due) : 'Échéance inconnue'}</span>
 ${admin && c.id ? button('cycle', 'Actualiser', c.id) : ''}</div>`,
     )
     .join('') || '<p>Aucune périodicité définie.</p>'
 }
 <div class="metier-bar">${button('device', 'Fiche technique', row.id)}${admin ? button('add', 'Ajouter un composant', row.id) + button('qr', 'Imprimer un QR', row.id) : ''}</div>
 <h4>Historique accessible</h4>${row.history.map((j) => `<p>${join(date(j.date), j.type, ...j.changes.map((c) => `${c.qty} × ${c.ref}`))}</p>`).join('') || '<p>Aucun rapport visible.</p>'}</details>`;
  }
  // Les vues en ligne contenant un plan ne remplacent jamais le coffre chiffré.
  const closePlan = () => {
    if (modal.open && modal.querySelector('.parc .pc-board')) hide();
  };
  window.addEventListener('offline', closePlan);
  window.addEventListener('pagehide', closePlan);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !admin) closePlan();
  });
  let loading = 0;
  async function open(id = '', focus = '') {
    const epoch = ++loading;
    const clients = db.clients
      .filter((c) => !c.archivedOn)
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const site = clients.find((c) => c.id === id) || (!id && clients[0]);
    if (!site) {
      section('Carnet de santé', qrForm() + '<p>Aucun site accessible.</p>', null);
      return bindScan();
    }
    const who = db.me.id;
    const data = await api('site', { clientId: site.id });
    if (epoch !== loading || db.me?.id !== who) return;
    const rows = data.machines.sort(
      (a, b) =>
        ['danger', 'warning', 'ok'].indexOf(a.level) - ['danger', 'warning', 'ok'].indexOf(b.level) ||
        name(a).localeCompare(name(b), 'fr'),
    );
    const counts = (k) => rows.filter((r) => r.level === k).length;
    const root = section(
      'Carnet de santé',
      `
 <div class="pc-main">${select('pcSite', 'Site', clients.map((c) => option(c.id, [c.name, c.city].filter(Boolean).join(' · '), site.id)).join(''))}
 ${qrForm()}</div>
 <div class="pc-counts">${['danger', 'warning', 'ok'].map((k) => `<button type="button" data-level="${k}" aria-pressed="false" class="pc-${k}"><strong>${counts(k)}</strong>${badge[k]}</button>`).join('')}</div>
 <div class="pc-areas">
 <details id="pc-levels"><summary>Plans par bâtiment et étage · ${data.plans.length}</summary>
 <div class="metier-bar">${data.plans.map((m) => button('map', label(m), m.id)).join('')}${admin ? button('newmap', 'Nouveau niveau', '', true) : ''}</div>
 ${!admin && !data.plans.length ? '<p>Aucun plan de niveau autorisé pour ce site.</p>' : ''}</details>
 <details><summary>Réceptions d’installation · ${data.visits.length}</summary>
 ${data.visits.map((v) => `<div class="pc-cycle"><b>${join(date(v.date), v.id.slice(0, 8).toUpperCase())}</b>${v.pv ? `<a class="btn slim" href="/api/parc/pdf/${encodeURIComponent(v.pv)}" download>Télécharger le PV</a>${admin ? button('revoke', 'Annuler le PV', v.id) : ''}` : button('pv', 'Préparer le PV', v.id)}</div>${archived(v)}`).join('') || '<p>Aucune installation clôturée avec droit PDF.</p>'}</details></div>
 <label class="field"><span>Rechercher un appareil</span><input id="pc-find" type="search" placeholder="Modèle, numéro de série, emplacement…"></label>
 <p>Les indicateurs dépendent des relevés, des dates et des dossiers accessibles. Ils ne constituent pas une surveillance en continu.</p>
 <div id="pc-machines">${rows.map(machine).join('')}</div><p id="pc-none" hidden>Aucun appareil à afficher.</p>`,
      null,
    );
    root.querySelector('[name=pcSite]').onchange = (event) => open(event.target.value).catch(failure);
    bindScan();
    let filter = '';
    const draw = () => {
      let n = 0;
      for (const btn of root.querySelectorAll('[data-level]'))
        btn.setAttribute('aria-pressed', String(btn.dataset.level === filter));
      for (const [i, item] of Array.from(root.querySelectorAll('[data-health]')).entries()) {
        item.hidden =
          !!(filter && rows[i].level !== filter) ||
          !findText([name(rows[i]), rows[i].brand].join(' '), $('#pc-find').value);
        if (!item.hidden) n++;
      }
      $('#pc-none').hidden = n > 0;
    };
    $('#pc-find').oninput = draw;
    for (const b of root.querySelectorAll('[data-level]'))
      b.onclick = () => {
        filter = b.dataset.level === filter ? '' : b.dataset.level;
        draw();
      };
    draw();
    if (focus === 'plans') $('#pc-levels').open = true;
    for (const item of root.querySelectorAll('[data-health]'))
      if (item.dataset.health === focus) {
        item.open = true;
        item.scrollIntoView({ block: 'nearest' });
      }
    act(root, async (key, ref) => {
      const item = rows.find((m) => m.id === ref);
      if (key === 'device') {
        const local = byId('equipment', ref);
        if (!local) throw Error('Actualisez le parc avant de continuer.');
        section(
          'Fiche technique',
          `<h3>${esc(name(item))}</h3>` +
            (Bibliotheque.forDevice(local, db.catalogSheets || db.catalog || [], false) ||
              '<p>Aucune fiche disponible.</p>'),
          () => open(site.id, ref),
        );
      }
      if (key === 'add') cycle(site.id, item);
      if (key === 'cycle') {
        const parent = rows.find((r) => r.cycles.some((c) => c.id === ref));
        cycle(
          site.id,
          parent,
          parent.cycles.find((c) => c.id === ref),
        );
      }
      if (key === 'qr') await qr(site.id, item, root);
      if (key === 'newmap') level(site, data, null);
      if (key === 'map') {
        const m = data.plans.find((x) => x.id === ref);
        const plan = await api('plan', { clientId: site.id, id: ref, version: m.version });
        if (root.isConnected) level(site, data, plan);
      }
      if (key === 'pv') acceptance(site, data, ref);
      if (key === 'revoke')
        revoke(
          site,
          data.visits.find((v) => v.id === ref),
          () => open(site.id),
        );
    });
  }

  function cycle(clientId, e, c = {}) {
    const back = () => open(clientId, e.id);
    const root = section(
      'Entretien préventif',
      `<h3>${esc(name(e))}</h3><p>Utilisez les consignes vérifiées de la notice ou un seuil de l’entreprise. Actualisez la date après chaque opération.</p>
 <form id="pc-cycle" class="metier-form">
 ${field('component', 'Composant', c.component, 'text', 'required maxlength="120" placeholder="Disque dur, optique, connecteur…"')}
 ${select('operation', 'Opération', ['Vérifier', 'Remplacer', 'Nettoyer', 'Tester'].map((k) => option(k, k, c.operation)).join(''))}
 ${field('base', 'Pose ou dernière opération', c.base || e.installed, 'date', `required max="${now()}"`)}
 ${field('months', 'Périodicité en mois', c.months, 'number', 'min="1" max="240" required')}
 <div class="actions">${c.id ? button('delete', 'Supprimer la règle') : ''}${submit('Enregistrer')}</div></form>`,
      back,
    );
    onSubmit($('#pc-cycle'), async (b) => {
      await api('cycle', {
        ...b,
        clientId,
        equipmentId: e.id,
        months: Number(b.months),
        id: c.id,
        version: c.version,
      });
      await back();
    });
    act(root, async (key) => {
      if (key === 'delete' && confirm('Supprimer cette règle préventive ?')) {
        await api('delete-cycle', { clientId, id: c.id, version: c.version });
        await back();
      }
    });
  }
  async function qr(clientId, e, previous) {
    const z = await window.TerrainMobile.scanner();
    if (!previous.isConnected) return;
    const { code } = await api('label', { clientId, equipmentId: e.id });
    if (!previous.isConnected) return;
    const matrix = new z.QRCodeWriter().encode(code, z.BarcodeFormat.QR_CODE, 300, 300, null);
    const root = section(
      'Étiquette Terrain',
      `<h3>${esc(name(e))}</h3><p>Le code ne contient ni adresse ni numéro de série. La lecture exige un compte autorisé ou la tournée chiffrée de l’appareil.</p>
 <div class="pc-sticker"><b>ElectroniSafe Terrain</b><canvas width="300" height="300" aria-label="Étiquette QR"></canvas><span>${esc(code)}</span></div>
 <div class="actions">${button('print', 'Imprimer cette étiquette', '', true)}</div>`,
      () => open(clientId, e.id),
    );
    modal.classList.add('pc-print');
    const ctx = root.querySelector('canvas').getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 300, 300);
    ctx.fillStyle = 'black';
    for (let y = 0; y < 300; y++)
      for (let x = 0; x < 300; x++) if (matrix.get(x, y)) ctx.fillRect(x, y, 1, 1);
    act(root, () => {
      // Certains navigateurs n’impriment pas les descendants d’une boîte modale.
      const sheet = root.querySelector('.pc-sticker');
      const marker = document.createComment('étiquette');
      sheet.replaceWith(marker);
      document.body.append(sheet);
      modal.style.display = 'none';
      window.addEventListener(
        'afterprint',
        () => {
          if (marker.isConnected) marker.replaceWith(sheet);
          else sheet.remove();
          modal.style.display = '';
        },
        { once: true },
      );
      window.print();
    });
  }
  const board = () =>
    `<div class="pc-board"><img alt="Plan du niveau" draggable="false"><canvas aria-hidden="true"></canvas><div class="pc-points"></div></div><div class="pc-legend" aria-live="polite"></div><small>Les cônes indiquent une direction et une ouverture théoriques. Vérifier la couverture sur place.</small>`;
  function display(root, plan, devices, change, selected) {
    const surface = root.querySelector('.pc-board'),
      base = surface.querySelector('img'),
      canvas = surface.querySelector('canvas'),
      layer = surface.querySelector('.pc-points');
    const equipment = (id) => devices.find((d) => d.id === id);
    function draw() {
      if (!base.naturalWidth) return;
      canvas.width = base.naturalWidth;
      canvas.height = base.naturalHeight;
      const ctx = canvas.getContext('2d'),
        names = [];
      layer.replaceChildren();
      for (const [index, p] of plan.points.entries()) {
        const e = equipment(p.equipmentId);
        const title = `${index + 1} · ${e ? name(e) : p.name}`;
        names.push(title);
        if (p.cone) {
          const a = ((p.cone.angle - 90) * Math.PI) / 180,
            b = (p.cone.width * Math.PI) / 360,
            x = (p.x * canvas.width) / 10000,
            y = (p.y * canvas.height) / 10000;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.arc(x, y, (canvas.width * p.cone.reach) / 100, a - b, a + b);
          ctx.closePath();
          ctx.fillStyle = 'rgba(16,185,129,0.27)';
          ctx.fill();
          ctx.strokeStyle = '#005e4d';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        const pin = document.createElement('button');
        pin.className = 'pc-pin' + (e?.level === 'danger' ? ' pc-defect' : '');
        pin.type = 'button';
        pin.title = title;
        pin.setAttribute('aria-label', title);
        pin.innerHTML =
          icon((e?.kind || p.kind) === 'Vidéo' ? 'camera' : 'map-pin', 14) + `<span>${index + 1}</span>`;
        pin.style.left = p.x / 100 + '%';
        pin.style.top = p.y / 100 + '%';
        pin.onclick = () => {
          root.querySelector('.pc-legend').textContent = title;
          if (selected) selected(p.equipmentId);
        };
        layer.append(pin);
      }
      root.querySelector('.pc-legend').textContent = names.join('  /  ');
    }
    base.onload = draw;
    base.src = plan.image;
    if (change)
      surface.onclick = (event) => {
        if (event.target !== base) return;
        const r = base.getBoundingClientRect();
        const x = Math.min(10000, Math.max(0, Math.round(((event.clientX - r.left) * 10000) / r.width)));
        const y = Math.min(10000, Math.max(0, Math.round(((event.clientY - r.top) * 10000) / r.height)));
        change(x, y);
        draw();
      };
    return draw;
  }
  function level(site, data, m) {
    const back = () => open(site.id, 'plans');
    const root = section(
      m ? label(m) : 'Ajouter un niveau',
      `
 <div class="pc-level">
 ${
   m && admin
     ? `<p>Sélectionnez un appareil et touchez le plan pour le placer. Un nouveau clic déplace le repère.</p>
 <div class="metier-bar">${select('pcDevice', 'Équipement', option('', 'Choisir') + data.machines.map((e) => option(e.id, name(e))).join(''))}${button('remove', 'Retirer le repère')}</div>
 <div id="pc-cone" hidden>${check('cone', 'Afficher le champ de vision')}<p>Le nord du dessin est en haut. L’orientation tourne dans le sens horaire. La portée est un pourcentage de la largeur du dessin.</p>
 <div class="pc-fields">${field('angle', 'Orientation (°)', 0, 'number', 'min="0" max="359"')}${field('width', 'Ouverture (°)', 90, 'number', 'min="1" max="180"')}${field('reach', 'Portée (%)', 20, 'number', 'min="1" max="100"')}</div></div>`
     : ''
 }
 ${m ? board() : ''}
 ${
   admin
     ? `<form class="metier-form" id="pc-settings">
 ${field('building', 'Bâtiment', m?.building, 'text', 'required maxlength="80"')}
 ${field('floor', 'Étage ou zone', m?.floor, 'text', 'required maxlength="80"')}
 ${m ? '' : '<label class="field span">Plan JPEG, PNG ou WebP · 20 Mo au maximum<input type="file" id="pc-upload" accept="image/png,image/jpeg,image/webp" required></label><small class="span">Masquez les codes d’accès et les données inutiles avant import. Enregistrez puis rouvrez le niveau pour placer les appareils.</small>'}
 <details class="span"><summary>Accès et consultation hors connexion</summary><p>Le droit de lire le site reste obligatoire. La modification du compte impose une nouvelle autorisation.</p>
 ${
   db.users
     .filter((u) => u.active && u.role === 'tech')
     .map(
       (u) =>
         `<label class="checkbox"><input type="checkbox" data-grant="${esc(u.id)}" ${m?.grants?.includes(u.id) ? 'checked' : ''}> ${esc(u.name)}</label>`,
     )
     .join('') || '<small>Aucun technicien actif</small>'
 }
 ${check('offline', 'Autoriser l’inclusion de ce plan dans les tournées chiffrées pendant 24 h', m?.offline)}</details>
 <div class="actions">${m ? button('delete', 'Supprimer ce niveau') : ''}${submit('Enregistrer le niveau')}</div></form>`
     : ''
 }
 </div>`,
      back,
    );
    if (m && !admin) {
      display(root, m, data.machines);
      const verify = async () => {
        if (!root.isConnected) return;
        try {
          if (!navigator.onLine || document.hidden) throw Error();
          await api('verify', { clientId: site.id, id: m.id, version: m.version });
          if (root.isConnected) setTimeout(verify, 12000);
        } catch {
          if (root.isConnected) hide();
        }
      };
      setTimeout(verify, 12000);
      return;
    }
    const form = $('#pc-settings');
    const pick = root.querySelector('[name=pcDevice]'),
      points = m?.points || [];
    const point = () => points.find((p) => p.equipmentId === pick?.value);
    if (m) {
      const cone = $('#pc-cone'),
        checkCone = cone.querySelector('[name=cone]');
      const fieldNames = ['angle', 'width', 'reach'];
      const values = () =>
        Object.fromEntries(fieldNames.map((k) => [k, Number(cone.querySelector(`[name=${k}]`).value)]));
      const selectPin = (id) => {
        pick.value = id;
        const p = point();
        $('#pc-cone').hidden = !p || data.machines.find((e) => e.id === id)?.kind !== 'Vidéo';
        checkCone.checked = !!p?.cone;
        const d = p?.cone || { angle: 0, width: 90, reach: 20 };
        for (const key of fieldNames) cone.querySelector(`[name=${key}]`).value = d[key];
      };
      const draw = display(
        root,
        m,
        data.machines,
        (x, y) => {
          if (!pick.value) return toast('Choisissez un appareil.');
          const p = point();
          if (p) Object.assign(p, { x, y });
          else points.push({ x, y, equipmentId: pick.value });
          selectPin(pick.value);
        },
        selectPin,
      );
      pick.onchange = () => selectPin(pick.value);
      cone.oninput = () => {
        if (!point()) return;
        if (checkCone.checked) {
          const options = values();
          if (
            !fieldNames.every((k) => {
              const el = cone.querySelector(`[name=${k}]`);
              return el.value && el.checkValidity();
            })
          )
            return;
          point().cone = options;
        } else delete point().cone;
        draw();
      };
      act(root, async (key) => {
        if (key === 'remove' && point()) {
          points.splice(points.indexOf(point()), 1);
          selectPin('');
          draw();
        }
        if (key === 'delete' && confirm('Supprimer ce niveau et retirer les autorisations associées ?')) {
          await api('delete-plan', { clientId: site.id, id: m.id, version: m.version });
          await back();
        }
      });
    }
    onSubmit(form, async (raw) => {
      const image = m ? undefined : await Plans.resize($('#pc-upload').files[0]);
      if (!form.isConnected) return;
      const saved = await api('save-plan', {
        building: raw.building,
        floor: raw.floor,
        points,
        image,
        offline: !!raw.offline,
        clientId: site.id,
        grants: [...form.querySelectorAll('[data-grant]:checked')].map((e) => e.dataset.grant),
        id: m?.id,
        version: m?.version,
      });
      if (!m) {
        const fresh = await api('plan', { clientId: site.id, id: saved.id, version: 1 });
        if (form.isConnected) level(site, data, fresh);
      } else await back();
    });
  }

  function offline(data, clientId) {
    const floors = data.floors;
    const plans = floors.maps.filter((m) => m.clientId === clientId);
    if (!plans.length || Date.now() >= floors.until) return '';
    return `<details class="pc-offline"><summary>Plans hors connexion · ${plans.length}</summary><small>Accès limité jusqu’au ${esc(new Date(floors.until).toLocaleString('fr-FR'))}</small>
 ${select('floorId', 'Niveau', option('', 'Choisir') + plans.map((m) => option(m.id, label(m))).join(''))}
 <div class="pc-level"></div></details>`;
  }
  async function refreshPlans(data, state) {
    if (!data.floors) return;
    const cut = () => {
      data.floors.maps = [];
      document.querySelector('#terrain-mobile .pc-offline')?.remove();
    };
    if (Date.now() >= data.floors.until || (state && !state.extensions)) return cut();
    if (!navigator.onLine || !data.floors.maps.length) return;
    const meta = data.floors.maps.map(({ id, clientId, version }) => ({ id, clientId, version }));
    try {
      const { ok } = await api('check', { day: data.day, maps: meta });
      if (meta.some((m) => !ok.includes(m.id))) {
        data.floors.maps = data.floors.maps.filter((m) => ok.includes(m.id));
        document.querySelector('#terrain-mobile .pc-offline')?.remove();
      }
    } catch {
      cut();
    }
  }
  function bindPlans(container, data, clientId) {
    const box = container.querySelector('.pc-offline');
    if (!box) return;
    const pick = box.querySelector('select'),
      zone = box.querySelector('.pc-level');
    pick.onchange = async () => {
      zone.replaceChildren();
      await refreshPlans(data);
      if (!box.isConnected) return;
      const plan = data.floors.maps.find((p) => p.id === pick.value && p.clientId === clientId);
      if (!plan) return;
      zone.innerHTML = board();
      display(zone, plan, data.items.find((item) => item.site.id === clientId).equipment);
    };
    const timer = async () => {
      if (!box.isConnected) return;
      if (box.open || Date.now() >= data.floors.until) await refreshPlans(data);
      if (box.isConnected) setTimeout(timer, 12000);
    };
    setTimeout(timer, 12000);
  }
  function bindReceipt(job) {
    if (job.type !== 'Installation' || job.archivedOn || job.formerOwner || !can('telecharger_pdf')) return;
    const target = modal.querySelector('.actions');
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'btn slim noprint';
    control.textContent = 'Réception d’installation';
    target.prepend(control);
    control.onclick = async () => {
      control.disabled = true;
      try {
        const data = await api('reception', { clientId: job.clientId, jobId: job.id });
        if (!control.isConnected) return;
        const back = () => report(job);
        const pv = data.visits[0].pv;
        if (pv) {
          const root = section(
            'Réception d’installation',
            '<div class="metier-bar"><a class="btn primary" download href="/api/parc/pdf/' +
              encodeURIComponent(pv) +
              '">Télécharger le procès-verbal</a>' +
              (admin ? button('revoke', 'Annuler le PV') : '') +
              '</div>' +
              archived(data.visits[0]),
            back,
          );
          const site = { id: job.clientId, name: job.snapshot.client.name };
          return act(root, async () => revoke(site, data.visits[0], back));
        }
        const root = acceptance(
          { id: job.clientId, name: job.snapshot.client.name },
          { ...data, machines: [], back },
          job.id,
        );
        root.insertAdjacentHTML('afterbegin', archived(data.visits[0]));
      } catch (e) {
        if (control.isConnected) failure(e);
      } finally {
        control.disabled = false;
      }
    };
  }
  const archived = (v) =>
    (v.cancelled || [])
      .map(
        (p) =>
          `<div class="pc-cycle"><small>PV annulé le ${date(p.on)}</small><a class="btn slim" href="/api/parc/pdf/${encodeURIComponent(p.id)}" download>Archive</a></div>`,
      )
      .join('');
  // Réservé au responsable. Le PV annulé reste archivé et une nouvelle réception devient possible.
  function revoke(site, visit, back) {
    section(
      'Annuler le procès-verbal',
      `<p>${join(site.name, date(visit.date))}</p>
 <p>Le document annulé reste conservé en archive, marqué annulé, jusqu’à sa date d’effacement prévue. Une nouvelle réception pourra ensuite être signée.</p>
 <form id="pc-revoke" class="metier-form">${field('reason', 'Motif de l’annulation', '', 'area', 'required maxlength="500"', true)}
 <div class="actions">${submit('Annuler le procès-verbal')}</div></form>`,
      back,
    );
    onSubmit($('#pc-revoke'), async (b) => {
      await api('cancel-receipt', {
        clientId: site.id,
        id: visit.pv,
        version: visit.version,
        reason: b.reason,
      });
      await back();
    });
  }
  function acceptance(site, data, jobId, old = {}) {
    const root = section(
      'Réception d’installation',
      `<p>${join(site.name, date(data.visits.find((j) => j.id === jobId).date))}</p>
 <form id="pc-pv" class="metier-form">
 ${select('decision', 'Décision du client', ['Sans réserve', 'Avec réserves', 'Refusée'].map((v) => option(v, v, old.decision)).join(''))}
 ${field('warranty', 'Début de garantie déclaré', old.warranty, 'date')}
 ${field('reserves', 'Réserves ou motif du refus', old.reserves, 'area', 'maxlength="2500"', true)}
 ${check('trained', 'Formation à l’utilisation réalisée', old.trained)}
 ${field('details', 'Formation effectuée ou à prévoir', old.details, 'area', 'maxlength="1000"', true)}
 <section class="span"><b>Plans à joindre au document</b><p>Vérifiez les autorisations de remise. Les photos et essais du rapport seront inclus.</p>
 ${data.plans.map((m) => `<label class="checkbox"><input type="checkbox" data-map="${esc(m.id)}" ${old.maps?.includes(m.id) ? 'checked' : ''}> ${esc(label(m))}</label>`).join('') || '<small>Aucun niveau disponible.</small>'}</section>
 <div class="actions">${submit('Relire avec le client')}</div></form>`,
      data.back || (() => open(site.id)),
    );
    onSubmit($('#pc-pv'), async (b, f) => {
      const input = {
        ...b,
        trained: !!b.trained,
        maps: [...f.querySelectorAll('[data-map]:checked')].map((n) => n.dataset.map),
        clientId: site.id,
        jobId,
      };
      const { stamp, view } = await api('preview', input);
      const attachments = [];
      for (const m of view.plans)
        attachments.push(await api('plan', { clientId: site.id, id: m.id, version: m.version }));
      if (root.isConnected) sign(site, data, view, input, stamp, attachments);
    });
    return root;
  }
  function sign(site, data, v, input, stamp, attachments) {
    const root = section(
      'Relire et signer la réception',
      `
 <div class="pc-review"><h3>${join(v.company, v.customer, v.site)}</h3>
 <p>Installation du ${date(v.date)}</p><p class="preserve">${esc(v.summary)}</p>
 ${v.equipment
   .map((e) => {
     const line = v.lines.find((l) => l.equipmentId === e.id);
     return `<section><b>${esc(name(e))}</b><p>${esc(line?.replacement)}</p>
 ${line?.checks.length ? line.checks.map((c) => `<p>${join(c.label, { defaut: 'Défaut', conforme: 'Conforme', non_teste: 'Non testé' }[c.state], c.resolved && 'Résolu sur place', c.note)}</p>`).join('') : '<small>Aucun essai renseigné</small>'}
 ${(line?.photos || []).map((src, i) => `<img class="pc-photo" alt="Photo ${i + 1}" src="${esc(src)}">`).join('')}</section>`;
   })
   .join('')}
 ${attachments.map((m) => `<h4>${esc(label(m))}</h4><div class="pc-attachment">${board()}</div>`).join('')}
 <h3>${esc(v.decision)}</h3><p class="preserve">${esc(v.reserves)}</p>
 <p>${v.trained ? 'Formation réalisée' : 'Formation non réalisée'} · ${esc(v.details)}</p>
 <p>Début de garantie déclaré · ${v.warranty ? date(v.warranty) : 'Non renseigné'}</p></div>
 <form id="pc-sign">${field('signer', 'Nom de la personne qui signe', '', 'text', 'required maxlength="140"')}
 <div class="pc-cycle"><b>Signature de réception</b>${button('erase', 'Effacer')}</div>
 <canvas id="pc-pad" width="800" height="240" aria-label="Signature du client au doigt ou à la souris"></canvas>
 <label class="checkbox"><input type="checkbox" required> Je confirme ma décision et autorise l’archivage de cette signature avec la réception.</label>
 <div class="actions">${submit('Enregistrer définitivement')}</div></form>`,
      () => acceptance(site, data, v.jobId, input),
    );
    root.querySelectorAll('.pc-attachment').forEach((el, i) => display(el, attachments[i], data.machines));
    const canvas = $('#pc-pad'),
      ctx = canvas.getContext('2d');
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#13233b';
    let strokes = [],
      pointer = null,
      count = 0;
    const point = (e) => {
      const b = canvas.getBoundingClientRect();
      return [
        Math.max(0, Math.min(800, Math.round(((e.clientX - b.left) * 800) / b.width))),
        Math.max(0, Math.min(240, Math.round(((e.clientY - b.top) * 240) / b.height))),
      ];
    };
    canvas.onpointerdown = (e) => {
      if (pointer !== null || strokes.length >= 100 || count >= 6000) return;
      pointer = e.pointerId;
      canvas.setPointerCapture(pointer);
      const p = point(e);
      strokes.push([p]);
      count++;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
    };
    canvas.onpointermove = (e) => {
      if (e.pointerId !== pointer || count >= 6000) return;
      const p = point(e);
      strokes[strokes.length - 1].push(p);
      count++;
      ctx.lineTo(p[0], p[1]);
      ctx.stroke();
    };
    canvas.onlostpointercapture = () => {
      pointer = null;
    };
    act(root, async (key) => {
      if (key === 'erase') {
        pointer = null;
        count = 0;
        strokes = [];
        ctx.clearRect(0, 0, 800, 240);
      }
    });
    onSubmit($('#pc-sign'), async (b) => {
      if ([...root.querySelectorAll('.pc-review img')].some((img) => !img.complete || !img.naturalWidth))
        throw Error('Attendez le chargement de toutes les illustrations ou rouvrez le dossier.');
      const { id } = await api('receipt', {
        ...input,
        stamp,
        confirm: true,
        signature: { name: b.signer, strokes: strokes.filter((l) => l.length > 1) },
      });
      if (root.isConnected)
        section(
          'Réception enregistrée',
          `<p>Le procès-verbal est archivé dans le carnet du site. Remettez le document au client par un moyen autorisé.</p>
 <a href="/api/parc/pdf/${encodeURIComponent(id)}" download class="btn primary">Télécharger le procès-verbal</a>`,
          data.back || (() => open(site.id)),
        );
    });
  }
  return { open, offline, bindPlans, refreshPlans, bindReceipt };
})();
