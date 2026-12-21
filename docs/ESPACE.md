# Espace client par site

Le responsable donne un accès temporaire à un site. Le client retrouve le nom de l’entreprise, l’adresse du site, ses rendez-vous, les rapports disponibles, les contrats et les documents partagés. Chaque autre site nécessite son propre lien, y compris pour un même client.

## Changement de client sur le site

Seul le responsable peut réaffecter un site. Clôturer les visites et attendre la fin des contrats en cours, ou créer une nouvelle fiche. Un transfert coupe l’envoi automatique, retire les anciens liens et isole les rapports, contrats et devis de l’ancien titulaire. Les coordonnées et notes inchangées sont effacées. Le responsable conserve les archives. Vérifier les coordonnées, le matériel et les documents avant d’inviter le nouveau titulaire. Pour les transferts antérieurs à la version 0.5.0, un rattrapage unique au premier démarrage masque dans l’espace client les rapports clôturés au nom d’un autre client ainsi que les rapports et contrats qui les précèdent. Il se fonde sur le nom du client figé dans chaque rapport. Un client simplement renommé peut donc voir son historique masqué : le responsable le conserve. Vérifier les sites transférés avant d’inviter le nouveau titulaire.

## Donner et retirer un accès

1. Ouvrir **Espace client** puis sélectionner le site. Les sites avec une demande en attente remontent en tête de liste.
2. Choisir la durée, de 1 à 30 jours, puis **Créer un lien**. Un nouveau lien remplace l’ancien. Copier le lien dès sa création, il ne pourra pas être réaffiché.
3. Vérifier l’identité et les pouvoirs du destinataire. Toute personne disposant du lien peut consulter le dossier du site, répondre aux rendez-vous et donner un accord. Utiliser un canal privé et la durée nécessaire. Une adresse locale convient à un essai sur le même appareil. Pour un accès distant, configurer au préalable une origine HTTPS accessible au client.
4. Si l’origine HTTPS, la messagerie et le courriel du site ou du client sont configurés, l’écran de création permet aussi de sélectionner un rendez-vous et de confirmer **Envoyer le lien par courriel**. L’envoi reste désactivé en démonstration. La création seule ne déclenche aucun envoi. Pour inviter par SMS ou programmer des rappels avec accord préalable, consultez le [guide SMS](SMS.md).
5. Pour couper l’accès avant son terme, revenir sur le site et sélectionner **Révoquer**. Un changement du courriel du site ou de sa fiche client, la réaffectation du site et son archivage révoquent aussi le lien.

Le serveur conserve une empreinte, un identifiant distinct et la date d’expiration. Le navigateur retire la partie confidentielle de l’adresse dès l’ouverture. Les appels du portail excluent les cookies, le stockage local et le cache hors connexion. L’accès se ferme après vingt minutes d’inactivité, à l’expiration ou en quittant la page. Pour le rouvrir, utiliser le lien initial. Ne pas enregistrer les en-têtes d’autorisation ni le contenu des requêtes dans les journaux du serveur ou du relais. Une révocation bloque les requêtes suivantes. Les documents déjà téléchargés restent sur l’appareil.

## Rendez-vous et demandes de changement

Le client peut confirmer une intervention future attribuée. Avec **Demander un autre horaire**, il reçoit au plus neuf possibilités pour la même durée et le même intervenant, entre la date prévue et les quatorze jours suivants, dès le lendemain au plus tôt. Les horaires testés sont 9 h, 11 h, 14 h et 16 h. Le calcul vérifie les dates du contrat, les créneaux occupés et les contraintes de planning enregistrées. Sans horaires individuels, il utilise les jours ouvrés et une pause de midi à 13 h. Avec les outils de la suite, le comportement par défaut reste le même intervenant. Un autre intervenant n’est proposé que si le responsable l’a autorisé dans **Relation client**, que l’intervenant affecté n’a pas le créneau et que le remplaçant est un technicien actif, hors mission temporaire et déjà habilité sur le site. Le changement d’intervenant est alors affiché au responsable, à côté de l’horaire demandé, avant **Accepter le changement**.

La proposition ne réserve aucun créneau. Le rendez-vous initial tient jusqu’à la décision du responsable. Une simulation locale tient compte des trajets, du départ et du retour configurés, de la pause et des visites déjà affectées. Contrôler les temps routiers réels, les pièces et les autres engagements avant **Accepter le changement**. Terrain vérifie à nouveau le créneau avant de déplacer le rendez-vous. En cas de refus, le rendez-vous initial reste en place. Le client retrouve la réponse en actualisant son espace.

## Rapports, contrats et documents

- Les rapports clôturés du site sont téléchargeables en PDF. La version de l’espace exclut notamment les notes internes, les cartes SIM, les photos de travail et les signatures. Les actions et la conclusion restent destinées au client. Relire ces textes avant clôture et ne jamais y inscrire de codes ou de données confidentielles.
- Les contrats affichent les dates, les visites annuelles et les montants. Les documents commerciaux s’affichent uniquement après partage depuis la gestion.
- Le client peut accepter un devis ou une proposition de renouvellement après avoir coché la case d’accord et confirmé. Le serveur vérifie la version affichée. L’accord est daté et journalisé. Le responsable doit ensuite finaliser le renouvellement. Ce mécanisme identifie le lien utilisé, sans certifier l’identité de la personne qui le détient. Une facture n’offre aucun bouton d’accord.

## Assistance et photos

Depuis **Assistance**, indiquer le problème et, si nécessaire, joindre jusqu’à trois photos. Éviter les visages, les codes et les documents personnels. Le navigateur réduit chaque image à 1 400 pixels sur le plus grand côté. Le serveur vérifie le JPEG, retire les métadonnées et limite chaque photo à 1 Mio. Au maximum, cinq demandes par site sur 24 heures et douze demandes ouvertes sont admises.

Le responsable peut consulter les images, publier une réponse puis clôturer ou remettre en cours le dossier. Le client voit sa demande, le nombre de photos et la dernière réponse. L’archivage ou la réaffectation du site efface les demandes et leurs images. Les demandes sans mise à jour depuis 180 jours sont supprimées au démarrage ou à l’utilisation suivante du module. Les réponses aux rendez-vous disparaissent après leur date ou en cas de modification du créneau. Les liens expirés sont également purgés. Les règles propres aux contrats et aux rapports restent applicables.
