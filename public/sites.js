// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Sites = (() => {
  function list() {
    const customers = db.customers
      .filter(
        (c) =>
          !query || matches(c, query) || db.clients.some((s) => s.customerId === c.id && matches(s, query)),
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    if (!customers.length)
      return empty(
        'Aucun client',
        query ? 'Modifiez votre recherche.' : 'Ajoutez votre premier client et son site.',
      );
    return customers
      .map((c) => {
        const sites = db.clients.filter((s) => s.customerId === c.id);
        const addresses = sites.map((s) => s.city).filter(Boolean);
        return act(
          'account:' + c.id,
          `<span class="tile green">${icon('building-2')}</span><span class="info"><b>${esc(c.name)}</b><small>${join(c.contact, c.email || c.phone, addresses.slice(0, 3).join(', ') || 'Aucun site')}</small></span><span class="counter site-count">${many(sites.length, 'site')}</span>${icon('chevron-right')}`,
          'row',
        );
      })
      .join('');
  }
  function view(id) {
    const c = byId('customers', id);
    const sites = db.clients.filter((s) => s.customerId === id);
    const jobs = db.jobs.filter((j) => sites.some((s) => s.id === j.clientId));
    show(
      c.name,
      `<div class="site"><b>${esc(c.contact || 'Compte client')}</b>
   <p>${join(c.phone, c.email)}</p><p>${esc(fullAddress(c))}</p>
   ${btn('edit:customers:' + id, 'Modifier le client', 'pencil', 'btn slim')}</div>
   <div class="panelHead"><h3>${many(sites.length, 'site')}</h3>${btn('new-site:' + id, 'Ajouter un site', 'plus', 'link')}</div>
   ${sites.map((s) => entry('clients', s)).join('') || empty('Aucun site enregistré')}
   ${panelHead('Interventions à venir')}${
     jobs
       .filter((j) => j.status !== 'done' && j.date >= now())
       .slice(0, 6)
       .map((j) => jobRow(j, true))
       .join('') || '<p>Aucune visite à venir.</p>'
   }
   `,
      null,
      'wide',
    );
  }
  function fields(o) {
    return (
      field('name', 'Nom du client', o.name, 'text', 'required', true) +
      (can('voir_coordonnees_client')
        ? field('contact', 'Contact principal', o.contact) +
          field('phone', 'Téléphone', o.phone, 'tel') +
          field('email', 'E-mail du client', o.email, 'email', '', true)
        : '') +
      field('address', 'Adresse de facturation', o.address, 'text', '', true) +
      field('zip', 'Code postal', o.zip) +
      field('city', 'Ville', o.city)
    );
  }
  function parent(o) {
    const choices = db.customers.map((c) => option(c.id, c.name, o.customerId)).join('');
    const newLabel = o.id ? '' : '<option value="">Créer un nouveau client</option>';
    return `<label class="field span"><span>Client titulaire</span><select name="customerId" ${o.id ? 'required' : ''}>${newLabel}${choices}</select></label>
  ${!o.id ? `<div class="span" id="newCustomer" ${o.customerId ? 'hidden' : ''}>${field('customerName', 'Raison sociale ou nom du client', '', 'text', 'placeholder="Nom du site si le champ reste vide"')}</div>` : ''}`;
  }
  function notice(o) {
    if (!admin) return '';
    if (!db.hosted && !db.licence?.options.includes('envoi_auto') && !o.autoReport) return '';
    return `<div class="span auto-site">${check('autoReport', 'Envoyer le PDF automatiquement après clôture', o.autoReport)}
  <small>${db.automaticReports ? 'Le rapport et les photos partiront à l’adresse du site. Vérifiez le destinataire avant d’activer cette option.' : 'Service suspendu. Vérifiez l’option d’envoi et le relais SMTP.'}</small></div>`;
  }
  function badge(c) {
    if (!can('creer_modifier_sites_clients')) return '';
    const a = byId('customers', c.customerId);
    return a
      ? `<div class="site-parent">${act('account:' + a.id, icon('building-2') + ' ' + esc(a.name) + ' ' + icon('chevron-right', 14), 'link')}${btn('new-site:' + a.id, 'Ajouter un site', 'plus', 'link')}</div>`
      : '';
  }
  return { list, view, fields, parent, notice, badge };
})();
