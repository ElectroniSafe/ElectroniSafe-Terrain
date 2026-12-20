# Du catalogue au rapport

## 1 · Définir les modèles en tant que responsable

Dans **Catalogue → Nouveau modèle**, renseignez la désignation, la famille, la marque et la référence. Vous pouvez ajouter une photo nette du matériel seul. Le navigateur la réduit en JPEG, sans les métadonnées de la photo d’origine. La miniature est limitée à 220 Kio. Les employés connectés ont accès à ces modèles. Évitez les photos de sites, les codes, les étiquettes SIM et les numéros de série dans ce catalogue commun.

Ajoutez une ligne par référence de pile ou de batterie. Un détecteur fictif utilise par exemple deux piles AA LR6 avec une durée attendue de 18 mois. Renseignez la quantité **par appareil** et adaptez la durée au modèle et aux conditions d’usage. Zéro mois retire le seuil interne. Terrain utilise alors le délai de remplacement du fabricant s’il est documenté. Une durée d’autonomie indicative ne sert jamais de délai. Voir les [bibliothèques fournisseurs](BIBLIOTHEQUE.md) et les [règles de comparaison](SURCONSOMMATION.md). Une quantité supérieure à la quantité configurée reste signalée. Chaque équipement accepte jusqu’à 8 références et 99 unités par référence.

Modifier un modèle agit sur les futures installations. Les équipements déjà installés conservent leurs réglages. Pour mettre à jour un appareil existant, ouvrez sa fiche, choisissez le modèle voulu ou corrigez **Caractéristiques et alimentation**. Les consommations déjà archivées ne changent pas.

## 2 · Installer et identifier les éléments d’un site

1. Depuis **Clients & sites**, ouvrez le site et ajoutez un équipement. Sur place, dans une visite démarrée, choisissez **Ajouter** dans les travaux par équipement.
2. Choisissez le modèle par sa miniature, son nom ou sa référence, ou utilisez la saisie libre. Modifiez au besoin les caractéristiques propres à cet exemplaire.
3. Scannez le QR de l’appareil, photographiez le code-barres ou recopiez le numéro de série. Vérifiez le numéro proposé puis saisissez le lieu exact, par exemple « couloir du 1er étage, près de la sortie ». Un même numéro ne peut pas identifier deux appareils sur le même site.
4. **Créer et continuer** conserve le modèle pour l’exemplaire suivant. Le numéro de série, les cartes SIM et le lieu sont remis à blanc. Chaque ajout depuis une visite active crée immédiatement une fiche de matériel et une ligne « Installation du matériel » modifiable sur le rapport.

Les illustrations et configurations de la démonstration sont des exemples. Vérifiez les références sur le matériel installé et consultez le [guide du scanner](MOBILE.md).

## 3 · Noter le numéro de carte SIM

Les champs **N° de carte SIM (ICCID)** et **Seconde SIM** sont facultatifs. Recopiez le numéro imprimé au dos de la carte. Si un code-barres ou un QR contient ce numéro, le bouton appareil photo permet de tenter sa lecture. Contrôlez les chiffres avant validation. La lecture de texte imprimé sans code reste manuelle. N’inscrivez jamais de code PIN ou PUK.

Le système conserve les zéros initiaux, accepte de 10 à 22 chiffres et supprime espaces et tirets. Sur un équipement existant, ouvrez **Carte SIM** dans la visite active. Enregistrer met à jour immédiatement la fiche, et ajoute une note dans les travaux avec les quatre derniers chiffres. Effacer un champ permet de retirer une SIM. En cas de remplacement de l’appareil, renseignez les cartes utilisées dans la fiche du nouvel appareil.

Le numéro complet reste accessible sur les fiches autorisées et dans les exports administratifs du site. Il est exclu des champs automatiques du rapport, de la tournée hors ligne et de l’export de consommation. Le texte libre et les photos sont repris tels quels dans les rapports. Évitez d’y recopier le numéro.

## 4 · Indiquer les consommations réelles

Chaque ligne permet de cocher indépendamment les piles et batteries remplacées. **Toutes les piles** et **Toutes les batteries** sélectionnent les références configurées du site, sauf sur les éléments en cours de remplacement. Décochez les exceptions et corrigez les références ou les quantités. Pour un équipement sans configuration, indiquez manuellement les consommables utilisés.

Les valeurs cochées sur un appareil à remplacer concernent l’ancien matériel. Vérifiez-les si le diagnostic a aussi nécessité des piles. L’installation d’un appareil neuf ne déclare pas les piles livrées avec lui comme des remplacements.

Un brouillon peut être enregistré ou préparé hors connexion. La clôture en ligne inscrit la date de la visite et fige les lignes du rapport. Par exemple, trois détecteurs équipés de deux piles AA chacun donnent six piles. Si le technicien décoche un détecteur et n’en remplace qu’une dans un autre, le rapport en compte trois.

## 5 · Remplacer un équipement hors service

Dans une intervention en cours, le responsable ou le technicien affecté ayant le [droit de remplacement](SECURITE.md) ouvre l’ancien équipement puis choisit **Remplacer**. Le lieu est prérempli. Précisez le motif, choisissez le nouvel appareil et saisissez son numéro de série. Utilisez **Préparer le remplacement**. Une ligne récapitule automatiquement l’ancien appareil, le nouveau, leurs identifiants, le lieu et la raison.

L’opération peut être annulée depuis le brouillon. À la clôture, le nouvel appareil entre dans le parc et l’ancien passe dans **Équipements → Équipements remplacés**. Sa ligne ouvre le rapport de remplacement. Ses archives et consommations restent attachées à son propre numéro de série. Une autre intervention ouverte contenant cet élément ou une modification concurrente peut bloquer la clôture. Vérifiez l’autre visite ou annulez et préparez à nouveau le remplacement.

## 6 · Vérifier une surconsommation possible

Dans **Piles & batteries**, le responsable consulte les douze derniers mois par défaut. Filtrez par dates, site, appareil ou référence. Cliquez sur **Lignes à vérifier** pour isoler les signaux. Une ligne d’historique ouvre le rapport correspondant. **Exporter en CSV** reprend les lignes filtrées, avec les dates, les lieux, les quantités et l’intervenant.

Une quantité supérieure au réglage de la fiche ou un remplacement avant le délai prévu déclenche un signal. La comparaison porte sur le même appareil, la même famille de consommable et la même référence. Le calcul conserve l’historique antérieur à la période affichée. Une date antérieure renseignée sur la fiche peut servir de repère lorsque celle-ci ne comporte qu’une référence pour le type concerné. La pose peut servir de premier repère. Sans date antérieure fiable, aucun délai n’est déduit. Vérifiez le contexte avant de conclure à une anomalie.

Seules les visites clôturées sont comptabilisées. Les anciens rapports sans référence ou quantité restent lisibles avec une quantité inconnue et sont exclus des totaux. Les dates saisies dans une simple fiche d’équipement ne créent aucune consommation. Le suivi porte sur les remplacements déclarés et ne mesure pas à distance la charge des appareils.

## Mise à jour depuis la version 0.2

Synchronisez d’abord les tournées hors ligne et fermez les onglets. Arrêtez le service et [sauvegardez](DONNEES.md) la base, les fichiers de photos et les clés séparément. Installez la nouvelle version dans un répertoire neuf et utilisez une copie de vos données pour le premier essai. Ouvrez la nouvelle version en ligne avant de préparer une nouvelle tournée hors connexion.

Les tables du catalogue sont créées au premier lancement. Les anciennes fiches restent en saisie libre jusqu’à rattachement volontaire à un modèle. Les miniatures du catalogue sur disque sont incluses dans les sauvegardes et restaurations de la version 0.3. Les commandes antérieures ne sont pas adaptées au nouveau schéma.
