// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Patrimoine = (() => {
  const api = (key, b) => request('patrimoine/' + key, b);
  const date = (d) => (d ? format(d) : 'inconnue');
  const line = (...pieces) => `<p>${join(...pieces)}</p>`;
  const title = (t) => `<h3>${esc(t)}</h3>`;
  const block = (t) => `<div class="pt-text">${esc(t)}</div>`;
  const row = (h, b, a = '') =>
    `<article class="pt-card"><strong>${esc(h)}</strong>${b}${a ? `<div class="metier-bar">${a}</div>` : ''}</article>`;
  const all = (rows, fn, msg = 'Aucun résultat.') => rows.map(fn).join('') || line(msg);
  const name = (e) => [e.name, e.brand, e.model, e.location, e.serial].filter(Boolean).join(' · ');
  const byId = (rows, id) => rows.find((x) => x.id === id);
  const pick = (k, label, rows, fn = (x) => x.name, selected = '') =>
    select(k, label, option('', 'Choisir…') + rows.map((x) => option(x.id, fn(x), selected)).join(''));
  const choices = (k, l, rows, v = rows[0]) => select(k, l, rows.map((x) => option(x, x, v)).join(''));
  const must = (k, l, v = '', type = 'text') => field(k, l, v, type, 'required', type === 'area');
  const qty = (min = 1, v = '') => field('qty', 'Quantité', v, 'number', `min="${min}" max="99999" required`);
  const confirmBox = (t) => check('confirm', t);
  const note = line('N’inscrivez aucun code ni identifiant de connexion.');
  function offline(data, id) {
    if (!data || !Array.isArray(data.docs)) return '';
    const docs = data.docs.filter((x) => x.clientId === id);
    const now = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
    const list = docs
      .map(
        (x) =>
          `<details class="pt-card"><summary>${join(x.title, `v${x.revision}`)}</summary>${data.until > Date.now() && x.validUntil >= now ? line('Valide jusqu’au ' + date(x.validUntil)) + block(x.body) : line('Document expiré. Rechargez la tournée en ligne.')}</details>`,
      )
      .join('');
    return (
      list +
      (data.skipped ? line('Certaines fiches dépassent la taille de la copie. Consultez-les en ligne.') : '')
    );
  }
  let epoch = 0;
  function dismiss() {
    if (modal.open && modal.querySelector('.patrimoine')) {
      epoch++;
      hide();
    }
  }
  window.addEventListener('offline', dismiss);
  window.addEventListener('pagehide', dismiss);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !admin) dismiss();
  });
  function part(t, html, back, actions = []) {
    show(t, `<div class="patrimoine">${html}${errorBox}</div>`, back, 'wide');
    const node = modal.querySelector('.patrimoine');
    node.addEventListener('click', async (e) => {
      const target = e.target.closest('button[data-pt]');
      if (!target || target.disabled) return;
      target.disabled = true;
      try {
        await actions[Number(target.dataset.pt)]();
      } catch (err) {
        if (node.isConnected) failure(err);
      } finally {
        target.disabled = false;
      }
    });
    return node;
  }
  function pad(form) {
    const canvas = form.querySelector('canvas'),
      ctx = canvas.getContext('2d');
    let strokes = [],
      current;
    const mark = (e) => {
      const b = canvas.getBoundingClientRect();
      return [
        Math.max(0, Math.min(canvas.width, Math.round(((e.clientX - b.left) * canvas.width) / b.width))),
        Math.max(0, Math.min(canvas.height, Math.round(((e.clientY - b.top) * canvas.height) / b.height))),
      ];
    };
    ctx.lineWidth = 2;
    canvas.onpointerdown = (e) => {
      if (current) return;
      canvas.setPointerCapture(e.pointerId);
      current = [mark(e)];
      strokes.push(current);
      ctx.beginPath();
      ctx.moveTo(...current[0]);
    };
    canvas.onpointermove = (e) => {
      if (!current || !canvas.hasPointerCapture(e.pointerId)) return;
      const p = mark(e);
      current.push(p);
      ctx.lineTo(...p);
      ctx.stroke();
    };
    canvas.onlostpointercapture =
      canvas.onpointerup =
      canvas.onpointercancel =
        () => {
          current = null;
        };
    form.querySelector('[data-clear]').onclick = () => {
      strokes = [];
      current = null;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
    return () => strokes;
  }
  function preview(content, back) {
    const node = part(
      'Relire le dossier de remise',
      block(content) + '<button class="btn primary" type="button" data-file>Télécharger ce texte</button>',
      back,
    );
    node.querySelector('[data-file]').onclick = () => {
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
      link.href = url;
      link.download = 'dossier-remise.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
  }
  async function open(page = 'sites', id = '') {
    if (!db?.suite) return;
    const index = ++epoch,
      who = db.me.id;
    const d = await api('state');
    const s = id && (await api('site/' + encodeURIComponent(id)));
    if (index !== epoch || who !== db.me?.id) return;
    const actions = [];
    const btn = (label, action, primary = false) =>
      `<button class="btn slim${primary ? ' primary' : ''}" type="button" data-pt="${actions.push(action) - 1}">${esc(label)}</button>`;
    const back = () => open(page, id);
    const edit = (label, path, fields = '', base = {}, text = 'Valider') => {
      const root = part(label, `<form class="metier-form">${fields}${submit(text)}</form>`, back);
      const form = root.querySelector('form');
      if (['asset', 'trace'].includes(path) && window.TerrainMobile) window.TerrainMobile.serial(form);
      const ink = path === 'lend' && pad(form);
      onSubmit(form, async (raw) => {
        form.querySelectorAll('input[type="checkbox"]').forEach((x) => {
          raw[x.name] = x.checked;
        });
        form.querySelectorAll('input[type="number"]').forEach((x) => {
          raw[x.name] = x.valueAsNumber;
        });
        const body = { ...base, ...raw, version: (s || d).version };
        if (s) body.clientId = s.clientId;
        if (path === 'inventorygroup') {
          body.counts = base.ids.map((itemId, i) => ({ itemId, qty: raw['level' + i] }));
          delete body.ids;
        }
        if (ink) body.signature = { name: raw.name, strokes: ink() };
        if (path === 'export') body.documents = new FormData(form).getAll('documents');
        const result = await api(path, body);
        if (!root.isConnected || who !== db.me?.id) return;
        if (path === 'export') return preview(result.content, () => edit(label, path, fields, base, text));
        await back();
      });
    };
    const formBtn = (label, path, fields, base, text) =>
      btn(label, () => edit(label, path, fields, base, text));
    const erase = (kind, x) =>
      formBtn(
        'Supprimer',
        'erase',
        line('Retrait définitif', x.title || x.device || x.body),
        { kind, id: x.id },
        'Confirmer la suppression',
      );
    const view = { d, s, who, btn, edit, formBtn, erase };
    const tabs = { sites: ['Interventions', sites], handover: ['Passations', handovers] };
    if (d.admin)
      Object.assign(tabs, {
        models: ['Références', models],
        analysis: ['Fiabilité', analysis],
        knowledge: ['Procédures', knowledge],
        purchases: ['Achats', purchases],
        depots: ['Dépôts', depots],
        recalls: ['Rappels', recalls],
        workshop: ['Prêt et atelier', workshop],
      });
    const tab = tabs[page] || tabs.sites;
    const nav = `<nav class="metier-bar" aria-label="Parc et atelier">${Object.entries(tabs)
      .map(([k, [t]]) => btn(t, () => open(k), t === tab[0]))
      .join('')}</nav>`;
    const node = part(
      s ? s.name : 'Parc et atelier',
      s ? sitePage(view) : nav + tab[1](view),
      s ? () => open(page) : null,
      actions,
    );
    const search = node.querySelector('[data-filter]');
    if (search)
      search.oninput = () =>
        node.querySelectorAll('.pt-card').forEach((x) => {
          x.hidden = !x.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
        });
  }
  const filter =
    '<label class="field"><span>Filtrer cette liste</span><input type="search" data-filter></label>';
  function sites({ d, btn }) {
    return (
      title('Dossier du site') +
      line('Matériel, lots posés, documents et raccordements autorisés.') +
      filter +
      all(d.sites, (x) =>
        row(
          x.name,
          '',
          btn('Ouvrir le site', () => open('sites', x.id)),
        ),
      )
    );
  }
  function sitePage({ d, s, formBtn: ask, erase }) {
    const options = pick('equipmentId', 'Élément du site', s.devices, name);
    const device = (e) => {
      const x = s.admin && e,
        v = x?.local || {};
      const cycles = s.cycles
        .filter((c) => c.equipmentId === e.id)
        .map((c) => {
          const choices = s.jobs.map((j) => {
            const pending = s.pending.some((p) => p.jobId === j.id && p.cycleId === c.id);
            const label = `${j.time} · ${j.type} · ${pending ? 'Annuler' : 'Confirmer'} le remplacement`;
            return ask(
              label,
              'cycle',
              line(c.component, name(e)) +
                line(
                  'Décrivez aussi les travaux sur la ligne de ce matériel. Le cycle sera actualisé à la clôture de la visite.',
                ) +
                (pending ? '' : confirmBox('Je confirme le remplacement effectif de ce composant.')),
              { id: c.id, jobId: j.id, cancel: pending },
            );
          });
          return line(c.component, 'Dernier repère ' + date(c.base)) + choices.join('');
        })
        .join('');
      const details = x
        ? ask(
            'Relevé de version',
            'device',
            line(name(e)) +
              field('generation', 'Génération', v.generation) +
              field('firmware', 'Version relevée', v.firmware) +
              choices(
                'environment',
                'Environnement',
                ['Non précisé', 'Intérieur', 'Extérieur', 'Milieu humide', 'Milieu poussiéreux'],
                v.environment,
              ),
            { equipmentId: e.id },
          )
        : '';
      return row(
        name(e),
        line(v.generation, v.environment, v.firmware) + (x ? line(...x.alerts) : '') + cycles,
        details,
      );
    };
    const articles = all(
      s.articles,
      (x) =>
        row(
          x.title,
          line(
            name(
              byId(d.models || s.devices, x.catalogId) ||
                s.devices.find((e) => e.catalogId === x.catalogId) ||
                {},
            ),
            `v${x.revision}`,
            'Valide jusqu’au ' + date(x.validUntil),
          ) + block(x.body),
          ask(
            'Proposer une correction',
            'suggestion',
            note + must('body', 'Proposition à relire', x.body, 'area'),
            { id: x.id },
          ),
        ),
      'Aucune procédure validée pour ce matériel.',
    );
    let out =
      title('Matériel et composants') +
      (s.devices.length && (s.jobs.length || s.admin)
        ? ask(
            'Scanner un lot posé',
            'trace',
            line('Saisir une seule fois après la pose. Le stock est débité par le circuit habituel.') +
              options +
              must('serial', 'Lot') +
              qty(1, 1),
          )
        : '') +
      all(s.devices, device) +
      title('Procédures du site') +
      articles;
    if (!s.technical)
      return (
        out + line('Les documents internes et raccordements nécessitent une autorisation du responsable.')
      );
    if (s.admin)
      out += `<details class="pt-card"><summary>Accès technique du site</summary>${line('L’accès exige aussi le droit de voir le site. Il expire après 90 jours.')}${all(
        s.users,
        (u) => {
          const rule = s.grants.find((g) => g.userId === u.id);
          return ask(
            (rule ? 'Retirer · ' : 'Autoriser · ') + u.name,
            'grant',
            line(
              rule
                ? 'Retirer cet accès'
                : 'Autoriser la consultation des documents internes et raccordements du site',
              u.name,
            ),
            { userId: u.id },
          );
        },
      )}</details>`;
    const wire = (x = {}) =>
      ask(
        x.id ? 'Actualiser la liaison' : 'Ajouter une liaison',
        'network',
        note +
          pick('equipmentId', 'Appareil', s.devices, name, x.equipmentId) +
          field('cabinet', 'Coffret ou panneau', x.cabinet) +
          field('port', 'Port', x.port) +
          field('cable', 'Repère du câble', x.cable) +
          field('net', 'Réseau déclaré', x.net) +
          field('ip', 'Adresse IPv4 déclarée', x.ip) +
          field('area', 'Groupe ou pièce', x.area) +
          field('zone', 'Zone ou entrée', x.zone) +
          (x.id
            ? confirmBox('Raccordement vérifié sur place. Conserver le précédent dans l’historique.')
            : ' '),
        { id: x.id },
      );
    out +=
      title('Raccordements') +
      (s.admin && s.devices.length ? wire() : '') +
      all(s.links, (x) =>
        row(
          x.device,
          line(x.location, x.cabinet, x.port, x.cable, x.net, x.ip, x.area, x.zone) +
            (x.alert ? line('⚠ Correspondance à vérifier') : '') +
            s.history
              .filter((y) => y.lineId === x.id)
              .map((y) =>
                line(
                  'Avant le ' + date(y.date),
                  y.device,
                  y.location,
                  y.cabinet,
                  y.port,
                  y.cable,
                  y.net,
                  y.ip,
                  y.area,
                  y.zone,
                ),
              )
              .join(''),
          s.admin ? wire(x) + erase('network', x) : '',
        ),
      );
    const folder = (x = {}) =>
      ask(
        x.id ? 'Nouvelle version' : 'Valider un document',
        'folder',
        note +
          line(
            'Saisie de texte ou référence interne autorisée. Conservez le même intitulé, bâtiment et type pour une nouvelle version.',
          ) +
          choices(
            'category',
            'Classement',
            ['Plan', 'Réception', 'Schéma', 'Notice', 'Essais', 'Garantie', 'Réserve'],
            x.category,
          ) +
          must('building', 'Bâtiment', x.building) +
          must('title', 'Titre', x.title) +
          must('body', 'Texte vérifié', x.body, 'area') +
          check('shared', 'Proposer dans le dossier client, sauf plans et schémas') +
          confirmBox('J’ai vérifié le droit de transmission et l’absence de données internes.'),
      );
    out += title('Documents par bâtiment') + (s.admin ? folder() : '');
    const grouped = [...s.docs]
      .reverse()
      .sort((a, b) => a.building.localeCompare(b.building, 'fr') || a.title.localeCompare(b.title, 'fr'));
    const seen = new Set();
    out += all(grouped, (x) => {
      const id = JSON.stringify([x.category, x.title.toLowerCase(), x.building.toLowerCase()]);
      const last = !seen.has(id);
      seen.add(id);
      return row(
        `${x.building} · ${x.category} · ${x.title}`,
        line(
          `v${x.revision}`,
          date(x.date),
          last ? 'Dernière version' : 'Archive',
          x.shared ? 'Partage autorisé' : 'Interne',
        ) + block(x.body),
        s.admin ? (last ? folder(x) : '') + erase('document', x) : '',
      );
    });
    if (s.admin && s.eligible.length)
      out += ask(
        'Composer le dossier client',
        'export',
        line('Sélectionnez les versions à prévisualiser. Aucun envoi automatique.') +
          s.docs
            .filter((x) => s.eligible.includes(x.id))
            .map(
              (x) =>
                `<label class="checkbox"><input type="checkbox" name="documents" value="${esc(x.id)}">${join(x.building, x.title, 'v' + x.revision)}</label>`,
            )
            .join(''),
        {},
        'Prévisualiser',
      );
    return out;
  }
  function models({ d, formBtn: ask, btn }) {
    return (
      title('Références documentées') +
      line('Les versions différentes appellent une vérification humaine. Aucun accès aux équipements.') +
      filter +
      all(
        d.models,
        (c) => {
          const v = d.reviews.find((x) => x.catalogId === c.id) || {};
          const list = d.devices.filter((e) => !e.retired && e.catalogId === c.id);
          const affected = list.filter((x) => x.alerts.length);
          const target = `<label class="field"><span>Alternative</span><select name="target">${
            option('', 'Aucune') +
            d.models
              .filter((m) => m.id !== c.id)
              .map((m) => option(m.id, name(m), v.target))
              .join('')
          }</select></label>`;
          const change = ask(
            'Documenter',
            'model',
            line(name(c)) +
              field('sale', 'Fin de vente confirmée', v.sale, 'date') +
              field('support', 'Fin de support confirmée', v.support, 'date') +
              choices('parts', 'Pièces', ['Non vérifié', 'Disponibles', 'Indisponibles'], v.parts) +
              field('firmware', 'Version de référence', v.firmware) +
              must('source', 'Source vérifiée', v.source) +
              must('known', 'Vérifiée le', v.known || d.date, 'date') +
              target +
              field(
                'conditions',
                'Contraintes et preuve · centrale, alimentation, liaison, accessoires',
                v.conditions,
                'area',
                '',
                true,
              ) +
              check('verified', 'Compatibilité vérifiée', v.verified),
            { catalogId: c.id },
          );
          const campaign = affected.length
            ? ask(
                'Préparer une campagne',
                'campaign',
                all(affected, (e) =>
                  line(
                    e.site,
                    e.location,
                    e.serial,
                    e.candidate,
                    e.verified ? 'Compatibilité documentée' : 'Compatibilité à vérifier',
                  ),
                ) +
                  must('description', 'Objet des propositions') +
                  confirmBox('Préparer un brouillon par site, sans envoi.'),
                { catalogId: c.id },
              )
            : '';
          return row(
            name(c),
            line(
              'Fin de vente ' + date(v.sale),
              'Fin de support ' + date(v.support),
              v.parts,
              v.firmware,
              v.source,
              v.known && date(v.known),
            ) +
              line(v.conditions) +
              all(
                list,
                (e) =>
                  line(
                    e.site,
                    e.location,
                    e.serial,
                    e.local?.firmware,
                    ...e.alerts,
                    e.candidate,
                    e.candidate && (e.verified ? 'Compatibilité documentée' : 'Compatibilité non vérifiée'),
                  ) + btn('Voir le site', () => open('models', e.clientId)),
                'Aucun appareil actif associé.',
              ) +
              d.proposals
                .filter((p) => p.catalogId === c.id)
                .map((p) =>
                  line(
                    'Brouillon',
                    date(p.date),
                    byId(d.sites, p.clientId)?.name,
                    p.description,
                    p.equipment.length + ' appareil(s)',
                  ),
                )
                .join(''),
            change + campaign,
          );
        },
        'Renseignez le catalogue de l’entreprise.',
      )
    );
  }
  function analysis({ d }) {
    return (
      title('Défauts et durées observés') +
      line(
        'Historique conservé des visites terminées. Les durées de vie se limitent aux appareils déposés et datés. Ces observations ne prédisent aucune panne.',
      ) +
      all(d.history, (x) =>
        row(
          x.label,
          line(
            `${x.units} appareil(s)`,
            `${x.visits} ligne(s)`,
            `${x.defects} défaut(s)`,
            `${x.replaced} remplacement(s)`,
            x.first && date(x.first),
            x.last && date(x.last),
          ) +
            line(
              x.lives
                ? `${Math.round(x.days / x.lives)} jours de moyenne sur ${x.lives} dépose(s)`
                : 'Durée de vie inconnue',
              x.lives < 3 ? 'Échantillon insuffisant' : ' ',
            ),
        ),
      ) +
      title('Consommables jusqu’au ' + date(d.horizon)) +
      line(
        'La prévision estime les délais observés à partir de trois intervalles pour un même modèle. Les réservations sont déjà déduites du stock libre. Aucune commande automatique.',
      ) +
      all(d.demand, (x) =>
        row(
          `${x.kind} · ${x.ref}`,
          line(`${x.scheduled} à échéance`, `${x.estimated} estimés`, `${x.unknown} non datés`) +
            line(
              x.tracked
                ? `${x.free} libres · ${x.reserved} réservés · ${x.incoming} commandés`
                : 'Stock non référencé',
              `Besoin net ${x.net}`,
            ),
        ),
      )
    );
  }
  function knowledge({ d, formBtn: ask, erase }) {
    const edit = (x = {}, p) =>
      ask(
        p ? 'Relire et publier' : x.id ? 'Réviser' : 'Publier une procédure',
        'article',
        note +
          (x.id ? line(x.title) : pick('catalogId', 'Référence', d.models, name) + must('title', 'Titre')) +
          must('body', 'Procédure validée', p?.body || x.body, 'area') +
          must('validUntil', 'Valable jusqu’au', x.validUntil, 'date') +
          check('offline', 'Autoriser dans la tournée hors ligne', x.offline),
        { catalogId: x.catalogId, title: x.title, suggestionId: p?.id },
      );
    return (
      title('Procédures par référence') +
      edit() +
      filter +
      all(d.articles, (x) =>
        row(
          x.title,
          line(
            name(byId(d.models, x.catalogId) || {}),
            `v${x.revision}`,
            'Validité ' + date(x.validUntil),
            x.offline ? 'Hors ligne' : 'En ligne',
          ) +
            block(x.body) +
            d.suggestions
              .filter((p) => p.articleId === x.id)
              .map(
                (p) =>
                  line('Suggestion pour la version ' + p.revision) +
                  block(p.body) +
                  (x.revision === p.revision ? edit(x, p) : '') +
                  erase('suggestion', p),
              )
              .join(''),
          edit(x) + erase('article', x),
        ),
      )
    );
  }
  function purchases({ d, formBtn: ask }) {
    return (
      title('Achats à partir des devis acceptés') +
      line(
        'Les commandes validées apparaissent dans la logistique. Les quantités libres du dépôt principal puis les commandes ouvertes couvrent les besoins par ordre d’acceptation.',
      ) +
      all(d.quotes, (x) =>
        row(
          x.number,
          x.unmatched.map((t) => line('À rapprocher du stock', t)).join('') +
            all(
              x.lines,
              (y) =>
                line(
                  y.ref,
                  `${y.qty} à poser`,
                  `${y.held} réservés`,
                  `${y.free} disponibles`,
                  `${y.incoming} commandés`,
                ) +
                (y.buy
                  ? ask(
                      `Commander ${y.buy} × ${y.ref}`,
                      'order',
                      line(x.number, y.supplier, y.ref, `${y.buy} à acheter`) +
                        (y.supplier ? '' : must('supplier', 'Fournisseur')) +
                        must('expected', 'Livraison attendue', '', 'date') +
                        confirmBox('Enregistrer cette commande dans la logistique.'),
                      { id: x.id, itemId: y.itemId },
                    )
                  : line('Besoin couvert')),
            ),
        ),
      )
    );
  }
  function handovers({ d, who, formBtn: ask }) {
    const options = d.admin && d.places.filter((p) => p.driver);
    const newBtn = options.length
      ? ask(
          'Préparer une passation',
          'handover',
          pick('place', 'Véhicule', options, (x) => x.label) +
            pick(
              'userId',
              'Nouveau conducteur',
              d.users.filter((u) => !options.some((p) => p.driver === u.id)),
            ) +
            must('remarks', 'Écarts constatés lors du comptage, ou aucun', '', 'area'),
        )
      : '';
    return (
      title('Changement de conducteur') +
      newBtn +
      line('Les deux conducteurs vérifient le chargement avant la remise du véhicule.') +
      all(d.handovers, (x) =>
        row(
          x.label,
          line(x.remarks) +
            all(x.snapshot, (y) => line(y.kind, y.ref, y.qty + ' unités'), 'Aucun chargement.') +
            line(
              d.admin && byId(d.users, x.from)?.name,
              d.admin && byId(d.users, x.to)?.name,
              `${x.agreed.length} sur 2 confirmations`,
            ),
          ([x.from, x.to].includes(who) && !x.agreed.includes(who)
            ? ask(
                'Confirmer ma passation',
                'accept',
                line(x.label, x.remarks) + confirmBox('Je confirme le contenu et les écarts.'),
                { id: x.id },
              )
            : '') +
            (d.admin ? ask('Annuler la passation', 'accept', line(x.label), { id: x.id, cancel: true }) : ''),
        ),
      )
    );
  }
  function depots({ d, formBtn: ask }) {
    const place = (id) => byId(d.places, id)?.label || 'Lieu indisponible';
    const options = (k) => pick(k, k === 'from' ? 'Départ' : 'Arrivée', d.places, (x) => x.label);
    const item = pick('itemId', 'Article', d.items, (x) => [x.kind, x.ref].join(' · '));
    const depot = ask('Nouveau dépôt', 'depot', must('label', 'Nom du dépôt'));
    const transfer = ask('Expédier', 'transfer', options('from') + options('to') + item + qty());
    const families = (p) =>
      [...new Set(p.levels.map((i) => i.kind))]
        .map((kind) => {
          const items = p.levels.filter((i) => i.kind === kind);
          return items.length <= 100
            ? ask(
                'Compter la famille · ' + kind,
                'inventorygroup',
                line(p.label, 'Compter chaque référence avant validation.') +
                  items
                    .map((i, n) => field('level' + n, i.ref, '', 'number', 'min="0" max="99999" required'))
                    .join(''),
                { place: p.id, kind, ids: items.map((x) => x.id) },
                'Soumettre les relevés',
              )
            : '';
        })
        .join('');
    const groups = d.places
      .map((p) =>
        row(
          p.label,
          line(p.driver && byId(d.users, p.driver)?.name) +
            families(p) +
            p.levels
              .map((i) => {
                const base = { place: p.id, itemId: i.id };
                const count = ask(
                  'Compter',
                  'inventory',
                  line(p.label, i.kind, i.ref) + qty(0),
                  base,
                  'Soumettre le relevé',
                );
                const reserve =
                  p.driver === undefined && d.jobs.length
                    ? ask(
                        'Réserver',
                        'reserve',
                        line(p.label, i.ref, 'Mettre zéro pour libérer la réservation de cette visite.') +
                          pick('jobId', 'Intervention', d.jobs, (j) => date(j.date) + ' · ' + j.site) +
                          qty(0),
                        base,
                      )
                    : '';
                return `<div class="pt-count">${line(i.kind, i.ref, `${i.qty} en stock`, `${i.free} libres`, `${i.held} réservés`, i.locked ? 'Quarantaine' : '')}<div class="metier-bar">${count}${reserve}</div></div>`;
              })
              .join(''),
        ),
      )
      .join('');
    return (
      title('Dépôts et véhicules') +
      depot +
      transfer +
      title('En transit') +
      all(d.transit, (x) =>
        row(
          `${x.qty} × ${x.ref}`,
          line(place(x.from), 'vers ' + place(x.to), date(x.sent)),
          ask('Confirmer la réception', 'receive', line(x.ref, place(x.to)), { id: x.id }) +
            ask('Renvoyer au départ', 'receive', line(x.ref, place(x.from)), { id: x.id, return: true }),
        ),
      ) +
      title('Comptages à valider') +
      all(d.counts, (x) =>
        row(
          x.ref,
          line(place(x.place), date(x.date), `Compté ${x.measured}`, `Attendu ${x.quantity}`),
          ask(
            'Vérifier',
            'adjust',
            line(x.ref, 'Un mouvement depuis le comptage exige un nouveau relevé.') +
              must('motif', 'Justification') +
              confirmBox('Valider la quantité comptée') +
              check('cancel', 'Écarter ce relevé sans correction'),
            { id: x.id },
          ),
        ),
      ) +
      title('Stocks et inventaire') +
      filter +
      groups
    );
  }
  function recalls({ d, formBtn: ask }) {
    return (
      title('Lots et quarantaine') +
      line(
        'Les références rappelées sont bloquées jusqu’au retrait physique des pièces restantes. Terminez les transferts avant retrait.',
      ) +
      filter +
      all(d.lots, (x) => {
        const left = x.qty - x.used - (x.removed || 0);
        const control = !x.recalled
          ? ask('Rappeler ce lot', 'recall', line(x.code, x.ref) + must('reason', 'Motif du rappel'), {
              id: x.id,
            })
          : left > 0
            ? ask(
                'Tracer un retrait',
                'release',
                line(x.ref, x.code) +
                  pick('place', 'Lieu du retrait', d.places, (p) => p.label) +
                  qty() +
                  must('proof', 'Justificatif du retrait') +
                  confirmBox('Unités physiquement retirées du stock.'),
                { id: x.id },
              )
            : '';
        const affected = d.traces
          .filter((y) => y.lotId === x.id)
          .map(
            (y) =>
              line(y.site, y.model, date(y.date)) +
              d.replies
                .filter((r) => r.traceId === y.id)
                .map((r) => line(date(r.at), r.action, r.note, r.date && date(r.date)))
                .join('') +
              ask(
                'Suivre la réponse',
                'reply',
                line(y.site, 'Le choix Visite proposée crée une visite non affectée dans le planning.') +
                  choices('action', 'Suite', ['À contacter', 'Accord', 'Refus', 'Visite proposée']) +
                  field('date', 'Date de visite', '', 'date') +
                  must('note', 'Observation'),
                { id: y.id },
              ),
          )
          .join('');
        return row(
          `${x.code} · ${x.ref}`,
          line(
            x.recalled ? 'Rappel enregistré' : 'Lot actif',
            x.reason,
            `${left} à localiser`,
            `${x.used} posées`,
          ) + affected,
          control,
        );
      })
    );
  }
  function workshop({ d, formBtn: ask }) {
    const labels = {
      retour: 'Enregistrer le retour',
      validation: 'Valider le contrôle',
      envoi: 'Envoyer en atelier',
      diagnostic: 'Noter le diagnostic',
      devis: 'Saisir le devis',
      réception: 'Réceptionner',
    };
    const steps = {
      disponible: ['envoi'],
      prêté: ['retour'],
      'à contrôler': ['validation', 'envoi'],
      expédié: ['diagnostic'],
      diagnostiqué: ['devis', 'réception'],
      chiffré: ['réception'],
    };
    return (
      title('Prêts et réparations') +
      ask('Inscrire une série', 'asset', must('model', 'Modèle') + must('serial', 'Numéro de série')) +
      filter +
      all(d.assets, (x) => {
        const actions = (steps[x.state] || [])
          .map((action) =>
            ask(
              labels[action],
              'repair',
              line(x.model, x.serial) +
                must('note', 'Observations', '', 'area') +
                (action === 'devis' ? must('cents', 'Coût en centimes', '', 'number') : '') +
                (action === 'réception' ? field('serial', 'Nouvelle série en cas d’échange') : '') +
                (['retour', 'validation'].includes(action)
                  ? confirmBox(
                      action === 'retour'
                        ? 'Retour physique confirmé'
                        : 'Contrôle effectué et pièce remise en service',
                    )
                  : ' '),
              { id: x.id, action },
            ),
          )
          .join('');
        const loan =
          x.state === 'disponible'
            ? ask(
                'Prêter',
                'lend',
                line(x.model, x.serial, 'Prêt du ' + date(d.date)) +
                  pick('clientId', 'Site bénéficiaire', d.sites) +
                  must('due', 'Retour prévu', '', 'date') +
                  must('condition', 'État au départ') +
                  must('name', 'Signataire du bon') +
                  '<canvas class="pt-sign" aria-label="Signature du client" width="800" height="240"></canvas><button type="button" class="btn slim" data-clear>Effacer la signature</button>' +
                  confirmBox('Je confirme le prêt et le délai de restitution.'),
                { id: x.id },
              )
            : '';
        const receipts = d.loans
          .filter((y) => y.assetId === x.id)
          .map(
            (y) =>
              line(
                y.serial,
                byId(d.sites, y.clientId)?.name,
                y.condition,
                date(y.date),
                y.returned
                  ? 'Rendu le ' + date(y.returned)
                  : (y.due <= d.date ? 'À récupérer · ' : 'Prévu le ') + date(y.due),
              ) +
              `<a class="btn slim" href="/api/patrimoine/loanpdf/${encodeURIComponent(y.id)}">Bon signé PDF</a>`,
          )
          .join('');
        const history = d.repairs
          .filter((y) => y.assetId === x.id)
          .map((y) =>
            line(
              date(y.date),
              y.action,
              y.note,
              y.serial,
              y.next,
              Number.isInteger(y.cents) ? `${(y.cents / 100).toFixed(2)} €` : '',
            ),
          )
          .join('');
        return row(`${x.model} · ${x.serial} · ${x.state}`, receipts + history, loan + actions);
      })
    );
  }
  return { open, offline };
})();
