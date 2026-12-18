# Organiser une tournée de maintenance

Une échéance fixe le jour souhaité. Elle apparaît dans **Planning → Maintenances à affecter**. Elle ne bloque aucun créneau et ne désigne aucun intervenant. Les visites déjà attribuées lors d’une mise à jour restent dans le planning. La préparation d’une tournée et sa validation sont réservées au responsable.

## Préparer les sites

1. Dans **Clients & sites**, ouvrir chaque site puis **Modifier**. Renseigner en minutes la durée habituelle d’une **maintenance** et celle d’une **installation**. Par exemple, indiquer 45 et 150. Elles peuvent être différentes pour deux sites d’un même client. Le [tarif horaire](TEMPS.md) reste exprimé en euros HT par heure.
2. Ajuster si besoin la durée d’un rendez-vous particulier. Une modification de la durée du site conserve les rendez-vous déjà attribués. Elle met à jour les maintenances en attente qui utilisaient la durée précédente. À la première saisie, vérifier toutes les échéances en attente du site, qui reprennent cette durée.
3. Vérifier le pays et l’adresse complète du site. En production, à la création ou au changement d’adresse, Terrain recherche automatiquement les coordonnées d’une adresse française auprès de l’IGN. Contrôler la précision indiquée sur la fiche. Une rue ou une commune nécessite une vérification. Corriger l’adresse ou déplacer le repère au point d’accès. Une position manuelle reste prioritaire jusqu’au changement d’adresse. Dans **Planning → Réglages des tournées**, utiliser **Recalculer toutes les positions** pour les anciens sites et relire le compte rendu. Voir [les flux de données](DONNEES.md).
4. Dans **Planning**, ouvrir **Réglages des tournées**. Un point de départ facultatif permet d’inclure l’aller depuis l’agence et le retour. Sans ce point, seuls les trajets entre sites sont comptés. Un seul site sans agence représente donc zéro kilomètre entre visites.

## Proposer et valider

1. Créer les [échéances depuis le contrat ou la clôture](TEMPS.md). Pour attribuer une seule visite, choisir **Voir la liste → Affecter**. Un rendez-vous de maintenance sans travaux commencés peut être remis **À affecter**, notamment si l’intervenant quitte l’entreprise.
2. Dans **Planning → Proposer une tournée**, sélectionner la date, l’intervenant, le début et la fin de journée. Le maximum proposé est de cinq nouvelles visites. Il est réglable de une à dix. Les rendez-vous fixés, y compris les installations et dépannages, conservent leurs créneaux.
3. Vérifier les échéances cochées. Par défaut Terrain présélectionne les dates à sept jours près, avec une seule visite par site et un maximum de trente visites à comparer. Les choix peuvent être modifiés. Vérifier la période du contrat et les disponibilités réelles du client.
4. Choisir **Calculer la proposition**. Examiner les nouveaux arrêts en vert, les rendez-vous existants en bleu, les temps de trajet et les heures proposées. Par exemple, pour six visites à Chambéry et une à Albertville, essayer une limite de cinq visites. Si le détour est important, le site éloigné peut rester en attente.
5. Pour changer le résultat, choisir **Ajuster la sélection**, retirer une adresse ou changer l’intervenant et recalculer. Seul **Valider les affectations** enregistre les créneaux proposés. Les clients ne reçoivent aucun message de rendez-vous. La proposition expire au bout de dix minutes ou au redémarrage du serveur. Si une fiche ou le planning a changé, recalculer. Les affectations sont enregistrées ensemble et tracées au journal.

Dans **Planning**, le responsable sélectionne une personne à la fois pour voir sa carte. Chaque technicien retrouve sa propre carte sur **Mon planning**. Les numéros suivent l’ordre des visites. Ouvrir un arrêt pour accéder à sa fiche et au guidage. La distance, le temps de route et les durées sur place sont distincts. Le total route + visites exclut l’attente entre deux rendez-vous, les pauses et le stationnement. Un délai trop court entre deux arrêts est signalé. La carte nécessite une connexion au serveur Terrain. La [tournée hors ligne](MOBILE.md) reste indépendante.

## Lire le calcul

- **Production en France.** Terrain demande à l’IGN le trajet en voiture le plus rapide entre les positions enregistrées. Les distances, les durées arrondies à la minute supérieure et la géométrie suivent le réseau routier. Le fond Plan IGN passe par le serveur Terrain. Il reste possible de lire les étapes si les images sont indisponibles.
- **Secours.** Un service routier indisponible déclenche le bandeau « trajet estimé, service d’itinéraire indisponible ». Les tronçons concernés apparaissent en pointillés. L’estimation utilise 1,3 fois la distance à vol d’oiseau et des vitesses indicatives. Recalculer avant confirmation, surtout en montagne. Une position absente laisse les totaux inconnus.
- **Comparaison.** Le cache distingue l’aller du retour et expire après 30 jours. Pour une proposition, limiter la première sélection à dix points distincts, agence et rendez-vous fixes compris, soit 90 trajets orientés. Un plus grand nombre est possible quand les trajets sont déjà mémorisés.
- **Démonstration.** Le calcul et le fond de carte de Savoie sont locaux, y compris sans accès Internet. Les temps de route sont indicatifs.
- **Méthode.** Terrain compare les insertions compatibles avec les rendez-vous existants et la plage de travail. La recherche conserve jusqu’à 96 possibilités par étape et privilégie les groupes compacts. Une minute de route et un kilomètre valent chacun un point de coût, avec un avantage de 60 points par visite ajoutée. Les échéances les plus proches dans l’ordre du calendrier départagent les trajets équivalents. Le résultat est une suggestion. Il ne garantit pas le meilleur trajet mathématique et ne tient pas compte du trafic en direct. Prévoir les pauses et les marges nécessaires.

## Données cartographiques

Le fichier `lib/communes.tsv` reprend les noms, codes postaux et centres de communes de l’[API Découpage administratif](https://geo.api.gouv.fr/decoupage-administratif/communes), extraction du 18 décembre 2026, [données sous Licence Ouverte](https://github.com/datagouv/decoupage-administratif/blob/master/README.md#licence). L’extraction utilise [les champs nom, codes postaux et centre](https://geo.api.gouv.fr/communes?fields=nom,codesPostaux,centre). Chaque ligne contient le nom, les codes séparés par des virgules, la latitude et la longitude, avec une tabulation entre les champs. En démonstration, le [fond de carte local](CARTE.md) est utilisé dans sa zone de couverture en Savoie. Ailleurs la carte situe les arrêts à l’échelle avec les communes voisines.

## Configurer les services hors de France

Renseigner les variables dans l’environnement du processus serveur, puis redémarrer Terrain. Choisir ses propres serveurs ou des prestataires autorisant cet usage et documenter les [flux et les pays d’hébergement](DONNEES.md). Aucune instance publique OpenStreetMap n’est sélectionnée automatiquement.

| Variable serveur | Valeur |
| --- | --- |
| `TERRAIN_GEOCODER_URL`, `TERRAIN_GEOCODER_TYPE` | URL de base sans la ressource, puis `nominatim` ([/search](https://nominatim.org/release-docs/latest/api/Search/), défaut) ou `photon` ([/api](https://github.com/komoot/photon/blob/master/docs/api-v1.md)). |
| `TERRAIN_ROUTER_URL`, `TERRAIN_ROUTER_TYPE` | URL de base, puis `osrm` ([/route/v1/driving](https://project-osrm.org/docs/v5.24.0/api/), défaut) ou `valhalla` ([/route](https://valhalla.github.io/valhalla/api/route/api-reference/)). Prévoir la couverture des deux côtés de la frontière. |
| `TERRAIN_TILE_URL`, `TERRAIN_TILE_ATTRIBUTION` | Modèle de tuiles PNG XYZ Web Mercator terminé par `/{z}/{x}/{y}.png`, puis mentions d’attribution du fournisseur en texte brut. |
| `TERRAIN_GEOCODER_KEY`, `TERRAIN_ROUTER_KEY`, `TERRAIN_TILE_KEY` | Facultatives. Chaque service reçoit uniquement sa clé dans l’en-tête `X-API-Key`, en HTTPS. |

Privilégier HTTPS. Les URL avec identifiants, paramètres ou fragment sont refusées. Ne jamais déposer une clé dans les sources, les journaux ou la fiche client. Sans service d’adresses, placer le repère à la main. Sans tuiles, vérifier et saisir directement les coordonnées. Sans service routier, les trajets concernés restent inconnus et Terrain signale le manque au responsable. La [cartographie Europe](LICENCE-PRO.md) n’a pas encore d’adresse éditeur.

Depuis la racine du dépôt, `node scripts/communes.js --check` vérifie hors ligne le nombre de lignes et le SHA-256. Pour régénérer le fichier, utiliser `node scripts/communes.js --from communes.json` avec l’extraction archivée ou `node scripts/communes.js --download` pour interroger explicitement la source publique. Si elle a changé, utiliser `--output candidat.tsv` et examiner les écarts avant de mettre à jour la date et les empreintes du [script](../scripts/communes.js).
