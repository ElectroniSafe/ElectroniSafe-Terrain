// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Abonnement d'un espace hébergé : Terrain ne détient AUCUNE clé de paiement. Il parle au portail
// de l'hébergeur avec un jeton dérivé de sa propre clé d'espace ; le portail ouvre la page de paiement
// et pose ensuite la formule payée sur l'espace. Seul le NOMBRE d'utilisateurs actifs est transmis.
const crypto = require('node:crypto');
const { ensure } = require('./validation');
const formules = require('./formules');

const API = '/api/terrain/abonnement/v1/';
// Une page de paiement reste valable une heure ; la formule payée est posée dans la foulée.
const HOLD = 75 * 60_000;
// Grille tarifaire lue sur le portail (réponse « etat ») : relue au plus toutes les 5 minutes ; sans nouvelle réponse
// valide pendant 15 minutes, plus aucun prix n'est affiché (« tarif indisponible »), jamais un ancien prix.
const GRID_TTL = 5 * 60_000;
const GRID_MAX_AGE = 15 * 60_000;
const GRID_RETRY = 30_000;
const GRID_WAIT = 3_000;

function create(env, { activeUsers = () => 0, fetchImpl } = {}) {
  const slug = env.TERRAIN_SLUG;
  const key = env.TERRAIN_DIRECTORY_KEY;
  const raw = env.TERRAIN_PORTAIL_URL;
  if (env.TERRAIN_HOSTED !== '1' || !raw || !slug || !key) return null;
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw Error('TERRAIN_PORTAIL_URL doit être une adresse HTTPS sans identifiants ni paramètres.');
  if (!/^[a-z][a-z0-9-]{0,22}[a-z0-9]$/.test(slug)) throw Error('TERRAIN_SLUG invalide.');
  const token = crypto
    .createHmac('sha256', key)
    .update('terrain-portail-v1|' + slug)
    .digest('hex');
  const base = url.href.replace(/\/$/, '');

  const messages = {
    vente_fermee: 'Le paiement en ligne n’est pas encore ouvert. Contactez ElectroniSafe.',
    trop_actifs:
      'Trop d’utilisateurs actifs pour cette formule : désactivez d’abord les comptes en trop (leur historique est conservé).',
    formule: 'Formule ou nombre de places invalide.',
    paiement_refuse:
      'Le paiement du changement a été refusé. Vérifiez votre carte dans « Factures et carte ».',
    aucun_abonnement: 'Aucun abonnement en cours.',
    paiement_en_cours: 'Un paiement vient d’être validé pour cet espace. Actualisez la page dans un instant.',
    demande_en_cours: 'Une demande de paiement est déjà en cours. Patientez quelques secondes.',
    debit: 'Trop de demandes, réessayez dans quelques minutes.',
  };

  async function call(action, body = {}) {
    let res;
    try {
      res = await (fetchImpl || globalThis.fetch)(base + API + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ espace: slug, jeton: token, ...body }),
        // Le jeton de l'espace ne suit jamais une redirection vers une autre adresse.
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      ensure(false, 502, 'Portail de paiement injoignable, réessayez plus tard.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok)
      ensure(
        false,
        res.status === 409 ? 409 : 502,
        messages[data.erreur] || 'Paiement indisponible pour le moment.',
      );
    return data;
  }

  // Places retenues pendant un paiement. Entre la demande et la pose de la formule payée, qui
  // redémarre le service, aucun compte ne peut être activé au-delà de la formule demandée. Sans
  // cette retenue, une baisse payée ne pourrait plus être posée et l'espace garderait les places
  // de l'ancienne formule.
  const holds = new Set();
  function seatLimit(seats, now = Date.now()) {
    let limit = seats;
    for (const hold of holds) {
      if (hold.until <= now) holds.delete(hold);
      else limit = Math.min(limit, hold.seats);
    }
    return limit;
  }

  let grid = null;
  let gridAt = 0;
  let gridTried = 0;
  let pending = null;
  // Grille en vigueur pour cet espace (tarif normal ou lancement), ou null : « tarif indisponible ».
  async function prices(now = Date.now) {
    if (grid && now() - gridAt < GRID_TTL) return grid;
    if (!pending && now() - gridTried >= GRID_RETRY) {
      gridTried = now();
      pending = call('etat')
        .then((data) => {
          const checked = formules.gridFromPortal(data);
          if (checked) {
            grid = checked;
            gridAt = now();
          }
        })
        .catch(() => {})
        .finally(() => {
          pending = null;
        });
    }
    if (pending) {
      let timer;
      await Promise.race([pending, new Promise((resolve) => (timer = setTimeout(resolve, GRID_WAIT)))]);
      clearTimeout(timer);
    }
    return grid && now() - gridAt < GRID_MAX_AGE ? grid : null;
  }

  async function route(req, res, pathname, { admin, readJson, json, log }) {
    ensure(admin?.role === 'admin', 403, 'Réservé au responsable.');
    const action = pathname.slice('/api/abonnement'.length).replace(/^\//, '') || 'etat';
    if (action === 'etat') {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      return json(res, await call('etat'));
    }
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    ensure(['paiement', 'resiliation', 'reprise', 'factures'].includes(action), 404, 'Route introuvable.');
    const body = action === 'paiement' ? await readJson(req) : {};
    let extra = {};
    let hold;
    if (action === 'paiement') {
      const plan = Object.hasOwn(formules.PLANS, body.formule) && formules.PLANS[body.formule];
      ensure(plan, 400, 'Formule inconnue.');
      const places = Number(body.places);
      ensure(
        Number.isInteger(places) && places >= 0 && places <= formules.MAX_EXTRA,
        400,
        'Nombre de places invalide.',
      );
      const actifs = activeUsers();
      ensure(
        actifs <= plan.included + places,
        409,
        `${actifs} utilisateurs actifs pour ${plan.included + places} places : désactivez d’abord les comptes en trop (leur historique est conservé), ou ajoutez des places.`,
      );
      const duree = body.duree ?? 'mois';
      ensure(['mois', 'an', '2ans'].includes(duree), 400, 'Durée inconnue.');
      extra = { formule: body.formule, places, actifs, langue: 'fr', duree };
      hold = { seats: plan.included + places, until: Date.now() + HOLD };
      holds.add(hold);
    }
    let data;
    try {
      data = await call(action, extra);
    } catch (error) {
      holds.delete(hold);
      throw error;
    }
    log(admin, 'abonnement', 'settings', action);
    return json(res, data);
  }

  return { route, token, seatLimit, prices };
}

module.exports = { create };
