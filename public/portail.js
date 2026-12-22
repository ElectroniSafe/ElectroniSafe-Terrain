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

  function assistance(d, call) {
    const area = $('#pt-assistance');
    if (!area) return;
    $('#pt-welcome').onclick = () => Liaison.open().catch(failure);
    $('#pt-logo').onclick = () => Marque.open().catch(failure);
    const sites = db.clients.filter(
      (c) =>
        !c.archivedOn &&
        (d.labels.some((l) => l.clientId === c.id) ||
          d.grants.some((g) => g.clientId === c.id && g.rights.includes('support'))),
    );
    if (!sites.length) {
      area.textContent =
        'Accordez d’abord le droit Assistance à un compte nominatif pour créer une étiquette.';
      return;
    }
    const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
    area.innerHTML = `${select('clientId', 'Site de l’étiquette', options(sites), true)}
      <p>Le code ouvre une demande après connexion. Il ne contient ni adresse du site, ni lien d’accès au dossier. Validité maximale d’un an.</p>
      ${secure ? '' : '<p>Ouvrez Terrain en HTTPS pour préparer le code.</p>'}
      <div id="pt-label"></div>`;
    const choice = area.querySelector('select');
    const box = $('#pt-label');
    let busy = false;
    const draw = async () => {
      const clientId = choice.value;
      const label = d.labels.find((l) => l.clientId === clientId);
      box.innerHTML =
        (label
          ? `<p>Expiration le ${esc(label.expires)}. Le remplacement désactive aussitôt l’ancien code.</p>`
          : '') +
        `<div class="actions">${secure ? `<button class="btn slim" type="button" data-label="issue">${label ? 'Remplacer ce code' : 'Créer le code QR'}</button>` : ''}
        ${label ? '<button class="btn slim" type="button" data-label="revoke">Révoquer</button>' : ''}</div>`;
      box.onclick = async (event) => {
        const btn = event.target.closest('button[data-label]');
        if (!btn || busy) return;
        const revoke = btn.dataset.label === 'revoke';
        if (label && !confirm('Désactiver définitivement l’étiquette en place ?')) return;
        choice.disabled = busy = true;
        try {
          const result = await call('etiquette', { clientId, previous: label?.id || '', revoke });
          if (!area.isConnected) return;
          d.labels = result.labels;
          toast(revoke ? 'Étiquette désactivée' : 'Code créé');
          await draw();
        } catch (e) {
          if (area.isConnected) failure(e);
        } finally {
          choice.disabled = busy = false;
        }
      };
      if (!label || !secure) return;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 400;
      canvas.setAttribute('aria-label', 'Code QR d’assistance');
      box.append(canvas);
      const z = await window.TerrainMobile.scanner();
      if (!canvas.isConnected) return;
      const link = location.origin + '/espace.html#assistance-' + label.id;
      const matrix = new z.QRCodeWriter().encode(link, z.BarcodeFormat.QR_CODE, 400, 400, null);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 400, 400);
      ctx.fillStyle = 'black';
      for (let y = 0; y < 400; y++)
        for (let x = 0; x < 400; x++) if (matrix.get(x, y)) ctx.fillRect(x, y, 1, 1);
      const png = document.createElement('a');
      png.className = 'btn slim';
      png.href = canvas.toDataURL('image/png');
      png.download = 'assistance-' + label.id.slice(0, 8) + '.png';
      png.textContent = 'Télécharger le code à imprimer';
      box.append(png);
    };
    choice.onchange = () => draw().catch(failure);
    draw().catch(failure);
  }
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
 ${
   d.labels
     ? `<h3>Personnaliser l’espace de mes clients</h3>
 <div class="actions"><button type="button" class="btn slim" id="pt-welcome">Accueil, horaires et couleur</button><button type="button" class="btn slim" id="pt-logo">Logo des rapports et de l’espace</button></div>
 <h3>Code QR d’assistance à poser sur site</h3><section id="pt-assistance"></section>`
     : ''
 }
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
    if (d.labels) assistance(d, call);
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
