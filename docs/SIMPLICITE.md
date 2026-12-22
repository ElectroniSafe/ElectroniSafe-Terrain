# Espace personnalisable et maintenances à proximité

## Essayer sans toucher à une installation

Avec Node 24 et les dépendances installées, exécutez `node scripts/essai.js --simplicite`. Ouvrez l’adresse locale affichée. La démonstration utilise la mémoire et des données fictives. Fermez-la pour oublier les saisies. N’y importez aucun fichier réel.

En dehors de cette démonstration, il faut activer les trois options `TERRAIN_EXTENSIONS=1`, `TERRAIN_SUITE=1` et `TERRAIN_SIMPLICITE=1` au démarrage. Les équivalents en ligne de commande sont `--extensions --suite --simplicite`. Si l’une manque, les nouveautés restent éteintes. Pour retrouver les écrans de la 0.7, retirez uniquement `TERRAIN_SIMPLICITE` et `--simplicite`, redémarrez votre copie et rechargez les pages. Les échéances de purge continuent de s’appliquer.

## Personnaliser sans changer les autorisations

Dans **Paramètres → Configurer l’entreprise**, le responsable choisit un point de départ parmi **Essentiel**, **Équipe** et **Complet**. Ce sont des modèles d’affichage indépendants de la formule commerciale. Vérifiez les rubriques cochées et appliquez-les à l’équipe. Gardez au moins une activité. Les familles d’équipement proposées à la création et les modèles tiennent compte de ce choix.

Ces réglages organisent les menus. Les dossiers existants, les alertes et les fonctions historiques peuvent rester accessibles autrement. Pour retirer un accès, modifiez les droits du compte. Masquer le portail coupe aussi les nouveautés de la relation client, sans révoquer les comptes existants ni les anciennes invitations.

Dans **Paramètres → Menus et apparence**, chacun peut définir jusqu’à quatre favoris, monter ou descendre les pages, revenir à l’accueil classique, afficher les conseils et choisir un thème clair, sombre ou adapté à l’appareil. Les trois premières pages visibles sont reprises en bas du téléphone. La recherche en haut de page accepte plusieurs termes, même sans accents, par exemple une commune et une référence.

Le [bureau du responsable](BUREAU.md), [Ma journée](JOURNEE.md) et [l’espace client](RELATION.md) disposent chacun d’une procédure d’essai.

## Trouver une maintenance entre deux rendez-vous

1. **Responsable** · Dans **Paramètres → Accès aux visites proches**, choisissez un technicien actif et son autorisation. **Désactivée** est le choix initial. **Proposer au responsable** laisse le dernier mot au bureau. **Prendre après accord du client** permet également une prise directe, seulement pour un technicien qui a le droit de voir tous les sites : sans ce droit, la prise directe devient une proposition à valider, pour que la recherche n’ouvre pas seule la fiche d’un site hors de son périmètre. Les missions externes temporaires restent exclues.
2. Précisez la validité de l’accès, de 1 à 365 jours, et l’anticipation maximale, de 0 à 30 jours. Avec zéro, seules les maintenances dues ou en retard sont proposées. Réglez la durée de chaque visite en minutes, les horaires, les compétences, les pièces et les lieux de retour avant de vous fier à la simulation.
3. **Technicien** · Terminez la visite en cours. Dans **Ma journée → Maintenances à proximité**, prenez comme départ une de vos visites terminées aujourd’hui ou saisissez une commune française. Précisez le code postal si nécessaire. Choisissez un rayon et le temps disponible, trajets compris. La recherche exige une connexion au serveur de l’entreprise. Elle ne demande pas le GPS.
4. Comparez les résultats, classés selon la durée du trajet aller puis l’échéance. Le serveur propose jusqu’à dix visites. La commune, la date et les durées sont visibles avant la prise. La fiche du site reste soumise aux droits habituels. Si vous avez besoin de faire identifier le client ou de le faire appeler, utilisez la demande au responsable, même en mode direct.
5. **Responsable** · Ouvrez le bandeau des demandes du tableau de bord ou **Paramètres → Demandes de proximité**. Vérifiez le site, l’accord du client, le trajet et les pièces. Acceptez ou refusez. Le technicien peut annuler une demande encore en attente. Une demande reste valable jusqu’au début du créneau proposé, 24 heures au plus. À la validation, l’heure d’arrivée est recalculée à partir du moment de l’accord (10 min pour partir et le trajet aller estimé), jamais avancée. Une demande expirée sans réponse s’affiche au technicien, qui peut retirer le message ; elle est purgée 24 heures après son échéance.
6. La visite acceptée apparaît au planning du technicien. Le serveur vérifie de nouveau le créneau, l’autorisation, la visite et sa version dans une transaction. Une autre affectation ou une modification incompatible impose une nouvelle recherche. Aucune intervention ne démarre et aucun message n’est envoyé automatiquement au client.

### Ce que calcule Terrain

Le calcul reprend les estimations locales de Terrain, sans trafic en temps réel. Deux points situés au même centre de commune peuvent représenter des adresses éloignées. Les distances affichées sont arrondies au kilomètre supérieur. Un lieu non résolu empêche le calcul. Les trajets comprennent l’aller et la liaison vers le prochain rendez-vous, sinon le retour au point individuel, à la base de l’entreprise ou, en dernier recours, au lieu de départ choisi.

Le total ajoute la durée planifiée sur place, dix minutes d’organisation avant l’arrivée et dix minutes de sécurité à la fin. Ce sont des marges de planification. Vérifiez le trajet réel, le stationnement, l’accès et le matériel. Les heures et le jour sont calculés dans le fuseau de l’entreprise, `TERRAIN_TZ` (Europe/Paris par défaut), quel que soit le fuseau du serveur. L’absence de service pointé utilise les horaires du profil. En l’absence de règle, le profil courant prévoit du lundi au vendredi de 8 h 30 à 17 h 30, avec une pause de 12 h à 13 h.

La recherche écarte notamment les visites déjà attribuées, les sites fermés, les contrats hors période, les options du portail, les visites de chantier, les pièces requises absentes du stock du véhicule et les créneaux incompatibles. Un pointage en pause ou terminé bloque la proposition. Une visite commencée, même en retard, doit être traitée avant d’ajouter du travail. Une demande n’immobilise pas le planning général du bureau. Elle ne réserve aucune pièce.

## Revenir sur une erreur et gérer les données

La **Corbeille** des paramètres est volontaire. Elle permet au responsable de mettre de côté sept jours une maintenance libre sans contrat, tarif, travaux ni dossier lié. Une restauration crée un nouveau brouillon non affecté. Une suppression ordinaire, une purge de données ou un retrait de site ne passe pas par cette corbeille.

**Exporter ces réglages** produit un fichier JSON. Un technicien ne reçoit que ses choix, son accès et ses demandes en cours sans détail du site. Le responsable reçoit les réglages de l’entreprise et la corbeille. Dans **Menus et apparence**, **Effacer mes choix et mes demandes** laisse au responsable la gestion des autorisations. Il peut les retirer dans **Accès aux visites proches**, y compris les préférences personnelles du compte sélectionné. Les réglages de l’entreprise peuvent être réinitialisés séparément.

Consultez le [registre des données](REGISTRE-EXTENSIONS.md) pour les durées, les copies exportées et les précautions après restauration.

## Contrôles reproductibles

- `node --test test/simplicite.test.js test/proximite.test.js test/restauration-suite.test.js`
- `node scripts/recette-proximite.js` dans Chrome installé localement. Le script fixe la date de sa démonstration en mémoire, vérifie les réglages et reproduit une demande sur écran étroit puis son acceptation par le responsable. Il ne modifie pas l’horloge du poste.
