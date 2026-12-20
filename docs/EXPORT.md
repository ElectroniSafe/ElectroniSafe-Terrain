# Export chiffré de l’entreprise

## Télécharger ses données

Le responsable ouvre **Paramètres → Exporter l’entreprise**. L’action reste possible pendant une suspension en lecture seule. Télécharger aussi [l’outil d’ouverture autonome](../public/ouvrir-export.js) avant la fin d’accès au service.

1. Choisir une longue phrase inédite de 16 à 256 caractères sur une ligne. Éviter les suites prévisibles et les mots de passe déjà utilisés. Confirmer la saisie et choisir **Exporter et chiffrer**.
2. Enregistrer `Entreprise.terrain` dans un espace protégé. Garder la fenêtre ouverte. Pour les gros volumes, utiliser un navigateur proposant l’enregistrement direct sur disque, par exemple Chrome ou Edge sur ordinateur. Les autres navigateurs peuvent conserver le téléchargement complet en mémoire.
3. Conserver la phrase séparément. Terrain la reçoit pour le chiffrement et ne l’inscrit ni dans l’archive ni dans le journal. Se connecter en HTTPS en dehors du poste local. En cas de perte, il faudra réaliser un nouvel export avant la suppression de l’instance.

## Vérifier et lire l’archive

Sur un ordinateur de confiance disposant de Node.js 24 ou plus récent (essayé avec la 26), placer `ouvrir-export.js` et l’archive dans un même dossier privé avec suffisamment d’espace libre pour le déchiffrement et l’extraction. L’outil n’utilise ni réseau ni paquet supplémentaire. Ouvrir un terminal dans ce dossier.

```sh
node ouvrir-export.js Entreprise.terrain
```

Saisir la phrase à l’invite masquée. Ne pas l’ajouter à la commande. L’outil vérifie l’intégrité du fichier et crée `Entreprise.terrain.tar` sans écraser un fichier existant. En cas d’interruption, supprimer toute sortie partielle avant de recommencer. Attendre la confirmation de réussite avant d’ouvrir le TAR avec un lecteur d’archives. Consulter **LIRE-MOI.txt** et vérifier des fiches, photos et rapports représentatifs.

Le TAR et son contenu extrait sont en clair. Limiter les accès, appliquer sa propre politique de conservation et retirer les copies intermédiaires lorsqu’elles ne servent plus. Pour une [sauvegarde restaurable](DONNEES.md), utiliser la procédure d’exploitation dédiée.

## Périmètre et traçabilité

- Fiches JSON en UTF-8, liens par identifiants, contrats et montants, utilisateurs, profils et disponibilités de planning configurées, équipements, catalogue, visites ouvertes et clôturées, informations de remise, signatures, journal disponible et réglages métier.
- Rapports PDF générés à partir des données figées à la clôture. Les JPEG sont aussi fournis séparément. Pour les rapports dépassant la limite de 64 Mio de photos incorporées, le PDF renvoie au dossier des clichés.
- Archives encore conservées incluses. Les éléments déjà effacés restent absents. Aucune copie des clés, mots de passe, sessions, paramètres SMTP ou facteurs d’authentification. Les points de départ personnels des intervenants sont exclus.
- Le serveur consigne dans le journal le responsable, le début et la fin de transmission ou l’échec. La livraison HTTP ne permet pas de confirmer la conservation du téléchargement sur le poste.
- Un seul export à la fois par instance via l’interface. La session du responsable est revérifiée pendant le traitement. Une déconnexion, une perte de droits ou la disparition d’un fichier photo interrompt l’export. Recommencer avec une nouvelle archive.
- L’archive est un flux TAR chiffré et authentifié par blocs de 1 Mio avec AES-256-GCM. Chaque export dispose d’un sel aléatoire de 16 octets. La dérivation utilise scrypt (N = 65 536, r = 8, p = 2). Chaque bloc possède un compteur distinct. Un bloc vide authentifié est obligatoire en fin de fichier.

## Outils métier

Le responsable retrouve dans `outils/` les données des modules utilisés, dont les coûts, les pointages, le stock, le SAV, les abonnements SIM, les demandes, les plans et les logos. Chaque image correspond au champ `image` du fichier JSON voisin. Les factures et avoirs émis, leurs PDF et leurs règlements sont dans `outils/billing_docs` et `outils/billing_payments`. Les références et les fiches constructeur font partie du catalogue. L’historique des envois SMS est séparé des autorisations, qui ne sont pas restaurées. Les relevés fabricants sont dans `releves/`. Les liens d’accès client, les jetons de synchronisation et les empreintes des cartes SIM ne sont pas repris.

L’archive peut contenir des plans d’installation et des détails financiers. Limiter l’accès au destinataire autorisé et conserver l’archive chiffrée. Les accès temporaires doivent être recréés après restauration d’une sauvegarde technique.
