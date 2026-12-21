// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, text, choice, object, number } = require('./validation');
const { createHash } = require('node:crypto');
const digest = (s) => createHash('sha256').update(s).digest('hex');
const amount = (n) => (n / 100).toFixed(2).replace('.', ',') + ' € HT';
const clean = (s, label, len = 80) => {
  const value = text(s, label, len, true).normalize('NFC').replace(/ +/g, ' ');
  ensure(!/[\p{Cc}\p{Cf}]/u.test(value), 400, 'Libellé incorrect.');
  return value;
};
function stage(s, body, customer, site, calculate, decimal) {
  ensure(s.suite && !body.quote && !body.job, 409, 'Choisissez uniquement le chantier.');
  const b = object(body.stage);
  const name = clean(b.name, 'Référence du chantier et lot');
  const projectId = b.projectId || '';
  ensure(typeof projectId === 'string', 400, 'Chantier invalide.');
  const project =
    projectId &&
    require('./chantiers')
      .budgets(s)
      .find((p) => p.id === projectId && p.clientId === site.id);
  ensure(!projectId || project, 409, 'Chantier indisponible sur ce site.');
  const key = digest(JSON.stringify([customer.id, site.id, projectId, name.toUpperCase()]));
  const mode = choice(b.mode, ['Acompte', 'Situation', 'Solde'], 'Type de pièce');
  const approval = clean(b.approval, 'Référence de l’accord', 90);
  const budget = decimal(b.budget, 'Total du lot', 100, 1_000_000);
  const rate = decimal(b.vat, 'TVA', 100, 100);
  const active = require('./facturation')
    .summary(s)
    .filter((d) => !d.credit && !d.original);
  const previous = active.filter((d) => d.stage?.key === key);
  if (project) {
    const quotes = new Set(
      [project.quoteId, ...(project.quoteIds || [])].filter(Boolean).map((id) => 'devis/' + id),
    );
    ensure(!active.some((d) => quotes.has(d.reference)), 409, 'Un devis du chantier est déjà facturé.');
    const others = new Map(
      active
        .filter((d) => d.stage?.projectId === projectId && d.stage.key !== key)
        .map((d) => [d.stage.key, d.stage.budget]),
    );
    ensure(
      Array.from(others.values()).reduce((a, n) => a + n, budget) <= project.net,
      409,
      'Le cumul des lots dépasse le budget accepté du chantier.',
    );
  }
  ensure(
    previous.length < (mode === 'Solde' ? 60 : 59) && !previous.some((d) => d.stage.mode === 'Solde'),
    409,
    'Lot soldé ou limite de situations atteinte.',
  );
  ensure(
    previous.every(
      (d) => d.stage.budget === budget && d.stage.rate === rate && d.buyer.consumer === body.consumer,
    ),
    409,
    'Vérifiez le montant convenu, la TVA et le type de client du lot.',
  );
  ensure(
    previous.every((d) => d.stage.approval.toUpperCase() !== approval.toUpperCase()),
    409,
    'Accord déjà facturé sur ce lot.',
  );
  ensure(
    !previous.length || previous[0].delivery <= body.delivery,
    409,
    'La prestation précède la situation antérieure.',
  );
  const before = previous.reduce((a, d) => a + d.net, 0);
  const progress = mode === 'Solde' ? budget : decimal(b.progress, 'Cumul approuvé', 100, 1_000_000);
  ensure(
    progress > before && progress <= budget && (mode === 'Solde' || progress < budget),
    409,
    'Le cumul doit avancer sans dépasser le lot. Pour le dernier versement, choisissez Solde.',
  );
  ensure(
    mode !== 'Acompte' || previous.every((d) => d.stage.mode === 'Acompte'),
    409,
    'Acompte impossible après une situation.',
  );
  const amounts = calculate([
    { unit: 'forfait', label: mode + ' · ' + name, qty: 1, price: (progress - before) / 100, vat: b.vat },
  ]);
  const cumulative = Math.round((progress * rate) / 10000);
  const tax = cumulative - previous.reduce((a, d) => a + d.tax, 0);
  ensure(tax >= 0, 409, 'Contrôlez la TVA des versements antérieurs.');
  amounts.tax = tax;
  amounts.taxes[0].tax = tax;
  amounts.total = tax + amounts.net;
  const stage = {
    name,
    key,
    mode,
    approval,
    budget,
    rate,
    before,
    progress,
    projectId,
    quoteIds: project ? [...new Set([project.quoteId, ...(project.quoteIds || [])].filter(Boolean))] : [],
  };
  const note = [
    project
      ? `Chantier ${project.title} · Devis et avenants acceptés ${project.references.join(', ')} · Total ${amount(project.net)}`
      : '',
    `Accord ${approval}`,
    `Lot ${amount(budget)}`,
    `Déjà facturé ${amount(before)}`,
    `Cumul ${amount(progress)}`,
    `Reste ${amount(budget - progress)}`,
    previous.length
      ? 'Pièces déduites ' +
        previous
          .map((d) => d.number)
          .reverse()
          .join(', ')
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { stage, amounts, note, reference: 'lot/' + key + '/' + digest(approval.toUpperCase()) };
}
// Correction par ligne entière ou quantité. Le calcul cumulatif par taux absorbe les écarts d’arrondi.
function correction(s, current, body) {
  const previous = s.db
    .prepare("SELECT data FROM billing_docs WHERE json_extract(data,'$.original')=? ORDER BY rowid")
    .all(current.id)
    .map((d) => JSON.parse(d.data));
  const manual = body.corrections !== undefined;
  ensure(!manual || s.suite, 403, 'Fonction désactivée.');
  if (current.stage) {
    ensure(!manual, 409, 'Pour corriger un lot, annulez sa dernière situation puis rééditez-la.');
    const newer = require('./facturation')
      .summary(s)
      .some((d) => !d.credit && !d.original && d.stage?.key === current.stage.key && d.seq > current.seq);
    ensure(!newer, 409, 'Corrigez la situation la plus récente en premier.');
  }
  if (!manual && !previous.length) return null;
  const units = current.lines.map(() => 0);
  for (const d of previous) for (const l of d.lines) units[l.originIndex] += Math.round(l.qty * 1000);
  if (manual)
    ensure(Array.isArray(body.corrections) && body.corrections.length <= 60, 400, 'Lignes incorrectes.');
  const selections = manual
    ? body.corrections
    : current.lines
        .map((l, i) => ({ index: i, qty: (Math.round(l.qty * 1000) - units[i]) / 1000 }))
        .filter((l) => l.qty > 0);
  const used = new Set();
  const lines = selections.map((raw) => {
    const l = object(raw),
      index = number(l.index, 0, current.lines.length - 1, 'Ligne');
    const basis = current.lines[index];
    const qty = number(l.qty, 0.001, 100000, 'Quantité', false);
    const q = Math.round(qty * 1000),
      total = Math.round(basis.qty * 1000);
    ensure(
      !used.has(index) &&
        q / 1000 === qty &&
        (basis.unit !== 'minutes' || Number.isInteger(qty)) &&
        units[index] + q <= total,
      409,
      'Quantité déjà créditée ou supérieure au reliquat.',
    );
    used.add(index);
    const calc = (x) => Number((2n * BigInt(x) * BigInt(basis.net) + BigInt(total)) / (2n * BigInt(total)));
    const net = calc(units[index]) - calc(units[index] + q);
    units[index] += q;
    return { ...basis, qty, net, originIndex: index };
  });
  const taxes = [];
  for (const t of current.taxes) {
    const net = lines.filter((l) => l.rate === t.rate).reduce((a, l) => a + l.net, 0);
    if (!net) continue;
    const former = previous.flatMap((d) => d.taxes).filter((l) => l.rate === t.rate);
    const already = -former.reduce((a, l) => a + l.net, 0),
      taken = -former.reduce((a, l) => a + l.tax, 0);
    const total = already - net;
    const expected = total === t.net ? t.tax : Number((BigInt(total) * BigInt(t.rate) + 5000n) / 10000n);
    ensure(expected >= taken && expected <= t.tax, 409, 'TVA incohérente.');
    taxes.push({ rate: t.rate, net, tax: taken - expected });
  }
  const net = taxes.reduce((a, t) => a + t.net, 0),
    tax = taxes.reduce((a, t) => a + t.tax, 0);
  const left = current.total + previous.reduce((a, d) => a + d.total, 0) + net + tax;
  ensure(net < 0 && left >= 0, 409, 'Correction vide ou hors limites.');
  return { partial: left > 0, adjusted: true, lines, taxes, net, tax, total: net + tax };
}
module.exports = { stage, correction };
