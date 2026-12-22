# Protéger les comptes et contrôler les changements

## Activer le second facteur

Dans l’espace de travail réel, ouvrir **Paramètres → Double authentification**. Le responsable et chaque technicien peuvent activer cette protection sur leur propre compte. Commencer par le responsable. La démo autorise le changement direct de profil et ne propose donc aucune protection TOTP.

1. Saisir le mot de passe actuel. Dans une application d’authentification, ajouter un compte avec une clé saisie manuellement. Choisir le mode basé sur l’heure, 6 chiffres, 30 secondes et SHA-1.
2. Saisir la clé privée dans cette application, sans la communiquer par courriel, puis entrer sur Terrain le code à six chiffres. La préparation expire au bout de dix minutes ou au redémarrage du serveur. L’activation prend effet après validation du code et déconnecte les autres appareils.
3. Placer les huit codes de secours dans un coffre distinct du téléphone. Ils sont montrés une seule fois. À la prochaine connexion, saisir le mot de passe et un nouveau code de l’application. Un code ne fonctionne qu’une fois, même dans la même période de 30 secondes. Synchroniser les horloges du serveur et des appareils.
4. Si le téléphone est perdu, se connecter avec le mot de passe et un code de secours. Dans Paramètres, désactiver la double authentification en saisissant de nouveau le mot de passe et **un autre code de secours**. L’activer aussitôt sur le nouvel appareil. Renouveler les secours avant de descendre à deux codes. Un renouvellement désactive tous les anciens codes. Ne pas utiliser ce mécanisme comme méthode de connexion courante.

Une réinitialisation de mot de passe ne supprime pas le second facteur. La perte simultanée de l’appareil et des secours bloque l’accès. Aucun mécanisme de contournement à distance n’est prévu. Organiser une procédure de continuité avec l’administrateur du serveur avant le déploiement. La double authentification est volontaire et ne s’applique pas au déverrouillage d’un éventuel cache hors connexion. Un code TOTP peut être détourné par hameçonnage en temps réel. Vérifier le domaine avant connexion.

## Sauvegarder la clé du serveur

Les secrets TOTP sont chiffrés individuellement par AES-256-GCM et liés à l’identifiant du compte. Les codes de secours aléatoires sont conservés sous forme d’empreintes. Cette clé ne remplace ni le chiffrement du volume ni une éventuelle clé de base de données.

- Par défaut, la première préparation crée un fichier hors du projet sous `%LOCALAPPDATA%\ElectroniSafe\Terrain\totp.key` ou `$XDG_STATE_HOME/ElectroniSafe/Terrain/totp.key`. À défaut, le répertoire de base est `~/.local/state` du compte de service.
- Pour choisir un autre emplacement, définir **avant la première activation** `TERRAIN_MFA_KEY_FILE` avec un chemin absolu externe au projet. Le fichier contient 32 octets aléatoires encodés en Base64 standard. Réserver son accès au compte de service. Sous Linux, utiliser les droits 0600. Sous Windows, contrôler les ACL NTFS du dossier. Autre possibilité, injecter le contenu Base64 par `TERRAIN_MFA_KEY` depuis un coffre de secrets. Choisir une seule des deux variables.
- Sauvegarder cette clé séparément de la base, sous protection forte. La sauvegarde SQLite n’inclut pas le fichier. Lors d’une migration, restaurer la même clé avant de rouvrir le service. Ne jamais la copier dans le dépôt, un rapport ni un fichier public. En cas d’erreur de déchiffrement, la connexion TOTP est refusée. Les codes de secours restent utilisables. Il n’existe pas de rotation automatique de la clé.
- Après une restauration, des codes de secours consommés depuis la sauvegarde peuvent redevenir utilisables. Renouveler les codes, réexaminer les accès et rétablir les révocations. Pour les comptes dont la configuration a changé, réenrôler les appareils.

## Gérer les droits des techniciens

**Accès jamais délégables.** Seul le responsable gère les comptes et réinitialise les mots de passe des autres utilisateurs. La licence, les durées de conservation, le journal des actions, les réglages SMTP, la configuration de l’envoi automatique et la gestion des profils et des droits lui sont réservés. Cocher toutes les cases ne change pas le rôle du compte. Aucun technicien ne peut modifier ses propres droits, les droits d’un collègue ou la double authentification d’un autre compte. Chaque utilisateur garde la main sur son propre mot de passe et son second facteur. Le responsable ne peut pas consulter le secret du second facteur d’un technicien.

1. Dans **Paramètres → Droits des techniciens**, choisir un profil pour modifier les droits de toutes les personnes qui l’utilisent. Les trois profils fournis gardent leur nom. **Nouveau profil** copie les droits actuels de **Technicien** dans un profil indépendant que le responsable peut nommer puis renommer.
2. Pour une seule personne, choisir son nom dans **Par technicien** ou ouvrir **Équipe → fiche du technicien → Droits du technicien**. Sélectionner son profil. Les comptes sans affectation explicite, y compris ceux créés avant cette mise à jour, héritent de **Technicien**.
3. Cocher ou décocher une case sur la fiche individuelle crée une exception. Elle reste prioritaire si le profil est modifié ou remplacé. **Revenir au profil** retire cette dérogation. **Retirer les exceptions** rétablit tous les droits du profil choisi.
4. Cliquer sur **Enregistrer**. Le serveur applique les nouveaux droits dès la requête suivante, sans reconnexion. Il filtre les données transmises et refuse les opérations interdites. En cas de modification concurrente, actualiser la page et vérifier les nouveaux réglages avant de réessayer.

### Droits initiaux des profils

Les valeurs ci-dessous décrivent les profils livrés avant personnalisation. Pour les deux droits de portée, cocher la case élargit l’accès à « tous ». La décocher rétablit la portée restreinte.

| Groupe           | Droit                          | Technicien | Chef d’équipe | Apprenti  | Effet                                                                                                                                                                         |
| ---------------- | ------------------------------ | ---------- | ------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Argent           | `voir_tarifs_montants`         | Non        | Non           | Non       | Affiche le tarif horaire HT, l’estimation du chronomètre et les montants internes. Le PDF client ne contient aucun tarif interne.                                             |
| Argent           | `voir_contrats`                | Non        | Non           | Non       | Ouvre la liste et le détail des contrats des sites accessibles. Un numéro de contrat associé à une intervention peut rester dans son historique.                              |
| Argent           | `voir_paiements`               | Non        | Non           | Non       | Indique sur la fiche du site le montant à encaisser et le statut du règlement, indépendamment de l’accès aux contrats.                                                        |
| Clients et sites | `voir_sites`                   | `ouverts`  | `tous`        | `ouverts` | La portée `ouverts` limite les fiches aux sites où le technicien a au moins une intervention prévue ou en cours.                                                              |
| Clients et sites | `voir_coordonnees_client`      | Oui        | Oui           | Non       | Affiche le contact, le téléphone et l’adresse e-mail. L’adresse du site reste disponible pour le déplacement.                                                                 |
| Clients et sites | `voir_historique_site`         | `miens`    | `tous`        | `miens`   | La portée `miens` montre ses propres interventions passées. Voir celles des autres exige aussi que le site soit accessible.                                                   |
| Clients et sites | `creer_modifier_sites_clients` | Non        | Non           | Non       | Permet de créer des fiches et de modifier celles qui sont accessibles. Les créations hors du périmètre du technicien restent visibles par le responsable.                     |
| Planning         | `voir_planning_equipe`         | Non        | Oui           | Non       | Montre les créneaux des autres intervenants sans leurs travaux, leurs photos ni les données des sites inaccessibles.                                                          |
| Planning         | `creer_modifier_rendez_vous`   | Non        | Oui           | Non       | Permet de créer, déplacer ou réattribuer des visites planifiées sur les sites accessibles. Pour déplacer la visite d’un collègue, il faut aussi voir le planning de l’équipe. |
| Matériel         | `ajouter_materiel_en_visite`   | Oui        | Oui           | Non       | Autorise l’ajout d’un équipement sur un site où le technicien a une intervention ouverte.                                                                                     |
| Matériel         | `remplacer_materiel`           | Oui        | Oui           | Non       | Permet de préparer un remplacement et de le valider à la clôture de l’intervention.                                                                                           |
| Matériel         | `modifier_cartes_sim`          | Oui        | Oui           | Non       | Permet de voir, saisir ou modifier les numéros de carte SIM des équipements.                                                                                                  |
| Matériel         | `modifier_catalogue`           | Non        | Non           | Non       | Permet de gérer les modèles du catalogue commun à toute l’équipe.                                                                                                             |
| Rapports         | `cloturer_sans_signature`      | Oui        | Oui           | Non       | Autorise la clôture de l’intervention sans signature du client.                                                                                                               |
| Rapports         | `envoyer_rapport_client`       | Oui        | Oui           | Non       | Permet de déclencher l’envoi au destinataire enregistré si la messagerie est configurée. L’accès à l’adresse e-mail dépend du droit sur les coordonnées.                      |
| Rapports         | `telecharger_pdf`              | Oui        | Oui           | Non       | Permet de télécharger le PDF d’un rapport accessible.                                                                                                                         |
| Rapports         | `exporter_consommations`       | Non        | Non           | Non       | Autorise l’export CSV des consommations de piles et batteries sur le périmètre autorisé.                                                                                      |
| Hors ligne       | `tournee_hors_ligne`           | Oui        | Oui           | Non       | Permet de préparer sur l’appareil les visites ouvertes du technicien pour la journée choisie.                                                                                 |

### Réviser les accès et protéger les copies

Dans **Paramètres → Journal des actions**, vérifier les créations et modifications de profils, les affectations et les dérogations. Pour chaque changement d’un droit effectif, le journal indique le droit concerné et ses valeurs avant et après. Une modification de profil peut ainsi produire plusieurs lignes, une par droit et par personne dont l’accès change.

**Portée des autorisations.** L’accès à un rapport déjà clôturé inclut les travaux effectués, sa signature éventuelle et ses photos. Les droits de modification du matériel concernent les opérations à réaliser. Le retrait du droit de gérer les SIM masque aussi leurs numéros et les mentions automatiques des derniers chiffres. Le serveur vérifie séparément le téléchargement du PDF, la remise du rapport par courriel et l’export CSV. Un utilisateur peut toujours recopier ou imprimer avec son appareil les informations qu’il est autorisé à lire.

**Minimisation des données (RGPD).** Accorder les accès nécessaires à la mission. Par exemple, pour permettre un encaissement, activer uniquement le droit sur les paiements si le technicien n’a besoin ni des contrats ni des tarifs internes. Réexaminer les dérogations après un remplacement, un changement de poste ou un départ. Éviter de recopier des coordonnées ou des montants dans les notes et les photos. Voir les recommandations de la CNIL sur la [minimisation](https://www.cnil.fr/fr/definition/minimisation) et la [gestion des habilitations](https://www.cnil.fr/fr/securite-gerer-les-habilitations).

**Hors ligne.** Une tournée déjà téléchargée ne peut pas être révoquée à distance tant que l’appareil n’a pas reçu le nouvel état. Au retour du réseau, Terrain vérifie notamment le compte, les visites affectées et les droits sur la tournée et les coordonnées. Prévoir le verrouillage de l’appareil. Après utilisation, supprimer les copies locales devenues inutiles. Le retrait d’un droit ne récupère pas les PDF ou CSV déjà téléchargés ni les courriels déjà envoyés.

## Journal des actions

Le responsable consulte **Paramètres → Journal des actions**. Le journal présente vingt événements par page, du plus récent au plus ancien. Les libellés de personnes affichent le nom actuel associé à leur identifiant. Après suppression du compte, seul l’identifiant subsiste. Les traces enregistrent l’horodatage, l’identifiant de l’auteur, la nature de l’opération et la référence de l’objet. Elles évitent de recopier les fiches, numéros de téléphone, photos, mots de passe et secrets. Les valeurs avant et après modification sont réservées aux changements de droits et de dérogations.

Les traces couvrent les écritures métier intégrées au serveur et les changements de sécurité, dont les connexions réussies et l’usage des secours. Ce journal applicatif ne constitue ni une preuve infalsifiable ni une surveillance exhaustive des lectures ou des opérations hors ligne. L’administrateur système qui contrôle la base peut la modifier. Pour les usages sensibles, prévoir une centralisation indépendante des journaux, un contrôle des consultations et des alertes.

L’application efface les événements antérieurs à **185 jours** au démarrage, à l’écriture et à la consultation. Pour adapter ce choix, fixer `TERRAIN_AUDIT_DAYS` en jours entiers, documenter le besoin, le périmètre et les droits des personnes. Gérer aussi les copies de sauvegarde. Informer les personnes concernées en amont et réserver les traces à la sécurité et à l’analyse des incidents. Utiliser le chronomètre d’intervention pour la facturation. Consulter les [recommandations de la CNIL sur la traçabilité](https://www.cnil.fr/fr/securite-tracer-les-operations).

## Vérifier l’installation

Sur un compte de test, vérifier le refus de connexion sans code, le rejet d’un code déjà utilisé, la récupération par code de secours et la disparition des anciennes sessions après modification. Un technicien ne doit pas pouvoir ouvrir le journal. Les tests de module se lancent avec `node --test test/securite.test.js`.

Les paramètres TOTP suivent la [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html). La fenêtre de vérification tolère une période de décalage. La limitation de tentatives de connexion est appliquée aussi aux changements du second facteur. Elle compte par adresse e-mail et par adresse de visiteur. Derrière le proxy HTTPS de la même machine, avec `PUBLIC_ORIGIN` défini, l’adresse du visiteur est la dernière de `X-Forwarded-For`, écrite par le proxy. Sans proxy déclaré ou pour une connexion directe, cet en-tête est ignoré. Avec un proxy placé sur une autre machine, la limite par adresse devient commune à tous les visiteurs. Voir les [recommandations OWASP sur l’authentification multifacteur](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).

## Mot de passe oublié

Avec le [SMTP configuré](RAPPORTS.md), cliquer sur **Mot de passe oublié**. Le lien du courriel ouvre le formulaire. Saisir séparément le code à douze chiffres puis un nouveau mot de passe. Le lien seul ne donne aucun accès. La référence publique du formulaire est retirée de la barre d’adresse. La double authentification reste obligatoire si elle était active. Toutes les sessions du compte sont fermées.

Seule l’empreinte du code lié à la demande est enregistrée. Un nouveau lien remplace le précédent. Validité de 30 minutes, cinq erreurs au maximum et trois envois par adresse par quart d’heure. Les demandes et changements sont journalisés sans code. Les sauvegardes logiques excluent ces demandes. Définir `PUBLIC_ORIGIN` pour obtenir les liens HTTPS de l’instance. À défaut le lien pointe sur la boucle locale du serveur. Aucun envoi en démo ou sans SMTP. Voir les [recommandations de récupération OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

Une page d’entrée peut ouvrir `/?email=…` pour préremplir une seule fois la connexion. Le premier script retire la requête et le fragment de l’historique affiché. Cela ne supprime pas les journaux d’un proxy. Ne pas journaliser les paramètres d’URL et n’y placer ni mot de passe ni jeton d’accès.

## Instance hébergée

`TERRAIN_HOSTED=1` active la mention d’hébergement européen. Configurer `TERRAIN_DPA_URL` et `TERRAIN_LEGAL_URL` avec des URL HTTPS sans identifiants, paramètres ou fragment. Les mentions sont accessibles à la connexion et dans les paramètres. Le SMTP et les sauvegardes se configurent sur le serveur, sans commande d’administration dans l’interface. Le code AGPL reste téléchargeable.

`TERRAIN_SUSPENDED=1` dans ce mode autorise la lecture, les exports dans le périmètre de l’utilisateur, l’authentification et la récupération d’accès. Les écritures métier, envois et purges automatiques sont bloqués après redémarrage. L’audit et les opérations techniques de sécurité restent actifs.

`TERRAIN_PLAN` (`solo`, `artisan`, `equipe`, `entreprise`), `TERRAIN_EXTRA_SEATS` (0 à 50) et `TERRAIN_PRICING` (`lancement` ou `normal`) fixent, en mode hébergé seulement, le nombre d’utilisateurs actifs autorisés. Le serveur refuse toute création ou réactivation de compte au-delà ; modifier un compte actif ou le désactiver reste possible. Après une baisse de formule, les comptes déjà actifs ne sont jamais désactivés automatiquement. Sans `TERRAIN_PLAN`, aucune limite : c’est le cas de la version libre.

`TERRAIN_EXTENSIONS=1` ouvre les outils métier de la 0.6 pour l’entreprise servie par ce processus, comme l’option `--extensions`. Absente, vide ou à `0`, la variable les laisse fermés, comme sur une installation 0.5. Toute autre valeur bloque le démarrage. Contrairement aux formules, elle s’applique aussi hors mode hébergé. Les routes de ces outils répondent alors 404 et leurs menus disparaissent. Les paramètres du responsable indiquent l’état en lecture seule. Une désactivation après usage ne supprime rien : la table `extension_records` reste en base et le passage de conservation y applique toujours les échéances.

## Surveillance

`GET /api/sante` contrôle la lecture de SQLite et l’espace disponible sur le volume des données. La réponse contient seulement `etat`, `version` et `disqueLibrePct` (entier de 0 à 100). En cas d’échec, HTTP 503 renvoie `erreur` et une valeur de disque nulle. L’endpoint est volontairement accessible sans session pour les sondes locales. En production, filtrer ce chemin au niveau du proxy pour réserver les contrôles à l’hébergeur.

## Périmètre des outils métier

Le responsable configure les accès temporaires, les plans, les listes de contrôles, les relevés fabricants, les tarifs et les relances. Le technicien retrouve ses pointages et la préparation de son véhicule. Un plan nécessite à la fois l’accès au site et une autorisation du responsable. Les comptes dédiés aux missions temporaires ont un plafond de droits qui s’applique même si le profil habituel est plus large. Voir [Service et missions](EQUIPE.md).

Les [liens d’accès client](ESPACE.md) confèrent des droits à leur détenteur. Vérifier le destinataire, utiliser la durée nécessaire et révoquer les liens devenus inutiles. Le lien et sa preuve sont exclus du journal et de l’export métier. Éviter les renseignements privés ou les codes dans les champs libres destinés au client.

Une copie hors ligne déjà téléchargée reste sur le téléphone jusqu’à son effacement. La révocation est vérifiée à la prochaine requête. En fin de mission, contrôler la synchronisation, effacer la tournée puis fermer la session. Les données de tournée, photos privées et PDF sont exclus du cache des ressources d’interface.

## Références, factures et rappels

Le chargement d’une bibliothèque fournisseur, l’activation ou la désactivation de ses modèles et les seuils de ces modèles sont réservés au responsable. Le droit de modifier le catalogue local ne donne pas ces droits. Une fiche technique peut être lue pendant l’intervention. Les liens externes sont ouverts à la demande. Contrôler leur origine et ne jamais y placer de secret.

Le responsable gère aussi les factures, les avoirs, les règlements, les envois SMS et les cibles de lecture vidéo. Les clients voient uniquement les pièces partagées avec leur site et peuvent retirer leur accord SMS. Un transfert de site retire les accès précédents. Vérifier les transferts plus anciens manuellement. Les accès constructeur ou passerelle sont configurés séparément sur le serveur, hors des sources et du navigateur.

## Suite métier

Les nouvelles routes demandent les deux options décrites dans [Suite métier](SUITE.md). Un changement de rôle ou de délégation est vérifié sur le serveur. Les paramètres sensibles, la configuration des droits, les demandes d’exercice des droits et les contrôles d’import restent réservés au responsable. N’accorder que les rubriques nécessaires, avec une date de fin. Ne jamais transmettre un lien d’activation à une boîte collective.

Une copie déconnectée ne reçoit les retraits d’accès qu’au retour du réseau. Protéger le téléphone, verrouiller le coffre, synchroniser puis effacer la tournée à la fin de la journée. Les nouvelles procédures expirent indépendamment des brouillons. En cas de départ, retirer le compte, vérifier les terminaux, les copies et les passations. Les services de supervision lisent des dépôts autorisés et ne commandent aucun équipement.

## Espace personnalisable

Les commandes du [nouvel espace](SIMPLICITE.md) nécessitent les trois options de démarrage. Les préférences des menus ne changent pas les droits existants. Seul le responsable peut modifier les rubriques d’entreprise, gérer les accès de proximité ou restaurer une visite. Le chargement d’une page et chaque action vérifient l’identité du compte côté serveur.

L’accès de proximité est distinct de la gestion générale du planning et fermé par défaut. Ne l’ouvrez qu’aux intervenants qui en ont besoin. Préférez la proposition au responsable. La prise directe exige une confirmation de l’accord du client par le technicien. Cette déclaration ne tient pas lieu de signature. Le serveur utilise une référence temporaire liée au technicien, vérifie les versions, les disponibilités et les contraintes avant affectation et ignore les champs de planning fournis par le navigateur lors de la prise. La recherche ne donne pas accès aux fiches d’autres sites. Sans le droit de voir tous les sites, la prise directe est ramenée à une proposition : seul le responsable peut alors affecter la visite, ce qui ouvre la fiche du site au technicien.

Une personne ayant un accès de proximité peut déduire qu’une visite est prévue dans une commune et estimer son éloignement. Cet accès mérite une révision régulière. Désactivez-le à tout changement de mission. À la restauration d’une sauvegarde, vérifiez les délégations et les étiquettes avant de rouvrir l’instance. Les étiquettes d’assistance n’accordent aucun droit sans authentification nominative et autorisation sur le site. Portail éteint, le champ d’étiquette est ignoré à la connexion. Avec de bons identifiants et une étiquette fermée, Terrain ouvre la session ordinaire du compte, l’indique au client et trace le refus : la réponse ne permet pas de tester un mot de passe à part.
