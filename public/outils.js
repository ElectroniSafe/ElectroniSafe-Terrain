// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Outils = (() => {
  const entries = [];
  function register(title, description, image, open, allowed = () => true) {
    entries.push({ title, description, image, open, allowed });
  }
  function open() {
    const visible = entries.filter((e) => e.allowed() && (!db.simplicite || Simplicite.tool(e.title)));
    show(
      'Outils métier',
      `<div class="outils">${visible.map((e, i) => `<button class="outil" type="button" data-outil="${i}">${icon(e.image, 24)}<span><b>${esc(e.title)}</b><small>${esc(e.description)}</small></span>${icon('chevron-right', 17)}</button>`).join('')}</div>${db.extensions ? '<p><a href="/confidentialite.html" target="_blank" rel="noopener noreferrer">Utilisation et durée de conservation des données</a></p>' : ''}${errorBox}`,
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
    'Pilotage de l’activité',
    'Retards, échéances, urgences et regroupements.',
    'calendar-clock',
    () => Pilotage.open(),
    () => admin && db.extensions,
  );
  register(
    'Carnet de santé et réception',
    'Échéances, plans par niveau, étiquettes et réception.',
    'clipboard-list',
    () => Parc.open(),
    () => db.extensions,
  );
  register(
    'Commerce et prévisions',
    'Du devis à la facture, rentabilité et export comptable.',
    'file-check-2',
    () => Commerce.open(),
    () => admin && db.extensions,
  );
  register(
    'Achats, flotte et garanties',
    'Commandes, véhicules, séries, lots et prestataires.',
    'box',
    () => Logistique.open(),
    () => admin && db.extensions,
  );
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
  register(
    'Accueil client et échanges',
    'Personnaliser l’espace, consulter les relevés et catalogues.',
    'image',
    () => Liaison.open(),
    () => admin && db.extensions,
  );
  register(
    'Alertes de planning',
    'Me prévenir pendant cette session en cas de changement.',
    'calendar-clock',
    () => Liaison.notify(),
    () => db.extensions,
  );
  register(
    'Relation client',
    'Comptes multisites, avis de départ, retards et satisfaction.',
    'users',
    () => Portail.open(),
    () => db.suite,
  );
  register(
    'Études et chantiers',
    'Préparation, réalisation, contrôles et réception.',
    'clipboard-list',
    () => Chantiers.open(),
    () => db.suite,
  );
  register(
    'Contrats et organisation',
    'Échéances, engagements de service et charge de travail.',
    'calendar-clock',
    () => Engagements.open(),
    () => db.suite,
  );
  register(
    'Parc et atelier',
    'Parc installé, pièces, procédures et interventions techniques.',
    'box',
    () => Patrimoine.open(),
    () => db.suite,
  );
  register(
    'Passations et contrôles',
    'Relais de visite, habilitations, demandes et qualité des données.',
    'file-check-2',
    () => Gouvernance.open(),
    () => db.suite,
  );
  return { open, register };
})();
