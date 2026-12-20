// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Sms = (() => {
  const req = (action, body) => request('sms/' + action, body);
  const fmt = (at) => new Date(at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  const label = { reminder: 'Rappel', confirmation: 'Confirmation', invitation: 'Invitation' };
  const statuses = {
    accepted: 'Accepté par la passerelle',
    sending: 'En cours',
    uncertain: 'À vérifier auprès de la passerelle',
  };
  const methods = {
    written: 'Accord écrit',
    recorded: 'Accord téléphonique consigné',
    portal: 'Espace client',
    admin: 'Responsable',
  };
  const button = (key, title, id = '', primary = false) =>
    `<button type="button" class="btn slim ${primary ? 'primary' : ''}" data-sms="${esc(key)}" data-id="${esc(id)}">${esc(title)}</button>`;
  function context(clientId, info) {
    return { clientId, siteVersion: info.siteVersion, revision: info.revision, confirm: true };
  }
  async function invitation(clientId, issued, info) {
    if (!admin || !issued || !info?.configured || !info.consented) return;
    if (
      !confirm(
        'Envoyer le lien personnel par SMS au numéro ' +
          info.masked +
          ' ? La passerelle et le destinataire recevront un lien donnant accès aux documents et aux accords du site.',
      )
    )
      return;
    await req('send', {
      ...context(clientId, info),
      kind: 'invitation',
      linkId: issued.id,
      token: issued.token,
    });
    toast('Invitation acceptée par la passerelle SMS');
  }
  const when = (j) => join(j.date.split('-').reverse().join('/'), j.time, j.type);
  function card(j, enabled) {
    const state = (kind) =>
      j[kind] ? `<p>${label[kind]} · ${esc(statuses[j[kind].status])} · ${fmt(j[kind].created)}</p>` : '';
    return `<article><strong>${when(j)}</strong>
 ${j.pending ? '<p>Changement demandé. Traitez cette demande dans l’espace client avant tout envoi.</p>' : ''}
 ${state('confirmation')}${state('reminder')}
 ${enabled && !j.pending ? `<div class="es-row">${!j.confirmation ? button('confirmation', 'Confirmer par SMS', j.id) : ''}${!j.reminder ? button('reminder', 'Rappeler par SMS', j.id) : ''}</div>` : ''}</article>`;
  }
  function permission(info) {
    const { configured, consented, changed, method, masked } = info;
    if (!masked)
      return '<p>Saisissez le téléphone mobile sur la fiche du site. Utilisez le format international pour un numéro hors de France.</p>';
    if (consented)
      return `<p>Accord actif · ${esc(methods[method])} · ${fmt(changed)}</p>${button('withdraw', 'Retirer l’accord et arrêter les SMS')}`;
    return `${changed ? `<p>Accord retiré le ${fmt(changed)}.</p>` : ''}
 ${
   configured
     ? `<form id="sms-consent"><label>Origine de l’accord<select name="method" required><option value="">Choisir…</option><option value="written">Accord écrit</option><option value="recorded">Accord téléphonique consigné</option></select></label>
 <label class="es-agree"><input type="checkbox" required name="consent"> Le client a reçu l’information ci-dessous (prestataire, durée, droits) et a explicitement autorisé les invitations, confirmations et rappels par SMS au numéro indiqué. Je dispose de son accord.</label>
 <button class="btn slim primary" type="submit">Enregistrer l’accord</button></form>
 <small>Le client peut retirer son accord à tout moment dans son espace personnel.</small>`
     : ''
 }`;
  }
  function schedule(info) {
    if (!info.consented || (!info.configured && !info.hours)) return '';
    const opts = [0, 24, 48, 72].filter((n) => info.configured || !n || n === info.hours);
    return `<article><strong>Rappels automatiques</strong>
 <form id="sms-schedule"><label>Délai avant chaque visite attribuée<select name="hours">${opts.map((n) => option(String(n), n ? n + ' heures avant' : 'Désactivés', String(info.hours))).join('')}</select></label>
 <small>Un seul rappel par rendez-vous et horaire. Un rappel manuel remplace l’envoi prévu. Si l’échéance est passée depuis moins d’une heure, le message peut partir dès l’activation.</small>
 <button type="submit" class="btn slim">Enregistrer la programmation</button></form></article>`;
  }
  async function open(chosen = '') {
    if (!admin) return;
    const sites = db.clients.filter((s) => !s.archivedOn).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const current = sites.find((s) => s.id === chosen) || sites[0];
    if (!current) {
      show('SMS de rendez-vous', empty('Créez un site avant de régler les SMS.'));
      return;
    }
    const clientId = current.id;
    const info = await req('status', { clientId });
    if (!admin) return;
    const enabled = info.configured && info.consented;
    show(
      'SMS de rendez-vous',
      `<section class="es-area" id="sms-admin">
 <label>Site<select id="sms-site">${sites.map((s) => option(s.id, [s.name, s.city].filter(Boolean).join(' · '), clientId)).join('')}</select></label>
 ${info.configured ? '' : '<p role="status">Envois désactivés. La démonstration n’envoie aucun SMS. En production, la passerelle, son prestataire, son pays et une origine HTTPS doivent être configurés sur le serveur.</p>'}
 <article><header><strong>Téléphone du site</strong><b>${esc(info.masked || 'À vérifier')}</b></header>
 ${permission(info)}
 <small>${esc(info.notice || 'Le prestataire reçoit le numéro et le contenu du message.')} Toute modification du numéro ou du contact exige un nouvel accord.</small></article>
 ${schedule(info)}
 <h3>Rendez-vous à venir</h3>
 ${info.visits.map((j) => card(j, enabled)).join('') || '<p>Aucun rendez-vous attribué à venir.</p>'}
 ${info.recent.length ? `<details><summary>Derniers envois</summary>${info.recent.map((r) => `<p>${join(fmt(r.created), label[r.kind], r.automatic ? 'Automatique' : 'Manuel', statuses[r.status])}</p>`).join('')}</details>` : ''}
 <p>Une acceptation par la passerelle ne garantit pas la réception. Si un résultat reste incertain, vérifiez-le auprès du prestataire.</p>
 <div class="es-row">${button('refresh', 'Actualiser')}${button('portal', 'Ouvrir l’espace client')}</div>
 ${enabled ? '<small>Pour inviter le client par SMS, créez un lien dans son espace puis choisissez « Envoyer le lien par SMS ».</small>' : ''}
 ${errorBox}</section>`,
      null,
      'wide',
    );
    const host = $('#sms-admin'),
      pick = $('#sms-site');
    const ctx = context(clientId, info);
    const reload = () => host.isConnected && open(clientId);
    pick.oninput = (e) => e.stopPropagation();
    pick.onchange = () => {
      if (editing && !confirm('Changer de site sans enregistrer ?')) {
        pick.value = clientId;
        return;
      }
      open(pick.value).catch(failure);
    };
    const choice = $('#sms-consent');
    if (choice)
      onSubmit(choice, async (b) => {
        await req('consent', { ...ctx, consent: !!b.consent, method: b.method });
        await reload();
        toast('Accord SMS enregistré');
      });
    const form = $('#sms-schedule');
    if (form)
      onSubmit(form, async (b) => {
        const hours = Number(b.hours);
        if (
          hours &&
          !confirm('Envoyer automatiquement un rappel ' + hours + ' heures avant les visites de ce site ?')
        )
          return;
        await req('schedule', { ...ctx, hours });
        await reload();
        toast('Programmation enregistrée');
      });
    host.onclick = async (event) => {
      const el = event.target.closest('button[data-sms]');
      if (!el) return;
      const { sms: key, id } = el.dataset;
      el.disabled = true;
      try {
        if (key === 'portal') return await Espace.open(clientId);
        if (key === 'refresh') return await reload();
        if (key === 'withdraw') {
          if (!confirm('Arrêter immédiatement les prochains SMS et rappels de ce site ?')) return;
          await req('consent', { ...ctx, consent: false });
          await reload();
          toast('Accord retiré');
          return;
        }
        const job = info.visits.find((j) => j.id === id);
        if (
          !job ||
          !confirm(
            'Envoyer un SMS de ' +
              label[key].toLowerCase() +
              ' au numéro ' +
              info.masked +
              ' pour le ' +
              job.date.split('-').reverse().join('/') +
              ' à ' +
              job.time +
              ' ?',
          )
        )
          return;
        await req('send', { ...ctx, id: job.id, version: job.version, kind: key });
        await reload();
        toast('SMS accepté par la passerelle');
      } catch (e) {
        if (host.isConnected) failure(e);
      } finally {
        el.disabled = false;
      }
    };
  }
  return { open, invitation };
})();
