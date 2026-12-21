// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Pdf = require('pdfkit');
const norm = (value) =>
  String(value ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
const euros = (cents) =>
  norm((cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) +
  ' EUR';
const percent = (value) => String(value / 100).replace('.', ',') + ' %';
const date = (value) => value.split('-').reverse().join('/');
function render(d) {
  return new Promise((resolve, reject) => {
    const pdf = new Pdf({
      size: 'A4',
      margin: 0,
      autoFirstPage: false,
      info: { Title: d.number, Author: d.seller.name },
    });
    const chunks = [];
    pdf
      .on('data', (c) => chunks.push(c))
      .on('error', reject)
      .on('end', () => resolve(Buffer.concat(chunks)));
    const ink = /^#[0-9a-f]{6}$/i.test(d.accent) ? d.accent : '#183747';
    const green = '#006751',
      light = '#eff5f5';
    let y = 0,
      pages = 0;
    const font = (size = 10, bold = false) => pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    const text = (x, top, width, value, size = 10, bold = false, align = 'left', color = ink) =>
      font(size, bold).fillColor(color).text(norm(value), x, top, { width, align, lineGap: 2 });
    const height = (width, value, size = 10, bold = false) =>
      font(size, bold).heightOfString(norm(value), { width, lineGap: 2 });
    const rect = (x, top, w, h, color) => pdf.rect(x, top, w, h).fill(color);
    function page() {
      pdf.addPage();
      pages++;
      rect(0, 0, 596, 6, green);
      text(38, 32, 365, d.original ? 'AVOIR' : 'FACTURE', 20, true);
      text(38, 60, 300, d.number, 13, true, 'left', green);
      if (d.logo) pdf.image(Buffer.from(d.logo, 'base64'), 380, 23, { fit: [176, 52], align: 'right' });
      rect(38, 797, 519, 1, light);
      text(
        38,
        807,
        430,
        d.number +
          '   /   ' +
          date(d.date) +
          (d.demo ? '   /   DÉMONSTRATION - SANS VALEUR COMMERCIALE' : ''),
        8,
        true,
      );
      text(490, 807, 67, 'Page ' + pages, 8, false, 'right');
      y = 89;
    }
    function room(h) {
      if (y + h > 779) {
        page();
        return true;
      }
      return false;
    }
    function block(title, value) {
      if (!value) return;
      const h = height(393, value, 9);
      room(h + 13);
      text(38, y, 118, title, 9, true, 'left', green);
      text(164, y, 393, value, 9);
      y += Math.max(14, h) + 5;
    }
    function party(o) {
      return [
        o.name,
        o.address,
        o.registration ? 'Identifiant ' + o.registration : '',
        o.vat ? 'TVA ' + o.vat : '',
      ]
        .filter(Boolean)
        .join('  ·  ');
    }
    page();
    block(
      'Émission',
      date(d.date) +
        (d.original
          ? (d.partial
              ? '   /   Correction partielle de '
              : d.adjusted
                ? '   /   Solde de l’avoir sur '
                : '   /   Annule intégralement ') + d.originalNumber
          : '   /   Échéance ' + date(d.due)),
    );
    block('Émetteur', party({ ...d.seller, registration: 'SIRET ' + d.seller.registration }));
    block('Entreprise', d.seller.legal);
    block('Facturé à', party(d.buyer) + (d.buyer.consumer ? '  ·  Particulier' : ''));
    block('Prestation', date(d.delivery) + '   /   ' + d.site);
    block('Origine', [d.origin, d.order && 'Commande ' + d.order].filter(Boolean).join('   /   '));
    block('Motif', d.reason);
    const widths = [161, 76, 88, 56, 52, 86];
    function row(values, h, head = false) {
      rect(38, y, 519, h, head ? ink : light);
      let x = 38;
      values.forEach((v, i) => {
        text(x + 4, y + 6, widths[i] - 8, v, 8.5, head, i ? 'right' : 'left', head ? '#ffffff' : ink);
        x += widths[i];
      });
      y += h + 2;
    }
    const header = () => row(['Désignation', 'Quantité', 'PU HT', 'Remise', 'TVA', 'Total HT'], 24, true);
    let first = true;
    for (const l of d.lines) {
      const timed = l.unit === 'minutes';
      const cells = [
        l.label,
        String(l.qty).replace('.', ',') + ' ' + (timed ? 'min' : l.unit),
        euros(l.price) + (timed ? '/h' : ''),
        percent(l.rebate),
        percent(l.rate),
        euros(l.net),
      ];
      const h = Math.max(...cells.map((v, i) => height(widths[i] - 8, v, 8.5))) + 11;
      if (room(h + (first ? 28 : 2)) || first) header();
      row(cells, h);
      first = false;
    }
    y += 13;
    for (const t of d.taxes)
      block('TVA ' + percent(t.rate), `Base HT ${euros(t.net)}   /   Taxe ${euros(t.tax)}`);
    room(66);
    rect(38, y, 519, 51, green);
    for (const [i, [name, v]] of [
      ['Total HT', d.net],
      ['TVA', d.tax],
      [d.original ? 'Total crédité TTC' : 'Total TTC', d.total],
    ].entries()) {
      text(45 + i * 172, y + 8, 158, name, 9, false, 'right', '#ffffff');
      text(45 + i * 172, y + 24, 158, euros(v), 12, true, 'right', '#ffffff');
    }
    y += 68;
    block('Régime de TVA', d.exemption);
    block('Complément', d.note);
    block('Conditions', d.seller.terms);
    block('Recouvrement', d.recovery);
    pdf.end();
  });
}
module.exports = { render };
