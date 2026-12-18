# Planification des visites et temps facturable

## Prévoir la durée sur place

Dans **Clients & sites**, le responsable peut indiquer deux durées par site, par exemple **45 minutes de maintenance** et **180 minutes d’installation**. Chaque valeur est facultative et se saisit en minutes entières, de 1 à 1 440. Le temps de déplacement se compte séparément.

- À la création d’un rendez-vous, Terrain reprend la durée du site correspondant au type d’intervention. Sans durée renseignée ou pour un dépannage, il propose 60 minutes. Choisir le site et le type avant d’ajuster la durée du rendez-vous, car changer l’un ou l’autre remet la valeur proposée.
- Pour un contrat automatique, la durée de maintenance du site est prioritaire. Le champ du contrat est alors en lecture seule. Si le site ne précise aucune durée, régler celle de la série directement sur le contrat.
- Vérifier la durée lorsqu’une visite sort de l’ordinaire. Modifier la prévision du site ne déplace aucun rendez-vous déjà attribué. Le chronomètre mesure séparément le temps travaillé.

## Prévoir les échéances d’un contrat

Depuis **Contrats**, ouvrir ou créer un contrat pour un site. Indiquer ses dates et le nombre de visites par an. Cocher **Prévoir automatiquement les maintenances**. Choisir la **Première échéance** et l’**Heure indicative**, puis vérifier la durée et les dates proposées avant d’enregistrer.

Exemple pour un contrat du 1er janvier au 31 décembre. Avec deux visites par an et une première visite le 10 janvier, les dates proposées sont le 10 janvier et le 10 juillet. Une visite dont la date est passée n’est pas ajoutée.

- Chaque visite est une maintenance liée à ce contrat et à son site. Une installation ou un dépannage ne compte pas comme visite de maintenance.
- Les nouvelles visites restent **À affecter**. Plusieurs sites peuvent donc avoir la même échéance et la même heure indicative. Aucun créneau n’est réservé à ce stade.
- Pour 1, 2, 3, 4, 6 ou 12 visites par an, l’application conserve le jour du mois, limité au dernier jour d’un mois plus court. Pour les autres fréquences, les passages sont espacés en jours sur l’année de la première visite. Les week-ends et jours fériés sont compris. Une année complète commençant et finissant à la même date anniversaire n’ajoute pas le premier passage de l’année suivante. Limite de 732 échéances par contrat et d’un passage par jour.
- Enregistrer une nouvelle fréquence ou prolonger le contrat ajoute seulement les visites manquantes. Les maintenances déjà rattachées sont décomptées, d’abord aux dates exactes puis aux échéances les plus proches. Un report manuel est ainsi préservé. Les visites existantes gardent leur technicien, leur créneau et leur tarif. L’aperçu indique ce qui sera ajouté.
- Décocher la planification automatique ou réduire la fréquence ne supprime aucun rendez-vous. Enregistrer un règlement ne recrée aucune visite supprimée.

## Prévoir la suite à la clôture

Dans **Prochaine maintenance souhaitée**, saisir une date ou choisir **Dans 3 mois**, **Dans 6 mois** ou **Dans 1 an**. Les mois se comptent depuis la date de la visite. Par exemple, trois mois après le 31 janvier donnent le 30 avril. **Effacer** retire la date avant la clôture.

À la clôture, Terrain ajoute une maintenance sans intervenant pour ce site, sauf si une maintenance est déjà prévue à cette date ou après. La recommandation reste dans le rapport. Avancer le rendez-vous créé à partir de ce rapport ne réactive pas le rappel. Les anciennes recommandations encore sans suite se retrouvent dans le planning de toute l’équipe, sous **Maintenances à planifier**.

## Confirmer ou libérer un rendez-vous

1. Le responsable ouvre **Interventions → À affecter** ou le compteur du tableau de bord. Les échéances attendent son choix et restent hors des plannings des techniciens.
2. Ouvrir la maintenance, choisir l’intervenant, confirmer la date, l’heure et la durée, puis enregistrer. En cas de chevauchement avec un autre rendez-vous ouvert, choisir un autre créneau ou intervenant. Pour regrouper plusieurs visites, consulter le [guide des tournées](TOURNEES.md).
3. La visite attribuée apparaît sur le téléphone de l’intervenant après actualisation. Elle doit lui être affectée avant qu’il puisse la démarrer.

**En cas de départ**, ouvrir les maintenances déjà attribuées et encore sans travaux, puis modifier le rendez-vous. Sélectionner **À affecter** dans le champ **Intervenant** pour libérer le créneau, ou choisir directement un remplaçant. Traiter les autres interventions ouvertes avant de désactiver le compte. La mise à jour conserve les affectations existantes. Les nouvelles échéances automatiques ne reprennent pas le nom enregistré sur un ancien contrat.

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

Les scénarios de contrôle du serveur et des formulaires s’exécutent avec `node --test test/temps.test.js test/attente-ui.test.js`.
