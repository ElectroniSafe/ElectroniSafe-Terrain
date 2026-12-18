# ElectroniSafe Terrain · Édition libre

Application web en français de gestion des interventions d’alarme et de vidéosurveillance. Une installation correspond à une entreprise. Le responsable planifie les visites. Chaque technicien retrouve ses missions et publie ses comptes rendus depuis son navigateur.

**Version 0.1 pour pilote.** Les données restent sur le serveur de l’installateur. Aucun compte éditeur, aucune clé d’API, aucune télémétrie. Le cœur métier fonctionne sans abonnement. L’application utilise Node.js, SQLite et les ressources visuelles fournies dans ce répertoire.

![Tableau de bord avec des données de démonstration](apercu.png)

## Essayer en cinq minutes

Prérequis de cette version sur Windows, Linux ou macOS · [Node.js](https://nodejs.org/) 22.17 ou plus récent et navigateur moderne. Aucun module à installer par npm. Un avertissement concernant le module expérimental SQLite peut apparaître avec Node 22.

1. Extraire entièrement l’archive. Sous Windows, double-cliquer sur **Demo.cmd**. Ailleurs, ouvrir un terminal dans ce dossier et lancer `node server.js --demo`. Garder la fenêtre ouverte. L’adresse de démonstration est [127.0.0.1 sur le port 4318](http://127.0.0.1:4318).
2. Explorer le tableau de bord. Cliquer sur un repère de la carte, une intervention ou une alerte pour ouvrir la fiche. Les graphiques montrent les volumes des sept derniers jours, des sept prochains jours ou, pour les contrats, une mesure tous les 30 jours sur six mois.
3. Choisir **Mode démo**, puis **Emma Laurent**. Sur un petit écran, toucher les initiales en haut à droite. Ouvrir la visite du Garage du Lac, déjà en cours. Déplier un équipement, saisir une action, joindre une image de test et cocher le remplacement des piles si nécessaire.
4. Écrire une conclusion et choisir une prochaine date. Enregistrer pour reprendre plus tard ou clôturer pour archiver. Utiliser **Imprimer / PDF** et sélectionner la destination PDF du navigateur. Le rapport comprend les photos jointes. Vérifier le fichier et le destinataire avant la remise.
5. Revenir au profil administrateur **Thomas Martin**. Vérifier la dernière date des piles dans Équipements, retrouver la visite dans Rapports et confirmer le nouveau rendez-vous dans Planning. Pour arrêter le serveur, utiliser Ctrl+C.

Les exemples locaux sont fictifs, les positions de démonstration sont approximatives et les dates sont calculées au premier lancement. L’instance de démonstration autorise le changement libre de profil. **Ne jamais y saisir de données réelles ni la partager sur le réseau.** Pour recommencer avec de nouveaux exemples, lancer le mode démo avec un répertoire `TERRAIN_DATA_DIR` neuf.

## Ouvrir son propre espace

Sous Windows, double-cliquer sur **Demarrer.cmd**. Sur les autres plateformes, exécuter `node server.js` depuis ce dossier. Ouvrir [l’espace vierge sur le port 4317](http://127.0.0.1:4317). La première configuration est réservée à l’accès local, avant exposition à travers un proxy. Créer immédiatement le compte du responsable avec une adresse valide et un mot de passe unique. Il n’existe aucun mot de passe prédéfini.

- **Techniciens** — créer les comptes individuels. Transmettre les identifiants par un canal protégé. Chaque utilisateur peut changer son mot de passe depuis son profil. Le responsable peut réinitialiser celui d’un technicien. Avant tout départ, réattribuer ses tâches ouvertes, puis désactiver son compte.
- **Clients & sites** — une fiche par lieu d’intervention avec identité du client, interlocuteur, téléphone, e-mail, adresse et consignes. Pour un client multisite, créer une fiche par site en précisant le nom du lieu. Ne jamais saisir de codes ou de mots de passe dans ces champs.
- **Équipements** — famille, désignation, marque, modèle, numéro de série, emplacement, installation et dernier remplacement des piles. L’alerte après deux ans est un repère à adapter aux préconisations du fabricant. La recherche globale accepte le nom, la ville et le numéro de série.
- **Contrats** — dates, montant, paiement, visites prévues par an et prestations. Le nombre de visites est indicatif. Une alerte signale les échéances sous 30 jours et les montants à encaisser. Pour renouveler, créer un nouveau contrat avec sa propre référence et ses nouvelles dates.
- **Planning** — sélectionner la journée et le technicien. Les créneaux ouverts qui se chevauchent sont refusés. Choisir un contrat valide à la date de visite ou sélectionner « Hors contrat · à la demande ». Une visite recommandée par un technicien est proposée dans le planning jusqu’à ce qu’une maintenance soit prévue à cette date ou plus tard. Le responsable confirme le créneau.
- **Interventions** — démarrer le jour de la visite. La date de l’intervention sert de date aux changements de piles. Corriger le rendez-vous avant clôture si l’intervention a été décalée. Ajouter au besoin un matériel, saisir le détail par ligne et enregistrer. L’enregistrement est manuel. Les photos sont redimensionnées et réencodées sur le téléphone. Limites de six photos par ligne, 2 Mio par JPEG, 15 Mio par envoi JSON. Enregistrer en plusieurs fois si nécessaire.
- **Rapports** — la clôture fige les lignes, les photos, le site et le nom de l’intervenant. Les consignes internes n’apparaissent pas dans la copie destinée au client. Les rapports archivés sont en lecture seule. La remise est manuelle, sans envoi automatique de courriel.

## Donner accès aux téléphones de l’équipe

Le mode local se limite au poste qui exécute le service. Un téléphone doit joindre **le même serveur en HTTPS**. L’adresse 127.0.0.1 saisie sur le téléphone désigne le téléphone lui-même. Prévoir un hébergement maîtrisé ou un accès privé par VPN, un nom de domaine, un certificat valide, un serveur maintenu et des sauvegardes testées.

1. Initialiser localement l’espace vierge dans le répertoire de données qui sera utilisé en exploitation. Arrêter le processus. Conserver les données sur un volume chiffré, hors de l’arborescence publiée. Régler le serveur et les appareils sur le même fuseau horaire.
2. Relancer le service avec `node server.js` sous un compte dédié. Les lanceurs Windows sont réservés au mode local. Exemple PowerShell pour un domaine à remplacer et une base déjà initialisée dans le dossier indiqué.

```powershell
$env:PUBLIC_ORIGIN = "https://terrain.exemple.fr"
$env:TERRAIN_DATA_DIR = "D:\DonneesProtegees\Terrain"
$env:TZ = "Europe/Paris"
node server.js
```

3. Placer un proxy HTTPS devant le port local 4317. Garder le port applicatif inaccessible depuis Internet. Le proxy doit préserver Host, Origin et les cookies sécurisés. Exemple de configuration [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) à adapter au domaine et au réseau.

```text
terrain.exemple.fr {
    reverse_proxy 127.0.0.1:4317
}
```

4. Sur le téléphone, ouvrir le domaine HTTPS, se connecter et vérifier la tournée. La liste s’actualise au retour au premier plan et toutes les 45 secondes hors saisie. Dans la visite, ouvrir **Itinéraire** ou **Waze** pour transmettre la destination à l’application de navigation. En usage réel, le tableau de bord affiche les adresses. Le plan IGN de Chambéry est réservé à la démonstration pour éviter le géocodage externe automatique.
5. Avant le pilote, tester sur les téléphones concernés la prise de vue, la récupération après coupure et l’impression. Une connexion au serveur est nécessaire. Le logiciel n’enregistre pas de brouillon hors ligne et ne suit pas la position du technicien.

## Sécurité, sauvegardes et RGPD

Lire le [guide des données](DONNEES.md) pour les commandes d’administration hors ligne, l’export ciblé, l’effacement d’un dossier et la restauration. Le fichier SQLite contient aussi les photographies. **Aucun chiffrement au repos n’est fourni par SQLite dans cette configuration.** Sécuriser le volume, les appareils et les sauvegardes. Définir les droits, les notices et les durées, vérifier les habilitations, tester la restauration et organiser une revue de sécurité avant toute ouverture externe. Prévoir une authentification renforcée en amont et une journalisation adaptée aux risques de l’entreprise. Voir le [guide de sécurité de la CNIL](https://www.cnil.fr/fr/guide-de-la-securite-des-donnees-personnelles).

Cette version s’adresse à une petite équipe. Elle charge en mémoire la liste des dossiers autorisés, puis récupère les photographies à la demande. Elle ne fournit ni service de facturation, ni envoi automatique de rapport, ni sauvegarde planifiée, ni certification de conformité.

## Développement et distribution

- Lancer les tests avec `node --test`. Ils utilisent des bases séparées et des secrets éphémères. Le code du serveur se trouve dans `server.js` et `lib/`. L’interface de navigateur fonctionne directement depuis `public/` sans outil de compilation.
- Seul ce dossier constitue l’édition libre. Conserver le portail commercial, les bases, exports, sauvegardes et configurations privées ailleurs. Examiner chaque fichier avant toute diffusion, y compris les ressources visuelles et leurs droits.
- Le code applicatif est fourni sous [GNU AGPL-3.0-only](LICENSE). Le lien **Paramètres → Code source** propose l’archive locale `/source.tar.gz` construite à partir de la liste de fichiers de `lib/source.js`. Maintenir cette liste lors des modifications et redémarrer le service après une mise à jour. N’insérer aucun secret dans le code ou les fichiers distribués.
- Crédits graphiques · [Manrope](LICENSE-Manrope.txt), [Lucide](LICENSE-Lucide.txt), [plan de démonstration IGN](CARTE.md). Le pictogramme IA et la palette proviennent du [site ElectroniSafe](https://electronisafe.cloud/). Les droits sur le nom et le logo restent distincts de la licence du code. Pour une redistribution sous une autre identité, remplacer `public/logo.png` et adapter les mentions de marque.

Le logiciel est fourni sans garantie, dans les limites prévues par la licence.
