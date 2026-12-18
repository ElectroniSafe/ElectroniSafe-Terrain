# Clôture et remise des rapports

## Consommables et matériel

La version 0.3 imprime les quantités déclarées sur chaque appareil et un total par type et référence. Une ancienne case cochée sans quantité n’entre pas dans le calcul. La ligne de [remplacement d’un appareil](MATERIEL.md) reprend automatiquement les deux références, les numéros de série, le lieu et le motif. Un changement de SIM renseigné sur l’appareil en place ajoute uniquement la fin du numéro à la note automatique.

## Sur le téléphone

1. Démarrer l’intervention depuis le planning. Remplir le détail des travaux et sélectionner les photographies. Réserver les clichés aux équipements, sans personne, code, identifiant ni écran de surveillance. Après vérification des lignes, rédiger la conclusion.
2. **Signer** enregistre le brouillon en ligne et met en pause le chronomètre s’il tourne. Faire relire au client le détail, les photos et la conclusion. Sur l’écran de validation, saisir son nom, lui faire tracer sa signature au doigt et confirmer la prise de connaissance. **Signer et clôturer** verrouille le rapport. Si le client demande une correction, refermer la validation, rectifier et présenter à nouveau le document. Relancer le compteur si le travail reprend.
3. En l’absence du client, **Clôturer** permet de produire un rapport sans signature après confirmation. Ne jamais signer à sa place. L’application recueille un tracé et une déclaration de prise de connaissance. Ce dispositif ne vérifie pas l’identité et ne fournit ni signature électronique qualifiée ni horodatage certifié.
4. Ouvrir **Rapports** pour télécharger le PDF. Il est produit côté serveur à partir des données figées, des photographies et de la signature éventuelle. La durée réelle et les minutes facturables y figurent lorsque le compteur a été utilisé. L’estimation HT interne est accessible dans Terrain avec le droit de voir les tarifs et les montants. Elle reste exclue du PDF client. Le bouton **Imprimer** utilise la fonction d’impression du navigateur.

## Envoi manuel

Le [droit de télécharger le PDF](SECURITE.md) commande aussi le bouton d’impression. Le droit d’envoi est indépendant. Sur une instance équipée, une personne autorisée à consulter et envoyer le rapport peut le transmettre par **Envoyer par e-mail**. Sans accès aux coordonnées, elle confirme l’envoi au destinataire enregistré sans voir ni saisir son adresse. L’adresse retenue à la clôture est celle du site ou, à défaut, celle du client titulaire. Elle ne suit pas les changements de fiche ultérieurs. En cas d’erreur, privilégier la remise du PDF après vérification indépendante du destinataire. Les archives antérieures à la version 0.2 n’ont pas de destinataire enregistré.

Le mode de démonstration de Terrain Libre refuse les envois. Pour activer l’envoi manuel sur un serveur réel, définir dans son environnement protégé les variables ci-dessous et redémarrer.

| Nom                   | Rôle                                                 |
| --------------------- | ---------------------------------------------------- |
| TERRAIN_SMTP_HOST     | Relais SMTP choisi par l’installateur                |
| TERRAIN_SMTP_PORT     | 465 pour TLS direct ou 587 pour STARTTLS obligatoire |
| TERRAIN_SMTP_FROM     | Adresse d’expédition autorisée                       |
| TERRAIN_SMTP_USER     | Identifiant du relais                                |
| TERRAIN_SMTP_PASSWORD | Secret injecté par le gestionnaire de secrets        |

La configuration s’appuie sur [Nodemailer](https://nodemailer.com/smtp). Ne jamais mettre ces valeurs dans le code ou les fichiers de l’archive. Tester le relais sur une instance isolée et des données fictives. Un envoi confirmé correspond à une acceptation par le relais, sans preuve de réception finale. Après un incident, vérifier les traces du relais avant toute nouvelle tentative. L’application impose une minute entre envois confirmés du même document. Pour un PDF dépassant 18 Mio, utiliser un canal de remise approprié. Le logiciel oriente vers l’impression navigateur si les photos à traiter dépassent 64 Mio.

**Données sensibles.** Un PDF contenant des informations de sûreté, des photos ou des signatures demande une protection adaptée. Le TLS du relais ne chiffre pas la pièce jointe de bout en bout. Vérifier les règles de confidentialité du client, la conservation par le fournisseur de messagerie et le canal autorisé avant tout envoi. Ne pas activer l’automatisation lorsque les rapports exigent un canal distinct.

## Envoi à la clôture

Avec l’option [Terrain Pro](LICENCE-PRO.md) `envoi_auto` et le relais configuré, le responsable peut autoriser l’envoi sur la fiche du site. Vérifier l’adresse et la sélection de l’envoi lors de la clôture. Contrôler ensuite le statut dans les rapports. Si la licence expire ou si le droit est retiré, les demandes encore en attente sont annulées. Un renouvellement ne les relance pas. Pour une remise incertaine, vérifier le relais avant tout envoi manuel.

## Stockage

Les tracés et les informations de remise sont conservés avec le dossier. Aucun relevé de pression ou d’horodatage par point du tracé n’est transmis. Les droits d’accès suivent ceux du rapport. Prévoir une information des personnes et une durée justifiée. Consulter [la gestion des données](DONNEES.md) pour l’export et l’effacement d’un site.
