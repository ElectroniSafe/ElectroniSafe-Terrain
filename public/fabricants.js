// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Fabricants = (() => {
  const fields = {
    serial: [
      'N° de série ou ID *',
      'deviceid',
      'id',
      'serialnumber',
      'serial',
      'sn',
      'serialno',
      'numerodeserie',
      'ndeserie',
      'nserie',
      'iddudispositif',
    ],
    model: [
      'Référence',
      'devicetype',
      'devicemodel',
      'model',
      'type',
      'modele',
      'reference',
      'typedispositif',
    ],
    name: ['Nom', 'devicename', 'name', 'nom', 'nomdudispositif'],
    location: ['Emplacement', 'room', 'roomname', 'location', 'emplacement', 'piece', 'lieu'],
    battery: [
      'Charge (%)',
      'battery',
      'batterylevel',
      'batterystatus',
      'batterycharge',
      'batterychargelevelpercentage',
      'charge',
      'batterie',
      'piles',
    ],
    online: [
      'Connexion',
      'online',
      'connectionstatus',
      'connection',
      'connectivity',
      'connexion',
      'deviceconnection',
      'enligne',
      'etatdeconnexion',
    ],
    fault: [
      'Anomalies',
      'malfunctions',
      'malfunction',
      'fault',
      'faults',
      'defauts',
      'defaut',
      'pannes',
      'dysfonctionnements',
      'anomalies',
    ],
    hub: [
      'Centrale ou site',
      'hubid',
      'hub',
      'central',
      'centrale',
      'objectid',
      'objectname',
      'site',
      'siteid',
      'idcentrale',
    ],
  };
  const key = (value) =>
    value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[^a-z0-9]/g, '');
  function parse(source) {
    const lines = source
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .trim()
      .replace(/^sep=.\n/i, '');
    const separators = [';', ',', '\t'];
    const first = lines.split('\n', 1)[0].replace(/"(?:[^"]|"")*"/g, '');
    const count = (separator) => first.split(separator).length;
    const separator = separators.sort((a, b) => count(b) - count(a))[0];
    let quoted = false,
      ended = false,
      value = '',
      row = [];
    const records = [];
    for (let i = 0; i <= lines.length; i++) {
      const ch = lines[i] ?? '\n';
      if (quoted) {
        if (ch !== '"') value += ch;
        else if (lines[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          ended = true;
        }
      } else if (ch === separator || ch === '\n') {
        row.push(value.trim().replace(/\s+/g, ' '));
        if (row.length > 96 || records.length > 5000)
          throw Error('Limitez le fichier à 96 colonnes et 5 000 appareils.');
        value = '';
        ended = false;
        if (ch === '\n') {
          if (row.some(Boolean)) records.push(row);
          row = [];
        }
      } else if (ch === '"' && !ended && !value) quoted = true;
      else if (ch === '"' || (ended && !/\s/.test(ch)))
        throw Error('Guillemets incorrects dans le fichier CSV.');
      else if (!ended) value += ch;
    }
    if (quoted || records.length < 2) throw Error('Sélectionnez un fichier CSV avec en-têtes et appareils.');
    const headers = records.shift();
    if (headers.some((h) => h.length > 130) || records.some((r) => r.length !== headers.length))
      throw Error('Vérifiez les en-têtes et le nombre de colonnes du fichier.');
    const mapping = {};
    for (const [name, [, ...aliases]] of Object.entries(fields)) {
      const matches = headers.map((h, i) => (aliases.includes(key(h)) ? i : -1)).filter((i) => i >= 0);
      mapping[name] = matches.length === 1 ? String(matches[0]) : '';
    }
    return { headers, records, mapping };
  }
  const empty = (s) => (/^(?:[-–—]|n\/a|unknown|inconnu)$/i.test(s) ? '' : s);
  function readRows({ records }, mapping, hub) {
    if (!mapping.serial) throw Error('Indiquez la colonne qui contient le numéro de série.');
    const indices = Object.values(mapping).filter(Boolean);
    if (new Set(indices).size !== indices.length)
      throw Error('Sélectionnez une colonne distincte pour chaque champ.');
    if (mapping.hub && !hub) throw Error('Choisissez une centrale ou un site dans le fichier.');
    const rows = [];
    for (const [i, row] of records.entries()) {
      if (mapping.hub && row[mapping.hub] !== hub) continue;
      const get = (name) => empty(row[mapping[name]] || '');
      const serial = get('serial');
      const raw = get('battery').replace(/\s*%$/, '').replace(',', '.');
      const state = key(get('online'));
      let battery = null,
        online = null;
      const faults = [];
      if (raw) {
        if (['low', 'lowbattery', 'faible', 'critical', 'critique', 'batteriefaible'].includes(key(raw)))
          faults.push('Batterie faible');
        else if (/^\d{1,3}(?:\.\d+)?$/.test(raw) && +raw <= 100) battery = +raw;
        else if (!['ok', 'good', 'normal', 'full'].includes(key(raw)))
          throw Error(`Charge non reconnue à la ligne ${i + 2}. Vérifiez la colonne ou ignorez-la.`);
      }
      if (get('online')) {
        if (
          ['true', 'online', 'connected', 'connecte', 'enligne', 'oui', 'ok'].includes(state) ||
          get('online') === '1'
        )
          online = true;
        else if (
          ['false', 'offline', 'disconnected', 'deconnecte', 'horsligne', 'non', 'lost'].includes(state) ||
          get('online') === '0'
        )
          online = false;
        else throw Error(`Connexion non reconnue à la ligne ${i + 2}. Vérifiez la colonne ou ignorez-la.`);
      }
      const issue = get('fault');
      if (issue && !/^(?:0|non|aucun|none|no|ok|no malfunctions|false)$/i.test(issue)) faults.push(issue);
      rows.push({
        serial,
        model: get('model'),
        name: get('name'),
        location: get('location'),
        battery,
        online,
        fault: faults.join(' · '),
      });
    }
    return rows;
  }
  function indicators(row) {
    const { battery, online, fault } = row;
    const labels = [];
    if (online !== null) labels.push(online ? 'En ligne' : 'Hors ligne');
    if (battery !== null) labels.push('Charge ' + battery + ' %');
    const warning = online === false || !!fault || (battery !== null && battery <= 20);
    return `<small class="${warning ? 'fab-alert' : ''}">${join(...labels, fault) || 'État non renseigné'}</small>`;
  }
  function mappingFields({ headers, mapping }) {
    return `<details open class="fab-columns"><summary>Correspondance des colonnes</summary><div>
     ${Object.entries(fields)
       .map(
         ([field, [name]]) =>
           `<label class="field"><span>${name}</span><select data-col="${field}">${option('', field === 'serial' ? 'Choisir…' : 'Ignorer')}${headers.map((header, i) => option(String(i), `${i + 1} · ${header}`, mapping[field])).join('')}</select></label>`,
       )
       .join('')}
     </div></details><div class="fab-hub"></div>`;
  }
  function history({ items }) {
    if (!items.length) return '<p>Aucun relevé enregistré pour ce site.</p>';
    return `<h3>Dernier relevé par appareil</h3>
   <p>Les données datent de la lecture ou du fichier utilisé. En orange, les défauts, les pertes de liaison et les charges de 20 % ou moins.</p>
   <div class="fab-items">${items.map((r) => `<div class="fab-line"><div><b>${join(r.brand, r.name, r.location)}</b><small>${join(r.model, r.serial)}</small>${indicators(r)}</div><small>${esc(r.source)} · Import du ${esc(new Date(r.at).toLocaleString('fr-FR'))}</small></div>`).join('')}</div>
    ${db.suspended ? '' : '<button type="button" class="btn slim" id="fab-clear">Effacer les relevés de ce site</button>'}`;
  }
  function preview({ rows }) {
    return `<h3>${rows.length} appareil(s) à vérifier</h3>
   <p>Les appareils connus conservent leurs fiches. Cochez les ajouts après vérification des séries. Seules les lignes cochées seront enregistrées.</p>
   <label class="checkbox"><input type="checkbox" id="fab-all">Tout sélectionner, ajouts compris</label>
   <div id="fab-check" class="fab-items">${rows
     .map(
       (
         r,
       ) => `<label class="fab-line${!r.warning && r.existingId ? ' fab-on' : ''}"><input type="checkbox" value="${r.index}" ${r.warning ? 'disabled' : r.existingId ? 'checked' : ''}>
   <span><b>${join(r.name, r.location)}</b><small>${join(r.model, r.serial)}</small>${indicators(r)}<small class="${r.warning ? 'fab-alert' : 'fab-result'}">${r.warning ? esc(r.warning) : r.existingId ? 'Fiche · ' + join(r.existingName, r.existingModel) : 'Nouvel appareil'}</small></span></label>`,
     )
     .join('')}</div>
   <div class="actions"><button type="button" class="btn primary" id="fab-save">Enregistrer la sélection</button></div>`;
  }
  function open(site = '') {
    if (!admin) return;
    if (!db.clients.length)
      return show('Relevés fabricants', '<p>Créez un site avant d’importer des appareils.</p>');
    show(
      'Relevés fabricants',
      `<form id="fab-form">
     <p>Consultez les relevés du site ou rapprochez une liste d’appareils par numéro de série. Terrain ne modifie aucun réglage des équipements.</p>
     ${select('clientId', 'Site de destination', option('', 'Choisir un site…') + db.clients.map((c) => option(c.id, [c.name, c.city, c.address].filter(Boolean).join(' · '), site)).join(''))}
     <section id="fab-import" hidden>
      <h3>Relever les appareils</h3>
      ${select('brand', 'Fabricant', ['Ajax', 'Hikvision', 'Dahua'].map((b) => option(b, b)).join(''))}
      <small id="fab-hint"></small>
      <button type="button" class="btn" id="fab-ajax" hidden>Lire la centrale Ajax</button>
      <div id="fab-video-box" hidden><label class="field"><span>Appareil configuré</span><select name="videoDevice"></select></label>
       <button type="button" class="btn" id="fab-video">Lire cet appareil</button></div>
      ${field('file', 'Fichier CSV UTF-8 d’un seul site', '', 'file', 'accept=".csv,.tsv,.txt,text/csv"')}
      <small>2 Mio maximum. Vérifiez les colonnes avant de transmettre les champs choisis. N’incluez aucun code d’accès.</small>
      <div id="fab-mapping"></div>
      <button id="fab-preview" disabled type="submit" class="btn">Vérifier le fichier</button>
     </section>
     <p class="error" role="alert"></p>
     <div id="fab-plan" aria-live="polite"></div><section id="fab-history"></section>
   </form>`,
      null,
      'wide',
    );
    const form = $('#fab-form'),
      f = form.elements,
      importBox = $('#fab-import'),
      mappingBox = $('#fab-mapping'),
      plan = $('#fab-plan'),
      list = $('#fab-history'),
      remote = $('#fab-ajax'),
      video = $('#fab-video'),
      videoBox = $('#fab-video-box'),
      previewFile = $('#fab-preview');
    let csv,
      ready,
      devices = [],
      revision = 0;
    const reset = () => {
      revision++;
      plan.innerHTML = '';
      form.querySelector('.error').textContent = '';
    };
    const updateSource = () => {
      const ajax = f.brand.value === 'Ajax';
      remote.hidden = !(ajax && ready);
      const visible = devices.filter((item) => item.brand === f.brand.value);
      videoBox.hidden = !visible.length;
      f.videoDevice.innerHTML = visible.map((item) => option(item.id, item.id)).join('');
      $('#fab-hint').textContent = ajax
        ? 'Dans Ajax PRO Desktop, sélectionnez « Rapport du dispositif ».' +
          (ready
            ? ' La lecture directe est aussi disponible.'
            : ' Lecture directe désactivée pour ce site.') +
          ' Identifiant Terrain du site · ' +
          f.clientId.value
        : (visible.length
            ? 'Lecture ONVIF du modèle et du numéro de série. La disponibilité indique uniquement que cet appareil a répondu.'
            : 'Lecture directe désactivée pour ce site. Utilisez un export autorisé converti au format CSV.') +
          ' Identifiant Terrain du site · ' +
          f.clientId.value;
    };
    const refresh = async () => {
      const id = f.clientId.value;
      reset();
      csv = null;
      ready = false;
      devices = [];
      f.file.value = '';
      previewFile.disabled = true;
      mappingBox.innerHTML = '';
      importBox.hidden = !id || db.suspended;
      updateSource();
      list.textContent = id ? 'Chargement…' : '';
      if (!id) return;
      try {
        const result = await request('fabricants/status/' + id);
        if (!form.isConnected || id !== f.clientId.value) return;
        ready = result.ajaxReady;
        devices = result.videoDevices || [];
        updateSource();
        list.innerHTML = history(result);
        const clear = $('#fab-clear');
        if (clear)
          clear.onclick = async () => {
            if (
              !confirm('Retirer les derniers relevés de ce site ? Les appareils resteront sur leurs fiches.')
            )
              return;
            clear.disabled = true;
            try {
              await request('fabricants/clear', { clientId: id, confirm: true });
              if (form.isConnected && id === f.clientId.value) await refresh();
            } catch (e) {
              if (form.isConnected) failure(e);
            } finally {
              clear.disabled = false;
            }
          };
      } catch (e) {
        if (form.isConnected && id === f.clientId.value) {
          list.textContent = '';
          failure(e);
        }
      }
    };
    f.clientId.onchange = refresh;
    f.brand.onchange = () => {
      reset();
      updateSource();
    };
    const mapping = () =>
      Object.fromEntries(
        [...mappingBox.querySelectorAll('[data-col]')].map((el) => [el.dataset.col, el.value]),
      );
    function hubs() {
      const column = mapping().hub;
      const target = mappingBox.querySelector('.fab-hub');
      const values = column ? [...new Set(csv.records.map((r) => r[column]).filter(Boolean))] : [];
      target.innerHTML = column
        ? select(
            'hub',
            'Centrale ou site du fichier',
            option('', 'Choisir…') + values.map((v) => option(v, v, values.length === 1 ? v : '')).join(''),
          )
        : '';
    }
    f.file.onchange = async () => {
      reset();
      csv = null;
      mappingBox.innerHTML = '';
      previewFile.disabled = true;
      const file = f.file.files[0];
      if (!file) return;
      try {
        if (file.size > 2 * 1024 * 1024) throw Error('Fichier trop volumineux. Limite de 2 Mio.');
        const buffer = await file.arrayBuffer();
        if (!form.isConnected || file !== f.file.files[0]) return;
        let source;
        try {
          source = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        } catch {
          throw Error('Enregistrez le fichier au format CSV UTF-8.');
        }
        csv = parse(source);
        mappingBox.innerHTML = mappingFields(csv);
        hubs();
        previewFile.disabled = false;
      } catch (e) {
        if (form.isConnected) failure(e);
      }
    };
    mappingBox.onchange = (e) => {
      reset();
      if (e.target.dataset.col === 'hub') hubs();
    };
    async function review(api) {
      reset();
      const current = revision;
      const clientId = f.clientId.value;
      if (!clientId) return;
      const button = api === 'video' ? video : api ? remote : previewFile;
      button.disabled = true;
      plan.textContent = 'Lecture en cours…';
      try {
        const command = api === 'video' ? 'video' : api ? 'ajax' : 'preview';
        const body =
          api === 'video'
            ? { clientId, brand: f.brand.value, deviceId: f.videoDevice.value }
            : api
              ? { clientId }
              : { clientId, brand: f.brand.value, rows: readRows(csv, mapping(), f.hub?.value) };
        const response = await request('fabricants/' + command, body);
        if (!form.isConnected || current !== revision) return;
        plan.innerHTML = preview(response);
        const inputs = plan.querySelectorAll('#fab-check input:not(:disabled)');
        const all = $('#fab-all');
        const mark = (input) => input.closest('.fab-line').classList.toggle('fab-on', input.checked);
        for (const input of inputs) input.onchange = () => mark(input);
        all.onchange = () => {
          for (const input of inputs) {
            input.checked = all.checked;
            mark(input);
          }
        };
        plan.scrollIntoView({ block: 'nearest' });
        const save = $('#fab-save');
        save.onclick = async () => {
          save.disabled = true;
          try {
            const selected = [...inputs].filter((input) => input.checked).map((input) => Number(input.value));
            if (!selected.length) throw Error('Sélectionnez au moins un appareil sans conflit.');
            const result = await request('fabricants/save', { token: response.token, selected });
            await load();
            render();
            if (form.isConnected && current === revision) {
              editing = false;
              await refresh();
            }
            toast(`${result.created} ajout(s) · ${result.recorded} relevé(s) enregistré(s)`);
          } catch (e) {
            if (form.isConnected) failure(e);
          } finally {
            save.disabled = false;
          }
        };
      } catch (e) {
        if (form.isConnected && current === revision) {
          plan.textContent = '';
          failure(e);
        }
      } finally {
        button.disabled = false;
      }
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!previewFile.disabled) void review(false);
    };
    remote.onclick = () => review(true);
    video.onclick = () => review('video');
    f.videoDevice.onchange = reset;
    void refresh();
  }
  return { open, parse, readRows };
})();
