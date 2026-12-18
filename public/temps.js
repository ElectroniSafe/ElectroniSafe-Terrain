// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Calcul unique dans l’aperçu et dans la transaction du serveur.
// Les dates civiles sont calculées en UTC pour ne pas déplacer les
// échéances lorsque la France change d’heure.
const Temps = (() => {
  const dayMs = 86400000;
  const toDate = (d) => new Date(`${d}T00:00:00Z`);
  const isoDay = (d) => d.toISOString().slice(0, 10);
  const validDay = (s) =>
    /^[1-9]\d{3}-\d\d-\d\d$/.test(s) && Number.isFinite(+toDate(s)) && isoDay(toDate(s)) === s;

  function monthFrom(date, n) {
    const y = date.getUTCFullYear();
    const m = date.getUTCMonth() + n;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(last, date.getUTCDate())));
  }
  const nextVisit = (date, months) => isoDay(monthFrom(toDate(date), months));
  function calendar(rule, linked, today) {
    const { firstVisit, end, start, visits } = rule;
    if (![start, end, firstVisit].every(validDay) || firstVisit < start || firstVisit > end)
      return { error: 'Choisissez une première visite comprise entre le début et la fin du contrat.' };
    if (!Number.isInteger(visits) || visits < 1 || visits > 366)
      return { error: 'Indiquez de 1 à 366 visites par an.' };
    const anchor = toDate(firstVisit);
    const limit = toDate(end);
    const slots = new Set();
    for (let n = 0; ; n++) {
      const origin = monthFrom(anchor, n * 12);
      if (n && origin >= limit) break;
      const next = monthFrom(anchor, (n + 1) * 12);
      const days = (next - origin) / dayMs;
      if (visits > days) return { error: 'La fréquence dépasse une visite par jour.' };
      for (let i = 0; i < visits; i++) {
        const d =
          12 % visits === 0
            ? monthFrom(anchor, n * 12 + i * (12 / visits))
            : new Date(+origin + Math.floor((i * days) / visits) * dayMs);
        if (d > limit) break;
        slots.add(isoDay(d));
        if (slots.size > 732)
          return {
            error: 'Limite de 732 visites pour un même contrat. Réduisez la fréquence ou la période.',
          };
      }
    }
    // Ne jamais déplacer ou effacer une visite déjà gérée par le responsable.
    // Les jours effectivement réservés passent avant les rapprochements.
    const extra = [];
    for (const j of linked) {
      if (j.type !== 'Maintenance' || j.date < start || j.date > end) continue;
      if (!slots.delete(j.date)) extra.push(j.date);
    }
    const remaining = [...slots].map((d) => +toDate(d));
    for (const d of extra.sort()) {
      if (!remaining.length) break;
      const when = +toDate(d);
      let best = 0;
      for (let i = 1; i < remaining.length; i++) {
        if (Math.abs(remaining[i] - when) < Math.abs(remaining[best] - when)) best = i;
      }
      remaining.splice(best, 1);
    }
    const dates = remaining.map((ms) => isoDay(new Date(ms))).filter((d) => d >= today);
    return { dates };
  }

  // Appliquer le prorata au total avant d’arrondir le montant au centime.
  function amountCents(hourlyRate, billedMinutes) {
    return Math.round((Math.round(hourlyRate * 100) * billedMinutes) / 60);
  }

  const clockText = (ms) =>
    [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
  function fields(table, o) {
    if (!admin || !['jobs', 'contracts'].includes(table)) return '';
    const blocked = table === 'jobs' && o.status === 'active';
    const defaultRate =
      o.hourlyRate ??
      (table === 'jobs' && !o.id && o.contractId ? byId('contracts', o.contractId)?.hourlyRate : 0) ??
      0;
    const rate = field(
      'hourlyRate',
      'Tarif horaire HT (€)',
      defaultRate,
      'number',
      `min="0" max="6000000" step="0.01" required ${blocked ? 'readonly' : ''}`,
    );
    const caption = blocked
      ? 'Tarif fixé au démarrage.'
      : table === 'contracts'
        ? 'Appliqué aux nouvelles visites. Zéro pour une prestation comprise dans le forfait.'
        : 'Zéro pour un forfait. Le temps hors pauses est arrondi à la minute supérieure avant calcul du montant.';
    const content = `<div class="hourly-rate">${rate}<small>${caption}</small></div>`;
    if (table === 'jobs') return content;
    const first = o.firstVisit || (o.start < now() && o.end >= now() ? now() : o.start);
    const minutes = siteDuration(o.clientId, 'Maintenance');
    return (
      content +
      `<div class="series">
      ${check('automatic', 'Prévoir automatiquement les maintenances', o.automatic)}
      <div class="series-body"${o.automatic ? '' : ' hidden'}>
       <small>Les nouvelles visites apparaîtront dans le planning sous « À affecter ». Vous choisirez l’intervenant et le créneau plus tard.</small>
       <div class="grid">
         ${field('firstVisit', 'Première échéance', first, 'date', 'required', true)}
         ${field('visitTime', 'Heure indicative', o.visitTime ?? '09:00', 'time', 'required')}
         ${field('visitDuration', 'Durée en minutes', minutes || o.visitDuration || 60, 'number', 'min="1" max="1440" required')}
       </div>
       <small class="site-duration"${minutes ? '' : ' hidden'}>La durée de maintenance est définie sur la fiche du site.</small>
       <div class="series-preview" aria-live="polite"></div>
       <small>Vérifiez aussi les week-ends et jours fériés. Les rendez-vous existants restent en place.</small>
      </div>
    </div>`
    );
  }

  function mount(form, table, o) {
    const f = form.elements;
    if (!admin) return;
    if (table === 'jobs' && f.hourlyRate) {
      if (o.status === 'active') {
        f.contractId.disabled = true;
        return;
      }
      let last = f.contractId.value;
      form.addEventListener('change', () => {
        const next = f.contractId.value;
        if (next === last) return;
        f.hourlyRate.value = byId('contracts', next)?.hourlyRate ?? 0;
        last = next;
      });
    }
    if (table !== 'contracts' || !f.automatic) return;
    const body = form.querySelector('.series-body');
    const preview = form.querySelector('.series-preview');
    const explanation = body.querySelector('.site-duration');
    let fallback = o.visitDuration || 60;
    function updateDuration() {
      const minutes = siteDuration(f.clientId.value, 'Maintenance');
      f.visitDuration.readOnly = !!minutes;
      f.visitDuration.value = minutes || fallback;
      explanation.hidden = !minutes;
    }
    updateDuration();
    const linked = o.id ? db.jobs.filter((j) => j.contractId === o.id) : [];
    let manualFirst = !!o.firstVisit;
    function update(e) {
      if (e?.target === f.clientId) updateDuration();
      if (e?.target === f.visitDuration && !f.visitDuration.readOnly) fallback = f.visitDuration.value;
      if (e?.target === f.firstVisit) manualFirst = true;
      if (!manualFirst)
        f.firstVisit.value = f.start.value < now() && f.end.value >= now() ? now() : f.start.value;
      const enabled = f.automatic.checked;
      body.hidden = !enabled;
      for (const field of body.querySelectorAll('input,select')) field.disabled = !enabled;
      if (!enabled) return;
      f.firstVisit.min = f.start.value;
      f.firstVisit.max = f.end.value;
      const rule = {
        start: f.start.value,
        end: f.end.value,
        firstVisit: f.firstVisit.value,
        visits: Number(f.visits.value),
        visitTime: f.visitTime.value,
        visitDuration: Number(f.visitDuration.value),
      };
      const { dates, error } = calendar(rule, linked, now());
      const unchanged = o.automatic && Object.entries(rule).every(([key, v]) => v === o[key]);
      if (error || unchanged || !dates.length) {
        preview.textContent =
          error || (unchanged ? 'Aucune modification de la cadence.' : 'Aucune nouvelle visite à ajouter.');
        return;
      }
      preview.innerHTML = `<b>${many(dates.length, 'visite à créer', 'visites à créer')}</b><div>${dates.map((d) => `<span>${esc(format(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</span>`).join('')}</div>`;
    }
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    update();
  }

  function timer(j) {
    if (j.status !== 'active') return '';
    return `<section id="timeKeeper" class="time-keeper" aria-label="Temps d’intervention">
      <div class="time-box"><span><small>Temps réel</small><b class="time-value" role="timer">00:00:00</b></span><div class="time-controls"></div></div>
      <small class="time-detail"></small><small class="time-error" role="alert"></small>
    </section>`;
  }
  function bind(j) {
    const panel = document.querySelector('#timeKeeper');
    if (!panel || j.status !== 'active') return;
    const text = panel.querySelector('.time-value');
    const info = panel.querySelector('.time-detail');
    const error = panel.querySelector('.time-error');
    const controls = panel.querySelector('.time-controls');
    const labels = { start: 'Démarrer', pause: 'Pause', resume: 'Reprendre', stop: 'Arrêter' };
    let current = j;
    function tick() {
      const t = current.timer;
      const live = t?.state === 'running';
      const ms = (t?.elapsedMs || 0) + (live ? Math.max(0, Date.now() - t.runningSince) : 0);
      text.textContent = clockText(ms);
      const summary = live
        ? 'En marche'
        : t?.state === 'paused'
          ? 'En pause'
          : t?.state === 'stopped'
            ? 'Arrêté'
            : 'Non démarré';
      const billed = Math.ceil(ms / 60000);
      const price = amountCents(current.hourlyRate || 0, billed) / 100;
      const detail = can('voir_tarifs_montants')
        ? current.hourlyRate
          ? `${many(billed, 'minute')} · ${money(price)} HT · ${money(current.hourlyRate)}/h HT`
          : 'Sans supplément horaire'
        : 'Hors pauses';
      info.textContent = `${summary} · ${detail}`;
      panel.classList.toggle('running', live);
    }
    function draw() {
      const commands = {
        idle: ['start'],
        running: ['pause', 'stop'],
        paused: ['resume', 'stop'],
        stopped: [],
      };
      controls.innerHTML = commands[current.timer?.state || 'idle']
        .map(
          (action) =>
            `<button type="button" class="btn slim" data-counter="${action}">${labels[action]}</button>`,
        )
        .join('');
      tick();
    }
    controls.addEventListener('click', async (event) => {
      const button = event.target.closest('button[data-counter]');
      if (!button || button.disabled) return;
      const timerAction = button.dataset.counter;
      if (
        timerAction === 'stop' &&
        !confirm(
          'Arrêter définitivement le chronomètre de cette intervention ? Choisissez Pause pour pouvoir reprendre.',
        )
      )
        return;
      error.textContent = '';
      const pending = [
        ...controls.querySelectorAll('button'),
        ...document.querySelectorAll(
          '#work button[type=submit],#work [data-action="save"],#work [data-action="install"]',
        ),
      ].filter((el) => !el.disabled);
      for (const el of pending) el.disabled = true;
      try {
        if (!navigator.onLine)
          throw Error('Connexion requise. Le compteur continue dans son état précédent.');
        // Envoyer la copie enregistrée, sans toucher au brouillon et aux photos en cours.
        await mutate('jobs', { ...current, timerAction }, current.id);
        if (!panel.isConnected) return;
        const fresh = byId('jobs', current.id);
        if (!fresh || fresh.version !== current.version + 1)
          throw Error('Cette fiche a été modifiée. Rechargez-la pour vérifier le décompte.');
        current = fresh;
        draft.version = fresh.version;
        draft.timer = fresh.timer;
        draw();
      } catch (e) {
        if (panel.isConnected)
          error.textContent =
            e.message === 'Failed to fetch'
              ? 'Synchronisation impossible. Vérifiez le compteur après reconnexion.'
              : e.message;
      } finally {
        for (const el of pending) el.disabled = false;
      }
    });
    draw();
    const handle = setInterval(() => {
      if (!panel.isConnected) clearInterval(handle);
      else tick();
    }, 1000);
  }

  function report(j) {
    if (!j.timer) return '';
    const t = j.timer;
    const timing = t.billedMinutes
      ? ` · ${many(t.billedMinutes, 'minute facturable', 'minutes facturables')}`
      : '';
    const cost =
      can('voir_tarifs_montants') && j.hourlyRate
        ? `<div class="noprint time-fees">Estimation interne · ${money(j.hourlyRate)}/h HT · ${money(t.amountCents / 100)} HT</div>`
        : '';
    return `<div class="time-report"><b>Durée réelle hors pauses</b> · ${clockText(t.elapsedMs)}${timing}${cost}</div>`;
  }
  return { calendar, nextVisit, amountCents, fields, mount, timer, bind, report };
})();
if (typeof module !== 'undefined' && module.exports)
  module.exports = { calendar: Temps.calendar, amountCents: Temps.amountCents };
