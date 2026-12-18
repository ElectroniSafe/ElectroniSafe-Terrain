// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Arrivee = (() => {
  const params = new URLSearchParams(location.search);
  const reset = params.get('recuperation');
  if (params.has('recuperation')) history.replaceState(null, '', location.pathname);
  return { reset: /^[a-f0-9-]{36}$/.test(reset) ? reset : null };
})();
