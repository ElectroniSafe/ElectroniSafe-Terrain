// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { ensure, text, identifier, number, choice, day, object, bool } = require('./validation');
const { today } = require('./business');
const { json, readJson } = require('./http');
const { render } = require('./facture-pdf');
const { currentOwner } = require('./sites');
const setting = 'billing.settings';
const sequence = 'billing.next';
const schema = `CREATE TABLE IF NOT EXISTS billing_docs(
 id TEXT PRIMARY KEY, clientId TEXT NOT NULL, customerId TEXT NOT NULL, day TEXT NOT NULL, number TEXT NOT NULL UNIQUE,
 reference TEXT, original TEXT UNIQUE, data TEXT NOT NULL, pdf BLOB NOT NULL,
 shared INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS billing_site ON billing_docs(clientId,customerId);
CREATE TABLE IF NOT EXISTS billing_payments(
 id TEXT PRIMARY KEY, billId TEXT NOT NULL REFERENCES billing_docs(id) ON DELETE CASCADE,
 day TEXT NOT NULL, method TEXT NOT NULL, cents INTEGER NOT NULL, ref TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS billing_history ON billing_payments(billId);
CREATE TRIGGER IF NOT EXISTS billing_detach AFTER UPDATE OF data ON clients
 WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL OR json_extract(NEW.data,'$.customerId') IS NOT json_extract(OLD.data,'$.customerId')
 BEGIN UPDATE billing_docs SET shared=0 WHERE clientId=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS billing_delete AFTER DELETE ON clients
 BEGIN UPDATE billing_docs SET shared=0 WHERE clientId=OLD.id; END;
CREATE TRIGGER IF NOT EXISTS billing_immutable BEFORE UPDATE OF id,number,day,reference,original,clientId,customerId,data,pdf ON billing_docs
 BEGIN SELECT RAISE(ABORT,'Document définitif'); END;`;
function init(s) {
  s.db.exec(schema);
}
const digest = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
const read = (s) => JSON.parse(s.setting(setting) || 'null');
const decimal = (value, label, scale, max) => {
  number(value, 0, max, label, false);
  const scaled = Math.round(value * scale);
  ensure(scaled / scale === value, 400, 'Précision incorrecte pour ' + label.toLowerCase() + '.');
  return scaled;
};
function words(x, label, len = 180, required = true) {
  const result = text(x, label, len, required);
  ensure(!/[\p{Cc}\p{Cf}]/u.test(result.replace(/\r?\n/g, '')), 400, label + ' invalide.');
  return result;
}
// Article L441-9 du Code de commerce : la facture indique les conditions d’escompte,
// le taux des pénalités de retard et, entre professionnels seulement, l’indemnité
// forfaitaire pour frais de recouvrement (articles L441-10 et D441-5). Ce texte est
// proposé à la saisie ; l’émetteur reste responsable de l’adapter à son activité.
const defaultTerms =
  'Paiement à l’échéance indiquée sur la facture. Pas d’escompte pour paiement anticipé. ' +
  'En cas de retard de paiement, pénalités exigibles dès le lendemain de l’échéance : ' +
  'taux de refinancement le plus récent de la Banque centrale européenne majoré de 10 points ' +
  'pour les clients professionnels, intérêts au taux légal après mise en demeure pour les clients particuliers.';
const recoveryFee =
  'Indemnité forfaitaire pour frais de recouvrement en cas de retard de paiement : 40 euros ' +
  '(articles L441-10 et D441-5 du Code de commerce).';
const recoveryMention = /indemnit[ée]s?\s+forfaitaires?|frais\s+de\s+recouvrement/i;
// L’indemnité ne doit jamais figurer sur la facture d’un particulier : elle est
// ajoutée par le logiciel selon le type de client, jamais par le texte libre.
function checkTerms(terms, status) {
  ensure(
    /escompte/i.test(terms) && /p[ée]nalit/i.test(terms),
    status,
    'Indiquez les conditions d’escompte et le taux des pénalités de retard (article L441-9 du Code de commerce).',
  );
  ensure(
    !recoveryMention.test(terms),
    status,
    'L’indemnité forfaitaire de recouvrement est ajoutée automatiquement aux factures des clients professionnels : retirez-la des conditions de l’émetteur.',
  );
  return terms;
}
function issuer(b) {
  const registration = words(b.registration, 'SIRET', 24).replace(/\s/g, '');
  ensure(/^\d{14}$/.test(registration), 400, 'Le SIRET doit contenir 14 chiffres.');
  return {
    name: words(b.name, 'Raison sociale'),
    address: words(b.address, 'Adresse de facturation', 350),
    registration,
    vat: words(b.vat, 'TVA intracommunautaire', 50, false),
    legal: words(b.legal, 'Mentions de l’entreprise', 380),
    terms: checkTerms(words(b.terms, 'Conditions de règlement et de retard', 700), 400),
  };
}
// Quantités en millièmes, tarifs en centimes et taux en centièmes de point.
// Le temps est calculé sur les minutes exactes, sans arrondir les heures.
function calculate(rows) {
  ensure(Array.isArray(rows) && rows.length > 0 && rows.length <= 60, 400, 'Prévoyez entre 1 et 60 lignes.');
  const bases = new Map();
  const lines = rows.map((raw) => {
    const r = object(raw),
      unit = choice(r.unit, ['unité', 'forfait', 'km', 'minutes'], 'Unité');
    const timed = unit === 'minutes';
    const quantity = decimal(r.qty, 'Quantité', timed ? 1 : 1000, 100000);
    const price = decimal(r.price, 'Prix', 100, 1_000_000);
    const rate = decimal(r.vat, 'TVA', 100, 100);
    const rebate = decimal(r.discount ?? 0, 'Remise', 100, 100);
    ensure(quantity > 0, 400, 'Quantité positive obligatoire.');
    const base = BigInt(quantity) * BigInt(price) * BigInt(10000 - rebate);
    const divisor = BigInt((timed ? 60 : 1000) * 10000);
    const net = Number((base + divisor / 2n) / divisor);
    ensure(net <= 1e11, 400, 'Montant de ligne trop élevé.');
    bases.set(rate, (bases.get(rate) || 0) + net);
    return { label: words(r.label, 'Désignation', 220), unit, qty: r.qty, price, rate, rebate, net };
  });
  const taxes = Array.from(bases, ([rate, net]) => ({
    rate,
    net,
    tax: Number((BigInt(rate) * BigInt(net) + 5000n) / 10000n),
  })).sort((a, b) => a.rate - b.rate);
  const net = taxes.reduce((n, r) => n + r.net, 0),
    tax = taxes.reduce((n, r) => n + r.tax, 0);
  ensure(net > 0, 400, 'Montant total positif obligatoire.');
  return { lines, taxes, net, tax, total: net + tax };
}
function checkSite(s, id) {
  const site = s.get('clients', identifier(id)),
    customer = site && s.get('customers', site.customerId);
  ensure(site && customer && !site.archivedOn && !customer.archivedOn, 409, 'Site ou client indisponible.');
  return { site, customer };
}
const load = (s, id) => {
  const row = s.db.prepare('SELECT id,data,shared FROM billing_docs WHERE id=?').get(identifier(id));
  ensure(row, 404, 'Facture introuvable.');
  return { id: row.id, ...JSON.parse(row.data), shared: !!row.shared };
};
function numbered(s, credit, date) {
  const last = s.db.prepare('SELECT day FROM billing_docs ORDER BY day DESC LIMIT 1').get();
  ensure(!last || date >= last.day, 409, 'Vérifiez la date de l’ordinateur avant émission.');
  const seq = Number(s.setting(sequence) || 1);
  const prefix = (credit ? 'AV' : 'FA') + '-' + date.slice(0, 4) + '-';
  const number = prefix + String(seq).padStart(6, '0');
  ensure(
    !s.db.prepare('SELECT 1 FROM gestion_docs WHERE number=?').get(number),
    409,
    'Ce numéro est déjà associé à un document importé. Vérifiez la numérotation.',
  );
  return { number, seq, date };
}
function prepare(s, b, demo = false) {
  const date = today();
  let result;
  if (b.original) {
    const current = load(s, b.original);
    ensure(
      !current.original && !s.db.prepare('SELECT 1 FROM billing_docs WHERE original=?').get(current.id),
      409,
      'Document déjà annulé ou avoir non modifiable.',
    );
    const { id, shared, ...original } = current;
    const marque = require('./marque');
    result = {
      ...original,
      ...numbered(s, true, date),
      due: date,
      demo,
      original: id,
      originalNumber: current.number,
      reason: words(b.reason, 'Motif de l’avoir', 350),
      reference: null,
      // Un avoir ne réclame aucun paiement au client.
      recovery: '',
      // Le logo n’est pas conservé avec la facture : l’avoir reprend celui de la marque actuelle.
      logo: marque.logo(s.db, marque.snapshot(s))?.toString('base64'),
      net: -current.net,
      tax: -current.tax,
      total: -current.total,
      lines: current.lines.map((l) => ({ ...l, net: -l.net })),
      taxes: current.taxes.map((t) => ({ ...t, net: -t.net, tax: -t.tax })),
      ...require('./situations').correction(s, current, b),
    };
  } else {
    const seller = read(s);
    ensure(seller, 409, 'Renseignez l’émetteur des factures.');
    checkTerms(seller.terms, 409);
    const { site, customer } = checkSite(s, b.clientId);
    ensure(
      typeof b.consumer === 'boolean',
      400,
      'Précisez si le client est un particulier ou un professionnel.',
    );
    const delivery = day(b.delivery, true),
      due = day(b.due, true);
    ensure(delivery <= date && due >= date, 400, 'Vérifiez la date des travaux et l’échéance.');
    const step = b.stage && require('./situations').stage(s, b, customer, site, calculate, decimal);
    const amounts = step ? step.amounts : calculate(b.lines);
    const exempt = amounts.taxes.some((t) => !t.rate);
    const buyer = {
      name: customer.name,
      address: words(b.address, 'Adresse de facturation', 350),
      registration: words(b.registration, 'Identification client', 80, false),
      vat: words(b.vat, 'TVA client', 50, false),
      consumer: b.consumer,
    };
    let origin = '',
      quotedVisit = '',
      reference = null;
    ensure(!(b.quote && b.job), 400, 'Choisissez une seule origine.');
    if (step) {
      reference = step.reference;
      origin = step.stage.mode + ' · ' + step.stage.name;
    }
    if (b.quote) {
      const row = s.db
        .prepare('SELECT * FROM gestion_docs WHERE id=? AND clientId=?')
        .get(identifier(b.quote), site.id);
      const doc = row && JSON.parse(row.data);
      ensure(
        currentOwner(doc) &&
          doc.kind === 'devis' &&
          doc.accepted &&
          !doc.cancelled &&
          (!doc.commercial || doc.expires > date),
        409,
        'Devis accepté introuvable pour ce site.',
      );
      ensure(
        Math.round(doc.amount * 100) === amounts.net,
        409,
        'Le total HT doit correspondre au devis accepté.',
      );
      if (doc.commercial) {
        const j = doc.visitId && s.get('jobs', doc.visitId);
        quotedVisit = doc.visitId;
        ensure(
          currentOwner(j) && j.clientId === site.id && j.status === 'done' && j.date === delivery,
          409,
          'Clôturez la visite liée au devis et vérifiez sa date.',
        );
        ensure(
          require('node:util').isDeepStrictEqual(calculate(doc.lines), amounts),
          409,
          'Les lignes et la TVA doivent être identiques au devis accepté.',
        );
      }
      ensure(
        !summary(s).some((d) => !d.original && !d.credit && d.stage?.quoteIds?.includes(row.id)),
        409,
        'Cette affaire comporte déjà une facturation par lot.',
      );
      reference = 'devis/' + row.id;
      origin =
        'Devis ' +
        row.number +
        (doc.commercial ? ' · Intervention ' + doc.visitId.slice(0, 8).toUpperCase() : '');
    }
    if (b.job) {
      const j = s.get('jobs', identifier(b.job));
      ensure(
        currentOwner(j) && j.clientId === site.id && j.status === 'done' && j.date === delivery,
        409,
        'Intervention clôturée du site et date des travaux requises.',
      );
      ensure(
        !s.db
          .prepare(
            "SELECT 1 FROM gestion_docs WHERE json_extract(data,'$.visitId')=? AND clientId=? AND json_extract(data,'$.commercial')=1 AND json_extract(data,'$.formerOwner') IS NULL",
          )
          .get(j.id, site.id),
        409,
        'Cette visite dépend d’un devis détaillé. Facturez le devis pour éviter un doublon.',
      );
      ensure(
        !s.db
          .prepare(
            "SELECT 1 FROM billing_docs WHERE original IS NULL AND json_extract(data,'$.quotedVisit')=? AND id NOT IN (SELECT original FROM billing_docs WHERE original IS NOT NULL)",
          )
          .get(j.id),
        409,
        'Cette visite est déjà facturée via un devis.',
      );
      reference = 'visite/' + j.id;
      origin = 'Intervention ' + j.id.slice(0, 8).toUpperCase();
    }
    if (reference)
      ensure(
        !s.db
          .prepare(
            'SELECT 1 FROM billing_docs WHERE reference=? AND id NOT IN (SELECT original FROM billing_docs WHERE original IS NOT NULL)',
          )
          .get(reference),
        409,
        'Cette origine a déjà été facturée.',
      );
    const brand = require('./marque').snapshot(s);
    result = {
      ...numbered(s, false, date),
      delivery,
      due,
      demo,
      clientId: site.id,
      customerId: customer.id,
      site: [site.name, site.address, site.zip, site.city].filter(Boolean).join(' · '),
      buyer,
      seller,
      reference,
      origin,
      ...(quotedVisit ? { quotedVisit } : {}),
      exemption: words(b.exemption, 'Mention de TVA à zéro', 240, exempt),
      order: words(b.order, 'Commande', 100, false),
      note: [step?.note, words(b.note, 'Complément', 500, false)].filter(Boolean).join('\n'),
      ...(step ? { stage: step.stage } : {}),
      recovery: b.consumer ? '' : recoveryFee,
      accent: brand?.ink,
      logo: require('./marque').logo(s.db, brand)?.toString('base64'),
      ...amounts,
    };
  }
  return result;
}
function save(s, id, doc, pdf) {
  // La numérotation est avancée uniquement dans la transaction d’émission.
  const { logo, ...content } = doc;
  s.db
    .prepare(
      'INSERT INTO billing_docs(id,clientId,customerId,day,number,reference,original,data,pdf) VALUES(?,?,?,?,?,?,?,?,?)',
    )
    .run(
      id,
      doc.clientId,
      doc.customerId,
      doc.date,
      doc.number,
      doc.reference,
      doc.partial ? null : doc.original || null,
      JSON.stringify(content),
      pdf,
    );
  s.set(sequence, String(doc.seq + 1));
}
function summary(s) {
  const payments = new Map(),
    credits = new Map();
  for (const p of s.db.prepare('SELECT * FROM billing_payments ORDER BY day,rowid').all()) {
    if (!payments.has(p.billId)) payments.set(p.billId, []);
    payments.get(p.billId).push(p);
  }
  const rows = s.db
    .prepare('SELECT id,data,shared FROM billing_docs ORDER BY rowid DESC')
    .all()
    .map((row) => ({ id: row.id, ...JSON.parse(row.data), shared: !!row.shared }));
  const partials = new Map();
  for (const d of rows)
    if (d.original) {
      if (d.partial) {
        if (!partials.has(d.original)) partials.set(d.original, []);
        partials.get(d.original).push(d);
      } else credits.set(d.original, d);
    }
  return rows.map((d) => {
    const credit = credits.get(d.id);
    const history = payments.get(d.id) || [];
    const partial = partials.get(d.id) || [];
    const remaining = (d.lines || []).map(
      (l, i) =>
        (Math.round(l.qty * 1000) -
          partial
            .flatMap((p) => p.lines)
            .filter((p) => p.originIndex === i)
            .reduce((a, p) => a + Math.round(p.qty * 1000), 0)) /
        1000,
    );
    const balance =
      (d.original || credit ? 0 : d.total + partial.reduce((a, p) => a + p.total, 0)) -
      history.reduce((sum, p) => sum + p.cents, 0);
    return {
      ...d,
      credit: credit?.number || '',
      history,
      balance,
      ...(partial.length
        ? { remaining, partialNumbers: partial.map((p) => p.number), lastCorrection: partial[0].date }
        : {}),
    };
  });
}
function payment(s, b) {
  const cents = decimal(b.amount, 'Montant', 100, 1.2e11);
  const bill = summary(s).find((d) => d.id === identifier(b.id));
  ensure(
    bill && !bill.original && bill.balance === b.balance && cents > 0 && cents <= Math.abs(bill.balance),
    409,
    'Solde modifié ou montant hors limites.',
  );
  const date = day(b.date, true);
  const earliest = bill.credit
    ? s.db.prepare('SELECT day FROM billing_docs WHERE original=?').get(bill.id).day
    : bill.balance < 0 && bill.lastCorrection
      ? bill.lastCorrection
      : bill.date;
  ensure(date >= earliest && date <= today(), 400, 'Date de règlement invalide.');
  const method = choice(b.method, ['Virement', 'Carte', 'Chèque', 'Espèces', 'Autre'], 'Règlement');
  const ref = words(b.ref, 'Référence de règlement', 100, false);
  s.db
    .prepare('INSERT INTO billing_payments VALUES(?,?,?,?,?,?)')
    .run(randomUUID(), bill.id, date, method, Math.sign(bill.balance) * cents, ref);
}
function available(s) {
  return !!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='billing_docs'").get();
}
function published(s, site) {
  if (!available(s)) return [];
  return s.db
    .prepare(
      "SELECT id,number,day,json_extract(data,'$.total') AS total FROM billing_docs WHERE shared=1 AND clientId=? AND customerId=? ORDER BY rowid DESC",
    )
    .all(site.id, site.customerId);
}
function download(s, res, id, site) {
  const row = s.db
    .prepare('SELECT number,pdf,clientId,customerId,shared FROM billing_docs WHERE id=?')
    .get(identifier(id));
  ensure(
    row && (!site || (row.clientId === site.id && row.customerId === site.customerId && row.shared)),
    404,
    'Document indisponible.',
  );
  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="${row.number}.pdf"`,
  });
  res.end(Buffer.from(row.pdf));
}
function service({ database: s, signedIn, security, demo = false }) {
  init(s);
  require('./gestion').init(s);
  return async (req, res, path) => {
    const admin = () => {
      const u = signedIn(req);
      ensure(u.role === 'admin', 403, 'Accès réservé au responsable.');
      return u;
    };
    const actor = admin();
    const check = () => ensure(admin().id === actor.id, 403, 'Session modifiée.');
    const verb = path.slice('/api/facturation/'.length);
    if (req.method === 'GET') {
      if (verb.startsWith('pdf/')) return download(s, res, verb.slice(4));
      ensure(verb === 'state', 404, 'Commande inconnue.');
      const quotes = s.db
        .prepare(
          "SELECT * FROM gestion_docs WHERE json_extract(data,'$.kind')='devis' AND json_extract(data,'$.accepted') IS NOT NULL AND json_extract(data,'$.cancelled') IS NULL",
        )
        .all()
        .map((r) => ({ ...r, doc: JSON.parse(r.data) }))
        .filter(({ doc }) => currentOwner(doc) && (!doc.commercial || doc.expires > today()))
        .map(({ id, clientId, number, doc }) => ({
          id,
          clientId,
          number,
          amount: doc.amount,
          description: doc.description,
          ...(doc.commercial ? { lines: doc.lines, visitId: doc.visitId || null } : {}),
        }));
      return json(res, {
        seller: read(s),
        previous: digest(read(s)),
        next: Number(s.setting(sequence) || 1),
        initial: !s.setting(sequence),
        bills: summary(s),
        ...(s.suite ? { projects: require('./chantiers').budgets(s) } : {}),
        quotes,
        date: today(),
        terms: defaultTerms,
        recovery: recoveryFee,
      });
    }
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = await readJson(req, 128 * 1024);
    check();
    const log = (kind, id) => security.log(actor, 'facture-' + kind, 'factures', id);
    if (verb === 'preview') {
      const doc = prepare(s, b, demo);
      const { logo, ...data } = doc;
      return json(res, { id: randomUUID(), stamp: digest(doc), doc: data });
    }
    if (verb === 'issue') {
      const id = identifier(b.id);
      ensure(b.confirm === true && /^[a-f0-9-]{36}$/.test(id), 400, 'Confirmez l’émission.');
      const doc = prepare(s, object(b.input), demo);
      const ensureFresh = (current) =>
        ensure(digest(current) === b.stamp, 409, 'Aperçu périmé. Vérifiez à nouveau les informations.');
      ensureFresh(doc);
      const pdf = await render(doc);
      check();
      s.atomic(() => {
        ensureFresh(prepare(s, b.input, demo));
        ensure(!s.db.prepare('SELECT 1 FROM billing_docs WHERE id=?').get(id), 409, 'Aperçu déjà utilisé.');
        save(s, id, doc, pdf);
        if (
          doc.original &&
          !doc.partial &&
          s.db.prepare('UPDATE billing_docs SET shared=0 WHERE id=? AND shared=1').run(doc.original).changes
        )
          log('retrait', doc.original);
        log(doc.original ? 'avoir' : 'emission', id);
      });
      return json(res, { id, number: doc.number });
    }
    s.atomic(() => {
      if (verb === 'seller') {
        ensure(b.previous === digest(read(s)), 409, 'Paramètres modifiés. Rouvrez l’écran.');
        if (!s.setting(sequence) && b.first !== undefined)
          s.set(sequence, String(number(b.first, 1, 999999999, 'Numéro de départ')));
        s.set(setting, JSON.stringify(issuer(b)));
        return log('emetteur', 'configuration');
      }
      if (verb === 'payment') {
        payment(s, b);
        return log('paiement', identifier(b.id));
      }
      ensure(verb === 'share', 404, 'Commande inconnue.');
      const d = load(s, b.id);
      if (bool(b.shared)) {
        ensure(checkSite(s, d.clientId).customer.id === d.customerId, 409, 'Ce site a changé de client.');
        ensure(
          !s.db.prepare('SELECT 1 FROM billing_docs WHERE original=?').get(d.id),
          409,
          'Facture annulée. Partagez son avoir.',
        );
      }
      s.db.prepare('UPDATE billing_docs SET shared=? WHERE id=?').run(+bool(b.shared), d.id);
      log(b.shared ? 'partage' : 'retrait', d.id);
    });
    return json(res, { ok: true });
  };
}
module.exports = { service, init, prepare, calculate, summary, published, download, available, payment };
