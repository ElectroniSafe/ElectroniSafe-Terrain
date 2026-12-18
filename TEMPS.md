# Planification des visites et temps facturable

## Remplir le planning à partir d’un contrat

Depuis **Contrats**, ouvrir ou créer un contrat pour un site. Indiquer ses dates et le nombre de visites par an. Cocher **Planifier automatiquement les visites**. Choisir l’intervenant, la première date, l’heure et la durée. Vérifier les dates proposées, puis enregistrer. Les visites apparaissent dans le planning de l’entreprise et dans celui du technicien.

Exemple pour un contrat du 1er janvier au 31 décembre. Avec deux visites par an et une première visite le 10 janvier, les dates proposées sont le 10 janvier et le 10 juillet. Une visite dont la date est passée n’est pas ajoutée.

- Chaque visite est une maintenance liée à ce contrat et à son site. Une installation ou un dépannage ne compte pas comme visite de maintenance.
- Si l’une des nouvelles visites chevauche un rendez-vous ouvert du technicien, le serveur annule toute l’opération, y compris les modifications du contrat. Corriger le créneau ou le choix de l’intervenant, puis réessayer.
- Pour 1, 2, 3, 4, 6 ou 12 visites par an, l’application conserve le jour du mois, limité au dernier jour d’un mois plus court. Pour les autres fréquences, les passages sont espacés en jours sur l’année de la première visite. Les week-ends et jours fériés sont compris. Une année complète commençant et finissant à la même date anniversaire n’ajoute pas le premier passage de l’année suivante. Limite de 732 échéances par contrat et d’un passage par jour.
- Enregistrer une nouvelle fréquence ou prolonger le contrat ajoute seulement les visites manquantes. Les maintenances déjà rattachées sont décomptées, d’abord aux dates exactes puis aux échéances les plus proches. Un report manuel est ainsi préservé. Les visites existantes gardent leur technicien, leur créneau et leur tarif. L’aperçu indique ce qui sera ajouté.
- Décocher la planification automatique ou réduire la fréquence ne supprime aucun rendez-vous. Pour déplacer, réattribuer ou annuler un rendez-vous existant, intervenir directement sur sa fiche. Enregistrer un règlement ne recrée aucune visite supprimée. Les contrats antérieurs à cette version restent manuels jusqu’à activation.

## Appliquer le tarif horaire au temps travaillé

Le responsable saisit le **tarif horaire HT** en euros, au centime près, dans le contrat ou sur une visite ponctuelle. Terrain propose le tarif du contrat lorsque le responsable le sélectionne pour une visite. Il peut l’ajuster avant de démarrer le chronomètre. Laisser zéro pour une prestation comprise dans un forfait. Le montant du contrat et l’estimation du temps travaillé restent séparés.

**Exemple.** À 90 € HT/h, 15 minutes facturables coûtent **22,50 € HT** (90 × 15 ÷ 60).

**Mise à jour.** Terrain convertit automatiquement les anciens tarifs à la minute en tarifs horaires (champ `hourlyRate`) en les multipliant par 60. Ainsi, 1,75 € HT/min devient 105 € HT/h. Les montants restent identiques. Aucune ressaisie n’est nécessaire.

**Démarrer l’intervention** lance le compteur. Si une visite est déjà en cours sans chronomètre, le bouton **Démarrer** permet de mesurer le temps à partir de cet instant.

- **Pause** suspend le décompte. **Reprendre** le poursuit sur la même visite. Un seul compteur peut tourner pour un intervenant. Mettre en pause avant de changer d’intervenant.
- **Arrêter** fige la durée après confirmation. La fiche reste ouverte pour la saisie et la signature. **Clôturer** arrête aussi le chronomètre s’il tourne encore.
- Le serveur horodate les commandes à leur réception et conserve les millisecondes cumulées. Le compteur continue si la fiche est fermée, le téléphone verrouillé ou la connexion perdue. Une connexion est nécessaire pour démarrer, suspendre, reprendre et arrêter. Vérifier l’état après toute interruption. Synchroniser les horloges du serveur et des téléphones. L’affichage en direct est indicatif, le serveur fixe le résultat.
- Terrain arrondit **le temps total hors pauses à la minute entamée**. Par exemple, 33 secondes de travail, une pause puis 28 secondes de travail donnent 61 secondes, soit deux minutes facturables. La durée prévue du rendez-vous ne sert pas au calcul.
- Terrain multiplie le tarif horaire par le nombre de minutes facturables, divise par 60 et arrondit le résultat au centime une seule fois. À 80 € HT/h, trois minutes coûtent exactement 4 € HT.
- Dans **Rapports**, le responsable et les techniciens ayant le droit `voir_tarifs_montants` voient l’estimation interne. Par défaut, les techniciens voient uniquement la durée réelle et les minutes facturables. Le PDF client exclut les tarifs et les montants internes. Valider le décompte au regard des conditions convenues avec le client avant d’émettre une facture. Terrain ne prélève aucun paiement.

Les scénarios de contrôle se trouvent dans `test/temps.test.js`. Ils s’exécutent dans une base de démonstration en mémoire, avec `node --test test/temps.test.js`.
