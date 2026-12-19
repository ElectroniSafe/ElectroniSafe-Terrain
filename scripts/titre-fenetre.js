// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Chargé par Installer.cmd pendant l’installation des modules (npm ci).
// npm renomme la fenêtre Windows en « npm ci » : on conserve le titre choisi par le lanceur.
const titre = process.env.TERRAIN_TITRE_FENETRE;

if (titre) {
  try {
    process.title = titre;
    Object.defineProperty(process, 'title', {
      configurable: true,
      enumerable: true,
      get: () => titre,
      set: () => {},
    });
  } catch {
    // Titre seulement : l’installation continue sans lui.
  }
}
