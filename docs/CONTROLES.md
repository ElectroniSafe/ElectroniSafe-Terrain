# Contrôles et suivi SAV

## Choisir les points à vérifier

Le responsable ouvre **Contrôles et SAV**, puis **Listes de contrôle**. Saisir un point par ligne pour les alarmes et pour la vidéo, jusqu’à vingt points différents par famille. Une liste vide désactive les nouveaux points de cette famille. Les libellés sont communs aux utilisateurs connectés. Ne jamais y inscrire de coordonnées, de code d’accès ou d’identifiant client.

Les points déjà renseignés sur une intervention gardent leur libellé, même si le modèle change ensuite. Si un point a disparu entre le téléchargement et la saisie, une nouvelle réponse sur ce point est refusée pour éviter un rapport ambigu. Une intervention ancienne peut être terminée sans contrôle.

## Renseigner une visite

1. Dans l’intervention en cours, déplier un équipement puis **Points de contrôle**. Cette section est disponible aussi dans les nouvelles tournées préparées sur le téléphone.
2. Choisir **Conforme**, **Défaut** ou **Non testé**. Laisser **Non renseigné** pour omettre un point. Une note et un justificatif peuvent compléter chaque résultat. **Photo** prend un cliché et le rattache à la ligne du matériel. Il est également possible de sélectionner une photo déjà présente sur cette ligne.
3. En cas de défaut réparé immédiatement, cocher **Défaut résolu sur place** et décrire la correction. Sans cette coche, la clôture ouvre un suivi SAV pour le défaut. Un brouillon ne déclenche rien. En mode hors connexion, le dossier est créé lors de la synchronisation effective.
4. Relire les résultats, notes et photos avec le client. Ils figurent sur le rapport signé, l’archive et le PDF. Les commentaires internes du SAV restent séparés du rapport client.

Un justificatif est associé par son rang parmi les six photos de l’équipement. Le rapport le conserve selon les règles normales de conservation des photos. Le SAV n’enregistre aucune copie supplémentaire et mentionne quand le cliché n’est plus disponible.

## Suivre les anomalies

Dans **Contrôles et SAV**, la recherche porte sur les sites et les appareils. Le filtre permet de retrouver les dossiers en cours, clôturés ou refusés. Les urgences apparaissent en premier. On peut aussi ouvrir les suivis depuis le rapport d’origine.

Le responsable attribue une priorité et un responsable, puis renseigne si nécessaire la pièce à commander ou la référence du devis. Les champs suivent une commande ou un devis existant. Ils ne déclenchent aucun achat ni envoi commercial. Chaque mise à jour conserve son auteur, sa date, son état et ses détails.

**Dépannage planifié** crée un vrai rendez-vous pour le responsable choisi avec un jour, une heure et une durée en minutes. Les contraintes du planning s’appliquent. Un second enregistrement ne duplique pas la visite. Déplacer ou retirer le dépannage depuis le planning. La clôture du dépannage passe le dossier à **Dépannage à vérifier**. Le responsable confirme la résolution ou le refus avec un motif. Le rapport initial reste inchangé.

## Accès et conservation

Le responsable gère les listes, les attributions et les changements d’état. Un technicien voit uniquement les suivis dont il est à l’origine ou responsable, sous réserve de son droit de consulter le rapport source. Seul un responsable affecté peut ajouter un commentaire de technicien sur un dossier encore ouvert. L’historique affiché au technicien exclut les commentaires des autres, les références de devis et les données de commande. Les droits habituels contrôlent les photos et le téléchargement du PDF.

Les suivis sont conservés dans la base de l’entreprise avec un lien vers l’intervention. L’archivage du site ou la suppression du rapport d’origine supprime le suivi et son historique. Les résultats des contrôles dans le rapport suivent la durée de conservation des rapports.

Vérifications locales avec `node --test test/controles.test.js test/sync-mobile.test.js test/droits-tournee.test.js`.
