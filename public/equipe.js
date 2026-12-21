// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Equipe = (() => {
  const time = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const min = (t) => Math.round(t / 60000) + ' min';
  const button = (key, title, id = '') =>
    `<button class="btn" type="button" data-service="${key}" data-id="${esc(id)}">${esc(title)}</button>`;
  async function open(date = now()) {
    const data = await request('equipe/' + date);
    const live = data.rows.find((r) => r.userId === db.me.id && !r.end);
    show(
      'Service et missions',
      `<div class="metier-bar">${live ? button(live.pause ? 'resume' : 'pause', live.pause ? 'Reprendre' : 'Pause') + button('finish', 'Fin de service') : button('start', 'Début de service')}</div><p>Le pointage enregistre l’heure du serveur sans localisation. Utilisez le départ et le retour effectifs.</p>${field('serviceDay', 'Jour consulté', date, 'date')}${errorBox}` +
        data.people
          .map((u) => {
            const rows = data.rows.filter((r) => r.userId === u.id);
            const total = rows
              .filter((r) => r.day === date)
              .reduce((n, r) => n + (r.end || r.pause || data.now) - r.start - r.paused, 0);
            return `<section class="metier-item"><b>${esc(u.name)}</b><p>Service net ${min(total)} · Visites prévues ${u.scheduled} min · Chronos enregistrés ${min(u.timed)}</p>${rows.map((r) => `<small>${format(r.day)} · ${time(r.start)} – ${r.end ? time(r.end) : r.pause ? 'en pause' : 'en cours'} · Pauses ${min(r.paused + (r.pause ? data.now - r.pause : 0))}</small>`).join('')}${u.range?.expired ? '<p>Mission expirée · Accès bloqué</p>' : u.range ? `<p>Accès limité du ${format(u.range.from)} au ${format(u.range.to)}</p>` : ''}${admin && u.role === 'tech' ? `<div class="metier-bar">${button('limit', 'Mission temporaire', u.id)}${u.range ? button('clear', 'Rétablir le profil habituel', u.id) : ''}</div>` : ''}</section>`;
          })
          .join(''),
      Outils.open,
      'wide',
    );
    modal.querySelector('[name=serviceDay]').onchange = (e) =>
      e.target.value && open(e.target.value).catch(failure);
    for (const el of modal.querySelectorAll('[data-service]'))
      el.onclick = async () => {
        const { service: k, id } = el.dataset;
        el.disabled = true;
        try {
          if (k === 'limit') {
            const u = data.people.find((r) => r.id === id);
            show(
              'Mission de ' + u.name,
              `<p>Utilisez un compte dédié. Le technicien ne verra que ses interventions ouvertes, sans coordonnées, archives, prix, export ni mode hors ligne. La signature sera obligatoire. Ses sessions seront fermées.</p><form id="mission-limit">${field('from', 'Premier jour', u.range?.from || now(), 'date', 'required')}${field('to', 'Dernier jour inclus', u.range?.to || now(), 'date', 'required')}${errorBox}${submit('Limiter cet accès')}</form>`,
              () => open(date),
            );
            onSubmit($('#mission-limit'), async (b) => {
              await request('equipe/limit', { id, ...b });
              await open(date);
            });
            return;
          }
          if (k === 'clear' && !confirm('Retirer les limites de dates et rétablir les droits du profil ?'))
            return;
          await request('equipe/' + (k === 'clear' ? 'limit' : k), k === 'clear' ? { id, clear: true } : {});
          await open(k === 'clear' ? date : now());
        } catch (e) {
          failure(e);
        } finally {
          el.disabled = false;
        }
      };
  }
  return { open };
})();
Outils.register(
  'Service et missions',
  'Pointer le départ, les pauses et le retour.',
  'calendar-clock',
  Equipe.open,
);
