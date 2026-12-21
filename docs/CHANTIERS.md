# Études, chantiers et remise en service

Accès depuis le menu des outils métier avec les extensions et la suite 0.7 activées. Le responsable voit les affaires, études, calculs, dépenses et réceptions. Un technicien interne ne voit le chantier que pendant son affectation à une visite ouverte du chantier. Le chef voit les contributions de son équipe pour assembler le rapport, sans les coûts. Un intervenant externe ne reçoit aucun accès à ces dossiers.

## De la demande au chantier

1. Dans **Prospects**, saisir le besoin, l’origine, la prochaine action et l’interlocuteur interne. Pour convertir, sélectionner un titulaire et ses sites ou renseigner les nouvelles adresses. L’application signale les homonymes et les courriels identiques. Un choix explicite reste nécessaire. La conversion ne fusionne aucune fiche à votre place.
   Sur demande d’un prospect, **Extrait personnel** affiche ses données détenues et leur échéance de conservation. **Effacer** retire la fiche. Le journal ne garde que l’action, le compte du responsable et l’identifiant aléatoire de la fiche. Cocher **Ne pas relancer** inscrit une empreinte salée du courriel et du téléphone dans la liste d’opposition. Une nouvelle saisie avec le même courriel ou le même téléphone reste marquée « Ne pas relancer » et un avertissement s’affiche. Seule la case de retrait, cochée à la demande de la personne, lève l’opposition.
2. Préparer un niveau dans **Études et offres**. Indiquer les zones non visitées, les contraintes et les accès sans code secret. Si une image autorisée est utilisée, masquer toute information non indispensable avant envoi. Saisir une longueur connue et choisir ses deux extrémités. Placer les appareils en touchant le dessin, tracer les liaisons et compléter les montées et réserves en mètres. Sans échelle ou métrage manuel le total reste inconnu.
3. Chaque placement représente un appareil du catalogue actif. Renseigner ses temps et prix. Pour les accessoires, saisir une ligne par référence en séparant la désignation, la quantité et le prix par des barres obliques. Les totaux sont recalculés à l’enregistrement.
4. **Chiffrer** reprend un ou plusieurs niveaux. Les minutes s’appliquent au tarif horaire. Une variante est une offre concurrente. Une révision retire le devis qu’elle remplace. Un avenant porte seulement sur les travaux supplémentaires. Utiliser une étude distincte pour les ajouts. La proposition reste privée jusqu’au partage dans le menu commercial. L’acceptation d’une variante retire ses concurrentes.
5. Ouvrir un chantier à partir d’un devis accepté. Renseigner ses phases dans l’ordre et la quantité à terminer pour chaque phase. La phase suivante devient planifiable après achèvement du préalable. Réserver les intervenants et le chef ensemble. Chaque membre ouvre sa visite depuis le planning et utilise son chronomètre habituel. Le cumul de main-d’œuvre ne doit pas être confondu avec la durée du créneau commun.
6. Sur place, saisir l’avancement avec le lieu, les difficultés et les consignes utiles. La pose enregistre un élément réel sur une visite active. Seul le responsable peut approuver une substitution. Renseigner séparément les coûts par référence unique. Le coût horaire interne du chantier est commun aux intervenants. Les chronos sont la source du temps. Le responsable confirme les autres coûts après contrôle.
7. Chaque membre transmet sa contribution avant clôture. Le chef relit les observations et les images de coordination, puis valide le texte commun. Ce texte doit être repris dans la conclusion de sa visite avant signature. Les photos de coordination sont internes. Les photos destinées au rapport restent rattachées aux lignes de matériel de la visite.

## Dimensionnement

La simulation se fait avec les valeurs saisies sans connexion aux appareils. Un champ vide signifie que l’information manque. Les limites sont celles des équipements documentés par l’utilisateur. Le taux de compression, l’activité réelle, les pertes et les variations de débit peuvent modifier les résultats.

- Le stockage utilise les débits moyens en Mbit/s, les heures quotidiennes et les jours saisis, avec unités décimales et capacité utile après redondance. Les vues locales et distantes sont comptées séparément.
- La charge PoE par port et le total sont indépendants. Les autres charges électriques excluent les caméras pour éviter les doubles comptes. Le calcul journalier applique les heures de fonctionnement déclarées à chaque puissance. Ajuster les 24 heures proposées pour chaque caméra et pour les autres charges.
- L’autonomie théorique divise l’énergie utile corrigée du rendement par la charge déclarée. Cette valeur exige une validation technique et un essai d’autonomie. Les capacités des centrales sont comparées aux limites documentées par l’utilisateur.

## Contrôles et réception

Le responsable crée des contrôles par site, famille et type de visite, éventuellement limités à un modèle installé. L’intervenant ouvre le registre dans sa visite active. La composition de la liste reste figée pendant les essais. L’état sans objet exige une justification. Le registre ne commande aucun équipement et ne contacte aucun centre de surveillance.

Un défaut ou l’absence de retour de test confirmé exige un motif, un responsable de suivi, une échéance et une trace de l’avis donné au client. La mention de service dégradé doit figurer dans la conclusion avant signature. Le responsable contrôle ensuite le rétablissement dans la liste des alertes.

Créer le procès-verbal signé depuis le rapport d’installation. Dans **Réception**, saisir les documents remis et créer une tâche par réserve. Après correction, renseigner la justification communicable, associer la contre-visite si besoin et recueillir l’accord signé pour la levée. L’original du procès-verbal reste inchangé. Le partage transmet une synthèse dans l’espace de ce site, sans plan, tracé de signature ni photo. Une modification du suivi suspend ce partage jusqu’à nouvelle validation.

## Conservation des données

Les dossiers utilisent la table existante `extension_records` avec des échéances propres. L’archivage du site ou son changement de titulaire retire les données rattachées au site. Les offres commerciales et les visites restent soumises à leurs durées existantes. Les pièces exportées par l’utilisateur doivent être gérées séparément.

| Données                                                                                                 | Finalité                                                              | Durée après saisie ou mise à jour                     |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------- |
| Prospect, source, coordonnées, besoin et suivi                                                          | Gestion commerciale du responsable                                    | 365 jours, détails superflus retirés après conversion |
| Liste d’opposition : empreinte salée du courriel ou du téléphone et date, sans autre donnée             | Respect de l’opposition aux relances après la purge du prospect       | 1 095 jours après la dernière opposition (choix)      |
| Étude, zones, tracés, appareils projetés, dimensionnement et image                                      | Préparation technique et chiffrage par le responsable                 | 365 jours                                             |
| Phases, affectations, durée commune des chronomètres, avancement, pose, dépenses et modèles de contrôle | Organisation et bilan du chantier, accès selon le rôle                | 1 095 jours                                           |
| Contribution individuelle et image de coordination                                                      | Assemblage du rapport par le chef et le responsable                   | 90 jours                                              |
| Registre d’essais, contrôles et suivi du rétablissement                                                 | Preuve des opérations et mise en sécurité par l’équipe                | 365 jours                                             |
| Suivi des réserves, documents et signature de levée                                                     | Réception et corrections, synthèse client sur décision du responsable | 3 650 jours                                           |

Éviter toute donnée personnelle inutile, toute image de surveillance et tout code d’accès dans les champs libres. Les échanges techniques ne font intervenir aucun nouveau prestataire.

## Vérification fonctionnelle

Pour une démonstration isolée, exécuter `node scripts/essai.js --suite` depuis la copie puis ouvrir son adresse locale. La base de démonstration reste en mémoire. Les commandes `node --test test/chantiers.test.js` et `node scripts/recette-chantiers.js` couvrent respectivement les règles serveur et le parcours commercial sur Chrome avec une largeur de 390 pixels.

| Repère | Opération vérifiable                                                             | Limite ou contrôle                                                                                                   |
| ------ | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| F001   | Enregistrer un prospect, sa demande et ses coordonnées.                          | Aucun site créé à la saisie. Extrait et effacement par le responsable seulement.                                     |
| F002   | Suivre les étapes, l’interlocuteur, la relance et le motif de perte.             | Les affaires gagnées, perdues ou opposées disparaissent des relances.                                                |
| F003   | Associer plusieurs sites à un titulaire choisi ou nouveau.                       | Homonymes et doublons signalés, conversion en une seule transaction.                                                 |
| F004   | Chiffrer et comparer des variantes.                                              | Un accord retire les autres offres du groupe.                                                                        |
| F005   | Réviser un devis ou ajouter un avenant à partir d’une étude distincte.           | Les révisions remplacées sont retirées. Seuls les avenants acceptés entrent au budget.                               |
| F006   | Régler une échéance de relance ou une opposition.                                | Liste interne sans envoi. L’opposition d’un prospect survit à sa purge sous forme d’empreinte.                       |
| F007   | Saisir zones, contraintes, bâtiment et image autorisée.                          | Un fond de plan par étude, zones non visitées signalées.                                                             |
| F008   | Placer les modèles par niveau.                                                   | Le parc reste vide jusqu’à la pose.                                                                                  |
| F009   | Étalonner puis tracer les câbles et saisir les compléments.                      | Une valeur manuelle prime sur la longueur calculée.                                                                  |
| F010   | Recalculer les accessoires et matériels.                                         | Chaque emplacement représente un appareil.                                                                           |
| F011   | Saisir les minutes par appareil.                                                 | Le planning propose la durée totale plafonnée au créneau. Adapter pour les équipes et les visites multiples.         |
| F012   | Prévisualiser le devis de plusieurs niveaux.                                     | Un second chiffrage nécessite une variante ou une révision.                                                          |
| F013   | Calculer stockage et durée en unités décimales.                                  | Débit moyen et horaires déclaratifs.                                                                                 |
| F014   | Distinguer débits d’enregistrement, de consultation locale et distante.          | Aucun test réseau.                                                                                                   |
| F015   | Comparer les capacités de chaque port et du commutateur.                         | Le dépassement individuel reste visible.                                                                             |
| F016   | Comparer canaux, débit et disques aux limites saisies.                           | Une valeur manquante reste inconnue.                                                                                 |
| F017   | Calculer la consommation quotidienne par plage déclarée.                         | Compter uniquement les charges propres du commutateur hors caméras.                                                  |
| F018   | Comparer l’autonomie théorique à la durée requise.                               | Essai technique nécessaire.                                                                                          |
| F019   | Contrôler zones, partitions, extensions et périphériques.                        | Le devis reprend le bilan déclaré, sans notes privées.                                                               |
| F020   | Relier phases, visites, dépenses, devis et réceptions.                           | Un seul chantier par devis initial.                                                                                  |
| F021   | Définir les phases et leurs préalables.                                          | Achèvement mesuré par les quantités.                                                                                 |
| F022   | Réserver une équipe et un chef.                                                  | Un conflit annule la réservation entière. Pour replanifier, libérer le créneau entier avant démarrage.               |
| F023   | Additionner les temps individuels et mesurer leur durée commune.                 | Seuls les chronomètres lancés comptent. Les périodes simultanées sont comptées une seule fois dans la durée commune. |
| F024   | Consigner les quantités réalisées et la relève par zone.                         | Le chantier reste accessible pendant une affectation ouverte.                                                        |
| F025   | Scanner ou saisir les séries, déclarer les substitutions et le non-utilisé.      | Validation des écarts réservée au responsable.                                                                       |
| F026   | Assembler les contributions et consulter leurs photos.                           | Report manuel du texte validé dans la conclusion du chef. Le serveur vérifie la présence de ce texte.                |
| F027   | Suivre dépenses, coût horaire, marge et références.                              | Les coûts sont imputés et confirmés manuellement. Sans confirmation, marge indisponible.                             |
| F028   | Créer une trame par site, famille, modèle et visite.                             | Liste figée à l’ouverture des essais.                                                                                |
| F029   | Tracer entrée et sortie de test.                                                 | Un retour non confirmé déclenche le suivi. Aucune commande distante.                                                 |
| F030   | Confirmer les contrôles d’alarme applicables.                                    | Un défaut exige une conclusion commençant par la mention de service dégradé.                                         |
| F031   | Distinguer image, enregistrement, relecture, heure et stockage.                  | Aucun flux capturé.                                                                                                  |
| F032   | Motiver la dégradation et renseigner l’avis, le suivi et la vérification finale. | Un technicien ne peut s’attribuer que son propre suivi.                                                              |
| F033   | Saisir formation et documents attendus ou remis.                                 | Les pièces en attente sont signalées après signature.                                                                |
| F034   | Suivre plusieurs réserves, leur correction et leur levée signée.                 | L’original du procès-verbal reste intact.                                                                            |
| F035   | Partager la synthèse de réception par site.                                      | Retrait automatique après modification ou annulation. Aucun PDF signé, plan ou tracé partagé.                        |

La recette automatisée utilise des données fictives. Elle ne vérifie pas une caméra de téléphone, une installation réelle, un envoi extérieur ni l’exécution sur Edge 86.
