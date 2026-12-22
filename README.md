# ElectroniSafe Terrain

**Français** · [English](README.en.md)

<p align="center">
  <a href="https://github.com/ElectroniSafe/ElectroniSafe-Terrain/releases/latest"><img alt="Version" src="https://img.shields.io/github/v/release/ElectroniSafe/ElectroniSafe-Terrain?label=version&color=0b7a3e"></a>
  <a href="LICENSE"><img alt="Licence AGPL-3.0" src="https://img.shields.io/badge/licence-AGPL--3.0-blue"></a>
  <a href="https://github.com/ElectroniSafe/ElectroniSafe-Terrain/actions/workflows/ci.yml"><img alt="Tests et contrôles" src="https://github.com/ElectroniSafe/ElectroniSafe-Terrain/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Node.js 24 ou plus récent" src="https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white">
  <a href="https://portail.electronisafe.cloud/terrain/essai"><img alt="Essai gratuit de 14 jours" src="https://img.shields.io/badge/essai%20gratuit-14%20jours-34d399"></a>
  <img alt="Logiciel conçu en France" src="https://img.shields.io/badge/logiciel-con%C3%A7u%20en%20France-002395">
</p>

<p align="center">
  <a href="https://terrain.electronisafe.cloud/">Site</a> ·
  <a href="https://portail.electronisafe.cloud/terrain/essai">Essai gratuit</a> ·
  <a href="https://youtu.be/95tMn4Yhw1M">Vidéo des nouveautés 0.8</a> ·
  <a href="docs/videos/ElectroniSafe-Terrain-installation.mp4">Installation (vidéo)</a> ·
  <a href="#questions-fréquentes">FAQ</a> ·
  <a href="https://github.com/ElectroniSafe/ElectroniSafe-Terrain/discussions">Discussions</a>
</p>

**ElectroniSafe Terrain est le logiciel de suivi des installations et des maintenances des installateurs d’alarme et de vidéosurveillance : de la tournée à la facture.** Le responsable organise depuis le bureau, chaque technicien retrouve sa journée sur son téléphone, et le client signe le rapport sur place. Logiciel libre (AGPL-3.0), conçu en France par [ElectroniSafe](https://electronisafe.cloud/).

<p align="center">
  <a href="https://youtu.be/95tMn4Yhw1M"><img alt="Regarder les nouveautés de la version 0.8 sur YouTube (1 min 55)" src="docs/videos/ElectroniSafe-Terrain-nouveautes-08.jpg" width="820"></a><br>
  <sub>▶ Nouveautés de la version 0.8 (1 min 55) · images réelles du logiciel sur des données fictives · <a href="https://youtu.be/_rHxN8TU9kA">présentation de la version 0.5</a></sub>
</p>

## Ce que fait Terrain

### Au bureau

- **Clients et sites** : une fiche par client qui paie, autant de sites que nécessaire, chacun avec ses contacts, son matériel, ses contrats et son historique.
- **Matériel installé** : catalogue de modèles, numéros de série et QR, emplacements, cartes SIM, dates des piles et des batteries.
- **Contrats** : échéances, visites prévues par an, maintenances créées automatiquement, renouvellements et relances de règlement.
- **Planning et tournées** : visites à affecter, contrôle des conflits de créneaux, tournées calculées en voiture sur des adresses réelles (services de l’IGN en France), planning sur plusieurs semaines.
- **Rapports** : comptes rendus figés à la clôture, PDF avec photos, signature du client, envoi par courriel.
- **Facturation** : factures et avoirs numérotés, PDF archivés, suivi des règlements.

![Tableau de bord du responsable, données de démonstration](docs/images/tableau-de-bord.jpg)

![Tournée d’une technicienne proposée sur la carte, données de démonstration](docs/images/planning-tournee.jpg)

### Sur le téléphone du technicien

Terrain s’ouvre dans le navigateur ou depuis l’icône de l’écran d’accueil (application web installable), sans magasin d’applications. Le technicien voit sa tournée, ouvre l’itinéraire dans Waze, Google Maps ou Plans, note chaque ligne de matériel, joint ses photos, scanne un numéro de série et fait signer le client. **Zone blanche ou sous-sol** : la tournée du jour est emportée hors connexion, chiffrée sur le téléphone ; chronomètre, travaux, signature et clôture se font sans réseau, et le rapport part au retour du réseau. Terrain ne collecte aucune localisation du technicien.

![Tournée du jour, visite, signature et tournée sans réseau sur téléphone](docs/images/telephone.png)

### Pour le client

Un **espace client** par site, ouvert par un lien temporaire : rendez-vous à confirmer, rapports, contrats et documents, demande d’assistance.

<p align="center"><img alt="Espace client sur téléphone : rendez-vous et rapports" src="docs/images/espace-client.png" width="560"></p>

## Nouveau dans la version 0.8

La 0.8 ajoute un **espace personnalisable désactivé par défaut** : sans activation, Terrain se comporte comme la 0.7, avec la même base, les mêmes écrans et les mêmes routes. Pour l’ouvrir, il faut les trois options `TERRAIN_EXTENSIONS=1`, `TERRAIN_SUITE=1` et `TERRAIN_SIMPLICITE=1`, ou `node server.js --extensions --suite --simplicite`. Pour l’essayer sur des données fictives en mémoire, lancer `node scripts/essai.js --simplicite`. Guide complet : [Espace personnalisable](docs/SIMPLICITE.md).

- **Ma journée** pour le technicien : visites du jour, reprise, consignes, chargement du matin, intervention guidée, dictée locale et comparaison de photos. Voir [Ma journée](docs/JOURNEE.md).
- **Bureau du responsable** : compteurs du jour, répartition des visites, factures et commandes à préparer, modèles d’installation, rentabilité par client. Voir [Bureau](docs/BUREAU.md).
- **Espace client sur téléphone** : étiquette QR d’assistance par site, avec connexion nominative, confirmation du rendez-vous et demande de devis. Voir [Espace client](docs/RELATION.md).
- **Maintenances à proximité** : une maintenance due qui tient dans le temps libre du technicien, sans GPS, proposée au responsable ou prise après accord du client.
- **Personnalisation** : menus Essentiel, Équipe ou Complet, favoris, ordre des pages et thème clair ou sombre.

## Nouveau dans la version 0.7

La 0.7 ajoute une **suite métier désactivée par défaut** : sans activation, Terrain se comporte comme la 0.6, avec la même base, les mêmes écrans et les mêmes routes. Pour l’ouvrir, il faut les deux options `TERRAIN_EXTENSIONS=1` et `TERRAIN_SUITE=1`, ou `node server.js --extensions --suite`. Pour l’essayer sur des données fictives en mémoire, lancer `node scripts/essai.js --suite` : les saisies disparaissent à la fermeture. Guide complet : [Suite métier](docs/SUITE.md).

- **Relation client** : accès nominatifs par site pour les clients, fil des demandes, propositions d’horaires, annonce de départ ou de retard, avis sur les rapports.
- **[Études et chantiers](docs/CHANTIERS.md)** : du prospect à l’étude, au dimensionnement, au devis par niveaux, au chantier par phases, aux essais et à la réception avec levée des réserves.
- **[Contrats et organisation](docs/ENGAGEMENTS.md)** : contrats cadres, dépannage et assistance avec échéances, habilitations, permanences, remplacements, facturation par étapes et relances préparées sans envoi.
- **[Parc et atelier](docs/PATRIMOINE.md)** : dossier technique, procédures, dépôts, prêts, réparations, inventaires et lots rappelés.
- **Passations et contrôles** : transmission d’une visite, revue des accès, suivi des demandes de droits des personnes, bilan des purges, contrôle des imports et des doublons.

Chaque dossier a sa durée de conservation et s’efface automatiquement : voir le [registre des outils métier](docs/REGISTRE-EXTENSIONS.md). Aucune géolocalisation des salariés.

## Nouveau dans la version 0.6

La 0.6 ajoute des outils métier **désactivés par défaut** : sans activation, Terrain se comporte comme la 0.5. Pour les ouvrir, lancer `node server.js --extensions` ou définir `TERRAIN_EXTENSIONS=1` dans l’environnement du service. Pour les essayer sur des données fictives en mémoire, lancer `node scripts/essai.js` (ou **Essai-06.cmd** sous Windows) : les saisies disparaissent à la fermeture.

- **[Pilotage et tournées](docs/PILOTAGE.md)** : retards, renouvellements, impayés, dépannages urgents, achats à prévoir et visites non facturées réunis sur un tableau ; insertion d’un dépannage et regroupement des visites d’un secteur, comparés avant toute validation du responsable.
- **[Carnet, plans et réception](docs/PARC.md)** : carnet de santé par installation, étiquettes QR sans donnée confidentielle, plans par bâtiment et par étage, procès-verbal de réception signé, que le responsable peut annuler avec un motif.
- **[Commerce et prévisions](docs/COMMERCE.md)** : devis détaillés, de la demande au devis, à l’intervention puis à la facture sans ressaisie, rentabilité par client, prévisionnel sur douze mois, révision des contrats, export comptable.
- **[Logistique, flotte et missions](docs/LOGISTIQUE.md)** : commandes fournisseurs et réceptions, garanties, suivi des lots, véhicules avec kilométrage saisi à la main, sous-traitants sur des comptes de mission temporaires.
- **[Échanges locaux](docs/ECHANGES.md)** facultatifs avec des services séparés, désactivés par défaut.

Chaque nouveau dossier a sa durée de conservation et s’efface automatiquement : voir le [registre des outils métier](docs/REGISTRE-EXTENSIONS.md). Désactiver les outils masque les écrans sans effacer les dossiers encore valides. Aucune géolocalisation des salariés.

## Nouveau dans la version 0.5

- **Facturation** : factures et avoirs numérotés, partage dans l’espace client, suivi des règlements.
- **Espace client** par site, avec un lien temporaire.
- **Stocks** du dépôt et des véhicules, chargement du jour préparé à partir des visites.
- **Planning sur plusieurs semaines** : répartition des maintenances entre techniciens, simulation puis validation du responsable.
- **Contrôles et SAV**, plans des sites, abonnements SIM, import de clients et de sites, bibliothèques fournisseurs.
- **Visite complète sans réseau** : pose et remplacement d’appareil, chronomètre, signature et clôture hors ligne.
- **Service et missions** : pointage du départ, des pauses et du retour, comptes limités aux dates d’une mission.

![Facturation, chargement du véhicule, contrôles et SAV](docs/images/outils-05.png)

Le détail est dans le [journal des versions](CHANGELOG.md).

## En ligne ou installé chez vous

Le même logiciel existe en deux formes, avec les mêmes fonctions.

|                                 | Hébergé par ElectroniSafe                                                                                                                            | Version libre, installée chez vous                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Mise en route                   | espace créé automatiquement en quelques minutes                                                                                                      | installation sur votre serveur (Windows, Linux ou macOS, Node.js 24 ou plus)                   |
| Prix                            | abonnement par entreprise, pas par technicien ([tarifs](https://terrain.electronisafe.cloud/#tarifs)), essai gratuit de 14 jours sans carte bancaire | gratuit, sans abonnement, sans limite d’utilisateurs                                           |
| Données                         | hébergées dans l’Union européenne, une base chiffrée et un service séparés par entreprise                                                            | sur votre serveur                                                                              |
| Sauvegardes et mises à jour     | chaque nuit, comprises                                                                                                                               | à votre charge                                                                                 |
| Accès des téléphones (HTTPS)    | prêt                                                                                                                                                 | nom de domaine, certificat et proxy à mettre en place                                          |
| Envoi des rapports par courriel | déjà configuré                                                                                                                                       | votre relais SMTP                                                                              |
| Rappels par SMS                 | pas encore proposés                                                                                                                                  | possibles avec votre propre prestataire SMS ([guide](docs/SMS.md))                             |
| Export complet des données      | à tout moment, archive chiffrée                                                                                                                      | à tout moment, archive chiffrée                                                                |
| Assistance                      | équipe ElectroniSafe                                                                                                                                 | communauté ([Discussions](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/discussions)) |

## Installation rapide (version libre)

**Windows** : installer [Node.js](https://nodejs.org/) 24 ou plus récent, télécharger la [dernière version](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/releases/latest), extraire l’archive, puis double-cliquer sur **Demo.cmd** pour la démonstration ou sur **Demarrer.cmd** pour votre propre espace. Les modules s’installent seuls au premier lancement. Pas à pas en vidéo : [installation sur Windows (4 min)](docs/videos/ElectroniSafe-Terrain-installation.mp4).

**Linux ou macOS** :

```sh
npm ci --include=optional --ignore-scripts
node server.js --demo   # démonstration sur http://127.0.0.1:4318
node server.js          # votre espace sur http://127.0.0.1:4317
```

La démonstration contient des exemples fictifs : n’y saisissez jamais de données réelles. Pour l’ouverture de votre espace, l’accès des téléphones en HTTPS, la sécurité, les sauvegardes et les mises à jour, suivez le [guide d’installation complet](docs/INSTALLATION.md).

## Questions fréquentes

**À qui s’adresse Terrain ?**
Aux entreprises qui installent et entretiennent des alarmes et de la vidéosurveillance, du responsable seul à l’équipe de plusieurs techniciens. Une installation de Terrain correspond à une entreprise.

**Faut-il installer une application sur les téléphones ?**
Non. Terrain s’ouvre dans le navigateur du téléphone et peut être ajouté à l’écran d’accueil. Voir le [guide mobile](docs/MOBILE.md).

**Que se passe-t-il sans réseau chez le client ?**
La tournée du jour est préparée à l’avance et chiffrée sur le téléphone. La visite se fait jusqu’à la signature et la clôture ; les clôtures confirmées sont envoyées au retour du réseau.

**Mes techniciens sont-ils géolocalisés ?**
Non. Le bouton d’itinéraire ouvre simplement l’application de navigation du téléphone avec l’adresse du site. Terrain ne collecte aucune localisation.

**Où sont mes données, et puis-je les récupérer ?**
Version hébergée : dans l’Union européenne, dans une base chiffrée propre à votre entreprise ; le contrat de sous-traitance est fourni à l’ouverture de l’espace. Version libre : sur votre serveur. Dans les deux cas, le responsable peut [exporter toutes les données](docs/EXPORT.md) dans une archive chiffrée, abonnement ou pas.

**Quelles données partent vers des services extérieurs ?**
En France, seules des adresses et des coordonnées sont envoyées aux services de l’IGN pour placer les sites et calculer les trajets, jamais un nom ni un rapport. Le détail est dans le guide des [données transmises](docs/DONNEES.md).

**Terrain fonctionne-t-il hors de France ?**
Le logiciel oui, mais le positionnement des adresses et le calcul des trajets sans clé reposent sur l’IGN, en France. Ailleurs, les [services cartographiques](docs/TOURNEES.md) se configurent sur le serveur.

**Les rappels par SMS sont-ils disponibles ?**
Dans la version libre, les invitations et rappels par SMS fonctionnent avec un prestataire que vous déclarez ([guide SMS](docs/SMS.md)). Ils ne sont pas encore proposés dans la version hébergée.

**Terrain remplace-t-il un logiciel de comptabilité ?**
Non. Il produit des factures et des avoirs en PDF et suit les règlements. La comptabilité et les transmissions électroniques réglementées ne sont pas incluses.

**Comment passer de la version 0.7 à la 0.8 ?**
Faire une sauvegarde avec la 0.7 **avant** d’installer la 0.8. La 0.8 n’ajoute aucune table et, sans `TERRAIN_SIMPLICITE`, garde l’interface et les routes de la 0.7. Voir [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière).

**Comment passer de la version 0.6 à la 0.7 ?**
Faire une sauvegarde avec la 0.6 **avant** d’installer la 0.7. La 0.7 n’ajoute aucune table et, sans `TERRAIN_SUITE`, garde la base de la 0.6. Voir [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière).

**Comment passer de la version 0.5 à la 0.6 ?**
Faire une sauvegarde avec la 0.5 **avant** d’installer la 0.6. Sans activation des outils métier, la base reste celle de la 0.5. Voir [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière).

**Comment passer de la version 0.4 à la 0.5 ?**
Arrêter le serveur et faire une sauvegarde avec la 0.4 **avant** d’installer la 0.5, puis suivre [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière).

## Documentation

- [Guide d’installation complet](docs/INSTALLATION.md) : démonstration, premier compte, téléphones en HTTPS, sécurité, sauvegardes, RGPD.
- [Guides par fonction](docs/README.md) : matériel, contrats, tournées, rapports, facturation, stocks, espace client, SMS, etc.
- Dans le logiciel, le menu **Aide & support** ouvre les notices du responsable et du technicien.

## Contribuer, sécurité, licence

- Questions et idées : [Discussions](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/discussions). Anomalies : [tickets](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/issues/new/choose), avec des données fictives uniquement.
- Contribuer au code ou aux guides : [CONTRIBUTING.md](CONTRIBUTING.md) et [code de conduite](CODE_OF_CONDUCT.md).
- Faille de sécurité : jamais en public, écrire à [security@electronisafe.fr](mailto:security@electronisafe.fr) ([procédure](SECURITY.md)).
- Code sous [GNU AGPL-3.0-only](LICENSE). Le nom et le logo « ElectroniSafe Terrain » restent la propriété d’ElectroniSafe et ne sont pas couverts par la licence du code ; crédits graphiques dans le [guide d’installation](docs/INSTALLATION.md#développement-et-distribution).

ElectroniSafe SAS · La Bâthie (Savoie), France · [electronisafe.cloud](https://electronisafe.cloud/)
