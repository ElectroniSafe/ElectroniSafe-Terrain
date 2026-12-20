# Terrain sur téléphone

## Installer l’application

Utiliser l’adresse **HTTPS** du serveur de l’entreprise sur le téléphone. Pour un essai sur le poste du développeur, la boucle locale fonctionne aussi. Installer d’abord, puis se connecter au compte technicien depuis l’icône installée. Une application ajoutée à l’écran d’accueil peut avoir un espace de stockage distinct de l’onglet du navigateur.

- **Android ou ordinateur** — ouvrir le profil, puis **Application mobile**. Utiliser **Installer l’application** si ce bouton est disponible, ou la commande d’installation du navigateur.
- **iPhone ou iPad** — ouvrir le site dans Safari, choisir **Partager**, puis **Sur l’écran d’accueil**. Selon la version, activer l’ouverture comme application web.

Le manifeste déclare une fenêtre indépendante et des icônes de 192 et 512 pixels. Le navigateur décide de proposer l’installation. Voir les [prérequis des applications web installables](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable).

## Piles, batteries, matériel en panne et SIM

Le [guide du matériel](MATERIEL.md) détaille les cases individuelles et groupées, les écarts de consommation, les deux numéros de carte SIM et la préparation d’un remplacement. La tournée emporte les références et quantités configurées. Les numéros complets des cartes SIM et les photos du catalogue restent sur le serveur.

## Préparer une intervention sans réseau

Le responsable attribue le droit **Tournée hors ligne** aux techniciens concernés. Le serveur vérifie ce droit à la préparation et à la synchronisation. Même si le technicien voit le planning de l’équipe, la copie ne contient que ses propres visites ouvertes pour la journée choisie. Les tarifs, contrats, paiements, adresses électroniques et détails des remplacements déjà préparés sur le serveur restent hors de la tournée. Sans autorisation de voir les coordonnées, le contact, le téléphone et les notes de site sont aussi exclus. L’adresse d’intervention et les consignes restent utiles sur place. Ne pas recopier de coordonnées ou de codes d’accès dans les textes libres.

1. **Avant de quitter la zone couverte**, ouvrir **Mon planning → Tournée hors ligne** avec le profil technicien. Choisir le jour. Créer sur le téléphone une phrase secrète unique, différente du mot de passe professionnel, d’au moins 14 caractères. La confirmer et toucher **Enregistrer la tournée**.
2. Attendre la confirmation. Seules les interventions ouvertes de ce jour attribuées au technicien sont retenues, avec les informations de site utiles, les consignes, le matériel et le texte déjà enregistré. Les photos existantes restent sur le serveur. Tester l’ouverture en mode avion avant le premier déplacement.
3. **Sur place**, ouvrir la tournée avec cette phrase. Choisir la visite et toucher **Démarrer** pour décompter le temps. Si un chronomètre est déjà en marche, il reste actif. Avant de passer à un autre site, utiliser **Pause** ou **Arrêter**. L’arrêt est définitif. Un forfait peut être clôturé sans pointage. Pour une facturation horaire, un pointage est nécessaire.
4. **Ajouter ou remplacer un appareil** ouvre un formulaire selon les droits attribués. Sélectionner une référence dans le catalogue sans photo ou saisir le matériel manuellement. Scanner ou recopier sa série, vérifier le lieu, indiquer le motif si l’appareil en remplace un autre, puis toucher **Inscrire dans le brouillon**. L’ancien matériel sera retiré à la clôture. Les piles et photos de la ligne de remplacement se rapportent à l’ancien appareil. **Annuler cette opération** permet de retirer une saisie locale.
5. **Travaux par équipement** permet de détailler les travaux, consommations et photos. Renseigner une conclusion et éventuellement la prochaine date. Utiliser **Enregistrer sur ce téléphone** pour conserver le brouillon chiffré sans le transmettre.
6. **Vérifier et signer** enregistre le brouillon avant d’afficher les travaux, consommations, photos et durée pour relecture. Le client indique son nom et trace sa signature. La clôture sans signature dépend du droit accordé. Si la fiche du site et le compte le permettent, cocher l’envoi à l’adresse enregistrée. L’adresse de courriel reste côté serveur. Toucher **Confirmer la clôture et synchroniser** avant de quitter. Une signature non confirmée est perdue au verrouillage. Rouvrir une visite en attente pour la modifier annule la demande de clôture et efface sa signature.
7. **Au retour du réseau**, rester sur la liste des visites ou déverrouiller la tournée avec le même compte. Seules les clôtures confirmées sont envoyées automatiquement, avec un nouvel essai court en cas de réseau instable. Le bouton **Réessayer la synchronisation** reste disponible. Après confirmation du serveur, la visite quitte le coffre. Le dernier envoi supprime la copie locale. Aucun envoi en arrière-plan avec le coffre verrouillé.
8. Pour poursuivre en ligne, utiliser **Synchroniser le brouillon** puis vérifier et clôturer la visite dans le planning. La pose, l’échange ou le pointage démarrent la visite lors de cet envoi. Un simple brouillon conserve le statut initial.

**Temps et rapport.** Le téléphone enregistre une suite de commandes datées par rapport à l’heure de téléchargement. Le serveur vérifie leur ordre, les bornes temporelles entre préparation et réception et les chevauchements connus avec les autres pointages hors ligne de la tournée. Ces temps sont déclaratifs. Le serveur conserve la mention de leur origine et calcule seul les minutes facturées et les montants à partir du tarif horaire. La signature porte sur les travaux affichés, sans montant. L’heure de signature déclarée et l’heure de clôture sur le serveur sont distinctes. Le rapport définitif est archivé sur le serveur. Si l’envoi a été demandé et reste autorisé, il rejoint la file d’attente habituelle.

**Périmètre.** Les cartes SIM et le rapport définitif restent disponibles en ligne. Une visite ayant déjà des photos ou un remplacement sur le serveur doit être terminée en ligne pour que le client puisse les vérifier. Un ancien coffre préparé avant cette évolution conserve la synchronisation des brouillons seulement. La navigation dépend du service de guidage et de ses cartes. Une tournée par adresse d’application et par espace de navigateur. Les limites sont de six photos par ligne, 14 Mio par brouillon, 100 opérations de matériel et 250 commandes de chronomètre par visite.

**En cas de conflit.** Le serveur vérifie les droits, l’affectation, le site, la visite, le matériel et les références utilisées. Une modification concurrente ou un refus empêche l’ensemble de la transaction pour cette visite. Comparer les fiches et reporter manuellement les changements utiles avant d’effacer la copie. Si seule la réponse du serveur s’est perdue, un nouvel envoi identique n’ajoute ni matériel, ni rapport, ni courriel. Une empreinte du contenu confirmé, incluant le ticket aléatoire sous chiffrement, permet de reconnaître une clôture déjà reçue. Le serveur conserve les empreintes des tickets, les références du compte et de la visite, les intervalles de pointage et les accusés pendant 30 jours à compter du téléchargement, avec purge lors de la prochaine préparation ou synchronisation. Après ce délai, une reprise manuelle est nécessaire. Ne pas modifier le même brouillon dans plusieurs fenêtres.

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

Lors d’une modification des ressources de l’interface, vérifier les listes fermées dans `public/sw.js`, puis changer le nom de version du cache. Fermer puis rouvrir les fenêtres de l’application pour activer la nouvelle version. Tester une nouvelle préparation en ligne. Les tests de cohérence s’exécutent avec `node --test test/mobile.test.js test/droits-tournee.test.js test/sync-mobile.test.js`.

Le module `public/vendor/scanner.js` est une copie inchangée de `umd/index.min.js` du paquet navigateur `@zxing/library@0.23.0`. L’exécution côté serveur ne requiert aucune installation de dépendance npm. Les licences sont fournies dans [LICENSE-Scanner.txt](../public/vendor/LICENSE-Scanner.txt).

## Dicter une conclusion

**Dicter la conclusion** propose une saisie vocale si le navigateur dispose déjà de la reconnaissance en français sur l’appareil. Le microphone est demandé uniquement sur action volontaire. Terrain n’envoie pas l’audio à un service extérieur et ne le conserve pas. Si la reconnaissance locale est absente, la saisie manuelle reste disponible. Relire le texte avant la signature.
