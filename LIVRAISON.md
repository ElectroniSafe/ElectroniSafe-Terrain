# ElectroniSafe Terrain · Copie locale pour relecture

Base **0.5.0** au point `0848a60`, reprise à l’identique dans le commit initial local `8b3048e`. Branche `travail/terrain-gestion-06`. Les commits portent le nom `matt73200`. Cette copie sert à décider des évolutions à retenir. Aucune publication, installation sur serveur ou modification de la base de départ.

## Essayer sans risque pour les données existantes

1. Dans cette copie, double-cliquer sur **Essai-06.cmd**. Autre possibilité avec Node 24, lancer `node scripts/essai.js` et ouvrir l’adresse locale affichée.
2. Les données sont fictives et restent en mémoire. Utiliser uniquement des informations inventées. Les modules s’ouvrent depuis **Outils métier** et le tableau de bord du responsable.
3. Fermer le processus avec Ctrl+C pour oublier les saisies. Le lancement ordinaire de Terrain laisse ces outils désactivés. Le dossier privé des services n’est pas requis pour cet essai.

Le lanceur s’appuie sur les dépendances présentes dans cette copie. Pour une copie propre issue de Git, installer les dépendances du verrouillage avec Node 24 selon le guide du dépôt. Ne pas copier le répertoire `node_modules` vers une installation. Les dossiers de vérification locaux et les dépendances sont exclus des commits.

## Ce qui a été fait et pourquoi

| Besoin                                              | Parcours à essayer                                                                                                                                                                                                                                                           |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repérer les urgences et limiter les trajets         | [Pilotage](docs/PILOTAGE.md) pour consulter les sept cartes, insérer un dépannage ou regrouper des visites. Les estimations comparent temps, kilomètres, amplitude, contraintes et stock déclaré. Seule la confirmation crée ou affecte des visites                          |
| Suivre le matériel sur place                        | [Carnet du parc](docs/PARC.md) pour lire les cycles et alertes de piles, batteries et composants, consulter les fiches, préparer les étiquettes, placer les équipements sur les plans par niveau, autoriser une copie hors connexion et signer un procès-verbal de réception |
| Rapprocher les devis, les visites et la facturation | [Commerce](docs/COMMERCE.md) pour chiffrer les demandes, suivre accords et interventions, comparer les marges, prévoir les échéances, réviser les contrats et préparer un export comptable                                                                                   |
| Suivre les pièces et les intervenants               | [Logistique](docs/LOGISTIQUE.md) pour commander, réceptionner, suivre un lot et un rappel, gérer les retours en garantie, les véhicules et les missions temporaires. Saisie manuelle des kilomètres, sans géolocalisation du personnel                                       |
| Informer les clients et les équipes                 | Personnalisation de l’accueil client, alertes facultatives de planning en session et [interface d’échange](docs/ECHANGES.md) pour consulter les bilans, les remontées techniques et les propositions de catalogue                                                            |

Tout le code ajouté à Terrain est sous AGPL-3.0-only. Le téléchargement de la source comprend les écrans, les modules et les tests. Les services privés résident dans un second dépôt indépendant, branche `travail/terrain-services-06`. Le lien technique repose sur des fichiers locaux documentés et sur la commande publique de sauvegarde. Aucun code privé n’est chargé par Terrain. La copie ne fournit aucune clé publique d’éditeur. Les protections de connexion, du proxy, des places, des tarifs du portail et des licences restent en place.

## Vérifications reproductibles

- **451 tests réussis, aucun échec et aucun test ignoré** avec `npm test` sous Node 24.24.0 sur l’archive Git du commit `79f6168`. La base de départ comptait 402 tests réussis lors de l’essai séparé du commit `8b3048e`.
- Sous Node 22.17.1, les huit suites ajoutées pour les dossiers, les extensions, la liaison, le pilotage, le parc, la logistique, le commerce et le retrait des traces passent **48 tests sur 48**. La suite intégrale sous Node 22 n’a pas été exécutée. Le projet déclare Node 24 minimum.
- Les commandes `node scripts/recette-pilotage.js`, `node scripts/recette-commerce.js`, `node scripts/recette-logistique.js` et `node scripts/recette-parc.js` ont réussi dans Chrome 159.0.8154.112 en vue étroite. Vérifications sur les écrans métiers, le PDF signé, le plan et la réouverture du coffre sans connexion. Ces scénarios requièrent Chrome installé.
- Les tests de transfert ont contrôlé la nouvelle table lors de `donnees.js chiffrer`, d’une sauvegarde et d’une restauration. Un essai supplémentaire par le programme de services a restauré une base chiffrée synthétique dans un nouveau dossier. Le dossier métier a été retrouvé et `PRAGMA integrity_check` a répondu `ok`.
- Un modèle **FICTIF** et un signal de panne ont traversé l’interface de fichiers entre deux processus locaux. La synthèse a compté le défaut et Terrain a relu le bilan suivant. Les tests vérifient le refus des échanges mal attribués, la péremption, la révocation et les anciennes révisions.
- Contrôles de format, de liens, de licences tierces, de référence des communes et de couverture de l’archive source. Recherche limitée par motifs et noms de fichiers sur les modifications de l’historique local, sans secret détecté. L’en-tête PEM repéré dans `lib/licence.js` fait partie de la vérification du format. La constante de l’éditeur est vide.

## Fichiers modifiés ou créés

- Entrée et fonctionnement commun — `Essai-06.cmd`, `server.js`, `README.md`, `LIVRAISON.md`, `scripts/essai.js`, `lib/source.js`, `public/app.js`, `public/index.html`, `public/outils.js`, `public/securite.js` et `public/sw.js`.
- Dans `lib/` — `bibliotheque.js`, `commerce.js`, `conservation.js`, `controles.js`, `dossiers.js`, `espace.js`, `export.js`, `facturation.js`, `gestion.js`, `interventions.js`, `liaison.js`, `logistique.js`, `parc.js`, `parc-pdf.js`, `periode.js`, `pilotage.js`, `plans.js`, `retrait.js`, `stocks.js`, `tournee.js` et `transfert.js`.
- Dans `public/` — les fichiers JavaScript et CSS de commerce, logistique, parc et pilotage, puis `confidentialite.html`, `equipe.js`, `espace.js`, `facturation.js`, `gestion.js`, `liaison.js`, `mission.js`, `mobile.js` et `plans.js`.
- Essais — les quatre recettes ci-dessus et les suites `test/*.test.js` de commerce, dossiers, extensions, liaison, logistique, parc, pilotage, retrait, sauvegarde métier, source et transfert.
- Dans `docs/` — les cinq guides cités plus haut, [DONNEES.md](docs/DONNEES.md), [REGISTRE-EXTENSIONS.md](docs/REGISTRE-EXTENSIONS.md) et [SOUS-TRAITANCE.md](docs/SOUS-TRAITANCE.md). Pour retrouver les changements exacts, lancer `git diff --name-status 8b3048e HEAD`.

## Ce qui reste à relire ou à tester

- La liste numérotée d’origine n’étant pas jointe à cette copie, le tableau décrit les fonctions effectivement présentes. Il ne garantit pas une correspondance ligne à ligne avec cette liste.
- Les catalogues réels restent vides. Aucun partenaire, service hébergé, site, SMS, paiement ou envoi réel n’a été sollicité. Les connecteurs acceptent des fichiers autorisés. Ils ne dialoguent pas directement avec les fabricants. Aucun contenu constructeur n’est fourni dans ces ajouts.
- Le planning propose des estimations locales, hors trafic. Il ne garantit pas l’itinéraire optimal. Les cycles personnalisés doivent être actualisés après intervention. Le procès-verbal de réception est à remettre manuellement. Les alertes du navigateur nécessitent une session ouverte. L’export comptable est à contrôler et ne constitue pas un FEC.
- Edge 86 a fait l’objet de vérifications statiques. Il reste à essayer un poste Edge 86, un téléphone physique, un vrai lecteur ou appareil photo, une imprimante, les notifications système et des volumes représentatifs. La perte ou la révocation d’un téléphone déjà hors ligne impose de tenir compte des 24 heures d’accès local aux plans.
- Valider les mentions des factures avec les informations de l’entreprise, la séparation des services, les autorisations, les durées, les contrats et les droits des personnes avant mise en service. Les documents de préparation ne valent ni avis juridique ni accord signé.

## Risques à connaître

L’activation sur une base persistante crée `extension_records` et déclenche les règles de purge des nouveaux dossiers et des anciennes traces de stock et de mission. Ces purges restent actives après désactivation des écrans, même en mode manuel pour les clients. Faire les essais sur une copie de données fictives. Les plans et signatures augmentent la taille de la base et des sauvegardes. Les copies et exports déjà remis ne peuvent pas être rappelés automatiquement.

Ne pas relier deux entreprises à un même dossier d’échange. Les permissions locales sont essentielles. La synthèse des agences appartient uniquement à un responsable habilité à toutes les consulter. Une vérification indépendante de la sécurité, du cloisonnement et des obligations de distribution reste nécessaire avant de retenir ces changements pour une version diffusée.

PRÊT
