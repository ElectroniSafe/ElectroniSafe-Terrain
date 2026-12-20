# Relevés fabricants

Le responsable ouvre **Équipements → Relevés fabricants** et choisit le site. Il peut consulter le dernier relevé de chaque appareil, préparer une visite ou ajouter des appareils au parc. Terrain ne transmet aucune commande à la centrale ou aux caméras. La lecture se fait à la demande, sans synchronisation en arrière-plan.

## Importer un fichier

1. Obtenir un export autorisé pour le site. Conserver uniquement les colonnes utiles et les numéros de série sous forme de texte, y compris les zéros initiaux. Écarter les codes d’accès, coordonnées personnelles, adresses réseau et images.
2. Choisir le fabricant puis un CSV UTF-8. Vérifier la correspondance des colonnes et, si nécessaire, choisir la centrale du fichier. Le navigateur filtre les lignes et transmet les champs retenus au serveur Terrain au clic sur **Vérifier le fichier**.
3. Vérifier les correspondances par numéro de série dans ce site. Les fiches existantes sont présélectionnées. Cocher uniquement les nouveaux appareils réellement présents. Un numéro ambigu, une autre marque ou un appareil retiré bloque la ligne. Les doublons dans la sélection du fichier bloquent la vérification.
4. Cliquer sur **Enregistrer la sélection**. Seules les lignes cochées sont prises en compte. Si une fiche ou un relevé a changé entre-temps, recommencer la vérification. L’aperçu est personnel, valable dix minutes au maximum et utilisable une fois.

Exemple de fichier fictif au format accepté par Terrain

```csv
N° de série;Référence;Nom;Emplacement;Charge (%);Connexion;Anomalies
00001;M1;Détecteur;Couloir;18;En ligne;
00002;M2;Détecteur;Atelier;;Hors ligne;Absence de signal
```

Seul le numéro de série ou l’ID d’appareil est obligatoire. Les séparateurs acceptés sont le point-virgule, la virgule et la tabulation. Le fichier est limité à 2 Mio, 96 colonnes et 5 000 lignes d’appareils. Prévoir au plus 500 appareils par vérification sur un seul site. Les libellés français et anglais courants sont reconnus. En cas d’ambiguïté, choisir les colonnes manuellement.

La charge peut être un pourcentage de 0 à 100. Une valeur qualitative « faible » crée une alerte sans inventer de pourcentage. Les états « En ligne », « Hors ligne », « Online », « Offline », 1 et 0 sont acceptés. Laisser vides les champs inconnus. Les défauts, pertes de liaison et charges de 20 % ou moins apparaissent en orange. Ce seuil est une aide à la lecture. Vérifier le diagnostic du fabricant avant d’intervenir.

## Sources disponibles

- **Ajax PRO Desktop**. Dans **Sites**, ouvrir **Exporter les données**, choisir **Rapport du dispositif**, puis télécharger le rapport. Le compte doit avoir le droit d’exporter les données du site. Utiliser le rapport des appareils et vérifier les colonnes disponibles selon la version. Le CSV de liste de centrales utilisé pour demander un rapport de maintenance a une autre fonction. La présence d’un pourcentage de batterie dépend de la source. Voir le [manuel Ajax PRO Desktop](https://support.ajax.systems/fr/manuals/pro-desktop/).
- **Hikvision et Dahua**. Utiliser un export autorisé converti au format ci-dessus. L’accès direct à HikCentral ou DSS nécessite des droits et la documentation correspondant à la version déployée. Ces deux connexions directes ne sont pas incluses. Voir le [programme d’intégration HikCentral](https://tpp.hikvision.com/tpp/HCPIntegration) et la [présentation des interfaces DSS](https://materialfile.dahuasecurity.com/uploads/file/20250326/20250326172706_14341.pdf#page=14).

## Lecture directe Ajax, facultative

Réservée aux entreprises disposant d’un accès autorisé à l’[API Enterprise Ajax](https://api.ajax.systems/swagger-ui/) et des droits de lecture sur les centrales concernées. Obtenir les accès et modalités de renouvellement auprès du fournisseur. Vérifier la compatibilité avec le [schéma Ajax 1.159.0](https://api.ajax.systems/api/swagger/history/1.159.0/swagger.yaml). Les essais locaux utilisent des réponses simulées. La validation sur une entreprise et des équipements réels reste à effectuer.

Configurer ces variables dans l’environnement du **serveur de l’entreprise concernée**. Garder les secrets hors du dépôt, du navigateur, des journaux et de toute configuration commune à plusieurs entreprises.

| Variable                     | Valeur attendue                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `TERRAIN_AJAX_COMPANY_ID`    | Identifiant de l’entreprise Ajax                                                                                            |
| `TERRAIN_AJAX_API_KEY`       | Clé d’accès fournie à l’entreprise                                                                                          |
| `TERRAIN_AJAX_COMPANY_TOKEN` | Jeton d’entreprise valide, renouvelé en dehors de Terrain                                                                   |
| `TERRAIN_AJAX_HUBS`          | Objet JSON associant chaque identifiant de site Terrain à un identifiant de centrale Ajax, uniquement sous forme de chaînes |

L’identifiant Terrain apparaît sous le choix du fabricant **Ajax**. Vérifier le rattachement avant la première lecture. Une centrale ne peut être rattachée qu’à un site et un site qu’à une centrale. Redémarrer le service après modification de son environnement. En démonstration ou sans configuration valide, seul l’import CSV est proposé.

**Lire la centrale Ajax** lance une seule requête `GET /api/company/{companyId}/hubs/{hubId}/devices?enrich=true` vers `api.ajax.systems`. La destination et les identifiants sont définis côté serveur. Les redirections sont refusées. Limites de 12 secondes, 8 Mio et 500 appareils. Le serveur relève les identifiants, types et noms des appareils, puis les données de connexion, charge et anomalies disponibles. L’ID Ajax est comparé au numéro de série Terrain. Vérifier la correspondance avant de créer une nouvelle fiche. En cas d’indisponibilité, vérifier les droits, la validité du jeton et le rattachement du site.

## Conservation et portée

- Une fiche existante conserve son nom, son emplacement et ses dates de remplacement. Une charge mesurée n’indique jamais qu’une pile a été changée. Lors d’un ajout, Terrain reprend les alimentations du catalogue si la marque et le modèle correspondent. Sans correspondance, contrôler la famille choisie par défaut, Alarme pour Ajax et Vidéo pour Hikvision ou Dahua.
- La date affichée est celle de l’import. Un fichier ancien peut remplacer un relevé plus récent. La dernière ligne validée contenant au moins une mesure ou un défaut remplace le relevé entier de l’appareil. Les champs absents restent inconnus. Une ligne ne contenant que l’inventaire conserve le relevé précédent.
- Le serveur conserve au plus douze aperçus temporaires en mémoire. Il ne sauvegarde ni le fichier ni la réponse brute. Le journal trace les lectures Ajax réussies, les enregistrements, les créations et les effacements sans recopier les mesures.
- Les relevés sont réservés au responsable. Ils ne sont pas inclus dans l’état général, les rapports ou la tournée hors ligne. Les fiches de matériel ajoutées suivent les droits usuels du parc.
- **Effacer les relevés de ce site** supprime les mesures et conserve les fiches. Le retrait, la suppression, le changement de série, de marque ou de site suppriment aussi le relevé concerné. L’archivage du site efface ses relevés.
