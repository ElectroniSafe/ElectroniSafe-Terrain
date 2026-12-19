// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Positions = (() => {
  const labels = {
    housenumber: 'Numéro de rue',
    street: 'Rue',
    city: 'Commune',
    manual: 'Repère manuel',
    unknown: 'Position inconnue',
  };
  const sources = {
    ign: 'IGN',
    photon: 'Photon',
    nominatim: 'Nominatim',
    manual: 'Saisie manuelle',
    none: 'Aucun résultat',
  };
  const valid = (p) =>
    Number.isFinite(p?.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p?.lng) && Math.abs(p.lng) <= 180;
  const precision = (o) =>
    Object.prototype.hasOwnProperty.call(labels, o.precision) ? o.precision : valid(o) ? 'manual' : 'unknown';
  const countries = ['FR', 'IT', 'CH', 'BE', 'LU', 'DE', 'ES', 'PT', 'GB', 'NL', 'AT', 'MC', 'AD'];
  const countryCode = (value) => value.trim().toUpperCase();
  function fields(o) {
    const names =
      typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['fr'], { type: 'region' }) : null;
    const choices = countries
      .map((code) => `<option value="${code}">${esc(names?.of(code) || code)}</option>`)
      .join('');
    return (
      field(
        'country',
        'Pays · code à 2 lettres',
        o.country || 'FR',
        'text',
        'list="pos-countries" maxlength="2" pattern="[A-Za-z]{2}" required autocapitalize="characters" placeholder="FR"',
        true,
      ) +
      `<datalist id="pos-countries">${choices}</datalist>` +
      panel(o, true)
    );
  }
  function info(o, writing, pending = false, manual = false) {
    const level = manual ? 'manual' : precision(o);
    if (
      !db.demo &&
      o.country &&
      o.country !== 'FR' &&
      !db.maps?.foreignSearch &&
      !manual &&
      (pending || level === 'unknown')
    ) {
      const help = !admin
        ? 'Demandez au responsable de placer le repère.'
        : writing
          ? 'Placez le repère sur la carte ou saisissez les coordonnées.'
          : 'Ouvrez « Modifier » pour placer le repère ou saisir les coordonnées.';
      return `<div class="pos-quality pos-caution"><b>Aucun service d’adresses configuré pour ce pays.</b><small>${help}</small></div>`;
    }
    if (pending && !manual)
      return '<small>La position sera calculée à l’enregistrement de cette adresse.</small>';
    const when = Date.parse(o.geoDate);
    const stamp = manual
      ? 'À enregistrer'
      : join(
          Object.prototype.hasOwnProperty.call(sources, o.geoSource) ? sources[o.geoSource] : '',
          Number.isFinite(when) ? new Date(when).toLocaleDateString('fr-FR') : '',
        );
    let message = '';
    if (level === 'manual') message = 'Ce repère est prioritaire tant que l’adresse reste inchangée.';
    else if (level !== 'housenumber')
      message =
        level === 'unknown'
          ? o.country && o.country !== 'FR'
            ? 'Adresse non localisée dans ce pays.'
            : 'Adresse non localisée au numéro.'
          : 'La position est approximative.';
    if (message) {
      if (admin)
        message += writing
          ? ' Corrigez l’adresse ou déplacez le repère sur la carte.'
          : ' Ouvrez « Modifier » pour corriger l’adresse ou déplacer le repère.';
      else if (level !== 'manual') message += ' Signalez au responsable toute correction nécessaire.';
    }
    return `<div class="pos-quality ${message ? 'pos-caution' : ''}"><b>${labels[level]}</b>${stamp ? `<span> · ${stamp}</span>` : ''}${message ? `<small>${message}</small>` : ''}</div>`;
  }
  function panel(o, writing = false) {
    const editable = writing && admin;
    const manualFields = editable
      ? `<div class="grid rt-gps">
    ${field('lat', 'Latitude', o.lat ?? '', 'number', 'min="-90" max="90" step="any" inputmode="decimal"')}
    ${field('lng', 'Longitude', o.lng ?? '', 'number', 'min="-180" max="180" step="any" inputmode="decimal"')}
    </div><button type="button" class="link pos-reset" hidden>Annuler la correction</button>`
      : '';
    const notice = writing
      ? `<small>${db.demo ? 'Démonstration locale, aucune adresse envoyée.' : 'À la création ou au changement d’adresse, seule l’adresse du site est envoyée au service de localisation. En France, ce service est celui de l’IGN.'}</small>`
      : '';
    return `<section class="span pos-box">
   <h3>Position du site</h3>${notice}
   <div class="pos-info" aria-live="polite">${info(o, writing, writing && !o.id)}</div>
   <div class="pos-mapbox">
     <div class="pos-map" role="${editable ? 'group' : 'img'}" aria-label="Carte du site" ${editable ? 'tabindex="0" aria-describedby="pos-instructions"' : ''}>
       <div class="pos-ground"></div>
       <span class="pos-marker" aria-hidden="true" hidden>${icon('map-pin', 32)}</span>
     </div>
     <div class="pos-zoom">
       <button type="button" aria-label="Zoom avant">+</button>
       <button type="button" aria-label="Zoom arrière">−</button>
     </div>
   </div>
   <small class="pos-value" ${editable ? 'aria-live="polite"' : ''}></small>
   ${editable ? '<small id="pos-instructions">Touchez la carte, faites glisser le repère ou utilisez les flèches du clavier. Vous pouvez aussi saisir les coordonnées.</small>' : ''}
   ${manualFields}
   </section>`;
  }
  function read(obj, form) {
    obj.country = countryCode(form.elements.country.value);
    for (const key of ['geoHint', 'precision', 'geoSource', 'geoDate', 'manualPosition', 'lat', 'lng'])
      delete obj[key];
    if (!admin || form.dataset.position !== 'manual') return;
    const { lat, lng } = form.elements;
    const point = { lat: Number(lat.value), lng: Number(lng.value) };
    if (!lat.value || !lng.value || !valid(point))
      throw Error('Indiquez les deux coordonnées ou annulez la correction.');
    Object.assign(obj, point, { manualPosition: true });
  }

  const { project, unproject } = CarteTournee;
  const clip = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  function localPlan({ lat, lng, zoom, width, height }) {
    const center = project({ lat, lng }, zoom);
    const a = project({ lat: 45.67175, lng: 5.7735 }, zoom);
    const b = project({ lat: 45.53525, lng: 6.0465 }, zoom);
    const x = a.x - center.x + width / 2,
      y = a.y - center.y + height / 2,
      w = b.x - a.x,
      h = b.y - a.y;
    const region = x < width && y < height && x + w > 0 && y + h > 0 && w > 30;
    const meters = (40075016.69 * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** zoom);
    const step = Math.max(0.001, 10 ** Math.floor(Math.log10(80 * meters)));
    const unit = step * (step * 5 <= 80 * meters ? 5 : step * 2 <= 80 * meters ? 2 : 1);
    const scale = unit >= 1000 ? `${unit / 1000} km` : `${unit} m`;
    return `${region ? `<img class="pos-region" alt="" draggable="false" src="/savoie.svg#tournee" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">` : ''}
  <span class="pos-grid" style="background-position:${-center.x + width / 2}px ${-center.y + height / 2}px"></span>
  <span class="pos-scale" style="width:${clip(unit / meters, 10, 95)}px">${scale}</span>
  <span class="pos-credit">${region ? '© IGN · BD CARTO' : 'Grille GPS'}</span>`;
  }

  function mount(host, o) {
    const panel = host.querySelector('.pos-box');
    if (!panel) return;
    const map = panel.querySelector('.pos-map'),
      marker = panel.querySelector('.pos-marker');
    const ground = panel.querySelector('.pos-ground'),
      value = panel.querySelector('.pos-value');
    const [plus, minus] = panel.querySelectorAll('.pos-zoom button');
    const f = host.elements;
    const editable = f && admin;
    const country = () => (f ? countryCode(f.country.value) : o.country || 'FR');
    const address = () =>
      f &&
      ['address', 'zip', 'city', 'country']
        .map((k) => (k === 'country' ? countryCode(f[k].value) : f[k].value.trim()))
        .join('\n');
    const initial = address();
    let last = initial,
      point,
      center,
      zoom;
    const initialZoom = () =>
      db.demo ? 13 : precision(o) === 'city' ? 12 : precision(o) === 'street' ? 15 : 17;
    function place() {
      if (!map.clientWidth) return;
      const c = project(center, zoom);
      marker.hidden = !point;
      if (point) {
        const p = project(point, zoom);
        const world = 256 * 2 ** zoom;
        const dx = p.x - c.x;
        marker.style.left = map.clientWidth / 2 + dx - world * Math.round(dx / world) + 'px';
        marker.style.top = map.clientHeight / 2 + p.y - c.y + 'px';
      }
      value.textContent = point
        ? `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`
        : last === initial && valid(o.geoHint)
          ? 'Vue indicative de la commune · aucun repère enregistré.'
          : 'Vue indicative · aucun repère sélectionné.';
    }
    let previous;
    function draw() {
      const width = map.clientWidth,
        height = map.clientHeight;
      if (!width) return;
      const frame = { ...center, zoom, width, height, country: country() };
      const key = JSON.stringify(frame);
      if (previous !== key) {
        previous = key;
        ground.innerHTML = db.demo
          ? localPlan(frame)
          : /^[A-Z]{2}$/.test(frame.country)
            ? CarteTournee.tuiles({ ...frame, demo: db.demo, maps: db.maps })
            : '';
      }
      plus.disabled = zoom >= 18;
      minus.disabled = zoom <= 0;
      place();
    }
    function refreshStatus() {
      panel.querySelector('.pos-info').innerHTML = info(
        { ...o, country: country() },
        !!f,
        !!f && (!o.id || last !== initial),
        host.dataset.position === 'manual',
      );
      if (editable) panel.querySelector('.pos-reset').hidden = host.dataset.position !== 'manual';
    }
    function inputs() {
      if (editable) {
        f.lat.value = point?.lat ?? '';
        f.lng.value = point?.lng ?? '';
      }
    }
    function reset() {
      delete host.dataset.position;
      point = last === initial && valid(o) ? { lat: o.lat, lng: o.lng } : null;
      const hint = last === initial && valid(o.geoHint) ? o.geoHint : null;
      const france = country() === 'FR';
      center = point || hint || (france ? { lat: 46.5, lng: 2.5 } : { lat: 25, lng: 0 });
      zoom = point ? initialZoom() : hint ? 13 : france ? 5 : 2;
      inputs();
      refreshStatus();
      draw();
    }
    function changeZoom(n) {
      center = point || center;
      zoom = clip(zoom + n, 0, 18);
      draw();
    }
    plus.onclick = () => changeZoom(1);
    minus.onclick = () => changeZoom(-1);
    reset();
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => (map.isConnected ? draw() : observer.disconnect()));
      observer.observe(map);
    }
    if (!f) return;
    function onAddress() {
      if (last === address()) return;
      last = address();
      reset();
    }
    for (const name of ['address', 'zip', 'city', 'country']) {
      f[name].addEventListener('input', onAddress);
      f[name].addEventListener('change', onAddress);
    }
    if (!editable) return;
    panel.querySelector('.pos-reset').onclick = reset;
    function changed() {
      host.dataset.position = 'manual';
      editing = true;
      refreshStatus();
    }
    function numeric() {
      changed();
      const p = { lat: +f.lat.value, lng: +f.lng.value };
      point = f.lat.value && f.lng.value && valid(p) ? p : null;
      if (point) {
        center = point;
        zoom = initialZoom();
      }
      draw();
    }
    f.lat.oninput = f.lng.oninput = changed;
    f.lat.onchange = f.lng.onchange = numeric;
    function move(p) {
      point = { lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) };
      inputs();
      changed();
      place();
    }
    map.onkeydown = (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const p = project(point || center, zoom);
      move(unproject({ x: p.x + d[0] * step, y: p.y + d[1] * step }, zoom));
      const c = project(center, zoom);
      if (Math.abs(p.x - c.x) > map.clientWidth / 2 - 45 || Math.abs(p.y - c.y) > map.clientHeight / 2 - 45) {
        center = point;
        draw();
      }
    };
    let drag = null;
    map.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      const r = map.getBoundingClientRect();
      const c = project(center, zoom);
      const pin = point && marker.contains(e.target);
      drag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        pin,
        start: pin ? project(point, zoom) : c,
        click: { x: c.x + e.clientX - r.left - r.width / 2, y: c.y + e.clientY - r.top - r.height / 2 },
      };
      map.setPointerCapture(e.pointerId);
    };
    map.onpointermove = (e) => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      if (drag.pin) move(unproject({ x: drag.start.x + dx, y: drag.start.y + dy }, zoom));
      else ground.style.transform = `translate(${dx}px,${dy}px)`;
    };
    function finish(e) {
      if (drag?.id !== e.pointerId) return;
      const d = drag;
      drag = null;
      ground.style.transform = '';
      if (!d.pin && e.type === 'pointerup') {
        if (!d.moved) move(unproject(d.click, zoom));
        else center = unproject({ x: d.start.x + d.x - e.clientX, y: d.start.y + d.y - e.clientY }, zoom);
      }
      draw();
    }
    map.onpointerup = map.onpointercancel = finish;
  }
  async function batches(ids, send, tick, stop) {
    const items = [];
    for (let n = 0; n < ids.length && !stop(); n += 5) {
      const part = ids.slice(n, n + 5);
      const result = await send('positions/recalculate', { ids: part });
      for (const id of part)
        items.push(
          result.items.find((x) => x.id === id) || { id, precision: 'unknown', error: 'Résultat manquant' },
        );
      tick(items.length);
    }
    return items;
  }
  function summary(items, total) {
    const check = items.filter((o) => o.error || !['housenumber', 'manual'].includes(o.precision));
    const manual = items.filter((o) => o.precision === 'manual' && !o.error).length;
    return `<p role="status">${items.length} / ${total} ${total > 1 ? 'sites traités' : 'site traité'} · ${items.length - check.length - manual} au numéro · ${manual} ${manual > 1 ? 'repères manuels conservés' : 'repère manuel conservé'} · ${check.length} à vérifier</p>
  ${check
    .map((o) => {
      const site = byId('clients', o.id);
      if (!site) return '';
      return `<div class="rt-queue"><div><b>${esc(site.name)}</b><small>${esc(fullAddress(site))} · ${esc(site.country || 'FR')}</small><small>${esc(o.error || labels[precision(o)])}</small></div>${btn('client:' + site.id, 'Vérifier', '', 'btn slim')}</div>`;
    })
    .join('')}`;
  }
  let running = false;
  async function recalculate(button) {
    if (!admin || running) return;
    const box = button.nextElementSibling;
    const ids = db.clients.map((c) => c.id);
    if (!ids.length) {
      box.textContent = 'Aucun site à traiter.';
      return;
    }
    if (
      !confirm(
        `Recalculer les positions de ${many(ids.length, 'site')} ? Les repères manuels seront conservés. ${db.demo ? 'En démonstration, aucun appel extérieur.' : 'Seules les adresses seront transmises aux services configurés.'}`,
      )
    )
      return;
    running = true;
    const save = $('#rt-settings button[type=submit]');
    save.disabled = true;
    box.innerHTML = '<p role="status"></p><button class="link" type="button">Arrêter après ce lot</button>';
    const stop = box.querySelector('button');
    let cancelled = false;
    stop.onclick = () => {
      cancelled = true;
      stop.disabled = true;
    };
    const progress = (n) => {
      box.firstElementChild.textContent = `${n} / ${ids.length} positions traitées`;
    };
    try {
      progress(0);
      const items = await batches(ids, request, progress, () => cancelled || !box.isConnected || !admin);
      await load();
      if (box.isConnected && admin) {
        render();
        box.innerHTML = summary(items, ids.length);
      }
    } catch (e) {
      if (box.isConnected)
        box.textContent = 'Traitement interrompu. Les lots déjà enregistrés sont conservés.';
      throw e;
    } finally {
      save.disabled = false;
      running = false;
    }
  }
  return { fields, panel, read, mount, recalculate };
})();
