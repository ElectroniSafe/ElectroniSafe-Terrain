// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, day } = require('./validation');
const { has } = require('./droits');
const { state } = require('./business');
const { notes } = require('./perimetre');
const tour = require('../public/mobile');

// La projection de tournée reste plus étroite que l'état en ligne, même pour
// un chef d'équipe habilité à consulter l'ensemble des sites et des tarifs.
function prepare(store, actor, date) {
  const user = actor?.role === 'tech' && store.get('users', actor.id);
  ensure(
    user?.active && user.role === 'tech' && has(store, user, 'tournee_hors_ligne'),
    403,
    'Accès aux tournées hors ligne refusé.',
  );
  const selectedDay = day(date, true);
  const scope = state(store, user, false);
  scope.demo = store.setting('mode') === 'demo';
  scope.me = {
    id: user.id,
    role: 'tech',
    rights: {
      tournee_hors_ligne: true,
      voir_coordonnees_client: has(store, user, 'voir_coordonnees_client'),
    },
  };
  ensure(
    tour.candidates(scope).some((j) => j.date === selectedDay),
    404,
    'Aucune intervention ouverte ce jour-là.',
  );
  const result = tour.prepare(scope, selectedDay);
  for (const { job } of result.items) {
    for (const line of job.lines) line.action = notes(line.action, false);
  }
  return result;
}
module.exports = { prepare };
