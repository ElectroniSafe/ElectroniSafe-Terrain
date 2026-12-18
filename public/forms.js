'use strict';
const field = (name, label, value = '', type = 'text', attrs = '', full = false) =>
  `<label class="field${full ? ' span' : ''}"><span>${esc(label)}${attrs.includes('required') ? ' *' : ''}</span>${type === 'area' ? `<textarea name="${name}" ${attrs}>${esc(value)}</textarea>` : `<input name="${name}" value="${esc(value)}" type="${type}" ${attrs}>`}</label>`;
const select = (key, label, options, full = false, disabled = false) =>
  `<label class="field${full ? ' span' : ''}"><span>${esc(label)} *</span><select name="${key}" ${disabled ? 'disabled' : 'required'}>${options}</select></label>`;
const check = (name, label, checked = false) =>
  `<label class="checkbox"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}> ${esc(label)}</label>`;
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
function login() {
  const s = db.setup;
  app.innerHTML = `<div class="login"><div class="panel">${wordmark()}<h1>${s ? 'Bienvenue sur Terrain' : 'Connexion'}</h1>
 <p>${s ? 'Configurez le compte responsable de votre entreprise.' : 'Retrouvez votre espace de travail.'}</p>
 <form>${s ? field('company', 'Entreprise', '', 'text', 'required autocomplete="organization"') + field('name', 'Prénom et nom', '', 'text', 'required autocomplete="name"') : ''}
 ${field('email', 'Adresse e-mail', '', 'email', 'required autocomplete="username"')}${s ? password() : field('password', 'Mot de passe', '', 'password', 'required autocomplete="current-password"')}
 ${s ? '' : terrainSecurity.loginField()}${errorBox}${submit(s ? 'Créer mon espace' : 'Se connecter', 'arrow-right')}</form></div></div>`;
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
      .map((k) => option(k.id, k.number + (k.paid ? ' · payé' : ' · non réglé'), value))
      .join('')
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
        field('contact', 'Personne à contacter', o.contact) +
        field('phone', 'Téléphone', o.phone, 'tel') +
        field('email', 'Adresse e-mail', o.email, 'email', '', true) +
        field('address', 'Numéro et rue', o.address, 'text', 'required', true) +
        field('zip', 'Code postal', o.zip) +
        field('city', 'Ville', o.city, 'text', 'required') +
        notes(o, 'Consignes visibles par les techniciens affectés') +
        Sites.notice(o)
      );
    case 'users':
      return (
        field('name', 'Prénom et nom', o.name, 'text', 'required') +
        field('phone', 'Téléphone', o.phone, 'tel') +
        field('email', 'E-mail de connexion', o.email, 'email', 'required', true) +
        (o.id === db.me.id ? '' : password(!!o.id)) +
        (o.role !== 'admin' ? check('active', 'Compte actif', o.active) : '')
      );
    case 'equipment':
      return sites + Catalogue.equipment(o);
    case 'contracts':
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
          db.users
            .filter((u) => u.active)
            .map((u) => option(u.id, u.name, o.userId))
            .join(''),
        ) +
        field('date', 'Jour', o.date, 'date', 'required') +
        field('time', 'Heure', o.time, 'time', 'required') +
        field('duration', 'Durée en minutes', o.duration, 'number', 'required min="1" max="1440"') +
        `<label class="field"><span>Prise en charge</span><select name="contractId">${contractOpts(o.clientId, o.date, o.contractId)}</select></label>` +
        notes(o, 'Consignes pour le technicien')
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
  if (!admin && table !== 'equipment') return;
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
        duration: 60,
        userId: tech || db.users.find((u) => u.active && u.role === 'tech')?.id || db.me.id,
        status: 'planned',
        summary: '',
        lines: [],
        next: '',
        ...extra,
      };
  const canEdit = admin || (table === 'equipment' && !id && !!site);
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
 <form id="record">${table === 'users' && o.role !== 'admin' ? Licence.quota() : ''}<fieldset class="grid" ${canEdit ? '' : 'disabled'}>${fields(table, o, site)}${Temps.fields(table, o)}</fieldset>${errorBox}
 <div class="actions${table === 'equipment' ? ' sticky' : ''}">${allowDelete ? ib('remove', 'trash-2', 'Supprimer') : ''}${btn('close', canEdit ? 'Annuler' : 'Fermer')}${more ? Catalogue.more() : ''}${canEdit ? submit(saveLabel) : ''}</div></form>`,
    parent,
    table === 'equipment' ? 'wide' : '',
  );
  const form = $('#record');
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
    f.date.onchange = f.clientId.onchange = () => {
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
    else if (table === 'clients') clientDetails(ref);
    else if (table === 'customers') Sites.view(ref);
    else if (table === 'jobs') {
      day = obj.date;
      if (tech) tech = obj.userId;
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
 ${c.notes ? `<p class="preserve">${esc(c.notes)}</p>` : ''}</div>
 ${admin ? `<div class="directions">${btn('edit:clients:' + id, 'Modifier', 'pencil')}${btn('edit:jobs::' + id, 'Planifier une visite', 'calendar-plus', 'btn primary')}</div>` : ''}
 ${block('equipment', 'Équipements')}${admin ? block('contracts', 'Contrats') : ''}${block('jobs', 'Interventions et rapports')}`,
    null,
    'wide',
  );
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
