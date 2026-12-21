# Échanges locaux facultatifs · version 1

Le code de Terrain, y compris les écrans, cette interface et les tests, reste sous AGPL-3.0-only. Le téléchargement de la source correspondante est conservé dans Terrain. Un service indépendant peut lire et produire les fichiers décrits ici. Aucun module privé, clé publique, secret ni tarification d’hébergement n’est ajouté au logiciel. Les protections de licence, de places et de connexion existantes restent en place.

## Préparer une instance distincte

Lancer les essais sans données avec `node scripts/essai.js`. Cette démonstration ignore tous les dossiers d’échange. Pour un essai d’intégration sur une installation de test séparée, utiliser `node server.js --extensions` avec un dossier de données de test neuf et un environnement distinct. Ne jamais reprendre le dossier de données actif. Le chiffrement normal d’une installation persistante exige son moyen de déchiffrement privé extérieur au code.

Configurer uniquement sur cette instance les variables suivantes.

- `TERRAIN_DOSSIER_ECHANGES` indique un dossier absolu existant en dehors du code et des données, réservé à cette seule instance. Interdire liens, jonctions, partages publics et accès en écriture à des tiers.
- `TERRAIN_CODE_AGENCE` est le nom du dernier dossier. Choisir 2 à 40 caractères, première lettre minuscule, puis lettres minuscules, chiffres ou tirets. En mode hébergé, il doit correspondre à `TERRAIN_SLUG`.
- En l’absence des deux variables, les échanges sont éteints. Aucun échange en démo ou en suspension. Une configuration incomplète empêche le démarrage. Toute autorisation d’un fabricant est gérée hors de Terrain. Un dossier ouvert en écriture à un tiers lui permettrait de fabriquer des relevés.

## Format de l’interface

JSON UTF-8. Écrire un fichier temporaire privé sur le même volume puis le renommer dans le dossier dédié. Taille maximale de lecture par Terrain de 2 Mio. Utiliser une horloge synchronisée. Chaque fichier contient `version` égal à 1, `code` identique au code de l’agence et `at` en millisecondes depuis le 1er janvier 1970 UTC.

| Fichier                  | Sens              | Contenu supplémentaire                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terrain-etat.json`      | Sortie de Terrain | `metrics` avec sept compteurs entiers. Sont transmis les sites actifs `sites`, visites sans affectation `pending`, visites en retard `late`, terminées du jour `done`, factures échues avec solde `overdue`, solde échu en centimes `cents` et défauts récents `alerts`                                                 |
| `service-bilan.json`     | Entrée de Terrain | Même format de compteurs et date du relevé d’origine. Un bilan périodique peut différer des compteurs du jour. Refus après 31 jours                                                                                                                                                                                     |
| `service-signaux.json`   | Entrée de Terrain | `events` contient au plus 500 relevés `equipmentId, kind, value, at`. L’identifiant est celui de l’appareil local. Pour `batterie`, valeur entre 0 et 100. Pour `liaison, secteur, disque, video, enregistrement, firmware`, vrai indique une anomalie. Uniquement les appareils actifs et les relevés de moins de 24 h |
| `service-catalogue.json` | Entrée de Terrain | `catalogue` contient `supplier`, `revision` entière positive et `items` selon la [bibliothèque](BIBLIOTHEQUE.md). Date de collecte de moins de 24 h. Le responsable doit examiner les modèles et valider sa sélection                                                                                                   |

Terrain relève le dossier au démarrage puis toutes les quinze minutes. Le responsable peut forcer la relève dans **Outils → Accueil client et échanges**. Le lot de signaux est un état complet. Retirer un signal du lot le retire lors de la prochaine relève. Un fichier absent, mal formé, d’une autre agence ou périmé n’est jamais une preuve de bon fonctionnement. Le dernier bilan lu reste une photographie datée de l’activité.

Aucun numéro de série, nom, adresse, vidéo ou identifiant d’accès ne figure dans les compteurs. L’association des identifiants locaux au producteur autorisé reste à réaliser par l’exploitant. Les identifiants techniques, plans et rapports restent confidentiels.

Le service producteur doit gérer l’expiration de ses fichiers. À l’arrêt, retirer les fichiers d’échange et les bilans dédiés après contrôle de l’agence. Révoquer les droits sur les dossiers avant toute réattribution. Ne jamais partager un dossier entre entreprises. Ne pas utiliser cette interface pour une intervention d’urgence ou comme service de télésurveillance.
