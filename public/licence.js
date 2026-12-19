// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Le navigateur transmet seulement l’enveloppe signée. Le serveur détermine les droits.
const Licence = (() => {
  const available = () => admin && db.licence;
  const settingsLink = () =>
    available() ? btn('licence:open', 'Licence', 'file-check-2', 'btn licence-settings') : '';
  function usage(lic) {
    return many(lic.active, 'technicien actif', 'techniciens actifs') + ' · sans plafond';
  }
  function quota() {
    const lic = available();
    return lic
      ? `<div class="licence-quota">${icon('hard-hat', 19)}<span><b>${esc(usage(lic))}</b><small>Le nombre de techniciens est libre.</small></span></div>`
      : '';
  }
  function warning(lic) {
    switch (lic.state) {
      case 'active':
        if (!lic.warning) return '';
        if (lic.days === 0) return 'La licence Terrain Pro expire aujourd’hui';
        if (lic.days === 1) return 'La licence Terrain Pro expire demain';
        return `La licence Terrain Pro expire dans ${lic.days} jours`;
      case 'expired':
        return 'La licence Terrain Pro a expiré';
      case 'invalid':
        return 'La licence Terrain Pro est invalide';
      case 'missing_key':
        return 'Vérification de la licence Terrain Pro impossible';
      default:
        return '';
    }
  }
  function dashboard() {
    const lic = available();
    const text = lic && warning(lic);
    if (!text) return '';
    return `<section class="panel licence-alert">
      <span class="tile amber">${icon('file-clock', 20)}</span>
      <div><h2>${esc(text)}</h2>
      <p>${lic.state === 'active' ? `Valable jusqu’au ${format(lic.expires)} inclus. Importez un renouvellement pour conserver les options Pro.` : 'Terrain Libre reste accessible. Les comptes existants et les données sont conservés.'}</p></div>
      ${btn('licence:open', 'Voir la licence', 'arrow-right')}</section>`;
  }
  function status(lic) {
    const active = lic.state === 'active';
    const title = active ? 'Terrain Pro' : 'Terrain Libre';
    const text = warning(lic);
    const state = {
      active: text ? 'À renouveler' : 'Active',
      expired: 'Expirée',
      invalid: 'Invalide',
      missing_key: 'Clé manquante',
      free: 'Édition libre',
    };
    return `<section class="licence-state">
      <div><h3>${title}</h3>${badge(state[lic.state], text ? 'amber' : active ? 'green' : 'blue')}</div>
      ${text ? `<p class="licence-warning">${icon('clock-alert', 16)} ${esc(text)}</p>` : ''}
      <dl>
        <div><dt>Entreprise</dt><dd>${esc(lic.company || db.company)}</dd></div>
        ${lic.id ? `<div><dt>Identifiant</dt><dd>${esc(lic.id)}</dd></div>` : ''}
        ${lic.expires ? `<div><dt>Fin de validité</dt><dd>${format(lic.expires)} inclus</dd></div>` : ''}
        <div><dt>Équipe</dt><dd>1 responsable · ${esc(usage(lic))}</dd></div>
      </dl>
      </section>`;
  }
  function options(lic) {
    const europe = lic.options.includes('cartographie_europe');
    return `<section class="licence-options"><h3>Services hébergés</h3>
   <div><span>Cartographie Europe</span>${badge(europe ? 'Incluse' : 'Non incluse', europe ? 'green' : 'blue')}</div>
   <p>Le service européen de l’éditeur est en préparation. L’envoi automatique et tous les comptes techniciens sont inclus dans Terrain Libre.</p></section>`;
  }
  function importer(lic) {
    return lic.keyReady
      ? `<form id="licence-import">
        <h3>${lic.state === 'active' ? 'Renouveler ou remplacer la licence' : 'Importer une licence'}</h3>
        <p>Le serveur Terrain vérifie la signature localement, sans contacter le portail. Utilisez le fichier remis pour votre entreprise.</p>
        <label class="field"><span>Fichier JSON · 8 Kio maximum</span>
        <input type="file" name="file" accept=".json,application/json" required></label>
        ${errorBox}
        <div class="actions">${submit('Importer la licence', 'file-check-2')}</div>
      </form>`
      : `<div class="licence-key"><h3>Import de licence indisponible</h3>
        <p>Cette version ne contient pas encore la clé publique d’ElectroniSafe. La vérification sera disponible avec une mise à jour de l’éditeur.</p>
        <small>Vous pouvez continuer à utiliser Terrain Libre.</small></div>`;
  }
  function readEnvelope(file) {
    if (!file?.size || file.size > 8192 || !/\.json$/i.test(file.name))
      throw Error('Choisissez un fichier .json non vide de 8 Kio maximum.');
    return file.text().then((text) => {
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        throw Error('Le fichier sélectionné ne contient pas de JSON lisible.');
      }
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).length !== 2 ||
        !['payload', 'signature'].every(
          (k) =>
            Object.prototype.hasOwnProperty.call(value, k) &&
            typeof value[k] === 'string' &&
            /^[a-zA-Z0-9_-]+$/.test(value[k]),
        )
      )
        throw Error('Fichier de licence non reconnu. Utilisez le fichier JSON signé fourni par l’éditeur.');
      return { payload: value.payload, signature: value.signature };
    });
  }
  async function save(source, operation, body) {
    const back = modalBack;
    const panel = source.closest('#licence-panel');
    if (!panel || panel.dataset.busy) return;
    panel.dataset.busy = 'true';
    try {
      await request('licence/' + operation, body);
      try {
        await load();
      } catch {
        if (source.isConnected) hide();
        toast('Action enregistrée. Actualisez la page pour voir votre licence.');
        return;
      }
    } finally {
      delete panel.dataset.busy;
    }
    const current = source.isConnected;
    render();
    if (current) open(back);
    toast(operation === 'remove' ? 'Retour à Terrain Libre' : 'Licence importée');
  }
  function open(back) {
    const lic = available();
    if (!lic) return;
    const canRemove = lic.state !== 'free';
    show(
      'Licence',
      `<div id="licence-panel">
      ${status(lic)}${options(lic)}${importer(lic)}
      ${
        canRemove
          ? `<div class="licence-remove">${btn('licence:remove', 'Retirer la licence', 'trash-2', 'link')}
        <small>Au retour à Terrain Libre, les comptes existants, les données et les exports restent disponibles.</small></div>`
          : ''
      }
      </div>`,
      back,
      'wide',
    );
    const form = $('#licence-import');
    if (!form) return;
    form.elements.file.onchange = () => {
      form.querySelector('.error').textContent = '';
    };
    onSubmit(form, async ({ file }) => {
      const envelope = await readEnvelope(file);
      if (!form.isConnected) return;
      if (canRemove && !confirm('Remplacer la licence actuelle si le nouveau fichier est validé ?')) return;
      await save(form, 'import', envelope);
    });
  }
  async function action(key) {
    const lic = available();
    if (!lic) return;
    if (key === 'open') return open(modal.open ? settings : null);
    const panel = $('#licence-panel');
    if (key === 'remove' && panel && !panel.dataset.busy && lic.state !== 'free') {
      if (
        !confirm(
          'Retirer la licence et revenir à Terrain Libre ? Les options Pro seront désactivées. Tous les comptes existants et les données seront conservés.',
        )
      )
        return;
      await save(panel, 'remove', {});
    }
  }
  return { settings: settingsLink, dashboard, quota, action };
})();
