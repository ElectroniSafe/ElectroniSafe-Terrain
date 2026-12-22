// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// À chaque affichage, repartir exclusivement des visites déjà autorisées par le serveur.
const Journee = (() => {
  function planning(state, date) {
    const sites = new Set(state.clients.filter((c) => !c.archivedOn).map((c) => c.id));
    const own = state.jobs.filter(
      (j) =>
        j.userId === state.me.id && !j.teamOnly && !j.formerOwner && !j.archivedOn && sites.has(j.clientId),
    );
    const today = own.filter((j) => j.date === date).sort(byDate);
    const active = own
      .filter((j) => j.status === 'active' && j.date <= date)
      .sort(
        (a, b) => Number(b.timer?.state === 'running') - Number(a.timer?.state === 'running') || byDate(b, a),
      );
    const next = active[0] || own.filter((j) => j.status === 'planned' && j.date >= date).sort(byDate)[0];
    return { next, today, previous: active.filter((j) => j !== next && j.date < date) };
  }

  function notices(site, job) {
    return [
      [site.notes, 'Accès et consignes du site'],
      [job.notes, 'Consignes de la visite'],
    ]
      .filter(([text]) => text?.trim())
      .map(
        ([text, title]) =>
          `<div class="jr-note"><strong>${title}</strong><div class="preserve">${esc(text)}</div></div>`,
      )
      .join('');
  }

  function card(job, date) {
    const site = customer(job),
      active = job.status === 'active';
    const gear = forSite('equipment', job.clientId);
    return `<section class="panel jr-next">
    <div class="jr-time"><strong>${join(job.date !== date ? format(job.date) : '', job.time)}</strong>
    <div>${badge(active ? 'En cours' : 'Prochaine visite', active ? 'amber' : 'green')}<br>${join(job.type, dur(job.duration))}</div></div>
    <div><h2>${esc(site.name)}</h2><p>${esc(fullAddress(site))}</p>${directions(site)}</div>
    ${notices(site, job)}
    ${
      gear.length
        ? `<details><summary>${many(gear.length, 'équipement')} sur place</summary>
      <ul>${gear.map((e) => `<li>${join(e.name, e.brand, e.model, e.location)}</li>`).join('')}</ul></details>`
        : ''
    }
    ${active ? '<small>Reprise de la dernière saisie enregistrée. Vérifiez le chronomètre.</small>' : ''}
    ${btn('job:' + job.id, active ? 'Reprendre l’intervention' : 'Ouvrir la visite', 'chevron-right', 'btn primary jr-start job')}
    </section>`;
  }

  function render(dialog = false) {
    if (!db?.simplicite) return '';
    const date = now(),
      { next, today, previous } = planning(db, date);
    const schedule = today.filter((j) => j !== next && j.status !== 'done');
    const done = today.filter((j) => j.status === 'done');
    const minutes = today.reduce((sum, j) => sum + j.duration, 0);
    return `<div data-journee>
    ${dialog ? `<p>${longDate(date)}</p>` : titlebar('Ma journée', longDate(date))}
    <div class="jr-layout">
    <div class="jr-column">${next ? card(next, date) : empty(today.length ? 'Visites du jour terminées' : 'Aucune intervention aujourd’hui')}
    ${previous.length ? `<section class="panel"><div class="panelHead"><h2>À reprendre</h2></div>${previous.map((j) => jobRow(j, true)).join('')}</section>` : ''}</div>
    <div class="jr-column">
    <section class="panel jr-schedule">
      <div class="panelHead"><h2>Mes horaires</h2>${btn('page:planning', 'Planning', 'calendar-days', 'link')}</div>
      ${today.length ? `<p>${join(many(today.length, 'visite'), 'Temps prévu sur site ' + dur(minutes), many(done.length, 'terminée'))}</p>` : ''}
      ${schedule.map((j) => jobRow(j)).join('')}
      ${done.length ? `<details><summary>Visites terminées</summary>${done.map((j) => jobRow(j)).join('')}</details>` : ''}
      ${db.simplicite.proximite ? '<button type="button" class="btn slim jr-near">Maintenances à proximité</button>' : ''}
      ${!admin && can('tournee_hors_ligne') ? TerrainMobile.tourButton() : ''}
    </section>
    ${
      db.simplicite.modules.stocks
        ? `<section class="panel jr-load">
      <div class="panelHead"><h2>Mon chargement du matin</h2><button class="link" type="button" data-jr-refresh>Actualiser</button></div>
      <div data-jr-stock role="status"></div><button class="btn" type="button" data-jr-load>${admin ? 'Ouvrir les stocks' : 'Vérifier mon chargement'}</button>
    </section>`
        : ''
    }
    </div></div></div>`;
  }

  function loadingList(state) {
    if (!state.list.length)
      return '<p>Aucun besoin calculé pour les visites ouvertes du jour. Vérifiez les pièces prévues.</p>';
    const kinds = { pile: 'Pile', batterie: 'Batterie', piece: 'Pièce' };
    return `<p>Réservations et alimentations à échéance ou sans date fiable. À vérifier avant le départ.</p>
    ${state.list
      .map(
        (row) => `<div class="jr-stock-row"><div><b>${join(kinds[row.kind], row.ref)}</b>
    <small>${join('Besoin ' + row.target, 'Véhicule ' + row.carried)}</small></div>
    <div>${row.itemId ? `<strong>${esc(row.take)} à charger</strong>${row.short ? badge('Manque ' + row.short, 'amber') : ''}` : badge('Non suivi', 'amber')}</div></div>`,
      )
      .join('')}`;
  }

  function bind(root = app) {
    if (!db?.simplicite) return;
    const day = root.querySelector('[data-journee]');
    if (!day) return;
    const near = day.querySelector('.jr-near');
    if (near)
      near.onclick = () => {
        if (db?.simplicite?.proximite) Proximite.open();
      };
    const output = day.querySelector('[data-jr-stock]');
    if (!output || !db.simplicite.modules.stocks) return;
    const button = day.querySelector('[data-jr-refresh]');
    const account = db.me;
    const current = () => output.isConnected && db?.me === account && db?.simplicite?.modules.stocks;
    day.querySelector('[data-jr-load]').onclick = () => {
      if (!current()) return;
      Stocks.open();
      modal.addEventListener('close', refreshList, { once: true });
    };
    let sequence = 0;
    async function refreshList() {
      if (!current()) return;
      const ticket = ++sequence;
      const valid = () => current() && ticket === sequence;
      button.disabled = true;
      output.textContent = 'Calcul en cours…';
      const date = now();
      try {
        const state = await request(`stocks/state/${account.id}/${date}`);
        if (!valid()) return;
        if (state.userId !== account.id || state.date !== date || date !== now()) {
          output.textContent = 'Actualisez votre journée.';
          return;
        }
        output.innerHTML = loadingList(state);
      } catch {
        if (valid())
          output.textContent = 'Chargement indisponible. Vérifiez votre connexion puis actualisez.';
      } finally {
        if (valid()) button.disabled = false;
      }
    }
    button.onclick = refreshList;
    void refreshList();
  }

  function open() {
    if (!db?.simplicite) return;
    show('Ma journée', render(true), null, 'wide');
    bind(modal);
  }

  // Ces raccourcis ne modifient aucun statut. La validation reste celle du formulaire de visite.
  function stages(canClose) {
    return [
      ['Arrivée', 'Vérifiez les consignes, le site et le chronomètre.', '.site'],
      ['Contrôles', 'Ouvrez les équipements contrôlés et notez chaque résultat.', '[data-checks]', '#lines'],
      ['Remplacements', 'Cochez les changements réels et vérifiez les quantités.', '.repl-head', '#lines'],
      ['Photos', 'Ajoutez les photos à leur équipement, sans visage ni code d’accès.', '.photos', '#lines'],
      [
        'Signature',
        'Complétez la conclusion. Utilisez « Signer » pour relire le rapport avec le client.',
        '[name=summary]',
      ],
      [
        'Clôture',
        canClose
          ? 'Le client valide avec « Signer et clôturer ». Sans signature, utilisez « Clôturer » et confirmez.'
          : 'La signature est obligatoire. Passez par « Signer », puis « Signer et clôturer ».',
        canClose ? '.actions.sticky [type=submit]' : '[data-action=review]',
      ],
    ];
  }
  // Une suggestion de reprise issue du rapport en cours, sans enregistrer une étape ni conclure à sa validation.
  function resume(record) {
    if (record.summary?.trim()) return 4;
    if (record.lines.some((l) => l.photos?.length)) return 3;
    if (record.lines.some((l) => l.changes?.length || l.battery || l.replacement)) return 2;
    if (record.lines.some((l) => l.checks?.length || l.action?.trim())) return 1;
    return 0;
  }
  function guide(form, record) {
    const steps = stages(can('cloturer_sans_signature'));
    const nav = document.createElement('details');
    const lines = [...form.querySelectorAll('.workline')];
    nav.className = 'jr-guide';
    nav.setAttribute('aria-label', 'Étapes de l’intervention');
    nav.innerHTML = `<summary>Intervention guidée · 6 étapes</summary><div>${steps.map(([name], i) => `<button type="button" class="btn slim" data-jr-step="${i}">${i + 1}. ${name}</button>`).join('')}</div>
    <p role="status"></p>
    <select aria-label="Équipement concerné" hidden><option>Vue d’ensemble</option></select>
    <button class="link" type="button" data-jr-go>Aller à cette étape</button>`;
    form.prepend(nav);
    const buttons = nav.querySelectorAll('[data-jr-step]');
    const go = nav.querySelector('[data-jr-go]');
    const picker = nav.querySelector('select');
    picker.oninput = (e) => e.stopPropagation();
    for (const line of lines) {
      const name = line.querySelector('summary b').textContent;
      const location = line.querySelector('summary small').textContent;
      picker.add(new Option([name, location].filter(Boolean).join(' · ')));
    }
    function choose(i) {
      const [name, help, first, other] = steps[i];
      for (const b of buttons) b.removeAttribute('aria-current');
      buttons[i].setAttribute('aria-current', 'step');
      picker.hidden = lines.length < 2 || i < 1 || i > 3;
      nav.querySelector('p').textContent = help;
      go.textContent = 'Aller à l’étape « ' + name + ' »';
      go.onclick = () => {
        // Ouvrir seulement les volets qui contiennent le champ ciblé.
        const device = picker.hidden ? null : lines[picker.selectedIndex - 1];
        const target = device
          ? device.querySelector(i === 2 ? '[data-repl]' : first) || device
          : modal.querySelector(first) || (other && modal.querySelector(other));
        if (!target) return;
        const line = target.closest('.workline');
        if (line) line.open = true;
        if (target.matches('details')) target.open = true;
        const focus = target.matches('details') ? target.querySelector('summary') : target;
        if (focus.tabIndex < 0) focus.tabIndex = -1;
        focus.focus({ preventScroll: true });
        focus.scrollIntoView({ block: 'center' });
      };
    }
    buttons.forEach((b, i) => (b.onclick = () => choose(i)));
    choose(resume(record));
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'link jr-back';
    back.textContent = 'Étapes';
    back.onclick = () => {
      nav.open = true;
      nav.querySelector('[aria-current]').focus();
      nav.scrollIntoView({ block: 'center' });
    };
    form.querySelector('.actions.sticky').prepend(back);
  }

  function completeChecks(panel) {
    // Laisser en l'état les défauts, les points non testés et les saisies partielles.
    const empty = [...panel.querySelectorAll('[data-test]')].filter(
      (row) =>
        !row.querySelector('[data-result]').value &&
        !row.querySelector('[data-check-note]').value.trim() &&
        !row.querySelector('[data-fixed]').checked &&
        !Number(row.querySelector('[data-proof]').value),
    );
    if (!empty.length) return toast('Aucun point vide à compléter.');
    const labels = empty.map((row) => row.querySelector('span').textContent);
    const equipment = panel.closest('.workline').querySelector('summary b').textContent;
    if (
      !confirm(
        `${equipment} — J’ai contrôlé ces points et je confirme leur conformité.\n\n${labels.join('\n')}\n\nLes marquer conformes ?`,
      )
    )
      return;
    for (const row of empty) row.querySelector('[data-result]').value = 'conforme';
    const result = empty[0].querySelector('[data-result]');
    result.dispatchEvent(new Event('input', { bubbles: true }));
    result.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function bindMission(form, record) {
    if (!db?.simplicite) return;
    guide(form, record);
    for (const field of form.querySelectorAll('textarea[name^="action-"]'))
      Dictee.bind(field, 'Dicter les travaux');
    for (const panel of form.querySelectorAll('[data-checks]')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn slim jr-check';
      button.textContent = 'Tout contrôlé';
      button.onclick = () => completeChecks(panel);
      panel.querySelector('summary').after(button);
    }
    for (const list of form.querySelectorAll('.photos')) compare(list);
  }

  // Les deux vues utilisent exclusivement les photos déjà autorisées sur cette même ligne.
  function pair(length, from, to, changeBefore) {
    if (length < 2) return null;
    if (from === to) {
      if (changeBefore) to = (from + 1) % length;
      else from = (to + length - 1) % length;
    }
    return [from, to];
  }
  function compare(list) {
    if (!db?.simplicite) return;
    if (list.nextElementSibling?.classList.contains('jr-compare')) list.nextElementSibling.remove();
    const images = [...list.querySelectorAll('img')];
    if (images.length < 2) return;
    const panel = document.createElement('details');
    panel.className = 'jr-compare noprint';
    panel.innerHTML = `<summary>Comparer avant / après</summary><small>Choisissez les deux photos du même équipement.</small>
    <div>${['Avant', 'Après']
      .map(
        (title, i) => `<label class="field"><span>${title}</span>
      <select aria-label="${title}">${images.map((_, n) => `<option value="${n}"${n === (i ? images.length - 1 : 0) ? ' selected' : ''}>Photo ${n + 1}</option>`).join('')}</select>
      <img alt="${title}"></label>`,
      )
      .join('')}</div>`;
    list.after(panel);
    const [before, after] = panel.querySelectorAll('select');
    const views = panel.querySelectorAll('img');
    function display(e) {
      const indices = pair(images.length, before.selectedIndex, after.selectedIndex, e.target === before);
      [before.selectedIndex, after.selectedIndex] = indices;
      views.forEach((image, i) => {
        if (panel.open) image.src = images[indices[i]].src;
        else image.removeAttribute('src');
      });
    }
    // Un changement de vue ne constitue pas une saisie à enregistrer.
    panel.oninput = (e) => e.stopPropagation();
    panel.ontoggle = display;
    panel.onchange = display;
  }
  return {
    render,
    bind,
    open,
    notices,
    bindMission,
    compare,
    planning,
    stages,
    resume,
    loadingList,
    completeChecks,
    pair,
  };
})();
if (typeof module !== 'undefined') module.exports = Journee;
