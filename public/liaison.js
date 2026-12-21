// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Liaison = (() => {
  let poll = null;
  const stop = () => {
    clearInterval(poll);
    poll = null;
  };
  const button = (key, title) =>
    `<button class="btn" type="button" data-liaison="${key}">${esc(title)}</button>`;
  function notify() {
    const support = 'Notification' in window && 'serviceWorker' in navigator && window.isSecureContext;
    show(
      'Alertes de planning',
      `<section id="liaison-notify"><p>Terrain vérifie vos visites des sept prochains jours toutes les deux minutes tant que la session reste ouverte. Aucune identité ni adresse n’apparaît sur l’écran verrouillé. La vérification s’arrête à la fermeture de cette page et peut être suspendue par le téléphone.</p>
 ${support ? button('toggle', poll ? 'Arrêter les alertes' : 'Autoriser les alertes') : '<p>Notifications indisponibles dans ce navigateur ou sur cette connexion.</p>'}${errorBox}</section>`,
    );
    if (!support) return;
    $('#liaison-notify button').onclick = async () => {
      if (poll) {
        stop();
        return notify();
      }
      try {
        const owner = db.me.id;
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') throw Error('Autorisation du navigateur nécessaire.');
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg?.active || !reg.showNotification)
          throw Error('Installez l’application ou rechargez-la sur une connexion sécurisée.');
        const loadAlerts = () => request('liaison/notifications');
        let state = await loadAlerts();
        if (state.owner !== owner || owner !== db.me?.id) return;
        stop();
        poll = setInterval(async () => {
          try {
            if (!db?.extensions || db.me?.id !== owner) {
              stop();
              return;
            }
            const fresh = await loadAlerts();
            if (fresh.owner !== owner || !poll || db?.me?.id !== owner) {
              stop();
              return;
            }
            if (fresh.revision !== state.revision)
              await reg.showNotification('ElectroniSafe Terrain', {
                body: 'Votre planning a changé. Consultez votre tournée.',
                tag: 'terrain-planning',
              });
            state = fresh;
          } catch {
            stop();
          }
        }, 120000);
        notify();
      } catch (err) {
        failure(err);
      }
    };
  }
  async function open() {
    if (!admin || !db.extensions) return;
    const d = await request('liaison/state');
    if (!admin || !db.extensions) return;
    const a = d.appearance || {};
    const date = (at) => new Date(at).toLocaleString('fr-FR');
    show(
      'Accueil client et échanges',
      `<section id="liaison-home"><h3>Espace client</h3><p>Le logo de l’entreprise reste celui des rapports. Le texte et la couleur ci-dessous sont visibles sur tous les accès clients de cette entreprise pendant un an.</p>
 <form class="metier-form" id="liaison-form">${field('title', 'Titre', a.title || 'Mon espace client', 'text', 'required maxlength="80"')}${field('color', 'Couleur du bandeau', a.color || '#34d399', 'color', 'required')}${field('message', 'Message d’accueil', a.message, 'area', 'maxlength="500"', true)}${field('hours', 'Horaires du service', a.hours, 'text', 'maxlength="120"', true)}<div class="actions">${d.appearance ? button('clear', 'Rétablir') : ''}${submit('Enregistrer')}</div></form>
 ${errorBox}
 <h3>Échanges locaux</h3>
 ${d.active ? `<p>${join(d.code, d.problem ? 'Vérifier le dossier d’échange' : d.last ? 'Dernière lecture · ' + date(d.last) : 'En attente')}</p>${button('refresh', 'Actualiser')}` : '<p>Aucun dossier d’échange configuré. Les connecteurs ne contactent aucun constructeur.</p>'}
 ${d.report ? `<p>Bilan du ${esc(date(d.report.at))} · ${d.report.sites} sites · ${d.report.done} visites clôturées ce jour · ${d.report.late} en retard · ${d.report.overdue} factures échues</p>` : ''}
 <h3>Bibliothèques</h3><p>Importer les références autorisées d’un constructeur. Chaque modèle peut être activé séparément après vérification.</p>
 <div class="pil-actions">${button('library', 'Importer un fichier')}${d.pack ? button('pack', `Examiner ${d.pack.supplier} · révision ${d.pack.revision}`) : ''}</div>
 <h3>Derniers signaux reçus</h3>
 ${d.events.map((ev) => `<div class="pil-entry"><span>${join(byId('clients', ev.clientId)?.name, byId('equipment', ev.equipmentId)?.name, ev.label, date(ev.at))}</span>${button('site-' + ev.clientId, 'Carnet de santé')}</div>`).join('') || '<p>Aucun relevé externe récent. Consulter le carnet sur site si nécessaire.</p>'}</section>`,
      null,
      'wide',
    );
    const save = async (body) => {
      await request('liaison/appearance', { ...body, cardId: d.cardId, version: d.version });
      await open();
      toast('Accueil mis à jour');
    };
    onSubmit($('#liaison-form'), save);
    $('#liaison-home').onclick = async (event) => {
      const key = event.target.closest('[data-liaison]')?.dataset.liaison;
      if (!key) return;
      try {
        if (key === 'clear' && confirm('Rétablir l’accueil par défaut ?')) await save({ clear: true });
        if (key === 'refresh') {
          await request('liaison/refresh', {});
          await open();
        }
        if (key === 'library') Bibliotheque.open();
        if (key === 'pack' && d.pack) {
          const { supplier, items } = d.pack;
          const list = await request('bibliotheque/preview', { supplier, items });
          Bibliotheque.open(list);
        }
        if (key.startsWith('site-')) await Parc.open(key.slice(5));
      } catch (err) {
        failure(err);
      }
    };
  }
  return { open, notify, stop };
})();
