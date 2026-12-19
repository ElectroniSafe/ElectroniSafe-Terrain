# Journal des versions d’ElectroniSafe Terrain

Les versions 0.1 à 0.3 regroupent les évolutions du pilote privé. La version 0.4.0 est la première version publique.

## 0.4.0 — 19 décembre 2026

### Ajouté

- Chaque intervenant peut avoir un [point de départ et de retour](docs/TOURNEES.md) défini par le responsable. La tournée affiche les horaires prévus, l’amplitude et les intervalles entre visites. Le calcul inclut les trajets aller et retour dans la plage de service.
- La fiche d’un site indique son pays, sa position, le niveau de précision obtenu, la source et la date du calcul. Le responsable peut relancer le calcul des positions des sites existants par lots.
- Une mini-carte permet de vérifier l’adresse et de déplacer le repère à la main. Un avertissement signale une adresse reconnue uniquement à la rue ou à la commune.
- Les cartes utilisent le Plan IGN en France. Pour les autres pays, l’installateur peut configurer ses propres services d’adresse, d’itinéraire et de tuiles. L’option Pro `cartographie_europe` est réservée à un service futur.
- À l’ajout d’un technicien, un rappel indique les démarches de l’employeur (note d’information, contrat ou note de service, CSE à partir de 50 salariés) avec un lien vers le kit employeur. La case **J’ai informé ce technicien** est exigée par le serveur pour toute création de compte. La confirmation est inscrite au [journal des actions](docs/DONNEES.md). Les comptes existants ne sont pas concernés.
- Notices d’utilisation pas à pas, illustrées avec des données fictives, servies par Terrain dans le menu **Aide & support** : guide du responsable, guide du technicien et questions fréquentes, chacun avec sa version PDF. Elles sont réservées aux comptes connectés, et le guide du responsable au seul responsable. Voir [la mise à jour des notices](docs/NOTICES.md).
- Deux vidéos dans le README : présentation du logiciel et installation pas à pas sous Windows, filmée sur un poste neuf.
- Les [guides](docs/README.md) et les [consignes de contribution](CONTRIBUTING.md) accompagnent les modèles de tickets et de demandes de modification.

### Modifié

- Node.js 24 ou plus récent est requis (essayé avec la 26). Le README détaille l’extraction de l’archive sous Windows et l’avertissement affiché au premier lancement. La fenêtre garde le titre « ElectroniSafe Terrain - installation » pendant l’installation des modules.
- Les sites antérieurs reçoivent le pays France par défaut. Vérifiez le pays de vos sites étrangers avant de [recalculer leurs positions](docs/TOURNEES.md).
- Terrain recherche la position à la saisie ou au changement de l’adresse. Une correction manuelle reste prioritaire tant que cette adresse reste identique.
- En France, les tournées utilisent par défaut l’itinéraire en voiture le plus rapide. Le fond de démonstration reste disponible sans accès à un fournisseur de tuiles.

### Corrigé

- L’interface s’ouvre aussi avec Edge 86, livré d’origine avec Windows Server 2022 : fonctions trop récentes remplacées, complément `public/compat.js`, propriété CSS `inset` remplacée (fond de carte « Sites du jour »), test de garde.
- Les cartes suivent tous les points des tracés routiers reçus, y compris les détours. En cas d’indisponibilité du calcul routier, un avertissement et des pointillés distinguent les trajets estimés.

### Sécurité

- Le serveur relaie les tuiles et garde les distances et durées en cache pendant 30 jours par paire de positions arrondies. Les clés de cache excluent les identifiants des clients et des sites. Les [flux cartographiques](docs/DONNEES.md) sont documentés.
- Les contrôles automatisés couvrent les tests sur Node.js 22 et 24, le formatage, les liens, les licences des dépendances, les vulnérabilités des paquets et la recherche de secrets dans l’historique.

## 0.3 — Matériel, droits et tournées

### Ajouté

- Catalogue photo, lecture de QR codes, numéros de série et cartes SIM. Les rapports relient chaque appareil remplacé à son successeur.
- Quantités et références de piles et batteries par appareil, suivi de la consommation et export CSV.
- Trois profils de techniciens modifiables et 18 droits ajustables par personne. Chaque modification de droit est journalisée.
- Durées d’intervention par site, cartes de tournée et propositions de regroupement par secteur. Seule la validation du responsable affecte les visites proposées.
- Vérification hors ligne des licences Terrain Pro pour le nombre de comptes et l’envoi automatique des rapports.

### Modifié

- Les maintenances récurrentes entrent dans la liste « À affecter ». Si un technicien quitte l’équipe, le responsable peut remettre en attente ses maintenances encore à l’état prévu.
- Les tarifs se saisissent à l’heure. Les anciens tarifs à la minute sont multipliés par 60, sans changement des montants historiques.

### Corrigé

- Filtres sur mobile et verrouillage des vues à la déconnexion.
- La vérification hors ligne des licences Pro accepte uniquement les clés publiques intégrées par l’éditeur.

### Sécurité

- Les droits sont contrôlés dès la requête suivante, y compris pour les photos, les rapports et la préparation hors ligne.
- L’effacement automatique est activé pour les nouvelles installations avec un préavis de 30 jours. Sur une base migrée, le responsable peut l’activer ou consigner le motif de son refus. Les effacements sont tracés.

## 0.2 — Clients multisites et interventions mobiles

### Ajouté

- Un même client peut regrouper plusieurs sites. Les contrats peuvent produire des visites récurrentes.
- Application installable, préparation d’une tournée hors ligne, chronomètre avec pauses, signature, génération du PDF et envoi manuel au client.

### Modifié

- Les fiches existantes sont rattachées à un client titulaire sans fusion automatique des sites. Les nouvelles photos sont conservées dans des fichiers séparés.

### Corrigé

- Installation du pilote SQLite précompilé avec npm, sans compilation locale. La configuration npm locale est exclue de l’archive de sources.

### Sécurité

- Double authentification, codes de secours, journal des actions et chiffrement de la base de production.

## 0.1 — Premier pilote

### Ajouté

- Fiches de sites, équipements, suivi des piles, contrats, paiements et planning par intervenant.
- Photos par ligne de matériel, accès au guidage, clôture, archivage et impression des rapports.

### Sécurité

- Comptes individuels, accès du technicien limité à ses missions et séparation de la démonstration des données de l’entreprise.
