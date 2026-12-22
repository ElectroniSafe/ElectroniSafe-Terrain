# L’espace client sur téléphone

Cette option complète la relation client de Terrain. Les installations existantes conservent leur fonctionnement tant que les extensions, la suite et l’option `TERRAIN_SIMPLICITE` ne sont pas toutes activées ou que le module du portail est masqué. Une fois les nouveautés désactivées, le responsable garde la main sur les comptes et les demandes depuis les écrans habituels.

## Préparer une étiquette d’assistance

1. Dans **Relation client**, accordez le droit **Assistance** à un compte nominatif pour le site. Transmettez l’invitation en privé. Le client active son compte avant de scanner l’étiquette.
2. Vérifiez que Terrain est ouvert à son adresse HTTPS habituelle, accessible au client. Dans **Code QR d’assistance à poser sur site**, choisissez le bon site et créez le code. Téléchargez le PNG. Conservez la bordure blanche pour l’impression. Testez-le avant de le poser.
3. Le client scanne l’étiquette, vérifie le domaine de son installateur et se connecte avec son compte. Il arrive sur **Assistance** pour ce seul site. Les autres rubriques restent accessibles par sa connexion habituelle selon ses droits.
4. Si l’étiquette est endommagée, réimprimez-la. Si elle doit être retirée, cliquez sur **Révoquer** ou **Remplacer ce code**. Le serveur invalide alors le code précédent, y compris pour les sessions ouvertes via cette étiquette dès leur prochaine requête. Un client qui scanne ensuite l’ancien code et saisit ses identifiants arrive sur son espace habituel, avec un message lui indiquant que ce code n’est plus valable ; le refus est inscrit au journal.

Le code contient l’adresse de la page et un identifiant aléatoire. Il ne contient aucun secret, aucune coordonnée du client ni aucun identifiant de session. Le fragment disparaît de la barre d’adresse. Les droits du compte sont revérifiés à chaque demande. Le code est généré localement, sans prestataire externe. Une connexion au serveur reste indispensable.

## Confirmer, consulter et demander

- Dans **Rendez-vous**, le client confirme en un clic la date affichée. S’il a demandé un changement, le bouton précise que conserver le rendez-vous initial annule cette demande. Le serveur refuse une confirmation périmée si le rendez-vous a changé ou si un autre interlocuteur vient de demander un déplacement.
- **Prochaine maintenance** présente la première maintenance attribuée et visible dans les rendez-vous. À défaut, une date future conseillée dans le dernier rapport pertinent peut apparaître avec une mention explicite. Une recommandation ne réserve aucun créneau.
- Dans **Rapports**, la chronologie rassemble les interventions partagées du titulaire actuel. Les dates, comptes rendus et PDF restent soumis aux droits du site. Les photos internes ne sont pas publiées.
- Dans **Assistance**, **Demander un devis** ouvre un formulaire. Le responsable retrouve la demande avec la mention « Demande de devis » dans le suivi SAV de l’espace client. Il peut répondre dans ce fil. L’envoi n’engage pas le client et ne crée aucune facture. Pour transmettre un devis chiffré ou accepter une proposition, le circuit commercial et ses autorisations restent inchangés.
- Dans **Relation client**, le responsable retrouve les réglages du message d’accueil, des horaires, de la couleur et du logo de l’entreprise. La couleur s’applique aussi aux commandes principales avec une couleur de texte adaptée. Le logo est commun aux rapports et à l’espace client.

## Registre et conservation

| Élément                                     | Utilité et destinataires                                                         | Durée et retrait                                                                                                                                                                                                  |
| ------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identifiant aléatoire lié au site           | Aiguiller les personnes autorisées vers le bon site. Gestion par le responsable. | 365 jours au maximum. Révocation ou remplacement immédiat. Suppression lors de l’archivage, de la suppression ou du transfert du site. Purge quotidienne des lignes expirées par `lib/conservation.js`.           |
| Session ouverte par étiquette               | Vérifier le compte et limiter les échanges à l’assistance du site.               | Mémoire du serveur, 20 minutes au maximum. Fermeture à la déconnexion ou à la prochaine connexion du compte. Aucun suivi de position.                                                                             |
| Objet et description d’une demande de devis | Suivi SAV du responsable et des personnes ayant accès à l’assistance du site.    | 180 jours après la dernière mise à jour, nettoyage à l’ouverture du service et lors des échanges dans l’espace client. Cinq demandes SAV et devis confondues par site sur 24 heures et douze ouvertes au maximum. |
| Réponse au rendez-vous                      | Calendrier client et responsable.                                                | Règles du rendez-vous existant. Nettoyage après le jour de la visite ou lors d’un changement de ses caractéristiques.                                                                                             |
| Apparence de l’espace                       | Accueil commun aux clients de l’entreprise.                                      | Message et couleur du portail pendant un an au maximum. Réinitialisation possible. Le logo suit le réglage existant des rapports.                                                                                 |
| Actions du responsable                      | Journaliser la création et le retrait des étiquettes avec la référence du site.  | Durée du journal de Terrain définie par `TERRAIN_AUDIT_DAYS`, 185 jours par défaut.                                                                                                                               |

Les dates de maintenance et la chronologie sont calculées sur les informations déjà autorisées. Les étiquettes sont incluses dans `extension_records`, les devis demandés dans `espace_requests`. Ces tables participent à l’export de l’entreprise, au chiffrement de la base et à sa sauvegarde. Les sessions restent hors des archives. Après restauration d’une ancienne sauvegarde, vérifiez les délégations et révoquez les étiquettes retirées depuis cette sauvegarde.

## Vérification locale

Avec Node 24, depuis la copie de travail, lancez `node --test test/relation.test.js`, puis `node scripts/recette-relation.js` si Chrome est installé. La recette utilise la démonstration en mémoire, une fenêtre mobile simulée et le décodeur local. Elle vérifie les pixels du QR affiché. La lecture d’une impression réelle reste à vérifier sur place.

Pour une démonstration manuelle, lancez `node scripts/essai.js --simplicite`. L’adresse locale affichée ne fonctionne que sur le poste de démonstration. Ne collez pas sur un site les codes générés avec cette adresse locale.
