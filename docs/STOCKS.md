# Stocks et chargement

Terrain représente un dépôt commun et un véhicule par intervenant actif, responsable compris. Ces opérations nécessitent une connexion au serveur Terrain. Les mouvements réels restent distincts des recommandations de chargement.

## Préparer le dépôt

1. Dans **Stocks et chargement → Dépôt**, ajouter une référence par famille. Pour les piles et batteries, reprendre le libellé de la fiche d’alimentation. Pour les pièces et appareils, reprendre la référence exacte du modèle. La comparaison ignore la casse, les espaces en trop et les différences d’encodage des accents. Deux modèles de marques différentes portant la même référence restent indiscernables dans cette famille. Choisir des références distinctes dans ce cas.
2. Saisir si besoin le fournisseur, son code article, les prix unitaires d’achat et de vente HT en euros, la garantie en mois et les seuils. Une case de prix vide signifie « inconnu ». Une valeur de zéro signifie « gratuit ». La garantie est une durée indicative par référence. Le système ne suit pas les numéros de lots ni les dates de facture.
3. Dans **Mouvements**, choisir **Entrée au dépôt** et enregistrer le stock initial. Une **Sortie du dépôt** retire des unités du stock général. Un transfert place les unités dans le véhicule sélectionné. Un retour les rapporte au dépôt. Pour changer de véhicule, effectuer un retour puis un transfert. Vérifier le véhicule et la quantité avant validation.
4. Le dépôt affiche le stock physique, les réservations et le solde disponible. Une alerte apparaît si le disponible atteint ou passe sous le seuil. Au dépôt, zéro signale une rupture. En véhicule, zéro désactive l’alerte de seuil. Un solde négatif est toujours signalé. Les 100 derniers mouvements sont consultables.

La famille et la référence restent fixes pour conserver les correspondances. Les autres paramètres sont modifiables. À la désactivation ou suppression d’un intervenant, le solde comptable de son véhicule revient au dépôt. Contrôler physiquement la restitution avant de désactiver son compte.

## Réserver pour une visite

Le responsable choisit le véhicule et le jour, puis **Réservations**, la référence et l’intervention ouverte. Saisir la quantité totale à mettre de côté. Une nouvelle saisie remplace la précédente. Zéro libère la réservation. Une quantité réservée au dépôt reste indisponible pour les autres tournées et les transferts manuels.

La confirmation de chargement libère les réservations de la tournée, y compris si le conducteur prend moins que prévu. La clôture, la réaffectation, le changement de jour ou de site et la suppression de la visite libèrent ses réservations restantes. Une visite sans intervenant doit d’abord être affectée.

## Préparer la tournée

- Le conducteur ouvre **Mon chargement** et choisit le jour. Le responsable consulte chaque véhicule dans **Chargement**. Seul le conducteur concerné peut confirmer. Les techniciens ne reçoivent aucun prix, fournisseur ou mouvement d’un autre véhicule.
- Pour chaque site de maintenance ou dépannage, Terrain examine une seule fois les appareils actifs et leurs quantités de piles et batteries. Le dernier changement connu de la référence et la date d’installation servent de repères. Une date globale de changement ne s’applique que si cette famille ne comprend qu’une référence sur l’appareil.
- Une alimentation est proposée lorsque la durée en mois arrive à échéance au plus tard le jour de la tournée. Une date ou une durée inconnue donne une ligne à vérifier. Les fins de mois sont ajustées au dernier jour valide. Pour une installation, réserver explicitement les pièces nécessaires.
- Pour une même référence et une même visite, Terrain prend la plus grande quantité entre le besoin estimé et la réservation. Il additionne ensuite les visites et retranche ce qui se trouve déjà dans le véhicule. Le conducteur voit les quantités manquantes et les références encore hors suivi.
- Corriger **À prendre** selon les quantités effectivement retirées du dépôt puis choisir **Confirmer mon chargement**. La confirmation transfère ces quantités sans dépasser le manque prévu ni empiéter sur les réservations des autres tournées. Un complément reste possible si le besoin subsiste. Pour une marge supplémentaire, demander un transfert manuel au responsable.

Exemple pour trois piles prévues et quatre réservées sur la même visite. Avec une pile déjà en véhicule, Terrain propose d’en prendre trois. Si le conducteur en prend deux, la dernière confirmation indique trois piles en véhicule, quatre prévues et un écart de −1. La confirmation ne constate aucun changement de pile chez le client.

## Clôture et contrôle

À la clôture, les quantités de piles et batteries effectivement déclarées sur les lignes du rapport sont déduites du véhicule de l’intervenant pour les références suivies. Un remplacement consomme un appareil du nouveau modèle. Un appareil ajouté depuis l’intervention consomme une unité de son modèle. Une simple mention libre dans la conclusion ne crée aucun mouvement. Un ancien changement de piles sans détail ne permet pas de déduire une référence ni une quantité.

Une rupture de stock théorique laisse la clôture possible. Une référence en quarantaine après un rappel de lot ne bloque pas la clôture. Le mouvement apparaît alors comme **Utilisation en visite d’une référence rappelée**. Vérifier le lot réellement posé sur ces visites. Le solde négatif déclenche une alerte. Contrôler les entrées, les transferts et la consommation, puis enregistrer les mouvements manquants. Un double enregistrement, une référence répétée dans le chargement ou une modification concurrente entraîne le refus de l’opération. Actualiser les données avant de recommencer.

Le coût retenu à la clôture correspond au prix d’achat en centimes multiplié par les quantités. Une modification ultérieure du prix n’affecte pas la visite. Le compteur de coûts inconnus inclut les unités non suivies ou sans prix et compte une occurrence pour un ancien changement sans quantité. Les anciennes visites sans prix figé restent sans valorisation rétrospective. Le prix de vente reste indicatif.

Les opérations manuelles et confirmations sont tracées au journal. Les données de chargement, les réservations et les coûts sont séparés du rapport client. L’archivage des visites ou du site retire les liens correspondants sans remettre artificiellement des unités dans le véhicule. La dernière confirmation est conservée par véhicule et par jour jusqu’à son remplacement ou à la suppression de son rattachement.

## Tarifs et garanties

Le responsable consulte **Dépôt → Historique des tarifs** sur la référence concernée. La création et chaque modification du fournisseur, de son code article, du prix d’achat, du prix de vente ou de la garantie enregistrent les conditions datées. Un changement de seuil seul ne crée aucune ligne. Pour les références préexistantes, le tarif repris est signalé sans date connue.

Dans **Garanties**, rechercher un site, un modèle ou un numéro de série. Terrain rapproche la référence du modèle de la famille « Pièce ou appareil » et recherche les conditions connues à la date d’installation. La fin estimée correspond au jour de pose augmenté de la durée en mois, avec ajustement au dernier jour du mois si nécessaire. L’écran utilise la date du jour du serveur et inclut le dernier jour de la période estimée.

**À vérifier** signale notamment une date de pose ou une durée manquante, une référence non suivie, plusieurs marques pour le même modèle, des durées différentes sur le jour de pose ou une installation antérieure aux tarifs connus. Dans ce dernier cas, la première durée connue peut fournir une estimation indicative. Contrôler les justificatifs et les conditions du fournisseur avant toute prise en charge.

Lorsqu’un matériel a été retiré, le responsable peut enregistrer une fois son **retour fournisseur**. Sélectionner l’état physique de l’appareil puis confirmer. La date, l’état de l’appareil et l’estimation de garantie du jour restent consultables même après expiration. Cette opération documente le retour dans Terrain. Elle n’envoie aucune demande au fournisseur et n’ajoute aucune unité au dépôt. Le retour d’un stock disponible depuis un véhicule se fait toujours dans **Mouvements**.

L’historique tarifaire, les garanties et les retours fournisseur sont réservés au responsable. Les retours disparaissent à la suppression ou à l’archivage du matériel ou de son site. Une correction de modèle, de numéro de série ou de site supprime le rattachement au retour pour éviter toute attribution à un autre appareil.
