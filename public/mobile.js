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
  async function sealBox(data, key, salt) {
    const iv = random(12);
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      bytes.encode(JSON.stringify(data)),
    );
    return { salt, iv, encrypted, rev: crypto.randomUUID() };
  }
  // Deux enveloppes avec la même protection. Le fichier des niveaux peut ainsi
  // expirer sans ouvrir le coffre et sans toucher aux travaux non synchronisés.
  const lifetime = 30 * 86400000;
  function expired(record, now = Date.now()) {
    return (
      !!record &&
      record.deadline !== undefined &&
      (!Number.isSafeInteger(record.deadline) || now >= record.deadline)
    );
  }
  async function seal(data, key, salt) {
    if (!data.suite && !data.deadline) return sealCopy(data, key, salt);
    const deadline = data.created + lifetime;
    if (expired({ deadline })) throw Error('Cette tournée a atteint sa limite de 30 jours.');
    const record = await sealCopy({ ...data, deadline }, key, salt);
    return { ...record, deadline };
  }
  async function sealCopy(data, key, salt) {
    const { procedures, ...rest } = data;
    if (!data.suite || !procedures?.docs?.length || !(Date.now() < procedures.until))
      return sealPlans(rest, key, salt);
    const group = crypto.randomUUID();
    const saved = await sealPlans({ ...rest, procedureGroup: group }, key, salt);
    saved.guides = { ...(await sealBox({ group, procedures }, key, salt)), until: procedures.until };
    return saved;
  }
  async function sealPlans(data, key, salt) {
    if (!data.floors) return sealBox(data, key, salt);
    const { floors, ...rest } = data;
    if (!floors.maps.length || Date.now() >= floors.until) return sealBox(rest, key, salt);
    const floorGroup = crypto.randomUUID();
    const saved = await sealBox({ ...rest, floorGroup }, key, salt);
    saved.levels = { ...(await sealBox({ floorGroup, floors }, key, salt)), until: floors.until };
    return saved;
  }
  async function readBox(record, key) {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.iv, additionalData: aad },
      key,
      record.encrypted,
    );
    return JSON.parse(new TextDecoder().decode(plain));
  }
  function purgePlans(record) {
    let changed = false;
    for (const name of ['levels', 'guides']) {
      if (record?.[name] && !(Date.now() < record[name].until)) {
        delete record[name];
        changed = true;
      }
    }
    return changed;
  }
  async function open(record, secret) {
    if (record.blocked && record.scope) throw Error('Tournée verrouillée. Reconnectez-vous en ligne.');
    const key = await derive(secret, record.salt);
    const data = await readBox(record, key);
    if (
      expired(record) ||
      record.deadline !== data.deadline ||
      (data.deadline !== undefined && data.deadline !== data.created + lifetime)
    )
      throw Error('Cette tournée a expiré ou sa date a changé.');
    if (data.procedureGroup) {
      if (record.guides && Date.now() < record.guides.until) {
        const copy = await readBox(record.guides, key);
        if (
          copy.group === data.procedureGroup &&
          copy.procedures.until === record.guides.until &&
          Date.now() < copy.procedures.until
        )
          data.procedures = copy.procedures;
      }
      delete data.procedureGroup;
    }
    if (data.floorGroup) {
      if (record.levels && Date.now() < record.levels.until) {
        const copy = await readBox(record.levels, key);
        if (
          copy.floorGroup === data.floorGroup &&
          copy.floors.until === record.levels.until &&
          Date.now() < copy.floors.until
        )
          data.floors = copy.floors;
      }
      delete data.floorGroup;
    }
    return { data, key };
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
              'catalogId',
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
            // Le serveur complète ce repère par le seul libellé du rapport
            // après avoir vérifié les droits sur cet échange.
            lines: job.lines.map((line) => {
              const copy = select(line, ['equipmentId', 'action', 'photos', 'battery', 'changes', 'checks']);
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

  const jpegPrefix = 'data:image/jpeg;base64,';
  const storedPhoto = /^\/api\/photos\/[A-Za-z0-9_-]{1,80}$/;

  // Le canevas peut ajouter un profil ICC (APP2). Aligner l’image relue et
  // signée sur le JPEG que lib/photos.decode conservera sans métadonnées.
  // Le flux de pixels reste intact, sans deuxième compression.
  function reportPhoto(src) {
    if (!src.startsWith(jpegPrefix)) return src;
    const raw = atob(src.slice(jpegPrefix.length));
    const invalid = 'Photo JPEG illisible. Reprenez le cliché.';
    if (raw.slice(0, 2) !== '\xff\xd8' || raw.slice(-2) !== '\xff\xd9') throw Error(invalid);
    const parts = [];
    let start = 0,
      offset = 2;
    while (offset + 4 <= raw.length) {
      if (raw.charCodeAt(offset) !== 255) throw Error(invalid);
      const marker = raw.charCodeAt(offset + 1);
      const size = raw.charCodeAt(offset + 2) * 256 + raw.charCodeAt(offset + 3);
      const end = offset + 2 + size;
      if (size < 2 || end > raw.length) throw Error(invalid);
      if (marker === 0xda) return start ? jpegPrefix + btoa(parts.join('') + raw.slice(start)) : src;
      if (marker === 0xfe || (marker >= 0xe1 && marker <= 0xef)) {
        parts.push(raw.slice(start, offset));
        start = end;
      }
      offset = end;
    }
    throw Error(invalid);
  }

  function photoSource(item, ref) {
    if (typeof ref !== 'string') return '';
    if (ref.startsWith(jpegPrefix)) return reportPhoto(ref);
    return storedPhoto.test(ref) && item.proofs?.[ref]?.startsWith(jpegPrefix) ? item.proofs[ref] : '';
  }
  async function collectProofs(data, read) {
    // L’image reste chiffrée avec la visite. La ligne garde son URL d’origine
    // et la synchronisation ne transporte jamais les octets déjà archivés.
    for (const item of data.items) {
      const proofs = {};
      for (const line of item.job.lines)
        for (const ref of line.photos) {
          if (!storedPhoto.test(ref) || Object.prototype.hasOwnProperty.call(proofs, ref))
            throw Error('Référence de photo invalide dans cette tournée.');
          const bytes = await read(ref);
          if (
            !(bytes instanceof Uint8Array) ||
            bytes.length < 4 ||
            bytes.length > 2 * 1024 * 1024 ||
            bytes[0] !== 255 ||
            bytes[1] !== 216 ||
            bytes[bytes.length - 2] !== 255 ||
            bytes[bytes.length - 1] !== 217
          )
            throw Error('Photo de la visite illisible. Recommencez le téléchargement.');
          let raw = '';
          for (let i = 0; i < bytes.length; i += 32768)
            raw += String.fromCharCode(...bytes.subarray(i, i + 32768));
          proofs[ref] = jpegPrefix + btoa(raw);
        }
      if (Object.keys(proofs).length) item.proofs = proofs;
    }
  }
  function preparedExchange(data) {
    return data.items.some((i) => i.job.lines.some((l) => l.replacement?.prepared));
  }
  function description(old, next, reason) {
    const describe = (e) =>
      [e.name, e.brand, e.model, e.serial && 'n° ' + e.serial].filter(Boolean).join(' ');
    const zone = old.location ? ' (' + old.location + ')' : '';
    const moved = next.location && old.location !== next.location ? ' (' + next.location + ')' : '';
    return `Remplacement de « ${describe(old)} »${zone} par « ${describe(next)} »${moved}.\nMotif du retrait — ${reason}`;
  }
  // Comparer les travaux visibles, sans prix ni identifiants internes. Les
  // références locales sont remplacées par des identifiants serveur à la pose.
  function reviewContent(job, site, equipment, elapsed, photos) {
    const text = (value) => (value || '').trim();
    return [
      job.id,
      site.name,
      site.address,
      site.zip,
      site.city,
      job.type,
      job.date,
      job.time,
      elapsed || 0,
      text(job.summary),
      job.next || '',
      job.lines.map((l, i) => {
        const e = equipment.find((device) => device.id === l.equipmentId);
        if (!e) throw Error('Un appareil de la visite est introuvable.');
        return [
          ...[e.name, e.brand, e.model, e.serial, e.location].map(text),
          text(l.action),
          text(l.replacement?.description),
          !!l.battery,
          (l.changes || []).map((c) => [c.kind, text(c.ref).replace(/\s+/g, ' '), c.qty]),
          (l.checks || []).map((c) => [c.label, c.state, text(c.note), !!c.resolved, c.photo || 0]),
          photos[i],
        ];
      }),
    ];
  }
  async function reviewDigest(item) {
    if (item.reviewBlocked)
      throw Error('Cette clôture nécessite les droits du responsable. Le brouillon reste disponible.');
    const photos = [];
    for (const line of item.job.lines) {
      if (line.replacement && !line.replacement.local && !line.replacement.prepared)
        throw Error('Téléchargez une nouvelle tournée pour vérifier ce remplacement.');
      const hashes = [];
      for (const ref of line.photos) {
        const src = photoSource(item, ref);
        if (!src)
          throw Error('Photo manquante dans le coffre. Téléchargez une nouvelle tournée pour la relire.');
        hashes.push(await hash(src));
      }
      photos.push(hashes);
    }
    const timer = clock(item.clock, item.events || []);
    if (timer.state === 'running') throw Error('Arrêtez ou mettez en pause le chronomètre.');
    return hash(reviewContent(item.job, item.site, item.equipment, timer.elapsedMs, photos));
  }
  async function hash(value) {
    const digest = await crypto.subtle.digest('SHA-256', bytes.encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  }

  function checkOwner(data, state) {
    if (!authorized(state) || state.me.id !== data.owner || state.demo !== data.demo)
      throw Error('Reconnectez-vous au compte technicien qui a préparé cette tournée.');
    if (preparedExchange(data) && !state.me.rights?.remplacer_materiel)
      throw Error('Droit de remplacement retiré. La tournée reste verrouillée.');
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
  async function acknowledgement(item) {
    if (!item.ticket || !item.finish) return null;
    const digest = await crypto.subtle.digest('SHA-256', bytes.encode(JSON.stringify(bundle(item))));
    return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  }
  async function scope(data, salt) {
    return {
      owner: await fingerprint(salt, data.owner, data.demo),
      ...(data.procedures?.docs?.length ? { guides: await fingerprint(salt, data.procedures.stamp) } : {}),
      contacts: hasContacts(data),
      exchanges: preparedExchange(data),
      receipts: await Promise.all(data.items.map(acknowledgement)),
      jobs: await Promise.all(data.items.map(({ job, site }) => fingerprint(salt, job.id, site.id))),
    };
  }
  async function permitted(record, state, accepted = []) {
    const { scope: saved, salt } = record;
    if (!saved || !authorized(state) || (saved.contacts && !state.me.rights?.voir_coordonnees_client))
      return false;
    if (saved.exchanges && !state.me.rights?.remplacer_materiel) return false;
    if (saved.owner !== (await fingerprint(salt, state.me.id, state.demo))) return false;
    const active = new Set(
      await Promise.all(candidates(state).map((job) => fingerprint(salt, job.id, job.clientId))),
    );
    return saved.jobs.every(
      (id, i) => active.has(id) || (saved.receipts?.[i] && accepted.includes(saved.receipts[i])),
    );
  }
  async function guidesAllowed(record, state) {
    return !!(
      state?.suite &&
      state.procedureStamp &&
      record?.scope?.guides === (await fingerprint(record.salt, state.procedureStamp))
    );
  }
  function compare(data, item, state) {
    checkOwner(data, state);
    const cur = candidates(state).find((j) => j.id === item.job.id && j.clientId === item.site.id);
    if (!cur || !state.suite) throw Error('Visite clôturée ou accès retiré. Aucun envoi.');
    const rows = [];
    function diff(label, a, b) {
      if (String(a ?? '') !== String(b ?? '')) rows.push([label, a ?? '', b ?? '']);
    }
    for (const [k, l] of Object.entries({
      version: 'Version',
      date: 'Date',
      time: 'Heure',
      duration: 'Durée',
      summary: 'Conclusion',
      next: 'Prochaine visite',
      notes: 'Consignes',
    }))
      diff(l, item.job[k], cur[k]);
    diff('Version du site', item.site.version, state.clients.find((c) => c.id === item.site.id)?.version);
    for (const id of new Set([...cur.lines, ...item.job.lines].map((x) => x.equipmentId))) {
      const a = item.job.lines.find((x) => x.equipmentId === id),
        b = cur.lines.find((x) => x.equipmentId === id);
      const device = item.equipment.find((x) => x.id === id);
      const current = state.equipment.find((x) => x.id === id && x.clientId === item.site.id);
      const label = (current?.name || device?.name || 'Élément') + ' · ';
      diff(label + 'version', device?.version, current?.version);
      diff(label + 'action', a?.action, b?.action);
      diff(label + 'photos', a?.photos?.length, b?.photos?.length);
      diff(label + 'remplacement', !!a?.replacement ? 'Oui' : 'Non', !!b?.replacement ? 'Oui' : 'Non');
      diff(label + 'piles et batteries', JSON.stringify(a?.changes || []), JSON.stringify(b?.changes || []));
    }
    return rows;
  }
  function queue(item) {
    if (item.pendingPower) return 'Action requise · changements à compléter';
    const photos = item.job.lines.reduce(
      (k, l) => k + (l.photos || []).filter((p) => !storedPhoto.test(p)).length,
      0,
    );
    return (
      (item.finish
        ? 'Clôture en attente du réseau'
        : item.dirty
          ? 'Brouillon à envoyer'
          : 'Visite téléchargée') +
      ' · ' +
      photos +
      ' photo(s) à envoyer'
    );
  }
  function reviewIssues(item) {
    const issues = [];
    if (item.reviewBlocked) issues.push('Remplacement à revoir en ligne.');
    for (const d of item.pending || []) {
      if (!d.serial?.trim() || (d.oldId && !d.reason?.trim()))
        issues.push('Série ou motif manquant pour ' + d.name + '.');
      if (
        !item.job.lines.some((l) => l.equipmentId === (d.oldId || d.localId) && (!d.oldId || l.replacement))
      )
        issues.push('Pose sans ligne de travaux.');
    }
    for (const l of item.job.lines) {
      const e = item.equipment.find((x) => x.id === l.equipmentId),
        name = e?.name || 'Appareil';
      if (!e) issues.push('Élément introuvable.');
      if (l.replacement?.local && !item.pending?.some((d) => d.oldId === l.equipmentId))
        issues.push(name + ' · remplacement sans matériel neuf.');
      if (l.photos.some((p) => !photoSource(item, p))) issues.push(name + ' · photo absente.');
      if (
        l.checks?.some(
          (c) => c.photo && (!Number.isInteger(c.photo) || c.photo < 1 || c.photo > l.photos.length),
        )
      )
        issues.push(name + ' · photo du contrôle à revoir.');
      if (l.checks?.some((c) => c.state === 'defaut' && !c.resolved && !c.note?.trim()))
        issues.push(name + ' · réserve à expliquer.');
    }
    return issues;
  }
  function missing(data) {
    const issues = [];
    if (!data.items.length) issues.push('Aucune visite.');
    if (
      data.floors?.skipped ||
      data.expected?.plans > (data.floors?.maps.length || 0) ||
      data.floors?.until <= Date.now()
    )
      issues.push('Plan manquant ou expiré.');
    if (
      data.expected?.guides > (data.procedures?.docs?.length || 0) ||
      data.procedures?.skipped ||
      data.procedures?.until <= Date.now()
    )
      issues.push('Procédure manquante ou expirée.');
    const sheets = data.catalog || data.catalogSheets || [];
    for (const item of data.items) {
      for (const e of item.equipment)
        if (e.catalogId && !e.local) {
          const sheet = sheets.find((x) => x.id === e.catalogId);
          if (!sheet || (!sheet.sheet?.description && sheet.sheet?.url))
            issues.push(item.site.name + ' · ' + e.name + ' · notice indisponible hors connexion.');
        }
      if (item.job.lines.some((l) => l.photos.some((p) => !photoSource(item, p))))
        issues.push(item.site.name + ' · photo manquante.');
    }
    return Array.from(new Set(issues));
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
      lines: item.job.lines.map((l) =>
        select(l, ['equipmentId', 'action', 'photos', 'battery', 'changes', 'checks']),
      ),
    };
    if (bytes.encode(JSON.stringify(payload)).length > 15 * 1024 * 1024)
      throw Error('Retirez quelques photos pour passer sous la limite de 15 Mio.');
    return payload;
  }
  function clock(base, events) {
    const timer = base
      ? select(base, ['state', 'elapsedMs', 'runningSince'])
      : { state: 'idle', elapsedMs: 0, runningSince: null };
    for (const { op, at } of events) {
      const { state, runningSince } = timer;
      if ((op === 'start' && state === 'idle') || (op === 'resume' && state === 'paused')) {
        timer.runningSince = at;
        timer.state = 'running';
      } else if (
        (op === 'pause' && state === 'running') ||
        (op === 'stop' && ['running', 'paused'].includes(state))
      ) {
        if (state === 'running') {
          if (at < runningSince) throw Error('Heure du chronomètre incohérente.');
          timer.elapsedMs += at - runningSince;
        }
        timer.runningSince = null;
        timer.state = op === 'stop' ? 'stopped' : 'paused';
      } else throw Error('Commande du chronomètre incohérente.');
    }
    return timer;
  }
  function bundle(item) {
    if (!item.dirty || item.pendingPower) throw Error('Complétez le brouillon avant la synchronisation.');
    const body = {
      ticket: item.ticket,
      id: item.job.id,
      summary: item.job.summary,
      next: item.job.next,
      lines: item.job.lines.map((l) =>
        select(l, ['equipmentId', 'action', 'photos', 'battery', 'changes', 'checks']),
      ),
      pending: item.pending || [],
      events: item.events || [],
      finish: item.finish || null,
    };
    if (bytes.encode(JSON.stringify(body)).length > 15 * 1024 * 1024)
      throw Error('Retirez quelques photos pour passer sous la limite de 15 Mio.');
    return body;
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
    missing,
    reviewIssues,
    queue,
    compare,
    guidesAllowed,
    expired,
    purgePlans,
    candidates,
    checkOwner,
    upload,
    clock,
    bundle,
    cleanSerial,
    collectProofs,
    photoSource,
    reportPhoto,
    reviewDigest,
    reviewContent,
    description,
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
        const tx = database.transaction('sealed', 'readwrite');
        const table = tx.objectStore('sealed');
        const req = table.get(keyName);
        let stale = false,
          expired = false;
        req.onsuccess = () => {
          if (TerrainTour.expired(req.result)) {
            expired = true;
            table.delete(keyName);
            return;
          }
          if (change === undefined) {
            if (TerrainTour.purgePlans(req.result)) table.put(req.result, keyName);
            return;
          }
          TerrainTour.purgePlans(change);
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
          if (expired) {
            if (data) clear();
            reject(Error('Tournée expirée après 30 jours. Copie locale retirée.'));
            return;
          }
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
    let draftTimer,
      draftWrite,
      serialEdit = 0;
    function activity() {
      touched = true;
      if (!data?.suite || !selected) return;
      const generation = ++serialEdit,
        copy = selected;
      const report = (value) => {
        const target = el('#local-autosave');
        if (target && generation === serialEdit && copy === selected) target.textContent = value;
      };
      report('Modifications à chiffrer…');
      clearTimeout(draftTimer);
      async function persist() {
        if (generation !== serialEdit || copy !== selected || !cryptoKey || !dialog.open || !touched) return;
        if (busy || photosInProgress || draftWrite) {
          draftTimer = setTimeout(persist, 400);
          return;
        }
        try {
          draftWrite = save(false);
          await draftWrite;
          if (copy === selected && generation === serialEdit) {
            touched = false;
            report('Brouillon chiffré à ' + new Date().toLocaleTimeString('fr-FR'));
          }
        } catch (e) {
          report('Enregistrement impossible · ' + e.message);
        } finally {
          draftWrite = null;
        }
      }
      draftTimer = setTimeout(persist, 800);
    }
    function clear() {
      clearTimeout(draftTimer);
      ++serialEdit;
      clearTimeout(retryTimer);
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
        if (draftWrite) await draftWrite;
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
    // Si la réponse à une clôture s’est perdue, l’intervention sort du
    // planning. Vérifier son empreinte avant de bloquer les autres visites.
    const acknowledged = new WeakMap();
    let checking = Promise.resolve();
    function refresh(state) {
      if (!serviceAvailable || !window.indexedDB) return;
      if (!state?.me && !data && !db?.me) return;
      checking = checking
        .then(async () => {
          let saved = await storage();
          if (!saved) return;
          let allowed = await TerrainTour.permitted(saved, state);
          const receipts = saved.scope?.receipts?.filter(Boolean);
          if (!allowed && receipts?.length && TerrainTour.authorized(state)) {
            const response = await request('tournee/sync', { receipts });
            acknowledged.set(state, response.accepted);
            allowed = await TerrainTour.permitted(saved, state, response.accepted);
          }
          if (!allowed && data) await suspend();
          if (allowed && data?.floors && typeof Parc !== 'undefined') await Parc.refreshPlans(data, state);
          const discard =
            saved.levels && (!allowed || !state?.extensions || (data?.floors && !data.floors.maps.length));
          const drop = saved.guides && (!allowed || !(await TerrainTour.guidesAllowed(saved, state)));
          if (data && state?.me && !state.suite) data.suite = false;
          if (drop && data) {
            delete data.procedures;
            if (selected) await suspend();
          }
          if (!!saved.blocked === !allowed && !discard && !drop) return;
          // Une sauvegarde de brouillon ou une autre fenêtre a pu changer la révision.
          saved = await storage();
          if (!saved || allowed !== (await TerrainTour.permitted(saved, state, acknowledged.get(state))))
            return;
          const next = { ...saved, blocked: !allowed, rev: crypto.randomUUID() };
          if (discard) delete next.levels;
          if (drop) delete next.guides;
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
      if (draftWrite)
        try {
          await draftWrite;
        } catch {
          /* Vérification de la saisie ci-dessous. */
        }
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
      <p>Une journée sur cet appareil. Sites, consignes, équipements et brouillons seront chiffrés. Les photos déjà jointes à ces visites seront téléchargées dans le coffre.</p>${db?.suite ? '<p>Synchronisez chaque jour. Les brouillons et photos restés sur cet appareil seront effacés au premier accès après 30 jours, même sans synchronisation.</p>' : ''}
      <label class="field"><span>Jour de la tournée</span><select id="tour-date">${dates.map((s) => `<option value="${s}" ${s === d ? 'selected' : ''}>${longDate(s)}</option>`).join('')}</select></label>
      ${pass}
      <label class="field"><span>Confirmer la phrase secrète</span><input id="again" type="password" maxlength="256" autocomplete="new-password" /></label>
      <p>Choisissez une phrase différente du mot de passe professionnel et conservez-la. Elle est indispensable pour récupérer les brouillons. Effacez la copie après synchronisation.</p>
      ${db?.extensions ? '<label class="checkbox"><input type="checkbox" id="tour-levels"> Inclure les plans de niveaux autorisés pendant 24 h. Effacer la tournée après usage.</label>' : ''}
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
      tour.downloaded = Date.now();
      if (el('#tour-levels')?.checked) tour.floors = await request('parc/offline', { day: tourDay });
      await TerrainTour.collectProofs(tour, async (ref) => {
        if (!dialog.open || !techSession()) throw Error(revoked);
        const response = await fetch(ref, {
          cache: 'no-store',
          redirect: 'error',
          credentials: 'same-origin',
        });
        if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/jpeg')
          throw Error('Téléchargement des photos interrompu. Aucune tournée enregistrée.');
        return new Uint8Array(await response.arrayBuffer());
      });
      const fresh = await request('state');
      TerrainTour.checkOwner(tour, fresh);
      if (tour.suite) {
        if (!fresh.suite || (tour.procedures?.docs?.length && tour.procedures.stamp !== fresh.procedureStamp))
          throw Error('Habilitation modifiée. Recommencez.');
        tour.expected = {
          guides: (tour.procedures?.docs?.length || 0) + (tour.procedures?.skipped || 0),
          plans: (tour.floors?.maps?.length || 0) + (tour.floors?.skipped || 0),
        };
      }
      if (tour.floors) await Parc.refreshPlans(tour, fresh);
      for (const item of tour.items) {
        const job = TerrainTour.candidates(fresh).find((x) => x.id === item.job.id);
        const site = fresh.clients.find((x) => x.id === item.site.id);
        if (!job || job.version !== item.job.version || site?.version !== item.site.version)
          throw Error('Le dossier a changé pendant le téléchargement. Recommencez la préparation.');
      }
      const salt = TerrainTour.random(16);
      const key = await TerrainTour.derive(pass, salt);
      const sealed = await TerrainTour.seal(tour, key, salt);
      sealed.scope = await TerrainTour.scope(tour, salt);
      if (!dialog.open || !(await TerrainTour.permitted(sealed, fresh))) throw Error(revoked);
      await storage(sealed, undefined);
      cryptoKey = key;
      record = sealed;
      data = tour;
      if (sealed.deadline) data.deadline = sealed.deadline;
      list(
        (tour.suite && TerrainTour.missing(tour).length
          ? 'Téléchargement incomplet. Vérifiez la liste ci-dessous.'
          : 'La tournée est disponible hors connexion.') +
          (tour.floors
            ? ' Plans téléchargés · ' +
              tour.floors.maps.length +
              (tour.floors.skipped ? ' · Limite atteinte, plans omis · ' + tour.floors.skipped : '')
            : ''),
      );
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
        if (!(await TerrainTour.permitted(saved, known, acknowledged.get(known)))) throw Error(revoked);
      }
      await checking;
      const priorPlans = opened.data?.floors?.maps.length;
      if (opened.data?.floors && typeof Parc !== 'undefined') await Parc.refreshPlans(opened.data, fresh);
      const latest = await storage();
      if (!input.isConnected || !dialog.open || latest?.rev !== saved.rev || latest.blocked)
        throw Error(revoked);
      record = latest;
      data = opened.data;
      if (known?.me && !known.suite) data.suite = false;
      if (known?.me && data.procedures && !(await TerrainTour.guidesAllowed(saved, known)))
        delete data.procedures;
      cryptoKey = opened.key;
      if (priorPlans && data.floors.maps.length < priorPlans) await replace(data);
      const accepted = acknowledged.get(known);
      if (accepted?.length) {
        const verified = await TerrainTour.scope(data, saved.salt);
        const items = data.items.filter((item, i) => !accepted.includes(verified.receipts[i]));
        if (!items.length) {
          await storage(null, record.rev);
          clear();
          return panel(
            'Synchronisation terminée',
            '<p>Clôture déjà enregistrée. Copie locale supprimée.</p>' +
              button('exit', 'Retour au planning', 'btn primary'),
          );
        }
        const updated = { ...data, items };
        await replace(updated);
        data = updated;
      }
      list();
      await flush();
    }
    function list(note = '') {
      clearTimeout(draftTimer);
      ++serialEdit;
      selected = null;
      touched = false;
      panel(
        'Tournée hors ligne',
        `<div class="tour-heading"><h3>${longDate(data.day)}</h3>${button('lock', 'Verrouiller', 'link')}</div>
    ${
      data.suite
        ? TerrainTour.missing(data)
            .map((msg) => '<p role="alert">' + esc(msg) + '</p>')
            .join('')
        : ''
    }
${note ? `<p class="done">${esc(note)}</p>` : ''}
    ${record?.deadline ? `<p>À synchroniser avant le ${esc(new Date(record.deadline).toLocaleString('fr-FR'))}. Effacement automatique à cette échéance au prochain accès.</p>` : ''}
<p>Copie du ${format(iso(new Date(data.created)))} à ${new Date(data.created).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}. Le coffre se verrouille après cinq minutes sans action. Enregistrez avant de quitter.</p>
    ${data.items
      .map(
        (item, i) => `<section class="tour-row">
    <button type="button" class="row" data-tour="edit" data-n="${i}"><strong>${esc(item.job.time)}</strong>
    <span class="info"><b>${esc(item.site.name)}</b><small>${join(item.job.type, item.site.city)}</small></span>${icon('chevron-right')}</button>
    ${data.suite ? `<p data-queue="${i}">${esc(TerrainTour.queue(item))}</p><button class="btn slim" data-tour="compare" data-n="${i}">Comparer au serveur</button>` : ''}
${item.finish ? `<p>Clôture en attente · ${item.finish.signature ? 'signée' : 'sans signature'}</p><button class="btn slim" data-tour="sync" data-n="${i}">Réessayer la synchronisation</button>` : item.pendingPower ? '<p>Rouvrez la visite pour compléter les remplacements.</p>' : item.dirty ? `<button type="button" class="btn slim" data-tour="sync" data-n="${i}">${icon('arrow-up-right', 16)} Synchroniser le brouillon</button>` : ''}</section>`,
      )
      .join('')}
    <p>Les clôtures confirmées se synchronisent au retour du réseau. Laissez cette liste ouverte ou déverrouillez à nouveau la tournée. Les brouillons restent sur ce téléphone jusqu’à votre demande.</p>
    <div class="directions">${button('remove', 'Effacer cette tournée', 'link tour-remove')}</div>`,
      );
    }

    function previewsFor(n) {
      return selected.job.lines[n].photos
        .map((src, i) =>
          src.startsWith('data:image/jpeg;base64,')
            ? `<span><img src="${esc(src)}" alt="Photo ${i + 1}"><button type="button" class="ib" data-tour="delete" data-n="${n}" data-photo="${i}" aria-label="Retirer la photo">${icon('x')}</button></span>`
            : TerrainTour.photoSource(selected, src)
              ? `<span><img data-existing-photo src="${esc(TerrainTour.photoSource(selected, src))}" alt="Photo ${i + 1} déjà enregistrée"></span>`
              : `<small>Photo ${i + 1} conservée sur le serveur.</small>`,
        )
        .join('');
    }

    const localTime = () => Math.round(data.created + Date.now() - data.downloaded);
    const localClock = (item) => TerrainTour.clock(item.clock, item.events || []);
    function readClock(item) {
      const t = localClock(item);
      const seconds = Math.floor(
        (t.elapsedMs + (t.state === 'running' ? Math.max(0, localTime() - t.runningSince) : 0)) / 1000,
      );
      return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map((n) => String(n).padStart(2, '0'))
        .join(':');
    }
    function timerTools(item) {
      if (!item.ticket) return '';
      const status = localClock(item).state;
      return `<section class="vault"><div class="tour-heading"><strong>Chronomètre</strong><output id="local-time">${readClock(item)}</output></div>
    <div class="directions">${status === 'idle' ? button('start', 'Démarrer', 'btn primary') : status === 'stopped' ? '<b>Arrêté</b>' : (status === 'running' ? button('pause', 'Pause') : button('resume', 'Reprendre')) + button('stop', 'Arrêter')}</div>
    <small>Temps déclaré hors connexion. Le serveur vérifiera les heures à la synchronisation.</small></section>`;
    }
    setInterval(() => {
      const output = el('#local-time');
      if (selected && output) output.textContent = readClock(selected);
    }, 1000);
    function deviceTools(item) {
      const c = data.capabilities;
      if (!item.ticket || (!c.add && !c.replace)) return '';
      const old = c.replace
        ? item.equipment.filter((e, i) => !e.local && !item.job.lines[i].replacement)
        : [];
      if (!old.length && !c.add) return '';
      return `<details class="vault mobile-extras"><summary>${c.add && c.replace ? 'Ajouter ou remplacer' : c.add ? 'Ajouter' : 'Remplacer'} un appareil</summary>
      <form id="mobile-device" autocomplete="off">
      <label class="field"><span>Opération</span><select name="oldId">
      ${c.add ? '<option value="">Installer un appareil</option>' : ''}
      ${old.map((e) => `<option value="${esc(e.id)}">Remplacer · ${join(e.name, e.serial, e.location)}</option>`).join('')}</select></label>
      ${field('reason', 'Motif du retrait', '', 'text', 'maxlength="250"')}
      <label class="field"><span>Nouveau matériel</span><select name="catalogId"><option value="">Saisie manuelle</option>
      ${data.catalog
        .filter(Bibliotheque.active)
        .map((e) => `<option value="${esc(e.id)}">${join(e.name, e.brand, e.model)}</option>`)
        .join('')}</select></label>
      <div id="mobile-sheet"></div><div id="mobile-manual"><label class="field"><span>Famille</span><select name="kind"><option>Alarme</option><option>Vidéo</option><option>Autre</option></select></label>
      ${field('deviceName', 'Nom du matériel', '', 'text', 'maxlength="180"')}${field('brand', 'Marque', '', 'text', 'maxlength="180"')}${field('model', 'Référence', '', 'text', 'maxlength="180"')}</div>
      ${field('serial', 'N° de série', '', 'text', 'maxlength="180"')}${field('location', 'Lieu d’installation', '', 'text', 'maxlength="350"')}
      ${button('add-device', 'Inscrire dans le brouillon', 'btn primary')}</form></details>
      `;
    }
    function bindDevice() {
      const form = el('#mobile-device');
      if (!form) return;
      const f = form.elements;
      form.onsubmit = (e) => e.preventDefault();
      f.oldId.onchange = () => {
        const old = selected.equipment.find((e) => e.id === f.oldId.value);
        f.reason.closest('label').hidden = !old;
        f.location.value = old?.location || '';
      };
      f.catalogId.onchange = () => {
        const model = data.catalog.find((e) => e.id === f.catalogId.value);
        el('#mobile-manual').hidden = !!model;
        el('#mobile-sheet').innerHTML = Bibliotheque.details(model, true);
        f.brand.value = model?.brand || '';
        f.brand.dispatchEvent(new Event('input'));
      };
      f.oldId.onchange();
      serial(form);
    }
    function addDevice(item) {
      const form = el('#mobile-device');
      const value = (name) => form.elements[name].value.trim();
      const oldId = value('oldId'),
        catalogId = value('catalogId'),
        serial = value('serial'),
        reason = value('reason');
      const model = data.catalog.find((e) => e.id === catalogId && Bibliotheque.active(e));
      if (catalogId && !model) throw Error('Modèle désactivé pour la pose.');
      const device = {
        localId: crypto.randomUUID(),
        oldId,
        catalogId,
        catalogVersion: model?.version,
        serial,
        location: value('location'),
        reason: oldId ? reason : '',
        name: model?.name || value('deviceName'),
        brand: model?.brand || value('brand'),
        model: model?.model || value('model'),
        kind: model?.kind || value('kind'),
      };
      if (!device.name || (!reason && oldId) || !serial)
        throw Error('Renseignez le matériel, son numéro de série et le motif en cas de remplacement.');
      if (
        [...item.equipment, ...item.pending].some(
          (e) => e.serial?.trim().toLowerCase() === serial.toLowerCase(),
        )
      )
        throw Error('Ce numéro figure déjà sur ce site.');
      if (oldId) {
        let line = item.job.lines.find((l) => l.equipmentId === oldId);
        if (!line) {
          line = { equipmentId: oldId, action: '', photos: [], changes: [], battery: false };
          item.job.lines.push(line);
        }
        line.replacement = {
          description: TerrainTour.description(
            item.equipment.find((e) => e.id === oldId),
            device,
            reason,
          ),
          local: true,
        };
      } else {
        item.equipment.push({ ...device, power: model?.power || [], id: device.localId, local: true });
        item.job.lines.push({
          equipmentId: device.localId,
          action: 'Installation du matériel.',
          photos: [],
          changes: [],
          battery: false,
        });
      }
      item.pending.push(device);
    }
    async function alter(action, index) {
      if (
        action === 'undo-device' &&
        !confirm('Retirer cette opération du brouillon ? Les photos d’un nouvel appareil seront supprimées.')
      )
        return;
      if (action === 'stop' && !confirm('Arrêter définitivement le chronomètre de cette intervention ?'))
        return;
      const position = data.items.findIndex((i) => i.job.id === selected.job.id);
      await save(false, (item) => {
        item.pending ??= [];
        if (action === 'add-device') addDevice(item);
        else if (action === 'undo-device') {
          const [device] = item.pending.splice(index, 1);
          if (device.oldId) delete item.job.lines.find((l) => l.equipmentId === device.oldId).replacement;
          else {
            item.job.lines = item.job.lines.filter((l) => l.equipmentId !== device.localId);
            item.equipment = item.equipment.filter((e) => e.id !== device.localId);
          }
        } else {
          if (
            ['start', 'resume'].includes(action) &&
            data.items.some((e) => e.job.id !== item.job.id && localClock(e).state === 'running')
          )
            throw Error('Mettez en pause le chronomètre de l’autre intervention.');
          (item.events ??= []).push({ op: action, at: localTime() });
          localClock(item);
        }
      });
      editCopy(position);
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
    ${data.suite ? '<p role="status" id="local-autosave">Sauvegarde automatique dans le coffre</p>' : ''}
${data.suite && typeof Patrimoine !== 'undefined' ? Patrimoine.offline(data.procedures, site.id) : ''}
${timerTools(item)}
 ${data.floors && typeof Parc !== 'undefined' ? Parc.offline(data, site.id) : ''}
    ${Bibliotheque.reader(data.catalog || data.catalogSheets || [])}<h3>Travaux par équipement</h3>
    ${deviceTools(item)}
    ${(item.pending || []).map((d, i) => `<div class="tour-row"><p>${join(d.oldId ? 'Remplacement' : 'Installation', d.name, d.serial, d.location)}</p><button class="link" data-tour="undo-device" data-n="${i}">Annuler cette opération</button></div>`).join('')}
    ${
      equipment.some((e) => e.serial) || Object.keys(data.parcCodes || {}).length
        ? `<label class="btn slim">${icon('camera', 16)} Trouver par QR ou code-barres<input type="file" accept="image/*" capture="environment" data-find hidden></label>
    <p id="tour-search-status" role="status"></p>`
        : ''
    }
    <p>Ne photographiez que les pièces. Les photos restent protégées avec le brouillon.</p>
    ${Remplacements.heading(equipment, job.lines)}
    ${equipment
      .map((e, i) => {
        const l = job.lines[i];
        return `<details class="workline" ${l.action || l.checks?.length || l.replacement || l.photos.length || l.battery || l.changes?.length ? 'open' : ''}>
        <summary><span class="info"><b>${esc(e.name)}</b><small>${join(e.brand, e.model, e.serial, e.location)}</small><small class="repl-badge"></small></span>${icon('chevron-down')}</summary>
        ${Remplacements.dates(e)}
        ${Bibliotheque.forDevice(e, data.catalog || data.catalogSheets || [], true)}${Materiel.rapport(l)}${Controles.editor(e, l, data.controls)}
        ${field('offline-' + i, 'Travail effectué', l.action, 'area', 'maxlength="5000"')}${Remplacements.controls(e, l, 'cell-' + i)}
        <div class="photos" id="localphotos-${i}">${previewsFor(i)}</div>
        <div class="directions"><label class="btn slim">${icon('camera')}Photo<input type="file" accept="image/*" capture="environment" data-n="${i}" hidden></label>
        <label class="btn slim">${icon('image')}Galerie<input type="file" accept="image/*" multiple data-n="${i}" hidden></label></div></details>`;
      })
      .join('')}
    ${field('local-summary', 'Conclusion', job.summary, 'area', 'maxlength="10000"')}
    ${field('local-next', 'Prochaine maintenance souhaitée', job.next, 'date', `min="${shift(job.date, 1)}"`)}
    <div class="actions sticky">${button('save', 'Enregistrer sur ce téléphone')}${item.ticket ? button('review', 'Vérifier et signer', 'btn primary') : ''}</div>`,
        true,
      );
      if (data.floors && typeof Parc !== 'undefined') Parc.bindPlans(dialog, data, site.id);
      Remplacements.bind(el('.inside'));
      Controles.bind(dialog, equipment, job.lines, data.controls, true);
      Dictee.bind(el('[name=local-summary]'));
      Bibliotheque.bindReader(dialog, data.catalog || data.catalogSheets || [], true);
      bindDevice();
    }
    async function findEquipment(input) {
      if (!input.files.length) return;
      const notice = el('#tour-search-status');
      notice.textContent = 'Lecture locale…';
      photosInProgress++;
      try {
        const code = (await decodePhoto(input.files[0]))?.code;
        if (!input.isConnected) return;
        const label = code && /^ET-[0-9a-f]{24}$/i.test(code) ? data.parcCodes?.[code.toUpperCase()] : null;
        const matches = selected.equipment
          .map((e, i) => ({ e, i }))
          .filter(({ e }) =>
            label ? e.id === label : code && e.serial?.trim().toLowerCase() === code.toLowerCase(),
          );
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
          const image = TerrainTour.reportPhoto(await convertPhoto(f));
          if (!input.isConnected) return;
          target.push(image);
          Controles.photos(dialog, selected.job.lines[n], Number(input.dataset.checkIndex));
          activity();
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
      if (data.procedures) {
        const keep = new Set(data.items.map((item) => item.site.id));
        data.procedures = {
          ...data.procedures,
          docs: data.procedures.docs.filter((d) => keep.has(d.clientId)),
        };
      }
      if (data.parcCodes) {
        const devices = new Set(data.items.flatMap((item) => item.equipment.map((e) => e.id)));
        data.parcCodes = Object.fromEntries(
          Object.entries(data.parcCodes).filter(([, id]) => devices.has(id)),
        );
      }
      if (data.floors) {
        const keep = new Set(data.items.map((item) => item.site.id));
        data.floors.maps = data.floors.maps.filter(
          (m) => keep.has(m.clientId) && Date.now() < data.floors.until,
        );
      }
      const encrypted = await TerrainTour.seal(data, cryptoKey, record.salt);
      encrypted.scope = await TerrainTour.scope(data, record.salt);
      await storage(encrypted, record.rev);
      record = encrypted;
    }
    async function save(render = true, transform) {
      const source = selected;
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
          checks: Controles.read(dialog, l),
        }))
        .filter(
          (l) =>
            l.action ||
            l.replacement ||
            l.changes.length ||
            l.checks !== undefined ||
            l.photos.length ||
            item.pending?.some((d) => !d.oldId && d.localId === l.equipmentId),
        );
      if (transform) transform(item);
      if (new TextEncoder().encode(JSON.stringify(item.job)).length > 14 * 1024 * 1024)
        throw Error('Ce brouillon dépasse 14 Mio. Retirez quelques photos.');
      item.dirty = true;
      const updated = { ...data, items: data.items.map((o) => (o.job.id === item.job.id ? item : o)) };
      await replace(updated);
      if (!cryptoKey || source !== selected) return;
      data = updated;
      if (render) list('Brouillon chiffré sur cet appareil. Synchronisez-le au retour du réseau.');
    }

    function signature(canvas) {
      const context = canvas.getContext('2d');
      context.lineWidth = 3;
      context.strokeStyle = '#102341';
      context.lineCap = 'round';
      const strokes = [];
      let active = null,
        count = 0;
      function point(event) {
        const box = canvas.getBoundingClientRect();
        return [
          Math.round(Math.max(0, Math.min(800, (800 * (event.clientX - box.left)) / box.width))),
          Math.round(Math.max(0, Math.min(240, (240 * (event.clientY - box.top)) / box.height))),
        ];
      }
      canvas.onpointerdown = (e) => {
        if (active !== null || strokes.length >= 100 || count >= 5999) return;
        renew();
        canvas.setPointerCapture(e.pointerId);
        active = e.pointerId;
        strokes.push([point(e)]);
        count++;
      };
      canvas.onpointermove = (e) => {
        if (e.pointerId !== active || count >= 6000) return;
        const line = strokes[strokes.length - 1],
          p = point(e);
        context.beginPath();
        context.moveTo(...line[line.length - 1]);
        context.lineTo(...p);
        context.stroke();
        line.push(p);
        count++;
      };
      canvas.onlostpointercapture = (e) => {
        if (e.pointerId !== active) return;
        if (strokes[strokes.length - 1].length < 2) {
          strokes.pop();
          count--;
        }
        active = null;
      };
      el('#reset-ink').onclick = () => {
        strokes.length = 0;
        count = 0;
        active = null;
        context.clearRect(0, 0, 800, 240);
      };
      canvas.readSignature = () => {
        const name = el('[name=signer]').value.trim();
        if (
          !name ||
          active !== null ||
          count < 4 ||
          !strokes.some((s) => s.some(([x, y]) => s[0][0] !== x || s[0][1] !== y))
        )
          throw Error('Indiquez le nom du signataire et tracez sa signature.');
        return { name, strokes: structuredClone(strokes) };
      };
    }
    async function review() {
      const n = data.items.findIndex((i) => i.job.id === selected.job.id);
      await save(false);
      const item = data.items[n];
      const { job, equipment } = item;
      if (!job.summary.trim() || item.pendingPower)
        throw Error('Complétez la conclusion et les changements de piles ou batteries.');
      if (localClock(item).state === 'running') throw Error('Arrêtez ou mettez en pause le chronomètre.');
      if (data.suite) {
        const problems = TerrainTour.reviewIssues(item);
        if (problems.length) throw Error(problems.join(' / '));
      }
      const reviewed = await TerrainTour.reviewDigest(item);
      touched = false;
      selected = null;
      panel(
        'Vérification des travaux',
        `<h3>${esc(item.site.name)}</h3><p>${esc(fullAddress(item.site))}</p><p>${join(job.type, format(job.date), job.time, readClock(item))}</p>
     ${job.lines
       .map((l) => {
         const e = equipment.find((d) => d.id === l.equipmentId);
         return `<section class="tour-row"><b>${join(e.name, e.brand, e.model, e.serial, e.location)}</b>
       ${Materiel.rapport(l)}${Controles.report(l)}
       <p class="preserve">${esc([l.action, ...Remplacements.details(l, format(job.date))].filter(Boolean).join('\n'))}</p>
       <div class="tour-proofs">${l.photos.map((p, i) => `<figure><img data-review-photo alt="Photo de l’intervention ${i + 1}" src="${esc(TerrainTour.photoSource(item, p))}"><figcaption>Photo ${i + 1}</figcaption></figure>`).join('')}</div></section>`;
       })
       .join('')}
     ${Remplacements.summary(job.lines)}
     <h3>Conclusion</h3><p class="preserve">${esc(job.summary)}</p>${job.next ? `<p>Prochaine visite souhaitée le ${format(job.next)}</p>` : ''}
     <h3>Signature du client</h3><p>La signature confirme ces travaux. Le rapport définitif et les éventuels montants seront établis après synchronisation.</p>
     ${field('signer', 'Nom du signataire', '', 'text', 'maxlength="140" autocomplete="off"')}
     <canvas id="mobile-ink" aria-label="Signature du client" width="800" height="240"></canvas>
     <button type="button" class="link" id="reset-ink">Effacer le tracé</button>
     ${data.capabilities.unsigned ? check('unsigned', 'Clôturer sans signature') : ''}
     ${item.mailable ? check('send-report', 'Envoyer le rapport à l’adresse enregistrée du site après synchronisation') : ''}
     <p>La clôture sera transmise dès que la tournée sera déverrouillée et connectée. Elle sera définitive après validation par le serveur.</p>
     <button type="button" class="btn primary" data-tour="finish" data-n="${n}">Confirmer la clôture et synchroniser</button>`,
        true,
      );
      const pad = el('#mobile-ink');
      try {
        await Promise.all([...dialog.querySelectorAll('[data-review-photo]')].map((img) => img.decode()));
      } catch {
        throw Error('Impossible d’afficher une photo. Revenez au brouillon avant de signer.');
      }
      if (!pad.isConnected || !dialog.open) return;
      signature(pad);
      pad.reviewed = reviewed;
    }
    async function finish(n) {
      const item = data.items[n];
      const reviewed = el('#mobile-ink').reviewed;
      if (!reviewed) throw Error('Vérification des photos incomplète.');
      const unsigned = el('[name=unsigned]')?.checked;
      if (unsigned && !confirm('Confirmer la clôture sans signature du client ?')) return;
      const finish = {
        at: localTime(),
        send: !!el('[name=send-report]')?.checked,
        signature: unsigned ? null : el('#mobile-ink').readSignature(),
        reviewed,
      };
      const updated = structuredClone(data);
      updated.items[n].finish = finish;
      TerrainTour.bundle(updated.items[n]);
      await replace(updated);
      data = updated;
      list('Clôture enregistrée sur ce téléphone. En attente de synchronisation.');
      await flush();
    }
    async function reopen(n) {
      if (data.items[n].finish) {
        if (
          !confirm(
            'Annuler la clôture en attente et effacer la signature ? Le client devra vérifier et signer à nouveau.',
          )
        )
          return;
        const updated = structuredClone(data);
        delete updated.items[n].finish;
        await replace(updated);
        data = updated;
      }
      editCopy(n);
    }
    let retryTimer;
    function retryOnce() {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => void connected(false), 2200);
    }
    async function flush(retry = true) {
      clearTimeout(retryTimer);
      if (!navigator.onLine || !data || !dialog.open || selected || !el('[data-tour=lock]')) return;
      const errors = [];
      for (const item of data.items.filter((i) => i.finish)) {
        if (!data || !dialog.open || !navigator.onLine) break;
        try {
          await sync(data.items.indexOf(item));
        } catch (error) {
          if (retry && error instanceof TypeError) retryOnce();
          errors.push(
            `${item.site.name} · ${error.message === 'Failed to fetch' ? 'Réseau indisponible. Clôture conservée.' : error.message}`,
          );
        }
      }
      if (errors.length && data) message(errors.join(' / '));
    }
    async function connected(retry = true) {
      if (!data || !dialog.open) return;
      if (busy || photosInProgress) {
        if (retry && data.items.some((item) => item.finish)) retryOnce();
        return;
      }
      busy = true;
      dialog.inert = true;
      try {
        await flush(retry);
        await recheck();
      } finally {
        busy = false;
        dialog.inert = false;
      }
    }

    async function sync(i) {
      const indicator = data?.suite && el('[data-queue="' + i + '"]');
      if (indicator) indicator.textContent = 'Envoi en cours…';
      try {
        await transmit(i);
        if (indicator && indicator.isConnected) indicator.textContent = TerrainTour.queue(data.items[i]);
      } catch (e) {
        if (indicator && indicator.isConnected)
          indicator.textContent =
            e instanceof TypeError ? 'Réseau indisponible · en attente' : 'Action requise · ' + e.message;
        throw e;
      }
    }
    async function transmit(i) {
      if (db?.me && !techSession()) throw Error(revoked);
      const item = data.items[i];
      if (
        !item.finish &&
        !confirm(
          `Envoyer les travaux et les photos du site « ${item.site.name} » puis retirer cette visite de la tournée locale ?`,
        )
      )
        return;
      const current = await request('state');
      await refresh(current);
      if (!data || !TerrainTour.authorized(current)) throw Error(revoked);
      TerrainTour.checkOwner(data, current);
      const body = item.ticket ? TerrainTour.bundle(item) : TerrainTour.upload(data, item, current);
      if ((await storage())?.rev !== record.rev)
        throw Error('Copie modifiée dans un autre onglet. Rouvrez la tournée.');
      if (item.ticket) await request('tournee/sync', body);
      else await request('jobs/' + item.job.id, body, 'PUT');
      dirtyServer = true;
      const updated = { ...data, items: data.items.filter((o) => o !== item) };
      try {
        if (updated.items.length) {
          await replace(updated);
          data = updated;
          list(
            item.finish
              ? 'Intervention clôturée et rapport archivé.'
              : 'Brouillon transmis. Contrôlez et clôturez la visite en ligne.',
          );
        } else {
          await storage(null, record.rev);
          clear();
          panel(
            'Synchronisation terminée',
            (item.finish
              ? '<p>Intervention clôturée et rapport archivé. Copie locale supprimée.</p>'
              : '<p>Le brouillon a été transmis et la copie locale supprimée. Ouvrez la visite en ligne pour la contrôler et la clôturer.</p>') +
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
        case 'add-device':
        case 'undo-device':
        case 'start':
        case 'resume':
        case 'stop':
        case 'pause':
          return alter(target.dataset.tour, n);
        case 'review':
          return review();
        case 'finish':
          return finish(n);
        case 'edit':
          return reopen(n);
        case 'save':
          return save();
        case 'back':
          if (!touched || confirm('Quitter le brouillon sans enregistrer ?')) list();
          break;
        case 'compare': {
          const state = await request('state');
          await refresh(state);
          if (!data?.suite) throw Error(revoked);
          const differences = TerrainTour.compare(data, data.items[n], state);
          panel(
            'Téléphone et serveur',
            button('back', 'Retour à la tournée', 'btn slim') +
              '<p>Aucune fusion automatique. En cas de conflit, reportez les modifications après vérification.</p>' +
              (differences
                .map(
                  ([label, local, remote]) =>
                    `<section class="tour-row"><b>${esc(label)}</b><p>Téléphone · ${esc(String(local) || '—')}</p><p>Serveur · ${esc(String(remote) || '—')}</p></section>`,
                )
                .join('') || '<p>Aucune différence sur les champs comparés.</p>'),
          );
          break;
        }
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
          Controles.photos(dialog, selected.job.lines[n]);
          el('#localphotos-' + n).innerHTML = previewsFor(n);
          activity();
          break;
      }
    }
    dialog.addEventListener('click', async (e) => {
      e.stopPropagation();
      renew();
      const target = e.target.closest('button[data-tour]');
      if (!target || busy) return;
      if (photosInProgress) return message('Traitement de la photo en cours.');
      if (draftWrite) {
        try {
          await draftWrite;
        } catch {
          return message('Brouillon non enregistré. Vérifiez la saisie.');
        }
      }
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
      if (selected && !event.target.matches('[data-find], #mobile-device *, input[type=file]')) activity();
    });
    dialog.addEventListener('change', (event) => {
      event.stopPropagation();
      if (event.target.closest('.serial-scan')) return;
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
      if (!document.hidden && data) void connected();
    });
    window.addEventListener('online', () => void connected());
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
    return { menu, tourButton, unavailable, serial, simCards, endSession, refresh, scanner };
  })();
