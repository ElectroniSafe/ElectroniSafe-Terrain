# Contribuer à ElectroniSafe Terrain

Vous pouvez signaler une anomalie, améliorer un guide, proposer une fonctionnalité ou corriger le code. Merci de lire le [code de conduite](CODE_OF_CONDUCT.md). Pour une faille de sécurité, utilisez le [canal privé](SECURITY.md).

## Préparer une instance de démonstration

Utilisez Node.js 24 ou plus récent (essayé avec la 26), npm, Git et un navigateur récent. Depuis une copie du dépôt, placez-vous à la racine du projet.

```sh
git switch -c correction/visite-sans-intervenant
npm ci --include=optional --ignore-scripts
npm run demo
```

Ouvrez l’adresse locale indiquée par le serveur. Testez le parcours en tant que responsable puis en tant que technicien. Arrêtez la démonstration avec Ctrl+C. Utilisez uniquement des données fictives et un répertoire de travail distinct de toute installation en service.

## Vérifier sa modification

Ajoutez un test qui reproduit le problème ou décrit le nouveau comportement. Si vous modifiez les droits, vérifiez aussi le refus par le serveur et l’absence de données interdites dans ses réponses. Simulez les services cartographiques et la messagerie. Les tests ne doivent contacter aucun fournisseur réel.

```sh
npm test
npm run format:check
npm run check:licenses
npm run check:links
git diff --check
```

Pour une modification d’écran, rejouez aussi les deux parcours en navigateur. Ils démarrent un serveur de démonstration éphémère et pilotent Google Chrome installé sur le poste, sans télécharger de navigateur : `node scripts/recette.js` pour le responsable et `node scripts/recette-mobile.js` pour le technicien hors ligne.

Pour isoler un test, utilisez par exemple `node --test test/temps.test.js`. Vérifiez la suite complète sous Node.js 24 et 26. Indiquez les environnements que vous avez réellement testés.

## Conventions du projet

- Rédigez les écrans, messages d’erreur, guides, descriptions des tests et commentaires en français. Préférez le vocabulaire utilisé par les installateurs. Suivez les noms et conventions du module modifié.
- Respectez `.editorconfig` et le formatage Prettier du projet. Utilisez l’encodage UTF-8 et deux espaces en JavaScript. Identifiez les nouvelles sources du projet avec `SPDX-License-Identifier: AGPL-3.0-only` dans un commentaire adapté au langage. Préservez les mentions et licences des tiers.
- Privilégiez les outils existants. Toute nouvelle dépendance doit être limitée à `devDependencies`, sous licence MIT, Apache-2.0, BSD ou ISC. Expliquez son rôle et joignez le fichier de verrouillage mis à jour.
- Lors d’un ajout, déplacement ou retrait de fichier, vérifiez la liste de l’archive des sources dans `lib/source.js`. Mettez à jour le [guide concerné](docs/README.md) et le [journal des versions](CHANGELOG.md).
- Gardez les secrets, les paramètres d’instance et les coordonnées réelles hors des fichiers et de l’historique Git. Vérifiez le contenu préparé avec `git diff --cached` avant chaque commit.

## Proposer une modification

1. Recherchez un ticket existant. Pour une évolution importante, décrivez d’abord le besoin concret et les personnes concernées.
2. Préparez une modification ciblée par branche. Rédigez des messages de commit courts en français et joignez les tests au changement correspondant.
3. Ouvrez une demande de modification vers `main`. Expliquez le comportement avant et après, les conséquences pour les installations existantes, les vérifications faites et les limites connues.
4. Signalez les fichiers de tiers et leur provenance. Pour illustrer un écran, utilisez le mode démonstration. Respectez le principe de confidentialité du dépôt, **jamais de données réelles ni de captures de clients**.
5. Avant la fusion d’une contribution externe, faites confirmer l’accord ci-dessous. Répondez ensuite aux commentaires de relecture et relancez les contrôles après correction.

## Accord de contribution obligatoire (CLA)

**Avant la première intégration externe, ElectroniSafe doit faire valider juridiquement le texte de l’accord et ses modalités d’acceptation.** La section ci-dessous décrit le périmètre proposé. Une case cochée dans la demande de modification ne suffit pas à conclure l’accord.

Le CLA concerne la contribution identifiée par la demande de modification et les commits soumis à la fusion. Chaque titulaire de droits conserve la propriété de sa contribution. Il confirme être auteur ou disposer des autorisations nécessaires, notamment de son employeur le cas échéant. Les éléments de tiers restent soumis à leurs propres licences.

Pour sa part originale, le titulaire accorde à ElectroniSafe, à titre non exclusif et gratuit, dans le monde entier et pour la durée de protection des droits concernés, les autorisations suivantes pour Terrain et Terrain Pro.

- Reproduire et intégrer la contribution, en code source ou sous forme exécutable, avec sa documentation.
- L’adapter, la corriger, la traduire et la combiner avec d’autres composants.
- La représenter, la mettre à disposition en ligne et distribuer l’original ou les versions adaptées.
- Accorder des sous-licences pour ces usages, y compris dans **Terrain Pro sous licence commerciale**.

L’édition libre reste distribuée sous [GNU AGPL-3.0-only](LICENSE). Cette autorisation supplémentaire porte uniquement sur les contributions identifiées et les droits que leur titulaire peut accorder.

Pour organiser la signature, demandez la procédure en privé au [contact officiel d’ElectroniSafe](https://electronisafe.cloud/mentions-legales.html), avec l’objet « Terrain — CLA » et la référence de la demande. Les personnes chargées de la revue vérifient que l’accord couvre chaque contribution avant la fusion. Les justificatifs, signatures et coordonnées restent hors du dépôt et des discussions publiques.
