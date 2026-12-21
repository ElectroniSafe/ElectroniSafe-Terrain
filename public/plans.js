// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Plans = (() => {
  const endpoint = (id) => 'plans/site/' + encodeURIComponent(id);
  const describe = (item) =>
    [item.name, item.brand, item.model, item.serial, item.location].filter(Boolean).join(' · ');
  async function resize(file) {
    if (
      !file ||
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      file.size > 20 * 1024 * 1024
    )
      throw Error('Choisissez un JPEG, PNG ou WebP de moins de 20 Mo.');
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw Error('Le plan n’est pas lisible. Vérifiez le fichier.');
    }
    try {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { alpha: false });
      for (const side of [2048, 1600, 1200, 900]) {
        const ratio = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const result = canvas.toDataURL('image/jpeg', 0.9);
        if (result.length <= 2000 * 1024) return result;
      }
      throw Error('Image trop volumineuse. Réduisez le plan avant de réessayer.');
    } finally {
      bitmap.close();
    }
  }
  let timer;
  function clearView() {
    clearTimeout(timer);
    const area = $('#plan-site');
    if (!area) return;
    area.querySelector('img')?.removeAttribute('src');
    area.replaceChildren();
    hide();
  }
  function unavailable() {
    if (!$('#plan-site')) return;
    clearView();
    toast('Plan fermé. Reconnectez-vous et vérifiez votre accès au site.');
  }
  window.addEventListener('offline', unavailable);
  window.addEventListener('pagehide', clearView);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    const area = $('#plan-site');
    if (area && !admin) clearView();
  });
  async function open(id = '') {
    try {
      if (!navigator.onLine) throw Error('Les plans nécessitent une connexion.');
      clearTimeout(timer);
      if (id) return await display(id);
      const { sites } = await request('plans/liste');
      const available = db.clients.filter((c) => admin || sites.includes(c.id));
      show(
        'Plans des sites',
        `<section id="plan-site">
       <p>Le plan simple reste en ligne uniquement. Il est exclu des rapports et tournées.</p>
 ${db.extensions ? '<button id="plan-levels" class="btn" type="button">Plans multi-niveaux et carnet de santé</button>' : ''}
       ${available.length ? field('plan-search', 'Rechercher un site') : ''}
       <div id="plan-list"></div></section>`,
        null,
        'wide',
      );
      if (db.extensions) $('#plan-levels').onclick = () => Parc.open();
      const search = $('[name=plan-search]');
      const draw = () => {
        const q = search?.value.trim().toLowerCase() || '';
        const list = $('#plan-list');
        list.innerHTML =
          available
            .filter((c) => [c.name, c.city].join(' ').toLowerCase().includes(q))
            .map(
              (c) =>
                `<button class="row" data-plan-open="${esc(c.id)}" type="button"><span class="info"><b>${esc(c.name)}</b><small>${join(c.city, sites.includes(c.id) ? 'Plan disponible' : 'Ajouter un plan')}</small></span>${icon('chevron-right')}</button>`,
            )
            .join('') || empty('Aucun plan disponible pour cette sélection');
        for (const entry of list.querySelectorAll('button'))
          entry.onclick = () => void open(entry.dataset.planOpen);
      };
      if (search) search.oninput = draw;
      draw();
    } catch (error) {
      failure(error);
    }
  }
  async function display(id) {
    const site = byId('clients', id);
    if (!site) throw Error('Site indisponible dans votre espace.');
    const url = endpoint(id);
    const { rev, points, grants } = await request(url);
    if (!navigator.onLine || document.hidden) throw Error('Rouvrez le plan avec une connexion active.');
    const equipment = forSite('equipment', id).filter((e) => !e.retiredOn);
    const devices = new Map(equipment.map((e) => [e.id, e]));
    const markers = points.filter((p) => devices.has(p.equipmentId));
    const techs = admin ? db.users.filter((u) => u.active && u.role === 'tech') : [];
    show(
      'Plan du site',
      `<section id="plan-site"><h3>${esc(site.name)}</h3>
   ${
     rev
       ? `<p>${admin ? 'Sélectionnez un appareil et touchez le plan pour le placer. Faites glisser les repères ou déplacez-les avec les flèches du clavier.' : 'Touchez un repère pour identifier le matériel et accéder à sa fiche.'}</p>
   <div class="plan-controls">
     <label class="field"><span>Équipement</span><select id="plan-device">${option('', 'Choisir un appareil')}${equipment
       .filter((e) => admin || markers.some((p) => p.equipmentId === e.id))
       .map((e) => option(e.id, describe(e)))
       .join('')}</select></label>
     <button id="plan-card" type="button" class="btn slim" disabled>Ouvrir la fiche</button>
     ${admin ? '<button id="plan-unpin" type="button" class="link" disabled>Retirer le repère</button>' : ''}
   </div>
   <div class="plan-zoom"><div class="plan-board" id="plan-board">
    <img alt="Plan du site" draggable="false">
    <div id="plan-markers"></div>
   </div></div>
   <div class="panelHead"><p id="plan-info" role="status"></p>${admin ? '<button type="button" id="plan-save" class="btn primary" disabled>Enregistrer les repères</button>' : ''}</div>
   <p class="plan-caption" id="plan-selection"></p>`
       : ''
   }
   ${
     admin && rev
       ? `<details class="plan-settings"><summary>Accès des techniciens · ${grants.length}</summary>
    <p>Autorisation de lecture pour ce plan uniquement. L’accès à la fiche du site reste nécessaire. Chaque changement est immédiat.</p>
    ${techs.map((u) => `<label class="checkbox"><input type="checkbox" data-plan-grant="${esc(u.id)}" ${grants.includes(u.id) ? 'checked' : ''}> ${esc(u.name)}</label>`).join('') || '<p>Aucun technicien actif.</p>'}
   </details>`
       : ''
   }
   ${
     admin
       ? `<details class="plan-settings" ${rev ? '' : 'open'}><summary>${rev ? 'Remplacer ou supprimer le plan' : 'Ajouter une image du plan'}</summary>
   <p>JPEG, PNG ou WebP, jusqu’à 20 Mo. L’image sera réduite sur cet appareil. Masquez les codes d’accès et les données inutiles avant l’import.</p>
   <input id="plan-file" type="file" accept="image/jpeg,image/png,image/webp">
   <div class="directions"><button class="btn primary" id="plan-upload" type="button">${rev ? 'Remplacer' : 'Enregistrer le plan'}</button>
    ${rev ? '<button class="link" id="plan-delete" type="button">Supprimer le plan</button>' : ''}</div></details>`
       : ''
   }
   ${errorBox}</section>`,
      () => void open(),
      'wide',
    );
    const root = $('#plan-site');
    let busy = false;
    async function run(action) {
      if (busy || !root.isConnected) return;
      busy = true;
      root.inert = true;
      try {
        await action();
        if (root.isConnected) {
          editing = false;
          await display(id);
        }
      } catch (error) {
        if (root.isConnected) failure(error);
      } finally {
        root.inert = false;
        busy = false;
      }
    }
    if (admin) {
      $('#plan-upload').onclick = () =>
        void run(async () => {
          const file = $('#plan-file').files[0];
          const image = await resize(file);
          if (!root.isConnected) return;
          if (
            rev &&
            !confirm('Remplacer le plan ? Les repères et toutes les autorisations de ce site seront retirés.')
          )
            throw Error('Remplacement annulé.');
          await request(url, { rev, image }, 'PUT');
        });
      if (!rev) return;
      $('#plan-delete').onclick = () => {
        if (confirm('Supprimer le plan, tous ses repères et ses autorisations ?'))
          void run(() => request(url, { rev }, 'DELETE'));
      };
      for (const box of root.querySelectorAll('[data-plan-grant]'))
        box.onchange = () => {
          const granted = box.checked;
          box.checked = !granted;
          if (editing && !confirm('Modifier cet accès et abandonner les déplacements non enregistrés ?'))
            return;
          void run(() => request(url + '/acces', { rev, userId: box.dataset.planGrant, granted }, 'PUT'));
        };
      $('#plan-save').onclick = () =>
        void run(() => request(url + '/points', { rev, points: markers }, 'PUT'));
    }
    if (!rev) return;
    const image = root.querySelector('img');
    image.onerror = () => {
      if (root.isConnected) unavailable();
    };
    image.src = '/api/' + url + '/image?rev=' + encodeURIComponent(rev);
    const verify = async () => {
      if (!root.isConnected) return;
      if (!navigator.onLine) return unavailable();
      try {
        const snapshot = await request(url);
        if (!root.isConnected) return;
        if (snapshot.rev !== rev) return unavailable();
        timer = setTimeout(verify, 12000);
      } catch {
        if (root.isConnected) unavailable();
      }
    };
    timer = setTimeout(verify, 12000);
    const board = $('#plan-board'),
      layer = $('#plan-markers'),
      choice = $('#plan-device');
    const marker = () => markers.find((p) => p.equipmentId === choice.value);
    function selectDevice() {
      const device = devices.get(choice.value);
      $('#plan-info').textContent =
        `${markers.length} repère${markers.length === 1 ? '' : 's'}${admin && editing ? ' · Non enregistré' : ''}`;
      $('#plan-selection').textContent = device ? describe(device) : '';
      $('#plan-card').disabled = !device;
      if (admin) {
        $('#plan-unpin').disabled = !marker();
        $('#plan-save').disabled = !editing;
      }
      for (const pin of layer.children)
        pin.setAttribute('aria-pressed', String(pin.dataset.device === choice.value));
    }
    function position(point, pin) {
      pin.style.left = point.x / 100 + '%';
      pin.style.top = point.y / 100 + '%';
    }
    function move(event, p) {
      const box = image.getBoundingClientRect();
      const limit = (n) => Math.min(10000, Math.max(0, Math.round(n * 10000)));
      p.x = limit((event.clientX - box.left) / box.width);
      p.y = limit((event.clientY - box.top) / box.height);
      editing = true;
      selectDevice();
    }
    function draw() {
      layer.replaceChildren();
      markers.forEach((point, i) => {
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'plan-pin';
        pin.dataset.device = point.equipmentId;
        pin.textContent = String(i + 1);
        pin.title = describe(devices.get(point.equipmentId));
        pin.setAttribute('aria-label', `Repère ${i + 1} · ${pin.title}`);
        pin.onclick = () => {
          choice.value = point.equipmentId;
          selectDevice();
        };
        if (admin) {
          pin.classList.add('movable');
          pin.onpointerdown = (event) => {
            if (!event.isPrimary || event.button !== 0) return;
            pin.setPointerCapture(event.pointerId);
            choice.value = point.equipmentId;
            selectDevice();
          };
          pin.onpointermove = (event) => {
            if (!pin.hasPointerCapture(event.pointerId)) return;
            move(event, point);
            position(point, pin);
          };
          pin.onkeydown = (e) => {
            const offset = {
              ArrowLeft: [-100, 0],
              ArrowRight: [100, 0],
              ArrowUp: [0, -100],
              ArrowDown: [0, 100],
            }[e.key];
            if (!offset) return;
            e.preventDefault();
            point.x = Math.max(0, Math.min(10000, point.x + offset[0]));
            point.y = Math.max(0, Math.min(10000, point.y + offset[1]));
            editing = true;
            choice.value = point.equipmentId;
            position(point, pin);
            selectDevice();
          };
        }
        position(point, pin);
        layer.append(pin);
      });
      selectDevice();
    }
    choice.onchange = selectDevice;
    $('#plan-card').onclick = () => {
      if (editing && !confirm('Ouvrir la fiche sans enregistrer le déplacement des repères ?')) return;
      edit('equipment', choice.value, id, {}, () => void open(id));
    };
    if (admin) {
      board.onclick = (e) => {
        if (e.target !== image) return;
        if (!choice.value) return toast('Choisissez d’abord un équipement.');
        let pin = marker();
        if (!pin) {
          pin = { equipmentId: choice.value };
          markers.push(pin);
        }
        move(e, pin);
        draw();
      };
      $('#plan-unpin').onclick = () => {
        const index = markers.indexOf(marker());
        if (index < 0) return;
        markers.splice(index, 1);
        editing = true;
        draw();
      };
    }
    draw();
  }
  return { open, resize };
})();
