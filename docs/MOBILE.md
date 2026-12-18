# Terrain sur téléphone

## Installer l’application

Utiliser l’adresse **HTTPS** du serveur de l’entreprise sur le téléphone. Pour un essai sur le poste du développeur, la boucle locale fonctionne aussi. Installer d’abord, puis se connecter au compte technicien depuis l’icône installée. Une application ajoutée à l’écran d’accueil peut avoir un espace de stockage distinct de l’onglet du navigateur.

- **Android ou ordinateur** — ouvrir le profil, puis **Application mobile**. Utiliser **Installer l’application** si ce bouton est disponible, ou la commande d’installation du navigateur.
- **iPhone ou iPad** — ouvrir le site dans Safari, choisir **Partager**, puis **Sur l’écran d’accueil**. Selon la version, activer l’ouverture comme application web.

Le manifeste déclare une fenêtre indépendante et des icônes de 192 et 512 pixels. Le navigateur décide de proposer l’installation. Voir les [prérequis des applications web installables](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable).

## Piles, batteries, matériel en panne et SIM

Le [guide du matériel](MATERIEL.md) détaille les cases individuelles et groupées, les écarts de consommation, les deux numéros de carte SIM et la préparation d’un remplacement. La tournée emporte les références et quantités configurées. Les numéros complets des cartes SIM et les photos du catalogue restent sur le serveur.

## Préparer une intervention sans réseau

Le responsable attribue le droit **Tournée hors ligne** aux techniciens concernés. Le serveur vérifie ce droit à la préparation et à la synchronisation. Même si le technicien voit le planning de l’équipe, la copie ne contient que ses propres visites ouvertes pour la journée choisie. Les tarifs, contrats, paiements, adresses électroniques et détails du matériel de remplacement restent hors de la tournée. Sans autorisation de voir les coordonnées, le contact, le téléphone et les notes de site sont aussi exclus. L’adresse d’intervention et les consignes restent utiles sur place. Ne pas recopier de coordonnées ou de codes d’accès dans les textes libres.

1. **Avant de quitter la zone couverte**, ouvrir **Mon planning → Tournée hors ligne** avec le profil technicien. Choisir le jour. Créer sur le téléphone une phrase secrète unique, différente du mot de passe professionnel, d’au moins 14 caractères. La confirmer et toucher **Enregistrer la tournée**.
2. Attendre la confirmation. Seules les interventions ouvertes de ce jour attribuées au technicien sont retenues, avec les informations de site utiles, les consignes, le matériel et le texte déjà enregistré. Les photos existantes restent sur le serveur. Tester l’ouverture en mode avion avant le premier déplacement.
3. **Sur place**, ouvrir la tournée avec cette phrase. Choisir la visite, déplier les équipements et noter les travaux, les changements de piles et les photos. Renseigner la conclusion et éventuellement une prochaine date. Utiliser **Enregistrer sur ce téléphone** avant de quitter. Une coche de remplacement de piles sera reportée dans la fiche d’équipement à la clôture en ligne.
4. **Au retour du réseau**, se reconnecter au même compte si besoin. Rouvrir la tournée, puis choisir **Synchroniser le brouillon** sur chaque visite et confirmer le site. Une visite transmise quitte le coffre. Après le dernier envoi, la copie locale est supprimée. Aucune transmission en arrière-plan.
5. Ouvrir la visite en ligne pour vérifier et terminer le dossier. L’envoi conserve le statut initial du rendez-vous. Pour un rendez-vous encore planifié, le démarrer afin de reprendre les lignes saisies.

**Périmètre.** Le mode hors connexion sert à consulter la journée préparée et à saisir les travaux sur les équipements existants. L’ajout et le remplacement de matériel, la modification des cartes SIM, le chronomètre, la signature, la clôture, le rapport final et son envoi se font en ligne. Un chronomètre déjà en marche continue jusqu’à la pause ou l’arrêt sur le serveur. Une saisie hors ligne ne démarre aucun décompte rétroactif. La navigation dépend du service de guidage et de ses cartes. Une tournée par adresse d’application et par espace de navigateur. Les limites sont de six photos par ligne et de 14 Mio pour le brouillon d’une visite, afin de laisser une marge pour le transfert.

**En cas de conflit.** Le téléphone vérifie le compte, l’affectation, la version de la visite, du site et du matériel concerné avant l’envoi. Le serveur recontrôle le compte, la version et le statut de la visite. En cas de conflit, les données restent sur le téléphone. Vérifier la dernière version en ligne, transmettre manuellement les changements utiles au responsable et contrôler le résultat avant d’effacer la copie. Si le réseau se coupe pendant l’envoi, vérifier le dossier en ligne avant tout nouvel essai. Ne pas modifier le même brouillon dans plusieurs fenêtres.

**En cas de retrait des droits.** Aucun serveur ne peut révoquer à distance l’accès à une copie déjà téléchargée sur un appareil en mode avion. Quand Terrain apprend un changement de compte, le retrait du droit hors ligne, la perte d’accès aux coordonnées présentes dans la copie ou la fin d’une affectation, il verrouille toute la tournée. La phrase seule ne suffit alors plus. Les brouillons enregistrés restent chiffrés. Reconnecter le propriétaire de la tournée et vérifier ses droits et ses affectations avec le responsable. Une ancienne tournée préparée avant la mise à jour nécessite une première validation en ligne par ce même compte.

## Scanner le QR ou le code-barres d’un élément

1. Dans la fiche du site ou pendant l’installation, choisir le modèle du catalogue. Renseigner une fiche pour chaque appareil physique.
2. Près du champ **N° de série**, toucher **Scanner un QR** et autoriser la caméra. Centrer un seul QR avec une marge autour. Le lecteur en direct est disponible sur les navigateurs compatibles en HTTPS ou en boucle locale. Il coupe la caméra dès la détection, à la fermeture de la fiche, en quittant l’écran ou après 45 secondes.
3. Pour un code-barres classique ou si la caméra en direct est indisponible, utiliser **Photo** ou **Galerie**. Les deux acceptent les QR et les codes-barres. Éviter les reflets. Le navigateur peut proposer un sélecteur de fichiers.
4. Comparer le résultat à l’étiquette de l’appareil, puis confirmer ou refuser. Un code EAN peut désigner le modèle commun à plusieurs exemplaires. Le numéro proposé reste modifiable. Saisir aussi le **lieu d’installation** puis enregistrer.

**Pour Ajax**, viser le QR de l’appareil. Sur le [MotionProtect Jeweller](https://alarmeajax.fr/wp-content/uploads/2021/02/Manuel-utilisateur-MotionProtect-Jeweller-Assistance-Ajax-Systems.pdf#page=20), le QR donne l’identifiant du détecteur. Sur certaines centrales comme la [Hub BP Jeweller](https://www.espace-domotique.fr/fr/index.php?controller=attachment&id_attachment=5788#page=25), l’ID reprend les huit premiers caractères du numéro de série. Terrain conserve la valeur confirmée, zéros initiaux compris, sans raccourcir automatiquement une série longue. Vérifier le marquage et recopier la série complète au besoin. Cette lecture sert à l’inventaire et ne réalise aucun appairage avec la centrale.

Le lecteur reconnaît un identifiant simple, éventuellement précédé d’une mention comme `S/N:`, `ID:` ou `Device ID:`. Un lien, un code composé de plusieurs champs ou un format non reconnu laisse le numéro inchangé. Saisir alors le numéro à la main. Le scanner ne lit pas les lettres imprimées seules.

Dans une tournée hors ligne, **Trouver par QR ou code-barres** ouvre la ligne correspondant exactement au numéro lu, sans distinction de casse, si elle est unique pour la visite. Un ID court et une série longue sont deux valeurs différentes.

Le module [ZXing JS](https://github.com/zxing-js/library) lit les images localement dans le navigateur. Les images du scanner ne sont ni envoyées à Terrain ni jointes au rapport. Seul le numéro validé est enregistré avec la fiche. Les photos d’intervention ajoutées aux lignes de travaux sont des pièces jointes distinctes.

## Protection de la copie

Avant une mise en service, remplir la [fiche d’essai sur Android et iPhone](ESSAI-TELEPHONE.md).

- Enregistrer les saisies avant de se déconnecter. La déconnexion ferme aussi les autres vues de Terrain qui reçoivent le signal du même navigateur et de la même origine. Le retour depuis l’historique recharge l’application. Une copie hors ligne autorisée reste chiffrée et nécessite sa phrase. Des empreintes calculées avec le sel de la copie permettent de comparer le compte et les affectations sans stocker leurs identifiants en clair. Vérifier les autres onglets, les téléchargements et la galerie séparément.

- Le service worker limite son cache à une liste fermée de fichiers statiques. Les API, PDF, photos d’intervention, URL avec paramètres et réponses métier restent hors du cache HTTP de l’application.
- La tournée est volontaire et chiffrée dans IndexedDB. La dérivation utilise PBKDF2-HMAC-SHA-256 avec 600 000 itérations et un sel aléatoire de 16 octets. La clé AES-GCM de 256 bits reste en mémoire. Chaque écriture utilise un nouvel IV aléatoire de 12 octets. La phrase secrète n’est ni envoyée au serveur ni stockée par l’application. Le [guide OWASP sur la dérivation de mots de passe](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) explique ces paramètres.
- Fermer ou verrouiller la tournée après usage. Le verrouillage intervient après cinq minutes d’inactivité, ou au retour à l’écran si les minuteries ont été suspendues. Une sauvegarde de précaution est alors tentée. Un navigateur fermé de force peut perdre une saisie non enregistrée. Toujours enregistrer explicitement.
- Protéger le téléphone par chiffrement et verrouillage système. Une désactivation du compte sur le serveur ne peut pas révoquer à distance une copie déjà téléchargée sur un appareil déconnecté. Le titulaire de la phrase peut la consulter sans réseau. Les copies restent sur l’appareil jusqu’à transmission, effacement ou éviction par le navigateur. **Effacer cette tournée** supprime aussi les brouillons non transmis. Prévoir un contrôle de fin de journée, la conduite à tenir en cas de perte du téléphone et une procédure de retrait de l’appareil.
- En cas d’oubli de la phrase, la copie locale n’est pas récupérable. Effacer les données du site dans les paramètres du navigateur la détruit, y compris les brouillons non envoyés. La copie locale ne remplace jamais une sauvegarde.

## Maintenance

Lors d’une modification des ressources de l’interface, vérifier les listes fermées dans `public/sw.js`, puis changer le nom de version du cache. Fermer puis rouvrir les fenêtres de l’application pour activer la nouvelle version. Tester une nouvelle préparation en ligne. Les tests de cohérence s’exécutent avec `node --test test/mobile.test.js`.

Le module `public/vendor/scanner.js` est une copie inchangée de `umd/index.min.js` du paquet navigateur `@zxing/library@0.23.0`. L’exécution côté serveur ne requiert aucune installation de dépendance npm. Les licences sont fournies dans [LICENSE-Scanner.txt](../public/vendor/LICENSE-Scanner.txt).
