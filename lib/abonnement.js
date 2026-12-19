// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Abonnement d'un espace hébergé : Terrain ne détient AUCUNE clé de paiement. Il parle au portail
// de l'hébergeur avec un jeton dérivé de sa propre clé d'espace ; le portail ouvre la page de paiement
// et pose ensuite la formule payée sur l'espace. Seul le NOMBRE d'utilisateurs actifs est transmis.
const crypto = require('node:crypto');
const { ensure } = require('./validation');
const formules = require('./formules');

const API = '/api/terrain/abonnement/v1/';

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
    debit: 'Trop de demandes, réessayez dans quelques minutes.',
  };

  async function call(action, body = {}) {
    let res;
    try {
      res = await (fetchImpl || globalThis.fetch)(base + API + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ espace: slug, jeton: token, ...body }),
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
      extra = { formule: body.formule, places, actifs, langue: 'fr' };
    }
    const data = await call(action, extra);
    log(admin, 'abonnement', 'settings', action);
    return json(res, data);
  }

  return { route, token };
}

module.exports = { create };
