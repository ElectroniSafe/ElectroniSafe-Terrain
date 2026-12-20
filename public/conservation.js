// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Le serveur fournit les échéances et vérifie à nouveau les protections avant chaque effacement.
const Conservation = (() => {
  const categories = {
    site: [
      'Site inactif',
      'building-2',
      'La fiche du site et le matériel associé seront retirés. Le client sera également retiré si ce site était le dernier. Les archives comptables encore à conserver resteront disponibles.',
    ],
    customer: [
      'Client sans site',
      'users',
      'La fiche de ce client sans site sera retirée. Les archives comptables encore à conserver resteront disponibles.',
    ],
    photos: [
      'Photos d’intervention',
      'image',
      'Les photos du rapport seront remplacées par une mention datée. Le rapport et sa signature seront conservés jusqu’à leur propre échéance.',
    ],
    report: [
      'Rapport et signature',
      'file-text',
      'Le rapport, sa signature éventuelle et les photos encore jointes seront effacés.',
    ],
    invoice: [
      'Facture',
      'file-check-2',
      'La facture, son éventuel avoir, leurs PDF et les règlements seront effacés.',
    ],
    contract: ['Contrat', 'file-check-2', 'Ce contrat et ses informations de facturation seront effacés.'],
  };
  const reasons = {
    litige: 'Litige en cours',
    obligation: 'Obligation de conservation',
    suivi: 'Suivi du dossier',
    correction: 'Correction à effectuer',
  };
  const refusalReasons = {
    manuel: 'Gestion manuelle',
    verification: 'Vérification des durées en cours',
    obligation: 'Obligation de conservation',
  };
  const months = [
    'Janvier',
    'Février',
    'Mars',
    'Avril',
    'Mai',
    'Juin',
    'Juillet',
    'Août',
    'Septembre',
    'Octobre',
    'Novembre',
    'Décembre',
  ];
  const available = () => admin && db.retention;
  const today = () => db.retention.today || now();
  const held = (item) => item.heldUntil > today();
  const token = (item) => item.type + '.' + item.id;
  const canErase = (item) =>
    item.canEraseNow === true &&
    !held(item) &&
    !item.linkedReports &&
    !(item.minDay > today()) &&
    (!['report', 'contract', 'invoice'].includes(item.type) || !!item.minDay);
  const caption = (item) => categories[item.type][0];
  const deadline = (item) => (held(item) ? item.heldUntil : item.day);
  const later = (item) => held(item) && !item.canRenew;
  const due = () =>
    [...db.retention.due].sort(
      (a, b) =>
        Number(later(a)) - Number(later(b)) ||
        deadline(a).localeCompare(deadline(b)) ||
        a.label.localeCompare(b.label, 'fr'),
    );
  const settingsLink = () =>
    available() ? btn('retention:policy', 'Durées de conservation', 'calendar-clock') : '';

  function banner() {
    if (available()?.needsDecision !== true) return '';
    return `<section class="retention-banner" aria-labelledby="retention-title">
      <div>
        <h2 id="retention-title">Effacement automatique désactivé : vos données sont conservées sans limite</h2>
        <p>Après activation, vous disposez de 30 jours avant tout effacement automatique.</p>
      </div>
      <div class="retention-choices">
        ${btn('retention:settings', 'Paramètres', 'settings-2', 'link')}
        ${btn('retention:activate', 'Activer', 'check', 'btn primary')}
        ${btn('retention:refuse', 'Refuser')}
      </div></section>`;
  }
  function decide(activate) {
    const notice = $('.retention-banner');
    if (!notice || available()?.needsDecision !== true) return;
    if (activate) {
      if (
        !confirm(
          'Activer l’effacement automatique avec les durées actuelles ?\n\nAucun élément ne sera effacé aujourd’hui. Vous disposez de 30 jours pour vérifier les échéances et garder les pièces nécessaires. Les effacements seront ensuite définitifs.',
        )
      )
        return;
      return save(notice, 'activate', {}, 'Effacement automatique activé avec un préavis de 30 jours.');
    }
    show(
      'Refuser l’activation',
      `<form id="retention-refusal">
      <p>L’effacement restera manuel. Vous pourrez l’activer plus tard dans les paramètres de conservation.</p>
      ${select(
        'reason',
        'Motif du refus',
        option('', 'Choisir un motif…') +
          Object.entries(refusalReasons)
            .map(([key, title]) => option(key, title))
            .join(''),
      )}
      <p>Le motif choisi sera inscrit dans le journal des actions.</p>
      ${errorBox}
      <div class="actions">${btn('close', 'Annuler')}${submit('Confirmer le refus')}</div></form>`,
    );
    const form = $('#retention-refusal');
    onSubmit(form, async ({ reason }) => {
      if (!Object.prototype.hasOwnProperty.call(refusalReasons, reason))
        throw Error('Sélectionnez un motif de refus.');
      await save(form, 'refuse', { reason }, 'Refus enregistré. L’effacement reste manuel.');
    });
  }

  function context(item) {
    const ref = ['report', 'photos'].includes(item.type)
      ? ' · Réf. ' + item.id.slice(0, 8).toUpperCase()
      : '';
    return `<span class="tile ${held(item) ? 'blue' : item.day <= today() ? 'amber' : 'violet'}">${icon(categories[item.type][1])}</span>
      <span class="info"><b>${esc(item.label)}</b><small>${esc(caption(item) + ref)}</small></span>`;
  }
  function entry(item) {
    const key = token(item);
    const date = held(item)
      ? 'Réexamen le ' + format(item.heldUntil)
      : item.day === today()
        ? 'Échéance aujourd’hui'
        : 'Échéance le ' + format(item.day);
    const why = held(item)
      ? reasons[item.reason] || 'Conservation prolongée'
      : item.minDay > today()
        ? 'À conserver au moins jusqu’au ' + format(item.minDay)
        : item.linkedReports
          ? 'Effacement après les rapports associés'
          : !canErase(item)
            ? 'Effacement indisponible'
            : item.day < today()
              ? 'Échéance dépassée'
              : '';
    return `<li class="retention-item">${context(item)}
      <span class="retention-date">${esc(date)}${why ? `<small>${esc(why)}</small>` : ''}</span>
      ${
        later(item)
          ? badge('Reporté', 'blue')
          : `<span class="retention-actions">
        ${btn('retention:keep:' + key, held(item) ? 'Garder un an de plus' : 'Garder', 'calendar-plus', 'btn')}
        ${canErase(item) ? btn('retention:erase:' + key, 'Effacer maintenant', 'trash-2', 'btn retention-danger') : ''}</span>`
      }</li>`;
  }
  function mode() {
    return db.retention.policy.automatic
      ? 'Effacement automatique activé'
      : 'Effacement automatique désactivé';
  }
  function dashboard() {
    if (!available()) return '';
    const all = due(),
      pending = all.filter((item) => !later(item)),
      saved = all.length - pending.length;
    const renew = pending.filter(held).length;
    return `<section class="panel retention-panel">
      <div class="panelHead"><h2>À effacer dans les 30 jours <span class="counter${pending.length ? ' orange' : ''}">${pending.length}</span></h2>
      ${btn('retention:policy', 'Durées de conservation', 'settings-2', 'link')}</div>
      <p class="retention-mode">${mode()}.${pending.length ? '' : ' Aucun élément à effacer.'}${renew ? ' ' + many(renew, 'report à réexaminer', 'reports à réexaminer') + '.' : ''}</p>
      ${pending.length ? `<ul class="retention-list">${pending.slice(0, 4).map(entry).join('')}</ul>` : ''}
      ${
        all.length
          ? `<div class="retention-footer"><small>${saved ? many(saved, 'échéance reportée', 'échéances reportées') : ''}</small>
      ${btn('retention:list', 'Voir toutes les échéances', 'arrow-right', 'link')}</div>`
          : ''
      }</section>`;
  }
  function list(query = '', type = '') {
    if (!available()) return;
    const all = due();
    show(
      'Échéances de conservation',
      `<div class="retention-modal">
      <p>${mode()}. Un report protège uniquement l’élément choisi. Pour un litige, gardez aussi les documents et photos concernés.</p>
      <div class="toolbar">
      <label class="find">${icon('search')}<input type="search" value="${esc(query)}" aria-label="Rechercher une échéance" placeholder="Rechercher…"></label>
      <select aria-label="Filtrer les échéances">${
        option('', 'Tous les éléments', type) +
        option('held', 'Reports', type) +
        Object.entries(categories)
          .map(([k, [title]]) => option(k, title, type))
          .join('')
      }</select>
      </div>
      <small role="status"></small><ul class="retention-list"></ul></div>`,
      null,
      'wide',
    );
    const box = $('.retention-modal');
    const search = box.querySelector('input'),
      filter = box.querySelector('select');
    const update = () => {
      const rows = all.filter(
        (item) =>
          (!filter.value || (filter.value === 'held' ? held(item) : item.type === filter.value)) &&
          findText(item.label + ' ' + caption(item), search.value),
      );
      box.querySelector('[role=status]').textContent = rows.length
        ? many(rows.length, 'élément')
        : 'Aucun élément correspondant.';
      box.querySelector('ul').innerHTML = rows.map(entry).join('');
    };
    search.oninput = filter.onchange = update;
    update();
  }

  async function save(source, route, body, message, back) {
    await request('retention/' + route, body);
    try {
      await load();
    } catch {
      if (modal.contains(source)) hide();
      toast('Action enregistrée. Actualisez la page pour voir les échéances.');
      return;
    }
    const current = modal.contains(source);
    if (current) hide();
    render();
    if (current && back) back();
    toast(message);
  }
  function review(item, erase) {
    if (!item || later(item) || (erase && !canErase(item)))
      throw Error('Cet élément est protégé ou son échéance a changé. Actualisez la page.');
    const origin = $('.retention-modal');
    const query = origin?.querySelector('input').value,
      filter = origin?.querySelector('select').value;
    const back = origin ? () => list(query, filter) : null;
    const operation = erase
      ? `<p>${esc(categories[item.type][2])}</p>
      <p class="retention-warning">${icon('clock-alert')} <span>Cette opération est définitive. Vérifiez que vous n’avez plus besoin de conserver cet élément.</span></p>`
      : `<p>Le réexamen sera reporté d’un an. Le motif sera inscrit dans le journal des actions.</p>
      ${select(
        'reason',
        'Motif',
        option('', 'Choisir un motif…') +
          Object.entries(reasons)
            .map(([k, v]) => option(k, v))
            .join(''),
      )}
      <p>Ce report concerne uniquement cet élément. Gardez séparément les autres pièces utiles, y compris les photos.</p>`;
    show(
      erase ? 'Confirmer l’effacement' : 'Garder un an',
      `<form id="retention-decision">
      <div class="retention-record">${context(item)}</div>
      <p>${held(item) ? 'Réexamen prévu le ' : 'Échéance le '}${format(deadline(item))}</p>
      ${operation}${errorBox}
      <div class="actions">${btn('close', 'Annuler')}${erase ? `<button class="btn retention-danger" type="submit">${icon('trash-2')} Effacer définitivement</button>` : submit('Garder un an', 'calendar-plus')}</div></form>`,
      back,
    );
    const form = $('#retention-decision');
    onSubmit(form, async ({ reason }) => {
      const { id, type, day } = item;
      if (erase) await save(form, 'erase', { id, type, day }, 'Effacement effectué', back);
      else {
        if (!Object.prototype.hasOwnProperty.call(reasons, reason))
          throw Error('Sélectionnez le motif de conservation.');
        await save(form, 'keep', { id, type, reason }, 'Réexamen reporté d’un an', back);
      }
    });
  }
  function open() {
    if (!available()) return;
    const policy = db.retention.policy;
    const value = (key, title, max = 600, min = 1) =>
      field(
        key,
        title,
        policy[key],
        'number',
        `required inputmode="numeric" min="${min}" max="${max}" step="1"`,
      );
    show(
      'Durées de conservation',
      `<form id="retention-policy">
      <div class="grid">
      ${value('clientMonths', 'Inactivité du client ou site (mois)')}
      ${value('photoMonths', 'Photos après clôture (mois)')}
      </div>
      <p>Le délai d’inactivité court à partir de la dernière activité, sans contrat actif ni intervention prévue. Les photos effacées laissent une mention datée sur le rapport.</p>
      <div class="grid">
      ${value('reportYears', 'Rapports et facturation (ans)', 100, 10)}
      ${select('yearEndMonth', 'Mois de clôture comptable', months.map((label, i) => option(i + 1, label, policy.yearEndMonth || 12)).join(''))}
      </div>
      <p>Terrain impose au moins dix ans à compter de la fin du mois de clôture de l’exercice. La signature suit le rapport. Le retrait d’un site préserve les archives comptables encore requises.</p>
      <div class="grid">
      ${value('serviceYears', 'Pointages des intervenants (ans)', 10, 1)}
      </div>
      <p>Départs, pauses et retours de Service et missions, comptés depuis le jour pointé. Ils sont effacés chaque jour à échéance, même sans effacement automatique des documents. Retenez la durée la plus courte compatible avec vos obligations de décompte du temps de travail.</p>
      <div class="retention-auto">
      ${check('automatic', 'Activer l’effacement automatique', policy.automatic)}
      <small>À l’activation, vous disposez de 30 jours pour examiner les échéances sur le tableau de bord. Ensuite, les éléments arrivés à échéance seront effacés chaque jour, sauf ceux que vous avez choisi de garder.</small>
      </div>${errorBox}
      <div class="actions">${btn('close', 'Annuler')}${submit('Enregistrer', 'save')}</div></form>`,
      modal.open ? settings : null,
      'wide',
    );
    const form = $('#retention-policy');
    onSubmit(form, async (data) => {
      const body = { automatic: form.elements.automatic.checked };
      for (const key of ['clientMonths', 'photoMonths', 'reportYears', 'yearEndMonth', 'serviceYears'])
        body[key] = Number(data[key]);
      const earlier =
        body.clientMonths < policy.clientMonths ||
        body.photoMonths < policy.photoMonths ||
        body.reportYears < policy.reportYears ||
        body.yearEndMonth !== policy.yearEndMonth;
      if (
        body.serviceYears < policy.serviceYears &&
        !confirm(
          'Les pointages plus anciens que la nouvelle durée seront effacés définitivement dès la prochaine vérification quotidienne. Continuer ?',
        )
      )
        return;
      if (body.automatic && (!policy.automatic || earlier)) {
        const prompt = policy.automatic
          ? 'Ces réglages peuvent avancer certaines échéances. Continuer avec l’effacement automatique ?'
          : 'Activer l’effacement automatique ?';
        if (
          !confirm(
            prompt +
              '\n\nLes suppressions sont définitives. Vérifiez les échéances et gardez les pièces encore nécessaires.',
          )
        )
          return;
      }
      await save(form, 'policy', body, 'Durées de conservation enregistrées');
    });
  }
  function action(key, id) {
    if (!available()) return;
    if (key === 'policy' || key === 'settings') return open();
    if (key === 'activate' || key === 'refuse') return decide(key === 'activate');
    if (key === 'list') return list();
    if (key === 'erase' || key === 'keep')
      return review(
        db.retention.due.find((item) => token(item) === id),
        key === 'erase',
      );
  }
  return { settings: settingsLink, banner, dashboard, open, action };
})();
