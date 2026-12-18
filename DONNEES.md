# ElectroniSafe Terrain · Données et maintenance locale

La base de production se trouve par défaut dans `data/terrain.sqlite` et la démonstration dans `data/demo.sqlite`. Le serveur et les commandes ci-dessous utilisent la variable `TERRAIN_DATA_DIR` si elle est définie. Les nouvelles photographies sont stockées dans un dossier adjacent portant le nom complet de la base suivi de `.photos`. Par exemple `terrain.sqlite.photos`. Les clichés historiques intégrés à SQLite restent lisibles. SQLite peut également ouvrir des fichiers auxiliaires `-wal` et `-shm`.

**Les nouvelles bases de production sont chiffrées par le lanceur. La démo standard et les exports de site restent en clair. Les bases historiques restent en clair jusqu’à conversion.** Utiliser un volume chiffré, des droits d’accès réservés au compte de service et à l’administrateur habilité, et un emplacement protégé hors du dépôt. Sous Windows, vérifier les autorisations NTFS du répertoire. Ne placer aucune donnée d’exploitation dans `public/`, dans un fichier de code ou dans un dépôt Git. Ne consigner ni code de centrale, ni mot de passe, ni clé privée dans une fiche ou une photo.

## Clés et migration depuis la version 0.1

Le serveur de production utilise [SQLite3 Multiple Ciphers](https://github.com/m4heshd/better-sqlite3-multiple-ciphers) pour la base et AES-256-GCM pour les fichiers photo avec une clé dérivée distincte. Les bases de démonstration et les bases historiques non converties utilisent SQLite natif. Le statut apparaît dans **Paramètres**.

Par défaut, la première création de production enregistre une clé de stockage aléatoire sous `%LOCALAPPDATA%\ElectroniSafe\Terrain\stockage.key` ou `$XDG_STATE_HOME/ElectroniSafe/Terrain/stockage.key`. À défaut, le répertoire d’état est `~/.local/state`. Pour définir un chemin personnalisé, régler `TERRAIN_DB_KEY_FILE` sur un fichier .key externe au code. Cette clé et celle du [second facteur](SECURITE.md) sont indépendantes. Les mettre en sécurité séparément de la base et documenter leur restauration. La perte d’une clé de stockage rend les données chiffrées inaccessibles. L’accès aux clés dépend du compte de service et des permissions du système.

1. Arrêter l’ancienne application et conserver une copie protégée du dossier de données entier, fichiers auxiliaires compris. Travailler sur une copie. Installer le logiciel dans un dossier neuf, exécuter `npm ci --include=optional --ignore-scripts` et définir `TERRAIN_DATA_DIR` sur la copie des données à convertir.
2. Exécuter `node donnees.js chiffrer "D:\Coffre\nouvelle-instance"`. Le dossier cible doit être neuf. La commande recopie vers une base chiffrée, extrait les anciennes photos, retire les sessions et vérifie l’empreinte des données. Elle laisse les originaux intacts. Ne pas utiliser cette commande sur une base déjà chiffrée.
3. Définir `TERRAIN_DATA_DIR` sur la nouvelle destination et lancer `node server.js`. À la première ouverture, la migration transactionnelle ajoute un titulaire par ancien site et préserve les identifiants. Contrôler les archives, essais de lecture des photos et rattachements avant toute reprise. Lancer les sauvegardes avec les mêmes variables que le serveur.
4. Pour une base conservée dans son mode de chiffrement actuel, les anciennes photos peuvent aussi être transférées sur disque avec `node donnees.js externaliser "D:\Coffre\sauvegarde.sqlite"` après une sauvegarde vérifiée et serveur arrêté. Prévoir l’espace nécessaire au compactage. Contrôler les fichiers isolés éventuels après une panne. Ne jamais supprimer d’images à la main.

## Catalogue et parc en version 0.3

La sauvegarde inclut les miniatures du catalogue dans le même coffre que les photos des interventions. Leurs octets sont vérifiés lors de la restauration. Le catalogue est commun à l’entreprise. Il ne fait pas partie de l’export individuel d’un site. Cet export contient les fiches du parc, y compris les équipements retirés, les numéros de série et les identifiants complets des cartes SIM. Protéger ces fichiers et vérifier le périmètre avant remise.

## Accès et données communiquées

- Le responsable voit les sites, les contrats et les interventions de son entreprise. Une base correspond à une seule entreprise.
- Un technicien voit ses propres interventions et les fiches et inventaires des sites pour lesquels une tâche lui reste affectée et ouverte. Les tarifs lui sont masqués. Dans son historique, les rapports contiennent le nom et l’adresse du site, le nom de l’intervenant et les références traitées. Les coordonnées de contact et les notes de la fiche y sont masquées. Les consignes et les observations saisies dans l’intervention restent lisibles. Désactiver le compte en cas de départ après réattribution des tâches ouvertes.
- Le serveur protège les mots de passe par dérivation scrypt avec sel aléatoire. Une session expire après 12 heures. Le changement de mot de passe ou la désactivation du compte révoque ses sessions existantes.
- Une demande d’itinéraire ouvre le service choisi avec l’adresse du site. Évaluer ce destinataire et informer les utilisateurs. Les documents imprimés, PDF remis et clichés conservés sur les téléphones doivent aussi être protégés.
- La démonstration autorise le changement direct d’identité et ne doit accueillir que des exemples fictifs. Laisser cette instance sur la boucle locale.

## Régler les durées de conservation en France

**Installation neuve.** L’effacement automatique des dossiers est activé par défaut. Dès le premier démarrage, le responsable dispose d’un préavis de 30 jours pour examiner la liste **À effacer dans les 30 jours** sur le tableau de bord. Aucun effacement automatique des dossiers n’a lieu pendant ce délai. Vérifier les durées, les sauvegardes et le mois de clôture comptable, fixé à décembre par défaut.

**Mise à jour d’une base existante.** Sans choix antérieur, l’effacement reste désactivé. Les durées personnalisées, les reports et une activation déjà décidée sont conservés. Quand une décision est attendue, le responsable voit sur chaque page le bandeau « Effacement automatique désactivé : vos données sont conservées sans limite ». Les techniciens ne voient pas ce bandeau.

- **Activer** conserve les durées en place et démarre un préavis de 30 jours, y compris pour les dossiers déjà échus. Redémarrer le service ne réinitialise pas le délai.
- **Refuser** laisse les effacements à la charge du responsable. Choisir un motif parmi la gestion manuelle, la vérification des durées et une obligation de conservation. Le journal enregistre la décision et son motif avec le compte responsable. Un indicateur sans données personnelles mémorise le refus tant que le mode manuel reste en vigueur. Organiser une revue périodique des échéances.
- **Paramètres → Durées de conservation** permet de revenir sur la décision. Après une nouvelle désactivation, le bandeau réapparaît jusqu’à une activation ou un refus motivé.

Le journal de sécurité suit sa propre règle. Quand un contrat comportant des montants est supprimé de la liste de travail, son justificatif reste dans les archives administratives jusqu’à son échéance. Il demeure accessible par l’export du site. Les reports pour litige sont renouvelables dans les 30 jours précédant le réexamen.

Les durées ci-dessous sont les réglages initiaux de Terrain ou, pour les copies hors serveur, des consignes de gestion. L’installateur doit justifier chaque durée et la base légale de chaque usage, puis informer les personnes concernées. Voir le [RGPD, articles 5 et 6](https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre2) et les [articles 13, 14 et 17](https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre3).

| Données et finalité | Durée et point de départ | Base légale à vérifier |
|---|---|---|
| Client parti, coordonnées du site, parc, numéros de série et identifiants complets des cartes SIM | **36 mois** après la dernière activité du site, réglables de 1 à 600 mois. Aucune visite ouverte ni contrat actif ou futur. Chaque site a sa propre échéance. Le retrait du dernier site retire aussi la fiche du titulaire. | Exécution du contrat avec la personne, art. 6 § 1 b. Pour un contact professionnel ou un suivi après contrat, intérêt légitime justifié, art. 6 § 1 f. |
| Photos des travaux | **36 mois** après clôture de la visite, réglables de 1 à 600 mois, dans la limite de la durée du rapport. La mention « Photo effacée le … » remplace chaque cliché dans le rapport régénéré. | Art. 6 § 1 b si la photo est nécessaire au contrat, ou f pour un besoin de preuve proportionné. |
| Contrats, règlements et justificatifs comptables | **10 ans** après clôture de l’exercice concerné. Réglage de 10 à 100 ans. | Obligation légale, art. 6 § 1 c, pour les pièces visées par l’[article L123-22 du Code de commerce](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006219327/2026-06-30). |
| Rapports clôturés, temps facturé, signatures et traces de remise | **10 ans** par défaut selon le même calcul. La signature suit le rapport. Au retrait du site, l’adresse de remise est effacée et les archives restantes sont réservées au responsable. | Art. 6 § 1 c si justificatif comptable. Pour une preuve distincte, évaluer la nécessité et l’intérêt légitime, art. 6 § 1 f. |
| [Licence Pro](LICENCE-PRO.md) de l’installateur | Jusqu’au retrait ou au remplacement du fichier et au plus tard au passage de nettoyage après 90 jours révolus suivant l’expiration. | Gestion du contrat de l’installateur, art. 6 § 1 b pour une personne physique. Aucun client final dans la licence. |
| Catalogue et illustrations | Jusqu’au retrait manuel des modèles devenus inutiles. Employer des photos génériques sans personne, étiquette individuelle ni adresse. | Le catalogue technique sans donnée personnelle est hors du champ du RGPD. |
| Tournée hors ligne et brouillons | Préparer une journée. Synchroniser puis effacer la copie dès le retour du réseau. Contrôler le téléphone après usage et lors du départ du technicien. | Même finalité que la visite, art. 6 § 1 b ou f. Le serveur ne peut pas effacer à distance une copie hors connexion. |
| Comptes, sessions et journal de sécurité | Désactiver le compte au départ, réexaminer ses droits et retirer les données inutiles. Sessions de **12 heures**. Journal sur **185 jours** glissants, réglable avec `TERRAIN_AUDIT_DAYS`. | Intérêt légitime de sécurité, art. 6 § 1 f, mesures de l’[article 32](https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre4). La [CNIL recommande généralement six mois à un an](https://www.cnil.fr/fr/securite-tracer-les-operations) pour les traces. |

**Distinguer preuve et comptabilité.** Les [dix ans à compter de la clôture de l’exercice](https://entreprendre.service-public.gouv.fr/vosdroits/F10029) concernent les documents comptables et leurs justificatifs. Ce délai ne justifie pas à lui seul la conservation de chaque signature, de toutes les photos ou de toutes les données d’un rapport. Terrain lie la durée de la signature à celle du rapport, avec un plancher commun de dix ans. Avant de recueillir une signature ou de joindre un document, vérifier que ce délai est justifié. Les 36 mois sont un choix d’exploitation. Documenter tout délai, notamment toute prolongation, et [mettre en balance les intérêts en présence](https://www.cnil.fr/fr/les-bases-legales/interet-legitime).

**Contrôler l’exercice.** Terrain retient la fin de l’exercice de clôture du rapport. Pour le contrat, la date de référence est la plus tardive entre sa fin et le règlement daté. Le contrat reste lié aux rapports tant qu’ils existent. Vérifier les paiements historiques sans date sur les originaux. Par exemple, pour une visite clôturée en décembre 2026 et un exercice clos le 30 juin 2027, conserver le justificatif au moins jusqu’au 30 juin 2037 inclus. Si l’exercice a changé, a été prolongé ou si une facture est plus tardive, protéger la pièce jusqu’à son échéance réelle. Terrain ne connaît pas les écritures externes.

### Contrôler les effacements

1. Examiner la liste **À effacer dans les 30 jours**. Pour un ancien site sans activité datée, le délai commence à la migration. Un client créé sans site relève du délai client à partir de sa création ou, si elle est inconnue, de la migration. Les suppressions automatiques bénéficient d’un préavis de 30 jours à l’installation, à l’activation ou au changement de politique.
2. **Garder** reporte l’échéance d’un an avec un motif obligatoire consigné au journal. Sélectionner litige, obligation, suivi ou correction. Protéger séparément chaque pièce utile, photos comprises. Réexaminer le besoin avant la fin du report. Les exceptions au droit à l’effacement restent limitées, notamment à une obligation légale ou à la défense d’un droit en justice, selon l’article 17 § 3 b et e du RGPD.
3. **Effacer maintenant** est irréversible et permet d’agir avant l’échéance proposée, sous réserve des protections applicables. Vérifier le site et les pièces à conserver avant confirmation. Les rapports préservés peuvent encore contenir une adresse, des références, des fins de numéros SIM et des observations. Limiter l’accès aux personnes habilitées selon les [principes d’archivage intermédiaire de la CNIL](https://www.cnil.fr/fr/les-durees-de-conservation-des-donnees).
4. Le serveur traite les échéances une fois par jour à 03 h, heure locale, ou au démarrage. La transaction consigne le type et l’identifiant des objets traités, sans recopier leur contenu. Un compactage SQLite (`VACUUM`) est programmé après l’effacement. Prévoir de l’espace libre et vérifier tout avertissement relatif aux fichiers photo isolés.

**Les copies restent à gérer séparément.** Fixer une échéance aux sauvegardes, exports, courriels, PDF déjà transmis et impressions. Le compactage ne les efface pas. Avant de restaurer un service, contrôler sur une copie isolée les réglages sauvegardés, les reports et les effacements à réappliquer.

## Préparer l’intervention d’administration

Depuis le répertoire du logiciel, ouvrir un terminal autorisé à accéder aux données. Arrêter le serveur avant les commandes ci-dessous. L’outil demande un verrou exclusif et vérifie l’intégrité de SQLite. Il n’expose aucune commande d’administration sur le réseau. Toute personne ayant accès au fichier dispose en pratique des pouvoirs d’administration de la base.

Les exemples utilisent PowerShell. Le dossier parent de destination doit déjà exister. Remplacer les chemins d’exemple et employer des noms inédits. Pour tester avec les données fictives, ajouter `--demo` à chaque commande, y compris à la restauration.

## Sauvegarder et vérifier une restauration

```powershell
node donnees.js sauvegarder "D:\Coffre\terrain-2026-12-18.sqlite"
node donnees.js restaurer "D:\Coffre\terrain-2026-12-18.sqlite" "D:\Coffre\essai-restauration"
```

**Conserver ensemble le fichier de sauvegarde et son dossier .photos lorsqu’il existe.** Le chiffrement de la source est conservé. La commande de sauvegarde crée un fichier distinct avec `VACUUM INTO`, retire les sessions et contrôle l’intégrité, les relations et l’empreinte des enregistrements, photographies comprises. Elle n’écrase jamais un fichier existant. Ne pas copier le seul fichier principal d’une base ouverte. Sur erreur, isoler tout fichier incomplet et recommencer sous un nouveau nom.

La commande de restauration crée un **nouveau dossier** et une base vérifiée sans session. Les comptes et mots de passe reviennent à leur état à la date de la sauvegarde. Examiner les comptes désactivés depuis, réappliquer les effacements et les corrections intervenus entre-temps. Pour vérifier ou remettre en service la nouvelle base, ouvrir une session PowerShell locale dédiée sans `HOST` ni `PUBLIC_ORIGIN`, puis exécuter les commandes suivantes.

```powershell
$env:TERRAIN_DATA_DIR = "D:\Coffre\essai-restauration"
node donnees.js sites
node server.js
```

Lors d’un essai de restauration, désactiver physiquement tout envoi de messages et contrôler la file des rapports avant reprise. Contrôler la connexion, les dernières interventions, les archives et quelques photos. Fermer le serveur de test. Pour une reprise réelle, définir `TERRAIN_DATA_DIR` dans le service de production vers le dossier restauré avant de le relancer. Garder l’ancienne base isolée jusqu’à validation de la reprise, selon la politique de conservation applicable.

Adapter la fréquence à la perte de données acceptable. Tester régulièrement la restauration et protéger les copies séparément, notamment sur un support hors ligne et sur un autre site. Voir les [précautions de sauvegarde de la CNIL](https://www.cnil.fr/fr/securite-sauvegarder).

## Extraire un site

```powershell
node donnees.js sites
node donnees.js exporter ID_DU_SITE "D:\Coffre\export-dossier-042"
```

La première commande affiche les identifiants, noms et villes. La seconde écrit dans un nouveau dossier un fichier `site.json` comprenant la fiche titulaire, les équipements, contrats, interventions, signatures et informations de remise de ce site, avec des photos JPEG référencées par leur nom de fichier. Vérifier le périmètre si une personne apparaît sur plusieurs sites, dans des observations ou dans les archives.

**Cet export interne peut inclure des données de tiers et des informations sur la sécurité du bâtiment.** Vérifier l’identité et les droits du demandeur, sélectionner les informations pertinentes, protéger celles des tiers et utiliser un canal de remise approprié. Voir la [fiche de la CNIL sur les demandes d’accès](https://www.cnil.fr/fr/professionnels-comment-repondre-une-demande-de-droit-dacces).

## Effacer un site entier

**Attention aux archives comptables.** En production, la purge en ligne de commande est refusée si une conservation du site est en cours ou s’il reste un contrat ou un rapport clôturé. Pour retirer une fiche inactive en respectant les durées des rapports et des contrats, utiliser la liste du tableau de bord.

Cette opération concerne **tout le site**. Avant de l’utiliser, distinguer la demande d’une personne portant sur ses coordonnées d’une décision de supprimer le dossier complet. Examiner les obligations de conservation et les litiges en cours. Voir [le droit à l’effacement et ses limites](https://www.cnil.fr/fr/comprendre-mes-droits/le-droit-leffacement-supprimer-vos-donnees-en-ligne).

1. Arrêter le serveur. Identifier sans ambiguïté le site à l’aide de `node donnees.js sites`.
2. Créer une sauvegarde distincte et protégée juste avant l’opération. Ne redémarrer le service qu’après l’opération.
3. Exécuter les commandes ci-dessous et recopier le nom exact du site dans le terminal interactif.

```powershell
node donnees.js sauvegarder "D:\Coffre\avant-effacement-042.sqlite"
node donnees.js purger ID_DU_SITE "D:\Coffre\avant-effacement-042.sqlite"
node donnees.js sites
```

L’outil refuse une sauvegarde manquante, identique au fichier actif ou dont les données diffèrent. La transaction supprime la fiche, le matériel et les interventions restantes avec leurs photographies. En mode démonstration uniquement, la purge de données fictives permet aussi de réinitialiser les archives. Les autres sites et les comptes demeurent. Le titulaire commun est conservé. Pour l’effacer à son tour, vérifier qu’aucun site ne lui reste rattaché et supprimer sa fiche dans l’application. La suppression appliquée à la base ne garantit pas l’effacement physique de tous les supports.

Gérer séparément les sauvegardes, exports, journaux de l’hébergeur, impressions et copies déjà remises. Fixer des durées de conservation, limiter l’accès aux sauvegardes et prévoir leur expiration. Conserver sous accès restreint la trace minimale nécessaire pour éviter la réapparition d’un dossier effacé après restauration. Ces commandes ne constituent pas à elles seules une garantie de conformité au RGPD.

## Adresses des sites et cartographie

L’installateur est responsable du choix des services et de la justification du traitement pour ses clients. Informer les personnes avant la saisie ou le recalcul. N’inscrire dans les champs d’adresse que les éléments postaux. Les adresses françaises déjà présentes reçoivent le pays FR à la migration. Vérifier ce champ avant une reprise en masse. Une adresse peut identifier une personne physique.

| Fonction et destinataire | Données communiquées par Terrain | Base légale à documenter par l’installateur | Hébergement |
| --- | --- | --- | --- |
| [Géocodage IGN](https://adresse.data.gouv.fr/outils/api-doc/adresse), Géoplateforme | Numéro et voie, code postal, commune du site français à la création, en cas de changement ou au recalcul. Le pays détermine le service. Recherche de l’adresse de départ sur demande. | Exécution du contrat si nécessaire pour le client personne physique, sinon intérêt légitime à organiser les interventions après examen de proportionnalité | France, OVHcloud, [infrastructure de l’IGN](https://www.ign.fr/publications-de-l-ign/institut/Publications/pa_ign_2026.pdf#page=8) |
| [Itinéraire IGN](https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/calcul-itineraire/), Géoplateforme | Positions géographiques de départ et d’arrivée des trajets comparés, y compris les candidats écartés. | Intérêt légitime à organiser les trajets après mise en balance | France, même infrastructure IGN |
| [Plan IGN WMTS](https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/diffusion/wmts/), Géoplateforme | Zoom, colonne et rangée des tuiles dans la zone consultée | Intérêt légitime à vérifier les accès et préparer la visite, après mise en balance | France, même infrastructure IGN |
| Serveur Photon ou Nominatim de l’installateur ou de son prestataire | Voie, code postal, commune et pays du site hors France | Contrat si nécessaire ou intérêt légitime évalué comme pour le géocodage IGN | Non activé par défaut. Renseigner prestataire et pays avant activation |
| Serveur OSRM ou Valhalla choisi par l’installateur | Coordonnées de chaque extrémité du trajet hors France ou transfrontalier | Intérêt légitime à organiser les trajets après mise en balance | Non activé par défaut. Renseigner prestataire et pays avant activation |
| Serveur de tuiles XYZ choisi par l’installateur | Zoom, colonne et rangée de la zone consultée hors France | Intérêt légitime à préparer les visites après mise en balance | Non activé par défaut. Renseigner prestataire et pays avant activation |
| [Google Maps](https://policies.google.com/privacy?hl=fr) et [Waze](https://www.waze.com/legal/privacy), sur ouverture volontaire d’un lien de guidage | Adresse de destination via le navigateur. Les applications externes ont leurs propres règles pour l’adresse IP, le compte et la géolocalisation. | Intérêt légitime à guider l’intervenant si justifié. Laisser la possibilité de saisir soi-même une destination dans une autre application | Services internationaux, notamment États-Unis possibles. Aucun pays unique garanti. Vérifier les conditions et les transferts avant usage |

Terrain ne joint ni identité du technicien, ni nom de client, ni contact, ni consigne, ni rapport aux appels cartographiques. Les fournisseurs voient l’adresse IP du serveur pour les appels serveur. Terrain ne demande pas la position du téléphone et ne suit pas les déplacements. La position du site, sa précision, sa source et sa date sont conservées avec la fiche. Une position corrigée manuellement reste prioritaire jusqu’au changement d’adresse. Contrôler les adresses imprécises et rectifier une erreur signalée par le client.

Pour les bases légales, voir les critères de la CNIL relatifs au [contrat](https://www.cnil.fr/fr/les-bases-legales/contrat) et à [l’intérêt légitime](https://www.cnil.fr/fr/les-bases-legales/interet-legitime). Il revient à l’installateur de retenir et documenter la base adaptée à sa situation, d’examiner les garanties des fournisseurs et d’informer les personnes des destinataires, de la conservation et de leurs droits.

Le serveur mémorise dans SQLite les trajets réussis (paire orientée de coordonnées à cinq décimales, fournisseur sous forme d’empreinte ou mention IGN, tracé, distance, durée, échéance). Aucune identité ni référence de fiche ne figure dans ce cache. Ces positions restent potentiellement identifiantes. Les entrées expirent à 30 jours et sont purgées au démarrage, au calcul et toutes les heures. Le cache des tuiles est en mémoire, limité à 24 heures, 512 images et 32 Mio. Le téléphone charge les images depuis Terrain. La clôture fige la position du site pour l’historique de la visite, soumis aux mêmes règles de conservation que celle-ci.

Avant de [configurer un prestataire](TOURNEES.md), consigner son identité, le pays d’hébergement, les éventuels transferts, les garanties et la conservation des journaux dans le registre de l’entreprise. Ne pas inscrire d’adresse interne dans le dépôt. L’option Europe réservée à l’éditeur ne fait actuellement aucun appel à ElectroniSafe.
