# Planification des visites et temps facturable

## Remplir le planning à partir d’un contrat

Depuis **Contrats**, ouvrir ou créer un contrat pour un site. Indiquer ses dates et le nombre de visites par an. Cocher **Planifier automatiquement les visites**. Choisir l’intervenant, la première date, l’heure et la durée. Vérifier les dates proposées, puis enregistrer. Les visites apparaissent dans le planning de l’entreprise et dans celui du technicien.

Exemple pour un contrat du 1er janvier au 31 décembre. Avec deux visites par an et une première visite le 10 janvier, les dates proposées sont le 10 janvier et le 10 juillet. Une visite dont la date est passée n’est pas ajoutée.

- Chaque visite est une maintenance liée à ce contrat et à son site. Une installation ou un dépannage ne compte pas comme visite de maintenance.
- Si l’une des nouvelles visites chevauche un rendez-vous ouvert du technicien, le serveur annule toute l’opération, y compris les modifications du contrat. Corriger le créneau ou le choix de l’intervenant, puis réessayer.
- Pour 1, 2, 3, 4, 6 ou 12 visites par an, l’application conserve le jour du mois, limité au dernier jour d’un mois plus court. Pour les autres fréquences, les passages sont espacés en jours sur l’année de la première visite. Les week-ends et jours fériés sont compris. Une année complète commençant et finissant à la même date anniversaire n’ajoute pas le premier passage de l’année suivante. Limite de 732 échéances par contrat et d’un passage par jour.
- Enregistrer une nouvelle fréquence ou prolonger le contrat ajoute seulement les visites manquantes. Les maintenances déjà rattachées sont décomptées, d’abord aux dates exactes puis aux échéances les plus proches. Un report manuel est ainsi préservé. Les visites existantes gardent leur technicien, leur créneau et leur tarif. L’aperçu indique ce qui sera ajouté.
- Décocher la planification automatique ou réduire la fréquence ne supprime aucun rendez-vous. Pour déplacer, réattribuer ou annuler un rendez-vous existant, intervenir directement sur sa fiche. Enregistrer un règlement ne recrée aucune visite supprimée. Les contrats antérieurs à cette version restent manuels jusqu’à activation.

## Facturer les minutes réellement travaillées

Le responsable indique le **tarif HT par minute** au centime près dans le contrat ou sur une visite ponctuelle. Le tarif du contrat est proposé lors du choix de la prise en charge. Le responsable peut l’ajuster sur chaque visite avant démarrage. Laisser zéro pour une prestation déjà comprise dans un forfait. Le montant du contrat et l’estimation des minutes restent séparés.

**Démarrer l’intervention** lance le compteur. Une visite qui était déjà en cours avant la mise à jour affiche un bouton **Démarrer** pour mesurer uniquement le temps à partir de cette action.

- **Pause** suspend le décompte. **Reprendre** le poursuit sur la même visite. Un seul compteur peut tourner pour un intervenant. Mettre en pause avant de changer d’intervenant.
- **Arrêter** fige la durée après confirmation. La fiche reste ouverte pour la saisie et la signature. **Clôturer** arrête aussi le chronomètre s’il tourne encore.
- Le serveur horodate les commandes à leur réception et conserve les millisecondes cumulées. Le compteur continue si la fiche est fermée, le téléphone verrouillé ou la connexion perdue. Une connexion est nécessaire pour démarrer, suspendre, reprendre et arrêter. Vérifier l’état après toute interruption. Synchroniser les horloges du serveur et des téléphones. L’affichage en direct est indicatif, le serveur fixe le résultat.
- Les minutes sont arrondies **une seule fois sur le total hors pauses, à la minute entamée**. À 1,75 € HT/min, 33 secondes de travail, une pause puis 28 secondes de travail donnent 61 secondes, donc deux minutes et 3,50 € HT. La durée prévisionnelle du rendez-vous ne sert pas au calcul.
- Dans **Rapports**, le responsable et les techniciens ayant le droit `voir_tarifs_montants` voient l’estimation interne. Par défaut, les techniciens voient uniquement la durée réelle et les minutes facturables. Le PDF client exclut les tarifs et les montants internes. Valider le décompte au regard des conditions convenues avec le client avant d’émettre une facture. Terrain ne prélève aucun paiement.

Les scénarios de contrôle se trouvent dans `test/temps.test.js`. Ils s’exécutent dans une base de démonstration en mémoire, avec `node --test test/temps.test.js`.
