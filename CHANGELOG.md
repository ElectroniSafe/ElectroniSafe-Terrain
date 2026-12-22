# Journal des versions d’ElectroniSafe Terrain

Les versions 0.1 à 0.3 regroupent les évolutions du pilote privé. La version 0.4.0 est la première version publique.

## 0.8.0 — décembre 2026

### Avant de mettre à jour

- Faire une sauvegarde avec la version 0.7 **avant** d’installer la 0.8. La 0.8 n’ajoute aucune table : ses dossiers vont dans `extension_records`, et le réglage des rubriques de l’entreprise dans la table des paramètres. Sans `TERRAIN_SIMPLICITE`, l’interface, les routes et la base restent celles de la 0.7. Une base ouverte en 0.8 se rouvre en 0.7. Voir [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière).

### Ajouté

- [Espace personnalisable](docs/SIMPLICITE.md), désactivé par défaut. Il demande les trois options `TERRAIN_EXTENSIONS=1`, `TERRAIN_SUITE=1` et `TERRAIN_SIMPLICITE=1`, ou `--extensions --suite --simplicite`. Toute autre valeur que 0 ou 1 bloque le démarrage. Sans lui, ses fichiers ne sont ni servis, ni chargés, ni mis en cache sur les téléphones. Pour l’essayer sur des données fictives en mémoire : `node scripts/essai.js --simplicite`.
- **Personnalisation** : assistant de configuration avec les modèles de menu Essentiel, Équipe et Complet, rubriques selon l’activité, favoris, ordre des pages, accueil classique, conseils et thème clair, sombre ou selon l’appareil. Les choix d’affichage ne remplacent pas les droits du serveur.
- [Ma journée](docs/JOURNEE.md) pour le technicien : visites du jour, reprise de l’intervention, accès et consignes, chargement du matin, intervention guidée en six étapes, contrôles rapides confirmés, dictée locale sur chaque ligne et comparaison avant / après de deux photos.
- [Bureau du responsable](docs/BUREAU.md) : compteurs du jour, répartition des visites par glisser-déposer ou au doigt, préparation des factures et des commandes sans envoi, modèles d’installation, rentabilité par client avec signalement des coûts incomplets.
- [Espace client sur téléphone](docs/RELATION.md) : étiquette QR d’assistance révocable par site, avec connexion nominative obligatoire, confirmation du rendez-vous, demande de devis dans le suivi SAV, chronologie des rapports autorisés, prochaine maintenance et identité visuelle de l’entreprise.
- **Maintenances à proximité** : entre deux rendez-vous, le technicien autorisé cherche autour d’une visite terminée ou d’une commune les maintenances dues qui tiennent dans son temps libre, trajets, pauses, habilitations, pièces et engagements compris. Aucun GPS. Accès fermé par défaut, accordé par le responsable pour 1 à 365 jours, en proposition à valider ou en prise directe après accord du client.
- Corbeille de sept jours réservée aux brouillons de maintenance libres sans contrat, travaux ni dossier lié.

### Modifié

- Une demande de proximité reste valable jusqu’au début du créneau proposé, 24 heures au plus. L’heure d’arrivée est recalculée à la validation. Le technicien voit une demande expirée sans réponse.
- Les horaires de la recherche à proximité suivent le fuseau de l’entreprise, `TERRAIN_TZ` (`Europe/Paris` par défaut), et non celui du serveur.
- Sans le droit de voir tous les sites, la prise directe d’une visite proche devient une proposition à valider par le responsable.
- Les notices du responsable, du technicien et les questions fréquentes présentent l’espace personnalisable et son activation.

### Protection des données

- Le réglage des rubriques de l’entreprise n’expire pas et le portail client est éteint par défaut : une rubrique éteinte ne se rallume jamais seule.
- Portail QR éteint, le champ d’étiquette est ignoré à la connexion, comme en 0.7. Une étiquette fermée ouvre la session ordinaire du compte et le refus est journalisé, sans réponse qui permettrait de tester un mot de passe.
- Préférences personnelles 180 jours, modèles d’installation et étiquettes 365 jours, accès de proximité 1 à 365 jours, demandes purgées 24 heures après leur échéance. Le point de recherche n’est jamais enregistré. Durées dans le [registre des outils métier](docs/REGISTRE-EXTENSIONS.md).
- La dictée utilise le moteur français local de l’appareil : aucun audio conservé ni transmis par Terrain. Aucune géolocalisation des salariés, aucun nouveau prestataire.

## 0.7.0 — décembre 2026

### Avant de mettre à jour

- Faire une sauvegarde avec la version 0.6 **avant** d’installer la 0.7. La 0.7 n’ajoute aucune table : la suite métier enregistre ses dossiers dans la table `extension_records` de la 0.6. Sans `TERRAIN_SUITE`, l’interface, les routes et la base restent celles de la 0.6. Voir [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière).

### Ajouté

- [Suite métier](docs/SUITE.md), désactivée par défaut. Elle demande les deux options `TERRAIN_EXTENSIONS=1` et `TERRAIN_SUITE=1`, ou `--extensions --suite`. Toute autre valeur que 0 ou 1 bloque le démarrage. Sans elle, ses fichiers ne sont ni servis, ni chargés, ni mis en cache sur les téléphones. Pour l’essayer sur des données fictives en mémoire : `node scripts/essai.js --suite`.
- **Relation client** : accès nominatifs par site, avec rubriques et date limite choisies par le responsable, fil de discussion des demandes, propositions d’horaires qui gardent l’intervenant affecté, annonce de départ ou de retard, préférences d’avis du portail, évaluation d’un rapport et demande de rappel avec le droit Assistance.
- [Études et chantiers](docs/CHANTIERS.md) : prospects, études et implantation, dimensionnement du stockage et des liaisons, chiffrage par niveaux, chantier par phases, contributions de l’équipe, registre d’essais, réception et levée des réserves.
- [Contrats et organisation](docs/ENGAGEMENTS.md) : cadres de contrat, dépannage et assistance avec échéances, habilitations et permanences, remplacements, contrôle des départs, facturation par étapes, acomptes, relances préparées sans envoi et rapprochement d’un relevé de virements.
- [Parc et atelier](docs/PATRIMOINE.md) : dossier technique par site, procédures, dépôts, prêts, réparations, inventaires, traçabilité et retrait des lots rappelés.
- **Passations et contrôles** : transmission d’une visite entre techniciens, revue des droits et des accès, suivi des demandes d’exercice des droits, bilan des purges, contrôle des imports et des doublons.
- Tournée hors ligne avec la suite : brouillon chiffré sur le téléphone, comparaison avec le serveur avant synchronisation, procédures et plans chiffrés disponibles 24 heures au maximum.

### Modifié

- L’export d’un site par `node donnees.js exporter` comprend les comptes nominatifs du portail de son titulaire, sans secret d’authentification ni compte d’un autre client.
- Les notices du responsable, du technicien et les questions fréquentes présentent la suite métier et son activation. Le README et le guide d’installation indiquent comment l’activer.

### Protection des données

- Chaque dossier de la suite porte sa durée de conservation et s’efface automatiquement, même désactivée. Les durées figurent dans le [registre des outils métier](docs/REGISTRE-EXTENSIONS.md) et dans chaque guide.
- Prospects : extrait personnel et effacement par le responsable. Un refus de relance est gardé sous forme d’empreinte salée du courriel ou du téléphone, avec sa date, 1 095 jours, pour être respecté après la purge.
- Demandes d’exercice des droits : échéance d’un mois, prolongeable une fois de deux mois sur motif, alerte du responsable, aucune purge d’une demande ouverte, aucun justificatif d’identité conservé.
- Une tournée préparée avec la suite expire après 30 jours, brouillons non transmis compris. Synchroniser chaque jour.
- Aucune géolocalisation des salariés, aucun nouveau prestataire.

## 0.6.0 — décembre 2026

### Avant de mettre à jour

- Faire une sauvegarde avec la version 0.5 **avant** d’installer la 0.6. Les nouveaux outils sont désactivés par défaut : sans activation, la base reste celle de la 0.5. À la première activation, la 0.6 ajoute la table des dossiers métier. Les commandes de données de la 0.5 demandent alors l’option `--tables-inconnues`. Voir [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière).

### Ajouté

- Activation des outils de la 0.6 par `node server.js --extensions` ou par la variable `TERRAIN_EXTENSIONS=1`, entreprise par entreprise en hébergement. La désactivation masque les écrans sans effacer les dossiers encore valides, et les durées de conservation continuent de s’appliquer.
- [Pilotage et tournées](docs/PILOTAGE.md) : tableau de bord des retards, renouvellements, impayés, SAV urgents, ruptures et visites non facturées ; maintenance préventive ; recherche d’un intervenant pour une urgence ; regroupement des interventions d’un même secteur, simulé avant toute validation du responsable.
- [Carnet, plans et réception](docs/PARC.md) : carnet de santé par installation, étiquettes QR sans donnée confidentielle, plans par bâtiment et par étage avec repères et champ des caméras, procès-verbal de réception signé. Le responsable peut annuler un procès-verbal erroné avec un motif ; l’annulation est tracée et le procès-verbal annulé reste archivé.
- [Commerce et prévisions](docs/COMMERCE.md) : devis détaillés (matériel, main-d’œuvre, déplacement, remise, marge), passage de la demande au devis, à l’intervention et à la facture sans ressaisie, rentabilité par client, prévisionnel sur douze mois avec les montants échus et ce qui dépasse douze mois, révision des contrats, export comptable.
- [Logistique, flotte et missions](docs/LOGISTIQUE.md) : commandes fournisseurs et réceptions, garanties, traçabilité des lots, véhicules avec kilométrage saisi à la main, sous-traitants sur des comptes de mission temporaires.
- [Échanges locaux facultatifs](docs/ECHANGES.md) avec des services séparés, désactivés par défaut.
- L’export d’un site par `node donnees.js exporter` comprend les dossiers métier, les devis et les plans de niveaux de ce site.

### Modifié

- Les notices du responsable, du technicien et les questions fréquentes présentent les outils de la 0.6 et leur activation. Le README et le guide d’installation indiquent comment les activer.

### Protection des données

- Chaque nouveau dossier porte sa durée de conservation et s’efface automatiquement, même quand la politique générale est manuelle. Les durées sont listées dans le [registre des outils métier](docs/REGISTRE-EXTENSIONS.md).
- Aucune géolocalisation des salariés : le kilométrage des véhicules est saisi à la main.

## 0.5.0 — décembre 2026

### Avant de mettre à jour

- Arrêter le serveur et faire une sauvegarde avec la version 0.4 **avant** d’installer la 0.5. La 0.5 ajoute des tables à la base dès sa première ouverture. La 0.4 ne sait plus sauvegarder ni restaurer cette base. Voir [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière).

### Ajouté

- Menu **Outils métier**, sur ordinateur et sur téléphone, qui regroupe les nouveaux outils.
- [Facturation](docs/FACTURATION.md) : factures et avoirs numérotés, PDF archivés, partage dans l’espace client, suivi des règlements. Le type de client (professionnel ou particulier) est demandé à chaque facture.
- [Contrats et facturation](docs/GESTION.md) : échéances, renouvellements, devis, marge de suivi et relance de règlement.
- [Espace client](docs/ESPACE.md) : un lien temporaire par site pour consulter rendez-vous, rapports, contrats et documents, répondre aux créneaux et envoyer une demande.
- [Rappels par SMS](docs/SMS.md) : invitations, confirmations et rappels, désactivés par défaut, avec accord enregistré par le responsable et retrait possible par le client.
- [Stocks et chargement](docs/STOCKS.md) : dépôt, véhicules, chargement du jour et consommation à la clôture.
- [Planning sur plusieurs semaines](docs/TOURNEES.md) : répartition des maintenances entre plusieurs techniciens, avec simulation puis validation du responsable.
- [Service et missions](docs/EQUIPE.md) : pointage du départ, des pauses et du retour, et comptes limités aux dates d’une mission.
- [Contrôles et SAV](docs/CONTROLES.md), [plans des sites](docs/PLANS.md), [abonnements SIM](docs/ABONNEMENTS.md), [import de clients et sites](docs/IMPORTATION.md), [bibliothèques fournisseurs](docs/BIBLIOTHEQUE.md), [relevés fabricants](docs/FABRICANTS.md), [surconsommation](docs/SURCONSOMMATION.md) et [présentation des rapports](docs/MARQUE.md).
- Tournée hors ligne plus complète : chronomètre, pose et remplacement d’appareil, signature et clôture sans réseau, puis envoi au retour du réseau.
- Dictée de la conclusion, seulement si le téléphone sait reconnaître le français sans connexion. L’audio n’est ni envoyé ni conservé.
- Option `--tables-inconnues` des commandes de données pour sauvegarder ou convertir une base ouverte par une version plus récente.

### Modifié

- Les notices du responsable, du technicien et les questions fréquentes présentent les nouvelles fonctions. Les conditions d’abonnement (durées, mois offerts, essai) sont celles du portail et ne sont plus écrites dans Terrain.
- La version affichée dans les Paramètres est lue sur le serveur.
- Le lanceur Windows n’installe plus les outils de développement.

### Corrigé

- Espace client : après un changement de client sur un site, y compris avant cette version, le nouveau client ne voit plus les rapports ni les contrats de l’ancien.
- La conversion chiffrée (`donnees.js chiffrer`) recopie les accords SMS, les liens d’espace client et les tickets de tournée.
- Planning sur plusieurs semaines : les pièces des visites déjà affectées sont retirées du stock du véhicule avant de proposer d’autres visites.
- La relance de règlement d’un contrat part vers le courriel du client qui paie, celui du site ne servant qu’en repli.
- Un avoir reprend le logo de l’entreprise.
- Les comptes des missions temporaires comptent dans les places de la formule.
- Compatibilité Edge 86 (Windows Server 2022) du hors ligne et des styles de l’espace client.

### Protection des données

- Les pointages sont conservés 5 ans par défaut, réglables de 1 à 10 ans dans **Durées de conservation**, puis effacés automatiquement avec leurs traces de journal. [EQUIPE.md](docs/EQUIPE.md) précise finalité, base légale et information des salariés.
- Les SMS restent fermés tant que le prestataire, son pays et, hors Espace économique européen, la garantie de transfert ne sont pas déclarés. Le client reçoit le nom du prestataire, la durée des traces et ses droits.
- Seul le responsable enregistre un accord SMS : le détenteur d’un lien d’espace client n’est pas forcément le titulaire du mobile.
- Factures : texte de conditions conforme à l’article L441-9 proposé, et indemnité forfaitaire de recouvrement ajoutée aux seules factures des professionnels.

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
