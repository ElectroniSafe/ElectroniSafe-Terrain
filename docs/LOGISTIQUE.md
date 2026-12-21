# Achats et logistique

Avec les extensions activées, ouvrir **Outils métier → Achats, flotte et garanties**. Seul le responsable peut consulter ou modifier les dossiers. La connexion à Terrain est nécessaire. Le serveur vérifie l’accès avant chaque action. Une modification concurrente impose d’actualiser puis de contrôler la saisie.

## Commandes et réceptions

1. Dans **Stocks et chargement**, renseigner les articles, le fournisseur, le code article, le prix d’achat HT et le seuil du dépôt. Pour une pile ou une batterie, utiliser la même référence que dans le parc.
2. Dans **Achats**, choisir la période de 7 à 90 jours et vérifier les alertes. Le calcul inclut les maintenances et dépannages ouverts, même en retard ou sans intervenant. Il tient compte des alimentations à échéance selon le seuil de l’entreprise ou la recommandation documentée, une seule fois par appareil et référence sur la période. Les échéances inconnues comptent comme besoins à vérifier. Les pièces exigées par les règles du site complètent le besoin sans additionner deux fois la même ligne. Vérifier les références ambiguës et ajouter manuellement les besoins des installations.
3. Le calcul vise une unité au-dessus du seuil du dépôt. Le disponible tient déjà compte des réservations. Pour chaque visite, le calcul déduit les quantités réservées et utilise les unités du véhicule affecté restant après les visites précédentes. Les reliquats de commandes attendus dans la période diminuent le besoin. La date de livraison peut être postérieure à la première visite, vérifier l’ordre des opérations et les retards.
4. Choisir **Préparer le bon** par fournisseur ou **Commande libre**. Vérifier les quantités, la date et les prix. Un prix inconnu laisse le total incomplet. Le bon conserve les prix connus à la création. Limite de 150 références distinctes par bon. La commande reste interne. Vérifier et transmettre soi-même le **Bon CSV** au fournisseur si nécessaire.
5. Pour une livraison, sélectionner **Réceptionner** sur la ligne. Indiquer la quantité effectivement reçue, le bon de livraison et si possible le lot et le numéro de facture. Une ligne par bon et par lot. La réception ajoute le mouvement d’entrée au dépôt et réduit le reliquat. Les réceptions partielles sont possibles. **Annuler le reliquat** conserve les quantités déjà reçues. Informer le fournisseur séparément.

## Traçabilité et rappel

Un lot fourni à la réception est enregistré automatiquement. Des réceptions de même référence et de même numéro de lot sont regroupées. Pour le matériel déjà en stock, utiliser **Lot déjà en stock**. Cette reprise ne crée aucun mouvement.

Après installation ou remplacement, choisir **Déclarer une pose**, puis l’appareil compatible et la quantité utilisée. Pour une pièce, le modèle doit correspondre. Pour une alimentation, le type et la référence doivent être présents sur l’appareil. Cette association est manuelle, indépendante du mouvement de consommation à la clôture. Les poses non déclarées ne sont pas localisables à partir du lot. Les doublons d’une même pose sur le même appareil à la même date sont refusés.

**Rappeler le lot** indique les poses déclarées à contrôler et empêche de nouvelles poses ou réceptions de ce lot. Un autre lot de la même référence reste posable. Isoler physiquement les unités restantes et ajuster le stock général séparément. Aucun message n’est envoyé automatiquement. Après traitement, renseigner l’action menée pour chaque appareil. Les poses archivées ou purgées ne sont plus consultables.

## Garantie individuelle

Choisir un appareil avec numéro de série. Renseigner la date d’achat, le numéro de facture fournisseur et la durée contractuelle en mois. On peut rattacher une réception de pièce compatible. Une réception ne peut pas couvrir plus de séries que la quantité reçue. Le suivi conserve la référence de la facture, sans copie du document. La durée est calculée en mois calendaires depuis l’achat. Vérifier le contrat réel, notamment le point de départ de la garantie.

Après dépose de l’appareil, renseigner le numéro de retour. Le même retour apparaît dans **Stocks et chargement**. Si un retour y est déjà enregistré, la saisie complète son suivi sans créer de doublon. Aucune expédition ni réintégration de stock automatique.

## Flotte

Saisir le compteur du véhicule **manuellement**, en kilomètres. Terrain ne suit aucune position et ne consulte aucun boîtier. Renseigner les prochaines échéances d’entretien et de contrôle technique. Saisir une opération pour suivre les dépenses HT, le dernier compteur et la prochaine échéance. Un relevé antérieur au dernier ou en recul est refusé. L’historique additionne les dépenses saisies encore conservées.

L’affectation du conducteur est facultative et indépendante du stock embarqué lié au compte. Pour un changement, vérifier physiquement les articles et enregistrer les mouvements nécessaires. Une affectation disparaît à la désactivation ou à la suppression du compte, au retrait du véhicule ou après 180 jours. La retirer puis la ressaisir si elle doit être reconduite.

## Sous-traitance

Créer un compte technicien par la procédure habituelle et le limiter dans **Service et missions**. Aucun compte n’est créé ici. **Confier une visite** reprend uniquement un rendez-vous prévu, sans travaux commencés et compris dans la période autorisée. Vérifier l’entreprise, la référence du contrat, l’assurance, leur date de validité et le coût HT. Confirmer l’attribution dans le planning. Les disponibilités et compétences sont contrôlées. Une réaffectation peut libérer les réservations existantes.

Après clôture, lire le rapport dans Terrain puis enregistrer une décision motivée. Si la visite est réattribuée ou supprimée, retirer la mission de la liste des opérations en cours. Aucun paiement, invitation ou élargissement de droits n’est déclenché. Contrôler et fermer le compte à la fin de la mission. La décision sur les travaux ne prolonge ni ne révoque ses accès.

Conserver les pièces administratives hors de Terrain dans l’espace autorisé de l’entreprise. Ne renseigner que leurs références. Si le sous-traitant traite des données pour le compte de l’entreprise, consigner le contrat de sous-traitance, la finalité, les données confiées, les instructions, les droits d’accès, la confidentialité, la sécurité, le signalement d’incidents, les sous-traitants ultérieurs, les transferts et les modalités de restitution ou suppression. Définir la fin de mission et les contrôles avant d’ouvrir l’accès. Aucun prestataire en ligne n’est intégré à ce module.

## Accès et conservation

Les informations de logistique sont réservées au responsable. Le technicien temporaire voit la visite dans son périmètre habituel. Le fournisseur reçoit uniquement ce que le responsable transmet séparément. Ne pas saisir de code d’accès, de coordonnées privées ni de motifs personnels dans les références, justificatifs et actions.

Le mécanisme de conservation de Terrain masque les dossiers arrivés à échéance et les purge. Les durées suivantes sont comptées depuis le dernier enregistrement du dossier concerné.

| Dossier                         | Durée       | Usage                                       |
| ------------------------------- | ----------- | ------------------------------------------- |
| Commande et réception           | 1 095 jours | Suivi fournisseur et contrôle des quantités |
| Lot, pose et contrôle du rappel | 1 825 jours | Retrouver les appareils concernés           |
| Véhicule et opérations          | 1 095 jours | Entretien, kilométrage manuel et dépenses   |
| Affectation conducteur          | 180 jours   | Gestion courante de la flotte               |
| Garantie par série et retour    | 3 650 jours | Suivi des pièces et des retours             |
| Mission externe                 | 365 jours   | Vérification des coûts et des travaux       |

Les poses, garanties et missions sont retirées au changement de titulaire ou à l’archivage du site. La quantité associée au lot reste agrégée pour ne pas rendre disponibles des unités déjà posées. Les références de garantie ne remplacent pas les originaux comptables. Prévoir un suivi séparé des échéances dépassant la conservation. Les mouvements d’entrée au dépôt, retours SAV et visites suivent aussi les règles des stocks et du planning existants. Une entrée au dépôt n’enregistre aucun conducteur ni document de livraison dans le mouvement de stock.

## Refaire les essais

Les tests de `test/logistique.test.js` utilisent une base en mémoire. Avec Chrome et Playwright Core installés, `node scripts/recette-logistique.js` rejoue sur une démonstration isolée la commande, la réception, le lot et son rappel, la garantie, la flotte et l’attribution d’une mission temporaire sur une fenêtre étroite. Aucune donnée réelle ni envoi externe ne sont nécessaires.
