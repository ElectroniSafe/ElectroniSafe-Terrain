# ElectroniSafe Terrain · Données et maintenance locale

La base de production se trouve par défaut dans `data/terrain.sqlite` et la démonstration dans `data/demo.sqlite`. Le serveur et les commandes ci-dessous utilisent la variable `TERRAIN_DATA_DIR` si elle est définie. Les photographies sont dans la même base que les interventions. SQLite peut également ouvrir des fichiers auxiliaires `-wal` et `-shm`.

**La base, les sauvegardes et les exports sont en clair.** Utiliser un volume chiffré, des droits d’accès réservés au compte de service et à l’administrateur habilité, et un emplacement protégé hors du dépôt. Sous Windows, vérifier les autorisations NTFS du répertoire. Ne placer aucune donnée d’exploitation dans `public/`, dans un fichier de code ou dans un dépôt Git. Ne consigner ni code de centrale, ni mot de passe, ni clé privée dans une fiche ou une photo.

## Accès et données communiquées

- Le responsable voit les sites, les contrats et les interventions de son entreprise. Une base correspond à une seule entreprise.
- Un technicien voit ses propres interventions et les fiches et inventaires des sites pour lesquels une tâche lui reste affectée et ouverte. Les tarifs lui sont masqués. Dans son historique, les rapports contiennent le nom et l’adresse du site, le nom de l’intervenant et les références traitées. Les coordonnées de contact et les notes de la fiche y sont masquées. Les consignes et les observations saisies dans l’intervention restent lisibles. Désactiver le compte en cas de départ après réattribution des tâches ouvertes.
- Le serveur protège les mots de passe par dérivation scrypt avec sel aléatoire. Une session expire après 12 heures. Le changement de mot de passe ou la désactivation du compte révoque ses sessions existantes.
- Une demande d’itinéraire ouvre le service choisi avec l’adresse du site. Évaluer ce destinataire et informer les utilisateurs. Les documents imprimés, PDF remis et clichés conservés sur les téléphones doivent aussi être protégés.
- La démonstration autorise le changement direct d’identité et ne doit accueillir que des exemples fictifs. Laisser cette instance sur la boucle locale.

## Préparer l’intervention d’administration

Depuis le répertoire du logiciel, ouvrir un terminal autorisé à accéder aux données. Arrêter le serveur avant les commandes ci-dessous. L’outil demande un verrou exclusif et vérifie l’intégrité de SQLite. Il n’expose aucune commande d’administration sur le réseau. Toute personne ayant accès au fichier dispose en pratique des pouvoirs d’administration de la base.

Les exemples utilisent PowerShell. Le dossier parent de destination doit déjà exister. Remplacer les chemins d’exemple et employer des noms inédits. Pour tester avec les données fictives, ajouter `--demo` à chaque commande, y compris à la restauration.

## Sauvegarder et vérifier une restauration

```powershell
node donnees.js sauvegarder "D:\Coffre\terrain-2026-12-18.sqlite"
node donnees.js restaurer "D:\Coffre\terrain-2026-12-18.sqlite" "D:\Coffre\essai-restauration"
```

La commande de sauvegarde crée un fichier distinct avec `VACUUM INTO`, retire les sessions et contrôle l’intégrité, les relations et l’empreinte des enregistrements, photographies comprises. Elle n’écrase jamais un fichier existant. Ne pas copier le seul fichier principal d’une base ouverte. Sur erreur, isoler tout fichier incomplet et recommencer sous un nouveau nom.

La commande de restauration crée un **nouveau dossier** et une base vérifiée sans session. Les comptes et mots de passe reviennent à leur état à la date de la sauvegarde. Examiner les comptes désactivés depuis, réappliquer les effacements et les corrections intervenus entre-temps. Pour vérifier ou remettre en service la nouvelle base, ouvrir une session PowerShell locale dédiée sans `HOST` ni `PUBLIC_ORIGIN`, puis exécuter les commandes suivantes.

```powershell
$env:TERRAIN_DATA_DIR = "D:\Coffre\essai-restauration"
node donnees.js sites
node server.js
```

Contrôler la connexion, les dernières interventions, les archives et quelques photos. Fermer le serveur de test. Pour une reprise réelle, définir `TERRAIN_DATA_DIR` dans le service de production vers le dossier restauré avant de le relancer. Garder l’ancienne base isolée jusqu’à validation de la reprise, selon la politique de conservation applicable.

Adapter la fréquence à la perte de données acceptable. Tester régulièrement la restauration et protéger les copies séparément, notamment sur un support hors ligne et sur un autre site. Voir les [précautions de sauvegarde de la CNIL](https://www.cnil.fr/fr/securite-sauvegarder).

## Extraire un site

```powershell
node donnees.js sites
node donnees.js exporter ID_DU_SITE "D:\Coffre\export-dossier-042"
```

La première commande affiche les identifiants, noms et villes. La seconde écrit dans un nouveau dossier un fichier `site.json`, les équipements, contrats et interventions de ce site, avec des photos JPEG référencées par leur nom de fichier. Vérifier le périmètre si une personne apparaît sur plusieurs sites, dans des observations ou dans les archives.

**Cet export interne peut inclure des données de tiers et des informations sur la sécurité du bâtiment.** Vérifier l’identité et les droits du demandeur, sélectionner les informations pertinentes, protéger celles des tiers et utiliser un canal de remise approprié. Voir la [fiche de la CNIL sur les demandes d’accès](https://www.cnil.fr/fr/professionnels-comment-repondre-une-demande-de-droit-dacces).

## Effacer un site entier

Cette opération concerne **tout le site**. Avant de l’utiliser, distinguer la demande d’une personne portant sur ses coordonnées d’une décision de supprimer le dossier complet. Examiner les obligations de conservation et les litiges en cours. Voir [le droit à l’effacement et ses limites](https://www.cnil.fr/fr/comprendre-mes-droits/le-droit-leffacement-supprimer-vos-donnees-en-ligne).

1. Arrêter le serveur. Identifier sans ambiguïté le site à l’aide de `node donnees.js sites`.
2. Créer une sauvegarde distincte et protégée juste avant l’opération. Ne redémarrer le service qu’après l’opération.
3. Exécuter les commandes ci-dessous et recopier le nom exact du site dans le terminal interactif.

```powershell
node donnees.js sauvegarder "D:\Coffre\avant-effacement-042.sqlite"
node donnees.js purger ID_DU_SITE "D:\Coffre\avant-effacement-042.sqlite"
node donnees.js sites
```

L’outil refuse une sauvegarde manquante, identique au fichier actif ou dont les données diffèrent. La transaction supprime la fiche, le matériel, les contrats, **toutes les interventions y compris les archives et leurs photographies**. Les autres sites et les comptes demeurent. La suppression appliquée à la base ne garantit pas l’effacement physique de tous les supports.

Gérer séparément les sauvegardes, exports, journaux de l’hébergeur, impressions et copies déjà remises. Fixer des durées de conservation, limiter l’accès aux sauvegardes et prévoir leur expiration. Conserver sous accès restreint la trace minimale nécessaire pour éviter la réapparition d’un dossier effacé après restauration. Ces commandes ne constituent pas à elles seules une garantie de conformité au RGPD.
