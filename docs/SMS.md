# Invitations et rappels par SMS

Les SMS sont désactivés à l’installation. La démonstration et les instances suspendues ne peuvent pas envoyer de message. Le responsable du serveur choisit la passerelle. Seul le responsable de l’entreprise peut déclencher des envois et programmer les rappels.

## Choisir une passerelle

Utiliser une passerelle HTTPS privée compatible avec le protocole décrit ci-dessous. Elle relaie les SMS auprès de l’opérateur choisi par l’entreprise. Son exploitation, ses tarifs, les restrictions de destinataires et le traitement des oppositions à la réception relèvent de l’exploitant. Terrain ne lit pas les réponses par SMS. La passerelle doit bloquer les destinataires ayant demandé l’arrêt auprès de l’opérateur et l’entreprise doit enregistrer ces retraits dans Terrain.

Configurer les valeurs suivantes dans l’environnement du service, puis redémarrer.

| Réglage                  | Valeur                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_ORIGIN`          | Origine HTTPS publique de l’instance, sans chemin                                                                                     |
| `TERRAIN_SMS_ENABLED`    | `1` pour activer le canal. Tout autre réglage le désactive                                                                            |
| `TERRAIN_SMS_URL`        | URL HTTPS de la passerelle, sans identifiant, paramètre de requête ni fragment                                                        |
| `TERRAIN_SMS_TOKEN_FILE` | Chemin absolu vers un fichier externe au logiciel, lisible par le compte de service et contenant uniquement le jeton de la passerelle |

Le jeton est lu au démarrage puis à chaque tentative. Le fichier est limité à 4 096 octets. Employer un jeton Bearer d’au moins 16 caractères. Ne pas l’inscrire dans une URL, le dépôt, la base ou les journaux. Si la configuration est incomplète ou illisible au démarrage, le canal reste désactivé.

### Contrat de transport

- Terrain envoie une requête `POST` en HTTPS, avec un délai de dix secondes. Les redirections sont refusées.
- Les en-têtes sont `Content-Type: application/json`, `Authorization: Bearer …` et `Idempotency-Key`. La dernière valeur identifie le message à dédupliquer côté passerelle. Deux demandes pour une même clé doivent produire au plus un envoi.
- Le corps JSON a deux champs texte. `to` contient le téléphone au format international, `text` contient le message complet. L’expéditeur est réglé sur la passerelle. Vérifier sa prise en charge des accents, des liens et des messages en plusieurs segments.
- La passerelle doit répondre **HTTP 202** après acceptation durable de l’envoi. Le corps de réponse est ignoré. Une erreur, une coupure ou tout autre statut produit la mention **À vérifier auprès de la passerelle**. L’acceptation ne garantit pas la réception sur le téléphone.

Configurer les journaux du relais et du serveur pour exclure les en-têtes d’autorisation, les corps de requête et les liens personnels. Désactiver la réécriture, le raccourcissement et le suivi des liens. Vérifier la configuration dans un environnement isolé avec une passerelle de test sans distribution avant l’ouverture du service.

## Recueillir l’accord et envoyer

1. Vérifier le téléphone de la fiche du site. En France, les mobiles en 06 ou 07 sont convertis au format international. Ailleurs, saisir le numéro international avec `+` ou `00`. Le téléphone de la fiche client ne sert pas de remplacement.
2. Dans **Espace client → SMS de rendez-vous**, sélectionner le site et vérifier les derniers chiffres. Le responsable peut enregistrer un accord écrit ou un accord téléphonique déjà consigné. Conserver la preuve séparément. Le client peut également autoriser ou retirer les SMS dans l’onglet **Rendez-vous** de son espace. Cette autorisation couvre uniquement les invitations, confirmations et rappels liés au site.
3. Pour une invitation, créer un lien temporaire depuis **Espace client**, puis confirmer **Envoyer le lien par SMS**. Cette action est manuelle. Le relais et le destinataire reçoivent le lien complet, qui donne accès aux documents et permet de donner un accord. Vérifier l’identité du destinataire et choisir une durée adaptée. Si cette transmission ne convient pas, communiquer le lien par un autre canal.
4. Pour une visite à venir attribuée, choisir **Confirmer par SMS** ou **Rappeler par SMS**. Le message indique l’entreprise et le créneau. Aucun lien personnel, adresse de site, nom de technicien ou détail des équipements n’est inclus. La confirmation envoyée par l’entreprise ne vaut pas réponse du client.
5. Pour automatiser les rappels, sélectionner un délai de 24, 48 ou 72 heures et confirmer. Le calcul utilise les heures locales du serveur pour le planning et retranche la durée choisie. Vérifier son fuseau horaire. La file lance un contrôle par minute et accepte un retard inférieur à une heure, y compris à l’activation ou après redémarrage. Passé ce délai, elle laisse le responsable décider d’un rappel manuel.

Un créneau déplacé est recalculé. Une visite terminée, sans intervenant actif habilité ou avec une demande de changement en attente n’est pas envoyée. Chaque tentative est enregistrée avant transmission. Il y a au plus une confirmation et un rappel par rendez-vous et horaire, et une invitation par lien. Un rappel manuel remplace celui prévu automatiquement. Une tentative interrompue n’est jamais répétée automatiquement. Vérifier son résultat auprès de la passerelle avant une nouvelle prise de contact.

## Retrait et confidentialité

Le retrait arrête les prochains SMS et désactive la programmation. Un message déjà transmis au relais ne peut pas être rappelé. Changer le numéro, le contact, le pays ou le rattachement du site annule l’accord. Modifier le numéro révoque également le lien personnel du site. Après restauration d’une sauvegarde, vérifier à nouveau l’accord avant de réactiver les envois.

L’état de l’accord, son origine et sa date sont conservés sans copie supplémentaire du téléphone. Le journal des actions identifie l’acteur et la fiche concernée. Les traces d’envoi conservent le type, la date, le résultat et une empreinte de déduplication. Elles ne contiennent ni le texte du message, ni le téléphone, ni le lien personnel, ni la réponse du prestataire. Elles sont purgées au démarrage et par la file active 90 jours après la visite ou l’invitation.
