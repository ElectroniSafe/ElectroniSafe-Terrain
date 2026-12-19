// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Compléments pour les navigateurs plus anciens (Edge 86 livré avec Windows Server 2022).
// Chargé avant les autres scripts. Ne fait rien sur un navigateur récent.
(() => {
  if (typeof globalThis.structuredClone !== 'function') {
    // Les données copiées par l'interface sont du JSON (fiches, éléments de tournée).
    globalThis.structuredClone = (value) =>
      value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }
})();
