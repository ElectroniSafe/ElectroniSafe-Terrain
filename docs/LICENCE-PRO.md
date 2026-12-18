# Services hébergés par ElectroniSafe

Les mêmes fonctions métier sont disponibles en installation autonome et en hébergement. Le nombre de techniciens est libre, y compris à la réactivation. Les [envois automatiques](RAPPORTS.md) nécessitent un relais SMTP, l’autorisation d’envoi et une activation explicite sur la fiche du site. L’expiration ou le retrait d’une licence ne change aucun de ces droits.

Seule l’option `cartographie_europe` est réservée au futur service européen de l’éditeur. Son adresse est vide. En attendant, les [services de l’installateur](TOURNEES.md) restent utilisables. Il n’existe aucune vérification distante de licence sur le portail.

## Format et vérification

Le responsable peut importer ou retirer un fichier dans **Paramètres → Licence**. Le contrôle utilise exclusivement les clés publiques Ed25519 PEM SPKI intégrées dans [lib/licence.js](../lib/licence.js). La constante à remplir par l’éditeur est actuellement vide. Sans clé reconnue, l’import est refusé. Pour une rotation, ajouter la nouvelle clé et conserver les anciennes jusqu’au terme des licences en cours. Ne jamais déposer de clé privée dans Terrain.

L’enveloppe JSON limitée à 8 Kio contient `payload` et `signature`, en base64url sans remplissage. La signature Ed25519 de 64 octets porte sur la chaîne ASCII exacte de `payload`. Le document JSON UTF-8 décodé contient les cinq champs suivants.

| Champ     | Valeur                                                             |
| --------- | ------------------------------------------------------------------ |
| `version` | Entier 2. Les anciens fichiers du pilote avec quotas sont refusés. |
| `id`      | Identifiant opaque de 1 à 80 caractères.                           |
| `company` | Nom de l’entreprise configurée.                                    |
| `options` | Liste vide ou contenant uniquement `cartographie_europe`.          |
| `expires` | Dernier jour de validité inclus, au format AAAA-MM-JJ.             |

Une alerte apparaît 30 jours avant l’échéance. Le serveur retire les anciennes licences après plus de 90 jours d’expiration. Voir les [durées de conservation](DONNEES.md).
