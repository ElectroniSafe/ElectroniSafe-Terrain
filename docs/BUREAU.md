# Tableau de bord du responsable

Le tableau simplifié reste désactivé par défaut. Pour l’essayer dans une copie locale avec des données fictives en mémoire, lancer `node scripts/essai.js --suite --simplicite`, puis ouvrir l’adresse locale affichée. Les saisies disparaissent à l’arrêt de la démonstration.

Le serveur exige les trois options `TERRAIN_EXTENSIONS=1`, `TERRAIN_SUITE=1` et `TERRAIN_SIMPLICITE=1` pour ouvrir ces fonctions. Elles sont réservées au responsable connecté et en activité. Dans **Menus et apparence**, désactiver la vue classique pour retrouver le résumé. Les alertes de licence et de conservation restent visibles.

## Répartir les visites

- **Aujourd’hui** compte les visites affectées du jour. **À affecter** inclut toutes les échéances sans intervenant. **En retard** rassemble les visites des jours précédents encore ouvertes. Une visite peut donc apparaître dans les deux dernières listes.
- Ouvrir **Répartir les visites** et choisir le jour. Glisser une visite prévue sur un intervenant ou sélectionner la visite au clavier ou au doigt. Vérifier la personne, la date et l’heure avant de valider. Un déplacement ne prévient pas le client.
- Le serveur contrôle les conflits, les disponibilités paramétrées, les habilitations, les réservations et les contraintes de contrat et de chantier. Une visite déjà commencée ou ayant reçu des travaux reste en place. Si une autre personne a modifié la visite, actualiser la page et vérifier son nouveau créneau.
- Le déplacement manuel ne recalcule pas l’itinéraire et ne garantit pas la disponibilité du matériel. Contrôler la tournée et le chargement avant le départ.

## Préparer une facture ou une commande

**À facturer** reprend les visites clôturées qui restent à vérifier dans les encaissements. Examiner la couverture du contrat, les avoirs et les pièces de chantier. **Préparer** ouvre le formulaire de [facturation](FACTURATION.md) sur la visite ou son devis. Si le chronomètre a enregistré des minutes facturables au tarif horaire, vérifier la durée et le prix d’une heure. Compléter les prix manquants et la TVA. Aucune facture n’est émise en ouvrant cet écran. Pour écarter une visite couverte, ouvrir **Encaissements et exclusions**.

**À commander** reprend les besoins des 30 prochains jours calculés par les [achats](LOGISTIQUE.md). Vérifier les échéances inconnues, les commandes en retard et les besoins des installations à ajouter manuellement. Choisir le fournisseur, décocher les lignes inutiles, ajuster les quantités à la baisse et préciser la date de réception prévue dans cette période. Un coût manquant laisse le total incomplet. Le serveur recalcule les besoins avant de créer le bon interne. Si la liste a changé, rouvrir la proposition. Aucun bon n’est transmis au fournisseur.

## Lire la rentabilité d’un client

Activer les rubriques de facturation et de statistiques. Chercher le nom du client et ouvrir sa ligne. Tous ses sites actuels et les périodes encore conservées sont regroupés. La marge sur facturation déduit du facturé HT après avoirs les coûts saisis pour les visites clôturées, matériel, travail et trajets compris. Si une visite n’a pas de coût renseigné, **Coûts incomplets** remplace la marge. La marge des contrats se lit séparément. Ne pas additionner ces deux indicateurs. Ils ne tiennent pas compte des charges générales de l’entreprise.

## Réutiliser une installation

1. Dans **Modèles d’installation**, créer un modèle et lui donner un nom générique sans donnée personnelle. Sélectionner des références actives du catalogue et leurs quantités, dans la limite de 50 appareils au total.
2. Démarrer une visite de type **Installation**. Depuis le tableau du responsable, choisir **Installer** sur le modèle. Sélectionner l’installation en cours et renseigner le numéro de série et l’emplacement de chaque appareil.
3. Valider pour ajouter les appareils à la fiche du site et les lignes correspondantes à l’intervention. Pour un élément sans numéro de série, utiliser l’ajout individuel habituel. Si un numéro existe déjà sur ce site ou si la visite a changé, l’ensemble de la saisie est refusé. Corriger puis réessayer.
4. Si une référence change, est désactivée ou devient masquée, vérifier les nouvelles références et enregistrer le modèle avant de le réutiliser.

### Conservation et retrait

Le modèle est conservé dans les dossiers d’extension pendant **365 jours après sa création ou sa dernière modification**. Son utilisation ne repousse pas cette échéance. Il contient le nom générique, les identifiants et versions des références et leurs quantités. Les appareils installés suivent les règles habituelles du site et des interventions.

**Exporter en JSON** télécharge les modèles et les libellés correspondants disponibles. Conserver cette copie locale seulement pendant la durée nécessaire. **Supprimer** retire un modèle après confirmation sans toucher aux appareils déjà installés. Les modèles expirés sortent de la liste et passent par la purge commune. Les commandes et le journal utilisent les durées des [dossiers existants](REGISTRE-EXTENSIONS.md).

## Vérifier la copie locale

- `node --test test/bureau.test.js` contrôle les autorisations, les conflits de planning, les achats, les factures, les calculs, la pose, l’effacement et la purge.
- `node scripts/recette-bureau.js` exerce le parcours du responsable dans Chrome avec des données fictives en mémoire, sur un écran large puis étroit avec une interaction tactile simulée. La recette n’émet aucune facture et n’envoie rien à un fournisseur.
