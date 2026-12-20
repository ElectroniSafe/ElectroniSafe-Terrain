# Signaler une faille dans ElectroniSafe Terrain

**Écrivez en privé à [security@electronisafe.fr](mailto:security@electronisafe.fr)** avec l’objet « ElectroniSafe Terrain — signalement de sécurité ». Il s’agit du [contact de sécurité publié par ElectroniSafe](https://electronisafe.cloud/securite.html). Précisez le produit et demandez un canal protégé avant tout échange sensible.

Si la fonction est disponible sur GitHub, vous pouvez aussi utiliser **Security → Report a vulnerability** dans le dépôt. GitHub décrit les conditions de [signalement privé](https://docs.github.com/fr/code-security/how-tos/report-and-fix-vulnerabilities/report-privately). Gardez les détails hors des tickets, discussions et demandes de modification publics.

## Que transmettre ?

- Version de Terrain ou référence du commit, versions de Node.js et du navigateur, système d’exploitation.
- Fonction touchée, rôle utilisé, comportement observé, conséquence possible et conditions nécessaires.
- Étapes minimales pour reproduire le problème avec des données fictives, sur une instance isolée que vous êtes autorisé à tester.

N’envoyez aucun mot de passe, clé, cookie, fichier de base, journal brut, rapport, photo, capture d’un client ou adresse d’installation. Si vous rencontrez des données d’autrui, interrompez l’essai. Décrivez le type d’information exposé sans la copier.

## Versions suivies

| Version   | Suivi prévu                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------------- |
| 0.5.x     | Les corrections de sécurité visent la dernière révision de cette série.                                   |
| 0.4.x     | Corrections au cas par cas jusqu’à la migration vers la 0.5. Mettre à jour dès que possible.              |
| 0.1 à 0.3 | Pilotes privés. Les signalements restent utiles pour vérifier la version 0.5. Aucun rétroportage garanti. |

## Suivi du signalement

Les délais ci-dessous sont des **objectifs indicatifs à valider par ElectroniSafe pour Terrain**. Ils ne constituent pas une garantie contractuelle.

| Étape                        | Objectif                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| Accusé de réception          | Sous 3 jours ouvrés après réception.                                               |
| Première évaluation          | Sous 10 jours ouvrés après réception, avec demande de précisions si nécessaire.    |
| Suivi d’un problème confirmé | Un point d’avancement tous les 30 jours au plus tant que le problème reste ouvert. |

Le délai de correction dépend de l’impact et des moyens de réduction du risque. Convenons en privé des précautions à prendre et du calendrier de publication des détails techniques.

Pour protéger une installation, consultez le [guide de sécurité](docs/SECURITE.md) et le [guide des sauvegardes et des données](docs/DONNEES.md).

## In English

Please report vulnerabilities **privately** to [security@electronisafe.fr](mailto:security@electronisafe.fr) with the subject “ElectroniSafe Terrain — security report”, or through **Security → Report a vulnerability** on GitHub when available. Never open a public issue, discussion or pull request for a vulnerability. Include the Terrain version or commit, Node.js and browser versions, the affected feature and minimal steps to reproduce with fictitious data on an instance you are allowed to test. Never send passwords, keys, databases, raw logs or customer data. Security fixes target the latest 0.5.x release.
