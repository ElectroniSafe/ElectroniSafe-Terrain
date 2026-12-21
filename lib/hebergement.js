// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure } = require('./validation');
const formules = require('./formules');
function config(env) {
  if (env.TERRAIN_HOSTED !== '1') return null;
  function link(name) {
    const value = env[name];
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw Error(name + ' doit être une adresse HTTPS sans identifiants ni paramètres.');
    return url.href;
  }
  const result = {
    dpa: link('TERRAIN_DPA_URL'),
    legal: link('TERRAIN_LEGAL_URL'),
    suspended: env.TERRAIN_SUSPENDED === '1',
  };
  // Formule hébergée : nombre de places d'utilisateurs actifs autorisées.
  const plan = formules.parse(env);
  if (plan) result.plan = plan;
  return result;
}
// Outils métier 0.6 activés entreprise par entreprise, comme l’option --extensions.
// Absente, vide ou 0 : désactivés, comme une installation 0.5. Les données restent en base.
function extensions(env, name = 'TERRAIN_EXTENSIONS') {
  const value = env[name];
  if (value === undefined || value === '' || value === '0') return false;
  if (value === '1') return true;
  throw Error(name + ' doit valoir 0 ou 1.');
}
function guard(method, path) {
  if (['GET', 'HEAD'].includes(method)) return;
  ensure(
    method === 'POST' &&
      [
        '/api/login',
        '/api/logout',
        '/api/forgot',
        '/api/reset',
        '/api/routes/day',
        '/api/export',
        '/api/abonnement/paiement',
        '/api/abonnement/factures',
      ].includes(path),
    403,
    'Espace suspendu. Seuls la consultation et l’export sont disponibles.',
  );
}
module.exports = { config, extensions, guard };
