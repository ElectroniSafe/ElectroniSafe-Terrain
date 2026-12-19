// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Formules de l'offre hébergée : un prix par entreprise, des places
// d'utilisateurs comprises, et des places supplémentaires à l'unité.
// Changer de formule ne touche jamais aux données : seul le nombre de places
// autorisées change. La version libre n'a aucune limite (pas de TERRAIN_PLAN).

const PLANS = {
  solo: { label: 'Solo', included: 1, price: { normal: 24, lancement: 19 } },
  artisan: { label: 'Artisan', included: 3, price: { normal: 49, lancement: 35 } },
  equipe: { label: 'Équipe', included: 6, price: { normal: 79, lancement: 59 } },
  entreprise: { label: 'Entreprise', included: 11, price: { normal: 129, lancement: 95 } },
};
const EXTRA = { normal: 12, lancement: 9 };
const MAX_EXTRA = 50;

function parse(env) {
  const code = env.TERRAIN_PLAN;
  if (code === undefined || code === '') return null;
  if (!Object.hasOwn(PLANS, code))
    throw Error('TERRAIN_PLAN doit valoir ' + Object.keys(PLANS).join(', ') + '.');
  const raw = env.TERRAIN_EXTRA_SEATS ?? '0';
  if (!/^[0-9]{1,3}$/.test(String(raw)) || Number(raw) > MAX_EXTRA)
    throw Error('TERRAIN_EXTRA_SEATS doit être un entier de 0 à ' + MAX_EXTRA + '.');
  const pricing = env.TERRAIN_PRICING || 'lancement';
  if (!Object.hasOwn(EXTRA, pricing)) throw Error('TERRAIN_PRICING doit valoir normal ou lancement.');
  const extra = Number(raw);
  return {
    code,
    label: PLANS[code].label,
    included: PLANS[code].included,
    extra,
    seats: PLANS[code].included + extra,
    pricing,
  };
}

function monthly(code, extra, pricing) {
  return PLANS[code].price[pricing] + extra * EXTRA[pricing];
}

// Formule la moins chère pour un nombre de places donné.
function cheapest(seats, pricing) {
  let best = null;
  for (const code of Object.keys(PLANS)) {
    const extra = Math.max(0, seats - PLANS[code].included);
    if (extra > MAX_EXTRA) continue;
    const cost = monthly(code, extra, pricing);
    if (!best || cost < best.monthly) best = { code, label: PLANS[code].label, extra, monthly: cost };
  }
  return best;
}

function summary(plan, used) {
  const cost = monthly(plan.code, plan.extra, plan.pricing);
  const best = cheapest(plan.seats, plan.pricing);
  return {
    code: plan.code,
    label: plan.label,
    included: plan.included,
    extra: plan.extra,
    seats: plan.seats,
    used,
    full: used >= plan.seats,
    over: Math.max(0, used - plan.seats),
    monthly: cost,
    extraPrice: EXTRA[plan.pricing],
    pricing: plan.pricing,
    cheaper: best && best.monthly < cost ? { ...best, saving: cost - best.monthly } : null,
  };
}

function activeUsers(store) {
  return store.list('users').filter((u) => u.active).length;
}

module.exports = { PLANS, EXTRA, MAX_EXTRA, parse, monthly, cheapest, summary, activeUsers };
