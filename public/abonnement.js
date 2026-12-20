// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Abonnement de l'espace hébergé : le paiement se fait sur la page sécurisée du prestataire,
// ouverte par le portail de l'hébergeur. Terrain ne voit jamais de carte ni de clé de paiement.
const Abonnement = (() => {
  const available = () => admin && db.billing;
  const euros = (n) =>
    n.toLocaleString(
      'fr-FR',
      Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    ) + ' € HT';
  let info = null;
  const settings = () =>
    available() ? btn('abonnement:open', 'Abonnement et paiement', 'file-check-2', 'btn') : '';

  const DUREES = { mois: { mois_payes: 1, mois: 1, libelle: 'mensuel' } };
  const durees = () => info.durees || DUREES;
  function total(code, places, duree = 'mois') {
    const f = info.grille[code];
    return (f.prix_ht + places * info.place_ht) * durees()[duree].mois_payes;
  }
  // Libellé déduit des durées envoyées par le portail : aucune remise écrite en dur.
  function libelleDuree(code, d) {
    if (code === 'mois') return 'Mensuel, sans engagement';
    if (!Number.isInteger(d.mois) || !Number.isInteger(d.mois_payes) || d.mois < 1)
      return esc(d.libelle || code);
    const ans = d.mois / 12;
    const offerts = d.mois - d.mois_payes;
    return (
      (Number.isInteger(ans) ? ans + (ans > 1 ? ' ans' : ' an') : d.mois + ' mois') +
      (offerts > 0 ? ', ' + offerts + ' mois offerts' : '')
    );
  }
  const periode = (duree) => (duree === 'mois' ? 'par mois' : duree === 'an' ? 'pour 1 an' : 'pour 2 ans');
  function status(a) {
    if (!a) {
      const fin = info.essai_fin && new Date(info.essai_fin * 1000);
      return `<p>Aucun abonnement en cours.${fin && fin > new Date() ? ` Votre essai gratuit court jusqu’au ${fin.toLocaleDateString('fr-FR')} : le premier prélèvement aura lieu à cette date.` : ''}</p>`;
    }
    const label = db.plan?.label || a.formule;
    const etat =
      a.etat === 'impayee'
        ? '<p class="plan-alert">Le dernier prélèvement a été refusé. Mettez à jour votre carte dans « Factures et carte ».</p>'
        : '';
    const fin = a.echeance ? new Date(a.echeance).toLocaleDateString('fr-FR') : '';
    const arret = a.resiliation
      ? `<p class="plan-alert">Arrêt prévu${fin ? ' le ' + fin : ''}. Vos données restent exportables.</p>`
      : '';
    const encours =
      a.application && a.application !== 'fait'
        ? '<p class="plan-hint">Changement payé, mise en place sur votre espace en cours.</p>'
        : '';
    const duree = a.duree && a.duree !== 'mois' ? ' · ' + esc(durees()[a.duree]?.libelle || a.duree) : '';
    return `<p><b>Abonnement actif</b> · formule ${esc(label)}${duree}${a.places_sup ? ' + ' + a.places_sup + ' place' + (a.places_sup > 1 ? 's' : '') : ''}${fin && !a.resiliation ? ' · prochain prélèvement le ' + fin : ''}</p>${etat}${arret}${encours}`;
  }
  function form() {
    const cur = db.plan || { code: 'equipe', extra: 0 };
    const a = info.abonnement;
    const options = Object.entries(info.grille)
      .map(
        ([code, f]) =>
          `<option value="${code}"${code === (a?.formule || cur.code) ? ' selected' : ''}>${esc(code === 'equipe' ? 'Équipe' : code[0].toUpperCase() + code.slice(1))} · ${f.places} place${f.places > 1 ? 's' : ''} · ${euros(f.prix_ht)} par mois</option>`,
      )
      .join('');
    const places = a ? a.places_sup : cur.extra;
    const actuelle = a?.duree || 'mois';
    const choix = Object.entries(durees())
      .map(
        ([code, d]) =>
          `<option value="${code}"${code === actuelle ? ' selected' : ''}>${libelleDuree(code, d)}</option>`,
      )
      .join('');
    return `<form id="abonnement-form"><label>Formule<select name="formule">${options}</select></label>
      <label>Durée<select name="duree">${choix}</select></label>
      <label>Utilisateurs supplémentaires (${euros(info.place_ht)} par mois chacun)<input name="places" type="number" min="0" max="50" step="1" value="${places}"></label>
      <p class="plan-detail" id="abonnement-total"></p>
      ${btn('abonnement:payer', a ? 'Changer de formule' : 'S’abonner', 'file-check-2', 'btn primary')}</form>
      <p class="plan-detail">${a ? 'Une hausse est facturée tout de suite au prorata de la période ; une baisse donne un avoir sur les factures suivantes, sans remboursement. Aucune donnée n’est modifiée.' : 'Paiement par carte sur la page sécurisée du prestataire. Mensuel sans engagement ; 1 an et 2 ans payés d’avance, non remboursables, renouvelés pour la même durée sauf arrêt avant l’échéance.'} TVA ${info.tva} % en sus. <a href="https://terrain.electronisafe.cloud/cgv.html" target="_blank" rel="noopener">Conditions générales de vente</a>.</p>`;
  }
  function refreshTotal() {
    const f = $('#abonnement-form');
    if (!f) return;
    const places = Math.max(0, Math.min(50, Number(f.elements.places.value) || 0));
    const duree = f.elements.duree.value;
    const t = total(f.elements.formule.value, places, duree);
    const parMois = duree === 'mois' ? '' : ` (soit ${euros(t / durees()[duree].mois)} par mois)`;
    $('#abonnement-total').textContent = `Total : ${euros(t)} ${periode(duree)}${parMois}`;
  }
  async function open() {
    info = await request('abonnement', undefined);
    if (info.vente === 'fermee') {
      show(
        'Abonnement et paiement',
        '<p>Le paiement en ligne n’est pas encore ouvert pour votre espace. Contactez ElectroniSafe pour changer de formule.</p>',
      );
      return;
    }
    const a = info.abonnement;
    show(
      'Abonnement et paiement',
      `${info.vente === 'test' ? '<p class="plan-alert">Mode d’essai du paiement : aucune carte réelle n’est débitée.</p>' : ''}${status(a)}${form()}
      ${a ? `<h3>Facturation</h3>${btn('abonnement:factures', 'Factures et carte', 'file-text', 'btn')} ${a.resiliation ? btn('abonnement:reprise', 'Garder mon abonnement', 'file-check-2', 'btn') : btn('abonnement:arret', 'Arrêter l’abonnement', 'x', 'btn')}` : ''}`,
    );
    $('#abonnement-form').addEventListener('input', refreshTotal);
    $('#abonnement-form').addEventListener('submit', (e) => e.preventDefault());
    refreshTotal();
  }
  async function action(k) {
    if (!available()) return;
    if (k === 'open') return open();
    if (k === 'payer') {
      const f = $('#abonnement-form');
      const body = {
        formule: f.elements.formule.value,
        places: Number(f.elements.places.value) || 0,
        duree: f.elements.duree.value,
      };
      const r = await request('abonnement/paiement', body);
      if (r.url) return void (location.href = r.url);
      toast(r.attente ? 'Paiement du changement en attente de validation.' : 'Formule changée.');
      await load();
      return open();
    }
    if (k === 'factures') {
      const r = await request('abonnement/factures', {});
      return void (location.href = r.url);
    }
    if (k === 'arret') {
      if (!confirm('Arrêter l’abonnement à la fin de la période payée ? Vos données restent exportables.'))
        return;
      await request('abonnement/resiliation', {});
      toast('Arrêt programmé à la fin de la période payée.');
      return open();
    }
    if (k === 'reprise') {
      await request('abonnement/reprise', {});
      toast('Abonnement conservé.');
      return open();
    }
  }
  return { settings, action };
})();
