# Plans des sites

## Préparer le plan

Le responsable ouvre **Plans des sites**, choisit un site et importe une image JPEG, PNG ou WebP de moins de 20 Mo. Un seul plan est conservé par site. Avant de choisir le fichier, masquer les codes, les identités et les informations inutiles à l’intervention.

Le navigateur réencode l’image en JPEG sur l’appareil, avec un fond blanc et un maximum de 2 048 pixels par côté. Le serveur vérifie le format et les dimensions, écarte les métadonnées EXIF et limite le plan à 1 500 Kio. Le fichier d’origine et son nom ne sont pas transmis.

## Placer les équipements

1. Choisir un matériel actif de la fiche du site.
2. Toucher ou cliquer sur le plan pour créer son repère. Pour déplacer un repère, le faire glisser au doigt ou à la souris. Avec le clavier, sélectionner un repère et utiliser les touches fléchées.
3. Vérifier le numéro de série et l’emplacement sous l’image. **Ouvrir la fiche** donne accès aux détails de l’appareil selon les droits existants.
4. Utiliser **Retirer le repère** si nécessaire. L’appareil reste dans le parc.
5. Choisir **Enregistrer les repères** avant de quitter. Une modification concurrente impose de recharger le plan.

Chaque équipement peut avoir un seul repère, jusqu’à 500 par site. Les positions sont relatives aux dimensions du plan. Un appareil retiré ou remplacé cesse d’apparaître. Placer son éventuel remplaçant à l’endroit approprié.

## Autoriser un intervenant

Le plan est initialement réservé au responsable. Dans **Accès des techniciens**, cocher individuellement les comptes autorisés. Décocher retire cet accès. Le serveur vérifie à chaque requête le compte actif, cette autorisation précise et l’accès courant au site. Une autorisation seule ne donne pas accès à la fiche du site. Une affectation seule ne permet pas de lire le plan.

Le technicien dispose de la consultation et des liens vers les équipements. Le remplacement de l’image efface tous les repères et toutes les autorisations du plan. Après une désactivation de compte, il faut autoriser de nouveau le technicien. Les consultations de l’image et les modifications sont inscrites au journal.

## Confidentialité et conservation

L’affichage nécessite une connexion. La tournée téléchargée, les rapports et les PDF ne contiennent ni le plan ni ses positions. Les réponses demandent au navigateur de ne rien mettre en cache. La vue en cours se ferme à la perte de connexion détectée et la vue du technicien se ferme également quand l’application passe en arrière-plan. Les droits sont vérifiés de nouveau durant l’affichage, environ toutes les douze secondes. Une révocation ne peut pas effacer une capture d’écran antérieure.

L’image réduite est dans la base de l’entreprise et suit ses protections et sauvegardes. Vérifier la configuration de chiffrement de la base et la protection des sauvegardes avant d’y déposer un plan sensible. **Supprimer le plan** retire aussi les repères et autorisations. L’archivage ou la suppression du site entraîne la même purge dans la base active.
