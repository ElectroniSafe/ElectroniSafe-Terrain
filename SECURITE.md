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

## Journal des actions

Le responsable consulte **Paramètres → Journal des actions**. Le journal présente vingt événements par page, du plus récent au plus ancien. Les libellés de personnes affichent le nom actuel associé à leur identifiant. Après suppression du compte, seul l’identifiant subsiste. Les traces enregistrent l’horodatage, l’identifiant de l’auteur, la nature de l’opération et la référence de l’objet. Elles évitent de recopier les fiches, numéros de téléphone, photos, mots de passe et secrets. Elles ne donnent pas les valeurs avant et après modification.

Les traces couvrent les écritures métier intégrées au serveur et les changements de sécurité, dont les connexions réussies et l’usage des secours. Ce journal applicatif ne constitue ni une preuve infalsifiable ni une surveillance exhaustive des lectures ou des opérations hors ligne. L’administrateur système qui contrôle la base peut la modifier. Pour les usages sensibles, prévoir une centralisation indépendante des journaux, un contrôle des consultations et des alertes.

L’application efface les événements antérieurs à **185 jours** au démarrage, à l’écriture et à la consultation. Pour adapter ce choix, fixer `TERRAIN_AUDIT_DAYS` en jours entiers, documenter le besoin, le périmètre et les droits des personnes. Gérer aussi les copies de sauvegarde. Informer les personnes concernées en amont et réserver les traces à la sécurité et à l’analyse des incidents. Utiliser le chronomètre d’intervention pour la facturation. Consulter les [recommandations de la CNIL sur la traçabilité](https://www.cnil.fr/fr/securite-tracer-les-operations).

## Vérifier l’installation

Sur un compte de test, vérifier le refus de connexion sans code, le rejet d’un code déjà utilisé, la récupération par code de secours et la disparition des anciennes sessions après modification. Un technicien ne doit pas pouvoir ouvrir le journal. Les tests de module se lancent avec `node --test test/securite.test.js`.

Les paramètres TOTP suivent la [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html). La fenêtre de vérification tolère une période de décalage. La limitation de tentatives de connexion est appliquée aussi aux changements du second facteur. Voir les [recommandations OWASP sur l’authentification multifacteur](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).
