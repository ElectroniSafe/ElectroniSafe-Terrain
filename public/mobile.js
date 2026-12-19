// SPDX-License-Identifier: AGPL-3.0-only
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
    if (record.blocked && record.scope) throw Error('Tournée verrouillée. Reconnectez-vous en ligne.');
    const key = await derive(secret, record.salt);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.iv, additionalData: aad },
      key,
      record.encrypted,
    );
    return { data: JSON.parse(new TextDecoder().decode(plain)), key };
  }
  function authorized(state) {
    const me = state?.me;
    return (
      me?.role === 'tech' &&
      me.active !== false &&
      (me.rights === undefined || me.rights?.tournee_hors_ligne === true)
    );
  }
  function candidates(state) {
    if (!authorized(state)) return [];
    return state.jobs.filter(
      (j) => j.userId === state.me.id && !j.archivedOn && ['active', 'planned'].includes(j.status),
    );
  }
  function prepare(state, day) {
    const contacts = state?.me?.rights?.voir_coordonnees_client === true;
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
          .filter((e) => e.clientId === job.clientId && !e.retiredOn && !e.archivedOn)
          .map((e) =>
            select(e, [
              'id',
              'version',
              'name',
              'brand',
              'location',
              'model',
              'kind',
              'serial',
              'battery',
              'accumulator',
              'power',
            ]),
          );
        return {
          job: {
            ...select(job, [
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
            ]),
            // Le serveur conserve le détail du remplacement. Le téléphone
            // garde seulement un repère pour exclure l'appareil des lots.
            lines: job.lines.map((line) => {
              const copy = select(line, ['equipmentId', 'action', 'photos', 'battery', 'changes']);
              if (line.replacement) copy.replacement = { description: 'Remplacement prévu' };
              return copy;
            }),
          },
          site: select(site, [
            'id',
            'version',
            'name',
            'address',
            'zip',
            'city',
            ...(contacts ? ['phone', 'contact', 'notes'] : []),
          ]),
          equipment,
          dirty: false,
        };
      }),
    };
  }
  function checkOwner(data, state) {
    if (!authorized(state) || state.me.id !== data.owner || state.demo !== data.demo)
      throw Error('Reconnectez-vous au compte technicien qui a préparé cette tournée.');
    if (hasContacts(data) && !state.me.rights?.voir_coordonnees_client)
      throw Error('Accès aux coordonnées retiré. La tournée reste verrouillée.');
  }
  function hasContacts(data) {
    return data.items.some(({ site }) => !!(site.phone || site.contact || site.notes));
  }
  // Le téléphone peut réexaminer l'accès au prochain contact avec le serveur,
  // même quand le coffre est fermé, sans stocker les identifiants en clair.
  async function fingerprint(salt, ...values) {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      bytes.encode(JSON.stringify([[...salt], ...values])),
    );
    return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  }
  async function scope(data, salt) {
    return {
      owner: await fingerprint(salt, data.owner, data.demo),
      contacts: hasContacts(data),
      jobs: await Promise.all(data.items.map(({ job, site }) => fingerprint(salt, job.id, site.id))),
    };
  }
  async function permitted(record, state) {
    const { scope: saved, salt } = record;
    if (!saved || !authorized(state) || (saved.contacts && !state.me.rights?.voir_coordonnees_client))
      return false;
    if (saved.owner !== (await fingerprint(salt, state.me.id, state.demo))) return false;
    const active = new Set(
      await Promise.all(candidates(state).map((job) => fingerprint(salt, job.id, job.clientId))),
    );
    return saved.jobs.every((id) => active.has(id));
  }
  function upload(data, item, state) {
    checkOwner(data, state);
    if (!item.dirty) throw Error('Ce brouillon n’a pas encore été enregistré.');
    if (item.pendingPower) throw Error('Complétez les remplacements sur ce téléphone avant l’envoi.');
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
      ...select(current, [
        'version',
        'clientId',
        'userId',
        'contractId',
        'date',
        'time',
        'duration',
        'type',
        'status',
        'notes',
      ]),
      offlineActor: data.owner,
      summary: item.job.summary,
      next: item.job.next,
      lines: item.job.lines.map((l) => select(l, ['equipmentId', 'action', 'photos', 'battery', 'changes'])),
    };
    if (bytes.encode(JSON.stringify(payload)).length > 15 * 1024 * 1024)
      throw Error('Retirez quelques photos pour passer sous la limite de 15 Mio.');
    return payload;
  }
  function cleanSerial(raw) {
    // Un QR peut aussi contenir un lien d’activation, un mot de passe Wi-Fi ou
    // plusieurs champs. Accepter uniquement un identifiant simple et explicite.
    if (typeof raw !== 'string' || /[\p{Cc}\p{Cf}]/u.test(raw)) return '';
    const text = raw
      .trim()
      .replace(
        /^(?:sn|s\/n|serial(?:[ _-]?(?:no\.?|number))?|(?:ajax[ _-]?)?(?:device[ _-]?)?id)\s*[:=]\s*/i,
        '',
      );
    if (!/^[a-z0-9][a-z0-9_.\/-]{0,179}$/i.test(text)) return '';
    if (/\/\/|\.\.|^www\.|^[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i.test(text)) return '';
    return text;
  }
  function readLabel(z, luminance, qrOnly = false) {
    // Priorité au QR. La caméra en direct ignore les codes produit voisins.
    const hints = new Map([[z.DecodeHintType.TRY_HARDER, true]]);
    const bitmap = (source, mode) => new z.BinaryBitmap(new mode(source));
    const attempts = [
      [z.QRCodeReader, luminance, z.HybridBinarizer],
      [z.QRCodeReader, new z.InvertedLuminanceSource(luminance), z.HybridBinarizer],
    ];
    if (!qrOnly) {
      attempts.push([z.MultiFormatReader, luminance, z.HybridBinarizer]);
      attempts.push([z.MultiFormatReader, luminance, z.GlobalHistogramBinarizer]);
    }
    for (const [Reader, source, mode] of attempts) {
      const reader = new Reader();
      try {
        const result = reader.decode(bitmap(source, mode), hints);
        const format = z.BarcodeFormat[result.getBarcodeFormat()];
        return { code: cleanSerial(result.getText()), format };
      } catch {
        // Réessayer avec l’autre contraste ou le lecteur de codes-barres.
      } finally {
        reader.reset();
      }
    }
    return null;
  }
  return {
    random,
    prepare,
    derive,
    seal,
    open,
    candidates,
    checkOwner,
    upload,
    cleanSerial,
    readLabel,
    authorized,
    scope,
    permitted,
  };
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
    const techSession = () => TerrainTour.authorized(db);
    const tourButton = () =>
      techSession() ? `<div class="mobile-plan">${opener('Tournée hors ligne')}</div>` : '';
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
    const revoked = 'Tournée verrouillée. Reconnectez-vous avec le compte autorisé qui l’a préparée.';
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('terrain-tournee') : null;
    async function suspend() {
      if (!data) return;
      dialog.close();
      try {
        if (touched && !busy && !photosInProgress && cryptoKey) await save(false);
      } catch {
        // Le dernier enregistrement chiffré reste disponible au retour des droits.
      } finally {
        clear();
      }
    }
    if (channel)
      channel.onmessage = ({ data: type }) => {
        if (type === 'lock') void suspend();
      };
    // Traiter les contrôles dans l'ordre des réponses reçues.
    let checking = Promise.resolve();
    function refresh(state) {
      if (!serviceAvailable || !window.indexedDB) return;
      if (!state?.me && !data && !db?.me) return;
      checking = checking
        .then(async () => {
          let saved = await storage();
          if (!saved) return;
          const allowed = await TerrainTour.permitted(saved, state);
          if (!allowed && data) await suspend();
          if (!!saved.blocked === !allowed) return;
          // Une sauvegarde de brouillon ou une autre fenêtre a pu changer la révision.
          saved = await storage();
          if (!saved || allowed !== (await TerrainTour.permitted(saved, state))) return;
          const next = { ...saved, blocked: !allowed, rev: crypto.randomUUID() };
          await storage(next, saved.rev);
          if (!allowed) channel?.postMessage('lock');
          if (record?.rev === saved.rev) record = next;
        })
        .catch(async () => {
          // Une indisponibilité du stockage local ne bloque pas le travail en ligne.
          await suspend();
        });
      return checking;
    }
    async function recheck() {
      if (!navigator.onLine || !dialog.open) return;
      try {
        const state = await request('state');
        await refresh(state);
        return state;
      } catch {
        // En zone non couverte, seule la dernière autorisation connue fait foi.
      }
    }
    async function endSession() {
      dialog.close();
      // Un autre onglet peut mettre fin à la session pendant une saisie hors ligne.
      // L'enregistrement local ne déclenche jamais de transmission au serveur.
      const until = Date.now() + 5000;
      while ((busy || photosInProgress) && Date.now() < until)
        await new Promise((resolve) => setTimeout(resolve, 50));
      try {
        if (touched && !busy && !photosInProgress && cryptoKey) await save(false);
      } catch {
        // En cas de conflit ou de saturation, le dernier enregistrement chiffré reste intact.
      } finally {
        clear();
      }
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
        if (db?.me && !techSession()) {
          box.innerHTML = '<p>La tournée hors ligne est réservée aux techniciens autorisés.</p>';
        } else if (record?.blocked && record.scope) {
          box.textContent = revoked;
        } else if (record) {
          box.innerHTML = `<h3>Tournée enregistrée</h3><p>Utilisez la phrase choisie lors de la préparation. Gardez cet appareil sous votre contrôle.</p>${pass}
       <div class="directions">${button('unlock', 'Déverrouiller', 'btn primary')}</div>`;
        } else if (techSession()) {
          const dates = [...new Set(TerrainTour.candidates(db).map((j) => j.date))].sort();
          const d =
            (typeof day !== 'undefined' && dates.includes(day) ? day : null) ||
            dates.find((s) => s >= now()) ||
            dates.slice(-1)[0];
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
      if (!techSession()) throw Error(revoked);
      const tour = await request('tournee?day=' + encodeURIComponent(tourDay));
      TerrainTour.checkOwner(tour, db);
      const salt = TerrainTour.random(16);
      const key = await TerrainTour.derive(pass, salt);
      const sealed = await TerrainTour.seal(tour, key, salt);
      sealed.scope = await TerrainTour.scope(tour, salt);
      if (!dialog.open || !(await TerrainTour.permitted(sealed, db))) throw Error(revoked);
      await storage(sealed, undefined);
      cryptoKey = key;
      record = sealed;
      data = tour;
      list('La tournée est disponible hors connexion.');
    }
    async function unlock() {
      const input = el('#pass');
      const passphrase = input.value;
      input.value = '';
      const fresh = await recheck();
      const saved = await storage();
      if (!saved || !dialog.open || !input.isConnected || saved.rev !== record?.rev) throw Error(revoked);
      const known = fresh || (db?.me && db);
      if ((fresh && !fresh.me) || (saved.blocked && saved.scope) || (known && !TerrainTour.authorized(known)))
        throw Error(revoked);
      let opened;
      try {
        opened = await TerrainTour.open(saved, passphrase);
      } catch {
        throw Error('Phrase incorrecte ou copie locale illisible.');
      }
      if (!saved.scope) {
        // Une copie antérieure à la gestion des droits ne contient pas les
        // empreintes de contrôle. Seul son propriétaire peut la mettre à niveau.
        if (!fresh?.me) throw Error('Reconnectez-vous en ligne pour autoriser cette ancienne tournée.');
        TerrainTour.checkOwner(opened.data, fresh);
        saved.scope = await TerrainTour.scope(opened.data, saved.salt);
        if (!(await TerrainTour.permitted(saved, fresh))) throw Error(revoked);
        saved.blocked = false;
        await storage(saved, saved.rev);
      }
      if (known) {
        TerrainTour.checkOwner(opened.data, known);
        if (!(await TerrainTour.permitted(saved, known))) throw Error(revoked);
      }
      await checking;
      const latest = await storage();
      if (!input.isConnected || !dialog.open || latest?.rev !== saved.rev || latest.blocked)
        throw Error(revoked);
      record = latest;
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
    ${item.pendingPower ? '<p>Rouvrez la visite pour compléter les remplacements.</p>' : item.dirty ? `<button type="button" class="btn slim" data-tour="sync" data-n="${i}">${icon('arrow-up-right', 16)} Synchroniser le brouillon</button>` : ''}</section>`,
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
        ? `<label class="btn slim">${icon('camera', 16)} Trouver par QR ou code-barres<input type="file" accept="image/*" capture="environment" data-find hidden></label>
    <p id="tour-search-status" role="status"></p>`
        : ''
    }
    <p>Ne photographiez que les pièces. Les photos restent protégées avec le brouillon.</p>
    ${Remplacements.heading(equipment, job.lines)}
    ${equipment
      .map((e, i) => {
        const l = job.lines[i];
        return `<details class="workline" ${l.action || l.replacement || l.photos.length || l.battery || l.changes?.length ? 'open' : ''}>
        <summary><span class="info"><b>${esc(e.name)}</b><small>${join(e.brand, e.model, e.serial, e.location)}</small><small class="repl-badge"></small></span>${icon('chevron-down')}</summary>
        ${Remplacements.dates(e)}
        ${Materiel.rapport(l)}
        ${field('offline-' + i, 'Travail effectué', l.action, 'area', 'maxlength="5000"')}${Remplacements.controls(e, l, 'cell-' + i)}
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
      Remplacements.bind(el('.inside'));
    }
    async function findEquipment(input) {
      if (!input.files.length) return;
      const notice = el('#tour-search-status');
      notice.textContent = 'Lecture locale…';
      photosInProgress++;
      try {
        const code = (await decodePhoto(input.files[0]))?.code;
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
      encrypted.scope = await TerrainTour.scope(data, record.salt);
      await storage(encrypted, record.rev);
      record = encrypted;
    }
    async function save(render = true) {
      const item = structuredClone(selected);
      const next = el('[name=local-next]');
      if (!next.checkValidity()) throw Error('La prochaine date doit suivre celle de la visite.');
      item.job.summary = el('[name=local-summary]').value;
      item.job.next = next.value;
      // Lors du verrouillage, préserver même une saisie partielle dans le coffre.
      const { records, incomplete } = Remplacements.collect(dialog, !render);
      item.pendingPower = incomplete;
      item.job.lines = item.job.lines
        .map((l, i) => ({
          ...l,
          action: el(`[name=offline-${i}]`).value.trim(),
          ...records.get(l.equipmentId),
        }))
        .filter((l) => l.action || l.replacement || l.changes.length || l.photos.length);
      if (new TextEncoder().encode(JSON.stringify(item.job)).length > 14 * 1024 * 1024)
        throw Error('Ce brouillon dépasse 14 Mio. Retirez quelques photos.');
      item.dirty = true;
      const updated = { ...data, items: data.items.map((o) => (o.job.id === item.job.id ? item : o)) };
      await replace(updated);
      data = updated;
      if (render) list('Brouillon chiffré sur cet appareil. Synchronisez-le au retour du réseau.');
    }
    async function sync(i) {
      if (db?.me && !techSession()) throw Error(revoked);
      const item = data.items[i];
      if (
        !confirm(
          `Envoyer les travaux et les photos du site « ${item.site.name} » puis retirer cette visite de la tournée locale ?`,
        )
      )
        return;
      const current = await request('state');
      await refresh(current);
      if (!data || !TerrainTour.authorized(current)) throw Error(revoked);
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
      if (!document.hidden && data) void recheck();
    });
    window.addEventListener('online', recheck);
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
          script.src = '/vendor/scanner.js';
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
        return TerrainTour.readLabel(z, new z.HTMLCanvasElementLuminanceSource(cv));
      } finally {
        bitmap.close();
      }
    }
    async function liveQR(box, finish) {
      const panel = box.querySelector('.serial-live');
      const status = box.querySelector('[role=status]');
      const video = panel.querySelector('video');
      const stop = panel.querySelector('button');
      const listener = new AbortController();
      const { signal } = listener;
      const cancel = () => close('Lecture arrêtée.');
      const watch = new MutationObserver(() => {
        if (!box.isConnected) cancel();
      });
      let stream, timer;
      const deadline = setTimeout(() => close('Aucun QR lu. Essayez une photo bien éclairée.'), 45000);
      function close(message, result) {
        if (signal.aborted) return;
        listener.abort();
        watch.disconnect();
        clearTimeout(deadline);
        clearTimeout(timer);
        stream?.getTracks().forEach((track) => track.stop());
        video.srcObject = null;
        panel.hidden = true;
        status.textContent = message;
        finish(result);
      }
      panel.hidden = false;
      status.textContent = 'Autorisez la caméra pour scanner le QR sur cet appareil.';
      watch.observe(document.body, { childList: true, subtree: true });
      stop.addEventListener('click', cancel, { signal });
      box.closest('form').addEventListener('submit', cancel, { signal });
      box.closest('dialog')?.addEventListener('close', cancel, { signal });
      window.addEventListener('pagehide', cancel, { signal });
      document.addEventListener(
        'visibilitychange',
        () => {
          if (document.hidden) cancel();
        },
        { signal },
      );
      stop.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'center' });
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (signal.aborted) return stream.getTracks().forEach((track) => track.stop());
        stream.getVideoTracks()[0].addEventListener('ended', cancel, { signal });
        video.srcObject = stream;
        await video.play();
        const z = await scanner();
        if (signal.aborted) return;
        status.textContent = 'Centrez un seul QR dans le cadre. Le numéro sera proposé avant validation.';
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        function scanFrame() {
          if (signal.aborted) return;
          try {
            const w = video.videoWidth,
              h = video.videoHeight;
            const side = Math.min(w, h);
            if (video.readyState >= 2 && side > 0) {
              const size = Math.min(side, 800);
              if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
              ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
              const result = TerrainTour.readLabel(z, new z.HTMLCanvasElementLuminanceSource(canvas), true);
              if (result) return close('', result);
            }
            timer = setTimeout(scanFrame, 250);
          } catch {
            close('Lecture interrompue. Prenez une photo ou saisissez le numéro.');
          }
        }
        scanFrame();
      } catch {
        close('Caméra indisponible. Prenez une photo ou saisissez le numéro.');
      }
    }
    function serial(form) {
      const input = form.elements.serial;
      if (!input || input.disabled || form.querySelector('.serial-scan')) return;
      const box = document.createElement('div');
      box.className = 'serial-scan';
      box.innerHTML = `<button type="button" class="link">${icon('camera', 16)} Scanner un QR</button>
    <button type="button" class="link">Photo</button>
    <button type="button" class="link">Galerie</button>
    <input type="file" accept="image/*" capture="environment" hidden aria-label="Photographier le QR ou le code-barres">
    <input type="file" accept="image/*" hidden aria-label="Choisir une photo du QR ou du code-barres">
    <div class="serial-live" hidden>
      <video muted playsinline aria-label="Aperçu de la caméra"></video>
      <button type="button" class="btn slim">Arrêter la caméra</button>
    </div>
    <span class="serial-guide"></span>
    <span role="status"></span>`;
      input.closest('label').insertAdjacentElement('afterend', box);
      const target = box.querySelector('[role=status]');
      const triggers = Array.from(box.querySelectorAll('.link'));
      const isAjax = () => /\bajax\b/i.test(form.elements.brand?.value || '');
      function guide() {
        box.querySelector('.serial-guide').textContent = isAjax()
          ? 'Ajax · Visez le QR de l’appareil. Vérifiez l’ID imprimé sous le QR.'
          : 'Photo et galerie acceptent les QR et codes-barres.';
      }
      guide();
      form.elements.brand?.addEventListener('input', guide);
      input.addEventListener('focus', guide);
      const busy = (value) => triggers.forEach((b) => (b.disabled = value));
      function offer(result) {
        if (!input.isConnected || input.disabled) return;
        if (!result) {
          target.textContent = 'Aucun numéro lisible. Cadrez un seul QR ou code-barres bien éclairé.';
          return;
        }
        const { code, format } = result;
        if (!code) {
          target.textContent =
            'Ce code ne contient pas de numéro simple reconnu. Recopiez le numéro de l’étiquette.';
          return;
        }
        const label = /^(EAN_|UPC_)/.test(format)
          ? 'Attention, ce code identifie généralement un produit. Vérifiez le numéro de série.'
          : isAjax()
            ? 'Ajax · Comparez avec l’ID ou la série imprimés sur l’appareil.'
            : 'Numéro lu sur l’étiquette';
        if (confirm(`${label}\n${code}\nUtiliser ce numéro dans la fiche ?`)) {
          input.value = code;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          target.textContent = 'Numéro repris. Vous pouvez encore le corriger avant d’enregistrer.';
          input.scrollIntoView({ block: 'nearest' });
        } else target.textContent = 'Numéro inchangé.';
      }
      triggers[0].hidden = !window.isSecureContext || !navigator.mediaDevices?.getUserMedia;
      triggers[0].onclick = () => {
        busy(true);
        liveQR(box, (result) => {
          busy(false);
          if (result) offer(result);
        });
      };
      box.querySelectorAll('input').forEach((picker, i) => {
        triggers[i + 1].onclick = () => picker.click();
        picker.addEventListener('change', async () => {
          if (!picker.files.length) return;
          busy(true);
          target.textContent = 'Lecture sur cet appareil…';
          try {
            offer(await decodePhoto(picker.files[0]));
          } catch {
            target.textContent = 'Photo non lisible. Réessayez ou saisissez le numéro.';
          } finally {
            picker.value = '';
            busy(false);
          }
        });
      });
    }
    function simCards(form) {
      if (typeof can === 'function' && !can('modifier_cartes_sim')) return;
      for (const [name, n] of [
        ['sim', 1],
        ['sim2', 2],
      ]) {
        const input = form.elements[name];
        if (!input || input.disabled) continue;
        const wrap = document.createElement('div');
        wrap.className = 'sim-input';
        input.closest('label').before(wrap);
        wrap.append(input.closest('label'));
        wrap.insertAdjacentHTML(
          'beforeend',
          `<button type="button" class="btn" aria-label="Scanner le code de la SIM ${n}" title="Scanner le code de la SIM ${n}">${icon('camera')}</button>
          <input type="file" accept="image/*" capture="environment" hidden aria-label="Photographier le code SIM ${n}">
          <small role="status"></small>`,
        );
        const button = wrap.querySelector('button'),
          picker = wrap.querySelector('[type=file]'),
          status = wrap.querySelector('[role=status]');
        button.onclick = () => picker.click();
        picker.onchange = async () => {
          if (!picker.files.length) return;
          button.disabled = true;
          status.textContent = 'Lecture locale…';
          try {
            const result = await decodePhoto(picker.files[0]);
            if (!wrap.isConnected) return;
            if (!result || /^(EAN_|UPC_)/.test(result.format) || !/^\d{10,22}$/.test(result.code)) {
              status.textContent = 'Aucun ICCID reconnu. Recopiez le numéro au dos de la carte.';
              return;
            }
            if (
              confirm(
                'Vérifiez le numéro imprimé sur la carte SIM ' +
                  n +
                  ' avant de le reprendre.\n' +
                  result.code,
              )
            ) {
              input.value = result.code;
              input.dispatchEvent(new Event('input', { bubbles: true }));
              status.textContent = 'Vérifiez le numéro avant d’enregistrer.';
            } else status.textContent = 'Numéro inchangé.';
          } catch {
            status.textContent = 'Image illisible. Saisissez le numéro de la SIM.';
          } finally {
            button.disabled = false;
            picker.value = '';
          }
        };
      }
    }
    return { menu, tourButton, unavailable, serial, simCards, endSession, refresh };
  })();
