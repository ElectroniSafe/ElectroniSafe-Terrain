// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const field = (name, label, value = '', type = 'text', attrs = '', full = false) =>
  `<label class="field${full ? ' span' : ''}"><span>${esc(label)}${attrs.includes('required') ? ' *' : ''}</span>${type === 'area' ? `<textarea name="${name}" ${attrs}>${esc(value)}</textarea>` : `<input name="${name}" value="${esc(value)}" type="${type}" ${attrs}>`}</label>`;
const select = (key, label, options, full = false, disabled = false) =>
  `<label class="field${full ? ' span' : ''}"><span>${esc(label)} *</span><select name="${key}" ${disabled ? 'disabled' : 'required'}>${options}</select></label>`;
const check = (name, label, checked = false) =>
  `<label class="checkbox"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}> ${esc(label)}</label>`;
// Rappel à l’employeur avant la création d’un compte technicien. La case est
// aussi exigée par le serveur ; elle ne concerne pas les comptes existants.
const employerNotice = () =>
  `<section class="span note employer-notice">
   <p>Avant de remettre Terrain à ce technicien : remettez-lui la note d’information, adaptez son contrat ou votre note de service (téléphone et véhicule d’entreprise) et, à partir de 50 salariés, consultez le CSE. Terrain ne localise pas le téléphone et ne pointe pas les heures.</p>
   <p><a href="https://terrain.electronisafe.cloud/kit-employeur.html" target="_blank" rel="noopener noreferrer">Kit employeur (modèles à compléter)</a></p>
   <label class="checkbox"><input type="checkbox" name="informed" required> J’ai informé ce technicien</label>
  </section>`;
const notes = (o, txt = 'Notes') =>
  field(
    'notes',
    txt,
    o.notes,
    'area',
    'maxlength="5000" placeholder="Ne saisissez aucun code d’accès ni mot de passe."',
    true,
  );
const errorBox = '<p class="error" role="alert"></p>';
const submit = (t, i = 'check') => `<button class="btn primary" type="submit">${icon(i)}${esc(t)}</button>`;
const password = (optional = false) =>
  field(
    'password',
    optional ? 'Nouveau mot de passe, si nécessaire' : 'Mot de passe',
    '',
    'password',
    `${optional ? '' : 'required'} minlength="12" maxlength="128" autocomplete="new-password" placeholder="12 caractères minimum"`,
    true,
  );
function onSubmit(form, fn) {
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = form.querySelector('button[type="submit"]');
    if (b.disabled) return;
    b.disabled = true;
    try {
      await fn(Object.fromEntries(new FormData(form)), form);
    } catch (e) {
      failure(e);
    } finally {
      b.disabled = false;
    }
  };
}
function recoveryForm(id, initial = '') {
  const reset = !!id;
  app.innerHTML = `<div class="login"><div class="panel">${wordmark()}<h1>${reset ? 'Nouveau mot de passe' : 'Mot de passe oublié'}</h1>
 <p>${reset ? 'Saisissez le code à 12 chiffres reçu par courriel.' : 'Le lien et le code personnel restent valables 30 minutes.'}</p>
 <form>${reset ? field('code', 'Code personnel', '', 'text', 'required inputmode="numeric" pattern="[0-9]{12}" autocomplete="one-time-code"') + password() : field('email', 'Adresse e-mail', initial, 'email', 'required autocomplete="username"')}${errorBox}${submit(reset ? 'Enregistrer' : 'Recevoir le courriel', 'arrow-right')}</form>
 <button type="button" class="btn link" id="back-login">Retour à la connexion</button></div></div>`;
  $('#back-login').onclick = () => login();
  onSubmit($('form'), async (data) => {
    const r = await request(reset ? 'reset' : 'forgot', reset ? { id, ...data } : data);
    login();
    toast(r.message || 'Mot de passe enregistré. Reconnectez-vous.');
  });
}
// Formule hébergée : places utilisées, coût mensuel et formule plus avantageuse.
function planSummary() {
  const p = db.plan;
  if (!p) return '';
  // Prix lus sur le portail de l'hébergeur ; sans réponse valide : « tarif indisponible », jamais un ancien prix.
  const euros = (n) =>
    typeof n === 'number'
      ? n.toLocaleString(
          'fr-FR',
          Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 },
        ) + ' € HT'
      : 'tarif indisponible';
  const perMonth = (n) => (typeof n === 'number' ? euros(n) + ' par mois' : 'tarif indisponible');
  const places = p.extra
    ? `${p.included} comprises + ${p.extra} supplémentaire${p.extra > 1 ? 's' : ''}`
    : `${p.included} comprise${p.included > 1 ? 's' : ''}`;
  let note = '';
  if (p.over)
    note = `<p class="plan-alert">${p.used} utilisateurs actifs pour ${p.seats} places : désactivez ${p.over} compte${p.over > 1 ? 's' : ''} ou ajoutez des places. Les comptes désactivés gardent tout leur historique.</p>`;
  else if (p.full)
    note = `<p class="plan-alert">Toutes les places sont utilisées.${typeof p.extraPrice === 'number' ? ` Une place supplémentaire coûte ${euros(p.extraPrice)} par mois.` : ''}</p>`;
  if (p.cheaper)
    note += `<p class="plan-hint">La formule ${esc(p.cheaper.label)}${p.cheaper.extra ? ' avec ' + p.cheaper.extra + ' place' + (p.cheaper.extra > 1 ? 's' : '') + ' supplémentaire' + (p.cheaper.extra > 1 ? 's' : '') : ''} vous coûterait ${euros(p.cheaper.saving)} de moins par mois, pour le même nombre de places.</p>`;
  return `<div class="plan-box"><p><b>Formule ${esc(p.label)}</b> · ${p.used} / ${p.seats} utilisateurs actifs · ${perMonth(p.monthly)}</p><p class="plan-detail">Places : ${places}. Place supplémentaire : ${perMonth(p.extraPrice)}. Changer de formule ne modifie aucune donnée${db.billing ? '' : ' : contactez ElectroniSafe'}.</p>${note}</div>`;
}
function hostingNotice() {
  const h = db.hosting;
  return h
    ? `<p class="hosting-notice">Hébergé par ElectroniSafe dans l'Union européenne<br><a href="${esc(h.dpa)}" target="_blank" rel="noreferrer">Contrat de sous-traitance</a> · <a href="${esc(h.legal)}" target="_blank" rel="noreferrer">Mentions légales</a> · <a href="/source.tar.gz">Code source AGPL</a></p>`
    : '';
}
function login() {
  const s = db.setup;
  if (!s && db.recovery && typeof Arrivee !== 'undefined' && Arrivee.reset) {
    const id = Arrivee.reset;
    Arrivee.reset = null;
    return recoveryForm(id);
  }
  app.innerHTML = `<div class="login"><div class="panel">${wordmark()}<h1>${s ? 'Bienvenue sur Terrain' : 'Connexion'}</h1>
 <p>${s ? 'Configurez le compte responsable de votre entreprise.' : 'Retrouvez votre espace de travail.'}</p>
 <form>${s ? field('company', 'Entreprise', '', 'text', 'required autocomplete="organization"') + field('name', 'Prénom et nom', '', 'text', 'required autocomplete="name"') : ''}
 ${field('email', 'Adresse e-mail', '', 'email', 'required autocomplete="username"')}${s ? password() : field('password', 'Mot de passe', '', 'password', 'required autocomplete="current-password"')}
 ${s ? '' : terrainSecurity.loginField()}${errorBox}${submit(s ? 'Créer mon espace' : 'Se connecter', 'arrow-right')}</form>${!s && db.recovery ? '<button type="button" class="btn link" id="forgot">Mot de passe oublié ?</button>' : ''}${hostingNotice()}</div></div>`;
  if (!s && typeof Arrivee !== 'undefined' && Arrivee.email) {
    $('form').elements.email.value = Arrivee.email;
    Arrivee.email = '';
  }
  if ($('#forgot')) $('#forgot').onclick = () => recoveryForm(null, $('form').elements.email.value);
  onSubmit($('form'), async (data) => {
    await request(s ? 'setup' : 'login', data);
    await load();
    navigate(admin ? 'home' : 'planning');
  });
}
function contractOpts(id, date, value) {
  return (
    option('', 'Hors contrat · à la demande', value) +
    forSite('contracts', id)
      .filter((k) => inForce(k, date))
      .map((k) =>
        option(k.id, k.number + (k.paid === undefined ? '' : k.paid ? ' · payé' : ' · non réglé'), value),
      )
      .join('')
  );
}
function siteDuration(id, type) {
  const site = byId('clients', id);
  if (type === 'Maintenance') return site?.maintenanceMinutes;
  if (type === 'Installation') return site?.installationMinutes;
}
function canWait(o) {
  return (
    admin &&
    (!o.id || o.type === 'Maintenance') &&
    o.status === 'planned' &&
    !o.lines?.length &&
    !o.timer &&
    !o.summary &&
    !o.next
  );
}
function fields(table, o, site) {
  const sites = select(
    'clientId',
    'Client et site',
    option('', 'Choisir un site…') +
      db.clients
        .map((c) => {
          const parent = byId('customers', c.customerId)?.name;
          return option(
            c.id,
            [parent !== c.name ? parent : '', c.name, c.city].filter(Boolean).join(' · '),
            o.clientId,
          );
        })
        .join(''),
    true,
    !!(o.id || site),
  );
  switch (table) {
    case 'customers':
      return Sites.fields(o);
    case 'clients':
      return (
        Sites.parent(o) +
        field('name', 'Nom du site', o.name, 'text', 'required autofocus', true) +
        (can('voir_coordonnees_client')
          ? field('contact', 'Personne à contacter', o.contact) +
            field('phone', 'Téléphone', o.phone, 'tel') +
            field('email', 'Adresse e-mail', o.email, 'email', '', true)
          : '') +
        field('address', 'Numéro et rue', o.address, 'text', 'required', true) +
        field('zip', 'Code postal', o.zip) +
        field('city', 'Ville', o.city, 'text', 'required') +
        Tournees.gps(o) +
        notes(o, 'Consignes visibles par les techniciens affectés') +
        Sites.notice(o)
      );
    case 'users':
      return (
        field('name', 'Prénom et nom', o.name, 'text', 'required') +
        field('phone', 'Téléphone', o.phone, 'tel') +
        field('email', 'E-mail de connexion', o.email, 'email', 'required', true) +
        (o.id === db.me.id ? '' : password(!!o.id)) +
        (o.role !== 'admin' ? check('active', 'Compte actif', o.active) : '') +
        Tournees.departureFields(o) +
        (o.id ? '' : employerNotice())
      );
    case 'equipment':
      return sites + Catalogue.equipment(o);
    case 'contracts':
      if (!admin)
        return `<div class="span"><h3>${esc(o.number)}</h3><p>${siteName(o)} · ${format(o.start)} → ${format(o.end)}</p>
      <p>${many(o.visits, 'visite')} par an</p>
      ${o.amount !== undefined ? `<p>Montant · ${money(o.amount)}</p>` : ''}
      ${o.hourlyRate ? `<p>Tarif horaire · ${money(o.hourlyRate)}/h HT</p>` : ''}
      ${o.paid !== undefined ? `<p>${o.paid ? 'Payé' : 'À encaisser'}</p>` : ''}
      <p class="preserve">${esc(o.notes)}</p></div>`;
      return (
        sites +
        field('number', 'Référence du contrat', o.number, 'text', 'required') +
        field('amount', 'Montant en euros', o.amount, 'number', 'min="0" step="0.01" required') +
        field('start', 'Début', o.start, 'date', 'required') +
        field('end', 'Échéance', o.end, 'date', 'required') +
        field('visits', 'Visites par an', o.visits, 'number', 'min="0" max="366" required') +
        check('paid', 'Contrat payé', o.paid) +
        notes(o, 'Prestations incluses et remarques')
      );
    case 'jobs':
      return (
        sites +
        select(
          'type',
          'Type d’intervention',
          Object.keys(kinds)
            .map((type) => option(type, type, o.type))
            .join(''),
        ) +
        select(
          'userId',
          'Intervenant',
          (canWait(o) ? option('', 'À affecter', o.userId || '') : '') +
            db.users
              .filter((u) => u.active)
              .map((u) => option(u.id, u.name, o.userId))
              .join(''),
        ) +
        field('date', 'Jour', o.date, 'date', 'required') +
        field('time', 'Heure', o.time, 'time', 'required') +
        (canWait(o)
          ? '<small class="waiting-info" role="status" hidden>Cette maintenance restera dans « À affecter ». Elle ne réservera aucun créneau.</small>'
          : '') +
        field('duration', 'Durée en minutes', o.duration, 'number', 'required min="1" max="1440"') +
        (can('voir_contrats') && !o.teamOnly
          ? `<label class="field"><span>Prise en charge</span><select name="contractId">${contractOpts(o.clientId, o.date, o.contractId)}</select></label>`
          : '') +
        (o.teamOnly ? '' : notes(o, 'Consignes pour le technicien'))
      );
  }
}
const editLabels = {
  clients: 'Modifier le site',
  customers: 'Modifier le client',
  equipment: 'Fiche équipement',
  users: 'Compte utilisateur',
  contracts: 'Contrat de maintenance',
  jobs: 'Modifier le rendez-vous',
};
function edit(table, id = '', site = '', extra = {}, back = null) {
  const customers = ['clients', 'customers'].includes(table) && can('creer_modifier_sites_clients');
  const booking = table === 'jobs' && can('creer_modifier_rendez_vous');
  if (
    !admin &&
    !booking &&
    !customers &&
    table !== 'equipment' &&
    !(table === 'contracts' && id && can('voir_contrats'))
  )
    return;
  if (!db.clients.length && ['equipment', 'contracts', 'jobs'].includes(table))
    return show(
      'Ajouter un site',
      empty(
        'Créez d’abord une fiche client',
        'Elle servira à rattacher vos équipements et vos interventions.',
        btn('edit:clients', 'Nouveau client', 'plus', 'btn primary'),
      ),
    );
  const o = id
    ? byId(table, id)
    : {
        clientId: site,
        active: true,
        installed: now(),
        start: now(),
        end: shift(now(), 365),
        visits: 1,
        type: 'Maintenance',
        date: page === 'planning' ? day : now(),
        time: '09:00',
        duration: siteDuration(extra.clientId || site, extra.type || 'Maintenance') || 60,
        userId: admin ? null : tech || db.me.id,
        status: 'planned',
        summary: '',
        lines: [],
        next: '',
        ...extra,
      };
  const canEdit =
    admin ||
    customers ||
    booking ||
    (table === 'equipment' &&
      !id &&
      !!site &&
      can(o.replaceJobId ? 'remplacer_materiel' : 'ajouter_materiel_en_visite'));
  const allowDelete = id && admin && o.role !== 'admin' && o.status !== 'active';
  const parent = back || (site ? () => clientDetails(site) : null);
  const linked = table === 'contracts' && id ? db.jobs.filter((j) => j.contractId === id) : [];
  const replacement = table === 'equipment' && !!o.replaceJobId;
  const more = table === 'equipment' && canEdit && !id && !replacement;
  const saveLabel = replacement ? 'Préparer le remplacement' : id ? 'Enregistrer' : 'Créer';
  show(
    replacement
      ? 'Remplacer un équipement'
      : id
        ? editLabels[table]
        : table === 'clients' && o.customerId
          ? 'Nouveau site'
          : addLabels[table],
    `
 ${linked.length ? `<p>${many(linked.filter((j) => j.status === 'done').length, 'visite effectuée', 'visites effectuées')} · ${many(linked.filter((j) => j.status !== 'done').length, 'visite prévue', 'visites prévues')}</p>` : ''}
 <form id="record">${table === 'users' && admin && o.role === 'tech' && o.id ? Droits.fiche(o.id) : ''}${table === 'users' && o.role !== 'admin' ? Licence.quota() : ''}<fieldset class="grid" ${canEdit ? '' : 'disabled'}>${fields(table, o, site)}${Temps.fields(table, o)}</fieldset>${errorBox}
 <div class="actions${table === 'equipment' ? ' sticky' : ''}">${allowDelete ? ib('remove', 'trash-2', 'Supprimer') : ''}${btn('close', canEdit ? 'Annuler' : 'Fermer')}${more ? Catalogue.more() : ''}${canEdit ? submit(saveLabel) : ''}</div></form>`,
    parent,
    table === 'equipment' ? 'wide' : '',
  );
  const form = $('#record');
  if (table === 'users') Tournees.mountDeparture(form, o);
  if (table === 'clients') Positions.mount(form, o);
  if (table === 'clients' && !id)
    form.elements.customerId.onchange = () => {
      $('#newCustomer').hidden = !!form.elements.customerId.value;
    };
  if (table === 'equipment') {
    Catalogue.mount(form, o);
    if (canEdit) {
      TerrainMobile.serial(form);
      TerrainMobile.simCards(form);
    }
  }
  Temps.mount(form, table, o);
  if (allowDelete)
    form.querySelector('[data-action="remove"]').onclick = async (ev) => {
      ev.stopPropagation();
      if (!confirm('Supprimer définitivement cette fiche ?')) return;
      try {
        await mutate(table, { version: o.version }, id, true);
        hide();
        if (site) clientDetails(site);
        toast('Fiche supprimée');
      } catch (e) {
        failure(e);
      }
    };
  if (table === 'jobs') {
    const f = form.elements;
    if ((o.id && waiting(o)) || (!o.id && o.followupId)) f.type.disabled = true;
    if (canWait(o)) {
      const updateAssignment = () => {
        const maintenance = f.type.value === 'Maintenance';
        f.userId.required = !maintenance;
        const prompt = f.userId.options[0];
        prompt.textContent = maintenance ? 'À affecter' : 'Choisir un intervenant…';
        prompt.disabled = !maintenance;
        const pending = maintenance && !f.userId.value;
        form.querySelector('.waiting-info').hidden = !pending;
        f.userId.previousElementSibling.textContent = maintenance ? 'Intervenant' : 'Intervenant *';
        f.date.previousElementSibling.textContent = pending ? 'Échéance *' : 'Jour *';
        f.time.previousElementSibling.textContent = pending ? 'Heure indicative *' : 'Heure *';
      };
      for (const control of [f.type, f.userId]) control.addEventListener('change', updateAssignment);
      updateAssignment();
    }
    if (o.status === 'planned')
      for (const control of [f.clientId, f.type])
        control.addEventListener('change', () => {
          f.duration.value = siteDuration(f.clientId.value, f.type.value) || 60;
        });
    f.date.onchange = f.clientId.onchange = () => {
      if (f.contractId)
        f.contractId.innerHTML = contractOpts(f.clientId.value, f.date.value, f.contractId.value);
    };
  }
  onSubmit(form, async (data, f) => {
    if (!canEdit) return;
    for (const input of f.querySelectorAll('input[type="number"][name]'))
      data[input.name] = Number(input.value);
    for (const input of f.querySelectorAll('input[type="checkbox"]')) data[input.name] = input.checked;
    if (!data.password) delete data.password;
    const obj = { ...(id ? o : {}), ...data };
    if (table === 'clients') await Tournees.readGps(obj, f);
    if (table === 'users') Tournees.readDeparture(obj, f);
    if (table === 'contracts') delete obj.visitUserId;
    if (table === 'jobs' && admin && !id && o.followupId) {
      obj.type = 'Maintenance';
      obj.followupId = o.followupId;
    }
    if (table === 'jobs' && canWait(o) && obj.type === 'Maintenance' && !obj.userId) obj.userId = null;
    if (table === 'jobs' && o.status === 'active' && obj.date > now())
      throw Error('Une intervention en cours ne peut pas être déplacée à une date future.');
    if (['jobs', 'equipment', 'contracts'].includes(table)) obj.clientId = o.clientId || data.clientId;
    if (table === 'equipment') {
      obj.power = Catalogue.readPower(f);
      if (o.installJobId) obj.installJobId = o.installJobId;
      if (replacement)
        for (const key of ['replaceJobId', 'replaceEquipmentId', 'replaceVersion', 'jobVersion'])
          obj[key] = o[key];
    }
    if (table === 'jobs' && !id) Object.assign(obj, { status: 'planned', next: '', summary: '', lines: [] });
    const another = more && f.dataset.another === 'true';
    const ref = await mutate(table, obj, id);
    hide();
    if (another) {
      edit('equipment', '', obj.clientId, Catalogue.next(obj), back);
      toast('Équipement ajouté. Saisissez le suivant.');
      return;
    }
    if (back) back();
    else if (table === 'clients' || table === 'customers') {
      if (!byId(table, ref))
        return toast('Fiche créée. Le responsable pourra vous attribuer une intervention sur ce site.');
      if (table === 'clients') clientDetails(ref);
      else Sites.view(ref);
    } else if (table === 'jobs') {
      day = obj.date;
      if (tech) tech = obj.userId || '';
      paint();
      mission(ref);
    } else if (site) clientDetails(site);
    toast(replacement ? 'Remplacement prévu à la clôture' : 'Enregistrement effectué');
  });
}
function directions(c) {
  const addr = encodeURIComponent(fullAddress(c));
  const google = `https://www.google.com/maps/dir/?api=1&destination=${addr}&travelmode=driving`;
  return `<div class="directions"><a class="btn primary" target="_blank" rel="noopener noreferrer" href="${google}" title="Ouvrir cette adresse dans Google Maps">${icon('navigation', 17)}Itinéraire</a>
 <a class="btn" target="_blank" rel="noopener noreferrer" href="https://waze.com/ul?q=${addr}&navigate=yes" title="Ouvrir dans Waze">Waze</a>
 ${c.phone ? `<a class="btn" href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${icon('phone', 16)}${esc(c.phone)}</a>` : ''}</div>`;
}
function payments(id) {
  if (admin || !can('voir_paiements')) return '';
  const bills = forSite('payments', id);
  if (!bills.length) return '';
  return (
    '<h3>Règlements</h3>' +
    bills
      .map(
        (b) =>
          `<div class="row"><span class="info"><b>${esc(byId('contracts', b.id)?.number || 'Montant')}</b><small>${b.paidOn ? format(b.paidOn) : ''}</small></span><b>${money(b.amount)}</b>${badge(b.paid ? 'Payé' : 'À encaisser', b.paid ? 'green' : 'amber')}</div>`,
      )
      .join('')
  );
}
function clientDetails(id) {
  const c = byId('clients', id);
  const block = (table, title) => {
    const items = forSite(table, id);
    if (table === 'jobs') items.reverse();
    return `<div class="panelHead"><h3>${title} · ${items.length}</h3>${admin ? btn('edit:' + table + '::' + id, 'Ajouter', 'plus', 'link') : ''}</div>${items.map((o) => entry(table, o)).join('') || '<p>Aucune fiche pour le moment.</p>'}`;
  };
  show(
    c.name,
    `${Sites.badge(c)}<div class="site"><b>${esc(fullAddress(c))}</b><p>${join(c.contact, c.email)}</p>${c.autoReport && db.automaticReports ? '<p>Envoi du rapport à la clôture activé</p>' : ''}${directions(c)}
   ${admin ? `<p><b>Durées prévues</b> · Maintenance ${c.maintenanceMinutes ? c.maintenanceMinutes + ' min' : 'à préciser'} · Installation ${c.installationMinutes ? c.installationMinutes + ' min' : 'à préciser'}</p>` : ''}
 ${c.notes ? `<p class="preserve">${esc(c.notes)}</p>` : ''}</div>
 <div class="directions">${can('creer_modifier_sites_clients') ? btn('edit:clients:' + id, 'Modifier', 'pencil') : ''}${can('creer_modifier_rendez_vous') ? btn('edit:jobs::' + id, 'Planifier une visite', 'calendar-plus', 'btn primary') : ''}</div>
 ${Positions.panel(c)}
 ${block('equipment', 'Équipements')}${can('voir_contrats') ? block('contracts', 'Contrats') : ''}${payments(id)}${block('jobs', 'Interventions et rapports')}`,
    null,
    'wide',
  );
  Positions.mount(modal, c);
}

function updatePassword() {
  show(
    'Changer mon mot de passe',
    `<form id="updatePassword">
 ${field('currentPassword', 'Mot de passe actuel', '', 'password', 'required autocomplete="current-password"')}
 ${field('password', 'Nouveau mot de passe', '', 'password', 'required minlength="12" maxlength="128" autocomplete="new-password" placeholder="12 caractères minimum"')}
 ${field('confirmPassword', 'Confirmer le mot de passe', '', 'password', 'required autocomplete="new-password"')}
 <p>Les autres appareils seront déconnectés.</p>${errorBox}
 <div class="actions">${btn('close', 'Annuler')}${submit('Enregistrer')}</div></form>`,
    profile,
  );
  onSubmit($('#updatePassword'), async ({ currentPassword, password, confirmPassword }) => {
    if (password !== confirmPassword) throw Error('Les mots de passe ne correspondent pas.');
    await request('password', { currentPassword, password });
    hide();
    toast('Mot de passe mis à jour');
  });
}
