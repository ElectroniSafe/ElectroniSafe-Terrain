// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Engagements = (() => {
  const api = (verb, b) => request('engagements/' + verb, b);
  const units = {
    maintenance: 'Maintenances',
    depannage: 'Dépannages',
    minutes: 'Main-d’œuvre (min)',
    trajets: 'Déplacements',
    piles: 'Piles',
    batteries: 'Batteries',
  };
  const phases = { ack: 'Prise en charge', arrival: 'Arrivée', restore: 'Rétablissement' };
  const actions = {
    ...phases,
    relay: 'Relais',
    suspend: 'Suspension',
    resume: 'Reprise',
    assist: 'Assistance',
    order: 'Commande',
    onsite: 'Retour sur place',
  };
  const reasons = { client: 'Attente du client', acces: 'Accès refusé', piece: 'Pièce en attente' };
  const tabs = {
    cadres: 'Couverture',
    sav: 'Dépannage',
    planning: 'Équipe',
    suivi: 'Départs',
    finance: 'Encaissements',
  };
  const siteName = (id) => byId('clients', id)?.name || 'Site indisponible';
  const person = (id) => byId('users', id)?.name || 'Intervenant indisponible';
  const fmt = (n) => money(n / 100);
  const dateTime = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  const named = (entries) =>
    Object.entries(entries)
      .map(([k, v]) => option(k, v))
      .join('');
  const txt = (k, label, max = 90, required = true) =>
    field(k, label, '', 'text', `maxlength="${max}"${required ? ' required' : ''}`);
  const number = (k, title, val = 0, min = 0, max = 1000000, step = 1) =>
    field(k, title, val, 'number', `required min="${min}" max="${max}" step="${step}"`);
  const currency = (k, label) => number(k, label, '', 0, 1e6, 0.01);
  const date = (k, title, d) => field(k, title, d, 'date', 'required');
  const time = (k, title) => field(k, title, '09:00', 'time', 'required');
  const moneyField = (v) => Math.round(Number(v) * 100);
  const row = (title, detail = '', extra = '') =>
    `<article class="eg-row"><strong>${esc(title)}</strong>${detail ? `<div>${detail}</div>` : ''}${extra ? `<div class="eg-actions">${extra}</div>` : ''}</article>`;
  const hint = (t) => `<p class="span">${esc(t)}</p>`;
  const block = (title, rows) =>
    `<h3>${esc(title)}</h3>${rows.join('') || '<p>Aucun élément à afficher.</p>'}`;
  const opt = (key, label, html, def = 'Sans liaison') => select(key, label, option('-', def) + html);
  const toObj = (b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v === '-' ? '' : v]));
  const active = (list) => list.filter((c) => !c.archivedOn && !c.formerOwner);
  function basicForm(title, html, confirm, fn, back) {
    show(
      title,
      `<form id="eg-form" class="metier-form">${html}${errorBox}<div class="actions">${submit(confirm)}</div></form>`,
      back,
      'wide',
    );
    const f = $('#eg-form');
    onSubmit(f, (raw) => fn(toObj(raw), f));
    return f;
  }
  async function open(tab = 'cadres') {
    if (!db?.suite) return;
    const owner = db.me.id;
    const d = await api('state');
    if (!db?.suite || db.me?.id !== owner) return;
    const commands = [];
    const button = (title, fn, primary = false) => {
      const id = commands.push(fn) - 1;
      return `<button type="button" class="btn slim${primary ? ' primary' : ''}" data-eg="${id}">${esc(title)}</button>`;
    };
    const p = d.planning,
      fin = d.finance;
    const now = d.date;
    const team = (k, label) =>
      select(
        k,
        label,
        db.users
          .filter((x) => x.active !== false)
          .map((x) => option(x.id, x.name))
          .join(''),
      );
    const client = (k = 'clientId') =>
      select(
        k,
        'Site',
        active(db.clients)
          .map((c) => option(c.id, c.name))
          .join(''),
      );
    const go = () => open(tab);
    const save = async (verb, b) => {
      await api(verb, b);
      if (db.me?.id !== owner) return;
      if (verb === 'affecter') {
        await load();
        render();
      }
      await go();
      toast('Enregistrement effectué');
    };
    const form = (title, html, verb, collect, confirm = 'Enregistrer') =>
      basicForm(title, html, confirm, (b, f) => save(verb, collect ? collect(b, f) : b), go);
    const remove = (kind, x) =>
      button(
        'Retirer',
        () => confirm('Retirer cet élément ?') && save('annuler', { kind, id: x.id, version: x.version }),
      );
    function coverage() {
      const views = d.balances.map((b) => {
        const excess = Object.values(b.left).some((v) => v < 0);
        const stats = `<dl class="eg-stats">${Object.entries(units)
          .map(
            ([k, label]) =>
              `<div><dt>${esc(label)}</dt><dd class="${b.left[k] < 0 ? 'eg-alert' : ''}">${b.left[k] < 0 ? 'Dépassé de ' + -b.left[k] : 'Reste ' + b.left[k]}${admin ? `<small>${b.consumed[k]} sur ${b.limits[k]}</small>` : ''}</dd></div>`,
          )
          .join('')}</dl>`;
        let details = join(siteName(b.clientId), format(b.from) + ' – ' + format(b.to)) + stats;
        if (b.approval)
          details += join(
            b.approval.accept ? 'Accord · ' + fmt(b.approval.amount) + ' HT' : 'Supplément refusé',
            b.approval.reason,
          );
        if (b.supplement) details += join('Supplément validé', fmt(b.supplement));
        const operations = [];
        if (admin && excess && !b.approval)
          operations.push(
            button('Traiter le dépassement', () =>
              form(
                'Accord sur dépassement',
                stats +
                  select('answer', 'Décision', option('no', 'Refus') + option('yes', 'Accord')) +
                  currency('total', 'Supplément HT (€)') +
                  txt('reason', 'Preuve de l’accord ou motif du refus', 180),
                'supplement',
                (x) => ({
                  contractId: b.contractId,
                  stamp: b.stamp,
                  accept: x.answer === 'yes',
                  cents: moneyField(x.total),
                  reason: x.reason,
                }),
              ),
            ),
          );
        if (admin && !b.credited)
          operations.push(
            button('Reprendre un reliquat', () =>
              form(
                'Report du forfait',
                select(
                  'previous',
                  'Contrat précédent du site',
                  active(db.contracts)
                    .filter((c) => c.clientId === b.clientId)
                    .map((c) => option(c.id, c.number))
                    .join(''),
                ) +
                  hint(
                    'Le report copie une fois les soldes positifs de la période immédiatement précédente si le contrat le permet. Sinon le nouveau forfait repart de zéro.',
                  ),
                'report',
                (x) => ({ ...x, contractId: b.contractId }),
              ),
            ),
          );
        return row(b.number, details, operations.join(''));
      });
      if (!admin) return block('Mes interventions couvertes', views);
      return (
        button('Définir un cadre', framework, true) +
        hint(
          'Les quotas annuels s’appliquent séparément à chaque contrat. Les dépassements demandent un accord. L’émission des factures reste manuelle.',
        ) +
        block('Soldes des contrats actifs', views) +
        block(
          'Cadres et exceptions',
          d.cadres.map((x) =>
            row(
              x.clientId ? siteName(x.clientId) : byId('customers', x.customerId)?.name || 'Client',
              join(
                'Depuis le ' + format(x.from),
                x.clientId ? 'Exception du site' : 'Tous les sites',
                x.carry ? 'Report possible' : 'Remise à zéro',
                ...Object.entries(x.limits).map(([k, v]) => units[k] + ' · ' + v),
              ),
            ),
          ),
        ) +
        block(
          'Échéances proposées',
          d.forecasts.map((x) =>
            row(
              x.number + ' · ' + siteName(x.clientId),
              join(format(x.from) + ' – ' + format(x.to), fmt(x.cents) + ' HT'),
            ),
          ),
        )
      );
    }
    function framework() {
      const f = form(
        'Cadre de prestations',
        select(
          'customerId',
          'Client',
          active(db.customers)
            .map((x) => option(x.id, x.name))
            .join(''),
        ) +
          opt('clientId', 'Périmètre', '', 'Tous les sites') +
          date('from', 'Prise d’effet', now) +
          select(
            'interval',
            'Facturation proposée',
            named({ 1: 'Mensuelle', 3: 'Trimestrielle', 6: 'Semestrielle', 12: 'Annuelle' }),
          ) +
          hint('Quotas compris par contrat et période anniversaire. Une règle de site est prioritaire.') +
          Object.entries(units)
            .map(([k, label]) => number(k, label))
            .join('') +
          check('carry', 'Autoriser le report du solde') +
          hint(
            'Horaires et délais contractuels en minutes, heure locale de l’agence. Pour une couverture continue, sélectionner 0 à 24 h et inclure les week-ends.',
          ) +
          number('start', 'Ouverture (heure entière)', 8, 0, 23) +
          number('end', 'Fermeture (heure entière)', 18, 1, 24) +
          check('weekend', 'Inclure le samedi et le dimanche') +
          txt('holidays', 'Fermetures (AAAA-MM-JJ, séparées par une virgule)', 1200, false) +
          number('ack', 'Prise en charge (min)', '', 1, 14400) +
          number('arrival', 'Arrivée (min)', '', 1, 14400) +
          number('restore', 'Rétablissement (min)', '', 1, 14400) +
          number('urgent', 'Part des délais en urgence (%)', 100, 1, 100) +
          hint('Suspensions autorisées par les clauses du contrat') +
          Object.entries(reasons)
            .map(([k, label]) => check(k, label))
            .join(''),
        'cadre',
        (x) => {
          for (const k of [
            ...Object.keys(units),
            'start',
            'end',
            'ack',
            'arrival',
            'restore',
            'urgent',
            'interval',
          ])
            x[k] = Number(x[k]);
          for (const k of ['carry', 'weekend', ...Object.keys(reasons)]) x[k] = !!x[k];
          return x;
        },
      );
      const refresh = () =>
        (f.elements.clientId.innerHTML =
          option('-', 'Tous les sites') +
          active(db.clients)
            .filter((c) => c.customerId === f.elements.customerId.value)
            .map((c) => option(c.id, c.name))
            .join(''));
      f.elements.customerId.onchange = refresh;
      refresh();
    }
    function newIncident() {
      if (!d.balances.length)
        throw Error('Définissez un cadre pour un contrat actif avant d’ouvrir un dossier.');
      const f = form(
        'Qualifier une panne',
        select(
          'contractId',
          'Site et contrat',
          d.balances.map((b) => option(b.contractId, siteName(b.clientId) + ' · ' + b.number)).join(''),
        ) +
          team('owner', 'Responsable du dossier') +
          opt('equipmentId', 'Équipement', '') +
          opt('linked', 'Incident précédent', '') +
          opt('visitId', 'Dernière intervention liée', '') +
          txt('title', 'Symptômes', 300) +
          txt('impact', 'Impact', 250) +
          txt('risk', 'Risques', 150, false) +
          txt('window', 'Disponibilités du client', 150, false) +
          txt('cause', 'Cause commune ou référence de panne', 80, false) +
          check('critical', 'Urgence contractuelle') +
          hint('Aucun code d’accès. Les délais démarrent lors de l’enregistrement.'),
        'incident',
        (x) => ({
          ...x,
          critical: !!x.critical,
          clientId: d.balances.find((b) => b.contractId === x.contractId).clientId,
        }),
      );
      const refresh = () => {
        const id = d.balances.find((b) => b.contractId === f.elements.contractId.value).clientId;
        f.elements.equipmentId.innerHTML =
          option('-', 'À identifier') +
          db.equipment
            .filter((e) => e.clientId === id && !e.retiredOn)
            .map((e) =>
              option(e.id, [e.name, e.brand, e.model, e.location, e.serial].filter(Boolean).join(' · ')),
            )
            .join('');
        f.elements.visitId.innerHTML =
          option('-', 'Aucune') +
          db.jobs
            .filter((j) => j.clientId === id && j.status === 'done' && !j.formerOwner)
            .map((j) => option(j.id, format(j.date) + ' · ' + j.type + ' · ' + j.time))
            .join('');
        f.elements.linked.innerHTML =
          option('-', 'Nouvelle panne') +
          d.incidents
            .filter((t) => t.clientId === id)
            .map((t) => option(t.id, dateTime(t.opened) + ' · ' + t.title))
            .join('');
      };
      f.elements.contractId.onchange = refresh;
      refresh();
    }
    function follow(t, action) {
      let content = '';
      if (action === 'relay') content += team('owner', 'Nouveau responsable');
      if (action === 'suspend')
        content += select('reason', 'Clause', t.policy.pause.map((k) => option(k, reasons[k])).join(''));
      if (action === 'order')
        content +=
          select(
            'quoteId',
            'Devis accepté',
            d.quotes
              .filter((q) => q.clientId === t.clientId)
              .map((q) => option(q.id, q.number))
              .join(''),
          ) + select('orderId', 'Commande réservée', d.orders.map((x) => option(x.id, x.code)).join(''));
      if (action === 'assist')
        content +=
          number('minutes', 'Durée en minutes', '', 1, 1440) +
          currency('price', 'Tarif horaire HT (€)') +
          txt('authorization', 'Référence de l’accord') +
          check('authorized', 'Accord préalable reçu') +
          (!t.arrival ? check('resolve', 'Résolu sans déplacement') : '') +
          hint(
            'Les minutes seront imputées au forfait. Vérifiez le solde avant de facturer un éventuel dépassement.',
          );
      content += txt(
        'note',
        'Note de suivi ou conclusion',
        500,
        !['ack', 'arrival', 'order'].includes(action),
      );
      form(actions[action], hint(siteName(t.clientId) + ' · ' + t.title) + content, 'suivi', (x) => ({
        ...x,
        id: t.id,
        version: t.version,
        action,
        ...(action === 'assist'
          ? {
              authorized: !!x.authorized,
              resolve: !!x.resolve,
              minutes: Number(x.minutes),
              rate: moneyField(x.price),
            }
          : {}),
      }));
    }
    function dossier(t) {
      const b = (a, label) => button(label || actions[a], () => follow(t, a));
      const suspended = t.alert === 'suspendu';
      const ops = t.resolved
        ? ''
        : (suspended
            ? b('resume')
            : b(t.next) +
              b('assist') +
              (t.arrival ? b('onsite') : '') +
              (t.policy.pause.length ? b('suspend') : '')) +
          b('relay') +
          b('order') +
          (t.ready
            ? button('Pièces reçues · proposer un rendez-vous', () => Pilotage.open('urgence', t.clientId))
            : '');
      const previous = d.incidents.find((x) => x.id === t.linked);
      const equipment = db.equipment.find((x) => x.id === t.equipmentId);
      const deadlines = Object.keys(phases)
        .map(
          (k) =>
            `<li>${join(phases[k], t[k]?.waived ? 'Sans objet' : dateTime(t.due[k]), t[k]?.at ? (t[k].at > t.due[k] ? 'En retard' : 'À temps') : null)}</li>`,
        )
        .join('');
      const linkedOrder = d.orders.find((o) => o.id === t.orderId);
      const linkedQuote = d.quotes.find((q) => q.id === t.quoteId);
      const previousVisit = t.visitId && db.jobs.find((j) => j.id === t.visitId);
      const similar = t.equipmentId
        ? d.incidents.filter((x) => x.equipmentId === t.equipmentId && x.id !== t.id)
        : [];
      const title = t.alert.toUpperCase() + ' · ' + siteName(t.clientId) + ' · ' + t.title;
      return row(
        title,
        join(
          person(t.owner),
          dateTime(t.opened),
          t.critical ? 'Urgent' : '',
          t.next && !suspended ? phases[t.next] + ' dans ' + t.left + ' min' : '',
        ) +
          `<p>${join(t.impact, t.window, t.risk, t.cause, equipment?.model, equipment?.location, equipment?.serial, previous ? 'Suite de ' + dateTime(previous.opened) + ' · ' + previous.title : '', previousVisit ? 'Visite du ' + format(previousVisit.date) : '', linkedQuote?.number, ...(linkedQuote?.parts || []).map((x) => 'Réservé · ' + x.ref + ' × ' + x.qty), linkedOrder?.code, ...(linkedOrder?.lines || []).map((l) => 'Reçu · ' + l.ref + ' ' + l.received + '/' + l.qty))}</p><ul>${deadlines}</ul><details><summary>Historique du dossier et de l’appareil</summary><ul>` +
          t.history
            .map((e) => `<li>${join(dateTime(e.at), actions[e.action], person(e.owner), e.note)}</li>`)
            .join('') +
          t.breaks
            .map(
              (x) =>
                `<li>${join(reasons[x.reason], dateTime(x.from), x.to ? dateTime(x.to) : 'En cours')}</li>`,
            )
            .join('') +
          similar
            .map((x) => `<li>${join('Même appareil', dateTime(x.opened), x.title, x.cause)}</li>`)
            .join('') +
          '</ul></details>',
        ops,
      );
    }
    function support() {
      const queue = d.incidents.slice().sort((x, y) => (x.left ?? Infinity) - (y.left ?? Infinity));
      const causes = Array.from(new Set(queue.map((t) => t.cause).filter(Boolean))).map((c) =>
        row(
          c,
          join(
            ...queue
              .filter((t) => t.cause === c)
              .map((t) => siteName(t.clientId) + ' · ' + dateTime(t.opened)),
          ),
        ),
      );
      return (
        button('Qualifier une panne', newIncident, true) +
        button('Bilan de résolution', bilan) +
        button('Actualiser les délais', go) +
        hint(
          'Les priorités sont recalculées à chaque ouverture et actualisation. Les alertes apparaissent ici à partir de 30 minutes avant la prochaine échéance.',
        ) +
        block('Dossiers en cours', queue.filter((t) => !t.resolved).map(dossier)) +
        block('Causes communes', causes) +
        block('Dossiers clos', queue.filter((t) => t.resolved).map(dossier)) +
        block(
          'Assistances déclarées',
          d.assistances.map((a) =>
            row(
              siteName(a.clientId),
              join(
                format(a.date),
                a.minutes + ' min',
                fmt(a.rate) + '/h HT',
                fmt(a.cents) + ' avant forfait',
                a.authorization,
                a.note,
              ),
            ),
          ),
        )
      );
    }
    function bilan() {
      const html =
        date(
          'from',
          'Ouverture à partir du',
          d.incidents.map((t) => iso(new Date(t.opened))).sort()[0] || now,
        ) +
        date('to', 'Jusqu’au', now) +
        '<div class="span" id="eg-bilan"></div>';
      basicForm(
        'Bilan de résolution',
        html,
        'Calculer',
        (x) => {
          if (x.from > x.to) throw Error('Dates inversées.');
          const list = d.incidents.filter(
            (t) => iso(new Date(t.opened)) >= x.from && iso(new Date(t.opened)) <= x.to,
          );
          const closed = list.filter((t) => t.resolved),
            onsite = closed.filter((t) => !t.remote);
          const waits = list.flatMap((t) => t.breaks.filter((b) => b.reason === 'piece' && b.to));
          const total = Math.round(waits.reduce((n, w) => n + w.to - w.from, 0) / 60000);
          $('#eg-bilan').innerHTML =
            hint(
              `${list.length} dossiers retenus, ${d.incidents.length - list.length} hors période. ${closed.length} clos dont ${closed.length - onsite.length} à distance. ${onsite.filter((t) => !t.returns).length} résolutions au premier passage sur ${onsite.length} dossiers clos sur place. ${waits.length} attentes de pièces terminées, ${total} min cumulées.`,
            ) +
            list
              .map((t) =>
                row(
                  t.title,
                  join(
                    siteName(t.clientId),
                    dateTime(t.opened),
                    !t.resolved
                      ? 'En cours · exclu des résolutions'
                      : t.remote
                        ? 'À distance'
                        : !t.returns
                          ? 'Premier passage'
                          : 'Retour',
                    ...t.history.filter((h) => h.action === 'onsite').map((h) => h.note),
                    ...t.breaks
                      .filter((b) => b.reason === 'piece')
                      .map((b) =>
                        b.to
                          ? 'Attente · ' + Math.round((b.to - b.from) / 60000) + ' min'
                          : 'Attente en cours exclue',
                      ),
                  ),
                ),
              )
              .join('');
        },
        go,
      );
    }
    const pickJob = (waiting) =>
      select(
        'jobId',
        'Visite',
        db.jobs
          .filter((j) => j.status === 'planned' && (!waiting || !j.userId))
          .map((j) => option(j.id, siteName(j.clientId) + ' · ' + format(j.date) + ' · ' + j.time))
          .join(''),
      );
    const validity = () => date('from', 'Début', now) + date('to', 'Fin', now);
    function equipmentBooking(maintenance) {
      const when = maintenance
        ? date('date', 'Jour', now) +
          time('time', 'Heure') +
          number('duration', 'Durée en minutes', 60, 1, 10080)
        : pickJob(false);
      form(
        maintenance ? 'Ressource indisponible' : 'Réserver une ressource',
        txt('name', 'Identifiant de ressource') +
          when +
          number('transfer', 'Transfert après usage (min)', 0, 0, 1440),
        'reservation',
        (x) => ({
          ...x,
          mode: maintenance ? 'maintenance' : 'visite',
          duration: Number(x.duration),
          transfer: Number(x.transfer),
        }),
      );
    }
    function planning() {
      return (
        `<div class="eg-actions">` +
        button('Remplacer un absent', () => simulate(false), true) +
        button('Occuper un créneau', () => simulate(true)) +
        button('Simuler une urgence', () => Pilotage.open('urgence')) +
        '</div>' +
        block(
          'Habilitations',
          p.skills.map((x) =>
            row(
              x.label,
              join(
                person(x.userId),
                format(x.from) + ' – ' + format(x.to),
                x.proof,
                x.to < now ? 'Expirée' : '',
              ),
              remove('habilitation', x),
            ),
          ),
        ) +
        button('Ajouter une habilitation', () =>
          form(
            'Habilitation datée',
            team('userId', 'Intervenant') +
              txt('label', 'Habilitation, spécialité ou marque') +
              txt('proof', 'Référence justificative', 120) +
              validity(),
            'habilitation',
          ),
        ) +
        block(
          'Exigences des sites',
          p.rules.map((x) => row(siteName(x.clientId), join(x.label), remove('exigence', x))),
        ) +
        button('Définir une exigence', () =>
          form('Exigence du site', client() + txt('label', 'Libellé identique à l’habilitation'), 'exigence'),
        ) +
        block(
          'Astreintes et relais',
          p.duties.map((x) =>
            row(
              x.team,
              join(
                format(x.date) + ' ' + x.time + ' – ' + format(x.endDate) + ' ' + x.endTime,
                person(x.owner),
                'Relais · ' + person(x.backup),
              ),
              remove('astreinte', x),
            ),
          ),
        ) +
        button('Ajouter une astreinte', () =>
          form(
            'Préparer une permanence',
            txt('team', 'Secteur ou spécialité') +
              team('owner', 'Titulaire') +
              team('backup', 'Relais') +
              date('date', 'Début', now) +
              time('time', 'Heure de début') +
              date('endDate', 'Fin', now) +
              time('endTime', 'Heure de fin'),
            'astreinte',
          ),
        ) +
        block(
          'Ressources partagées',
          p.assets.map((x) =>
            row(
              x.name,
              join(
                x.maintenance ? 'Indisponible' : siteName(x.clientId),
                format(x.date),
                x.time,
                dur(x.duration),
                'Transfert · ' + dur(x.transfer),
              ),
              remove('reservation', x),
            ),
          ),
        ) +
        button('Réserver', () => equipmentBooking(false)) +
        button('Rendre indisponible', () => equipmentBooking(true)) +
        block(
          'Liste d’attente',
          p.waiting.map((x) =>
            row(
              siteName(x.clientId),
              join(format(x.from) + ' – ' + format(x.to), x.contact),
              remove('attente', x),
            ),
          ),
        ) +
        button('Ajouter à la liste', () =>
          form(
            'Attente d’un créneau',
            pickJob(true) + validity() + txt('contact', 'Préférence de rappel', 100, false),
            'attente',
          ),
        )
      );
    }
    function simulate(wait) {
      const mode = wait ? 'attente' : 'absence';
      const query =
        date('date', 'Journée', now) +
        team('userId', wait ? 'Intervenant' : 'Personne absente') +
        (wait
          ? time('time', 'Début') + number('duration', 'Temps disponible en minutes', 60, 1, 1440)
          : opt(
              'workerId',
              'Limiter la comparaison',
              db.users
                .filter((x) => x.active !== false)
                .map((x) => option(x.id, x.name))
                .join(''),
              'Toute l’équipe',
            ));
      basicForm(
        wait ? 'Proposer un créneau' : 'Comparer les remplacements',
        query,
        'Simuler',
        async (x) => {
          const input = { ...x, mode, ...(wait ? { duration: Number(x.duration) } : {}) };
          const plan = await api('simulation', input);
          const route = (c) => `${c.km} km · ${c.minutes} min${c.partial ? ' hors dépôt' : ''}`;
          const options = wait
            ? select(
                'chosen',
                'Site à prévenir',
                option('-', 'Aucun') +
                  plan.rows.map((r) => option(r.id, siteName(r.clientId) + ' · ' + route(r.cost))).join(''),
              )
            : plan.rows
                .map((r, i) =>
                  opt(
                    'pick' + i,
                    r.time + ' · ' + siteName(r.clientId),
                    r.options
                      .map((a) =>
                        option(
                          a.userId,
                          person(a.userId) +
                            ' · ' +
                            route(a.cost) +
                            (a.late ? ' · Date limite dépassée' : ''),
                        ),
                      )
                      .join(''),
                    'Conserver en l’état',
                  ),
                )
                .join('');
          const refusal = plan.blocked.map((r) => hint(siteName(r.clientId) + ' · ' + r.reason)).join('');
          if (!plan.rows.length)
            throw Error(
              'Aucune proposition compatible. ' +
                plan.blocked.map((r) => siteName(r.clientId) + ' · ' + r.reason).join(' / '),
            );
          if (!wait) {
            const second = options.replaceAll('name="pick', 'name="other');
            return basicForm(
              'Comparer deux répartitions',
              hint(
                'A · Sites à prévenir. Estimations par journée de chaque remplaçant, une visite ajoutée à la fois.',
              ) +
                refusal +
                options +
                hint('B · Autre répartition') +
                second,
              'Vérifier les répartitions',
              async (o) => {
                const scenarios = ['pick', 'other'].map((key) =>
                  plan.rows.map((r, i) => ({ id: r.id, userId: o[key + i] })).filter((a) => a.userId),
                );
                const results = await api('comparer', { input, stamp: plan.stamp, scenarios });
                const labels = ['A', 'B'];
                const cost = results
                  .map((c, i) => {
                    if (c.error) return hint(labels[i] + ' · ' + c.error);
                    const selected = scenarios[i]
                      .map(
                        (a) =>
                          siteName(plan.rows.find((x) => x.id === a.id).clientId) + ' → ' + person(a.userId),
                      )
                      .join(' / ');
                    return hint(
                      labels[i] +
                        ' · ' +
                        selected +
                        ' · Écart estimé sur les tournées des remplaçants · ' +
                        c.km +
                        ' km et ' +
                        c.minutes +
                        ' min' +
                        (c.partial ? ' hors dépôt' : '') +
                        ' · Non placés · ' +
                        (c.omitted.map(siteName).join(', ') || 'aucun') +
                        ' · Arrivées hors délai · ' +
                        (c.late.map(siteName).join(', ') || 'aucune'),
                    );
                  })
                  .join('');
                const available = results
                  .map((result, i) => (result.error ? '' : option(String(i), 'Retenir ' + labels[i])))
                  .join('');
                if (!available) throw Error(results.map((x) => x.error).join(' / '));
                basicForm(
                  'Confirmer les remplacements',
                  cost +
                    select('index', 'Répartition', option('', 'Choisir') + available) +
                    check('confirm', 'Changements validés avec les clients'),
                  'Appliquer la répartition',
                  (values) => {
                    if (!values.confirm) throw Error('Vérifiez les changements avec les clients.');
                    return save('affecter', {
                      input,
                      stamp: plan.stamp,
                      assignments: scenarios[Number(values.index)],
                      confirm: true,
                    });
                  },
                  () => simulate(false),
                );
              },
              () => simulate(false),
            );
          }
          basicForm(
            'Sites à prévenir · ' + format(x.date),
            hint(
              'Estimation locale de chaque journée, avec une visite ajoutée à la fois. Toute combinaison est contrôlée à nouveau à la confirmation.',
            ) +
              refusal +
              options +
              check('confirm', 'Accord obtenu pour les changements sélectionnés'),
            'Valider la sélection',
            (o) => {
              const assignments = [{ id: o.chosen, userId: x.userId }];
              if (!o.confirm || !assignments.length || !assignments[0].id)
                throw Error('Choisissez une proposition et confirmez l’accord.');
              return save('affecter', { input, stamp: plan.stamp, confirm: true, assignments });
            },
            () => simulate(wait),
          );
        },
        go,
      );
    }
    function starts() {
      const indicators = {
        access: 'Accès validé',
        docs: 'Documents prêts',
        tools: 'Outillage chargé',
        rdv: 'Rendez-vous confirmé',
      };
      return (
        button('Gérer les habilitations et réservations', () => open('planning')) +
        block(
          'Contrôles des 30 prochains jours',
          p.checks.map((j) =>
            row(
              siteName(j.clientId),
              join(format(j.date), person(j.userId), j.causes.length ? 'À préparer' : 'Prêt', ...j.causes),
              button('Contrôler le départ', () =>
                form(
                  siteName(j.clientId),
                  Object.entries(indicators)
                    .map(([k, label]) => check(k, label, j.checks[k]))
                    .join('') + hint('Les besoins en pièces et les habilitations sont vérifiés séparément.'),
                  'depart',
                  (x) => ({
                    jobId: j.id,
                    ...Object.fromEntries(Object.keys(indicators).map((k) => [k, !!x[k]])),
                  }),
                ),
              ),
            ),
          ),
        )
      );
    }
    const base = (b) => ({ billId: b.id, balance: b.balance, version: b.version, logId: b.logId });
    function splitBill(b) {
      const html =
        hint(
          `Indiquez de 2 à 48 lignes pour un total de ${fmt(b.total)} TTC, avant règlements. Les versements seront répartis en commençant par la première date.`,
        ) +
        field(
          'parts',
          'Une ligne par échéance (AAAA-MM-JJ ; montant en euros)',
          '',
          'area',
          'required rows="6" maxlength="1600"',
          true,
        );
      form(b.number + ' · Échéancier de règlement', html, 'fractionner', (o) => {
        const parts = o.parts
          .trim()
          .split(/\r?\n/)
          .map((line) => {
            const fields = line.trim().split(';');
            if (fields.length !== 2) throw Error('Indiquez une date et un montant par ligne.');
            return { date: fields[0].trim(), cents: moneyField(fields[1].trim().replace(',', '.')) };
          });
        return { ...base(b), parts };
      });
    }
    function bank() {
      basicForm(
        'Relevé de virements',
        hint(
          'Fichier CSV UTF-8 sans en-tête, séparateur point-virgule, 500 lignes maximum. Indiquez uniquement la référence stable de l’opération, la date AAAA-MM-JJ, le montant en euros et éventuellement le numéro de facture. Aucun nom ni identifiant bancaire.',
        ) + field('file', 'Fichier local', '', 'file', 'accept=".csv,text/csv" required', true),
        'Rechercher',
        async (x, f) => {
          const file = f.elements.file.files[0];
          if (!file || file.size > 100000) throw Error('Fichier absent ou supérieur à 100 ko.');
          const rows = (await file.text())
            .trim()
            .split(/\r?\n/)
            .map((line) => {
              const values = line.split(';').map((v) => v.trim());
              if (values.length < 3 || values.length > 4) throw Error('Vérifiez les colonnes du fichier.');
              const [operation, date, total, bill] = values;
              return { operation, date, amount: Number(total.replace(',', '.')), bill };
            });
          const preview = await api('releve', { rows });
          if (!preview.length) throw Error('Aucun solde correspondant ou opérations déjà rapprochées.');
          const pick = preview
            .map((r, i) =>
              opt(
                'pick' + i,
                r.operation + ' · ' + format(r.date) + ' · ' + fmt(r.cents),
                r.matches.map((m) => option(m.id, m.number + ' · ' + m.site)).join(''),
                'Ignorer',
              ),
            )
            .join('');
          basicForm(
            'Rapprocher les règlements',
            hint(
              'Seuls les soldes exacts sont proposés. Vérifiez le site avant de confirmer chaque virement.',
            ) + pick,
            'Enregistrer les virements',
            (o) => {
              const decisions = preview
                .map((r, i) => ({ operation: r.operation, billId: o['pick' + i] }))
                .filter((x) => x.billId);
              if (!decisions.length) throw Error('Aucune opération sélectionnée.');
              return save('rapprocher', { rows, decisions, confirm: true });
            },
            bank,
          );
        },
        go,
      );
    }
    function bill(b) {
      const schedule =
        '<ul>' +
        b.parts
          .map(
            (x) =>
              `<li>${join(format(x.date), fmt(x.cents), 'Reste ' + fmt(x.remaining), x.late ? 'En retard' : '')}</li>`,
          )
          .join('') +
        '</ul>';
      const past = b.reminder.map((x) => join(format(x.date), x.channel, 'Niveau ' + x.level)).join('<br>');
      let ctl = button('Échelonner', () => splitBill(b));
      ctl += b.dispute
        ? button(
            'Clore le litige',
            () =>
              confirm('Clore le litige et rétablir les relances ?') &&
              save('litige', { ...base(b), close: true }),
          )
        : button('Déclarer un litige', () =>
            form('Suspendre les relances', txt('reason', 'Motif', 180), 'litige', (x) => ({
              ...base(b),
              ...x,
            })),
          );
      if (b.level)
        ctl += button('Relance · niveau ' + b.level, () =>
          form(
            'Relance manuelle',
            hint(b.draft) +
              hint(
                'Effectuez la prise de contact vous-même. Cette action enregistre la relance au journal et ne transmet aucun message.',
              ) +
              select(
                'channel',
                'Canal',
                named({ Téléphone: 'Téléphone', Courrier: 'Courrier', Courriel: 'Courriel' }),
              ),
            'relance',
            (x) => ({ ...base(b), ...x, level: b.level, confirm: true }),
            'Confirmer le contact effectué',
          ),
        );
      return row(
        b.number + ' · ' + siteName(b.clientId),
        join('Reste ' + fmt(b.balance), 'Échu ' + fmt(b.overdue), b.dispute ? 'Litige · ' + b.dispute : '') +
          schedule +
          past,
        ctl,
      );
    }
    function finance() {
      const visit = (v) => {
        const extra = v.conflict
          ? ''
          : v.exclusion
            ? button('Réexaminer', () =>
                save('retablir', { jobId: v.jobId, id: v.exclusion.id, version: v.exclusion.version }),
              )
            : button('Expliquer l’exclusion', () =>
                form(
                  'Document externe ou prestation incluse',
                  txt('reason', 'Justification', 180),
                  'exclure',
                  (x) => ({ ...x, jobId: v.jobId }),
                ),
              );
        return row(
          siteName(v.clientId),
          join(
            v.kind,
            format(v.date),
            v.quote,
            v.project,
            v.pieces?.length ? 'Facturation en cours · ' + v.pieces.join(', ') : '',
            v.conflict ? 'Doublon potentiel' : v.contract ? 'Vérifier le forfait' : 'Facture non retrouvée',
            v.exclusion?.reason,
          ),
          extra,
        );
      };
      return (
        button('Factures et avoirs', () => Facturation.open(), true) +
        button('Importer un relevé', bank) +
        block('Règlements attendus', fin.balances.map(bill)) +
        block(
          'Interventions à rapprocher',
          fin.uncharged.filter((x) => !x.exclusion || x.conflict).map(visit),
        ) +
        block('Exclusions justifiées', fin.uncharged.filter((x) => x.exclusion && !x.conflict).map(visit))
      );
    }
    const nav = admin
      ? Object.entries(tabs)
          .map(([k, label]) => button(label, () => open(k), k === tab))
          .join('')
      : '';
    const page = admin
      ? { cadres: coverage, sav: support, planning, suivi: starts, finance }[tab]()
      : coverage();
    show(
      'Contrats et dépannage',
      `<section id="eg"><div class="eg-actions">${nav}</div>${page}${errorBox}</section>`,
      null,
      'wide',
    );
    const currentPanel = $('#eg');
    if (admin && tab === 'sav')
      setTimeout(() => {
        if ($('#eg') === currentPanel && modal.open) open('sav').catch(failure);
      }, 60000);
    $('#eg').onclick = async (e) => {
      const el = e.target.closest('[data-eg]');
      if (el)
        try {
          await commands[el.dataset.eg]();
        } catch (err) {
          failure(err);
        }
    };
  }
  return { open };
})();
