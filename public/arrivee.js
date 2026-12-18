// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Arrivee = (() => {
  const params = new URLSearchParams(location.search);
  const reset = params.get('recuperation');
  const candidate = params.getAll('email');
  const email =
    !reset &&
    candidate.length === 1 &&
    candidate[0].length <= 254 &&
    /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(candidate[0])
      ? candidate[0]
      : '';
  if (location.search || location.hash) history.replaceState(null, '', location.pathname);
  return { email, reset: /^[a-f0-9-]{36}$/.test(reset) ? reset : null };
})();
