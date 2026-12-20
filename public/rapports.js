// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Rapports = (() => {
  async function review(record) {
    const payload = { ...record, status: 'active' };
    if (record.timer?.state === 'running') payload.timerAction = 'pause';
    delete payload.autoRecipient;
    await mutate('jobs', payload, record.id);
    const saved = byId('jobs', record.id);
    if (!saved || saved.version !== record.version + 1 || saved.status !== 'active')
      throw Error('La visite a été modifiée. Vérifiez le rapport avant la signature.');
    mission(record.id);
    if (record.autoRecipient && !can('envoyer_rapport_client'))
      throw Error('L’envoi au client n’est plus autorisé. Vérifiez le rapport avant de signer.');
    if (record.autoRecipient && $('#work [name=autoSend]')) $('#work [name=autoSend]').checked = true;
    if (!record.autoRecipient && $('#work [name=autoSend]')) $('#work [name=autoSend]').checked = false;
    const site = customer(saved);
    const recipient = record.autoRecipient && can('voir_coordonnees_client') ? site.email : '';
    const autoRecipient = record.autoRecipient ? recipient || true : undefined;
    if (autoRecipient && (!$('#work [name=autoSend]') || (recipient && recipient !== record.autoRecipient)))
      throw Error('Le destinataire a changé. Vérifiez l’envoi avant de signer.');
    const view = document.createElement('dialog');
    view.setAttribute('aria-label', 'Signature du client');
    view.className = 'wide signature';
    document.body.append(view);
    const time = saved.timer;
    view.innerHTML = `<div class="dialogHead"><h2>Validation du rapport</h2><button class="ib" aria-label="Retour" id="cancelSig">${icon('x')}</button></div>
   <div class="inside">
    <div class="site"><b>${esc(site.name)}</b><p>${esc(fullAddress(site))}</p>${join(saved.type, format(saved.date), worker(saved).name)}</div>
    ${saved.lines
      .map((l) => {
        const e = byId('equipment', l.equipmentId);
        return `<div class="recap"><b>${esc(e?.name)}</b>
        <p>${join(e?.brand, e?.model, e?.serial && 'N° ' + e.serial, e?.location)}</p>
        ${Materiel.rapport(l)}${Controles.report(l)}
        <p class="preserve">${esc(l.action)}</p>
        ${Remplacements.details(l, format(saved.date))
          .map((s) => `<b class="repl-text">${esc(s)}</b>`)
          .join('')}
        <div class="proof">${l.photos.map((p) => `<img alt="Photo jointe" src="${esc(p)}">`).join('')}</div></div>`;
      })
      .join('')}
    ${Remplacements.summary(saved.lines)}
    <h3>Conclusion</h3><div class="preserve">${esc(saved.summary)}</div>
    ${saved.next ? `<p>Prochaine visite recommandée le ${format(saved.next)}</p>` : ''}
    ${time ? `<p>Temps hors pauses · ${Math.floor(time.elapsedMs / 60000)} min ${Math.floor(time.elapsedMs / 1000) % 60} s ${time.billedMinutes ? ' · ' + many(time.billedMinutes, 'minute facturable', 'minutes facturables') : ''}</p>` : ''}
    <form id="approve">
    ${field('name', 'Nom du signataire', '', 'text', 'maxlength="140" required autocomplete="off"')}
    <div class="panelHead"><b>Signature du client</b><button type="button" class="link" id="clearSig">Effacer</button></div>
    <canvas id="pad" width="800" height="240" aria-label="Signez au doigt ou à la souris"></canvas>
    ${check('approve', 'J’ai pris connaissance du rapport et de ses pièces jointes.')}
    <p>La signature sera archivée avec le rapport.${autoRecipient ? ' Le rapport sera envoyé ' + (recipient ? 'à ' + esc(recipient) : 'au destinataire enregistré') + '.' : ''}</p>
    <div class="error" role="alert"></div><div class="actions">${submit('Signer et clôturer')}</div></form></div>`;
    const canvas = view.querySelector('canvas'),
      ctx = canvas.getContext('2d');
    ctx.strokeStyle = '#0b2947';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    let strokes = [],
      pointer = null;
    function coordinate(e) {
      const b = canvas.getBoundingClientRect();
      return [
        Math.max(0, Math.min(800, Math.round(((e.clientX - b.left) * 800) / b.width))),
        Math.max(0, Math.min(240, Math.round(((e.clientY - b.top) * 240) / b.height))),
      ];
    }
    canvas.onpointerdown = (e) => {
      if (pointer !== null || strokes.length >= 100) return;
      pointer = e.pointerId;
      canvas.setPointerCapture(pointer);
      const pos = coordinate(e);
      strokes.push([pos]);
      ctx.beginPath();
      ctx.moveTo(...pos);
    };
    canvas.onpointermove = (e) => {
      if (pointer !== e.pointerId) return;
      const pt = coordinate(e),
        line = strokes.slice(-1)[0],
        last = line.slice(-1)[0];
      if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 2) return;
      line.push(pt);
      ctx.lineTo(...pt);
      ctx.stroke();
    };
    canvas.onlostpointercapture = () => {
      pointer = null;
    };
    const clear = () => {
      strokes = [];
      ctx.clearRect(0, 0, 800, 240);
    };
    view.querySelector('#clearSig').onclick = clear;
    view.querySelector('#cancelSig').onclick = () => view.close();
    view.onclose = () => {
      clear();
      view.remove();
      editing = false;
    };
    view.showModal();
    view.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const form = e.currentTarget,
        button = form.querySelector('button[type=submit]');
      const lines = strokes.filter((l) => l.length > 1);
      try {
        if (!form.elements.approve.checked || !form.elements.name.value.trim())
          throw Error('Indiquez le nom et cochez la confirmation.');
        if (lines.flat().length < 4) throw Error('Veuillez signer dans le cadre.');
        button.disabled = true;
        await mutate(
          'jobs',
          {
            ...saved,
            status: 'done',
            autoRecipient,
            signature: { name: form.elements.name.value, strokes: lines },
          },
          saved.id,
        );
        view.close();
        mission(saved.id);
      } catch (e) {
        button.disabled = false;
        view.querySelector('.error').textContent = e.message;
      }
    };
  }
  function renderSignature(ink) {
    if (!ink) return '';
    return `<div class="signed"><h3>Signature du client</h3><b>${esc(ink.name)}</b>
   <p>Prise de connaissance du rapport le ${esc(new Date(ink.at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }))} (heure de Paris)</p>
   <svg viewBox="0 0 800 240" aria-label="Signature" role="img">${ink.strokes.map((l) => `<polyline points="${esc(l.map((p) => p.join(',')).join(' '))}" fill="none" stroke="#0b2947" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}</svg></div>`;
  }
  function deliveryMessage(r, pending, sendAllowed, recipient) {
    if (r.sentAt)
      return (
        (r.simulated ? 'Envoi simulé le ' : 'Accepté par le relais le ') +
        new Date(r.sentAt).toLocaleString('fr-FR')
      );
    if (pending) return 'Envoi automatique en attente.';
    if (!sendAllowed) return 'L’envoi au client est désactivé pour votre compte.';
    if (r.delivery === 'cancelled')
      return 'Envoi automatique annulé. Vérifiez le destinataire avant une remise manuelle.';
    if (r.delivery === 'uncertain') return 'Envoi non confirmé. Vérifiez le relais avant un nouvel envoi.';
    const download = can('telecharger_pdf') ? ' Téléchargez le PDF pour le transmettre.' : '';
    if (!r.hasRecipient) return 'Aucune adresse disponible.' + download;
    if (!r.enabled) return 'Messagerie non activée.' + download;
    return recipient ? 'Vérifiez l’adresse avant l’envoi.' : 'Envoi au destinataire enregistré.';
  }
  async function loadReceipt(j) {
    const box = $('#dispatch');
    try {
      const r = await request('reports/' + j.id + '/info');
      if (!box?.isConnected) return;
      $('#ink').innerHTML = renderSignature(r.ink);
      if (r.archived || j.archivedOn) {
        box.textContent =
          'Site archivé. Le rapport reste consultable et son envoi par courriel est désactivé.';
        return;
      }
      const recipient = can('voir_coordonnees_client') ? r.recipient : '';
      const pending = r.hasRecipient && ['sending', 'queued'].includes(r.delivery);
      const sendAllowed = can('envoyer_rapport_client');
      const desc = deliveryMessage(r, pending, sendAllowed, recipient);
      box.innerHTML = `<div><b>${esc(recipient || 'Remise du rapport')}</b><p>${esc(desc)}</p></div>${sendAllowed && r.enabled && !pending ? btn('send-report:' + j.id, r.sentAt ? 'Renvoyer' : 'Envoyer par e-mail', 'arrow-up-right', 'btn slim') : ''}`;
      if (pending)
        setTimeout(() => {
          if (box.isConnected) loadReceipt(j);
        }, 4000);
    } catch {
      if (box?.isConnected) {
        const ink = $('#ink');
        if (ink) ink.innerHTML = '';
        box.textContent = 'Impossible de charger la signature et le suivi de remise. Rouvrez ce rapport.';
      }
    }
  }
  async function send(id) {
    if (!can('envoyer_rapport_client')) return;
    const r = await request('reports/' + id + '/info');
    const recipient = can('voir_coordonnees_client') ? r.recipient : '';
    if (
      !r.enabled ||
      !can('envoyer_rapport_client') ||
      !confirm(
        `Confirmer l’envoi du rapport et de ses pièces disponibles ${recipient ? 'à ' + recipient : 'au destinataire enregistré'} ?`,
      )
    )
      return;
    await request('reports/' + id + '/send', { recipient: recipient || undefined, confirm: true });
    await loadReceipt(byId('jobs', id));
  }
  return { review, loadReceipt, send };
})();
