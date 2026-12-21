# Parc et atelier

Activez les extensions et la suite dans la copie d’essai, puis ouvrez **Outils → Parc et atelier**. La copie de démonstration se lance avec `node scripts/essai.js --suite`. Les données de démonstration disparaissent à l’arrêt.

Le responsable prépare les modèles au catalogue et les composants dans le carnet de santé. Il complète les références puis ouvre le dossier d’un site. Le technicien interne retrouve les sites autorisés, les procédures validées et ses passations. Pour voir les raccordements ou les documents internes, il lui faut aussi une autorisation du responsable sur ce site. Son retrait prend effet à la prochaine requête. Seul le responsable publie, corrige les stocks, organise les prêts et lance les achats.

Le serveur vérifie la session, les rôles et le périmètre à chaque demande, y compris après lecture d’un formulaire. Les opérations portant sur un état périmé sont refusées. Rechargez l’écran et rapprochez les changements. Les écritures et les consultations techniques sont journalisées sans recopier les textes, les raccordements ou les signatures dans le journal.

## Correspondance avec les essais

Chaque ligne a un test du même numéro dans `test/patrimoine.test.js`.

| N°   | Parcours et résultat contrôlé                                                                                                                                                                                                           |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F057 | Confirmer un remplacement de composant pour la visite ouverte du jour. Renseigner les travaux sur sa ligne de rapport. La clôture recale seulement le cycle confirmé, si sa version et la visite correspondent encore.                  |
| F058 | Dans Références, renseigner la source datée, la fin de vente, la fin du support et les pièces. Une date laissée vide reste inconnue.                                                                                                    |
| F059 | Dans le site, noter la génération, le milieu et la version observée. Une différence avec la référence appelle une vérification humaine.                                                                                                 |
| F060 | Choisir un autre modèle et renseigner les contraintes de compatibilité. Sans validation explicite, l’alternative reste à vérifier.                                                                                                      |
| F061 | Préparer une campagne sur les références en alerte. Terrain conserve des propositions par site actif et n’envoie rien.                                                                                                                  |
| F062 | Fiabilité regroupe les lignes de visites terminées par marque, modèle, génération et environnement. Les dates, effectifs et déposes datées expliquent la moyenne.                                                                       |
| F063 | La projection à 90 jours distingue échéances, estimations à partir de trois intervalles observés et quantités non datées. Les réservations réduisent le disponible du dépôt principal. Les commandes attendues réduisent le besoin net. |
| F064 | Classer les documents par site, bâtiment, catégorie et titre. Une nouvelle validation crée une version. L’habilitation individuelle est révocable.                                                                                      |
| F065 | Reprendre le câble et le port d’un appareil remplacé. L’ancienne affectation reste consultable après confirmation.                                                                                                                      |
| F066 | Saisir le réseau et une IPv4 déclarée ou un coffret et un port. Les doublons sont refusés dans le même périmètre.                                                                                                                       |
| F067 | Déclarer groupe, pièce, zone et entrée. Un changement de localisation ou une dépose signale une liaison à vérifier.                                                                                                                     |
| F068 | Choisir les dernières versions expressément autorisées, prévisualiser le contenu, retirer une pièce et télécharger le texte de remise. Les plans, schémas et raccordements restent internes.                                            |
| F069 | Publier une procédure par référence. Une correction proposée par le technicien exige relecture et publication par le responsable.                                                                                                       |
| F070 | N’inclure que les procédures autorisées des appareils de la tournée et encore valables. La copie chiffrée expire sous 24 heures. Une empreinte détecte les changements à la reconnexion.                                                |
| F071 | Examiner les besoins des devis acceptés avant de valider la commande interne. La répartition des stocks et commandes suit l’ordre d’acceptation. Les lignes non rapprochées restent à examiner.                                         |
| F072 | Créer un dépôt, expédier, réceptionner ou renvoyer les quantités. Une réservation au dépôt secondaire est liée à une visite. Pour la libérer, ressaisir zéro.                                                                           |
| F073 | Après inventaire, renseigner les écarts. Les deux conducteurs confirment chacun le chargement. Un mouvement invalide la passation en attente. Aucun relevé de position.                                                                 |
| F074 | Compter une référence ou une famille de 100 références maximum. Le responsable doit justifier chaque écart. Un mouvement impose de recompter.                                                                                           |
| F075 | Dans le site, lire ou saisir le code du lot enregistré en logistique. La pose vérifie compatibilité et doublons. Le débit de stock reste dans la clôture habituelle.                                                                    |
| F076 | Rappeler un lot et suivre les réponses. Proposer une visite non affectée. La référence entière reste bloquée dans les stocks tant que le solde rappelé n’est pas retiré. Terminer d’abord les transferts.                               |
| F077 | Inscrire une série, recueillir l’accord et la signature, imprimer le bon PDF, surveiller la date de récupération puis déclarer le retour. Le prêt reste archivé.                                                                        |
| F078 | Déclarer l’envoi en atelier, le diagnostic, le devis éventuel, la réception et un éventuel échange de série. Contrôler et valider avant de prêter à nouveau.                                                                            |

## Registre et conservation

Les données sont dans `extension_records` avec une échéance, sans table ni prestataire supplémentaire. La sauvegarde et le transfert chiffré existants couvrent cette table. Les entrées expirées sont exclues des lectures puis supprimées par la purge de `lib/conservation.js`. Les données liées au site sont retirées en cas d’archivage, de suppression ou de transfert du site.

| Finalité                                                                      | Durée maximale depuis l’écriture ou la dernière actualisation            |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Confirmation de travaux en attente                                            | 2 jours                                                                  |
| Habilitation technique, correction d’article proposée et inventaire           | 90 jours                                                                 |
| Proposition de modernisation                                                  | 180 jours                                                                |
| Passation nominative                                                          | 30 jours en attente, 180 jours après clôture ou annulation               |
| Réservation secondaire et réponse au rappel                                   | 365 jours, disponibilité limitée à la date de visite pour la réservation |
| Relevé, référence, historique de travaux, procédure, document et raccordement | 1 095 jours, sous réserve de validité plus courte                        |
| Commande, transfert, prêt signé et réparation                                 | 1 095 jours                                                              |
| Lot, traçabilité et retrait physique                                          | 1 825 jours                                                              |
| Dépôt, quantité, série prête à louer ou à réparer et cycle de composant       | 3 650 jours                                                              |

## Limites et vérifications

Les dossiers acceptent du texte vérifié ou des références de documents dont la diffusion est autorisée. Les fichiers de plans restent dans le carnet de santé existant. Ne saisissez aucun secret ni donnée inutile. Relisez chaque pièce avant sa remise. Les commandes internes et campagnes nécessitent une démarche humaine auprès du fournisseur ou du client. L’association aux modèles repose sur les références saisies. La quarantaine exige un rapprochement physique. Une signature manuscrite est conservée avec le bon, sans certification externe.

Les essais automatisés utilisent des données fictives. Lancez `node --test test/patrimoine.test.js` puis `node scripts/recette-patrimoine.js` avec Chrome installé pour vérifier le parcours mobile. Le script utilise la démonstration locale en mémoire et refuse les autres destinations. La lecture par caméra réelle, les gestes sur téléphone physique, Edge 86 et l’exploitation sur place restent à vérifier.
