# ElectroniSafe Terrain · Licence Pro hors ligne

Terrain fonctionne sans abonnement avec **un responsable et trois techniciens actifs**. Pour activer des options Pro, le responsable importe un fichier signé. La vérification se fait sur le serveur de l’installateur, sans accès à Internet. Les droits sur le code restent ceux de la [licence AGPL-3.0-only](../LICENSE), indépendamment des options commerciales.

## Activation par le responsable

**Cette version ne contient encore aucune clé publique de l’éditeur.** Terrain refuse donc les licences Pro et reste en édition libre. En production, la vérification ignore toute clé fournie par variable d’environnement. Sur une ancienne installation, une licence vérifiée avec une clé externe cesse de débloquer les options.

1. Installer une version fournie par l’éditeur intégrant ses clés de vérification.
2. Dans **Paramètres → Licence**, importer le fichier `.json` signé pour la raison sociale de l’installation. Vérifier l’entreprise, la date de fin, les options et le nombre de techniciens autorisés.
3. Pour renouveler la licence, importer le nouveau fichier signé. Un fichier refusé laisse la licence précédente en place. Pour revenir à l’édition libre, choisir **Retirer la licence**. Les fiches, comptes, téléchargements de rapports et exports restent disponibles selon les droits habituels.

## Options et échéance

| Option                  | Effet dans cette version                                                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `envoi_auto`            | Permet l’envoi automatique d’un rapport à la clôture si le [relais SMTP](RAPPORTS.md) est configuré, le site autorisé et le destinataire vérifié.                                                       |
| `techniciens_illimites` | Lève le plafond de techniciens actifs. Le compte du responsable reste unique.                                                                                                                           |
| `cartographie_europe`   | Emplacement réservé pour les services ElectroniSafe dans l’Union européenne. L’adresse de l’éditeur est vide. Même activée, l’option laisse les [fournisseurs de l’installateur](TOURNEES.md) en place. |
| `multi_agences`         | Réservée à une évolution, sans effet.                                                                                                                                                                   |
| `export_compta`         | Réservée à une évolution, sans effet.                                                                                                                                                                   |
| `espace_client`         | Réservée à une évolution, sans effet.                                                                                                                                                                   |

Le plafond est le plus élevé entre **trois techniciens** et le nombre de places indiqué dans le fichier. Seule l’option explicite `techniciens_illimites` lève cette limite. Une licence de deux places avec `envoi_auto` autorise donc trois techniciens.

La date de fin est **incluse** dans le fuseau horaire local du serveur de l’installateur. Une alerte apparaît au tableau de bord 30 jours avant l’échéance. Dès le lendemain de la date de fin, les options cessent de s’appliquer et le plafond libre revient. Les envois annulés restent à traiter manuellement. Pour un envoi incertain, vérifier d’abord les traces du relais afin d’éviter un doublon.

**Aucun compte existant n’est désactivé**, y compris lors d’une mise à jour ou d’une baisse de quota. Le plafond s’applique à la création d’un compte actif et à la réactivation d’un compte. Par exemple, si cinq techniciens sont encore actifs après expiration, ils continuent de travailler. Pour en activer un autre sans renouvellement, il faut d’abord revenir à deux techniciens actifs au maximum.

## Confidentialité et durée de conservation

L’émission concerne uniquement l’entreprise de l’installateur et ses droits commerciaux. Le portail connaît la raison sociale et les caractéristiques de la licence qu’il émet. **La vérification ne lui transmet rien**, y compris lors de l’import, du renouvellement et de l’expiration. Le portail ne reçoit ni identifiant de machine, ni liste des techniciens, ni données des clients finaux, sites, matériels, interventions, photos, signatures ou rapports. Il ne peut pas savoir par cette vérification si le fichier a réellement été importé.

Terrain conserve la licence importée dans les paramètres de sa base locale (`settings`). Le responsable peut la retirer à tout moment. La purge automatique intervient après 90 jours révolus suivant l’expiration. Gérer séparément le fichier d’origine et les [sauvegardes](DONNEES.md). Après restauration, vérifier que la version installée reconnaît la licence rétablie. Un envoi de rapport utilise le relais de messagerie choisi par l’installateur, indépendamment du contrôle de licence.

## Format d’échange, version 1

L’enveloppe JSON est limitée à **8 Kio** et comporte exactement deux champs. Le champ `payload` contient l’encodage base64url sans remplissage du document JSON UTF-8 décrit ci-dessous. Le champ `signature` contient les 64 octets de la signature Ed25519 encodés en base64url sans remplissage. Les octets vérifiés sont **les caractères ASCII exacts de la chaîne `payload`** (`Buffer.from(payload, 'ascii')`). Une réécriture du JSON avant vérification risquerait de modifier ces octets.

Le document décodé contient exactement les six champs suivants.

| Champ du document décodé | Valeur attendue                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `version`                | Entier `1`.                                                                                                                                                              |
| `id`                     | Identifiant opaque de 1 à 80 caractères. Lettres ASCII, chiffres, tiret ou trait de soulignement uniquement.                                                             |
| `company`                | Raison sociale de 1 à 180 caractères identique à celle de l’installation après suppression des espaces de début et de fin et normalisation Unicode NFC. La casse compte. |
| `options`                | Tableau des noms d’options accordées, sans doublons, parmi les cinq valeurs décrites ci-dessus. Le tableau peut être vide.                                               |
| `technicians`            | Entier de 1 à 100 000. Le champ reste obligatoire avec `techniciens_illimites`.                                                                                          |
| `expires`                | Date civile valide au format `YYYY-MM-DD`, sans heure.                                                                                                                   |

La signature relève du service d’émission externe. Les anciennes attestations de courte durée du portail suivent un autre protocole. Elles ne s’importent pas dans cet écran. En l’absence de licence importée, seul le lanceur du service hébergé existant peut continuer à utiliser son attestation distincte. La prise en charge du nouveau format par le portail doit être vérifiée séparément avant distribution.

## Clés de l’éditeur et limites du contrôle local

L’éditeur intègre les clés publiques Ed25519 au format PEM SPKI dans [lib/licence.js](../lib/licence.js). Pour une rotation, une mise à jour peut accepter simultanément l’ancienne et la nouvelle clé. Une mise à jour ultérieure retire l’ancienne après renouvellement des licences concernées. L’injection d’une clé dans `service()` est réservée aux tests, avec des clés éphémères en mémoire.

Le contrôle dépend de l’horloge du serveur et des clés de la version installée. Hors ligne, la révocation immédiate à distance et la détection des copies entre installations de même raison sociale sont impossibles.
