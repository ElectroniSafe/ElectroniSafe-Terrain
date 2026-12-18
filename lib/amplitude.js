// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

function minute(stop) {
  const [hours, minutes] = stop.time.split(':').map(Number);
  return hours * 60 + minutes;
}

// Minutes relatives à minuit le jour des rendez-vous. Un départ la veille
// ou un retour le lendemain conserve son décalage par rapport à ce jour.
function amplitude({ stops, base, legs, incomplete, minutes, work }) {
  if (!stops.length || incomplete || minutes == null) return null;
  const first = minute(stops[0]);
  const start = first - (base ? legs[0].minutes : 0);
  let end = first + stops[0].duration;
  let conflict = false;
  for (let i = 1; i < stops.length; i++) {
    const arrival = end + legs[base ? i : i - 1].minutes;
    const planned = minute(stops[i]);
    // Un retard se reporte sur les étapes suivantes jusqu’à ce qu’un créneau libre l’absorbe.
    if (arrival > planned) conflict = true;
    end = Math.max(arrival, planned) + stops[i].duration;
  }
  if (base) end += legs.at(-1).minutes;
  const span = end - start;
  return { start, end, span, idle: span - work - minutes, conflict };
}

module.exports = { amplitude };
