// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Outils = (() => {
  const entries = [];
  function register(title, description, image, open, allowed = () => true) {
    entries.push({ title, description, image, open, allowed });
  }
  function open() {
    const visible = entries.filter((e) => e.allowed());
    show(
      'Outils métier',
      `<div class="outils">${visible.map((e, i) => `<button class="outil" type="button" data-outil="${i}">${icon(e.image, 24)}<span><b>${esc(e.title)}</b><small>${esc(e.description)}</small></span>${icon('chevron-right', 17)}</button>`).join('')}</div>${errorBox}`,
      null,
      'wide',
    );
    modal.querySelectorAll('[data-outil]').forEach(
      (button) =>
        (button.onclick = async () => {
          const item = visible[+button.dataset.outil];
          try {
            if (item.allowed()) await item.open();
          } catch (e) {
            failure(e);
          }
        }),
    );
  }
  register(
    'Relevés fabricants',
    'Comparer et importer les relevés d’un site.',
    'inbox',
    () => Fabricants.open(),
    () => admin,
  );
  register('Stocks et chargement', 'Préparer les véhicules et contrôler les quantités.', 'box', () =>
    Stocks.open(),
  );
  register('Contrôles et SAV', 'Suivre les défauts et les actions correctives.', 'clipboard-list', () =>
    Controles.open(),
  );
  register(
    'Rappels par SMS',
    'Accords, confirmations, rappels et historique par site.',
    'phone',
    () => Sms.open(),
    () => admin,
  );
  register(
    'Facturation',
    'Émettre les factures et avoirs, suivre les règlements.',
    'file-check-2',
    () => Facturation.open(),
    () => admin,
  );
  register(
    'Espace client',
    'Gérer les accès par site, rendez-vous et demandes.',
    'users',
    () => Espace.open(),
    () => admin,
  );
  register(
    'Abonnements SIM',
    'Échéances, opérateurs, coûts et refacturation.',
    'phone',
    () => Abonnements.open(),
    () => admin,
  );
  register('Plans des sites', 'Repérer les équipements sur le plan d’installation.', 'map-pin', () =>
    Plans.open(),
  );
  register(
    'Importer des sites',
    'Contrôler un tableau avant de créer les fiches.',
    'building-2',
    () => Importation.open(),
    () => admin,
  );
  register(
    'Présentation des rapports',
    'Logo et couleur de l’entreprise.',
    'image',
    () => Marque.open(),
    () => admin,
  );
  return { open, register };
})();
