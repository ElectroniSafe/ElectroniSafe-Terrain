# Ma journée

L’accueil simplifié du technicien est facultatif. Pour l’essayer sur une base de démonstration en mémoire, lancez `node scripts/essai.js --simplicite`, ouvrez l’adresse locale et choisissez le profil du technicien dont la visite est en cours. Fermez le programme pour oublier les essais.

## Préparer le départ

- **Ma journée** affiche les visites affectées au compte connecté, même quand son titulaire a le droit de voir le planning de l’équipe. La première carte affiche le site, ses équipements, l’horaire et la durée prévue. Elle donne accès aux itinéraires déjà proposés par Terrain. L’adresse est transmise au service de cartographie choisi quand vous ouvrez le lien. Le total prévu sur site exclut les trajets.
- **Reprendre l’intervention** donne la priorité à une visite dont le chronomètre tourne, puis à la visite active la plus récente, même la veille. Les autres visites actives restent accessibles. S’il ne reste aucune visite active, la prochaine visite peut être prévue un autre jour. Vérifiez la date. La reprise utilise le dernier enregistrement disponible. Appuyez sur **Enregistrer** avant de quitter une saisie.
- **Accès et consignes** distingue les notes du site des instructions propres à la visite. Le responsable peut y signaler un accès difficile, du matériel à prévoir ou une contrainte de stationnement. Évitez les codes secrets et les renseignements personnels inutiles.
- **Mon chargement du matin** reprend les calculs des stocks pour les visites ouvertes du jour. Vérifiez les pièces réservées et les piles ou batteries à échéance ou sans date fiable. Une référence non suivie et un manque au dépôt sont signalés séparément. Les pièces non réservées ne sont pas déduites d’un texte libre. Ouvrez **Vérifier mon chargement** pour ajuster les quantités et confirmer le transfert. L’affichage seul ne déplace aucun article. Si la rubrique Stocks est masquée, la liste ne se charge pas.

## Intervenir sur le site

1. **Intervention guidée** propose six étapes, de l’arrivée à la clôture. Choisissez une étape, puis l’appareil si nécessaire. Le bouton **Étapes** retourne au guide. Les travaux enregistrés suggèrent où reprendre. Chaque vérification, démarrage du chronomètre et validation reste à votre initiative.
2. **Actions rapides** demande confirmation. Sur un appareil, **Tout contrôlé** affiche les points vierges avant de les marquer conformes. Utilisez cette commande seulement après avoir effectué ces contrôles. Les résultats existants, les défauts, les points non testés et les saisies partielles restent intacts. Pour les piles ou batteries, la sélection groupée concerne uniquement les références configurées hors appareils à remplacer. Relisez chaque quantité et les références avant enregistrement.
3. **Dicter les travaux** ajoute le texte à la ligne du matériel choisi. **Dicter la conclusion** reste disponible sur le rapport. La dictée exige un moteur français local déjà disponible sur l’appareil et une autorisation du microphone. Aucun audio n’est conservé par Terrain ni transmis à un service de transcription. Relisez le texte. Si le navigateur ne propose pas cette fonction, utilisez le clavier.
4. **Comparer avant / après** apparaît à partir de deux photos sur le même équipement dans la même intervention, y compris dans le rapport enregistré. Sélectionnez les deux photos à comparer. La première et la dernière sont proposées à l’ouverture. Aucun ordre chronologique n’est certifié. La comparaison ne modifie ni les justificatifs ni le PDF destiné au client.

La signature et la clôture utilisent toujours les contrôles du rapport, dont le droit de clôturer sans signature. Un technicien autorisé retrouve également le bouton de tournée hors ligne. Les nouveaux raccourcis et le chargement du matin appartiennent à l’interface en ligne. Ils ne créent aucune copie supplémentaire dans la tournée.

## Données et vérifications

Cette vue réutilise les sites, visites, équipements, observations, photos et mouvements de stocks déjà gérés par Terrain. Le guide et la comparaison ne sont pas enregistrés. La conservation, l’export, la purge et les sauvegardes des dossiers d’origine restent applicables. Aucune nouvelle table ni trace de navigation du salarié n’est ajoutée.

- `node --test test/journee.test.js` contrôle les filtres par compte, les droits, la reprise et les raccourcis.
- `node scripts/recette-journee.js` utilise Chrome et la démonstration locale. Il reproduit une saisie sur écran de téléphone, l’annulation et la confirmation des actions, la comparaison, la reprise après actualisation et la clôture. Les images sont synthétiques. Le moteur vocal est simulé. Le script bloque les requêtes vers l’extérieur et ne lance aucun guidage réel.
