# ElectroniSafe Terrain · Édition libre

[![Tests et contrôles](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/actions/workflows/ci.yml)

ElectroniSafe Terrain est un logiciel conçu en France pour gérer les interventions d’alarme et de vidéosurveillance. Une installation correspond à une entreprise. Le responsable planifie les visites. Chaque technicien retrouve ses missions et publie ses comptes rendus depuis son navigateur.

**Version 0.5.0.** [Télécharger](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/releases/latest). L’édition libre fonctionne sans compte éditeur ni abonnement. Les dossiers sont conservés sur le serveur de l’installateur. En France, les services de l’IGN assurent le positionnement et le calcul des trajets sans clé. Avant de saisir des adresses, consultez les [données transmises](docs/DONNEES.md).

[Guides](docs/README.md) · [Nouveautés](CHANGELOG.md) · [Contribuer](CONTRIBUTING.md) · [Signaler une faille en privé](SECURITY.md)

![Tableau de bord avec des données de démonstration](docs/images/apercu.png)

## En vidéo

| Présentation 0.5 (3 min)                                                                                                                          | Installation sur Windows (4 min)                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Présentation d’ElectroniSafe Terrain](docs/videos/ElectroniSafe-Terrain-presentation.jpg)](docs/videos/ElectroniSafe-Terrain-presentation.mp4) | [![Installer ElectroniSafe Terrain sur Windows](docs/videos/ElectroniSafe-Terrain-installation.jpg)](docs/videos/ElectroniSafe-Terrain-installation.mp4) |

Images réelles du logiciel sur des données fictives. L’installation a été filmée sur un Windows Server 2022 neuf : quelques passages coupés, attentes accélérées.

## Trouver les nouvelles fonctions

Depuis **Planning → Plusieurs semaines**, comparer les propositions avant de valider les affectations. Le menu **Outils métier** regroupe les stocks, les contrôles et le SAV, les abonnements SIM, les plans, les imports, les contrats, la [facturation](docs/FACTURATION.md), les [SMS](docs/SMS.md) et les accès clients. Depuis **Catalogue**, le responsable peut importer des [bibliothèques de produits](docs/BIBLIOTHEQUE.md), activer chaque référence et fournir une fiche aux techniciens. La vue **Piles & batteries** aide à [repérer les remplacements précoces](docs/SURCONSOMMATION.md). Sur téléphone, ouvrir **Plus → Outils métier**. Les [guides par fonction](docs/README.md) décrivent les réglages et les limites.

## Essayer en cinq minutes

Prérequis de cette version sur Windows, Linux ou macOS · [Node.js](https://nodejs.org/) 24 ou plus récent (essayé avec la 26), npm et navigateur moderne. Les lanceurs Windows installent les modules nécessaires au premier démarrage. Sur Linux ou macOS, lancer `npm ci --include=optional --ignore-scripts` dans le dossier avant de démarrer. Les modules sont verrouillés dans package-lock.json. Conserver l’option --ignore-scripts pour utiliser le pilote SQLite précompilé fourni dans le paquet. Certaines versions de npm tentent sinon de le recompiler sur le poste. Prévoir Internet pour cette installation. La démo utilise le module intégré [node:sqlite](https://nodejs.org/download/release/v24.12.0/docs/api/sqlite.html), susceptible d’afficher un avertissement. La création d’une base de production chiffrée exige le pilote de chiffrement fourni en dépendance optionnelle. Aucun repli automatique en clair.

**Mise à jour de la version 0.4** — Avant d’installer la 0.5, arrêter le serveur et faire une sauvegarde avec la version 0.4 encore installée. Une base ouverte par la 0.5 reçoit de nouvelles tables que la 0.4 ne sait pas sauvegarder ni restaurer. Suivre [Mettre à jour et revenir en arrière](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière). Pour activer les SMS, déclarer aussi le prestataire et son pays ([guide SMS](docs/SMS.md)).

**Mise à jour de la version 0.2** — Synchronisez les tournées, sauvegardez l’instance et suivez le [guide du catalogue, des cartes SIM et des consommations](docs/MATERIEL.md). Les configurations d’alimentation s’appliquent aux futurs ajouts. Aucune quantité ne sera inventée pour les anciens rapports.

**Vous venez de la version 0.1 ?** Arrêter l’ancien service et sauvegarder d’abord le répertoire de données complet. Suivre la [procédure de migration](docs/DONNEES.md). Le nouveau modèle crée un client titulaire pour chaque site existant sans fusion automatique des fiches.

**Sous Windows, pas à pas.** Installer Node.js avec les choix proposés par défaut. Sur un Windows Server neuf, l’Edge d’origine affiche mal le site nodejs.org : le mettre d’abord à jour depuis le menu **…** → **Aide et commentaires** → **À propos de Microsoft Edge**. Terrain lui-même s’ouvre aussi avec cet Edge d’origine. Sur GitHub, choisir **Code → Download ZIP**. Faire un clic droit sur l’archive téléchargée puis **Extraire tout…**. Dans la fenêtre, remplacer la destination proposée par `C:\` puis cliquer sur **Extraire** : on obtient un seul dossier `C:\ElectroniSafe-Terrain-main`. Avec la destination proposée par défaut, Windows crée deux dossiers imbriqués du même nom : les lanceurs fonctionnent aussi, ouvrir alors le second. L’Explorateur masque souvent les extensions : **Demo.cmd** apparaît sous le nom **Demo** et **Demarrer.cmd** sous le nom **Demarrer**.

Au premier double-clic sur un lanceur, Windows peut afficher « L’éditeur n’a pas pu être vérifié. Voulez-vous vraiment exécuter ce logiciel ? », car le fichier vient d’Internet. Vérifier que le nom indiqué est bien `Demo.cmd` ou `Demarrer.cmd` dans le dossier extrait, puis cliquer sur **Exécuter**. L’installation des modules se fait ensuite seule, dans une fenêtre intitulée « ElectroniSafe Terrain - installation ».

![Avertissement de sécurité de Windows au lancement de Demo.cmd : cliquer sur Exécuter](docs/images/windows-avertissement.png)

1. Extraire entièrement l’archive. Sous Windows, double-cliquer sur **Demo.cmd**. Ailleurs, ouvrir un terminal dans ce dossier et lancer `node server.js --demo`. Garder la fenêtre ouverte. L’adresse de démonstration est [127.0.0.1 sur le port 4318](http://127.0.0.1:4318).
2. Explorer le tableau de bord. Cliquer sur un repère de la carte, une intervention ou une alerte pour ouvrir la fiche. Les graphiques montrent les volumes des sept derniers jours, des sept prochains jours ou, pour les contrats, une mesure tous les 30 jours sur six mois.
3. Choisir **Mode démo**, puis le profil technique affecté à la visite en cours du Garage du Lac. Sur un petit écran, toucher les initiales en haut à droite. Ouvrir la visite du Garage du Lac, déjà en cours. Déplier un équipement, saisir une action, joindre une image de test et cocher le remplacement des piles si nécessaire.
4. Écrire une conclusion et choisir **Dans 1 an** pour la prochaine maintenance. Enregistrer pour reprendre plus tard ou cliquer sur **Signer** pour essayer la validation avec un tracé fictif. La clôture est aussi possible sans signature. Utiliser **Télécharger le PDF**. Le rapport comprend les photos jointes. Vérifier le fichier et le destinataire avant la remise.
5. Revenir au profil administrateur. Vérifier la dernière date des piles dans Équipements et retrouver la visite dans Rapports. Ouvrir **Interventions → À affecter**. La nouvelle maintenance attend le choix d’un intervenant et d’un créneau. Pour arrêter le serveur, utiliser Ctrl+C.

Les exemples locaux sont fictifs, les positions de démonstration sont approximatives et les dates sont calculées au premier lancement. L’instance de démonstration autorise le changement libre de profil. **Ne jamais y saisir de données réelles ni la partager sur le réseau.** Pour recommencer avec de nouveaux exemples, lancer le mode démo avec un répertoire `TERRAIN_DATA_DIR` neuf.

## Ouvrir son propre espace

Sous Windows, double-cliquer sur **Demarrer.cmd**. Sur les autres plateformes, exécuter `node server.js` depuis ce dossier. Ouvrir [l’espace vierge sur le port 4317](http://127.0.0.1:4317). La première configuration est réservée à l’accès local, avant exposition à travers un proxy. Créer immédiatement le compte du responsable avec une adresse valide et un mot de passe unique. Il n’existe aucun mot de passe prédéfini. Sauvegarder la clé de stockage séparément. Activer ensuite la [double authentification](docs/SECURITE.md) du responsable.

## Fonctions

- **Techniciens** — créer les comptes individuels. Gérer les [profils et les droits des techniciens](docs/SECURITE.md) dans **Paramètres** ou depuis chaque fiche. Les comptes existants conservent leurs accès lors de la mise à jour. Transmettre les identifiants par un canal protégé. Chaque utilisateur peut changer son mot de passe depuis son profil. Le responsable peut réinitialiser celui d’un technicien. Avant un départ, remettre les maintenances non commencées dans **À affecter** ou les confier à un autre intervenant. Réattribuer ou terminer les autres tâches ouvertes, puis désactiver le compte.
- **Clients & sites** — une fiche de facturation par client et autant de sites que nécessaire. À la création, choisir un titulaire existant ou en créer un avec le premier site. Depuis le client, choisir **Ajouter un site**. Chaque lieu conserve ses propres contacts, ses équipements, ses contrats et son historique. Le responsable peut renseigner deux [durées prévisionnelles en minutes](docs/TEMPS.md) par site, une pour la maintenance et une pour l’installation. Voir **Régie des Bauges** dans la démo. Pour rattacher une ancienne fiche à un autre titulaire, modifier son site, vérifier le propriétaire puis retirer le compte vide s’il est inutile. Ne jamais saisir de codes ou de mots de passe dans ces champs.
- **Catalogue** — le responsable définit les modèles, photos, références, quantités et durées prévues des piles et batteries. Les réglages repris sur un exemplaire restent ajustables.
- **Équipements** — choix du modèle, QR ou numéro de série, emplacement, deux SIM facultatives, installation et dates des piles et batteries. Dans la visite, le bouton **Remplacer** prépare le changement d’un appareil en panne. La clôture archive l’ancien matériel et ses références.
- **Piles & batteries** — consommations réelles des interventions clôturées, détail par type et référence, consultation par site et par appareil, seuils de remplacement à vérifier et export CSV. Voir [le guide du matériel](docs/MATERIEL.md).
- **Contrats** — dates, montant, paiement, visites prévues par an et prestations. Cocher **Prévoir automatiquement les maintenances**, saisir la première échéance et l’heure indicative, vérifier la durée et les dates proposées. Le contrat crée des [maintenances à affecter](docs/TEMPS.md) sans réserver de créneau. Une alerte signale les échéances sous 30 jours et les montants à encaisser. Pour renouveler, créer un nouveau contrat avec sa propre référence et ses nouvelles dates.
- **Planning** — le responsable retrouve les maintenances en attente dans **Interventions → À affecter**. Il peut les attribuer individuellement ou [préparer une tournée](docs/TOURNEES.md). Après le choix du technicien, du jour et de l’heure, le serveur vérifie les conflits de créneaux. Le rendez-vous apparaît alors dans le planning du technicien. Pour une visite ponctuelle, choisir un contrat valide ou sélectionner « Hors contrat · à la demande ».
- **Tournées sur adresses réelles** — vérifier la précision du repère sur la fiche du site. Le responsable compare les visites et les temps de trajet en voiture, puis valide la proposition pour le technicien choisi. En cas de panne, les estimations sont signalées sur la carte. Les [services hors de France](docs/TOURNEES.md) se configurent sur le serveur.
- **Interventions** — démarrer le jour de la visite. Le serveur arrondit le temps total hors pauses à la minute entamée et applique le [tarif horaire HT](docs/TEMPS.md) au prorata des minutes facturables. Un tarif nul correspond au forfait. La date de l’intervention sert de date aux changements de piles et de batteries. Sélectionner les références individuellement ou pour tous les appareils configurés puis ajuster les quantités. Corriger le rendez-vous avant clôture si l’intervention a été décalée. Ajouter au besoin un matériel, saisir le détail par ligne et enregistrer. L’enregistrement est manuel. Les photos sont redimensionnées et réencodées sur le téléphone. Limites de six photos par ligne, 2 Mio par JPEG, 15 Mio par envoi JSON. Enregistrer en plusieurs fois si nécessaire.
- **Rapports** — la clôture fige les lignes, les photos, le site et le nom de l’intervenant. Les consignes internes n’apparaissent pas dans la copie destinée au client. Les rapports archivés sont en lecture seule. La signature tactile, obligatoire selon le profil, la génération du PDF et l’envoi manuel par SMTP sont détaillés dans le [guide des rapports](docs/RAPPORTS.md).
- **Aide** — le menu **Aide & support** ouvre les notices d’utilisation illustrées, en ligne et en PDF : guide du responsable (réservé à ce compte), guide du technicien et questions fréquentes. Voir [Notices d’utilisation](docs/NOTICES.md).

La démonstration utilise un plan local et des durées de route estimées. Sur cet exemple, cinq des sept visites sont proposées. Le responsable peut ajuster la sélection avant validation.

![Proposition de cinq visites en démonstration, carte et durées](docs/images/tournee.png)

## Donner accès aux téléphones de l’équipe

Le mode local se limite au poste qui exécute le service. Un téléphone doit joindre **le même serveur en HTTPS**. L’adresse 127.0.0.1 saisie sur le téléphone désigne le téléphone lui-même. Prévoir un hébergement maîtrisé ou un accès privé par VPN, un nom de domaine, un certificat valide, un serveur maintenu et des sauvegardes testées.

1. Initialiser localement l’espace vierge dans le répertoire de données qui sera utilisé en exploitation. Arrêter le processus. Conserver les données sur un volume chiffré, hors de l’arborescence publiée. Régler le serveur et les appareils sur le même fuseau horaire.
2. Relancer le service avec `node server.js` sous un compte dédié. Les lanceurs Windows sont réservés au mode local. Exemple PowerShell pour un domaine à remplacer et une base déjà initialisée dans le dossier indiqué.

```powershell
$env:PUBLIC_ORIGIN = "https://terrain.exemple.fr"
$env:TERRAIN_DATA_DIR = "D:\DonneesProtegees\Terrain"
$env:TZ = "Europe/Paris"
node server.js
```

3. Placer un proxy HTTPS devant le port local 4317. Garder le port applicatif inaccessible depuis Internet. Le proxy doit préserver Host, Origin et les cookies sécurisés. Installé sur la même machine, il doit aussi écrire l’adresse du visiteur dans `X-Forwarded-For`, ce que Caddy fait par défaut. Les limites de tentatives de connexion par adresse en dépendent. Exemple de configuration [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) à adapter au domaine et au réseau.

```text
terrain.exemple.fr {
    respond /api/sante 404
    reverse_proxy 127.0.0.1:4317
}
```

4. Sur le téléphone, ouvrir le domaine HTTPS, se connecter et vérifier la tournée. Suivre la [fiche d’essai Android et iPhone](docs/ESSAI-TELEPHONE.md). La liste s’actualise au retour au premier plan et toutes les 45 secondes hors saisie. Dans la visite, ouvrir **Itinéraire** ou **Waze** pour transmettre la destination à l’application de navigation. En production, Terrain géocode les sites français et calcule les [tournées en voiture](docs/TOURNEES.md) avec l’IGN. Consulter les [données transmises](docs/DONNEES.md) avant de renseigner des adresses.
5. Avant le pilote, tester sur les téléphones concernés la prise de vue, la récupération après coupure et l’impression. Consulter le [guide mobile](docs/MOBILE.md) pour installer la PWA, scanner une étiquette et préparer la tournée hors ligne chiffrée. Le technicien peut ajouter et remplacer du matériel, utiliser le chronomètre, vérifier les travaux et signer sur le téléphone. Les brouillons restent sur l’appareil jusqu’à une demande d’envoi. Les clôtures confirmées sont synchronisées au retour du réseau lorsque la tournée est déverrouillée. Le serveur vérifie la version et les droits avant de produire le rapport. Aucune localisation du technicien n’est collectée par Terrain.

## Sécurité, sauvegardes et RGPD

Le responsable peut [exporter toutes les données de l’entreprise](docs/EXPORT.md) depuis les paramètres avec une phrase de chiffrement, même en cas de suspension.

**Conservation des données.** Une installation neuve active l’effacement automatique avec un préavis de 30 jours. Sur une base existante sans activation antérieure, le responsable peut activer l’effacement ou indiquer son motif de refus. Vérifier la liste des échéances sur le tableau de bord.

Lire le [guide des données](docs/DONNEES.md) pour les commandes d’administration hors ligne, l’export ciblé, l’effacement d’un dossier et la restauration. Les nouveaux clichés des bases sur disque sont externalisés. Les nouvelles bases de production et leurs fichiers photo sont chiffrés. Une ancienne base conserve son mode de stockage jusqu’à conversion. Sécuriser le volume, les appareils et les sauvegardes. Définir les droits, les notices et les durées, vérifier les habilitations, tester la restauration et organiser une revue de sécurité avant toute ouverture externe. Activer la double authentification du responsable et contrôler le [journal des actions](docs/SECURITE.md). Voir le [guide de sécurité de la CNIL](https://www.cnil.fr/fr/guide-de-la-securite-des-donnees-personnelles).

Cette version s’adresse à une petite équipe. Elle charge en mémoire la liste des dossiers autorisés, puis récupère les photographies à la demande. Elle produit des factures et avoirs PDF. Les transmissions électroniques réglementées, la comptabilité et la sauvegarde planifiée ne sont pas incluses. Aucune certification de conformité n’est revendiquée.

**Même logiciel en hébergement et chez vous.** Terrain Libre inclut les comptes techniciens sans plafond et l’envoi automatique des rapports avec un relais SMTP. Le responsable doit autoriser l’envoi site par site. La [licence de services](docs/LICENCE-PRO.md) concerne uniquement la cartographie européenne hébergée par ElectroniSafe, encore en préparation.

## Développement et distribution

- Lancer les tests avec `node --test`. Ils utilisent des bases séparées et des secrets éphémères. Le code du serveur se trouve dans `server.js` et `lib/`. L’interface de navigateur fonctionne directement depuis `public/` sans outil de compilation.
- Seul ce dossier constitue l’édition libre. Conserver le portail commercial, les bases, exports, sauvegardes et configurations privées ailleurs. Examiner chaque fichier avant toute diffusion, y compris les ressources visuelles et leurs droits.
- Le code applicatif est fourni sous [GNU AGPL-3.0-only](LICENSE). Le lien **Paramètres → Code source** propose l’archive locale `/source.tar.gz` construite à partir de la liste de fichiers de `lib/source.js`. Maintenir cette liste lors des modifications et redémarrer le service après une mise à jour. N’insérer aucun secret dans le code ou les fichiers distribués.
- Crédits graphiques · [Manrope](licenses/LICENSE-Manrope.txt), [Lucide](licenses/LICENSE-Lucide.txt), [ZXing JS](public/vendor/LICENSE-Scanner.txt), [plan de démonstration IGN](docs/CARTE.md). Le pictogramme IA et la palette proviennent du [site ElectroniSafe](https://electronisafe.cloud/). Les droits sur le nom et le logo restent distincts de la licence du code. Pour une redistribution sous une autre identité, remplacer `public/logo.png` et adapter les mentions de marque.

Le logiciel est fourni sans garantie, dans les limites prévues par la licence.
