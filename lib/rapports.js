// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, text, object } = require('./validation');
const { readJson, json } = require('./http');
const { jobPhoto } = require('./photos');
const { currentOwner } = require('./sites');
const rights = require('./droits');
const { isDeepStrictEqual } = require('node:util');
const { randomUUID } = require('node:crypto');
const replacements = require('../public/remplacements');
const cap = 18 * 1024 * 1024;
// Une signature est un tracé sans vitesse, pression ou autre mesure biométrique.
function signature(value) {
  if (!value) return null;
  const { name, strokes } = object(value);
  ensure(
    Array.isArray(strokes) && strokes.length >= 1 && strokes.length <= 100,
    400,
    'Signature vide ou trop complexe.',
  );
  let n = 0;
  const lines = strokes.map((line) => {
    ensure(Array.isArray(line) && line.length > 1, 400, 'Tracé de signature invalide.');
    return line.map((p) => {
      ensure(
        ++n <= 6000 &&
          Array.isArray(p) &&
          p.length === 2 &&
          Number.isInteger(p[0]) &&
          Number.isInteger(p[1]) &&
          p[0] >= 0 &&
          p[0] <= 800 &&
          p[1] >= 0 &&
          p[1] <= 240,
        400,
        'Tracé de signature invalide.',
      );
      return p;
    });
  });
  ensure(
    n >= 4 && lines.some((stroke) => stroke.some(([x, y]) => x !== stroke[0][0] || y !== stroke[0][1])),
    400,
    'Tracez votre signature.',
  );
  return JSON.stringify({
    name: text(name, 'Nom du signataire', 140, true),
    strokes: lines,
    at: new Date().toISOString(),
  });
}
function close(store, id, body, job, site, actor = store.get('users', job.userId)) {
  ensure(actor && actor.active !== false, 403, 'Accès refusé.');
  if (!body.signature) rights.requireRight(store, actor, 'cloturer_sans_signature');
  if (body.autoRecipient) rights.requireRight(store, actor, 'envoyer_rapport_client');
  const ink = signature(body.signature);
  const recipient = site.email || store.get('customers', site.customerId)?.email || '';
  let delivery = 'manual';
  if (site.autoReport && body.autoRecipient && store.allowAutomatic?.()) {
    // Sans accès aux coordonnées, seule la confirmation du destinataire
    // enregistré est possible. Aucune adresse à deviner ou à injecter.
    const visible = rights.has(store, actor, 'voir_coordonnees_client');
    ensure(visible || body.autoRecipient === true, 403, 'Accès refusé.');
    ensure(
      (!visible || site.email === body.autoRecipient) && address(site.email),
      409,
      'Le destinataire a changé. Vérifiez la fiche du site.',
    );
    delivery = 'queued';
    job.autoRequestedBy = actor.id;
  }
  store.db
    .prepare('INSERT INTO receipts(id,ink,recipient,delivery) VALUES(?,?,?,?)')
    .run(id, ink, recipient, delivery);
  job.signed = !!ink;
}
const duration = (ms) =>
  [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
const fr = (s) => s.split('-').reverse().join('/');
const join = (...items) => items.filter(Boolean).join('   ·   ');
const removedPhotos = (line) =>
  Array.from(
    { length: line.removedPhotos?.count || 0 },
    () => 'Photo effacée le ' + fr(line.removedPhotos.day),
  );
function createPdf(db, job, ink, demo) {
  const PDF = require('pdfkit');
  const doc = new PDF({
    size: 'A4',
    margins: { top: 50, left: 46, right: 46, bottom: 55 },
    info: { Title: 'Rapport d’intervention', Author: job.snapshot.company },
    autoFirstPage: false,
    bufferPages: true,
  });
  const ref = job.id.slice(0, 8).toUpperCase();
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (x) => chunks.push(x));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
  });
  const dark = '#102341',
    muted = '#465a70',
    accent = job.snapshot.brand?.ink || '#06765a';
  const line = (y, c = '#d9e3ea') => doc.moveTo(46, y).lineTo(549, y).strokeColor(c).stroke();
  const room = (h) => {
    if (doc.y + h > 776) doc.addPage();
  };
  function txt(s, size = 11, bold = false, color = dark, spacing = 5) {
    if (!s) return;
    doc
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(size)
      .fillColor(color);
    const value = String(s).replace(/[\u202f\u00a0]/g, ' ');
    const h = doc.heightOfString(value, { width: 503, lineGap: 2 });
    room(Math.min(100, h) + spacing);
    doc.text(value, 46, doc.y, { width: 503, lineGap: 2 });
    doc.y += spacing;
  }
  const heading = (t) => {
    room(55);
    doc.y += 12;
    txt(t, 14, true, accent, 7);
  };
  doc.addPage();
  const snap = job.snapshot,
    c = snap.client;
  const logo = require('./marque').logo(db, snap.brand);
  if (logo) {
    const top = doc.y;
    doc.image(logo, 46, top, { fit: [151, 54], align: 'left', valign: 'center' });
    doc.y = top + 60;
  }
  txt(snap.company, 16, true);
  line(doc.y + 4, snap.brand?.color || '#10b981');
  doc.y += 22;
  txt(
    `Rapport ${job.type === 'Maintenance' ? 'de maintenance' : job.type === 'Installation' ? 'd’installation' : 'de dépannage'}`,
    24,
    true,
  );
  txt(`Réf. ${ref}   /   ${fr(job.date)} à ${job.time}`, 11, false, muted);
  heading('Client et site');
  txt(join(snap.customerName !== c.name ? snap.customerName : null, c.name), 12, true);
  txt([c.address, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '));
  txt(
    join(
      `Intervenant : ${snap.user.name}`,
      job.contractId ? 'Contrat ' + snap.contractNumber : 'À la demande',
      `Durée prévue ${job.duration} min`,
    ),
    10,
    false,
    muted,
  );
  if (job.timer)
    txt(
      join(
        'Temps hors pauses ' + duration(job.timer.elapsedMs),
        job.timer.billedMinutes ? `${job.timer.billedMinutes} min facturables` : null,
      ),
      11,
      true,
    );
  if (job.lines.length) heading('Travaux réalisés');
  let bytes = 0;
  for (const item of job.lines) {
    const e = snap.equipment.find((x) => x.id === item.equipmentId);
    room(80);
    txt(e?.name, 12, true);
    txt(join(e?.brand, e?.model, e?.serial && 'N° ' + e.serial, e?.location), 10, false, muted);
    if (item.replacement) txt(item.replacement.description, 11, true);
    for (const test of item.checks || []) {
      const result = { conforme: 'Conforme', defaut: 'Défaut', non_teste: 'Non testé' }[test.state];
      const follow = test.state === 'defaut' ? (test.resolved ? 'Résolu sur place' : 'Suivi SAV') : '';
      txt(
        join(
          test.label,
          result,
          follow,
          test.photo ? 'Photo ' + test.photo + (item.photos[test.photo - 1] ? '' : ' effacée') : '',
        ),
        11,
        true,
      );
      if (test.note) txt(test.note, 10, false, muted);
    }
    txt(item.action);
    for (const detail of replacements.details(item, fr(job.date))) txt(detail, 11, true);
    for (let i = 0; i < item.photos.length; i += 2) {
      room(144);
      const y = doc.y;
      for (let k = i; k < Math.min(i + 2, item.photos.length); k++) {
        const photo = jobPhoto(db, item.photos[k].split('/').pop(), job.id, item.equipmentId);
        bytes += photo.length;
        ensure(bytes <= 64 * 1024 * 1024, 413, 'Pour ce rapport volumineux, utilisez la fonction Imprimer.');
        doc.image(photo, 46 + (k - i) * 254, y, { fit: [244, 132], align: 'center', valign: 'center' });
      }
      doc.y = y + 140;
    }
    removedPhotos(item).forEach((notice, i) => txt(`${i + 1}. ${notice}`, 10, false, muted));
    line(doc.y + 2);
    doc.y += 14;
  }
  const groups = replacements.totals(job.lines);
  if (groups.length) {
    // Conserver les lignes récapitulatives et le début de la conclusion ensemble.
    room(Math.min(246, 94 + groups.length * 18) + (ink ? 188 : 0));
    heading('Consommation par référence');
    txt(replacements.counts(groups), 11, true);
    for (const group of groups) {
      const type = group.kind === 'pile' ? 'Piles' : 'Batteries';
      txt(join(type, group.qty + ' × ' + group.ref), 11, false, muted);
    }
  }
  if (ink) room(220);
  heading('Conclusion');
  txt(job.summary);
  if (job.next) txt(`Prochaine maintenance recommandée le ${fr(job.next)}`, 11, true, accent);
  if (ink) {
    room(154);
    heading('Signature du client');
    txt(ink.name, 11, true);
    txt(
      'Prise de connaissance du rapport le ' +
        new Date(ink.at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) +
        ' (heure de Paris)',
      9,
      false,
      muted,
    );
    const top = doc.y;
    doc.save().translate(46, top).scale(0.32).lineWidth(3.2).strokeColor(dark).lineCap('round');
    for (const stroke of ink.strokes) {
      doc.moveTo(...stroke[0]);
      for (const pt of stroke.slice(1)) doc.lineTo(...pt);
      doc.stroke();
    }
    doc.restore();
  }
  const { count } = doc.bufferedPageRange();
  for (let n = 0; n < count; n++) {
    doc.switchToPage(n);
    line(793);
    doc.page.margins.bottom = 0;
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(muted)
      .text(
        `ElectroniSafe Terrain   /   ${demo ? 'Démonstration   /   ' : ''}${ref}   /   Document destiné au client`,
        46,
        803,
        { lineBreak: false },
      );
    doc.text(`${n + 1} / ${count}`, 490, 803, { align: 'right', width: 59 });
  }
  doc.end();
  return result;
}
function mailConfig(env) {
  if (!env.TERRAIN_SMTP_HOST) return null;
  const port = Number(env.TERRAIN_SMTP_PORT || 465);
  ensure(
    [465, 587].includes(port) &&
      address(env.TERRAIN_SMTP_FROM) &&
      env.TERRAIN_SMTP_USER &&
      env.TERRAIN_SMTP_PASSWORD,
    500,
    'Configuration SMTP incomplète.',
  );
  return {
    from: env.TERRAIN_SMTP_FROM,
    transport: require('nodemailer').createTransport({
      host: env.TERRAIN_SMTP_HOST,
      port,
      secure: port === 465,
      requireTLS: true,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      auth: { user: env.TERRAIN_SMTP_USER, pass: env.TERRAIN_SMTP_PASSWORD },
      connectionTimeout: 15000,
      socketTimeout: 30000,
      disableFileAccess: true,
      disableUrlAccess: true,
    }),
  };
}
function address(s) {
  return typeof s === 'string' && s.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s);
}
function service({ database, demo, signedIn, security, mailTransport }) {
  // Le mode démo ne peut jamais se connecter à un relais SMTP.
  const mail = demo ? null : mailTransport || mailConfig(process.env);
  const sending = new Set();
  const db = database.db;
  const receipt = (id) => db.prepare('SELECT * FROM receipts WHERE id=?').get(id);
  const archived = (job) => {
    const site = database.get('clients', job.clientId);
    return !currentOwner(job) || !site || !!site.archivedOn;
  };
  function authorize(job, actor, kind) {
    ensure(
      actor &&
        actor.active !== false &&
        (actor.role === 'admin' || !archived(job)) &&
        rights.canReadJob(database, actor, job),
      403,
      'Accès refusé.',
    );
    if (kind === 'pdf') rights.requireRight(database, actor, 'telecharger_pdf');
    if (kind === 'send') rights.requireRight(database, actor, 'envoyer_rapport_client');
  }
  // Le PDF est construit à partir des mêmes données filtrées que la fiche.
  // Une révocation ou une purge pendant la génération doit bloquer sa remise.
  function prepare(job, ink, actor, kind, refresh) {
    const view = rights.projectJob(database, actor, job);
    return {
      content: createPdf(db, view, ink, demo || !!mail?.simulated),
      check() {
        ensure(
          database.get('jobs', job.id)?.version === job.version,
          409,
          'Rapport modifié ou effacé. Actualisez la page.',
        );
        const current = refresh();
        ensure(current?.id === actor.id, 403, 'Session modifiée.');
        authorize(job, current, kind);
        ensure(
          isDeepStrictEqual(view, rights.projectJob(database, current, job)),
          403,
          'Droits modifiés. Actualisez la page.',
        );
      },
    };
  }
  async function route(req, res, path) {
    const [, id, kind] = /^\/api\/reports\/([\w-]+)\/(info|pdf|send)$/.exec(path) || [];
    ensure(id && req.method === (kind === 'send' ? 'POST' : 'GET'), 404, 'Ressource inconnue.');
    const initial = signedIn(req);
    const body = kind === 'send' ? await readJson(req) : null;
    const user = kind === 'send' ? signedIn(req) : initial;
    ensure(initial.id === user.id, 403, 'Session modifiée.');
    const job = database.get('jobs', id);
    ensure(job?.status === 'done', 404, 'Rapport introuvable.');
    authorize(job, user, kind);
    const inactive = archived(job);
    const row = receipt(id);
    const ink = row?.ink ? JSON.parse(row.ink) : null;
    const recipient = inactive ? '' : row?.recipient || '';
    const visible = rights.has(database, user, 'voir_coordonnees_client');
    if (kind === 'info')
      return json(res, {
        ink,
        archived: inactive,
        recipient: visible ? recipient : '',
        hasRecipient: address(recipient),
        simulated: !!mail?.simulated,
        delivery: row?.delivery,
        enabled: !!mail && address(recipient) && rights.has(database, user, 'envoyer_rapport_client'),
        sentAt: row?.sentAt || null,
      });
    if (kind === 'pdf') {
      const pdf = prepare(job, ink, user, kind, () => signedIn(req));
      const content = await pdf.content;
      pdf.check();
      security.log(user, 'pdf', 'jobs', id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="Terrain-${id.slice(0, 8)}.pdf"`);
      return res.end(content);
    }
    ensure(!inactive, 409, 'L’envoi est désactivé pour les archives et les anciens titulaires du site.');
    ensure(mail, 409, 'L’envoi SMTP est désactivé.');
    ensure(visible || body.recipient === undefined, 403, 'Accès refusé.');
    ensure(
      address(recipient) && (!visible || body.recipient === recipient) && body.confirm === true,
      400,
      'Vérifiez l’adresse du destinataire.',
    );
    ensure(
      !['sending', 'queued'].includes(row.delivery),
      409,
      'Ce rapport figure dans la file des envois automatiques.',
    );
    const sentAt = await dispatch(job, ink, user, row, () => signedIn(req));
    json(res, { ok: true, sentAt });
  }
  async function deliver(id) {
    const row = receipt(id);
    const job = database.get('jobs', id);
    const allowed = () => {
      const site = database.get('clients', job.clientId);
      return (
        mail &&
        database.allowAutomatic?.() &&
        currentOwner(job) &&
        site?.autoReport &&
        !site.archivedOn &&
        site.email === row.recipient &&
        address(row.recipient)
      );
    };
    ensure(
      row?.delivery === 'sending' && !row.sentAt && job?.status === 'done' && allowed(),
      409,
      'Envoi non autorisé.',
    );
    // Pour les files antérieures à la gestion des droits, utiliser le compte
    // affecté, sans conférer au service les privilèges du responsable.
    const requester = () => database.get('users', job.autoRequestedBy || job.userId);
    const actor = requester();
    authorize(job, actor, 'send');
    return dispatch(
      job,
      row.ink ? JSON.parse(row.ink) : null,
      actor,
      row,
      () => {
        ensure(allowed(), 409, 'Envoi non autorisé.');
        return requester();
      },
      { id: 'service-rapports' },
    );
  }
  async function dispatch(job, ink, actor, row, refresh, user = actor) {
    const id = job.id;
    const recipient = row.recipient;
    ensure(
      !sending.has(id) && (!row.sentAt || Date.now() - Date.parse(row.sentAt) > 60000),
      409,
      'Envoi déjà en cours ou récent.',
    );
    sending.add(id);
    try {
      const pdf = prepare(job, ink, actor, 'send', refresh);
      const content = await pdf.content;
      pdf.check();
      ensure(content.length <= cap, 413, 'Pièce jointe trop volumineuse pour le courrier.');
      const current = receipt(id);
      ensure(
        !archived(job) &&
          current?.recipient === recipient &&
          current.delivery === row.delivery &&
          current.sentAt === row.sentAt,
        409,
        'Le rapport ou son destinataire a changé. Aucun envoi effectué.',
      );
      const notices = job.lines.flatMap(removedPhotos).map((text, i) => `${i + 1}. ${text}`);
      try {
        const sent = await mail.transport.sendMail({
          from: { address: mail.from, name: 'ElectroniSafe Terrain' },
          to: [{ address: recipient }],
          messageId: `<${randomUUID()}@${mail.from.split('@')[1]}>`,
          subject: 'Votre rapport d’intervention du ' + fr(job.date),
          text:
            'Bonjour,\n\nVeuillez trouver ci-joint votre rapport d’intervention. Ce document est confidentiel.\n\n' +
            (notices.length ? notices.join('\n') + '\n\n' : '') +
            job.snapshot.company,
          attachments: [
            { filename: 'Rapport-' + job.date + '.pdf', content, contentType: 'application/pdf' },
          ],
        });
        ensure(sent.accepted?.length, 502, 'Courrier non accepté.');
      } catch {
        security.log(user, 'send-failed', 'jobs', id);
        ensure(false, 502, 'Envoi non confirmé. Vérifiez le relais de messagerie avant de réessayer.');
      }
      const sentAt = new Date().toISOString();
      database.atomic(() => {
        db.prepare("UPDATE receipts SET sentAt=?,delivery='sent' WHERE id=? AND recipient=?").run(
          sentAt,
          id,
          recipient,
        );
        security.log(user, 'send', 'jobs', id);
      });
      return sentAt;
    } finally {
      sending.delete(id);
    }
  }
  return { enabled: !!mail, route, deliver, busy: (id) => sending.has(id) };
}
module.exports = { mailConfig, address, service, close, signature, createPdf };
