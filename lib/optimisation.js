// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Coût d'un trajet en millièmes de point. Un kilomètre et une minute comptent
// chacun pour un point. Une visite de plus doit justifier son détour dans la
// tournée complète, plusieurs visites proches pouvant partager un long trajet.
const visitValue = 60_000;
const width = 96;
const zero = { minutes: 0, cost: 0 };

function journeys(leg) {
  const cache = new Map();
  return (from, to) => {
    // Sans base, on commence au premier site et on termine au dernier.
    if (!from || !to || from === to) return zero;
    if (!cache.has(from)) cache.set(from, new Map());
    const row = cache.get(from);
    if (!row.has(to)) {
      const trip = leg(from, to);
      const known =
        trip &&
        Number.isFinite(trip.km) &&
        trip.km >= 0 &&
        Number.isInteger(trip.minutes) &&
        trip.minutes >= 0;
      row.set(
        to,
        known ? { minutes: trip.minutes, cost: Math.round(trip.km * 1000) + trip.minutes * 1000 } : null,
      );
    }
    return row.get(to);
  };
}

function minute(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function clock(value) {
  const two = (n) => String(n).padStart(2, '0');
  return two(Math.floor(value / 60)) + ':' + two(value % 60);
}

// Recherche en faisceau. Pour une même sélection, au même endroit et dans
// le même créneau, conserver un trajet plus cher seulement s'il finit plus tôt.
function bestPaths(paths) {
  paths.sort((a, b) => a.total - b.total || b.used - a.used || a.free - b.free);
  const earliest = new Map();
  const kept = [];
  for (const path of paths) {
    const key = [path.used, path.last, path.next].join('/');
    if (earliest.get(key) <= path.free) continue;
    earliest.set(key, path.free);
    kept.push(path);
    if (kept.length === width) break;
  }
  return kept;
}

// Les candidatures sont déjà triées par priorité d'échéance. Le masque
// consacre le bit de poids fort à la première pour départager les ex æquo.
function propose({ candidates, fixed = [], leg, start = 510, end = 1050, earliest = 0, limit = 5, base }) {
  const empty = (reason) => ({ scheduled: [], reason });
  if (!candidates.length) return empty('Aucune maintenance à proposer.');
  if (candidates.length > 30 || limit < 1 || limit > 10 || start >= end)
    return empty('Vérifiez la plage horaire et le nombre de visites demandé.');
  const travel = journeys(leg);
  const stops = fixed
    .map((site) => ({ site, at: minute(site.time), duration: site.duration }))
    .sort((a, b) => a.at - b.at);
  stops.unshift({ site: base, at: start, duration: 0 });
  stops.push({ site: base, at: end, duration: 0, remaining: 0 });

  // Vérifier le planning initial et chiffrer tous les trajets fixes restants.
  for (let i = stops.length - 2; i >= 0; i--) {
    const current = stops[i];
    const next = stops[i + 1];
    const trip = travel(current.site, next.site);
    if (!trip)
      return empty('Un trajet du planning existant est inconnu. Vérifiez la localisation des sites.');
    if (current.at + current.duration + trip.minutes > next.at)
      return empty('Les rendez-vous existants et leurs trajets ne tiennent pas dans cette plage horaire.');
    current.remaining = trip.cost + next.remaining;
  }

  let paths = [{ site: base, free: start, cost: 0, next: 1, used: 0 }];
  let best;
  let bestScore = -Infinity;
  let missing = false;
  for (let count = 1; count <= limit && paths.length; count++) {
    let options = [];
    for (const path of paths) {
      let { site, free, cost } = path;
      for (let i = path.next; i < stops.length; i++) {
        const next = stops[i];
        for (let index = 0; index < candidates.length; index++) {
          const bit = 1 << (candidates.length - 1 - index);
          if (path.used & bit) continue;
          const job = candidates[index];
          if (free + job.duration > next.at) continue;
          const inbound = travel(site, job);
          const outbound = travel(job, next.site);
          if (!inbound || !outbound) {
            missing = true;
            continue;
          }
          const arrival = Math.max(earliest, free) + inbound.minutes;
          const finish = arrival + job.duration;
          if (finish + outbound.minutes > next.at) continue;
          options.push({
            parent: path,
            site: job,
            last: index,
            used: path.used | bit,
            next: i,
            arrival,
            free: finish,
            cost: cost + inbound.cost,
            total: cost + inbound.cost + outbound.cost + next.remaining,
          });
          if (options.length >= 4096) options = bestPaths(options);
        }
        // Essayer aussi les créneaux suivants, sans déplacer un rendez-vous confirmé.
        cost += travel(site, next.site).cost;
        free = next.at + next.duration;
        site = next.site;
      }
    }
    paths = bestPaths(options);
    if (!paths.length) break;
    const score = count * visitValue - paths[0].total;
    if (score >= bestScore) {
      bestScore = score;
      best = paths[0];
    }
  }
  if (!best)
    return empty(
      missing
        ? 'Aucune insertion possible avec les trajets connus. Vérifiez la localisation des sites.'
        : 'Aucune maintenance ne tient dans les créneaux libres, trajets compris.',
    );
  const scheduled = [];
  for (let step = best; step.parent; step = step.parent)
    scheduled.unshift({ id: step.site.id, time: clock(step.arrival) });
  return { scheduled };
}

module.exports = { propose };
