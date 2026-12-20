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
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function' && typeof c.randomUUID !== 'function') {
    // Identifiant aléatoire de version 4 (mode hors ligne, brouillons des visites).
    c.randomUUID = () => {
      const b = c.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 15) | 64;
      b[8] = (b[8] & 63) | 128;
      const h = Array.from(b, (n) => (n + 256).toString(16).slice(1)).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    };
  }
})();
