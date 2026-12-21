// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const terrainSecurity = (() => {
  const events = {
    'reset-demande': 'Récupération demandée',
    'reset-echec': 'Courriel de récupération non remis',
    'reset-code-refuse': 'Code de récupération refusé',
    'reset-termine': 'Mot de passe réinitialisé · sessions révoquées',
    'export-debut': 'Export de l’entreprise commencé',
    'export-fin': 'Export de l’entreprise terminé',
    'export-echec': 'Export de l’entreprise interrompu',
    csv: 'Export des consommations',
    'profil-modifie': 'Profil de droits modifié',
    'profil-cree': 'Profil de droits créé',
    'affectation-profil': 'Profil du technicien modifié',
    'retention-settings': 'Durées de conservation modifiées',
    'retention-enabled': 'Effacement automatique activé',
    'retention-disabled': 'Effacement automatique désactivé',
    'retention-refuse-manuel': 'Activation refusée · gestion manuelle',
    'retention-refuse-verification': 'Activation refusée · vérification des durées en cours',
    'retention-refuse-obligation': 'Activation refusée · obligation de conservation',
    erase: 'Effacement',
    'keep-litige': 'Conservation · litige',
    'keep-obligation': 'Conservation · obligation',
    'keep-suivi': 'Conservation · suivi du dossier',
    'keep-correction': 'Conservation · correction',
    'licence-import': 'Licence importée',
    'licence-remove': 'Licence retirée',
    'licence-expired': 'Ancienne licence effacée',
    'auto-cancelled': 'Envoi automatique annulé',
    'auto-uncertain': 'Envoi à vérifier',
    setup: 'Création du responsable',
    login: 'Connexion',
    logout: 'Déconnexion',
    password: 'Mot de passe modifié',
    replace: 'Remplacement',
    sim: 'Carte SIM',
    POST: 'Création',
    PUT: 'Modification',
    DELETE: 'Suppression',
    signature: 'Signature',
    send: 'Envoi du rapport',
    'send-failed': 'Envoi non confirmé',
    pdf: 'Téléchargement PDF',
    timer: 'Chronomètre',
    close: 'Clôture',
    plan: 'Planification',
    geocodage: 'Recalcul de la position',
    'affectation-tournee': 'Affectation de tournée',
    'purge-dossiers': 'Purge des dossiers et traces arrivés à échéance',
    'parc-cycle': 'Mise à jour d’un cycle',
    'parc-suppression': 'Retrait d’un élément du carnet',
    'parc-reception': 'Réception d’une installation',
    'parc-reception-annulee': 'Annulation d’une réception',
    'parc-pdf': 'Téléchargement de la réception',
    'parc-etiquette': 'Étiquette du parc',
    'parc-plan': 'Modification d’un plan',
    'parc-plan-vu': 'Consultation d’un plan',
    'commerce-devis': 'Gestion du devis',
    'commerce-planification': 'Planification du devis',
    'commerce-revision': 'Révision de contrat',
    'commerce-export': 'Export comptable',
    'achat-commande': 'Commande fournisseur',
    'achat-reception': 'Réception fournisseur',
    'achat-annulation': 'Annulation de commande',
    'flotte-vehicule': 'Suivi du véhicule',
    'flotte-releve': 'Relevé de compteur',
    'flotte-retrait': 'Retrait du véhicule',
    'garantie-enregistrement': 'Garantie enregistrée',
    'garantie-retour': 'Retour sous garantie',
    'lot-creation': 'Création du lot',
    'lot-pose': 'Pose depuis le lot',
    'lot-rappel': 'Rappel de lot',
    'lot-verification': 'Vérification d’un lot',
    'prestataire-mission': 'Mission du prestataire',
    'prestataire-decision': 'Décision sur une mission',
    'liaison-signaux': 'Actualisation des relevés techniques',
    'accueil-client': 'Modification de l’accueil client',
    'urgence-planifiee': 'Affectation urgente',
    'tournee-regroupee': 'Regroupement de visites',
    'bibliotheque-import': 'Import d’un modèle fournisseur',
    'bibliotheque-reserve': 'Ajout d’une référence inactive',
    'bibliotheque-activation': 'Activation d’un modèle fournisseur',
    'bibliotheque-retrait': 'Désactivation d’un modèle fournisseur',
    'bibliotheque-mise-a-jour': 'Mise à jour de la fiche fournisseur',
    'bibliotheque-seuil': 'Réglage du seuil de consommation',
    'facture-emetteur': 'Paramètres de facturation',
    'facture-emission': 'Émission d’une facture',
    'facture-avoir': 'Émission d’un avoir',
    'facture-partage': 'Partage d’une pièce',
    'facture-retrait': 'Arrêt du partage d’une pièce',
    'facture-paiement': 'Règlement ou remboursement',
    'sms-consentement': 'Accord pour les SMS',
    'sms-retrait': 'Retrait de l’accord SMS',
    'sms-programmation': 'Programmation des rappels SMS',
    'sms-invitation': 'Invitation par SMS',
    'sms-confirmation': 'Confirmation par SMS',
    'sms-rappel': 'Rappel par SMS',
    'sms-echec': 'Échec d’envoi SMS',
    'lecture-video': 'Lecture des informations vidéo',
    'marque-rapport': 'Présentation des rapports',
    importation: 'Import de sites',
    'plan-site': 'Modification de plan',
    'plan-acces': 'Accès au plan',
    'plan-vu': 'Consultation du plan',
    'plan-autorise': 'Plan autorisé',
    'plan-retire': 'Accès au plan retiré',
    'sim-abonnement': 'Abonnement SIM',
    'sim-renouvellement': 'Reconduction SIM',
    'sim-effacement': 'Effacement de l’abonnement',
    'mission-levee': 'Fin de limitation de compte',
    'mission-limite': 'Restriction de mission',
    'service-start': 'Début de service',
    'service-pause': 'Pause du service',
    'service-resume': 'Reprise du service',
    'service-finish': 'Fin de service',
    'espace-acces': 'Accès client',
    'espace-revocation': 'Accès client révoqué',
    'espace-rdv': 'Confirmation de rendez-vous',
    'espace-sav': 'Demande client',
    'espace-creneau': 'Proposition de créneau',
    'espace-acceptation': 'Accord client',
    'espace-invitation': 'Invitation client',
    sav: 'Suivi après intervention',
    controle: 'Modèle de contrôles',
    'stock-retour-sav': 'Retour fournisseur',
    'stock-reference': 'Référence de stock',
    'stock-entree': 'Entrée en stock',
    'stock-sortie': 'Sortie de stock',
    'stock-transfert': 'Transfert',
    'stock-retour': 'Retour',
    'stock-reservation': 'Réservation',
    'stock-chargement': 'Chargement confirmé',
    'gestion-document': 'Création d’un document',
    'gestion-cost': 'Coûts de visite',
    'gestion-renew': 'Renouvellement',
    'gestion-agreement': 'Accord enregistré',
    'gestion-share': 'Visibilité du document',
    'gestion-cancel': 'Retrait du document',
    relance: 'Relance de règlement',
    'lecture-ajax': 'Consultation de la centrale Ajax',
    'releve-fabricant': 'Import d’un relevé fabricant',
    'effacement-releves': 'Effacement des relevés fabricant',
    'contraintes-planning': 'Disponibilités et contraintes du planning',
    'reglages-tournees': 'Réglages des tournées',
    'depart-personnel': 'Point de départ personnel enregistré',
    'depart-retire': 'Point de départ personnel retiré',
    'information-technicien': 'Information du technicien confirmée',
    photo: 'Consultation de photo',
    recovery: 'Code de secours utilisé',
    'mfa-enable': 'Double authentification activée',
    'mfa-disable': 'Double authentification désactivée',
    'mfa-renew': 'Nouveaux codes de secours',
    'mfa-invalid': 'Échec du second facteur',
  };
  function eventTitle(action) {
    const [kind, name, before, after] = action.split('-');
    if (!['droit', 'exception'].includes(kind)) return events[action] || action;
    const label = kind === 'droit' ? 'Droit' : 'Dérogation';
    const value = {
      oui: 'oui',
      non: 'non',
      herite: 'hérité',
      ouverts: 'sites affectés',
      miens: 'mes rapports',
      tous: 'tous',
    };
    return label + ' · ' + name.replaceAll('_', ' ') + ' · ' + value[before] + ' → ' + value[after];
  }
  const resources = {
    profils: 'Profil de droits',
    retention: 'Conservation',
    licence: 'Licence Pro',
    users: 'Compte',
    clients: 'Site',
    jobs: 'Intervention',
    contracts: 'Contrat',
    equipment: 'Équipement',
    catalog: 'Modèle du catalogue',
    accounts: 'Client',
    customers: 'Client',
    photos: 'Photo',
  };
  const codeField = (required) =>
    field(
      'code',
      required ? 'Code à 6 chiffres ou code de secours' : 'Code de double authentification, si activée',
      '',
      'text',
      `${required ? 'required' : ''} autocomplete="one-time-code" maxlength="64" spellcheck="false" autocapitalize="off"`,
      true,
    );
  const loginField = () =>
    `${codeField(false)}<small>Les connexions et les modifications sont inscrites au journal de sécurité.</small>`;
  const buttons = () =>
    `<div class="security-options">${db.demo ? '' : btn('security:mfa', 'Double authentification', 'user')}${admin ? btn('security:audit', 'Journal des actions', 'clipboard-list') : ''}</div>`;
  const passwordField = () =>
    field(
      'password',
      'Mot de passe actuel',
      '',
      'password',
      'required autocomplete="current-password"',
      true,
    );

  function showCodes(codes) {
    show(
      'Codes de secours',
      `<div class="security-panel">
  <p>La double authentification est active. Conservez ces huit codes dans un gestionnaire de mots de passe ou dans un coffre distinct du téléphone. Ils ne seront plus affichés.</p>
  <div class="security-codes">${codes.map((s) => `<code>${esc(s)}</code>`).join('')}</div>
  <p>Chaque code remplace un seul code à six chiffres. Si vous perdez le téléphone, utilisez un code pour vous connecter et un autre pour désactiver ce second facteur. Réactivez-le sur le nouvel appareil.</p>
  <div class="actions">${btn('dismiss', 'Codes enregistrés', 'check', 'btn primary')}</div></div>`,
    );
  }

  function confirmEnrollment({ secret, token }) {
    show(
      'Configurer le second facteur',
      `<form class="security-panel" id="security-form">
  <p>Dans votre application d’authentification, ajoutez un compte manuellement sous le nom Terrain · ${esc(db.me.email)}. Choisissez une clé basée sur l’heure et saisissez cette clé privée.</p>
  <code class="security-secret">${esc(secret.match(/.{4}/g).join(' '))}</code>
  <small>6 chiffres · 30 secondes · SHA-1. Ne communiquez jamais cette clé. L’activation expire dans 10 minutes.</small>
  ${field('code', 'Code affiché par l’application', '', 'text', 'required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"')}
  ${errorBox}<div class="actions">${btn('close', 'Annuler')}${submit('Activer')}</div></form>`,
      settings,
    );
    const form = $('#security-form');
    onSubmit(form, async ({ code }) => {
      const answer = await request('security/enable', { code, token });
      if (form.isConnected) showCodes(answer.codes);
    });
  }

  async function mfa() {
    const { enabled, remaining } = await request('security/status');
    show(
      'Double authentification',
      `<form class="security-panel" id="security-form">
   <div>${badge(enabled ? 'Activée' : 'Désactivée', enabled ? 'green' : 'amber')}</div>
   ${
     enabled
       ? `<p>Il vous reste ${remaining} code${remaining !== 1 ? 's' : ''} de secours. Leur renouvellement invalide immédiatement la liste précédente.</p>
    <label class="field"><span>Opération</span><select name="operation"><option value="renew">Renouveler les codes de secours</option><option value="disable">Désactiver la double authentification</option></select></label>`
       : `<p>Protégez votre compte avec un code temporaire en plus de votre mot de passe. Préparez une application d’authentification prenant en charge les codes TOTP.</p>`
   }
   ${passwordField()}${enabled ? codeField(true) : ''}
   <small>Après un changement, les autres appareils seront déconnectés.</small>
   ${errorBox}<div class="actions">${btn('close', 'Annuler')}${submit(enabled ? 'Confirmer' : 'Configurer')}</div></form>`,
      settings,
    );
    const form = $('#security-form');
    onSubmit(form, async ({ operation = 'begin', password, code }) => {
      if (
        operation === 'disable' &&
        !confirm('Désactiver la double authentification et invalider les codes de secours ?')
      )
        return;
      const answer = await request('security/' + operation, { password, code });
      if (!form.isConnected) return;
      if (operation === 'begin') return confirmEnrollment(answer);
      if (operation === 'renew') return showCodes(answer.codes);
      hide();
      toast('Double authentification désactivée');
    });
  }

  async function audit(before = 0, previous = []) {
    const { items, next, retention } = await request('security/audit' + (before ? '?before=' + before : ''));
    const time = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });
    show(
      'Journal des actions',
      `
  <p>Opérations les plus récentes en premier. Durée de conservation configurée de ${retention} jours.</p>
  <div class="audit-log">${
    items
      .map(
        (row) => `<div class="audit-row">
  <div><time datetime="${new Date(row.at).toISOString()}">${esc(time.format(row.at))}</time>
  <b>${esc(row.actor === 'system' ? 'Traitement quotidien' : row.actor === 'service-rapports' ? 'Envoi automatique' : row.name || 'Compte supprimé')}</b><small>${esc(row.actor)}</small></div>
  <div><b>${esc(eventTitle(row.action))}</b><small>${esc(resources[row.resource] || row.resource)} · ${row.resource === 'users' && byId('users', row.target) ? esc(byId('users', row.target).name) + ' · ' : ''}${esc(row.target)}</small></div>
  </div>`,
      )
      .join('') || empty('Aucune opération enregistrée')
  }</div>
  <div class="actions">${previous.length ? '<button type="button" class="btn" id="audit-back">Précédent</button>' : ''}<small>Page ${previous.length + 1}</small>
  ${next ? '<button type="button" class="btn" id="audit-next">Suivant</button>' : ''}</div>`,
      settings,
      'wide',
    );
    if (previous.length)
      $('#audit-back').onclick = () => audit(previous.slice(-1)[0], previous.slice(0, -1)).catch(failure);
    if (next) $('#audit-next').onclick = () => audit(next, [...previous, before]).catch(failure);
  }
  return { loginField, buttons, open: (key) => (key === 'audit' ? audit() : mfa()) };
})();
