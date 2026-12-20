# Importer des clients et des sites

Le responsable peut créer plusieurs fiches depuis un fichier CSV UTF-8 ou des cellules copiées dans un tableur. Les fiches existantes restent inchangées.

## Préparer le tableau

1. Choisir **Clients seuls** pour créer uniquement des donneurs d’ordre, ou **Clients et sites** pour créer un site par ligne.
2. Télécharger le modèle proposé ou préparer un tableau avec les titres de colonnes en première ligne. Garder les codes postaux et numéros de téléphone au format texte afin de conserver les zéros initiaux. Remplacer les formules par leurs valeurs.
3. Enregistrer en CSV UTF-8 avec virgules ou points-virgules, ou copier les cellules avec les en-têtes puis les coller dans le cadre. Le collage utilise normalement des tabulations. Un classeur natif doit être exporté ou copié. Limites de 500 lignes de données, 48 colonnes et 1 Mio par lot.
4. Supprimer du tableau les codes d’accès et toute information inutile avant de le transmettre au serveur Terrain.

Le nom du client est toujours requis. Pour les sites, l’adresse et la ville sont aussi obligatoires. Sans nom de site, le nom du client est repris. Le pays utilise deux lettres et vaut FR par défaut. Les durées de maintenance et d’installation sont des nombres entiers de 1 à 1 440 minutes.

Dans **Clients et sites**, les colonnes génériques de contact, téléphone, courriel et adresse s’appliquent au site. Pour le donneur d’ordre, utiliser les colonnes spécifiques comme **Courriel client** ou **Téléphone client**. Répéter le même nom de client pour plusieurs sites et renseigner ses coordonnées complètes dès la première ligne.

## Vérifier et confirmer

- Choisir **Vérifier les colonnes**. Pour chaque en-tête, contrôler le premier exemple, modifier le champ proposé ou choisir **Ignorer**. Chaque champ reçoit au maximum une colonne.
- Choisir **Voir l’aperçu**. Les lignes sont numérotées comme dans le tableau. Filtrer les doublons, les erreurs, les créations et les rattachements aux clients existants.
- Le rapprochement des noms ignore la casse, les accents et les différences de ponctuation. Des coordonnées client contradictoires signalent une erreur. En cas d’homonymes déjà enregistrés, préciser l’**Identifiant client Terrain** pour rattacher un site. Un client existant ne reçoit pas de nouvelles coordonnées lors de cet import.
- Une adresse déjà connue dans la même ville et le même pays est écartée, même si les noms ou codes postaux diffèrent. Si plusieurs sites doivent partager une adresse, créer séparément les autres fiches dans Terrain.
- Revenir en arrière pour corriger les données ou les colonnes. Pour continuer, confirmer séparément les rattachements et les exclusions éventuelles, puis cocher la confirmation des créations et choisir **Importer les lignes valides**.

L’aperçu est réservé au responsable qui l’a créé. Il expire au bout de dix minutes ou au redémarrage. Si des fiches clients ou sites changent entre-temps, relancer la vérification. Les créations et le journal sont enregistrés ensemble. Une erreur pendant cette opération annule tout le lot.

Le fichier source n’est pas enregistré. Les données nécessaires à la confirmation restent temporairement en mémoire du serveur. L’import ne lance aucun envoi de courriel et n’interroge aucun service de cartographie. Pour préparer les tournées, relire les adresses puis utiliser **Planning → Réglages des tournées → Recalculer toutes les positions** si nécessaire. Voir [le fonctionnement des tournées](TOURNEES.md).
