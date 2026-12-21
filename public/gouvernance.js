// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Gouvernance = (() => {
  const line = (...v) => `<p>${join(...v)}</p>`;
  const entries = (list, render) => (list.length ? list.map(render).join('') : line('Aucun élément.'));
  const choose = (k, l, values) => select(k, l, values.map((x) => option(x, x)).join(''), true);
  const button = (k, label) => `<button class="btn slim" type="submit" name="confirm">${esc(label)}</button>`;
  const section = (label, content) =>
    `<details class="pt-card"><summary><strong>${esc(label)}</strong></summary>${content}</details>`;
  const rights = (v) =>
    Object.entries(v)
      .map(([field, value]) =>
        line(field.replace(/_/g, ' '), value === true ? 'Oui' : value === false ? 'Non' : value),
      )
      .join('');
  async function open(index = 0) {
    if (!db?.suite) return;
    const d = await request('gouvernance/state');
    if (!db?.suite || !!d.access !== admin) return;
    const actions = [];
    const form = (key, b, html, label) => {
      const n = actions.push({ key, b }) - 1;
      return `<form class="metier-form" data-gv="${n}">${html}${button(key, label)}</form>`;
    };
    const name = (id) => byId('clients', id)?.name || 'Site retiré';
    const passes = entries(
      d.passes,
      (x) =>
        `<div class="pt-card">${line(name(x.clientId), byId('jobs', x.job)?.date)}${line('À faire', x.tasks)}${line('Pièces', x.parts || 'Aucune')}${line('Consignes', x.note || 'Aucune')}</div>`,
    );
    if (!admin) return show('Passations reçues', passes, Outils.open, 'wide');
    const active = d.access.users.filter((x) => x.enabled && !x.external);
    const jobs = db.jobs.filter((j) => j.userId && !j.formerOwner && !j.archivedOn && j.status !== 'done');
    const choice =
      jobs.length && active.length
        ? form(
            'passation',
            {},
            select(
              'id',
              'Visite à transmettre',
              jobs
                .map((j) =>
                  option(j.id, [name(j.clientId), j.date, j.time, byId('users', j.userId)?.name].join(' · ')),
                )
                .join(''),
              true,
            ) +
              select('userId', 'Nouveau technicien', active.map((x) => option(x.id, x.name)).join(''), true) +
              field('tasks', 'Actions restantes', '', 'text', 'required maxlength="800"') +
              field('parts', 'Pièces à récupérer') +
              field('note', 'Consignes sans code ni mot de passe') +
              line('À relire après toute modification de la visite. La passation sera alors masquée.'),
            'Transmettre',
          )
        : line('Aucune visite ou aucun intervenant disponible.');
    const profile = d.access.profiles;
    const people = entries(d.access.users, (u) =>
      section(
        u.name + ' · ' + (u.enabled ? 'Actif' : 'Fermé') + (u.unused ? ' · sans visite ouverte' : ''),
        line(
          'Profil',
          profile.find((p) => p.id === u.profile)?.name,
          u.external ? 'Accès temporaire jusqu’au ' + format(u.external.to) : '',
        ) +
          '<h4>Exceptions individuelles</h4>' +
          (rights(u.exceptions) || line('Aucune')) +
          '<h4>Droits effectifs</h4>' +
          (rights(u.rights) || line('Aucun accès actif')) +
          (!u.external && u.enabled
            ? form(
                'droits',
                { id: u.id, version: d.access.version, confirm: true },
                select(
                  'right',
                  'Restreindre un droit',
                  Object.keys(u.rights)
                    .filter((k) => u.rights[k] === true || u.rights[k] === 'tous')
                    .map((k) => option(k, k.replace(/_/g, ' ')))
                    .join(''),
                  true,
                ),
                'Restreindre et fermer la session',
              )
            : ''),
      ),
    );
    const audit =
      line('Toujours réservés au responsable', d.access.reserved.join(' · ')) +
      '<h3>Simulation des profils</h3>' +
      entries(profile, (p) => section(p.name, rights(p.rights))) +
      '<h3>Revue des comptes</h3>' +
      people;
    const verified = check(
      'verified',
      'J’ai vérifié l’identité, les champs concernés et le traitement demandé.',
    );
    const dsr =
      (d.alerts.late || d.alerts.soon
        ? `<p class="rt-warning" role="status">${join(d.alerts.late ? d.alerts.late + ' réponse(s) en retard' : '', d.alerts.soon ? d.alerts.soon + ' réponse(s) dues sous 7 jours' : '')}</p>`
        : '') +
      line(
        'N’ajoutez aucun justificatif. Corrigez la fiche ou appliquez l’effacement depuis les écrans habituels avant de confirmer ici.',
      ) +
      form(
        'demande',
        { action: 'ouvrir' },
        select(
          'customer',
          'Fiche personnelle',
          db.customers
            .filter((c) => !c.archivedOn)
            .map((c) => option(c.id, c.name))
            .join(''),
          true,
        ) +
          choose('kind', 'Demande', d.types) +
          check('name', 'Nom') +
          check('contact', 'Contact') +
          check('phone', 'Téléphone') +
          check('email', 'Courriel') +
          verified,
        'Ouvrir le suivi',
      ) +
      entries(d.requests, (x) =>
        section(
          [
            format(x.date),
            byId('customers', x.customer)?.name || 'Compte supprimé',
            x.kind,
            (x.due < now() ? 'En retard · réponse due le ' : 'Réponse due le ') + format(x.due),
          ].join(' · '),
          line('Champs vérifiés', x.fields.join(', ')) +
            (x.extended
              ? line('Prolongation', format(x.extended.date), x.extended.reason)
              : form(
                  'demande',
                  { id: x.id, version: x.version, action: 'prolonger' },
                  field(
                    'reason',
                    'Motif de prolongation à communiquer à la personne',
                    '',
                    'text',
                    'required maxlength="400"',
                  ),
                  'Prolonger de deux mois',
                )) +
            (x.kind === 'Accès'
              ? form(
                  'demande',
                  { id: x.id, version: x.version, action: 'export' },
                  verified,
                  'Vérifier l’extrait personnel',
                )
              : '') +
            form(
              'demande',
              { id: x.id, version: x.version, action: 'clore' },
              choose('outcome', 'Décision ou motif de refus', d.outcomes) + verified,
              'Clore et retirer le lien à la fiche',
            ),
        ),
      ) +
      '<h3>Décisions sans identité</h3>' +
      entries(d.closed, (x) =>
        line(format(x.date), x.kind, x.outcome, x.late ? 'Hors délai' : '', x.extended ? 'Prolongée' : ''),
      );
    const purges =
      '<h3>Derniers passages</h3>' +
      entries(d.retention.history, (x) =>
        line(new Date(x.at).toLocaleString('fr-FR'), x.ok ? 'Traitement effectué' : 'Échec à vérifier'),
      ) +
      '<h3>Prochaine échéance par type</h3>' +
      entries(d.retention.deadlines, (x) =>
        line(x.domain, x.kind, x.total + ' enregistrement(s)', format(x.next)),
      );
    const quality =
      line(
        'Comparez les fiches. Le rapprochement est une décision de contrôle. Aucun historique ne change de titulaire.',
      ) +
      entries(d.pairs, (x) =>
        section(
          { customers: 'Client', clients: 'Site', equipment: 'Série' }[x.table] + ' · ' + x.first,
          line(x.first) +
            line(x.second) +
            (x.decision
              ? line(x.decision)
              : form(
                  'comparaison',
                  { pair: x.pair },
                  choose('decision', 'Décision', ['Distincts', 'À rapprocher manuellement']),
                  'Enregistrer',
                )),
        ),
      ) +
      '<h3>Lots importés</h3>' +
      entries(d.imports, (x) =>
        line(
          format(x.date),
          x.stats.customers + ' client(s)',
          x.stats.sites + ' site(s)',
          x.stats.invalid + ' erreur(s)',
        ),
      ) +
      '<button type="button" class="btn slim" id="gv-import">Contrôler un fichier</button>';
    const tabs = ['Passations', 'Habilitations', 'Demandes de droits', 'Purges', 'Doublons et imports'];
    show(
      'Passations et contrôles',
      `<nav class="metier-bar">${tabs.map((t, i) => `<button class="btn slim ${i === index ? 'primary' : ''}" data-gv-tab="${i}">${esc(t)}</button>`).join('')}</nav><h3>${tabs[index]}</h3>${[choice + passes, audit, dsr, purges, quality][index]}${errorBox}`,
      Outils.open,
      'wide',
    );
    modal
      .querySelectorAll('[data-gv-tab]')
      .forEach((x) => (x.onclick = () => open(Number(x.dataset.gvTab)).catch(failure)));
    if ($('#gv-import')) $('#gv-import').onclick = () => Importation.open();
    modal.querySelectorAll('form[data-gv]').forEach((f) =>
      onSubmit(f, async (values) => {
        const { key, b } = actions[Number(f.dataset.gv)],
          body = { ...values, ...b };
        f.querySelectorAll('input[type=checkbox]').forEach((x) => (body[x.name] = x.checked));
        if (key === 'passation') body.version = jobs.find((j) => j.id === body.id).version;
        if (!confirm('Confirmer cette opération ?')) return;
        const result = await request('gouvernance/' + key, body);
        if (result.export) {
          show(
            'Extrait à vérifier',
            line('Contrôlez chaque champ avant la remise par canal privé.') +
              `<textarea readonly rows="8">${esc(JSON.stringify(result.export, null, 2))}</textarea>`,
            () => open(index),
          );
          return;
        }
        await refresh();
        await open(index);
      }),
    );
  }
  return { open };
})();
