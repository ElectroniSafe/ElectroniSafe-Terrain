// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure } = require('./validation');
function config(env) {
  if (env.TERRAIN_HOSTED !== '1') return null;
  function link(name) {
    const value = env[name];
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw Error(name + ' doit être une adresse HTTPS sans identifiants ni paramètres.');
    return url.href;
  }
  return {
    dpa: link('TERRAIN_DPA_URL'),
    legal: link('TERRAIN_LEGAL_URL'),
    suspended: env.TERRAIN_SUSPENDED === '1',
  };
}
function guard(method, path) {
  if (['GET', 'HEAD'].includes(method)) return;
  ensure(
    method === 'POST' &&
      ['/api/login', '/api/logout', '/api/forgot', '/api/reset', '/api/routes/day', '/api/export'].includes(
        path,
      ),
    403,
    'Espace suspendu. Seuls la consultation et l’export sont disponibles.',
  );
}
module.exports = { config, guard };
