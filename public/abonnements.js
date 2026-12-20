// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Abonnements = (() => {
  const status = {
    duplicate: ['ICCID en double', 'red'],
    missing: ['À renseigner', 'amber'],
    ended: ['Suivi arrêté', ''],
    link: ['Rattachement à confirmer', 'amber'],
    detached: ['Carte retirée', 'red'],
    expired: ['Échéance dépassée', 'red'],
    renew: ['Reconduction à reporter', 'amber'],
    soon: ['Échéance proche', 'amber'],
    future: ['Activation prévue', 'blue'],
    active: ['En service', 'green'],
  };
  const actions = {
    creation: 'Création',
    modification: 'Modification',
    retrait: 'Carte retirée',
    rattachement: 'Carte rattachée',
    automatique: 'Reconduction automatique',
    manuel: 'Renouvellement manuel',
    arret: 'Arrêt du suivi',
  };
  const concern = (r) => ['detached', 'link', 'duplicate', 'expired', 'renew', 'soon'].includes(r.alert);
  const price = (cents) => (cents == null ? 'Non renseigné' : money(cents / 100));
  const identity = (r) =>
    join(r.site, r.device, r.model, r.location, `${r.slot === 'sim' ? 'SIM 1' : 'SIM 2'} •••• ${r.last4}`);
  const amounts = (p) => `Achat HT ${price(p.cost)} · Refacturation HT ${price(p.rebill)} par mois`;
  const button = (cmd, title, primary = false) =>
    `<button type="button" class="btn slim ${primary ? 'primary' : ''}" data-sim-command="${cmd}">${esc(title)}</button>`;
  function form(row) {
    const p = row.plan || {};
    const amount = (key, label) =>
      field(
        key,
        label,
        p[key] == null ? '' : p[key] / 100,
        'number',
        'min="0" max="1000000" step="0.01" inputmode="decimal"',
      );
    return `<h3>${identity(row)}</h3>
   <form id="sim-plan"><div class="grid">
   ${field('operator', 'Opérateur', p.operator, 'text', 'required maxlength="100"')}
   ${field('phone', 'Ligne téléphonique', p.phone, 'tel', 'maxlength="36" autocomplete="off"')}
   ${field('start', 'Activation', p.start, 'date', 'required')}
   ${field('due', 'Échéance incluse', p.due, 'date', 'required')}
   ${field('months', 'Durée de renouvellement (mois)', p.months ?? 12, 'number', 'required min="1" max="120" step="1"')}
   ${field('notice', 'Alerte avant échéance (jours)', p.notice ?? 30, 'number', 'required min="0" max="180" step="1"')}
   ${amount('cost', 'Achat mensuel HT (€)')}${amount('rebill', 'Refacturation mensuelle HT (€)')}</div>
   ${check('auto', 'Reconduction automatique dans Terrain', p.auto)}
   <p>À l’ouverture de cette page, Terrain reporte les échéances dépassées des lignes reconduites. Vérifiez le contrat opérateur. Aucune commande ni facture ne sera envoyée.</p>
   ${row.detachedAt ? check('relink', 'Rattacher cet abonnement à la carte retrouvée sur ce site') : ''}
   ${p.ended ? check('reactivate', 'Réactiver le suivi de cette ligne') : ''}
   <div class="actions">${button('back', 'Annuler')}<button class="btn primary" type="submit">Enregistrer l’abonnement</button></div></form>`;
  }
  function card(row, i) {
    const p = row.plan;
    const writable = !db.suspended && !row.conflict;
    return `<article data-sim-row="${i}">
   <div class="panelHead"><h3>${identity(row)}</h3>${badge(...status[row.alert])}</div>
   ${row.conflict ? '<p>Ce numéro de carte est présent sur plusieurs appareils. Corrigez la fiche du matériel.</p>' : ''}
   ${
     p
       ? `<p>${join(p.operator, p.phone, 'Activation ' + format(p.start), 'Échéance ' + format(p.due), p.auto ? 'Reconduction automatique' : '', p.ended ? 'Arrêt le ' + format(p.ended) : '')}</p>
    <p>${esc(amounts(p))}</p>`
       : ''
   }
   ${row.detachedAt ? `<p>Carte retirée le ${esc(new Date(row.detachedAt).toLocaleDateString('fr-FR'))}. Vérifiez la facturation auprès de l’opérateur.</p>` : ''}
   <div class="actions">
   ${p ? button('history', 'Historique') : ''}
   ${p && writable ? button('clear', 'Effacer') : ''}
   ${p && writable && !p.ended ? button('end', 'Arrêter le suivi') : ''}
   ${p && writable && !p.ended && !row.detachedAt ? button('renew', 'Renouveler') : ''}
   ${writable && row.linked ? button('edit', !p ? 'Ajouter l’abonnement' : p.ended ? 'Réactiver' : row.detachedAt ? 'Rattacher' : 'Modifier', true) : ''}
   </div></article>`;
  }
  function open() {
    if (!admin) return;
    show('Abonnements SIM', '<div id="sim-root"></div>', null, 'wide');
    const root = $('#sim-root');
    let rows = [],
      term = '',
      filter = 'all',
      current,
      busy = false;
    const active = () => root.isConnected && admin;
    const paint = (html) => {
      root.innerHTML = `<p class="error" role="alert"></p>${html}`;
    };
    const overview = () => {
      current = null;
      editing = false;
      const watch = rows.filter(concern).length;
      const missing = rows.filter((r) => !r.plan).length;
      paint(`<p>${badge(`${watch} à vérifier`, watch ? 'amber' : 'green')} ${badge(`${missing} à renseigner`, 'blue')}</p>
    <p>Renseignez le numéro imprimé sur chaque carte dans la fiche d’équipement. Le retrait d’une SIM ne résilie pas son forfait.</p>
    ${
      rows.length
        ? `<div class="grid">
     ${field('search', 'Site, appareil, opérateur, ligne ou fin d’ICCID', term, 'search')}
     ${select(
       'scope',
       'Afficher',
       [
         ['all', 'Toutes les cartes'],
         ['alert', 'À vérifier'],
         ['missing', 'À renseigner'],
         ['auto', 'Reconduction automatique'],
         ['ended', 'Suivi arrêté'],
       ]
         .map(([key, title]) => option(key, title, filter))
         .join(''),
     )}
    </div><div id="sim-list"></div>`
        : '<p>Aucune SIM dans le parc.</p>'
    }
   `);
      if (!rows.length) return;
      function draw() {
        const html = rows
          .map((r, i) => {
            if (
              (filter === 'alert' && !concern(r)) ||
              (filter === 'missing' && r.plan) ||
              (filter === 'auto' && !r.plan?.auto) ||
              (filter === 'ended' && !r.plan?.ended)
            )
              return '';
            const source = [r.site, r.device, r.model, r.last4, r.plan?.phone, r.plan?.operator]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            return source.includes(term.trim().toLowerCase()) ? card(r, i) : '';
          })
          .join('');
        $('#sim-list').innerHTML = html || '<p>Aucune carte correspondante.</p>';
      }
      root.querySelector('[name=search]').oninput = (e) => {
        term = e.target.value;
        draw();
      };
      root.querySelector('[name=scope]').onchange = (e) => {
        filter = e.target.value;
        draw();
      };
      draw();
    };
    async function reload(automatic = false) {
      const data = await request(
        'abonnements/' + (automatic ? 'refresh' : 'state'),
        automatic ? {} : undefined,
      );
      if (!active()) return;
      rows = data.rows;
      overview();
      if (data.count) toast(`${data.count} abonnement(s) reconduit(s) dans Terrain`);
    }
    async function run(task) {
      if (busy || !active()) return;
      busy = true;
      try {
        await task();
      } catch (e) {
        if (active()) failure(e);
      } finally {
        busy = false;
      }
    }
    async function save(command, body) {
      await request('abonnements/' + command, body);
      if (!active()) return;
      editing = false;
      toast(command === 'clear' ? 'Données d’abonnement effacées' : 'Suivi SIM mis à jour');
      await reload();
    }
    root.onclick = (e) => {
      const cmd = e.target.closest('[data-sim-command]')?.dataset.simCommand;
      if (!cmd || busy) return;
      if (cmd === 'back') return overview();
      const row = rows[e.target.closest('[data-sim-row]').dataset.simRow];
      run(async () => {
        if (cmd === 'history') {
          const data = await request('abonnements/history/' + row.id);
          if (!active()) return;
          paint(`<div class="panelHead"><h3>${identity(row)}</h3>${button('back', 'Retour')}</div>
      ${data.rows
        .map(
          (event) => `<h4>${join(actions[event.action], new Date(event.at).toLocaleString('fr-FR'))}</h4>
      ${event.operator ? `<p>${join(event.operator, 'Échéance ' + format(event.due), event.periods ? `${event.periods} période(s)` : '')}</p><p>${esc(amounts(event))}</p>` : ''}`,
        )
        .join('')}`);
        } else if (cmd === 'edit') {
          current = row;
          paint(form(row));
          const f = $('#sim-plan').elements;
          $('#sim-plan').onsubmit = (event) => {
            event.preventDefault();
            const cents = (k) => (f[k].value === '' ? null : Math.round(Number(f[k].value) * 100));
            run(() =>
              save('save', {
                token: current.token,
                operator: f.operator.value,
                phone: f.phone.value,
                start: f.start.value,
                due: f.due.value,
                months: +f.months.value,
                notice: +f.notice.value,
                cost: cents('cost'),
                rebill: cents('rebill'),
                auto: f.auto.checked,
                relink: !!f.relink?.checked,
                reactivate: !!f.reactivate?.checked,
              }),
            );
          };
        } else {
          const message = {
            clear:
              'Effacer définitivement cet abonnement et son historique ? Le numéro de carte restera sur sa fiche et le contrat opérateur sera inchangé.',
            end: 'Arrêter le suivi et les reconductions dans Terrain ? La résiliation doit être faite auprès de l’opérateur.',
            renew: `Reporter l’échéance dans Terrain par période de ${row.plan.months} mois ? Le contrat opérateur reste inchangé.`,
          }[cmd];
          if (message && confirm(message)) await save(cmd, { token: row.token, confirm: true });
        }
      });
    };
    paint('<p>Lecture des cartes SIM…</p>');
    run(() => reload(!db.suspended));
  }
  return { open };
})();
