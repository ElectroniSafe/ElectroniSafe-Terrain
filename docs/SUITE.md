# Suite métier (version 0.7)

La suite métier ajoute cinq outils à Gestion : **Relation client**, **Études et chantiers**, **Contrats et organisation**, **Parc et atelier** et **Passations et contrôles**. Elle complète les outils métier de la 0.6 et reste éteinte par défaut. Elle ne modifie aucun abonnement.

## Activer la suite

Il faut à la fois `TERRAIN_EXTENSIONS=1` et `TERRAIN_SUITE=1`, ou les deux options `--extensions --suite`. L’absence de l’un des deux interrupteurs ferme les nouvelles routes. Une variable absente, vide ou égale à 0 reste éteinte. Les autres valeurs que 0 ou 1 sont refusées. Arrêter le serveur avant de changer ces options.

Sans la suite, l’interface reste celle de la 0.6 : les fichiers de la suite ne sont ni servis, ni chargés, ni mis en cache sur les téléphones. Activer ou retirer la suite réinstalle l’interface hors ligne au prochain chargement en ligne. Les échéances des dossiers enregistrés continuent de s’appliquer après désactivation.

## Essayer avec la démonstration

Avec Node 24, lancer `node scripts/essai.js --suite`. Ouvrir l’adresse locale affichée et choisir **Outils métier**. La base est en mémoire. Utiliser uniquement des informations fictives. Fermer avec Ctrl+C. La base disparaît, mais une tournée téléchargée sur un téléphone reste à effacer depuis **Tournée hors ligne**. Sans `--suite`, la démonstration garde ses outils habituels. Ne jamais essayer avec une base de production.

## Trouver les fonctions

| Repères                    | Guide et vérification                                                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F001 à F035                | [Prospection, étude technique, calculs, chantiers, essais et réception](CHANTIERS.md). Exécuter `node scripts/recette-chantiers.js`.                                         |
| F036 à F056 et F079 à F085 | [Contrats, dépannage, affectation, ressources et facturation](ENGAGEMENTS.md). Exécuter `node scripts/recette-engagements.js`.                                               |
| F057 à F078                | [Parc, dossier technique et magasin](PATRIMOINE.md). Exécuter `node scripts/recette-patrimoine.js`.                                                                          |
| F086 à F092                | **Relation client** et **Espace client**. Exécuter `node --test test/portail.test.js`.                                                                                       |
| F093 à F097                | **Application mobile → Tournée hors ligne** avec un compte technicien. Exécuter `node scripts/recette-mobile.js --suite`.                                                    |
| F098 à F104                | **Passations et contrôles** et **Importer des sites**. Exécuter `node scripts/recette-portail.js` et `node --test test/gouvernance.test.js test/restauration-suite.test.js`. |

Les parcours dans le navigateur demandent Chrome installé. Les tests utilisent des comptes et fichiers fictifs. Lancer `npm test` pour contrôler aussi les protections existantes. Utiliser un dossier temporaire hors de l’installation.

## Relation client

- F086 et F087. Le responsable crée le compte puis sélectionne un site, une date limite et les rubriques permises. Pour ajouter un autre établissement du même titulaire, sélectionner le compte existant. Révoquer explicitement le lien global du site au passage aux accès nominatifs. Remettre le lien d’activation par un canal privé après vérification de l’identité. Le lien est à usage unique et expire après quinze minutes. L’adresse de connexion ultérieure se termine par `/espace.html#connexion`. Le sélecteur montre uniquement les établissements autorisés. Un redémarrage invalide les invitations et les sessions.
- F088. Une demande regroupe les réponses et leurs états de lecture. Les pièces de la demande initiale restent gérées dans le dossier. Les nouveaux messages sont textuels. Les personnes habilitées à l’assistance du même site ont accès au fil commun.
- F089. Les horaires proposés gardent l’intervenant affecté. Le réglage **Autoriser un autre intervenant habilité** de **Relation client** permet de proposer, sur un créneau où l’intervenant affecté est indisponible, un technicien actif hors mission temporaire et déjà habilité sur le site. Le responsable voit ce changement d’intervenant avant de valider. Une option dure quinze minutes. L’ancien rendez-vous reste valable tant que le responsable n’a pas confirmé le déplacement. Une fois l’option expirée, la disponibilité doit être contrôlée de nouveau.
- F090 et F091. L’intervenant affecté annonce son départ ou un retard en minutes. L’espace du client propose des préférences par événement. Le rappel du lendemain se prépare à l’ouverture du portail. La fin de visite, le rapport, la remise en service confirmée et la publication d’une réception suivent les opérations correspondantes. Ces préférences concernent le portail. Les accords SMS et les envois de courrier existants restent distincts.
- F092. Sur un rapport, le client peut noter l’intervention, demander un rappel ou retirer son avis. Le rappel crée un dossier de suivi indépendant. La case de rappel n’apparaît qu’avec le droit Assistance. Sans ce droit, la demande est refusée et l’avis n’est pas enregistré.

## Tournée et contrôle

- F093. Attendre la confirmation de chiffrement du brouillon après la saisie ou la conversion d’une photo. Une fermeture avant confirmation peut perdre la dernière modification. Une fiche de matériel commencée doit être ajoutée à la visite. La signature n’est conservée qu’après confirmation de clôture. Synchroniser chaque jour. Toute tournée créée avec la suite expire après 30 jours, y compris les travaux non transmis. La copie est retirée au prochain accès au coffre.
- F094 et F095. La liste montre l’état de chaque visite et les photos à envoyer. **Comparer au serveur** vérifie les droits puis affiche les écarts des champs comparés. Aucune fusion automatique. Les visites reçues et confirmées sont retirées du téléphone. En cas de conflit, vérifier la fiche en ligne avant de reporter les éléments valides.
- F096 et F097. Contrôler les avertissements concernant les photos, les notices et les plans. Une URL ne télécharge pas la notice externe. Une procédure ou un plan autorisé a sa propre enveloppe chiffrée, accessible pendant 24 heures au maximum. Une déconnexion empêche de recevoir immédiatement les révocations. Relire le contenu et corriger les incohérences avant de faire signer.
- F098. Le responsable peut transmettre les actions et pièces à traiter avec une visite ouverte. Un pointage déjà engagé nécessite un traitement séparé. Seul l’intervenant affecté voit les consignes, en plus du responsable. Vérifier la passation après tout changement de version.
- F099 et F100. Examiner les profils, les dérogations, les comptes sans visite et les restrictions temporaires. La restriction ferme la session. Cette vue ne permet pas de prendre l’identité du salarié.
- F101. Confirmer l’identité sans enregistrer le justificatif et ne sélectionner que les champs personnels vérifiés, dont le contact quand il existe. La réponse est due dans un mois à compter de la réception (article 12.3 du RGPD). Une prolongation unique de deux mois se décide avant la fin du premier mois avec un motif à communiquer à la personne. L’accueil du responsable signale les réponses en retard et celles dues sous sept jours. Une demande ouverte n’est jamais purgée. Après clôture, seule la décision reste, sans identité, avec ses dates et l’indication d’un retard ou d’une prolongation. L’extrait ne constitue pas un dossier complet de réponse. Le responsable vérifie les autres sources, effectue la correction ou l’effacement autorisé dans les écrans habituels puis enregistre la suite donnée. Un refus est motivé.
- F102. La page affiche les échéances des dossiers présents et les passages du traitement. En cas d’indisponibilité du stockage, vérifier aussi les journaux d’exploitation. La restauration chiffrée et la reprise de purge sont exercées sur une base fictive.
- F103 et F104. Comparer les fiches avant toute correction. La décision de rapprochement ne fusionne ni dossiers ni titulaires. Les imports conservent une empreinte et un bilan du lot. Les rejets et doublons nécessitent une confirmation explicite pour ignorer les lignes concernées.

## Interfaces facultatives

Les fonctions F105 à F121 relèvent des services d’exploitation d’ElectroniSafe et ne font pas partie de Gestion. Gestion n’en importe ni code ni configuration. Dans **Accueil client et échanges**, les avis de support approuvés sont lus localement depuis `service-support.json` avec le même contrôle d’agence et de fraîcheur que les autres échanges. Le responsable compare le modèle et la marque avant de modifier sa référence. Aucune visite n’est créée par ce mécanisme.

Dans **Alertes de planning**, l’option en arrière-plan n’est proposée que si l’application et le navigateur prennent en charge la synchronisation périodique. Elle nécessite le consentement, la permission du navigateur et une session valide sur cet appareil. Le téléphone décide du moment des contrôles. Aucun délai de notification n’est garanti. Cliquer sur **Désactiver en arrière-plan** avant de céder le téléphone.

Voir le [registre des données](REGISTRE-EXTENSIONS.md) et les [règles de sécurité](SECURITE.md).
