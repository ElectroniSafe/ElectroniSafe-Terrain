# Contrôle avant publication de Terrain 0.4.0

**Revue du 18 décembre 2026. Le dépôt reste privé.** Refaire les contrôles sur le commit qui sera étiqueté. Une case vide indique une décision ou une action encore nécessaire avant diffusion.

## Historique et données

- [x] Examiner toutes les références Git disponibles et lancer Gitleaks sur tout l’historique. Aucun secret détecté. La vérification complémentaire des chemins de postes, adresses réseau internes, identifiants et adresses électroniques n’a relevé que des mentions publiques de l’éditeur et un libellé de journal.
- [x] Vérifier les fichiers suivis, les exemples et les captures du [tableau de bord](images/apercu.png) et de la [proposition](images/tournee.png). Les deux captures viennent de la démo en mémoire. Aucun dossier client réel, journal d’exploitation, export, clé privée ou base de travail trouvé.
- [x] Comparer les sources livrées par [l’archive AGPL](../lib/source.js) avec les fichiers de l’édition libre. Le portail commercial, les configurations privées et les sauvegardes restent à l’extérieur.
- [x] Documenter les [destinataires et les données de cartographie](DONNEES.md). Les tests utilisent des fournisseurs simulés. Le service Europe de l’éditeur n’a pas d’adresse active.
- [ ] Faire confirmer par l’éditeur l’absence de données réelles dans les anciens exemples et les images. Les contrôles automatisés ne permettent pas d’établir l’origine de chaque donnée.

## Droits et engagements

- [x] Vérifier la [licence du projet](../LICENSE), les en-têtes SPDX et les licences déclarées des 16 paquets verrouillés, y compris les dépendances indirectes. Aucune licence GPL ou AGPL tierce détectée dans ces dépendances.
- [x] Vérifier les notices [ZXing](../public/vendor/LICENSE-Scanner.txt), [Lucide](../licenses/LICENSE-Lucide.txt), [Manrope](../licenses/LICENSE-Manrope.txt), les [crédits du plan](CARTE.md), la [source des communes](TOURNEES.md) et l’attribution du [code de conduite](../CODE_OF_CONDUCT.md).
- [ ] Faire confirmer par ElectroniSafe les droits de diffusion du nom, du logo, des icônes de l’application et des captures sous cette présentation.
- [ ] Faire valider le [CLA obligatoire](../CONTRIBUTING.md) et sa procédure de signature. Vérifier les droits de distribution dans Terrain Pro pour chaque contribution externe avant intégration. Conserver les preuves hors du dépôt.
- [ ] Confirmer les canaux privés de signalement et les délais proposés dans [SECURITY.md](../SECURITY.md).

## Reproductibilité et sortie

- [x] Après une installation propre, exécuter `node --test` sur Node 22 et 24. Les quatre combinaisons Ubuntu et Windows du [contrôle GitHub Actions du lot E](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/actions/runs/50292946168) ont réussi.
- [x] Exécuter Prettier, la vérification des liens et des licences, `npm audit` avec seuil bloquant élevé et la vérification hors ligne des 34 969 communes. Aucune vulnérabilité signalée lors de cette revue.
- [x] Tester avec des sites fictifs le tracé, la panne partielle, la réutilisation du cache et le retour du service dans Chrome, avec affichage de bureau et mobile.
- [ ] Avant déploiement, vérifier les services réels avec des adresses de test autorisées et suivre la [fiche d’essai sur téléphone](ESSAI-TELEPHONE.md) sur Android et iPhone.
- [ ] Obtenir l’autorisation explicite de publication et vérifier la réussite de la CI sur la révision retenue.
- [ ] Créer et vérifier le tag `v0.4.0` sur cette révision. Préparer la release avec le [journal des versions](../CHANGELOG.md), les consignes de migration des pays et la vérification des adresses.
- [ ] Après accord, vérifier le contenu exact des archives, rendre le dépôt public et publier la release.

### Commandes de contrôle

Depuis une copie complète qui contient toutes les branches et étiquettes, exécuter les commandes suivantes. Pour chaque version de Node, repartir d’une installation propre.

```sh
npm ci --include=dev --include=optional --ignore-scripts
node --test
npm run format:check
npm run check:links
npm run check:licenses
node scripts/communes.js --check
npm audit --include=dev --include=optional --audit-level=high
gitleaks git --redact=100 --no-banner --log-opts="--all --full-history" .
```

En cas d’alerte, suspendre la publication. Examiner le résultat en privé et révoquer tout secret exposé avant de reprendre la vérification.
