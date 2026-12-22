// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Espace = (() => {
  const h = (value) =>
    String(value ?? '').replace(
      /[<>"'&]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const fr = (value) => new Date(value).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
  const date = (value) =>
    new Date(value + 'T12:00:00').toLocaleDateString('fr-FR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  const money = (value) =>
    new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
  const join = (...items) => items.filter(Boolean).map(h).join(' · ');
  const labels = {
    pending: 'Changement demandé',
    approved: 'Changement accepté',
    declined: 'Changement refusé',
    confirmed: 'Confirmé',
    new: 'Reçue',
    working: 'En cours',
    closed: 'Clôturée',
  };
  const empty = (msg) => `<div class="es-blank">${h(msg)}</div>`;
  const button = (key, label, id = '', primary = false) =>
    `<button type="button" class="btn slim ${primary ? 'primary' : ''}" data-es="${key}" data-id="${h(id)}">${h(label)}</button>`;
  const lines = (arr) => arr.join('');
  const opt = (key, name, selected) =>
    `<option value="${h(key)}"${selected ? ' selected' : ''}>${h(name)}</option>`;
  const yn = (v, label) => (v ? `<span class="es-tag">${h(label)}</span>` : '');
  const when = (j) => join(date(j.date), j.time);
  const visitText = (
    j,
  ) => `<header><strong>${when(j)}</strong>${yn(j.answer, labels[j.answer?.status])}</header>
 <p>${join(j.type, j.duration + ' min')}</p>${j.answer?.status === 'pending' ? `<p>Horaire demandé · <b>${when(j.answer)}</b></p>` : ''}`;
  const ticketText = (t) => `<header><strong>${h(t.subject)}</strong>${yn(true, labels[t.status])}</header>
 <small>${join(fr(t.at), t.photos ? t.photos + ' photo(s)' : '')}</small><p class="es-text">${h(t.detail)}</p>
 ${(t.messages || []).map((m) => `<div class="es-answer"><b>${join(m.author === 'client' ? 'Client' : 'Entreprise', fr(m.at), m.read ? 'Lu' : '')}</b><p class="es-text">${h(m.body)}</p></div>`).join('')}
 ${t.response && !t.messages?.some((m) => m.body === t.response && m.author === 'entreprise') ? `<div class="es-answer"><b>Réponse · ${fr(t.updated)}</b><p class="es-text">${h(t.response)}</p></div>` : ''}`;
  async function compress(file) {
    if (!file.type.startsWith('image/') || file.size > 16000000)
      throw Error('Choisissez une image de moins de 16 Mo.');
    const image = await createImageBitmap(file);
    try {
      const c = document.createElement('canvas'),
        scale = Math.min(1, 1400 / Math.max(image.width, image.height));
      c.width = Math.max(1, Math.round(image.width * scale));
      c.height = Math.max(1, Math.round(image.height * scale));
      c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', 0.76);
      if (data.length > 1398000) throw Error('Photo trop lourde après réduction. Essayez une autre image.');
      return data;
    } finally {
      image.close();
    }
  }
  const eventLabels = {
    rappel: 'Rappel de visite',
    depart: 'Départ annoncé',
    retard: 'Retard annoncé',
    fin: 'Visite terminée',
    retour: 'Remise en service déclarée',
    rapport: 'Rapport disponible',
    reception: 'Réception publiée',
  };
  async function login(root, invitation, assistance) {
    try {
      const r = await fetch('/api/portail/actif', { cache: 'no-store' });
      const enabled = r.ok && (await r.json());
      if (!enabled.actif || (assistance && !enabled.assistance)) throw Error();
    } catch {
      root.textContent = 'L’accès nominatif est indisponible.';
      return;
    }
    root.innerHTML = `<main class="es-shell es-area"><h1>${invitation ? 'Activer mon accès' : 'Mon espace client'}</h1>${assistance ? '<p>Demander une intervention sur ce site</p><p>Connectez-vous avec le compte autorisé par votre installateur. Le code seul ne donne aucun accès.</p>' : ''}<form id="pt-login"><label>Courriel<input type="email" name="email" autocomplete="username" required></label><label>${invitation ? 'Créer un mot de passe de 12 caractères minimum' : 'Mot de passe'}<input type="password" minlength="12" maxlength="256" autocomplete="${invitation ? 'new-password' : 'current-password'}" name="password" required></label><p role="alert"></p><button class="btn primary" type="submit">${invitation ? 'Activer le compte' : 'Connexion'}</button></form></main>`;
    root.onsubmit = async (e) => {
      e.preventDefault();
      const form = e.target;
      const values = Object.fromEntries(new FormData(form));
      form.querySelector('button').disabled = true;
      try {
        const res = await fetch('/api/portail/' + (invitation ? 'ouvrir' : 'connexion'), {
          method: 'POST',
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...values, invitation, assistance }),
        });
        const result = await res.json();
        if (!res.ok) throw Error(result.error || 'Connexion refusée.');
        form.reset();
        root.onsubmit = null;
        client(
          root,
          result.value,
          result.assistance,
          result.etiquette === 'fermee'
            ? 'Ce code QR n’est plus valable. Vous êtes connecté à votre espace habituel ; prévenez votre installateur.'
            : '',
        );
      } catch (err) {
        form.elements.password.value = '';
        form.querySelector('[role=alert]').textContent = err.message;
        form.querySelector('button').disabled = false;
      }
    };
  }
  function shared(data) {
    const rows = data.receipts || [];
    return rows
      .map(
        (p) =>
          `<article><h3>${h(p.title)} · ${h(p.date)}</h3><p>${join(p.decision, p.trained ? 'Formation réalisée' : 'Formation à vérifier', p.signedBy)}</p><p>${h(p.details)}</p><p>${h(p.reserves)}</p>${(p.documents || []).map((d) => `<p>${d.done ? '✓' : 'À remettre'} · ${h(d.label)}</p>`).join('')}${(p.issues || []).map((d) => `<p>${join(d.label, d.stage, d.proof, d.closedOn)}</p>`).join('')}</article>`,
      )
      .join('');
  }
  function theme(root, data) {
    const color = data.color;
    const custom = data.relation && /^#[a-f0-9]{6}$/i.test(color);
    if (!custom) {
      if (root.classList?.contains('es-theme')) {
        root.classList.remove('es-theme');
        root.style.removeProperty('--es-color');
        root.style.removeProperty('--es-on-color');
      }
      return;
    }
    root.classList.add('es-theme');
    const [r, g, b] = color
      .slice(1)
      .match(/../g)
      .map((pair) => {
        const c = parseInt(pair, 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    root.style.setProperty('--es-color', color);
    root.style.setProperty('--es-on-color', 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff');
  }
  function maintenance(relation) {
    if (!relation || relation.maintenance === undefined) return '';
    const m = relation.maintenance;
    const note =
      m?.status === 'suggested'
        ? 'Date conseillée dans le rapport. Le rendez-vous reste à fixer.'
        : m?.status === 'pending'
          ? 'Changement demandé. Cet horaire reste valable.'
          : m?.status === 'declined'
            ? 'Changement refusé. Cet horaire reste valable.'
            : m?.status === 'approved' || m?.status === 'confirmed'
              ? 'Rendez-vous confirmé'
              : 'Rendez-vous prévu';
    return `<section class="es-next" aria-label="Prochaine maintenance"><strong>Prochaine maintenance</strong>${m ? `<span>${when(m)}</span><small>${note}</small>` : '<small>Aucune date communiquée pour ce site.</small>'}</section>`;
  }
  function client(root, accountToken = '', assistance = false, notice = '') {
    let token = accountToken || location.hash.slice(1),
      selected = '';
    const named = !!accountToken;
    history.replaceState(null, '', location.pathname);
    let data,
      until,
      watch,
      tab = assistance ? 'tickets' : 'visits',
      busy = false;
    function close(message) {
      if (named && token) send('leave').catch(() => {});
      clearInterval(watch);
      token = '';
      data = null;
      root.innerHTML = empty(
        message || 'Votre espace est fermé. Rouvrez votre lien personnel pour y accéder.',
      );
    }
    if (!named && /^assistance-[a-f0-9-]{36}$/.test(token)) return login(root, '', token.slice(11));
    if (!named && (token === 'connexion' || /^activation-[a-zA-Z0-9_-]{43}$/.test(token)))
      return login(root, token === 'connexion' ? '' : token.slice(11));
    if (!/^[A-Za-z0-9_-]{43}$/.test(token))
      return close('Ouvrez le lien complet reçu de votre installateur.');
    window.addEventListener('pagehide', () => close());
    const touch = () => (until = Date.now() + 20 * 60000);
    touch();
    for (const event of ['pointerdown', 'keydown']) window.addEventListener(event, touch);
    watch = setInterval(() => {
      if (Date.now() > until || Date.now() > data?.expires) close();
    }, 10000);
    async function send(path, body = {}) {
      if (!token) throw Error('Accès fermé.');
      const response = await fetch('/api/espace/client/' + path, {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          ...(selected ? { 'X-Terrain-Site': selected } : {}),
          Authorization: (named ? 'Client ' : 'Bearer ') + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const err = await response.json();
        if (response.status === 403 && path !== 'leave') close(err.error);
        throw Error(err.error || 'Demande impossible.');
      }
      if (!token) throw Error('Accès fermé.');
      return ['pdf', 'invoice'].includes(path) ? response.blob() : response.json();
    }
    const sections = {
      visits: 'Rendez-vous',
      reports: 'Rapports',
      contracts: 'Contrats',
      documents: 'Documents',
      tickets: 'Assistance',
      ...(named && !assistance ? { preferences: 'Notifications' } : {}),
    };
    function section() {
      if (tab === 'preferences')
        return `<form id="pt-pref"><p>Choisissez les alertes dans cet espace pour ce site. Les avis par SMS restent soumis à l’accord distinct du titulaire du numéro.</p>${Object.entries(
          eventLabels,
        )
          .map(
            ([k, label]) =>
              `<label class="es-agree"><input type="checkbox" name="enabled" value="${k}" ${data.preferences?.includes(k) ? 'checked' : ''}>${label}</label>`,
          )
          .join(
            '',
          )}<button class="btn primary" type="submit">Enregistrer</button></form>${(data.alerts || []).map((a) => `<p>${join(fr(a.at), eventLabels[a.event])}</p>`).join('')}`;
      if (tab === 'visits')
        return (
          lines(
            data.visits.map(
              (
                j,
              ) => `<article>${visitText(j)}${(j.notice || []).map((a) => `<p>${join(eventLabels[a.kind], a.minutes ? a.minutes + ' min' : '', fr(a.at))}</p>`).join('')}
 ${j.answer?.status === 'pending' ? '<p>Votre horaire actuel reste valable jusqu’à la réponse du responsable.</p>' : ''}
 <div class="es-row">${!['confirmed', 'approved'].includes(j.answer?.status) ? button('confirm', data.relation && j.answer?.status === 'pending' ? 'Annuler ma demande et garder cet horaire' : 'Confirmer ce rendez-vous', j.id, true) : ''}${button('slots', 'Demander un autre horaire', j.id)}</div><div class="es-options" hidden></div></article>`,
            ),
          ) || empty('Aucun rendez-vous à venir.')
        );
      if (tab === 'contracts')
        return (
          lines(
            data.contracts.map(
              (c) =>
                `<article><header><strong>${h(c.number)}</strong>${yn(c.paid, 'Payé')}</header><p>Du ${date(c.start)} au ${date(c.end)}</p><p>${join(c.visits + ' visite(s) par an', money(c.amount) + ' HT', c.hourlyRate ? money(c.hourlyRate) + ' HT par heure' : '')}</p></article>`,
            ),
          ) || empty('Aucun contrat disponible.')
        );
      if (tab === 'reports') {
        const reports = lines(
          data.reports.map(
            (r) =>
              `<article><strong>${join(r.type, date(r.date), data.relation ? r.time : '')}</strong><p class="es-text">${h(r.summary)}</p>${r.next ? `<p>Prochaine maintenance conseillée le ${date(r.next)}</p>` : ''}${button('pdf', 'Télécharger le rapport PDF', r.id)}
 ${data.allowed && !r.feedback ? `<form data-feedback="${h(r.id)}"><label>Satisfaction<select name="score" required><option value="">Choisir…</option>${[1, 2, 3, 4, 5].map((x) => opt(x, x + '/5')).join('')}</select></label><label>Commentaire facultatif<textarea name="comment" maxlength="750"></textarea></label>${data.allowed.includes('support') ? '<label class="es-agree"><input type="checkbox" name="contact">Je souhaite être rappelé</label>' : ''}<button class="btn" type="submit">Envoyer mon avis</button></form>` : r.feedback === 'answered' ? button('withdraw', 'Retirer mon avis', r.id) : ''}</article>`,
          ),
        );
        if (!reports) return empty('Aucun rapport disponible.');
        return data.relation
          ? `<section class="es-history"><h3>Historique des interventions</h3>${reports}</section>`
          : reports;
      }
      if (tab === 'documents')
        return (
          shared(data) +
          (lines(
            (data.invoices || []).map(
              (d) =>
                `<article><header><strong>${h(d.number)} · ${date(d.day)}</strong><b>${money(d.total / 100)} TTC</b></header>${button('invoice', 'Télécharger ' + (d.total < 0 ? 'l’avoir' : 'la facture') + ' PDF', d.id)}</article>`,
            ),
          ) +
            lines(
              data.documents.map(
                (
                  d,
                ) => `<article><header><strong>${join({ devis: 'Devis', facture: 'Facture', renouvellement: 'Proposition de renouvellement' }[d.kind], d.number)}</strong><b>${money(d.amount)} HT</b></header><small>${date(d.date)}</small><p class="es-text">${h(d.description)}</p>
 ${d.accepted ? yn(true, 'Accord enregistré le ' + fr(d.accepted)) : d.kind !== 'facture' ? `<form data-doc="${h(d.id)}"><label class="es-agree"><input type="checkbox" required> J’accepte cette proposition de ${money(d.amount)} HT et je suis habilité à donner cet accord.</label><button class="btn primary" type="submit">Enregistrer mon accord</button></form>` : ''}</article>`,
              ),
            ) || empty('Aucun devis, facture ou renouvellement partagé.'))
        );
      const quote = data.relation
        ? `<details class="es-quote"><summary>Demander un devis</summary>
      <form id="es-devis"><label>Objet du devis<input name="subject" required maxlength="100" placeholder="Ajouter un détecteur"></label>
      <label>Votre projet<textarea name="detail" required rows="3" maxlength="3000" placeholder="Décrivez votre besoin, sans code d’accès."></textarea></label>
      <small>Votre installateur répondra dans le suivi des demandes. Cet envoi ne vous engage pas.</small>
      <button type="submit" class="btn primary">Envoyer la demande de devis</button></form></details>`
        : '';
      return `${quote}<form id="es-sav"><h3>Demander une intervention</h3><label>Objet<input name="subject" required maxlength="120" placeholder="Défaut sur un détecteur"></label>
 <label>Description<textarea name="detail" required rows="4" maxlength="3000" placeholder="Expliquez ce que vous avez constaté et depuis quand."></textarea></label>
 <label>Photos facultatives · 3 maximum<input type="file" name="photos" accept="image/*" multiple></label>
 <small>Évitez les visages, codes d’accès et numéros de carte. L’installateur recevra vos photos réduites. Pour une urgence, contactez-le directement.</small>
 <button type="submit" class="btn primary">Envoyer la demande</button></form>
 <h3>Suivi des demandes</h3>${lines(data.tickets.map((t) => `<article>${ticketText(t)}${data.allowed ? `<form data-thread="${h(t.id)}"><label>Ajouter un message<textarea name="body" required maxlength="1800"></textarea></label><button class="btn" type="submit">Répondre</button></form>${button('seen', 'Marquer comme lu', t.id)}` : ''}</article>`)) || empty('Aucune demande en cours.')}`;
    }
    function visible(id) {
      if (!named) return true;
      const allows = (k) => data.allowed?.includes(k);
      return (
        id === 'preferences' ||
        (id === 'documents' && (allows('accounts') || allows('approval') || allows('reports'))) ||
        allows({ tickets: 'support', contracts: 'accounts' }[id] || id)
      );
    }
    function draw(message = '') {
      if (!data || !token) return;
      if (!visible(tab)) tab = Object.keys(sections).find(visible);
      const s = data.site;
      const welcome = data.welcome;
      if (welcome && /^#[a-f0-9]{6}$/i.test(welcome.color)) data.color = welcome.color;
      theme(root, data);
      root.innerHTML = `<div class="es-head" ${/^#[a-f0-9]{6}$/i.test(data.color) ? 'style="border-color:' + data.color + ';border-bottom-width:3px"' : ''}><div class="es-shell"><strong>${data.logo ? '<img class="es-logo" alt="" src="data:image/jpeg;base64,' + h(data.logo) + '">' : ''}${h(data.company)}</strong><div class="es-row">${button('reload', 'Actualiser')}${button('close', 'Fermer')}</div></div></div>
 <main class="es-shell es-area">${notice ? `<p class="es-notice" role="status">${h(notice)}</p>` : ''}<div class="es-intro"><small>${h(welcome?.title || 'MON ESPACE CLIENT')}</small><h1>${h(s.name)}</h1>${welcome ? `<p>${h(welcome.message)}</p><p>${h(welcome.hours)}</p>` : ''}<p>${join(s.address, [s.zip, s.city].filter(Boolean).join(' '))}</p></div>
 ${data.welcome !== undefined ? '<p><a href="/confidentialite.html" target="_blank" rel="noopener noreferrer">Utilisation et durée de conservation des données</a></p>' : ''}
 ${data.scopes?.length && !assistance ? `<label>Établissement<select id="pt-pick">${data.scopes.map((item) => opt(item.id, item.name, item.id === data.selected)).join('')}</select></label>` : ''}
 ${tab === 'visits' || tab === 'reports' ? maintenance(data.relation) : ''}
 <nav aria-label="Rubriques">${lines(
   Object.entries(sections)
     .filter(([id]) => visible(id))
     .map(
       ([id, label]) =>
         `<button type="button" data-es="tab" data-id="${id}" ${tab === id ? 'aria-current="page"' : ''}>${label}</button>`,
     ),
 )}</nav>
 <div class="es-message" role="status">${h(message)}</div>
 <h2>${sections[tab]}</h2>${section()}
 ${
   tab === 'visits' && (data.sms?.consented || (data.sms?.configured && data.sms.masked))
     ? `<article id="es-sms"><strong>SMS de rendez-vous</strong>
 <p>${h(data.sms.masked)} · ${data.sms.consented ? 'Accord actif. Vous pouvez le retirer à tout moment.' : 'Pour recevoir les invitations, confirmations et rappels sur le téléphone du site, demandez-le à votre installateur : il enregistre l’accord du titulaire de ce numéro. Le numéro et les messages sont transmis au prestataire SMS' + (data.sms.provider ? ' ' + data.sms.provider.name + ' (' + data.sms.provider.country + ')' : '') + '. Cette option est facultative.'}</p>
 ${data.sms.notice ? `<p class="es-sms-notice">${h(data.sms.notice)}</p>` : ''}
 ${data.sms.consented ? button('consent-sms', 'Retirer mon accord SMS') : ''}</article>`
     : ''
 }
 <footer>Accès personnel jusqu’au ${fr(data.expires)}. Fermez cet espace après utilisation.</footer></main>`;
    }
    async function refresh(message = '') {
      const value = await send('view');
      if (token) {
        data = value;
        if (named) selected = value.selected;
        draw(message);
      }
    }
    async function run(el, fn) {
      if (busy || !token) return;
      busy = true;
      el.disabled = true;
      try {
        await fn();
      } catch (e) {
        if (!token) return;
        const msg = root.querySelector('.es-message');
        if (!msg) close('Impossible d’ouvrir cet espace. Vérifiez la connexion puis rouvrez le lien.');
        else {
          msg.textContent = e.message;
          msg.scrollIntoView({ block: 'center' });
        }
      } finally {
        busy = false;
        el.disabled = false;
      }
    }
    root.onchange = (e) => {
      if (e.target.id !== 'pt-pick') return;
      if (busy) {
        e.target.value = selected;
        return;
      }
      const before = selected;
      selected = e.target.value;
      run(e.target, async () => {
        try {
          await refresh();
        } catch (err) {
          selected = before;
          e.target.value = before;
          throw err;
        }
      });
    };
    root.onclick = (e) => {
      const b = e.target.closest('button[data-es]');
      if (!b) return;
      const { es: key, id } = b.dataset;
      if (key === 'close') return close();
      run(b, async () => {
        if (key === 'tab') {
          tab = id;
          return draw();
        }
        if (key === 'reload') return refresh();
        if (['withdraw', 'seen'].includes(key)) {
          if (key === 'withdraw' && !confirm('Retirer cet avis ?')) return;
          await send(key, { id });
          return refresh('Mise à jour enregistrée.');
        }
        if (key === 'consent-sms') {
          // Le portail ne sert qu’au retrait : l’accord est enregistré par le responsable.
          const { siteVersion, revision, consented } = data.sms;
          if (!consented || !confirm('Arrêter les SMS sur ce numéro ?')) return;
          await send('sms', { siteVersion, revision, consent: false, confirm: true });
          return refresh('Accord retiré. Les prochains SMS sont désactivés.');
        }
        if (key === 'pdf' || key === 'invoice') {
          const blob = await send(key, { id });
          if (!token) return;
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = (key === 'invoice' ? 'Document-' : 'Rapport-') + id.slice(0, 8) + '.pdf';
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
          return;
        }
        const j = data.visits.find((item) => item.id === id);
        const q = { id, version: j.version };
        if (key === 'slots') {
          const box = b.closest('article').querySelector('.es-options');
          if (!box.hidden) {
            box.hidden = true;
            return;
          }
          const { slots } = await send('slots', q);
          box.hidden = false;
          box.innerHTML = slots.length
            ? `<form data-slot="${h(id)}"><label>Horaire souhaité<select name="slot" required><option value="">Choisir…</option>${lines(slots.map((o) => opt(o.date + ' ' + o.time, when(o))))}</select></label><small>Ce choix doit être validé par le responsable.</small><button class="btn primary" type="submit">Proposer cet horaire</button></form>`
            : empty('Aucun autre créneau disponible. Contactez votre installateur.');
          return;
        }
        if (
          key === 'confirm' &&
          (data.relation || confirm('Confirmer le rendez-vous du ' + when(j) + ' ?'))
        ) {
          if (data.relation && j.answer?.status === 'pending') q.pendingAt = j.answer.at;
          await send('confirm', q);
          await refresh('Rendez-vous confirmé.');
        }
      });
    };
    root.onsubmit = (e) => {
      e.preventDefault();
      const form = e.target,
        f = new FormData(form);
      run(form.querySelector('button'), async () => {
        if (form.id === 'es-devis') {
          await send('devis', { subject: f.get('subject'), detail: f.get('detail') });
          return refresh('Demande de devis enregistrée. Retrouvez la réponse dans le suivi.');
        }
        if (form.id === 'pt-pref') {
          await send('preferences', { enabled: f.getAll('enabled') });
          return refresh('Préférences enregistrées.');
        }
        if (form.dataset.thread) {
          await send('thread', { id: form.dataset.thread, body: f.get('body') });
          return refresh('Message envoyé.');
        }
        if (form.dataset.feedback) {
          await send('rating', {
            id: form.dataset.feedback,
            score: Number(f.get('score')),
            comment: f.get('comment'),
            contact: f.has('contact'),
          });
          return refresh('Merci pour votre retour.');
        }
        if (form.dataset.slot) {
          const j = data.visits.find((item) => item.id === form.dataset.slot);
          const [date, time] = f.get('slot').split(' ');
          const saved = await send('change', { id: j.id, version: j.version, date, time });
          if (saved.until)
            return refresh(
              'Option jusqu’au ' +
                fr(saved.until) +
                '. Le responsable doit confirmer. Le créneau initial reste valable jusque-là.',
            );
          return refresh('Demande envoyée. Votre rendez-vous initial reste en place.');
        }
        if (form.dataset.doc) {
          const d = data.documents.find((row) => row.id === form.dataset.doc);
          if (!confirm('Enregistrer votre accord pour ' + d.number + ' à ' + money(d.amount) + ' HT ?'))
            return;
          await send('accept', { id: d.id, stamp: d.stamp, consent: true });
          return refresh('Votre accord a été enregistré.');
        }
        const files = f.getAll('photos').filter((file) => file.size);
        if (files.length > 3) throw Error('Sélectionnez trois photos au maximum.');
        const photos = [];
        for (const file of files) photos.push(await compress(file));
        if (!token) return;
        await send('sav', { subject: f.get('subject'), detail: f.get('detail'), photos });
        return refresh('Demande enregistrée. Retrouvez la réponse dans cette rubrique.');
      });
    };
    run(root, refresh);
  }

  async function open(chosen = '') {
    if (!admin) return;
    const call = (action, body = {}) => request('espace/' + action, body);
    const inbox = await call('inbox');
    if (!admin) return;
    const count = (id) =>
      [...inbox.requests, ...inbox.pending]
        .filter((item) => item.clientId === id)
        .reduce((n, item) => n + item.n, 0);
    const sites = db.clients
      .filter((s) => !s.archivedOn)
      .sort((a, b) => count(b.id) - count(a.id) || a.name.localeCompare(b.name, 'fr'));
    const clientId = sites.some((site) => site.id === chosen) ? chosen : sites[0]?.id;
    if (!clientId) {
      show('Espace client', empty('Créez un site pour ouvrir un espace client.'));
      return;
    }
    const ask = (key, body = {}) => call(key, { ...body, clientId });
    const info = await ask('status');
    if (!admin) return;
    const link = info.link;
    const name = (s) => join(s.name, s.city, count(s.id) ? count(s.id) + ' à traiter' : '');
    const alerts =
      inbox.requests.reduce((n, r) => n + r.n, 0) +
      ' demande(s) SAV en cours · ' +
      inbox.pending.reduce((n, r) => n + r.n, 0) +
      ' changement(s) à valider';
    show(
      'Espace client',
      `<section class="es-area" id="es-admin">
 <p>${alerts}</p>
 <label>Site<select id="es-site">${lines(sites.map((s) => opt(s.id, name(s), clientId === s.id)))}</select></label>
 <article><header><strong>Accès personnel</strong>${yn(link, 'Actif')}</header>
 <p>${link ? 'Valable jusqu’au ' + fr(link.expires) + '. Un nouveau lien révoque le précédent.' : 'Aucun lien actif pour ce site.'}</p>
 <div class="es-row"><label>Durée<select id="es-days">${[1, 3, 7, 14, 30].map((n) => opt(n, n === 1 ? '24 heures' : n + ' jours', n === 7)).join('')}</select></label>
 ${button('issue', link ? 'Remplacer le lien' : 'Créer un lien', '', true)}${link ? button('revoke', 'Révoquer') : ''}</div>
 <small>Ce lien donne accès aux rapports et documents du site et permet de donner un accord. Vérifiez le destinataire avant de le partager.</small>
 </article>
 ${typeof Sms !== 'undefined' ? button('sms-settings', 'SMS de rendez-vous') : ''}
 <h3>Rendez-vous</h3>${
   lines(
     info.visits.map(
       (j) => `<article>${visitText(j)}
 ${j.answer?.status === 'pending' ? `${j.answer.worker ? `<p>Changement d’intervenant · <b>${h(j.answer.worker.from)}</b> remplacé par <b>${h(j.answer.worker.to)}</b></p>` : ''}<small>Contrôlez les temps de trajet avant de valider la modification.</small><div class="es-row">${button('approve', 'Accepter le changement', j.id, true)}${button('decline', 'Garder le créneau actuel', j.id)}</div>` : ''}</article>`,
     ),
   ) || empty('Aucun rendez-vous à venir.')
 }
 <h3>Demandes de service après-vente</h3>${
   lines(
     info.tickets.map(
       (t) => `<article>${ticketText(t)}
 <div class="es-images">${lines(t.images.map((id, i) => button('photo', 'Voir la photo ' + (i + 1), id)))}</div>
 <form data-ticket="${h(t.id)}"><label>Réponse visible par le client<textarea required name="response" rows="2" maxlength="3000">${h(t.response)}</textarea></label>
 <div class="es-row"><label>État<select name="status">${opt('working', 'En cours')}${opt('closed', 'Clôturée', t.status === 'closed')}</select></label><button class="btn slim" type="submit">Publier la réponse</button></div></form></article>`,
     ),
   ) || empty('Aucune demande pour ce site.')
 }
 ${typeof Gestion !== 'undefined' ? button('gestion', 'Gérer les devis et factures') : ''}
 <div class="error" role="alert"></div></section>`,
      null,
      'wide',
    );
    const host = document.getElementById('es-admin');
    const pick = document.getElementById('es-site');
    let issued;
    pick.onchange = () => {
      if (
        (editing || issued) &&
        !confirm('Changer de site et quitter cette fiche ? Le lien généré ne sera plus affiché.')
      ) {
        pick.value = clientId;
        return;
      }
      open(pick.value).catch(failure);
    };
    host.oninput = (e) => {
      if (!e.target.closest('[data-ticket]')) e.stopPropagation();
    };
    function drawShare() {
      host.querySelector('[data-es="issue"]').closest('article').innerHTML =
        `<strong>Accès créé jusqu’au ${fr(issued.expires)}</strong>
 <p>Copiez ce lien maintenant. Il ne sera plus affiché à la fermeture de cette fenêtre.</p>
 <label>Lien confidentiel<input id="es-url" readonly autocomplete="off"></label>
 <div class="es-row">${button('copy', 'Copier le lien', '', true)}${button('revoke', 'Révoquer')}</div>
 ${info.sms?.configured && info.sms.consented && typeof Sms !== 'undefined' ? button('sms-invite', 'Envoyer le lien par SMS') : ''}
 ${info.mail ? `<label>Courriel à ${h(info.recipient)}<select id="es-invite">${opt('', 'Accès seul')}${lines(info.visits.map((j) => opt(j.id, 'Confirmer · ' + when(j))))}</select></label>${button('invite', 'Envoyer le lien par courriel')}` : '<small>Courriel indisponible. Vérifiez l’adresse, la configuration de la messagerie et l’origine HTTPS du serveur. Aucun envoi en démonstration.</small>'}`;
      document.getElementById('es-url').value = location.origin + '/espace.html#' + issued.token;
    }
    async function action(b) {
      const { es: key, id } = b.dataset;
      if (key === 'gestion') return Gestion.open();
      if (key === 'sms-settings') {
        if (
          (editing || issued) &&
          !confirm('Quitter la fiche pour régler les SMS ? Le lien généré ne sera plus affiché.')
        )
          return;
        return Sms.open(clientId);
      }
      if (key === 'sms-invite') return Sms.invitation(clientId, issued, info.sms);
      if (key === 'photo') {
        const { jpeg } = await ask('photo', { id });
        const img = document.createElement('img');
        img.src = jpeg;
        img.alt = 'Photo jointe à la demande';
        b.replaceWith(img);
        return;
      }
      if (key === 'issue') {
        if (link && !confirm('Remplacer le lien en cours et le rendre inutilisable ?')) return;
        issued = await ask('issue', {
          previous: link?.id || null,
          days: +document.getElementById('es-days').value,
        });
        if (host.isConnected) drawShare();
        return;
      }
      if (key === 'copy') {
        const input = document.getElementById('es-url');
        input.select();
        try {
          await navigator.clipboard.writeText(input.value);
          toast('Lien copié');
        } catch {
          toast('Copiez le lien sélectionné.');
        }
        return;
      }
      if (key === 'invite') {
        const j = info.visits.find((job) => job.id === document.getElementById('es-invite').value);
        if (
          !confirm(
            'Envoyer le lien personnel à ' +
              info.recipient +
              (j ? ' avec le rendez-vous du ' + when(j) : '') +
              ' ?',
          )
        )
          return;
        await ask('invite', {
          id: j?.id,
          version: j?.version,
          recipient: info.recipient,
          linkId: issued.id,
          token: issued.token,
        });
        toast('Courriel accepté par le relais');
        return;
      }
      if (key === 'revoke') {
        if (!confirm('Révoquer immédiatement le lien de ce site ?')) return;
        await ask('revoke', { previous: issued?.id || link.id });
      } else if (['approve', 'decline'].includes(key)) {
        const j = info.visits.find((job) => job.id === id);
        if (
          !confirm(
            key === 'approve'
              ? 'Déplacer la visite au ' +
                  when(j.answer) +
                  (j.answer.worker
                    ? ' avec ' + j.answer.worker.to + ' à la place de ' + j.answer.worker.from
                    : '') +
                  ' ?'
              : 'Refuser le changement et conserver la visite actuelle ?',
          )
        )
          return;
        await ask('decide', {
          id,
          version: j.version,
          date: j.answer.date,
          time: j.answer.time,
          at: j.answer.at,
          userId: j.answer.worker?.id,
          decision: key,
        });
        await load();
        render();
      } else return;
      if (host.isConnected) await open(clientId);
    }
    host.onclick = async (e) => {
      const b = e.target.closest('button[data-es]');
      if (!b) return;
      b.disabled = true;
      try {
        await action(b);
      } catch (err) {
        if (host.isConnected) failure(err);
      } finally {
        b.disabled = false;
      }
    };
    for (const form of host.querySelectorAll('form[data-ticket]')) {
      const item = info.tickets.find((t) => t.id === form.dataset.ticket);
      onSubmit(form, async (data) => {
        await ask('respond', { id: item.id, updated: item.updated, ...data });
        if (host.isConnected) await open(clientId);
        toast('Réponse publiée');
      });
    }
  }

  const portal = document.getElementById('es-client');
  if (portal) client(portal);
  return { open };
})();
