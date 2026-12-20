# Abonnements SIM

Le responsable ouvre **Abonnements SIM** pour suivre les forfaits liés aux équipements. Terrain gère les dates et les montants de suivi. Aucune opération n’est envoyée aux opérateurs. L’activation réelle, le renouvellement contractuel, la résiliation et la facturation restent à vérifier auprès des interlocuteurs concernés.

## Renseigner une ligne

1. Dans la fiche d’équipement ou pendant l’intervention, relever le numéro imprimé sur la carte, appelé ICCID. Les emplacements SIM 1 et SIM 2 sont suivis séparément. Le technicien conserve son droit existant de modification des cartes.
2. Dans **Abonnements SIM**, retrouver la carte par site, appareil ou quatre derniers chiffres. Si un même ICCID est présent sur plusieurs appareils actifs, vérifier les fiches avant toute association.
3. Choisir **Ajouter l’abonnement**. Saisir l’opérateur, la date d’activation, l’échéance incluse, la période de renouvellement en mois et le préavis. Le numéro de la ligne téléphonique est facultatif. Il est distinct de l’ICCID.
4. Si nécessaire, renseigner l’achat et la refacturation en euros HT par mois. Laisser une case vide si le montant est inconnu. Zéro signifie gratuit. Ne saisir aucun code confidentiel.

Les informations de forfait, les prix et l’historique sont réservés au responsable sur le serveur. Ces données restent séparées de la fiche consultée par les techniciens, des rapports et de la tournée hors ligne.

## Suivre les échéances

Le filtre **À vérifier** regroupe les échéances proches ou dépassées, les cartes retirées, les rattachements en attente et les doublons. Le préavis est réglable entre 0 et 180 jours, avec 30 jours par défaut. Les alertes s’affichent dans cet écran.

- **Renouveler** reporte l’échéance d’une période de 1 à 120 mois. Si la date reste passée, Terrain ajoute le nombre de périodes nécessaire pour rattraper le retard.
- **Reconduction automatique dans Terrain** est facultative. À l’ouverture de l’écran par le responsable, le serveur actualise les forfaits actifs reconduits dont l’échéance est dépassée. Les lectures seules ne changent aucune date. Une entreprise en consultation seule peut consulter les échéances sans les reporter. Aucun traitement ne s’exécute en arrière-plan.
- La date de fin est incluse. Une reconduction mensuelle au 31 janvier passe au dernier jour de février puis revient au 31 mars. La date de référence est celle du serveur.
- **Arrêter le suivi** suspend les reconductions dans Terrain. Une réactivation nécessite une confirmation. Vérifier séparément la résiliation auprès de l’opérateur.

## Changer une carte et conserver la bonne association

Lorsqu’un intervenant retire une carte ou remplace un appareil, le forfait précédent est détaché et sa reconduction automatique est suspendue. La nouvelle carte ne reprend aucun tarif. L’ancienne ligne reste visible afin que le responsable vérifie les prélèvements et décide de la suite.

Si la même carte réapparaît sur le même site, le responsable peut **Rattacher** son forfait après vérification. Pour préserver l’historique, effectuer le rattachement avant de supprimer la fiche de l’ancien équipement. Un déplacement vers un autre site ne transfère aucune donnée commerciale.

## Historique et effacement

Terrain rapproche l’ICCID et le site par une empreinte interne. La table d’abonnements conserve également les quatre derniers chiffres pour faciliter les contrôles. L’ICCID complet reste dans le parc selon les droits existants. La ligne téléphonique figure dans les données courantes du forfait et n’est pas recopiée dans les événements.

L’historique est limité aux 100 derniers événements par abonnement. Il retrace les modifications, retraits, rattachements et renouvellements avec les échéances et montants disponibles. Le journal des actions référence les enregistrements sans y recopier les lignes téléphoniques ou le numéro complet des cartes.

**Effacer** supprime le forfait et son historique. L’ICCID reste sur la fiche d’équipement tant qu’il y est renseigné. La suppression ou l’archivage du site ou de l’équipement de rattachement efface les données commerciales associées. Un simple retrait d’une carte maintient son historique pour permettre le contrôle du contrat. Effacer les anciennes lignes quand elles ne sont plus nécessaires.
