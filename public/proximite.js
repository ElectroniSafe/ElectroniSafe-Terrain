// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Proximite = (() => {
  const api = (k, b) => request('proximite/' + k, b);
  const button = (key, title, primary = false) =>
    `<button type="button" class="btn${primary ? ' primary' : ''}" data-near="${key}">${esc(title)}</button>`;
  const deadline = (at) => new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  async function open() {
    try {
      const owner = db.me.id;
      const { rows } = await api('demandes');
      if (db?.me?.id !== owner) return;
      const direct = db.simplicite.proximite === 'prendre';
      const current = db.jobs
        .filter(
          (j) =>
            j.userId === owner && j.status === 'done' && j.date === now() && !j.formerOwner && !j.archivedOn,
        )
        .sort(byDate)
        .reverse();
      const queue = rows
        .map((d, i) => {
          const j = admin && byId('jobs', d.jobId);
          if (d.expired)
            return `<section class="simple-box" role="status"><b>Demande expirée sans réponse</b><p>Le responsable n’a pas validé le créneau de ${esc(d.time)} avant ${esc(deadline(d.until))}. La visite n’est pas à votre planning.</p><div class="simple-strip">${button('annuler:' + i, 'Retirer ce message')}</div></section>`;
          return `<section class="simple-box"><b>${admin ? join(byId('users', d.userId)?.name, j && customer(j)?.name, j && customer(j)?.phone, j?.duration && dur(j.duration)) : 'En attente du responsable'}</b><p>Début prévu à ${esc(d.time)} · réponse avant ${esc(deadline(d.until))}${admin ? ' · l’heure d’arrivée sera recalculée à la validation' : ''}</p><div class="simple-strip">${admin ? button('accepter:' + i, 'Accepter', true) + button('refuser:' + i, 'Refuser') : button('annuler:' + i, 'Annuler ma demande')}</div></section>`;
        })
        .join('');
      const waiting = rows.some((d) => !d.expired);
      const search = `<p>Partez d’une visite terminée aujourd’hui ou saisissez une commune. Aucun suivi GPS. Aucune adresse de départ enregistrée.</p>
<form class="simple-form">${current.length ? `<label>Départ<select name="from">${current.map((j) => option(j.id, join(j.time, customer(j)?.name))).join('')}${option('', 'Autre commune')}</select></label>` : ''}
<div data-place class="simple-grid">${field('city', 'Commune française', '', 'text', 'maxlength="100"')}${field('zip', 'Code postal (facultatif)', '', 'text', 'inputmode="numeric" maxlength="5"')}</div>
<div class="simple-grid"><label>Rayon estimé<select name="radius">${[5, 10, 20, 30, 50].map((n) => option(String(n), n + ' km', '10')).join('')}</select></label>${field('minutes', 'Temps libre en minutes', 120, 'number', 'min="15" max="480" required')}</div>
<p>${db.simplicite.advance ? 'Anticipation autorisée jusqu’à ' + db.simplicite.advance + ' jours.' : 'Visites dues ou en retard uniquement.'} Laissez-vous le temps de confirmer l’accès au site.</p>
${submit('Chercher autour de moi', 'search')}</form><div role="status" data-results></div>`;
      show(
        'Maintenances à proximité',
        `<div class="simple-near">${admin ? queue || '<p>Aucune demande en attente.</p>' : queue + (waiting ? '' : search)}<div class="simple-strip">${button('actualiser', 'Actualiser')}${admin ? btn('simple:acces', 'Gérer les accès', 'settings-2') : ''}</div>${errorBox}</div>`,
      );
      const root = modal.querySelector('.simple-near'),
        f = root.querySelector('form');
      let results = [];
      if (f) {
        const place = f.querySelector('[data-place]');
        const change = () => {
          place.hidden = !!f.elements.from?.value;
          f.elements.city.required = !place.hidden;
          root.querySelector('[data-results]').innerHTML = '';
          results = [];
        };
        f.oninput = change;
        change();
        onSubmit(f, async (b) => {
          const payload = {
            radius: +b.radius,
            minutes: +b.minutes,
            ...(b.from ? { from: b.from } : { city: b.city, zip: b.zip }),
          };
          const target = root.querySelector('[data-results]');
          target.textContent = 'Recherche en cours…';
          const data = await api('chercher', payload);
          if (!root.isConnected || db?.me?.id !== owner || !target.textContent) return;
          results = data.rows;
          target.innerHTML = data.reason
            ? `<p>${esc(data.reason)}</p>`
            : `<h3>Avant ${esc(data.finish)} · ${esc(data.returnTo)}</h3>
<p>Estimations locales sans trafic, parfois au centre de la commune. Le total inclut 10 min pour organiser le départ et 10 min de sécurité.</p>` +
              results
                .map(
                  (
                    r,
                    i,
                  ) => `<section class="simple-box"><strong>${esc(r.city)} · environ ${r.km} km</strong><p>Échéance ${esc(format(r.due))} · début ${esc(r.time)}</p>
<p>Aller ${r.travel} min · sur place ${r.duration} min · suite du trajet ${r.back} min</p><p><b>${esc(dur(r.total))} au total</b></p>${button('choisir:' + i, direct ? 'Prendre cette visite' : 'Proposer au responsable', true)}${direct ? button('proposer:' + i, 'Demander confirmation au responsable') : ''}</section>`,
                )
                .join('');
        });
      }
      root.onclick = async (e) => {
        const el = e.target.closest('[data-near]');
        if (!el || el.disabled) return;
        const [key, index] = el.dataset.near.split(':');
        if (key === 'actualiser') return open();
        const decision = key === 'accepter' || (direct && key === 'choisir');
        if (
          decision &&
          !confirm(
            'Avez-vous confirmé avec le client la visite de ce site et vérifié le trajet réel ainsi que le matériel disponible ?',
          )
        )
          return;
        el.disabled = true;
        try {
          const d = rows[index];
          const answer = await api(
            key === 'proposer' ? 'choisir' : key,
            key === 'choisir' || key === 'proposer'
              ? { ref: results[index].ref, confirm: decision, requestApproval: key === 'proposer' }
              : { id: d.id, version: d.version, confirm: decision },
          );
          if (db?.me?.id !== owner) return;
          hide();
          await load();
          render();
          toast(
            answer.pending
              ? 'Demande envoyée au responsable'
              : decision
                ? 'Maintenance affectée au planning'
                : 'Demande retirée',
          );
          if (answer.pending || admin) await open();
          else if (decision) navigate('planning');
        } catch (error) {
          failure(error);
        } finally {
          el.disabled = false;
        }
      };
    } catch (error) {
      failure(error);
    }
  }
  return { open };
})();
