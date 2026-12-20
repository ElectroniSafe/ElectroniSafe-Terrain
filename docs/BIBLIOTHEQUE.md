# Bibliothèques fournisseurs et fiches techniques

Le responsable ouvre **Catalogue → Bibliothèque constructeurs**. Un import ajoute les modèles choisis au catalogue de l’entreprise. Il ne crée ni appareil installé ni mouvement de stock.

## Importer et gérer les références

1. Télécharger le modèle vierge. Pour un essai sur données fictives, utiliser [la bibliothèque de démonstration](../exemples/bibliotheque.json). Ses références, sources et durées sont inventées pour les essais. Ne pas les appliquer à du matériel réel.
2. Préparer un fichier d’un seul fournisseur en CSV ou en JSON UTF-8. Le JSON est limité à 2 Mio et 500 modèles. Vérifier les informations sur les documents autorisés du fabricant. Conserver des descriptions utiles au technicien, sans coordonnées, codes de connexion ni données propres à un site.
3. Choisir le fichier. L’aperçu ne modifie pas le catalogue. Filtrer par marque, famille ou texte, vérifier les fiches et cocher uniquement les modèles à ajouter ou réactiver. L’option **Conserver aussi les nouvelles références non cochées** les range dans la bibliothèque, désactivées. Elle permet de charger toute une gamme puis d’activer des références plus tard sans rouvrir le fichier. Les conflits et modèles existants non sélectionnés restent inchangés. Confirmer les éventuelles mises à jour documentaires avant **Importer la sélection**.
4. Le responsable peut ensuite filtrer les références actives ou désactivées et changer leur état individuellement ou par lot. Une désactivation retire le modèle des choix pour les prochaines poses et les remplacements. Elle préserve les équipements déjà installés, leurs alimentations, leurs rapports et l’accès à leur fiche technique. Une sélection hors ligne devenue périmée doit être vérifiée avant synchronisation.

L’aperçu est personnel et valable au plus dix minutes à usage unique. Huit aperçus au maximum restent en mémoire. Si le catalogue change avant confirmation, ouvrir un nouvel aperçu. Une sélection incohérente entraîne l’annulation du lot entier.

## Avec un tableur

Télécharger **Modèle CSV pour tableur**. Remplir au minimum les colonnes Fournisseur, Marque, Modèle, Famille et Nom. La famille doit être Alarme, Vidéo ou Autre. Renseigner la description technique et, si nécessaire, le lien HTTPS du fabricant. Conserver les références comme texte pour préserver les zéros en tête.

Pour les alimentations, prévoir une ligne par type et référence avec le même descriptif du produit. Indiquer pile ou batterie dans Type, puis Référence et Quantité. Les colonnes Seuil interne, Remplacement et Autonomie s’expriment en mois entiers. Saisir dans Source le titre et la version de la notice pour toute durée constructeur. Laisser les durées inconnues vides. Enregistrer en CSV UTF-8, limité à 1 Mio et 500 lignes de données. Le séparateur peut être une virgule, un point-virgule ou une tabulation.

## Format JSON

Le document contient `supplier`, nom du fournisseur de 180 caractères maximum, et `items`, tableau de 1 à 500 fiches. N’ajouter aucun champ libre en dehors du format ci-dessous. Les photos et les prix ne font pas partie de cet import.

| Champ d’un modèle        | Contenu                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `kind`                   | `Alarme`, `Vidéo` ou `Autre`                                                                |
| `name`, `brand`, `model` | Désignation, marque et référence, toutes trois obligatoires, 180 caractères maximum chacune |
| `sheet.description`      | Description technique facultative, 5 000 caractères maximum                                 |
| `sheet.url`              | Lien facultatif vers la documentation, HTTPS sans identifiants, 1 000 caractères maximum    |
| `power`                  | Tableau facultatif de huit références d’alimentation maximum                                |

| Champ de chaque alimentation | Contenu                                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `kind`                       | `pile` ou `batterie`                                                                                                        |
| `ref`                        | Référence obligatoire de 80 caractères maximum                                                                              |
| `qty`                        | Nombre d’unités par appareil, entier de 1 à 99                                                                              |
| `months`                     | Seuil de suivi interne en mois. Laisser à zéro pour ne pas imposer de seuil interne                                         |
| `autonomyMonths`             | Autonomie indicative annoncée par le fabricant. Elle ne constitue pas un délai de remplacement                              |
| `replacementMonths`          | Délai de remplacement explicitement préconisé par le fabricant                                                              |
| `source`                     | Référence documentaire de 500 caractères maximum. Obligatoire pour toute autonomie ou préconisation constructeur renseignée |

Les durées sont des entiers de 0 à 240 mois. Une valeur nulle ou omise signale une durée non renseignée. Un lien général dans la fiche ne remplace pas la source de chaque référence. Pour une recommandation réelle, identifier le document, sa version et la page ou rubrique concernée. L’application contrôle la présence du texte et le format des données. Elle ne contacte pas le fabricant et ne vérifie pas le contenu du document.

## Mise à jour et protection du catalogue

La comparaison utilise la marque et la référence du modèle, sans distinction de casse et après normalisation des espaces et des accents. Les doublons dans un fichier, les références locales et celles d’un autre fournisseur sont protégés. Un changement de nom, de famille, de type d’alimentation, de référence ou de quantité nécessite de vérifier l’identité du modèle avant import.

Pour une même référence du même fournisseur, une révision de fiche ou de préconisations apparaît comme **Mise à jour proposée**. La sélection exige une confirmation supplémentaire. Si la fiche est omise, la description et le lien précédents restent disponibles. Pour modifier la documentation d’une alimentation, inclure sa source et toutes les durées constructeur encore applicables. Une alimentation sans source préserve les indications précédentes. Les seuils internes ne sont jamais remplacés par une réimportation.

Le responsable ajuste les seuils dans **Fiche et seuils**. Les modifications du modèle s’appliquent aux futures poses. Les références, quantités et durées d’un appareil déjà installé conservent leurs valeurs propres. La documentation du modèle consultable depuis cet appareil peut être actualisée.

## Droits et utilisation hors ligne

Les imports, activations, désactivations, révisions et seuils de bibliothèque sont réservés au responsable et inscrits au journal des actions par référence. Le droit de modifier le catalogue local ne permet ni de contourner ces règles ni de supprimer une référence importée.

Les techniciens peuvent consulter les fiches documentées actives et les références désactivées liées au parc auquel ils ont accès. Un intervenant externe limité à une mission ne reçoit que les modèles liés à son périmètre. Le nom commercial du fournisseur est masqué dans ces données techniques.

Avec le droit de préparer une tournée hors ligne, les fiches disponibles accompagnent les modèles dans la copie locale. Le descriptif et les données des alimentations restent lisibles sans connexion. Un lien HTTPS vers un document externe ne télécharge pas ce document dans la copie locale.
