// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Formules de l'offre hébergée : un prix par entreprise, des places
// d'utilisateurs comprises, et des places supplémentaires à l'unité.
// Changer de formule ne touche jamais aux données : seul le nombre de places
// autorisées change. La version libre n'a aucune limite (pas de TERRAIN_PLAN).
//
// Aucun prix n'est écrit ici : la grille en vigueur est celle du portail de
// l'hébergeur (réponse « etat » de lib/abonnement.js, lue avec le jeton de
// l'espace). Sans réponse valide du portail, Terrain affiche « tarif
// indisponible » plutôt qu'un ancien prix.

const PLANS = {
  solo: { label: 'Solo', included: 1 },
  artisan: { label: 'Artisan', included: 3 },
  equipe: { label: 'Équipe', included: 6 },
  entreprise: { label: 'Entreprise', included: 11 },
};
const PRICINGS = ['normal', 'lancement'];
const MAX_EXTRA = 50;
const PRICE_MIN = 0.5;
const PRICE_MAX = 10_000;

const cents = (n) => Math.round(n * 100);

// Prix HT mensuel reçu du portail : nombre fini, 2 décimales au plus, dans les bornes.
function price(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < PRICE_MIN || value > PRICE_MAX) return null;
  if (Math.abs(cents(value) - value * 100) > 1e-6) return null;
  return cents(value) / 100;
}

// Réponse « etat » du portail -> { pricing, plans: { code: prix }, extra } ou null si quoi que ce soit est inattendu.
function gridFromPortal(data) {
  if (!data || typeof data !== 'object' || !PRICINGS.includes(data.tarif)) return null;
  const grille = data.grille;
  if (!grille || typeof grille !== 'object') return null;
  if (Object.keys(grille).sort().join() !== Object.keys(PLANS).sort().join()) return null;
  const plans = {};
  for (const [code, plan] of Object.entries(PLANS)) {
    const line = grille[code];
    if (!line || typeof line !== 'object' || line.places !== plan.included) return null;
    const value = price(line.prix_ht);
    if (value === null) return null;
    plans[code] = value;
  }
  const extra = price(data.place_ht);
  return extra === null ? null : { pricing: data.tarif, plans, extra };
}

function parse(env) {
  const code = env.TERRAIN_PLAN;
  if (code === undefined || code === '') return null;
  if (!Object.hasOwn(PLANS, code))
    throw Error('TERRAIN_PLAN doit valoir ' + Object.keys(PLANS).join(', ') + '.');
  const raw = env.TERRAIN_EXTRA_SEATS ?? '0';
  if (!/^[0-9]{1,3}$/.test(String(raw)) || Number(raw) > MAX_EXTRA)
    throw Error('TERRAIN_EXTRA_SEATS doit être un entier de 0 à ' + MAX_EXTRA + '.');
  const pricing = env.TERRAIN_PRICING || 'lancement';
  if (!PRICINGS.includes(pricing)) throw Error('TERRAIN_PRICING doit valoir normal ou lancement.');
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

// Coût mensuel HT avec la grille du portail ; null sans grille.
function monthly(code, extra, grid) {
  if (!grid) return null;
  return (cents(grid.plans[code]) + extra * cents(grid.extra)) / 100;
}

// Formule la moins chère pour un nombre de places donné ; null sans grille.
function cheapest(seats, grid) {
  if (!grid) return null;
  let best = null;
  for (const code of Object.keys(PLANS)) {
    const extra = Math.max(0, seats - PLANS[code].included);
    if (extra > MAX_EXTRA) continue;
    const cost = monthly(code, extra, grid);
    if (!best || cost < best.monthly) best = { code, label: PLANS[code].label, extra, monthly: cost };
  }
  return best;
}

function summary(plan, used, grid = null) {
  const cost = monthly(plan.code, plan.extra, grid);
  const best = cheapest(plan.seats, grid);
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
    extraPrice: grid ? grid.extra : null,
    pricing: grid ? grid.pricing : plan.pricing,
    priceUnavailable: !grid,
    cheaper:
      best && best.monthly < cost ? { ...best, saving: (cents(cost) - cents(best.monthly)) / 100 } : null,
  };
}

function activeUsers(store) {
  return store.list('users').filter((u) => u.active).length;
}

module.exports = { PLANS, MAX_EXTRA, gridFromPortal, parse, monthly, cheapest, summary, activeUsers };
