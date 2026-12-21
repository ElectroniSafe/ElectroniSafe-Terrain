# Contrats et organisation

Cette option ajoute un outil au responsable et une consultation limitée aux techniciens. Les documents de vente restent dans Facturation. Le serveur vérifie la session, l’activation et le rôle à chaque requête.

## Essai local

Lancer `node scripts/essai.js --suite` depuis la copie de travail. Utiliser uniquement des exemples fictifs. L’instance de démonstration garde ses saisies en mémoire jusqu’à sa fermeture.

1. Dans Outils, ouvrir Contrats et organisation. Définir un cadre pour un client ayant un contrat actif. Vérifier les quotas, la périodicité et les délais en minutes.
2. Dans Dépannage, qualifier une panne. Enregistrer la prise en charge puis l’arrivée et le rétablissement, ou une assistance autorisée. Ouvrir le bilan.
3. Dans Équipe, préparer une habilitation puis une exigence de même libellé. Tester un remplacement sur une journée comportant des visites planifiées. Comparer les propositions avant de valider. Vérifier les éléments manquants dans Départs.
4. Dans Encaissements, ouvrir Factures et avoirs. Définir l’émetteur fictif et préparer un acompte avec son accord. Continuer le même lot pour la situation et le solde. Revenir aux encaissements pour tester un échéancier.
5. Pour contrôler le relevé, utiliser un CSV UTF-8 sans en-tête. Chaque ligne contient une référence d’opération stable sans donnée bancaire personnelle, une date AAAA-MM-JJ, un montant en euros et éventuellement le numéro de facture. Séparer les champs par des points-virgules. Vérifier les correspondances avant validation.

## Vérification par fonction

Chaque identifiant correspond à un test dans `test/engagements.test.js` ou `test/engagements-factures.test.js`.

| Référence | Ce que le responsable peut faire                                                                                  | Condition ou limite                                                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F036      | Définir une règle client puis une exception par site à date d’effet.                                              | La règle locale prime. Chaque contrat a ses propres quotas.                                                                                                    |
| F037      | Suivre visites, dépannages, minutes, trajets, piles et batteries.                                                 | Rapports clos et assistances enregistrées. Les minutes de visite sont arrondies à la minute supérieure.                                                        |
| F038      | Constater un dépassement, justifier le refus ou saisir l’accord sur le montant.                                   | Le technicien voit les soldes de ses interventions ouvertes avec le droit contrats. L’accord chiffré exige aussi le droit tarifs. Aucune émission automatique. |
| F039      | Repartir du forfait de base ou reprendre une fois le reliquat de la période précédente.                           | Le report autorisé doit être confirmé. Les corrections ultérieures du passé ne recalculent pas le report.                                                      |
| F040      | Suivre trois échéances tenant compte de la gravité et des plages de service.                                      | Heures locales du serveur. Saisir les jours de fermeture, y compris les jours fériés.                                                                          |
| F041      | Suspendre puis reprendre sur motif prévu au contrat.                                                              | Une suspension ne modifie pas une étape déjà franchie.                                                                                                         |
| F042      | Voir les priorités, le responsable, le relais et l’historique des délais.                                         | L’écran Dépannage ouvert se rafraîchit chaque minute. Aucun message extérieur.                                                                                 |
| F043      | Consulter les proratas à partir du montant du contrat et les périodes modifiées.                                  | Prévision plafonnée à 240 périodes par contrat. Émission manuelle.                                                                                             |
| F044      | Qualifier les symptômes, risques et disponibilités pour un site couvert.                                          | Les doublons sont détectés sur le même appareil et le même intitulé.                                                                                           |
| F045      | Enregistrer l’autorisation, la durée, la conclusion et le tarif horaire.                                          | Montant avant forfait. Les minutes sont décomptées du solde, sans création d’une visite.                                                                       |
| F046      | Lier devis accepté et commande, voir les réservations de la visite du devis et les réceptions.                    | Le rapprochement avec la commande est déclaré par le responsable. La réception complète propose un rendez-vous.                                                |
| F047      | Retrouver les incidents du même appareil, relier la récidive à un incident et une visite passée.                  | Le lien ne modifie aucun rapport antérieur.                                                                                                                    |
| F048      | Regrouper les signalements par cause déclarée sans fusionner les échanges.                                        | Lecture au seul responsable, correspondance sur le libellé exact.                                                                                              |
| F049      | Calculer le bilan par date d’ouverture et lire les motifs de retour.                                              | Les attentes non terminées et dossiers ouverts sont distingués. Aucun classement individuel.                                                                   |
| F050      | Enregistrer les habilitations datées et exiger une qualification pour un site.                                    | Les exigences et titres sont comparés par libellé. Contrôle du justificatif par le responsable.                                                                |
| F051      | Saisir une permanence et son relais puis transmettre un incident depuis Dépannage.                                | Relais manuel. Une permanence ne vaut pas autorisation de dépasser les horaires.                                                                               |
| F052      | Simuler puis répartir les visites d’un absent.                                                                    | Contrôle d’ensemble avant enregistrement. La liste présente les clients à prévenir.                                                                            |
| F053      | Réserver une ressource ou déclarer son indisponibilité, transfert inclus.                                         | Un même outil doit garder le même identifiant. Libérer avant de déplacer sa visite.                                                                            |
| F054      | Placer une visite non attribuée en attente et proposer un créneau compatible.                                     | L’accord doit être confirmé. Une proposition périmée est refusée.                                                                                              |
| F055      | Examiner pièces, habilitations, rendez-vous, accès, outillage et documents.                                       | Les quatre derniers contrôles sont déclaratifs. Préparation sur les 30 prochains jours.                                                                        |
| F056      | Comparer deux répartitions, les trajets ajoutés et les échéances menacées.                                        | Les binômes restent ensemble et sont signalés à revoir. Les urgences utilisent la simulation de Pilotage. Distances locales estimées, sans trafic en direct.   |
| F079      | Émettre plusieurs acomptes et déduire le cumul du solde.                                                          | Utiliser un identifiant unique pour chaque lot indépendant.                                                                                                    |
| F080      | Émettre des situations avec cumul approuvé et contrôle du budget de chantier connu.                               | Un taux de TVA par lot. Les montants des lots déjà ouverts sont fixes. Créer un autre lot pour le supplément accepté.                                          |
| F081      | Corriger des lignes ou des quantités et limiter l’avoir suivant au reliquat.                                      | Pour un acompte ou une situation, annuler la dernière pièce du lot avant réémission.                                                                           |
| F082      | Répartir le total en 2 à 48 échéances sur quatre ans et imputer les paiements.                                    | Imputation chronologique, avoirs compris. L’échéance initiale du PDF reste inchangée.                                                                          |
| F083      | Préparer une relance après 1, 8 et 30 jours de retard et tracer le contact.                                       | Aucun envoi automatique. Un litige bloque les relances.                                                                                                        |
| F084      | Comparer un relevé de virements avec les soldes, puis confirmer une sélection.                                    | Correspondance sur le solde exact. 500 lignes au maximum, sans conservation du fichier. Garder la même référence stable à chaque import.                       |
| F085      | Repérer des visites closes sans facture, contrôler les liens au forfait, devis et lots, justifier les exclusions. | Les documents externes et factures libres exigent une vérification manuelle. Une exclusion ne masque pas un doublon détecté.                                   |

## Données, accès et purge

Le responsable traite ces informations pour exécuter les contrats, organiser le travail et suivre la facturation. La consultation du technicien ne contient ni échanges, ni justificatifs, ni relevé. Aucun relevé bancaire intégral, code d’accès, numéro de compte ou document nominatif ne doit être saisi dans les champs libres. Le calcul de trajet reprend les positions configurées. Il ne suit pas le téléphone.

Les dossiers supplémentaires utilisent `extension_records` dans le domaine `engagements`. Ils suivent la sauvegarde, le chiffrement et la purge des dossiers existants. Un changement de client ou l’archivage du site retire les dossiers rattachés au site. Les délais ci-dessous sont des paramètres techniques à valider avant exploitation.

| Dossier                                                      | Limite appliquée                                                                                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Cadres, reports, décisions de dépassement, exigences du site | 3 650 jours après création                                                                                                            |
| Incident et historique, assistance                           | 1 095 jours après la dernière mise à jour du dossier concerné                                                                         |
| Référence de justificatif d’habilitation                     | Fin de validité plus 365 jours, au plus 3 650 jours après saisie                                                                      |
| Astreinte, réservation, liste d’attente, contrôle de départ  | 550 jours après saisie                                                                                                                |
| Exclusion de facturation                                     | 365 jours                                                                                                                             |
| Relances, litige et échéancier                               | 365 jours après la dernière modification ou la dernière échéance future, dans la limite de 1 830 jours après modification             |
| Acomptes, situations, avoirs et règlements                   | Conservation des factures existantes. La dernière correction et le dernier paiement décalent ensemble le point de départ de la purge. |

Le relevé est lu par le navigateur. Les champs sélectionnés pour la comparaison sont transmis au serveur de l’entreprise. Après confirmation, le paiement conserve la date, le montant, le mode de règlement et une empreinte de la référence d’opération. Le fichier et les lignes sans correspondance ne sont pas archivés. Le journal enregistre les actions de gestion. Aucun nouveau prestataire.

## Contrôles reproductibles

- `node --test test/engagements.test.js test/engagements-factures.test.js test/facturation.test.js`
- `node scripts/recette-engagements.js` ouvre Chrome en local à 390 × 844 avec les requêtes extérieures bloquées. Le script exerce un cadre, un dépannage, une assistance, une habilitation, la navigation et un acompte.

Les essais utilisent des données fictives. Ils ne valident ni une installation de production, ni un téléphone physique, ni Edge 86, ni les mentions fiscales d’une entreprise réelle.
