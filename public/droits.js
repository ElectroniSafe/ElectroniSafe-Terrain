// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const Droits = (() => {
  // Seules les deux portées ont une valeur plus précise que oui ou non.
  const scopes = { voir_sites: 'ouverts', voir_historique_site: 'miens' };
  const groups = [
    [
      'Argent',
      'wallet',
      [
        [
          'voir_tarifs_montants',
          'Voir les tarifs et les montants',
          'Affiche le tarif horaire, l’estimation du chronomètre et les montants des rapports.',
        ],
        [
          'voir_contrats',
          'Consulter les contrats',
          'Donne accès à la liste et au détail des contrats du site.',
        ],
        [
          'voir_paiements',
          'Voir les paiements',
          'Affiche la somme à encaisser et indique si le client a payé.',
        ],
      ],
    ],
    [
      'Clients et sites',
      'map-pin',
      [
        [
          'voir_sites',
          'Voir tous les sites',
          'Sans cette option, seuls les sites de ses interventions en cours ou prévues sont visibles.',
        ],
        [
          'voir_coordonnees_client',
          'Voir les coordonnées du client',
          'Affiche le nom du contact, son téléphone et son adresse e-mail.',
        ],
        [
          'voir_historique_site',
          'Voir tout l’historique du site',
          'Sans cette option, le technicien voit uniquement ses propres interventions passées.',
        ],
        [
          'creer_modifier_sites_clients',
          'Gérer les clients et les sites',
          'Permet de créer et de modifier les fiches client et les sites.',
        ],
      ],
    ],
    [
      'Planning',
      'calendar-days',
      [
        [
          'voir_planning_equipe',
          'Voir le planning de l’équipe',
          'Affiche aussi les rendez-vous des autres intervenants.',
        ],
        [
          'creer_modifier_rendez_vous',
          'Organiser les rendez-vous',
          'Permet de créer et de modifier des rendez-vous sur les sites accessibles.',
        ],
      ],
    ],
    [
      'Matériel',
      'box',
      [
        [
          'ajouter_materiel_en_visite',
          'Ajouter du matériel en visite',
          'Permet d’enregistrer un nouvel équipement sur le site pendant une intervention.',
        ],
        [
          'remplacer_materiel',
          'Remplacer un équipement',
          'Permet de préparer un remplacement pendant l’intervention.',
        ],
        [
          'modifier_cartes_sim',
          'Modifier les cartes SIM',
          'Affiche les numéros de carte SIM des équipements et permet de les mettre à jour.',
        ],
        [
          'modifier_catalogue',
          'Modifier le catalogue',
          'Permet de gérer les modèles de matériel utilisés par toute l’équipe.',
        ],
      ],
    ],
    [
      'Rapports',
      'file-text',
      [
        [
          'cloturer_sans_signature',
          'Clôturer sans signature',
          'Permet de terminer la visite sans recueillir la signature du client.',
        ],
        [
          'envoyer_rapport_client',
          'Envoyer le rapport au client',
          'Permet de déclencher l’envoi du rapport par e-mail.',
        ],
        [
          'telecharger_pdf',
          'Télécharger les rapports PDF',
          'Permet d’enregistrer sur l’appareil une copie du rapport.',
        ],
        [
          'exporter_consommations',
          'Exporter les consommations',
          'Permet de télécharger le relevé des piles et des batteries utilisées.',
        ],
      ],
    ],
    [
      'Hors ligne',
      'navigation',
      [
        [
          'tournee_hors_ligne',
          'Préparer une tournée hors ligne',
          'Permet de conserver sur l’appareil les visites du jour pour les consulter sans réseau.',
        ],
      ],
    ],
  ];
  const keys = groups.flatMap(([, , items]) => items.map(([key]) => key));
  const checked = (value) => value === true || value === 'tous';
  const value = (key, enabled) => (scopes[key] ? (enabled ? 'tous' : scopes[key]) : enabled);
  const available = () => admin && db.permissions;
  const team = () => db.users.filter((u) => u.role === 'tech');
  const profileById = (id) => db.permissions.profiles.find((p) => p.id === id);
  const assignment = (id) =>
    Object.prototype.hasOwnProperty.call(db.permissions.assignments, id)
      ? db.permissions.assignments[id]
      : { profile: 'technicien', overrides: {} };
  const assignedCount = (id) => team().filter((u) => assignment(u.id).profile === id).length;
  const settingsLink = () =>
    available() ? btn('droits:open', 'Droits des techniciens', 'hard-hat', 'btn droits-settings') : '';
  const fiche = (id) =>
    available() && id && byId('users', id)?.role === 'tech'
      ? btn('droits:fiche:' + id, 'Droits du technicien', 'hard-hat', 'btn droits-fiche')
      : '';

  function open() {
    const profiles = db.permissions.profiles
      .map((p) => {
        const info = [p.id === 'technicien' ? 'Par défaut' : '', many(assignedCount(p.id), 'technicien')];
        return act(
          'droits:profile:' + p.id,
          `<span class="tile blue">${icon('users')}</span>
        <span class="info"><b>${esc(p.name)}</b><small>${join(...info)}</small></span>${icon('pencil', 16)}`,
          'row',
        );
      })
      .join('');
    const people = team()
      .map((u) => {
        const { profile, overrides } = assignment(u.id);
        const n = Object.keys(overrides).length;
        return act(
          'droits:person:' + u.id,
          `${avatar(u)}
        <span class="info"><b>${esc(u.name)}</b><small>${join(profileById(profile).name, n ? many(n, 'exception') : '', u.active ? '' : 'Inactif')}</small></span>${icon('chevron-right')}`,
          'row',
        );
      })
      .join('');
    show(
      'Droits des techniciens',
      `<div class="droits-list">
      <div class="droits-heading"><h3>Profils</h3>${btn('droits:new', 'Nouveau profil', 'plus')}</div>
      <p>Les nouveaux techniciens reçoivent le profil Technicien. Modifiez un profil pour tous ceux qui l’utilisent ou adaptez les droits d’une seule personne.</p>
      ${profiles}
      <h3>Par technicien</h3>${people || '<p>Créez un compte dans Équipe pour lui attribuer un profil.</p>'}
      <p class="droits-note">La gestion des comptes, les paramètres, les droits et le journal restent réservés au responsable.</p>
    </div>`,
      settings,
    );
  }

  function boxes(rights, individual) {
    return groups
      .map(
        ([title, glyph, items]) => `<fieldset class="droits-group">
      <legend>${icon(glyph, 17)}${title}</legend><div class="droits-grid">
      ${items
        .map(
          ([key, label, detail]) => `<div class="droits-rule">
        <label><input type="checkbox" name="${key}" ${checked(rights[key]) ? 'checked' : ''} aria-labelledby="dr-${key}" aria-describedby="dr-text-${key}">
          <span><b id="dr-${key}">${label}</b><small id="dr-text-${key}">${detail}</small></span>
        </label>
        ${individual ? `<button type="button" class="link" data-reset="${key}" aria-label="Revenir au profil pour « ${label} »" hidden><span></span>Revenir au profil</button>` : ''}
      </div>`,
        )
        .join('')}</div>
    </fieldset>`,
      )
      .join('');
  }

  function editor(title, head, rights, back, individual = false) {
    show(
      title,
      `<form id="droits-editor">${errorBox}${head}${boxes(rights, individual)}
      <div class="actions sticky">${btn('close', 'Annuler')}${submit('Enregistrer')}</div>
    </form>`,
      back,
      'wide',
    );
    return $('#droits-editor');
  }

  async function save(form, operation, data) {
    await request('droits/' + operation, data);
    try {
      await load();
    } catch {
      if (form.isConnected) hide();
      toast('Droits enregistrés. Actualisez la page pour voir les changements.');
      return;
    }
    render();
    if (form.isConnected) leave(true);
    toast(operation === 'profile' ? 'Profil enregistré' : 'Droits du technicien enregistrés');
  }

  function editProfile(id) {
    const { version } = db.permissions;
    const profile = profileById(id || 'technicien');
    if (!profile) return;
    const preset = ['technicien', 'chef', 'apprenti'].includes(id);
    const heading = preset
      ? `<h3>${esc(profile.name)}</h3>`
      : field('name', 'Nom du profil', id ? profile.name : '', 'text', 'required maxlength="80"');
    const info = id
      ? `Ce profil s’applique à ${many(assignedCount(id), 'technicien')}. Les exceptions individuelles restent prioritaires.`
      : 'Les cases reprennent les droits du profil Technicien. Adaptez-les avant d’enregistrer.';
    const form = editor(
      id ? 'Modifier le profil' : 'Nouveau profil',
      heading + `<p>${info}</p>`,
      profile.rights,
      open,
    );
    onSubmit(form, (data) => {
      const rights = Object.fromEntries(
        keys.map((key) => [key, value(key, Object.prototype.hasOwnProperty.call(data, key))]),
      );
      const name = preset ? profile.name : data.name.trim();
      return save(form, 'profile', { ...(id ? { id } : {}), name, rights, version });
    });
  }

  function editPerson(user, back) {
    const { profiles, version } = db.permissions;
    const assigned = assignment(user.id);
    let profile = profileById(assigned.profile);
    const overrides = { ...assigned.overrides };
    const options = profiles.map((p) => option(p.id, p.name, profile.id)).join('');
    const head = `<div class="contact">${avatar(user)}<b>${esc(user.name)}</b></div>
      ${select('profile', 'Profil', options)}
      <p>Chaque case suit le profil choisi. Modifiez-la pour faire une exception pour cette personne. Les exceptions restent prioritaires si vous changez de profil.</p>
      <div class="droits-summary"><b role="status"></b>
        <button type="button" class="link" data-reset="all">Retirer les exceptions</button>
      </div>`;
    const form = editor('Droits du technicien', head, { ...profile.rights, ...overrides }, back, true);
    const summary = form.querySelector('.droits-summary');
    function update() {
      const n = Object.keys(overrides).length;
      summary.querySelector('b').textContent = n ? many(n, 'exception') : 'Tous les droits suivent le profil';
      summary.querySelector('button').hidden = !n;
      for (const key of keys) {
        const input = form.elements[key];
        const reset = form.querySelector(`[data-reset="${key}"]`);
        input.checked = checked(overrides[key] ?? profile.rights[key]);
        reset.hidden = !Object.prototype.hasOwnProperty.call(overrides, key);
        if (!reset.hidden) {
          reset.querySelector('span').textContent = scopes[key]
            ? 'Portée modifiée'
            : input.checked
              ? 'Accordé ici'
              : 'Refusé ici';
        }
      }
    }
    update();
    form.onchange = ({ target }) => {
      const key = target.name;
      if (key === 'profile') profile = profiles.find((p) => p.id === target.value);
      else if (keys.includes(key)) {
        const next = value(key, target.checked);
        if (next === profile.rights[key]) delete overrides[key];
        else overrides[key] = next;
      }
      update();
    };
    form.onclick = (event) => {
      const reset = event.target.closest('button[data-reset]');
      if (!reset) return;
      const key = reset.dataset.reset;
      if (key === 'all') {
        for (const k of keys) delete overrides[k];
        form.elements.profile.focus();
      } else {
        delete overrides[key];
        form.elements[key].focus();
      }
      editing = true;
      update();
    };
    onSubmit(form, () => save(form, 'assign', { id: user.id, profile: profile.id, overrides, version }));
  }

  function action(k, id) {
    if (!available()) return;
    if (k === 'open') return open();
    if (k === 'new') return editProfile();
    if (k === 'profile' && id) return editProfile(id);
    const user = byId('users', id);
    if (user?.role !== 'tech') return;
    if (k === 'person') return editPerson(user, open);
    if (k === 'fiche') {
      if (editing && !confirm('Ouvrir les droits sans enregistrer les modifications de la fiche ?')) return;
      const back = modalBack;
      return editPerson(user, () => edit('users', id, '', {}, back));
    }
  }
  return { settings: settingsLink, fiche, action };
})();
