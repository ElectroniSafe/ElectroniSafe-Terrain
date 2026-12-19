# Notices d’utilisation dans Terrain

Terrain sert lui-même trois notices pas à pas destinées aux utilisateurs. Elles s’ouvrent depuis **Aide & support** (menu **Plus → Aide** sur téléphone) et se téléchargent en PDF.

| Notice               | Page                      | Visible par                   |
| -------------------- | ------------------------- | ----------------------------- |
| Guide du responsable | `public/aide/responsable` | Compte responsable uniquement |
| Guide du technicien  | `public/aide/technicien`  | Tous les comptes connectés    |
| Questions fréquentes | `public/aide/faq`         | Tous les comptes connectés    |

## Accès

- Les pages sont statiques, sans script, et respectent la politique de sécurité du contenu de Terrain. Elles ne contiennent aucune donnée d’entreprise.
- Sans session, toute adresse sous `/aide/` renvoie vers l’écran de connexion. Le guide du responsable, son PDF et ses illustrations (`responsable*`) répondent 403 aux autres comptes.
- Le service worker ne met pas ces pages en cache. Une connexion au serveur est nécessaire pour les lire. Le PDF peut être enregistré sur l’appareil.

## Mettre à jour une notice

1. Modifier la page HTML dans `public/aide/`. N’écrire que ce qui existe dans l’interface, avec les noms exacts des boutons.
2. Les captures sont dans `public/aide/img/`, en JPEG, préfixées `responsable-` ou `technicien-`. Les réaliser uniquement avec des **données fictives** sur une instance d’essai, sans mot de passe, clé ni code visible. Masquer les champs sensibles avant la capture.
3. Régénérer les PDF avec Chrome ou Edge sans fenêtre, puis vérifier leur rendu :

```sh
node scripts/notices-pdf.js
```

Le script sert `public/` en lecture seule sur la boucle locale le temps de l’impression. La variable `CHROME_PATH` désigne un autre navigateur Chromium.

4. Lancer `node --test test/aide.test.js`. Le test vérifie les droits d’accès, l’absence de script, les liens et la déclaration des sources dans `lib/source.js`.
