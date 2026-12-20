# Service et missions

Chaque intervenant pointe son départ, ses pauses et son retour dans **Outils métier → Service et missions**. Le serveur date les actions. Une connexion est nécessaire. Le responsable compare, par journée de départ, le temps net de service, les minutes prévues sur site et les temps chronométrés des visites. L'écart peut inclure des trajets, de la préparation et des interventions sans pointage. Il ne prouve aucun déplacement. Le service reste ouvert jusqu’à la fin du pointage.

## Pointages et protection des données

L’entreprise est responsable de ce traitement. Avant la mise en service, l’inscrire dans son registre des traitements avec les éléments ci-dessous.

- **Finalité** : décompte du temps de travail des salariés et organisation des tournées. Les pointages ne servent ni à la géolocalisation, ni à une surveillance permanente, ni à une sanction automatique. Terrain ne demande pas la position du téléphone.
- **Données** : compte de l’intervenant, jour, heures de départ, de pause et de fin. Aucune position, aucune photo, aucun commentaire libre.
- **Base légale** : obligation légale de décompte de la durée du travail lorsque les salariés ne suivent pas tous le même horaire collectif (articles L3171-2 et D3171-8 du Code du travail). À défaut, intérêt légitime de l’employeur à organiser les interventions, à documenter après mise en balance. Pour un sous-traitant non salarié, s’en tenir à la gestion de la mission.
- **Information préalable** : informer individuellement chaque salarié avant sa première utilisation, par écrit : finalité, données, destinataires, durée, droits. Aucune information le concernant ne peut être collectée par un dispositif qui n’a pas été porté préalablement à sa connaissance (article L1222-4 du Code du travail).
- **Représentants du personnel** : dans les entreprises d’au moins 50 salariés, informer et consulter le CSE avant la mise en œuvre d’un moyen permettant un contrôle de l’activité des salariés (article L2312-38).
- **Destinataires** : l’intervenant pour ses propres pointages, le responsable pour toute l’équipe. Les collègues ne voient pas les pointages des autres.
- **Droits** : chaque intervenant consulte ses pointages dans l’écran **Service et missions**. Les demandes d’accès, de rectification ou de limitation sont adressées à l’employeur.

## Durée de conservation

Les pointages sont conservés **5 ans** par défaut à compter du jour de départ, au-delà de la prescription des salaires de trois ans (article L3245-1). Le responsable peut régler cette durée entre 1 et 10 ans dans **Paramètres → Durées de conservation → Pointages des intervenants (ans)** (paramètre `serviceYears`). Un an est le minimum : les documents de décompte restent à la disposition de l’inspection du travail pendant cette durée (article D3171-16). Retenir la durée la plus courte compatible avec les obligations de l’entreprise.

Le traitement quotidien de conservation efface les pointages arrivés à échéance, puis les traces de pointage correspondantes du journal des actions. Il s’applique aussi lorsque l’effacement automatique des documents reste en mode manuel. Le journal enregistre l’effacement sans détail. Le journal des actions est par ailleurs limité par `TERRAIN_AUDIT_DAYS`. Les sauvegardes antérieures restent soumises à leur propre durée de conservation.

En fin de contrat ou de mission, **désactiver** le compte : ses pointages restent conservés jusqu’à l’échéance, puis sont effacés automatiquement. La suppression du compte efface immédiatement ses pointages. Ne supprimer un compte qu’une fois l’obligation de conservation éteinte ou après avoir conservé les décomptes nécessaires par l’[export d’entreprise](EXPORT.md).

## Missions temporaires

Pour un sous-traitant, créer un compte technicien dédié et le limiter à ses dates de mission avant de remettre ses accès. Le responsable doit réattribuer les visites situées en dehors de cette période. La limitation ferme les sessions du compte et désactive les droits facultatifs, y compris les archives, le hors ligne et la clôture sans signature. L’intervenant conserve l’adresse du site, le matériel et les travaux de ses visites ouvertes. Éviter les renseignements personnels dans les notes libres. La limitation cesse uniquement sur décision du responsable. Après la date de fin, l’accès est refusé. Désactiver le compte en fin de mission.
