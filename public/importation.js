// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Importation = (() => {
  const action = (path, body) => request('importation/' + path, body);
  const back = (label) => btn('close', label);
  const small = (id, text) => `<button id="${id}" class="btn slim" type="button">${esc(text)}</button>`;
  function open(input = {}) {
    if (!admin) return;
    const modes =
      option('sites', 'Clients et sites', input.mode || 'sites') +
      option('customers', 'Clients seuls', input.mode);
    const delimiters = [
      ['auto', 'Automatique'],
      [';', 'Point-virgule'],
      [',', 'Virgule'],
      ['tab', 'Tabulation'],
    ]
      .map(([key, title]) => option(key, title, input.separator === '\t' ? 'tab' : input.separator || 'auto'))
      .join('');
    show(
      'Importer des clients et des sites',
      `<form id="im-start">
 <h3>1 · Préparer le tableau</h3>
 <p>Choisissez un CSV UTF-8 ou copiez les cellules de votre tableur, avec leurs en-têtes. Limites par import de 500 lignes et 1 Mio.</p>
 <div class="grid">${select('mode', 'Contenu', modes)}${select('separator', 'Séparateur', delimiters)}
 <label class="field span"><span>Fichier facultatif</span><input type="file" id="im-file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"></label>
 ${field('source', 'Tableau à vérifier', input.source || '', 'area', 'rows="7" required spellcheck="false" placeholder="Client ; Site ; Adresse ; Code postal ; Ville"', true)}
 </div>
 <p>${small('im-template', 'Télécharger un modèle CSV')}</p>
 <p>Le tableau sera envoyé uniquement à votre serveur Terrain pour vérification. Excluez les codes d’accès et les données inutiles. Aucune adresse ne sera transmise à un service de cartographie.</p>
 ${errorBox}<div class="actions">${back('Annuler')}${submit('Vérifier les colonnes')}</div>
 </form>`,
      null,
      'wide',
    );
    const form = $('#im-start'),
      f = form.elements;
    $('#im-template').onclick = () => {
      const header =
        f.mode.value === 'sites'
          ? 'Client;Site;Adresse;Code postal;Ville;Pays;Contact;Téléphone;Courriel;Maintenance (minutes);Installation (minutes)'
          : 'Client;Adresse;Code postal;Ville;Contact;Téléphone;Courriel';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF', header, '\r\n'], { type: 'text/csv;charset=utf-8' }));
      a.download = 'Modele-Terrain.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const file = $('#im-file');
    file.onchange = async () => {
      const selected = file.files[0];
      if (!selected) return;
      const save = form.querySelector('button[type="submit"]');
      save.disabled = true;
      try {
        if (selected.size > 1048576) throw Error('Limitez le fichier à 1 Mio.');
        const bytes = await selected.arrayBuffer();
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (f.source.value && !confirm('Remplacer le tableau affiché par le fichier sélectionné ?')) return;
        f.source.value = text;
        form.querySelector('.error').textContent = '';
        editing = true;
      } catch (e) {
        if (form.isConnected)
          failure(
            e instanceof TypeError
              ? Error('Fichier illisible. Exportez au format CSV UTF-8 ou collez les cellules.')
              : e,
          );
      } finally {
        file.value = '';
        save.disabled = false;
      }
    };
    onSubmit(form, async (raw) => {
      const body = {
        mode: raw.mode,
        separator: raw.separator === 'tab' ? '\t' : raw.separator,
        source: raw.source,
      };
      const result = await action('inspect', body);
      if (form.isConnected) map(body, result);
    });
  }
  function map(body, info, selection = info.mapping) {
    show(
      'Associer les colonnes',
      `<form id="im-map"><h3>2 · Vérifier ${info.count} ligne(s)</h3>
 <p>Le nom du client est requis. ${body.mode === 'sites' ? 'Pour chaque site, indiquez aussi l’adresse et la ville. Sans nom de site, Terrain reprend le nom du client.' : ''} Une colonne ignorée ne sera pas enregistrée.</p>
 <div class="grid">${info.header
   .map(
     (label, i) => `<label class="field"><span>${i + 1} · ${esc(label || 'Sans en-tête')}</span>
 <select name="col"><option value="">Ignorer</option>${info.columns.map((c) => option(c.key, c.label, selection[i])).join('')}</select>
 <small>${esc(info.sample[i] || '—')}</small></label>`,
   )
   .join('')}</div>
 ${errorBox}<div class="actions">${back('Modifier le tableau')}${submit('Voir l’aperçu')}</div></form>`,
      () => open(body),
      'wide',
    );
    const form = $('#im-map');
    onSubmit(form, async () => {
      const mapping = new FormData(form).getAll('col');
      const result = await action('preview', { ...body, mapping });
      if (form.isConnected) preview(body, info, mapping, result);
    });
  }
  function preview(body, info, mapping, result) {
    const { stats, lines, token } = result;
    const summary = `${stats.customers} client(s) à créer · ${stats.sites} site(s) à créer · ${stats.linked} client(s) existant(s) à rattacher`;
    const excluded = stats.duplicates + stats.invalid;
    show(
      'Vérifier l’import',
      `<form id="im-apply">
 <h3>3 · Confirmer les créations</h3>
 ${result.already ? '<p role="status">Lot déjà importé le ' + esc(format(result.already)) + '. Aucune nouvelle création. Corrigez les lignes refusées dans un fichier distinct.</p>' : ''}
 <p>${esc(summary)}</p>
 <p>${stats.duplicates} doublon(s) et ${stats.invalid} erreur(s) à écarter. Aucune fiche existante ne sera remplacée.</p>
 ${body.mode === 'sites' ? '<p>Vérifiez les rattachements par nom avant de confirmer. Les numéros et adresses de la fiche client existante restent inchangés.</p>' : ''}
 <label class="field"><span>Filtrer les résultats</span><select id="im-filter"><option value="all">Toutes les lignes</option><option value="problem">Doublons et erreurs</option><option value="linked">Rattachements</option><option value="new">Créations</option></select></label>
 <div id="im-rows" tabindex="0" role="region" aria-label="Résultats de l’import" style="max-height:34vh;overflow:auto;margin-block:12px;border-block:1px solid var(--stroke)"></div>
 ${
   token
     ? `<p>Cet aperçu reste valable dix minutes.</p>
 ${stats.linked ? '<label class="checkbox"><input type="checkbox" name="attach" required> Je valide les rattachements aux clients existants.</label>' : ''}
 ${excluded ? '<label class="checkbox"><input type="checkbox" name="skip" required> J’accepte d’ignorer les doublons et les lignes en erreur.</label>' : ''}
 <label class="checkbox"><input type="checkbox" name="confirm" required> Je confirme les créations affichées.</label>`
     : '<p>Aucune ligne à importer. Corrigez le tableau ou les correspondances.</p>'
 }
 ${errorBox}<div class="actions">${back('Modifier les colonnes')}${token ? submit('Importer les lignes valides') : ''}</div></form>`,
      () => map(body, info, mapping),
      'wide',
    );
    const form = $('#im-apply'),
      filter = $('#im-filter');
    filter.onchange = () => {
      const rows = lines.filter(
        (row) =>
          filter.value === 'all' ||
          (filter.value === 'problem'
            ? ['invalid', 'duplicate'].includes(row.status)
            : row.status === filter.value),
      );
      $('#im-rows').innerHTML =
        rows
          .map((row) => {
            const bad = ['invalid', 'duplicate'].includes(row.status);
            return `<div style="padding:10px 0;border-bottom:1px solid var(--stroke)">
 <b>${join('Ligne ' + row.line, row.customer, row.site !== row.customer ? row.site : '')}</b>
 ${row.address ? `<div>${esc(row.address)}</div>` : ''}<div style="color:${bad ? '#ffc579' : 'var(--mint)'}">${esc(row.note)}</div></div>`;
          })
          .join('') || '<p>Aucune ligne dans cette catégorie.</p>';
    };
    filter.onchange();
    if (token)
      onSubmit(form, async (data) => {
        const saved = await action('apply', {
          token,
          confirm: !!data.confirm,
          skip: !!data.skip,
          attach: !!data.attach,
        });
        if (!form.isConnected) return;
        hide();
        await load();
        render();
        show(
          'Import terminé',
          `<p>${saved.customers} client(s) et ${saved.sites} site(s) créés.</p>
 <p>${saved.invalid + saved.duplicates} ligne(s) ignorée(s).</p>
 ${saved.sites ? '<p>Pour préparer les tournées, vérifiez les adresses dans les fiches puis utilisez les réglages des tournées pour recalculer les positions.</p>' : ''}
 <div class="actions">${back('Fermer')}</div>`,
        );
      });
  }
  return { open };
})();
