// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Portail = (() => {
  const roles = {
    visits: 'Rendez-vous',
    reports: 'Rapports et réception',
    support: 'Assistance',
    accounts: 'Contrats et factures',
    approval: 'Devis et accords commerciaux',
  };
  const options = (rows, selected) => rows.map((x) => option(x.id, x.name, selected)).join('');
  async function open(chosen = '') {
    if (!db?.suite) return;
    const manager = admin,
      call = (key, b = {}) => request('portail/' + key, b);
    const d = manager ? await call('state') : null;
    if (!db?.suite || manager !== admin) return;
    const jobs = db.jobs.filter(
      (j) => j.userId && j.status !== 'done' && !j.archivedOn && (manager || j.userId === db.me.id),
    );
    const site = (id) => byId('clients', id)?.name || 'Site retiré';
    const until = () => {
      const t = new Date();
      t.setDate(t.getDate() + 89);
      return [
        t.getFullYear(),
        String(t.getMonth() + 1).padStart(2, '0'),
        String(t.getDate()).padStart(2, '0'),
      ].join('-');
    };
    const picker = jobs.length
      ? `<form class="metier-form" id="pt-status">${select('id', 'Visite', jobs.map((j) => option(j.id, [site(j.clientId), j.date, j.time].join(' · '))).join(''), true)}${select('event', 'Avis dans l’espace client', option('depart', 'Je pars') + option('retard', 'Retard estimé'))}${field('minutes', 'Retard en minutes', 15, 'number', 'min="1" max="720"')}<div class="actions">${submit('Publier l’avis')}</div></form>`
      : '<p>Aucune visite attribuée.</p>';
    const detail = manager
      ? `<h3>Accès nominatifs par site</h3><p>Un compte ne peut regrouper que des sites du même titulaire. Durée maximale de 365 jours. Vérifiez le destinataire avant de lui remettre le lien d’activation.</p>
 <form id="pt-grant" class="metier-form">
 ${select('accountId', 'Compte', option('new', 'Créer un compte') + options(d.people, chosen))}
 ${select('clientId', 'Site', options(db.clients), true)}
 ${field('name', 'Nom du destinataire', '', 'text', 'maxlength="120" required')}
 ${field('email', 'Courriel de connexion', '', 'email', 'maxlength="254" required')}
 ${field('until', 'Dernier jour inclus', until(), 'date', 'required')}
 <fieldset class="span"><legend>Droits sur ce site</legend>${Object.entries(roles)
   .map(
     ([k, label]) =>
       `<label class="checkbox"><input type="checkbox" name="rights" value="${k}">${label}</label>`,
   )
   .join('')}</fieldset>
 <label class="checkbox span"><input name="replaceLink" type="checkbox">Révoquer le lien général de ce site s’il existe.</label>
 <div class="actions">${submit('Accorder cet accès')}</div></form>
 ${d.people
   .map(
     (
       a,
     ) => `<article class="metier-item"><b>${esc(a.name)}</b> · ${esc(a.email)}<small>${a.active ? 'Actif' : 'Activation attendue'} · Échéance ${esc(a.expires)}</small>
 ${d.grants
   .filter((g) => g.accountId === a.id)
   .map(
     (g) =>
       `<p>${esc(site(g.clientId))} · ${esc(g.rights.map((k) => roles[k]).join(', '))} · jusqu’au ${esc(g.until)} <button class="btn slim" type="button" data-pt="remove" data-id="${g.id}" data-version="${g.version}">Retirer ce site</button></p>`,
   )
   .join('')}
 <button class="btn slim" type="button" data-pt="invite" data-id="${a.id}" data-version="${a.version}">Réinitialiser l’accès</button> <button class="btn slim" type="button" data-pt="revoke" data-id="${a.id}" data-version="${a.version}">Fermer le compte</button></article>`,
   )
   .join('')}
 <h3>Changement d’horaire demandé par le client</h3><p>${d.others ? 'Si l’intervenant affecté est indisponible, un autre technicien habilité sur le site peut être proposé. Le changement d’intervenant est affiché avant votre validation.' : 'Les horaires proposés gardent toujours l’intervenant affecté.'}</p>
 <button class="btn slim" type="button" data-pt="intervenants" data-enabled="${d.others ? '' : '1'}">${d.others ? 'Garder toujours l’intervenant affecté' : 'Autoriser un autre intervenant habilité'}</button>
 <h3>Avis de satisfaction</h3>${d.ratings.map((a) => `<p>${esc(site(a.clientId))} · ${a.score}/5 ${a.ticket ? '· Rappel demandé' : ''}<br>${esc(a.comment)}</p>`).join('') || '<p>Aucune évaluation reçue.</p>'}`
      : '';
    show(
      'Relation client',
      `<section id="pt-root"><h3>Prévenir de mon départ ou de mon retard</h3><p>Publication sur la visite uniquement, sans localisation. Aucun message externe n’est envoyé.</p>${picker}${errorBox}${detail}</section>`,
      null,
      'wide',
    );
    if (jobs.length) {
      const f = $('#pt-status');
      const refresh = () => {
        f.elements.minutes.disabled = f.elements.event.value !== 'retard';
      };
      f.elements.event.onchange = refresh;
      refresh();
      onSubmit(f, async (b) => {
        const job = jobs.find((j) => j.id === b.id);
        await call('notice', { ...b, minutes: Number(b.minutes), version: job.version });
        toast('Avis publié');
        hide();
      });
    }
    if (!manager) return;
    const f = $('#pt-grant');
    const selectAccount = () => {
      const a = d.people.find((x) => x.id === f.elements.accountId.value);
      f.elements.name.disabled = f.elements.email.disabled = !!a;
      f.elements.clientId.innerHTML = options(db.clients.filter((c) => !a || c.customerId === a.customerId));
    };
    f.elements.accountId.onchange = selectAccount;
    selectAccount();
    function invite(a) {
      const url = location.origin + '/espace.html#activation-' + a.invitation;
      show(
        'Activer le compte',
        `<p>Remettez ce lien au seul destinataire, par un canal privé. Il est utilisable une fois pendant quinze minutes. Il choisira lui-même son mot de passe.</p><textarea id="pt-invitation" rows="4" readonly>${esc(url)}</textarea><p>Pour les connexions suivantes, ouvrir ${esc(location.origin)}/espace.html#connexion</p>`,
        () => open(a.id),
      );
    }
    onSubmit(f, async (b) => {
      const result = await call('grant', {
        ...b,
        accountId: b.accountId === 'new' ? '' : b.accountId,
        rights: new FormData(f).getAll('rights'),
        replaceLink: f.elements.replaceLink.checked,
      });
      if (result.invitation) invite(result);
      else await open(b.accountId);
    });
    $('#pt-root').onclick = async (e) => {
      const item = e.target.closest('[data-pt]');
      if (!item || !confirm('Confirmer cette modification des accès client ?')) return;
      try {
        const result = await call(
          item.dataset.pt,
          item.dataset.pt === 'intervenants'
            ? { enabled: item.dataset.enabled === '1' }
            : { id: item.dataset.id, version: Number(item.dataset.version) },
        );
        if (result.invitation) invite(result);
        else await open();
      } catch (err) {
        failure(err);
      }
    };
  }
  return { open };
})();
