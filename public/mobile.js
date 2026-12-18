'use strict';
const TerrainTour = (() => {
  const bytes = new TextEncoder();
  const aad = bytes.encode('ElectroniSafe Terrain / tournée locale / 1');
  const random = (n) => crypto.getRandomValues(new Uint8Array(n));
  const select = (obj, keys) =>
    Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, structuredClone(obj[k])]));
  async function derive(secret, salt) {
    if (secret.trim().length < 14 || secret.length > 256)
      throw Error('Choisissez une phrase de 14 à 256 caractères.');
    const raw = await crypto.subtle.importKey('raw', bytes.encode(secret), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
      raw,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  }
  async function seal(data, key, salt) {
    const iv = random(12);
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      bytes.encode(JSON.stringify(data)),
    );
    return { salt, iv, encrypted, rev: crypto.randomUUID() };
  }
  async function open(record, secret) {
    const key = await derive(secret, record.salt);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.iv, additionalData: aad },
      key,
      record.encrypted,
    );
    return { data: JSON.parse(new TextDecoder().decode(plain)), key };
  }
  function candidates(state) {
    if (state?.me?.role !== 'tech') return [];
    return state.jobs.filter((j) => j.userId === state.me.id && ['active', 'planned'].includes(j.status));
  }
  function prepare(state, day) {
    const jobs = candidates(state)
      .filter((j) => j.date === day)
      .sort((a, b) => a.time.localeCompare(b.time));
    if (!jobs.length) throw Error('Aucune intervention ouverte ce jour-là.');
    return {
      owner: state.me.id,
      day,
      demo: state.demo,
      created: Date.now(),
      items: jobs.map((job) => {
        const site = state.clients.find((s) => s.id === job.clientId);
        if (!site) throw Error('Site indisponible. Actualisez le planning.');
        const equipment = state.equipment
          .filter((e) => e.clientId === job.clientId)
          .map((e) =>
            select(e, ['id', 'version', 'name', 'brand', 'location', 'model', 'kind', 'serial', 'battery']),
          );
        return {
          job: select(job, [
            'id',
            'version',
            'type',
            'date',
            'time',
            'duration',
            'status',
            'summary',
            'next',
            'notes',
            'lines',
          ]),
          site: select(site, [
            'id',
            'version',
            'name',
            'address',
            'zip',
            'city',
            'phone',
            'contact',
            'notes',
          ]),
          equipment,
          dirty: false,
        };
      }),
    };
  }
  function checkOwner(data, state) {
    if (state?.me?.role !== 'tech' || state.me.id !== data.owner || state.demo !== data.demo)
      throw Error('Reconnectez-vous au compte technicien qui a préparé cette tournée.');
  }
  function upload(data, item, state) {
    checkOwner(data, state);
    if (!item.dirty) throw Error('Ce brouillon n’a pas encore été enregistré.');
    const current = candidates(state).find((j) => j.id === item.job.id);
    if (!current || current.clientId !== item.site.id)
      throw Error('Cette visite ne vous est plus attribuée ou a été clôturée. Aucun envoi.');
    const site = state.clients.find((s) => s.id === item.site.id);
    const altered = item.job.lines.some((l) => {
      const copy = item.equipment.find((e) => e.id === l.equipmentId);
      return (
        !copy ||
        !state.equipment.some(
          (e) => e.id === copy.id && e.clientId === item.site.id && e.version === copy.version,
        )
      );
    });
    if (
      !Number.isInteger(item.job.version) ||
      current.version !== item.job.version ||
      item.site.version !== site?.version ||
      altered
    )
      throw Error(
        'Le dossier a changé depuis le téléchargement. Le brouillon reste ici. Comparez les fiches et reportez les modifications manuellement.',
      );
    const payload = {
      ...current,
      offlineActor: data.owner,
      summary: item.job.summary,
      next: item.job.next,
      lines: item.job.lines,
    };
    if (bytes.encode(JSON.stringify(payload)).length > 15 * 1024 * 1024)
      throw Error('Retirez quelques photos pour passer sous la limite de 15 Mio.');
    return payload;
  }
  function cleanSerial(raw) {
    const text = raw.trim().replace(/^(?:sn|s\/n|serial):\s*/i, '');
    if (!text || text.length > 180 || /[\u0000-\u001f\u007f]/.test(text) || /^(?:\w+:|\/\/)/i.test(text))
      return '';
    return text;
  }
  return { random, prepare, derive, seal, open, candidates, checkOwner, upload, cleanSerial };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TerrainTour;

if (typeof window !== 'undefined')
  window.TerrainMobile = (() => {
    const keyName = 'jour';
    const dialog = document.createElement('dialog');
    dialog.id = 'terrain-mobile';
    dialog.setAttribute('aria-label', 'Terrain mobile');
    document.body.append(dialog);
    const el = (s) => dialog.querySelector(s);
    const button = (k, label, cls = 'btn') =>
      `<button type="button" class="${cls}" data-tour="${k}">${esc(label)}</button>`;
    const mobileIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M10 18h4"/></svg>`;
    const opener = (title) =>
      `<button type="button" data-mobile-open class="btn slim">${mobileIcon}${title}</button>`;
    const menu = () => `<div class="mobile-entry">${opener('Application mobile')}</div>`;
    const tourButton = () => `<div class="mobile-plan">${opener('Tournée hors ligne')}</div>`;
    const techSession = () => db?.me?.role === 'tech';
    let installation,
      worker,
      data,
      cryptoKey,
      record,
      selected,
      touched = false,
      busy = false,
      photosInProgress = 0;
    let timeout,
      lockAt = 0,
      dirtyServer = false;
    const serviceAvailable = window.isSecureContext && 'serviceWorker' in navigator && !!crypto.subtle;
    if (serviceAvailable)
      worker = navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .catch(() => null);
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      installation = event;
      if (el('[data-tour="install"]')) el('[data-tour="install"]').hidden = false;
    });
    window.addEventListener('appinstalled', () => {
      installation = null;
      if (el('[data-tour="install"]')) el('[data-tour="install"]').hidden = true;
    });
    // Un seul enregistrement chiffré par origine, remplacé si et seulement si la révision est intacte.
    async function storage(change, previous) {
      const database = await new Promise((resolve, reject) => {
        const req = indexedDB.open('terrain-tour-v1', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('sealed');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(Error('Le stockage local est indisponible sur cet appareil.'));
      });
      return new Promise((resolve, reject) => {
        const tx = database.transaction('sealed', change === undefined ? 'readonly' : 'readwrite');
        const table = tx.objectStore('sealed');
        const req = table.get(keyName);
        let stale = false;
        req.onsuccess = () => {
          if (change === undefined) return;
          if (req.result?.rev !== previous) {
            stale = true;
            tx.abort();
            return;
          }
          if (change === null) table.delete(keyName);
          else table.put(change, keyName);
        };
        tx.oncomplete = () => {
          database.close();
          resolve(req.result);
        };
        tx.onabort = () => {
          database.close();
          reject(
            Error(
              stale
                ? 'Une autre fenêtre a modifié la tournée. Vérifiez la dernière sauvegarde.'
                : 'Impossible de sauvegarder. Vérifiez l’espace disponible sur l’appareil.',
            ),
          );
        };
      });
    }
    function message(text) {
      const msg = el('.tour-msg');
      if (msg) {
        msg.textContent = text;
        msg.scrollIntoView({ block: 'nearest' });
      }
    }
    function renew() {
      clearTimeout(timeout);
      lockAt = Date.now() + 5 * 60 * 1000;
      if (cryptoKey) timeout = setTimeout(lock, 5 * 60 * 1000);
    }
    function clear() {
      clearTimeout(timeout);
      data = cryptoKey = record = selected = null;
      touched = false;
      dialog.replaceChildren();
    }
    function exit() {
      if (busy || photosInProgress) return;
      if (touched && !confirm('Fermer sans enregistrer le brouillon ?')) return;
      clear();
      dialog.close();
      if (dirtyServer) location.reload();
    }
    function panel(title, body, back = false) {
      dialog.innerHTML = `<div class="dialogHead">${back ? button('back', 'Retour', 'link') : ''}<h2>${esc(title)}</h2>${button('exit', 'Fermer', 'link')}</div>
    <div class="inside"><p class="tour-msg error" role="alert"></p>${body}</div>`;
      dialog.scrollTop = 0;
      renew();
    }
    async function lock() {
      if (!dialog.open) return;
      if (busy || photosInProgress) {
        timeout = setTimeout(lock, 4000);
        return;
      }
      if (touched) {
        try {
          await save(false);
        } catch {
          clear();
          await home();
          message(
            'Échec de la sauvegarde automatique. Seul le dernier enregistrement manuel reste disponible.',
          );
          return;
        }
      }
      clear();
      await home();
    }
    async function home() {
      clear();
      if (!dialog.open) dialog.showModal();
      const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
      const install = standalone
        ? '<p>Application installée sur cet appareil.</p>'
        : `<h3>Installer Terrain</h3>
   ${
     serviceAvailable
       ? `<button type="button" class="btn slim" data-tour="install" ${installation ? '' : 'hidden'}>Installer l’application</button>
    <p>Sur iPhone, ouvrez ce site dans Safari, puis choisissez Partager et Sur l’écran d’accueil. Sur Android, ouvrez le menu du navigateur et choisissez Installer l’application.</p>`
       : '<p>Utilisez un navigateur compatible et une adresse HTTPS.</p>'
   }`;
      panel('Application mobile', `<section class="vault">Lecture du coffre…</section>${install}`);
      const box = el('.vault');
      try {
        if (!serviceAvailable || !window.indexedDB)
          throw Error('Le mode hors ligne requiert HTTPS, le stockage local et un navigateur compatible.');
        record = await storage();
        if (!box.isConnected) return;
        const pass = `<label class="field"><span>Phrase secrète du téléphone</span><input id="pass" type="password" maxlength="256" minlength="14" autocomplete="new-password" placeholder="14 caractères minimum" /></label>`;
        if (record) {
          box.innerHTML = `<h3>Tournée enregistrée</h3><p>Utilisez la phrase choisie lors de la préparation. Gardez cet appareil sous votre contrôle.</p>${pass}
       <div class="directions">${button('unlock', 'Déverrouiller', 'btn primary')}</div>`;
        } else if (techSession()) {
          const dates = [...new Set(TerrainTour.candidates(db).map((j) => j.date))].sort();
          const d =
            (typeof day !== 'undefined' && dates.includes(day) ? day : null) ||
            dates.find((s) => s >= now()) ||
            dates.at(-1);
          box.innerHTML = `<h3>Préparer ma tournée</h3>${
            !d
              ? '<p>Aucune intervention ouverte.</p>'
              : `
      <p>Une journée sur cet appareil. Sites, consignes, équipements et brouillons seront chiffrés. Les anciennes photos restent sur le serveur.</p>
      <label class="field"><span>Jour de la tournée</span><select id="tour-date">${dates.map((s) => `<option value="${s}" ${s === d ? 'selected' : ''}>${longDate(s)}</option>`).join('')}</select></label>
      ${pass}
      <label class="field"><span>Confirmer la phrase secrète</span><input id="again" type="password" maxlength="256" autocomplete="new-password" /></label>
      <p>Choisissez une phrase différente du mot de passe professionnel et conservez-la. Elle est indispensable pour récupérer les brouillons. Effacez la copie après synchronisation.</p>
      ${button('prepare', 'Enregistrer la tournée', 'btn primary')}`
          }`;
        } else {
          box.innerHTML =
            '<h3>Tournée hors ligne</h3><p>Connectez-vous au profil technicien pour enregistrer une journée avant le départ. Aucun dossier n’est enregistré sur cet appareil.</p>';
        }
      } catch (e) {
        box.textContent = e.message;
      }
    }
    async function ready() {
      if (!(await worker))
        throw Error(
          'Le service hors ligne n’est pas disponible. Vérifiez la connexion et actualisez la page.',
        );
      let timer;
      try {
        await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(Error('Téléchargement de l’application incomplet. Réessayez en ligne.')),
              15000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    async function prepare() {
      const pass = el('#pass').value;
      if (pass !== el('#again').value) throw Error('Les deux phrases ne correspondent pas.');
      const tourDay = el('#tour-date').value;
      await ready();
      const state = await request('state');
      if (!techSession() || state.me?.id !== db.me.id) throw Error('Reconnectez-vous au compte technicien.');
      const tour = TerrainTour.prepare(state, tourDay);
      const salt = TerrainTour.random(16);
      const key = await TerrainTour.derive(pass, salt);
      const sealed = await TerrainTour.seal(tour, key, salt);
      await storage(sealed, undefined);
      cryptoKey = key;
      record = sealed;
      data = tour;
      list('La tournée est disponible hors connexion.');
    }
    async function unlock() {
      const input = el('#pass');
      let opened;
      try {
        opened = await TerrainTour.open(record, input.value);
      } catch {
        throw Error('Phrase incorrecte ou copie locale illisible.');
      } finally {
        input.value = '';
      }
      if (db?.me) TerrainTour.checkOwner(opened.data, db);
      data = opened.data;
      cryptoKey = opened.key;
      list();
    }
    function list(note = '') {
      selected = null;
      touched = false;
      panel(
        'Tournée hors ligne',
        `<div class="tour-heading"><h3>${longDate(data.day)}</h3>${button('lock', 'Verrouiller', 'link')}</div>
    ${note ? `<p class="done">${esc(note)}</p>` : ''}
    <p>Copie du ${format(iso(new Date(data.created)))} à ${new Date(data.created).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}. Le coffre se verrouille après cinq minutes sans action. Enregistrez avant de quitter.</p>
    ${data.items
      .map(
        (item, i) => `<section class="tour-row">
    <button type="button" class="row" data-tour="edit" data-n="${i}"><strong>${esc(item.job.time)}</strong>
    <span class="info"><b>${esc(item.site.name)}</b><small>${join(item.job.type, item.site.city)}</small></span>${icon('chevron-right')}</button>
    ${item.dirty ? `<button type="button" class="btn slim" data-tour="sync" data-n="${i}">${icon('arrow-up-right', 16)} Synchroniser le brouillon</button>` : ''}</section>`,
      )
      .join('')}
    <p>Seuls les brouillons choisis seront envoyés. Terminez et signez l’intervention en ligne. Le chronomètre se commande en ligne et continue de tourner s’il a déjà été lancé.</p>
    <div class="directions">${button('remove', 'Effacer cette tournée', 'link tour-remove')}</div>`,
      );
    }

    function previewsFor(n) {
      return selected.job.lines[n].photos
        .map((src, i) =>
          src.startsWith('data:image/jpeg;base64,')
            ? `<span><img src="${esc(src)}" alt="Photo ${i + 1}"><button type="button" class="ib" data-tour="delete" data-n="${n}" data-photo="${i}" aria-label="Retirer la photo">${icon('x')}</button></span>`
            : `<small>Photo ${i + 1} conservée sur le serveur.</small>`,
        )
        .join('');
    }
    function editCopy(n) {
      const item = structuredClone(data.items[n]);
      selected = item;
      touched = false;
      const { site, job, equipment } = item;
      const previous = job.lines;
      job.lines = equipment.map(
        (e) =>
          previous.find((l) => l.equipmentId === e.id) || {
            equipmentId: e.id,
            action: '',
            photos: [],
            battery: false,
          },
      );
      panel(
        'Brouillon local',
        `<div class="site"><h2>${esc(site.name)}</h2><p>${esc(fullAddress(site))}<br>${join(site.contact, site.phone)}</p><b>${join(job.time, job.type)}</b></div>
    ${job.notes || site.notes ? `<p class="preserve">${esc([site.notes, job.notes].filter(Boolean).join('\n'))}</p>` : ''}
    <h3>Travaux par équipement</h3>
    ${
      equipment.some((e) => e.serial)
        ? `<label class="btn slim">${icon('camera', 16)} Trouver par code-barres<input type="file" accept="image/*" capture="environment" data-find hidden></label>
    <p id="tour-search-status" role="status"></p>`
        : ''
    }
    <p>Ne photographiez que les pièces. Les photos restent protégées avec le brouillon.</p>
    ${equipment
      .map((e, i) => {
        const l = job.lines[i];
        return `<details class="workline" ${l.action || l.photos.length || l.battery ? 'open' : ''}>
        <summary><span class="info"><b>${esc(e.name)}</b><small>${join(e.brand, e.model, e.serial, e.location)}</small></span>${icon('chevron-down')}</summary>
        ${e.battery ? `<small>Dernières piles · ${format(e.battery)}</small>` : ''}
        ${field('offline-' + i, 'Travail effectué', l.action, 'area', 'maxlength="5000"')}${check('cell-' + i, 'Piles remplacées', l.battery)}
        <div class="photos" id="localphotos-${i}">${previewsFor(i)}</div>
        <div class="directions"><label class="btn slim">${icon('camera')}Photo<input type="file" accept="image/*" capture="environment" data-n="${i}" hidden></label>
        <label class="btn slim">${icon('image')}Galerie<input type="file" accept="image/*" multiple data-n="${i}" hidden></label></div></details>`;
      })
      .join('')}
    ${field('local-summary', 'Conclusion', job.summary, 'area', 'maxlength="10000"')}
    ${field('local-next', 'Prochaine maintenance souhaitée', job.next, 'date', `min="${shift(job.date, 1)}"`)}
    <div class="actions sticky">${button('save', 'Enregistrer sur ce téléphone', 'btn primary')}</div>`,
        true,
      );
    }
    async function findEquipment(input) {
      if (!input.files.length) return;
      const notice = el('#tour-search-status');
      notice.textContent = 'Lecture locale…';
      photosInProgress++;
      try {
        const code = await decodePhoto(input.files[0]);
        if (!input.isConnected) return;
        const matches = selected.equipment
          .map((e, i) => ({ e, i }))
          .filter(({ e }) => code && e.serial?.trim().toLowerCase() === code.toLowerCase());
        if (matches.length !== 1) {
          notice.textContent = !code
            ? 'Code illisible. Cadrez une étiquette à la fois.'
            : matches.length
              ? 'Plusieurs matériels portent ce numéro. Vérifiez la référence.'
              : 'Aucun matériel de cette visite ne porte ce numéro.';
          return;
        }
        const { e, i } = matches[0];
        const row = el(`[name="offline-${i}"]`).closest('details');
        row.open = true;
        row.scrollIntoView({ block: 'center' });
        notice.textContent = 'Matériel identifié · ' + e.name;
      } catch {
        notice.textContent = 'Photo non lisible. Réessayez ou sélectionnez le matériel dans la liste.';
      } finally {
        photosInProgress--;
        input.value = '';
      }
    }
    async function collect(input) {
      const n = Number(input.dataset.n);
      const target = selected.job.lines[n].photos;
      photosInProgress++;
      try {
        for (const f of input.files) {
          if (target.length >= 6) throw Error('Six photos maximum par référence.');
          const image = await convertPhoto(f);
          if (!input.isConnected) return;
          target.push(image);
          touched = true;
          el('#localphotos-' + n).innerHTML = previewsFor(n);
        }
      } catch (e) {
        message(e.message);
      } finally {
        photosInProgress--;
        input.value = '';
      }
    }
    async function replace(data) {
      const encrypted = await TerrainTour.seal(data, cryptoKey, record.salt);
      await storage(encrypted, record.rev);
      record = encrypted;
    }
    async function save(render = true) {
      const item = structuredClone(selected);
      const next = el('[name=local-next]');
      if (!next.checkValidity()) throw Error('La prochaine date doit suivre celle de la visite.');
      item.job.summary = el('[name=local-summary]').value;
      item.job.next = next.value;
      item.job.lines = item.job.lines
        .map((l, i) => ({
          ...l,
          action: el(`[name=offline-${i}]`).value.trim(),
          battery: el(`[name=cell-${i}]`).checked,
        }))
        .filter((l) => l.action || l.battery || l.photos.length);
      if (new TextEncoder().encode(JSON.stringify(item.job)).length > 14 * 1024 * 1024)
        throw Error('Ce brouillon dépasse 14 Mio. Retirez quelques photos.');
      item.dirty = true;
      const updated = { ...data, items: data.items.map((o) => (o.job.id === item.job.id ? item : o)) };
      await replace(updated);
      data = updated;
      if (render) list('Brouillon chiffré sur cet appareil. Synchronisez-le au retour du réseau.');
    }
    async function sync(i) {
      const item = data.items[i];
      if (
        !confirm(
          `Envoyer les travaux et les photos du site « ${item.site.name} » puis retirer cette visite de la tournée locale ?`,
        )
      )
        return;
      const current = await request('state');
      const body = TerrainTour.upload(data, item, current);
      if ((await storage())?.rev !== record.rev)
        throw Error('Copie modifiée dans un autre onglet. Rouvrez la tournée.');
      await request('jobs/' + item.job.id, body, 'PUT');
      dirtyServer = true;
      const updated = { ...data, items: data.items.filter((o) => o !== item) };
      try {
        if (updated.items.length) {
          await replace(updated);
          data = updated;
          list('Brouillon transmis. Contrôlez et clôturez la visite en ligne.');
        } else {
          await storage(null, record.rev);
          clear();
          panel(
            'Synchronisation terminée',
            '<p>Le brouillon a été transmis et la copie locale supprimée. Ouvrez la visite en ligne pour la contrôler et la clôturer.</p>' +
              button('exit', 'Retour au planning', 'btn primary'),
          );
        }
      } catch {
        throw Error(
          'Envoi validé. La copie locale n’a pas pu être retirée. Vérifiez le dossier en ligne puis effacez la copie.',
        );
      }
    }
    async function handle(target) {
      const n = Number(target.dataset.n);
      switch (target.dataset.tour) {
        case 'install':
          if (installation) {
            await installation.prompt();
            installation = null;
            target.hidden = true;
          }
          break;
        case 'prepare':
          return prepare();
        case 'unlock':
          return unlock();
        case 'edit':
          return editCopy(n);
        case 'save':
          return save();
        case 'back':
          if (!touched || confirm('Quitter le brouillon sans enregistrer ?')) list();
          break;
        case 'sync':
          return sync(n);
        case 'remove':
          if (
            confirm(
              'Supprimer définitivement la tournée locale, y compris les brouillons et photos non envoyés ?',
            )
          ) {
            await storage(null, record.rev);
            await home();
          }
          break;
        case 'delete':
          selected.job.lines[n].photos.splice(Number(target.dataset.photo), 1);
          el('#localphotos-' + n).innerHTML = previewsFor(n);
          touched = true;
          break;
      }
    }
    dialog.addEventListener('click', async (e) => {
      e.stopPropagation();
      renew();
      const target = e.target.closest('button[data-tour]');
      if (!target || busy) return;
      if (photosInProgress) return message('Traitement de la photo en cours.');
      if (target.dataset.tour === 'exit') return exit();
      if (target.dataset.tour === 'lock') return lock();
      busy = true;
      dialog.inert = true;
      try {
        await handle(target);
      } catch (error) {
        message(
          error.message === 'Failed to fetch'
            ? 'Réseau indisponible. Reconnectez-vous pour synchroniser.'
            : error.message,
        );
      } finally {
        busy = false;
        dialog.inert = false;
      }
    });
    dialog.addEventListener('input', (event) => {
      event.stopPropagation();
      renew();
      if (selected && !event.target.matches('[data-find]')) touched = true;
    });
    dialog.addEventListener('change', (event) => {
      event.stopPropagation();
      if (event.target.matches('[data-find]')) findEquipment(event.target);
      else if (event.target.type === 'file') collect(event.target);
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      exit();
    });
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && cryptoKey && Date.now() >= lockAt) lock();
    });
    window.addEventListener('beforeunload', (event) => {
      if (touched || busy) {
        event.preventDefault();
        event.returnValue = true;
      }
    });
    window.addEventListener('pagehide', () => {
      clear();
      dialog.close();
    });
    document.addEventListener('click', (event) => {
      if (event.target.closest('[data-mobile-open]')) home();
    });
    async function unavailable() {
      if (!app.querySelector('[data-mobile-open]')) {
        app.insertAdjacentHTML(
          'beforeend',
          `<div class="mobile-entry offline">${opener('Ouvrir la tournée hors ligne')} <button type="button" class="btn slim" data-retry>Réessayer la connexion</button></div>`,
        );
        app.querySelector('[data-retry]').onclick = () => location.reload();
      }
      // Le Wi-Fi local peut être actif alors que le serveur est hors de portée.
      if (!dialog.open && (!navigator.onLine || (serviceAvailable && (await storage().catch(() => null))))) {
        if (!dialog.open) home();
      }
    }
    window.addEventListener('DOMContentLoaded', () => {
      if (!navigator.onLine && !dialog.open) home();
    });

    let decoder;
    async function scanner() {
      if (!decoder)
        decoder = new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = '/scanner.js';
          script.onload = () => resolve(window.ZXing);
          script.onerror = () => {
            decoder = null;
            reject(Error('Lecteur indisponible. Saisissez le numéro manuellement.'));
          };
          document.head.append(script);
        });
      return decoder;
    }
    async function decodePhoto(file) {
      if (!file?.type.startsWith('image/') || file.size > 25 * 1024 * 1024)
        throw Error('Choisissez une image de moins de 25 Mo.');
      const z = await scanner();
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      try {
        // Éviter la détection externe. Les pixels restent dans ce navigateur.
        const cv = document.createElement('canvas');
        const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
        cv.width = Math.max(1, Math.round(bitmap.width * scale));
        cv.height = Math.max(1, Math.round(bitmap.height * scale));
        cv.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0, cv.width, cv.height);
        const hints = new Map([[z.DecodeHintType.TRY_HARDER, true]]);
        const luminance = new z.HTMLCanvasElementLuminanceSource(cv);
        for (const mode of [z.HybridBinarizer, z.GlobalHistogramBinarizer]) {
          const reader = new z.MultiFormatReader();
          try {
            const result = reader.decode(new z.BinaryBitmap(new mode(luminance)), hints);
            return TerrainTour.cleanSerial(result.getText());
          } catch {
            /* Une seconde binarisation aide quand le contraste est faible. */
          } finally {
            reader.reset();
          }
        }
        return '';
      } finally {
        bitmap.close();
      }
    }
    function serial(form) {
      const input = form.elements.serial;
      if (!input || input.disabled || form.querySelector('.serial-scan')) return;
      const box = document.createElement('div');
      box.className = 'serial-scan';
      box.innerHTML = `<button type="button" class="link">${icon('camera', 16)} Scanner</button>
    <button type="button" class="link">Photo existante</button>
    <input type="file" accept="image/*" capture="environment" hidden aria-label="Photographier le code-barres">
    <input type="file" accept="image/*" hidden aria-label="Choisir la photo du code-barres">
    <span role="status"></span>`;
      input.closest('label').insertAdjacentElement('afterend', box);
      const target = box.querySelector('span');
      const triggers = Array.from(box.querySelectorAll('button'));
      box.querySelectorAll('input').forEach((picker, i) => {
        triggers[i].onclick = () => picker.click();
        picker.addEventListener('change', async () => {
          if (!picker.files.length) return;
          triggers.forEach((b) => (b.disabled = true));
          target.textContent = 'Lecture sur cet appareil…';
          try {
            const code = await decodePhoto(picker.files[0]);
            if (!input.isConnected) return;
            if (!code) {
              target.textContent = 'Aucun numéro lisible. Cadrez un seul code-barres bien éclairé.';
              return;
            }
            if (confirm(`Numéro lu sur l’étiquette\n${code}\nUtiliser ce numéro de série ?`)) {
              input.value = code;
              input.dispatchEvent(new Event('input', { bubbles: true }));
              target.textContent = 'Vérifiez le numéro avant d’enregistrer.';
            } else target.textContent = 'Numéro inchangé.';
          } catch {
            target.textContent = 'Photo non lisible. Réessayez ou saisissez le numéro.';
          } finally {
            picker.value = '';
            triggers.forEach((b) => (b.disabled = false));
          }
        });
      });
    }
    return { menu, tourButton, unavailable, serial };
  })();
