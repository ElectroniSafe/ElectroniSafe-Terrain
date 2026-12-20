// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Tournees = (() => {
  const queue = () =>
    db.jobs
      .filter((j) => !j.archivedOn && j.userId === null && j.status === 'planned' && j.type === 'Maintenance')
      .sort(byDate);
  const workers = () =>
    db.users.filter((u) => u.active).sort((a, b) => Number(a.role === 'admin') - Number(b.role === 'admin'));
  const workerOptions = (id) =>
    workers()
      .map((u) => option(u.id, u.name, id))
      .join('');
  const site = (j) => byId('clients', j.clientId);
  const task = (key, label, primary = false) =>
    `<button type="button" class="btn slim${primary ? ' primary' : ''}" data-route="${key}">${esc(label)}</button>`;
  function geoFields(o) {
    return `<div class="grid rt-gps">
    ${field('lat', 'Latitude', o.lat ?? '', 'number', 'min="-90" max="90" step="any" placeholder="45,566"')}
    ${field('lng', 'Longitude', o.lng ?? '', 'number', 'min="-180" max="180" step="any" placeholder="5,921"')}</div>
    ${searchBox()}`;
  }

  const personal = (id) => !!id && db.routing.personal?.includes(id);
  function departureFields(o) {
    const fallback = db.routing.base
      ? 'Par défaut, départ et retour à l’agence.'
      : 'Sans point personnel ni agence, seuls les trajets entre sites sont comptés.';
    return `<section class="span rt-config rt-departure">
       <h3>Départ et retour</h3>
       ${check('personal', 'Utiliser un point personnel (domicile ou autre lieu)', personal(o.id))}
       <small class="rt-default">${fallback}</small>
       <small class="rt-inactive" hidden>La désactivation du compte efface le point personnel.</small>
       <fieldset class="rt-point" hidden disabled>
       <small class="rt-inform">Informez le technicien avant d’enregistrer ce point ; un point de rendez-vous proche suffit souvent.</small>
       <small>Ce point remplace l’agence pour le premier et le dernier trajet. Seuls le responsable et l’intervenant le voient sur la tournée.</small>
       ${db.demo ? '<small>Démonstration locale. Utilisez des coordonnées fictives.</small>' : `<div class="grid">${field('address', 'Adresse à rechercher en France (facultatif)', '', 'text', 'autocomplete="off" maxlength="520" placeholder="Numéro, rue, code postal et ville"', true)}</div>${searchBox()}`}
       <div class="grid rt-coordinates">
         ${field('country', 'Pays', 'FR', 'text', 'required maxlength="2" pattern="[A-Za-z]{2}" autocapitalize="characters"')}
         ${field('lat', 'Latitude', '', 'number', 'required min="-90" max="90" step="any" placeholder="45,566"')}
         ${field('lng', 'Longitude', '', 'number', 'required min="-180" max="180" step="any" placeholder="5,921"')}
       </div>
       <small>${db.demo ? '' : 'Terrain conserve le pays et les coordonnées. Le calcul des trajets transmet les coordonnées au service routier.'}</small>
       </fieldset>
       <small class="rt-loading" role="status"></small>
    </section>`;
  }
  async function mountDeparture(form, o) {
    const box = form.querySelector('.rt-departure');
    const f = form.elements,
      fields = box.querySelector('.rt-point'),
      status = box.querySelector('.rt-loading');
    let ready = !personal(o.id);
    function toggle() {
      const inactive = f.active && !f.active.checked;
      f.personal.disabled = !!inactive;
      box.querySelector('.rt-inactive').hidden = !inactive;
      box.querySelector('.rt-default').hidden = !!inactive || f.personal.checked;
      const hidden = !!inactive || !f.personal.checked;
      fields.hidden = hidden;
      fields.disabled = hidden || !ready;
      status.hidden = hidden;
    }
    f.active?.addEventListener('change', toggle);
    f.personal.addEventListener('change', toggle);
    toggle();
    if (f.address) {
      const answers = box.querySelector('.rt-answers');
      f.address.oninput = () => {
        f.lat.value = f.lng.value = '';
        answers.textContent = '';
      };
      for (const field of [f.lat, f.lng])
        field.oninput = () => {
          f.address.value = '';
          answers.textContent = '';
        };
    }
    if (ready) return;
    status.textContent = 'Chargement du point personnel…';
    try {
      const data = await request('routes/departure/' + o.id);
      if (!form.isConnected) return;
      if (data.version !== o.version || !data.point) throw Error('Fiche modifiée. Actualisez la page.');
      for (const k of ['country', 'lat', 'lng']) f[k].value = data.point[k];
      ready = true;
      status.textContent = '';
      toggle();
    } catch (e) {
      status.textContent = e.message;
    }
  }
  function readDeparture(obj, form) {
    const f = form.elements;
    for (const key of ['address', 'country', 'lat', 'lng', 'personal']) delete obj[key];
    if (f.personal.disabled || !f.personal.checked) {
      obj.departure = null;
      return;
    }
    if (form.querySelector('.rt-point').disabled)
      throw Error('Point personnel indisponible. Actualisez la page avant d’enregistrer.');
    const position = coords(form);
    if (position.lat === null || f.address?.value.trim())
      throw Error('Sélectionnez une adresse ou saisissez les deux coordonnées.');
    obj.departure = { ...position, country: f.country.value.toUpperCase() };
  }
  function searchBox() {
    return `<div class="rt-search">${task('locate', 'Rechercher avec l’IGN')}<small>Recherche facultative. Seule l’adresse saisie sera communiquée à l’IGN.</small></div>
    <div class="rt-answers" aria-live="polite"></div>`;
  }

  function gps(o) {
    const position = Positions.fields(o);
    if (!admin) return position;
    const timing = (name, title) =>
      field(name, title, o[name] ?? '', 'number', 'min="1" max="1440" step="1" placeholder="60 par défaut"');
    return `${position}<section class="span rt-config"><h3>Durées prévues sur ce site</h3>
   <div class="grid">${timing('maintenanceMinutes', 'Maintenance (min)')}${timing('installationMinutes', 'Installation (min)')}</div>
   <small>Durées proposées pour les nouvelles visites. Une nouvelle durée de maintenance ajuste aussi les échéances en attente qui suivaient la durée du site. Les rendez-vous attribués restent inchangés.</small>
   </section>`;
  }
  function coords(f) {
    const lat = f.elements.lat.value,
      lng = f.elements.lng.value;
    if (!!lat !== !!lng) throw Error('Indiquez les deux coordonnées ou laissez les deux champs vides.');
    return lat ? { lat: +lat, lng: +lng } : { lat: null, lng: null };
  }
  function readGps(obj, f) {
    Positions.read(obj, f);
    if (!admin) return;
    for (const name of ['maintenanceMinutes', 'installationMinutes'])
      obj[name] = f.elements[name].value ? +f.elements[name].value : null;
  }
  async function locate(button) {
    const form = button.form,
      box = form.querySelector('.rt-answers'),
      f = form.elements;
    const query = () => [f.address.value, f.zip?.value, f.city?.value].filter(Boolean).join(' ').trim();
    const q = query();
    if (f.country.value.toUpperCase() !== 'FR')
      throw Error('La recherche par l’IGN est limitée à la France. Saisissez les coordonnées du point.');
    if (!q) throw Error('Renseignez d’abord l’adresse.');
    if (!confirm(`Envoyer cette adresse à l’IGN pour la localiser ?\n${q}`)) return;
    box.textContent = 'Recherche…';
    try {
      const { items } = await request('routes/search', { q });
      if (!form.isConnected || q !== query() || f.country.value.toUpperCase() !== 'FR') {
        box.textContent = '';
        return;
      }
      box.textContent = items.length
        ? 'Sélectionnez l’adresse exacte.'
        : 'Aucune adresse reconnue. Vous pouvez saisir les coordonnées manuellement.';
      for (const p of items) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'btn slim';
        el.textContent = p.label;
        el.onclick = () => {
          if (f.country.value.toUpperCase() !== 'FR' || query() !== q) {
            box.textContent = 'Relancez la recherche.';
            return;
          }
          if (f.personal) f.address.value = '';
          f.lat.value = p.lat;
          f.lng.value = p.lng;
          box.textContent = `Position retenue · ${p.label}`;
          editing = true;
        };
        box.append(el);
      }
    } catch (e) {
      box.textContent = '';
      throw e;
    }
  }
  function setup() {
    const { base, version } = db.routing;
    show(
      'Réglages des tournées',
      `<form id="rt-settings">
   <h3>Départ et retour à l’agence</h3>
   <p>Ce réglage s’applique aux personnes sans point personnel. Dans Techniciens, ouvrez une fiche pour choisir un autre lieu de départ et de retour.</p>
   <div class="grid">${field('address', 'Adresse pour la recherche (non enregistrée)', '', 'text', '', true)}${field('city', 'Ville de départ', base?.city ?? '', 'text', '', true)}</div>
   ${field('country', 'Pays de l’agence · code à 2 lettres', base?.country || 'FR', 'text', 'required maxlength="2" pattern="[A-Za-z]{2}"')}
   ${geoFields(base || {})}
   ${task('clear', 'Retirer le point de départ')}
   <h3>Calcul des trajets</h3>
   <p>${db.demo ? 'Démonstration hors ligne. Les trajets sont estimés localement.' : 'Trajet automobile le plus rapide sur le réseau routier IGN en France. Seules les coordonnées sont transmises pour les trajets. Une estimation de secours est signalée si le service ne répond pas.'}</p>
   <p>${!db.demo && !db.maps?.foreignRoutes ? 'Hors de France, configurez le serveur de calcul routier pour obtenir les trajets.' : ''}</p>
   <div class="error"></div><div class="actions">${btn('close', 'Annuler')}${submit('Enregistrer')}</div></form>
   <section id="position-review"><h3>Positions des sites</h3>
    <p>Contrôlez les adresses existantes. Les repères placés à la main seront conservés.</p>
    ${task('recalculate', 'Recalculer toutes les positions')}
    <div class="pos-report"></div>
   </section>`,
    );
    const form = $('#rt-settings');
    form.querySelector('[data-route="clear"]').onclick = () => {
      for (const k of ['city', 'address', 'lat', 'lng']) form.elements[k].value = '';
      form.querySelector('.rt-answers').textContent = '';
    };
    onSubmit(form, async (data) => {
      const position = coords(form);
      if (position.lat === null && (data.city || data.address))
        throw Error('Sélectionnez une adresse ou retirez le point de départ.');
      const next =
        position.lat === null ? null : { ...position, city: data.city, country: data.country.toUpperCase() };
      await request('routes/settings', { version, base: next });
      hide();
      await load();
      render();
      toast('Réglages de tournée enregistrés');
    });
  }
  function planning(date, filter) {
    const stops = db.jobs.filter((j) => j.userId && j.date === date && !j.archivedOn);
    const person = admin
      ? workers().find((u) => u.id === filter) ||
        workers().find((u) => stops.some((j) => j.userId === u.id)) ||
        workers()[0]
      : db.me;
    const n = queue().length;
    return `<section id="rt" class="panel" data-date="${esc(date)}" data-worker="${esc(person.id)}">
     ${
       admin
         ? `<div class="rt-head"><div class="rt-title"><span class="rt-count">${n}</span><div><h3>Maintenances à affecter</h3><small>Toutes les échéances · sans réservation</small></div></div>
     <div class="rt-buttons">${task('queue', 'Voir la liste')}${task('plan', 'Proposer une tournée', true)}${task('period', 'Plusieurs semaines')}<button class="ib" data-route="settings" title="Réglages des tournées" aria-label="Réglages des tournées">${icon('settings-2')}</button></div></div>`
         : ''
     }
     <div class="rt-body"><div class="rt-heading"><h3>${admin ? 'Tournée' : 'Ma tournée'} · ${smallDate(date)}</h3><div class="rt-buttons"><input type="date" id="rt-date" aria-label="Jour de la tournée" value="${esc(date)}">${admin ? `<select id="rt-worker" aria-label="Tournée de l’intervenant">${workerOptions(person.id)}</select>` : ''}</div></div>
     <div class="rt-daily" aria-live="polite"></div></div></section>`;
  }
  const km = (n) => (n == null ? 'Inconnu' : n.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' km');
  const metric = (t, v) => `<div><small>${t}</small><strong>${v}</strong></div>`;
  const time = (m) => (m == null ? 'Inconnu' : dur(m));

  function clock(total) {
    const day = Math.floor(total / 1440);
    const minute = total - day * 1440;
    const two = (n) => String(n).padStart(2, '0');
    return `${two(Math.floor(minute / 60))}:${two(minute % 60)}${day ? ' (J' + (day > 0 ? '+' : '') + day + ')' : ''}`;
  }
  function serviceTime({ base, service }) {
    if (!service)
      return '<div class="rt-summary">Horaires de tournée indisponibles. Un trajet est inconnu.</div>';
    const { start, end, span, idle, conflict } = service;
    return `<div class="rt-service">
       <div><small>${base ? 'Départ et retour prévus' : 'Du premier au dernier site'}</small><strong>${clock(start)} <span>→</span> ${clock(end)}</strong></div>
       ${metric('Amplitude prévue', dur(span))}${metric('Temps libre entre visites', dur(idle))}
       </div>${conflict ? '<p class="rt-warning" role="alert">Certains rendez-vous sont trop rapprochés. L’heure de fin tient compte des retards prévisibles.</p>' : ''}`;
  }
  function baseNote(id) {
    return personal(id)
      ? 'Départ et retour au point personnel.'
      : db.routing.base
        ? 'Départ et retour à l’agence.'
        : 'Départ au premier site et fin au dernier.';
  }

  function view(r, preview) {
    const { stops, base, legs } = r;
    if (!stops.length) return '<p>Aucune intervention attribuée ce jour-là.</p>';
    const work = (type) => stops.filter((j) => j.type === type).reduce((sum, j) => sum + j.duration, 0);
    const hint = stops.some((j) => ['street', 'city', 'unknown'].includes(j.precision));
    const road = legs.some((l) => l.path);
    const estimated = legs.some((l) => l.estimated);
    const trip = (l) =>
      l
        ? `<div class="rt-leg${l.conflict ? ' warning' : ''}">${icon('navigation', 13)} ${l.km == null ? 'Trajet inconnu' : `${km(l.km)} · ${dur(l.minutes)}${l.path ? '' : ' estimés'}`}${l.conflict ? ' · Délai trop court' : ''}</div>`
        : '';
    return `${estimated ? '<p class="rt-warning" role="alert">trajet estimé, service d’itinéraire indisponible</p>' : ''}
    ${r.foreignWarning ? '<p class="rt-warning" role="alert">Aucun calcul routier configuré pour ce pays. Contactez le responsable.</p>' : ''}
    ${serviceTime(r)}
    <div class="rt-metrics">${metric('Distance', km(r.km))}${metric('Route', time(r.minutes))}${metric('Sur site', dur(r.work))}${metric('Route + visites', r.incomplete ? 'Incomplet' : dur(r.work + r.minutes))}</div>
   <div class="rt-summary">${['Maintenance', 'Installation', 'Dépannage']
     .filter((k) => work(k))
     .map((k) => `${k} ${dur(work(k))}`)
     .join(' · ')} · L’amplitude inclut les intervalles entre visites.</div>
   <div class="rt-overview"><div>
     ${CarteTournee.render({ ...r, demo: db.demo, maps: db.maps })}
     <p class="rt-caption">${road ? 'Itinéraire en voiture · sans trafic en direct.' : db.demo ? 'Démonstration · estimation locale.' : estimated ? 'Les tronçons estimés sont en pointillés.' : ''} ${base?.personal ? 'Aller-retour au point personnel inclus.' : base ? 'Aller-retour à l’agence inclus.' : 'Trajets entre sites uniquement.'}
     ${hint ? 'Vérifiez les adresses imprécises ou sans position.' : ''}
     ${legs.some((l) => l.urban) ? 'Trajet dans une même commune estimé à 3 km et 10 min.' : ''}
     ${r.incomplete ? 'Total indisponible. Complétez les positions GPS manquantes.' : ''}</p></div>
     <div class="rt-steps">${base ? `<b>Départ ${r.service ? clock(r.service.start) : ''} · ${join(base.name, base.city)}</b>` : ''}
       ${stops
         .map(
           (j, i) => `${trip(legs.find((l) => l.to === j.id))}
       <button class="rt-stop${j.proposed ? ' proposed' : ''}" type="button" ${preview ? 'disabled' : `data-action="job:${esc(j.id)}"`}>
       <span>${i + 1}</span><span><b>${esc(j.name)}</b><small>${esc(j.city)} · ${esc(j.type)}${j.precision === 'unknown' ? ' · GPS manquant' : ''}</small>
       ${j.proposed ? `<small>Proposé · échéance ${smallDate(j.due)}</small>` : ''}</span>
       <span><b>${esc(j.time)}</b><small>${dur(j.duration)}</small></span></button>`,
         )
         .join('')}
       ${base ? trip(legs.slice(-1)[0]) + `<b>Retour ${r.service ? clock(r.service.end) : ''} · ${join(base.name, base.city)}</b>` : ''}</div></div>`;
  }
  function list() {
    const items = queue();
    show(
      'Maintenances à affecter',
      `<div class="rt-buttons">${items.length ? task('plan', 'Proposer une tournée', true) : ''}</div>
     ${items.map((j) => `<div class="rt-queue"><div><b>${siteName(j)}</b><small>${esc(site(j)?.city)} · ${format(j.date)} · ${dur(j.duration)}</small></div>${btn('edit:jobs:' + j.id, 'Affecter', '', 'btn slim')}</div>`).join('') || `<p>Aucune maintenance en attente. Créez une maintenance en laissant l’intervenant sur « À affecter » ou prévoyez les échéances depuis un contrat.</p>${btn('edit:jobs', 'Nouvelle maintenance', 'calendar-plus', 'btn primary')}`}`,
    );
  }
  function planner(previous) {
    if (!queue().length) return list();
    const person = previous?.userId || $('#rt')?.dataset.worker;
    const date = previous?.date || (day >= now() ? day : now());
    show(
      'Proposer une tournée',
      `<form id="rt-plan">
     <p>Les rendez-vous attribués gardent leurs horaires. Pour intégrer les pauses et les disponibilités au calcul, utilisez « Plusieurs semaines », même pour une journée.</p>
     <div class="rt-form">${select('userId', 'Intervenant', workerOptions(person))}${field('date', 'Jour de la tournée', date, 'date', `min="${now()}" required`)}
     ${field('start', 'Départ dès', previous?.start || '08:30', 'time', 'required')}${field('end', 'Fin au plus tard', previous?.end || '17:30', 'time', 'required')}
     ${field('limit', 'Ajouts maximum', previous?.limit || 5, 'number', 'min="1" max="10" required')}</div>
     <div class="rt-heading"><h3>Maintenances à comparer</h3><span id="rt-total"></span></div>
     <small>Par défaut, échéances à 7 jours près. Ajustez la sélection selon les accords clients. Une visite par site.</small>
     <div class="rt-buttons">${task('near', 'À 7 jours près')}${task('all', 'Tout sélectionner')}${task('none', 'Tout décocher')}</div>
     <div id="rt-choices"></div>
     <div class="rt-note"><span class="rt-progress">${db.demo ? 'Estimation locale en démonstration.' : 'Trajets en voiture entre positions vérifiées. Jusqu’à 90 trajets non mémorisés.'}</span> <span id="rt-origin"></span></div>
     <div class="error"></div><div class="actions">${btn('close', 'Annuler')}${submit('Calculer la proposition')}</div></form>`,
      null,
      'wide',
    );
    const form = $('#rt-plan'),
      choices = $('#rt-choices'),
      els = form.elements;
    const selected = () => [...choices.querySelectorAll('input:checked')].map((e) => e.value);
    function count() {
      $('#rt-total').textContent = `${selected().length} / 30`;
    }
    function fill(mode) {
      $('#rt-origin').textContent = baseNote(els.userId.value);
      const day = els.date.value || date,
        seen = new Set();
      const occupied = new Set(
        db.jobs
          .filter((j) => j.userId === els.userId.value && j.date === day && j.type === 'Maintenance')
          .map((j) => j.clientId),
      );
      let n = 0;
      choices.innerHTML = queue()
        .map((j) => {
          const c = site(j),
            k = byId('contracts', j.contractId);
          const disabled =
            !db.demo && c?.lat == null
              ? 'Position à vérifier'
              : !db.demo && c?.country && c.country !== 'FR' && !db.maps?.foreignRoutes
                ? 'Service routier non configuré'
                : occupied.has(j.clientId)
                  ? 'Déjà prévu ce jour'
                  : k && !inForce(k, day)
                    ? 'Hors contrat'
                    : '';
          const chosen =
            !disabled &&
            (mode === 'restore'
              ? previous.ids.includes(j.id)
              : !seen.has(j.clientId) &&
                n < 30 &&
                (mode === 'all' || (mode === 'near' && j.date >= shift(day, -7) && j.date <= shift(day, 7))));
          if (chosen) {
            seen.add(j.clientId);
            n++;
          }
          return `<label class="rt-choice"><input type="checkbox" value="${esc(j.id)}" ${chosen ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
       <span><b>${siteName(j)}</b><small>${esc(c?.city)} · ${format(j.date)} ${disabled ? ' · ' + disabled : c?.lat == null || c.precision === 'city' ? ' · Commune' : c.precision === 'street' ? ' · Rue' : ' · GPS'}</small></span>
       <b>${dur(j.duration)}</b></label>`;
        })
        .join('');
      count();
    }
    fill(previous ? 'restore' : 'near');
    choices.onchange = count;
    els.date.onchange = els.userId.onchange = () => fill('near');
    for (const mode of ['near', 'all', 'none'])
      form.querySelector(`[data-route="${mode}"]`).onclick = () => fill(mode);
    onSubmit(form, async (data) => {
      const ids = selected();
      if (!ids.length || ids.length > 30) throw Error('Sélectionnez entre 1 et 30 maintenances.');
      const q = { ...data, ids, limit: +data.limit };
      const box = form.querySelector('.rt-progress');
      const old = box.textContent;
      box.textContent = 'Calcul en cours… Le calcul routier peut prendre plusieurs secondes.';
      const fieldset = [...form.querySelectorAll('input,select,[data-route]')].filter((e) => !e.disabled);
      for (const el of fieldset) el.disabled = true;
      let r;
      try {
        r = await request('routes/preview', q);
      } finally {
        box.textContent = old;
        for (const el of fieldset) el.disabled = false;
      }
      if (!form.isConnected) return;
      if (!r.token) throw Error(r.reason || 'Aucune visite à proposer.');
      preview(q, r);
    });
  }
  function preview(q, r) {
    const count = r.stops.filter((j) => j.proposed).length;
    const person = byId('users', q.userId);
    show(
      'Vérifier la proposition',
      `<div class="rt-preview"><h3>${esc(person.name)} · ${longDate(q.date)}</h3>
       <p>${many(count, 'maintenance proposée', 'maintenances proposées')} sur ${q.ids.length} sélectionnées. Les autres restent à affecter.</p>
       ${view(r, true)}
       <p>Vérifiez les dates avec les clients et prévoyez les pauses. Aucun client n’est averti automatiquement.</p>
       <div class="error"></div><div class="actions">${btn('close', 'Ajuster la sélection')}${task('apply', 'Valider ' + many(count, 'affectation'), true)}</div></div>`,
      () => planner(q),
      'wide',
    );
    const apply = modal.querySelector('[data-route="apply"]');
    apply.onclick = async () => {
      apply.disabled = true;
      try {
        const result = await request('routes/apply', { token: r.token });
        hide();
        day = q.date;
        tech = q.userId;
        await load();
        render();
        toast(many(result.count, 'maintenance affectée', 'maintenances affectées'));
      } catch (e) {
        apply.disabled = false;
        failure(e);
      }
    };
  }
  const periodButton = (key, title) =>
    `<button class="btn slim" type="button" data-period="${key}">${esc(title)}</button>`;
  function rules(r, back, kind = 'worker', id = '') {
    const worker = kind === 'worker';
    const items = worker
      ? workers()
      : db.clients.filter((c) => !c.archivedOn).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    id = id || items[0]?.id;
    const saved = (worker ? r.workers : r.sites).find((v) => v.id === id);
    const rule = saved?.rule || (worker ? r.defaultWorker : r.defaultSite);
    const rows = (key) =>
      `<div id="rt-${key}"></div>${periodButton(key, key === 'parts' ? 'Ajouter une référence' : 'Ajouter une indisponibilité')}`;
    const weekdays = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
    show(
      'Disponibilités et compétences',
      `<form id="rt-rules">
     <div class="grid">${select('kind', 'Réglages de', option('worker', 'Intervenant', kind) + option('site', 'Site', kind))}
      ${select('target', worker ? 'Intervenant' : 'Site', items.map((o) => option(o.id, worker ? o.name : [o.name, o.city].filter(Boolean).join(' · '), id)).join(''))}</div>
      <p class="rt-note">${saved ? 'Règle enregistrée. Elle s’applique aussi aux nouvelles affectations manuelles.' : 'Valeurs proposées pour la simulation. Enregistrer pour appliquer ces contraintes aux nouvelles affectations.'} Les anciens créneaux restent inchangés.</p>
      <h3>${worker ? 'Jours de travail' : 'Jours d’accès'}</h3>
      <div class="rt-week">${weekdays.map((label, i) => `<label class="checkbox"><input type="checkbox" name="weekday" value="${(i + 1) % 7}" ${rule.weekdays.includes((i + 1) % 7) ? 'checked' : ''}> ${label}</label>`).join('')}</div>
      <div class="grid">${field('start', worker ? 'Début du service' : 'Ouverture', rule.start, 'time', 'required')}${field('end', worker ? 'Fin du service' : 'Fermeture', rule.end, 'time', 'required')}
      ${worker ? field('breakStart', 'Début de pause', rule.breakStart, 'time') + field('breakEnd', 'Fin de pause', rule.breakEnd, 'time') : ''}
      ${field('skills', worker ? 'Compétences' : 'Compétences requises', rule.skills.join(', '), 'text', 'placeholder="Ajax, vidéo" maxlength="1600"', true)}</div>
      <p class="rt-note">Séparez les compétences par une virgule. Toutes les compétences demandées par le site doivent figurer sur la fiche de l’intervenant.</p>
      <h3>${worker ? 'Congés et absences' : 'Fermetures du site'}</h3>${rows('absence')}
      ${!worker && (r.stock || rule.parts?.length) ? `<h3>Matériel requis par visite</h3><p class="rt-note">Saisissez les références exactes du stock. Les besoins sont cumulés sur la période, sans réapprovisionnement ni réservation.</p>${rows('parts')}` : ''}
      ${errorBox}
      <div class="actions">${saved ? periodButton('reset', 'Rétablir par défaut') : ''}${btn('close', 'Retour')}${submit('Enregistrer')}</div>
    </form>`,
      back,
    );
    const form = $('#rt-rules'),
      f = form.elements;
    // Changer de fiche n’est pas une modification des contraintes.
    form.addEventListener('input', (e) => {
      if (e.target === f.kind || e.target === f.target) e.stopPropagation();
    });
    const go = (targetKind, targetId) => {
      if (editing && !confirm('Changer de fiche sans enregistrer ?')) {
        f.kind.value = kind;
        f.target.value = id;
        return;
      }
      rules(r, back, targetKind, targetId);
    };
    f.target.onchange = () => go(kind, f.target.value);
    f.kind.onchange = () => go(f.kind.value, '');
    for (const k of ['absence', 'parts']) {
      const box = $('#rt-' + k);
      if (!box) continue;
      const add = (line = {}) => {
        const row = document.createElement('div');
        row.className = 'rt-rule-line';
        row.innerHTML =
          (k === 'absence'
            ? field('from', 'Du', line.from, 'date', 'required') +
              field('to', 'Au inclus', line.to, 'date', 'required')
            : field('ref', 'Référence', line.ref, 'text', 'required maxlength="100"') +
              field('qty', 'Quantité', line.qty ?? 1, 'number', 'min="1" max="10000" required')) +
          periodButton('remove', 'Retirer');
        row.querySelector('button').onclick = () => {
          row.remove();
          editing = true;
        };
        box.append(row);
      };
      for (const row of rule[k] || []) add(row);
      form.querySelector(`[data-period="${k}"]`).onclick = () => {
        add();
        editing = true;
      };
    }
    const save = async (rule) => {
      const next = await request('routes/period/rules', { id, kind, version: r.version, rule });
      if (!form.isConnected) return;
      Object.assign(r, next);
      rules(r, back, kind, id);
      toast(rule ? 'Contraintes enregistrées' : 'Réglages rétablis');
    };
    const reset = form.querySelector('[data-period="reset"]');
    if (reset)
      reset.onclick = async () => {
        if (!confirm('Supprimer ces contraintes et revenir aux réglages par défaut ?')) return;
        try {
          await save(null);
        } catch (e) {
          failure(e);
        }
      };
    const lines = (k) =>
      [...form.querySelectorAll('#rt-' + k + ' .rt-rule-line')].map((row) =>
        [...row.querySelectorAll('input')].map((x) => x.value),
      );
    onSubmit(form, async (data) => {
      await save({
        start: data.start,
        end: data.end,
        breakStart: data.breakStart,
        breakEnd: data.breakEnd,
        weekdays: new FormData(form).getAll('weekday').map(Number),
        skills: data.skills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        absence: lines('absence').map(([from, to]) => ({ from, to })),
        parts: lines('parts').map(([ref, qty]) => ({ ref, qty: +qty })),
      });
    });
    editing = false;
  }
  async function period(previous, r) {
    if (!r) {
      r = await request('routes/period/rules');
      if (!admin || !$('#rt')) return;
    }
    const from = previous?.from || (day >= now() ? day : now());
    const list = queue();
    const active = workers();
    const hasTech = active.some((u) => u.role === 'tech');
    show(
      'Planifier plusieurs semaines',
      `<form id="rt-period">
    <div class="rt-heading"><h3>Jusqu’à 30 jours</h3>${periodButton('rules', 'Disponibilités et compétences')}</div>
    <div class="rt-period-grid">
      ${field('from', 'Du', from, 'date', `min="${now()}" required`)}
      ${field('to', 'Au inclus', previous?.to || shift(from, 29), 'date', 'required')}
      ${field('limit', 'Ajouts / jour / personne', previous?.limit ?? 5, 'number', 'min="1" max="10" required')}
      ${field('tolerance', 'Écart maximal (jours)', previous?.tolerance ?? 7, 'number', 'min="0" max="365" required')}
    </div>
    <p class="rt-note">L’écart autorise à avancer ou retarder la visite par rapport à son échéance, dans les dates du contrat. Les rendez-vous fixés sont conservés.</p>
    <h3>Équipe</h3>
    <div class="rt-people">${active
      .map((u, i) => {
        const rule = r.workers.find((a) => a.id === u.id)?.rule || r.defaultWorker;
        const selected = previous
          ? previous.workers.includes(u.id)
          : (u.role === 'tech' || !hasTech) && i < 20;
        return `<label class="rt-choice"><input type="checkbox" name="worker" value="${esc(u.id)}" ${selected ? 'checked' : ''}><span><b>${esc(u.name)}</b><small>${join(rule.start + ' – ' + rule.end, rule.skills.join(', '))}<br>${esc(baseNote(u.id))}</small></span></label>`;
      })
      .join('')}</div>
    <div class="rt-heading"><h3>Maintenances à comparer</h3><span id="rt-n"></span></div>
    <div class="rt-buttons">${periodButton('due', 'Échéances de la période')}${periodButton('clear', 'Tout décocher')}</div>
    <div class="rt-pending">${list.map((j) => `<label class="rt-choice"><input type="checkbox" name="job" value="${esc(j.id)}"><span><b>${siteName(j)}</b><small>${join(site(j)?.city, format(j.date))}</small></span><b>${dur(j.duration)}</b></label>`).join('') || '<p>Aucune maintenance en attente.</p>'}</div>
    <p class="rt-note" role="status">Simulation sans réservation. ${db.demo ? 'Estimation locale en démonstration.' : 'Après comparaison locale, chaque trajet retenu est vérifié sur le réseau routier.'}</p>
    ${errorBox}<div class="actions">${btn('close', 'Annuler')}${submit('Simuler la période')}</div></form>`,
      null,
      'wide rt-period-wide',
    );
    const form = $('#rt-period'),
      f = form.elements;
    const read = () => {
      const fields = new FormData(form);
      return {
        from: f.from.value,
        to: f.to.value,
        limit: +f.limit.value,
        tolerance: +f.tolerance.value,
        workers: fields.getAll('worker'),
        ids: fields.getAll('job'),
      };
    };
    const count = () => {
      $('#rt-n').textContent = read().ids.length + ' / 120';
    };
    function pick(mode) {
      let n = 0;
      form.querySelectorAll('input[name="job"]').forEach((el, i) => {
        const date = list[i].date;
        el.checked =
          mode === 'restore'
            ? previous.ids.includes(el.value)
            : mode === 'due' && date >= f.from.value && date <= f.to.value && n++ < 120;
      });
      count();
    }
    const bounds = () => {
      if (!f.from.value) return;
      f.to.min = f.from.value;
      f.to.max = shift(f.from.value, 29);
      if (f.to.value < f.to.min || f.to.value > f.to.max) f.to.value = f.to.max;
    };
    bounds();
    pick(previous ? 'restore' : 'due');
    f.from.onchange = () => {
      bounds();
      pick('due');
    };
    f.to.onchange = () => pick('due');
    form.onchange = count;
    // La sélection prépare seulement un calcul. Elle ne modifie aucune fiche.
    form.addEventListener('input', (e) => e.stopPropagation());
    form.querySelector('[data-period="rules"]').onclick = () => {
      const snapshot = read();
      rules(r, () => period(snapshot, r));
    };
    for (const mode of ['clear', 'due'])
      form.querySelector(`[data-period="${mode}"]`).onclick = () => pick(mode);
    onSubmit(form, async () => {
      const q = read();
      if (!q.ids.length || q.ids.length > 120 || !q.workers.length || q.workers.length > 20)
        throw Error('Choisissez 1 à 20 intervenants et 1 à 120 maintenances.');
      const busy = form.querySelector('[role="status"]'),
        old = busy.textContent;
      busy.textContent = 'Calcul en cours… La vérification des itinéraires peut prendre plusieurs minutes.';
      const inputs = form.querySelectorAll('input, [data-period]');
      for (const el of inputs) el.disabled = true;
      try {
        const result = await request('routes/period/preview', q);
        if (form.isConnected) periodPreview(q, result, r);
      } finally {
        busy.textContent = old;
        for (const el of inputs) el.disabled = false;
      }
    });
  }
  function periodPreview(q, result, r) {
    const { comparison, routes, blocked, count, omitted } = result;
    const totals = (field) => routes.reduce((n, a) => n + a[field], 0);
    const title = (id) => esc(byId('users', id)?.name);
    const label = (id) => siteName(byId('jobs', id));
    const comparisonLine = (m) => `${m.count} ajouts · ${km(m.km)} · ${time(m.minutes)}`;
    show(
      'Vérifier la période',
      `<section class="rt-preview rt-period-preview">
     <h3>${format(q.from)} – ${format(q.to)}</h3>
     <p>${many(count, 'maintenance proposée', 'maintenances proposées')} sur ${q.ids.length} · ${many(routes.length, 'tournée modifiée', 'tournées modifiées')}</p>
     ${routes.length ? `<div class="rt-metrics">${metric('Distance', km(totals('km')))}${metric('Route', time(totals('minutes')))}${metric('Sur site', time(totals('work')))}${metric('À affecter', blocked.length)}</div><p>Totaux des journées modifiées, visites déjà fixées comprises. ${db.demo ? 'Estimations locales.' : ''}</p>` : ''}
     ${routes.some((a) => a.estimated) ? '<p class="rt-warning" role="alert">Service routier indisponible sur certains trajets. Vérifiez les estimations avant de confirmer.</p>' : ''}
     <details><summary>Comparer les scénarios</summary><p>Comparaison locale des journées compatibles avant vérification routière, avec les mêmes contraintes. Le scénario de référence remplit les premières journées disponibles dans l’ordre des échéances.</p>
     <p>Par échéance · ${comparisonLine(comparison.before)}<br>Scénario retenu · ${comparisonLine(comparison.after)}</p>
     <p>${comparison.comparable ? 'Les deux scénarios portent sur les mêmes visites.' : 'Périmètres différents ou journées écartées après calcul routier. Les totaux ne sont pas directement comparables.'}</p></details>
     ${blocked.length || omitted.length ? `<details open><summary>À vérifier · ${blocked.length + omitted.length}</summary>${blocked.map((j) => `<p>${label(j.id)} · ${esc(j.reason)}</p>`).join('')}${omitted.map((o) => `<p>${title(o.userId)} ${o.date ? format(o.date) : ''} · ${esc(o.reason)}</p>`).join('')}</details>` : ''}
     ${routes
       .sort((a, b) => a.date.localeCompare(b.date))
       .map(
         (
           route,
           i,
         ) => `<details ${i === 0 ? 'open' : ''}><summary>${longDate(route.date)} · ${title(route.userId)} · ${clock(route.start)} – ${clock(route.end)} · ${km(route.km)}</summary>
       <p>${esc(baseNote(route.userId))} Route ${dur(route.minutes)} · Sur site ${dur(route.work)}</p>
       ${route.stops.map((j) => `<div class="rt-period-stop"><b>${esc(j.time)}</b><span>${label(j.id)}<small>${join(site(byId('jobs', j.id))?.city, dur(byId('jobs', j.id).duration))}</small></span><span>${j.proposed ? 'Ajout' : 'Fixe'}</span></div>`).join('')}</details>`,
       )
       .join('')}
     <p>Aucun client n’est averti automatiquement. Vérifiez les disponibilités et le matériel avant validation.</p>
     ${errorBox}<div class="actions">${btn('close', 'Ajuster')}${result.token ? `<button class="btn primary" type="button" data-period="apply">Valider ${many(count, 'affectation')}</button>` : ''}</div></section>`,
      () => period(q, r),
      'wide',
    );
    const apply = modal.querySelector('[data-period="apply"]');
    if (apply)
      apply.onclick = async () => {
        apply.disabled = true;
        try {
          const saved = await request('routes/period/apply', { token: result.token });
          if (!apply.isConnected) return;
          hide();
          day = routes[0].date;
          tech = routes[0].userId;
          await load();
          render();
          toast(many(saved.count, 'maintenance affectée', 'maintenances affectées'));
        } catch (e) {
          if (apply.isConnected) failure(e);
        } finally {
          apply.disabled = false;
        }
      };
  }

  function mount() {
    const host = $('#rt');
    if (!host) return;
    const box = host.querySelector('.rt-daily');
    const userId = host.dataset.worker,
      date = host.dataset.date;
    $('#rt-date').onchange = (e) => {
      if (e.target.value) {
        day = e.target.value;
        paint();
      }
    };
    const pick = $('#rt-worker');
    if (pick)
      pick.onchange = () => {
        tech = pick.value;
        paint();
      };
    if (!db.jobs.some((j) => j.date === date && j.userId === userId && !j.archivedOn)) {
      box.textContent = 'Aucune intervention attribuée ce jour-là.';
      return;
    }
    box.textContent = 'Calcul de la tournée…';
    request('routes/day', { userId, date })
      .then((r) => {
        if (box.isConnected) box.innerHTML = view(r, false);
      })
      .catch((e) => {
        if (box.isConnected) box.textContent = e.message;
      });
  }
  document.addEventListener('click', async (e) => {
    const button = e.target.closest('button[data-route]');
    if (!button || !admin) return;
    const fn = {
      locate,
      queue: list,
      settings: setup,
      plan: () => planner(),
      period: () => period(),
      recalculate: Positions.recalculate,
    }[button.dataset.route];
    if (!fn) return;
    try {
      button.disabled = true;
      await fn(button);
    } catch (err) {
      failure(err);
    } finally {
      button.disabled = false;
    }
  });
  return { planning, mount, gps, readGps, departureFields, mountDeparture, readDeparture };
})();
