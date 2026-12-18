# ElectroniSafe Terrain · Essai sur téléphone

- Date __________ · Version de Terrain __________
- Android __________ · Chrome __________
- iPhone __________ · iOS et Safari __________

Cocher chaque colonne **après réussite sur le téléphone correspondant**. Laisser la case vide si le test reste à faire. Pour un échec, noter le numéro de ligne, l’appareil, la version et le résultat observé, sans donnée personnelle ni secret.

## Préparer l’essai

- Utiliser une instance de test **HTTPS**, avec certificat reconnu par les deux téléphones, hors mode démo. Le mode démo ne permet pas de vérifier la double authentification ni la remise du courriel.
- Prévoir un compte technicien de test avec [double authentification](SECURITE.md) et un responsable sur un second appareil. Pour chaque téléphone, attribuer deux visites fictives du jour, **A** et **B**, sur deux sites différents. Prévoir deux équipements par site et un tarif horaire de 90 € HT pour A. Sur le site de A, le responsable renseigne **45 minutes de maintenance** et **180 minutes d’installation**. Vérifier qu’aucune autre maintenance n’est prévue après A sur ce site.
- Préparer deux étiquettes fictives distinctes, un QR et un code-barres Code 128. Configurer un [relais de messagerie de test](RAPPORTS.md) qui capture les messages sur place et interdit tout acheminement externe. Désactiver l’envoi automatique pour A.

## Installer et travailler sur place

| N° | Vérification et résultat attendu | Android · Chrome | iPhone · Safari |
|---|---|:---:|:---:|
| 1 | Ouvrir Terrain en HTTPS sans alerte. Dans [Chrome](https://support.google.com/chrome/answer/9658361?hl=fr&co=GENIE.Platform%3DAndroid), ouvrir le menu puis **Installer**. Dans [Safari](https://support.apple.com/fr-fr/guide/iphone/iph42ab2f3a7/ios), choisir **Partager → Sur l’écran d’accueil**, puis **Ouvrir comme app web** si proposé. Relancer depuis l’icône. | ☐ | ☐ |
| 2 | Se connecter depuis l’icône. Un code de second facteur incorrect est refusé. Un code valide ouvre le planning du technicien avec A et B. | ☐ | ☐ |
| 3 | Dans **Mon planning → Tournée hors ligne**, choisir le jour et une phrase distincte du mot de passe, de 14 caractères minimum. **Enregistrer la tournée** et attendre la confirmation. | ☐ | ☐ |
| 4 | Prévoir une journée en mode avion et couper aussi le Wi-Fi. Fermer puis rouvrir l’application. La tournée reste verrouillée. Une phrase incorrecte échoue, la bonne ouvre A et B. | ☐ | ☐ |
| 5 | Sur A, détailler deux lignes, prendre une photo différente par équipement et cocher un remplacement de piles sur une seule ligne. Vérifier la référence et la quantité. **Enregistrer sur ce téléphone**. Saisir et enregistrer une note différente sur B. | ☐ | ☐ |
| 6 | Toujours hors connexion, relancer et déverrouiller. Les notes et photos restent sur les bonnes lignes. Laisser l’écran de tournée inactif cinq minutes et vérifier le verrouillage. | ☐ | ☐ |
| 7 | Pendant la coupure, faire modifier la consigne de B par le responsable. Rétablir le réseau sur le téléphone. Avec le même compte, choisir **Synchroniser le brouillon** pour A. Vérifier en ligne les deux photos, les quantités et l’absence de doublon. | ☐ | ☐ |
| 8 | Synchroniser B. Le conflit de version empêche l’écrasement. La consigne du responsable reste en ligne et la note du technicien reste dans le coffre local. Conserver ce brouillon pour le test de déconnexion. | ☐ | ☐ |
| 9 | En ligne, démarrer A. Alterner **Pause** et **Reprendre**, puis **Arrêter**. Vérifier l’exclusion des pauses et l’arrondi unique à la minute entamée sur le [temps travaillé](TEMPS.md). Avec le compte responsable, vérifier l’estimation au prorata de 90 € HT/h (par exemple 3 € HT pour deux minutes facturables). Sans le droit de voir les tarifs, le technicien ne voit ni tarif ni montant. | ☐ | ☐ |
| 10 | Dans A, ajouter un matériel du catalogue. Toucher **Scanner un QR** et autoriser la caméra. Vérifier le numéro, les zéros initiaux, l’arrêt de la caméra et la possibilité de corriger. Saisir le lieu et enregistrer. | ☐ | ☐ |
| 11 | Ajouter un second élément avec **Photo** ou **Galerie** et le Code 128. Refuser une première lecture, puis valider la bonne. Vérifier le numéro et le lieu. Aucune photo d’étiquette ne rejoint le rapport. | ☐ | ☐ |
| 12 | Compléter la conclusion de A. Pour la prochaine maintenance, vérifier les raccourcis à 3 mois, 6 mois et 1 an. Effacer la date, en saisir une manuellement puis choisir **Dans 3 mois**. Toucher **Signer**, relire le détail, saisir un nom fictif, tracer au doigt, effacer puis retracer. Confirmer et **Signer et clôturer**. Le rapport est en lecture seule. | ☐ | ☐ |
| 13 | Télécharger et ouvrir le PDF. Contrôler les lignes, photos, totaux par référence, minutes et tracé. Le tarif interne reste absent. | ☐ | ☐ |
| 14 | Vérifier le destinataire fictif, puis **Envoyer par e-mail**. Contrôler sur le relais isolé un seul message et ouvrir la pièce jointe. Sans relais de test, laisser la case vide. | ☐ | ☐ |

## Vérifier l’affectation des visites

| N° | Vérification et résultat attendu | Android · Chrome | iPhone · Safari |
|---|---|:---:|:---:|
| 14a | Le responsable ouvre **Interventions → À affecter**. Une seule suite de A est prévue à trois mois, sans intervenant, pour 45 minutes. À cette date, le téléphone du technicien ne présente aucun nouveau rendez-vous. | ☐ | ☐ |
| 14b | Le responsable affecte cette maintenance au technicien à une heure libre. Actualiser le planning du téléphone et vérifier le créneau. Repasser la visite sur **À affecter**, actualiser puis vérifier qu’elle disparaît du planning individuel. | ☐ | ☐ |
| 14c | Le responsable prépare une visite sur le site de A. Choisir **Installation** puis **Maintenance**. Les durées proposées passent de 180 à 45 minutes. Saisir 50 minutes pour vérifier l’ajustement manuel, puis annuler. | ☐ | ☐ |
| 14d | Sur un autre site fictif, créer un contrat avec deux échéances futures et cocher **Prévoir automatiquement les maintenances**. Vérifier que les deux visites restent à affecter et qu’aucune n’apparaît sur le téléphone. Voir le [guide des tournées](TOURNEES.md). | ☐ | ☐ |

## Contrôler la déconnexion et le stockage

| N° | Vérification et résultat attendu | Android · Chrome | iPhone · Safari |
|---|---|:---:|:---:|
| 15 | En ligne, toucher **Se déconnecter**. Vérifier la fermeture des fiches dans un autre onglet du même navigateur, essayer le retour arrière puis relancer depuis l’icône. Aucun dossier, rapport, cliché ou tracé ne doit réapparaître sans déverrouillage. | ☐ | ☐ |
| 16 | En mode avion, relancer. L’interface locale peut s’ouvrir. Le brouillon B reste chiffré et inaccessible sans la phrase du téléphone. Après déverrouillage, B reste récupérable et A a quitté la tournée. | ☐ | ☐ |
| 17 | Rétablir le réseau et se reconnecter. Comparer les versions de B, reporter la note utile sans perdre la nouvelle consigne et contrôler le résultat en ligne. Utiliser **Effacer cette tournée** seulement après vérification. | ☐ | ☐ |
| 18 | Se déconnecter puis relancer sans réseau. Vérifier l’absence de tournée récupérable. Contrôler séparément téléchargements, galerie, fichiers partagés et onglets. Supprimer les copies de test du téléphone et du relais. | ☐ | ☐ |

Le [cache de l’application](MOBILE.md) conserve les ressources statiques nécessaires au démarrage. La tournée chiffrée est stockée séparément dans IndexedDB. La déconnexion ne supprime ni ce brouillon ni les fichiers enregistrés par le téléphone. Si des outils d’inspection sont disponibles, vérifier que le cache du service worker ne contient aucune réponse métier, photo d’intervention ou PDF.
