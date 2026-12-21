// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure } = require('./validation');
const { jobPhoto } = require('./photos');
const fr = (d) => (d ? d.split('-').reverse().join('/') : 'Non renseignée');
const join = (...parts) => parts.filter(Boolean).join(' · ');
const ink = '#102341',
  muted = '#465a70',
  accent = '#00684e';
function drawPlan(pdf, plan) {
  const file = Buffer.from(plan.image.split(',')[1], 'base64');
  const im = pdf.openImage(file);
  const ratio = Math.min(500 / im.width, 460 / im.height),
    height = ratio * im.height,
    width = ratio * im.width;
  const x = 47 + (500 - width) / 2,
    y = pdf.y;
  pdf.image(im, x, y, { width, height });
  pdf.save().rect(x, y, width, height).clip();
  for (const p of plan.points) {
    if (!p.cone) continue;
    const cx = x + (p.x * width) / 10000,
      cy = y + (p.y * height) / 10000;
    pdf.save().fillColor('#10b981').fillOpacity(0.35).moveTo(cx, cy);
    for (let i = 0; i <= 36; i++) {
      const a = ((p.cone.angle + (i / 36 - 0.5) * p.cone.width - 90) * Math.PI) / 180;
      pdf.lineTo(
        cx + (Math.cos(a) * p.cone.reach * width) / 100,
        cy + (Math.sin(a) * p.cone.reach * width) / 100,
      );
    }
    pdf.closePath().fill().restore();
  }
  pdf.restore();
  plan.points.forEach((p, i) => {
    const px = x + (p.x * width) / 10000,
      py = y + (p.y * height) / 10000;
    pdf.circle(px, py, 8).fill(ink);
    pdf
      .font('Helvetica-Bold')
      .fillColor('#ffffff')
      .fontSize(7)
      .text(String(i + 1), px - 8, py - 2.5, { width: 16, lineBreak: false, align: 'center' });
  });
  pdf.y = y + height + 14;
}
async function receipt(s, { doc, job, plans }) {
  const PDF = require('pdfkit');
  const pdf = new PDF({
    size: 'A4',
    margins: { top: 50, left: 46, right: 46, bottom: 56 },
    info: { Title: 'Procès-verbal de réception', Author: job.snapshot.company },
    bufferPages: true,
  });
  const chunks = [];
  const result = new Promise((resolve, reject) => {
    pdf
      .on('data', (d) => chunks.push(d))
      .on('end', () => resolve(Buffer.concat(chunks)))
      .on('error', reject);
  });
  const room = (h) => {
    if (pdf.y + h > 776) pdf.addPage();
  };
  const line = (value, size = 10, bold = false, color = ink) => {
    if (!value) return;
    const content = String(value).replace(/[\u202f\u00a0]/g, ' ');
    pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    room(Math.min(140, pdf.heightOfString(content, { width: 502, lineGap: 2 })) + 6);
    pdf.fillColor(color).text(content, 46, pdf.y, { width: 502, lineGap: 2 });
    pdf.y += 6;
  };
  const heading = (label) => {
    room(66);
    pdf.y += 10;
    line(label, 14, true, accent);
  };
  const snap = job.snapshot;
  line(snap.company, 16, true, accent);
  line('Procès-verbal de réception', 23, true);
  if (doc.demo) line('DÉMONSTRATION · DOCUMENT FICTIF', 11, true, accent);
  if (doc.cancelled) {
    line('ANNULÉ LE ' + fr(doc.cancelled.on) + ' · DOCUMENT CONSERVÉ EN ARCHIVE', 12, true, accent);
    line('Motif de l’annulation · ' + doc.cancelled.reason);
  }
  line(join('Installation du ' + fr(job.date), 'Rapport ' + job.id.slice(0, 8).toUpperCase()), 11, true);
  line(join(snap.customerName !== snap.client.name ? snap.customerName : '', snap.client.name), 12, true);
  line(join(snap.client.address, snap.client.zip, snap.client.city));
  heading('Décision et accompagnement');
  line('Réception · ' + doc.decision, 12, true);
  if (doc.reserves) line('Réserves ou motif · ' + doc.reserves);
  line('Formation à l’utilisation · ' + (doc.trained ? 'Réalisée' : 'Non réalisée'));
  line(doc.details);
  line('Début de garantie déclaré · ' + fr(doc.warranty));
  heading('Inventaire de l’intervention et essais');
  let bytes = 0;
  for (const e of snap.equipment) {
    const l = job.lines.find((x) => x.equipmentId === e.id);
    room(72);
    line(join(e.name, e.location), 12, true);
    line(join(e.brand, e.model, e.serial && 'N° ' + e.serial), 10, false, muted);
    if (l?.replacement) line(l.replacement.description);
    if (!l?.checks?.length) line('Aucun essai renseigné.', 9, false, muted);
    for (const c of l?.checks || []) {
      line(
        join(
          c.label,
          { defaut: 'Défaut', conforme: 'Conforme', non_teste: 'Non testé' }[c.state],
          c.resolved && 'Résolu sur place',
          c.note,
        ),
      );
    }
    for (const ref of l?.photos || []) {
      const photo = jobPhoto(s.db, ref.split('/').pop(), job.id, e.id);
      bytes += photo.length;
      ensure(bytes <= 64 * 1024 * 1024, 413, 'Trop de photos pour le PDF. Contactez le responsable.');
      room(172);
      const top = pdf.y;
      pdf.image(photo, 46, top, { fit: [502, 156] });
      pdf.y = top + 165;
    }
    if (l?.removedPhotos) line('Photos retirées selon la durée de conservation.');
  }
  line(job.summary);
  for (let i = 0; i < plans.length; i++) {
    const plan = plans[i];
    pdf.addPage();
    line(join('Plan ' + (i + 1), plan?.building, plan?.floor), 16, true, accent);
    if (!plan) {
      line('La version jointe a été retirée ou modifiée.');
      continue;
    }
    line('Les cônes sont indicatifs. La couverture réelle doit être vérifiée sur site.', 9, false, muted);
    drawPlan(pdf, plan);
    for (const [index, p] of plan.points.entries())
      line(
        join(index + 1 + ' · ' + p.name, p.cone && `Orientation ${p.cone.angle}° · angle ${p.cone.width}°`),
        9,
      );
  }
  room(218);
  heading('Signature du client');
  line(
    join(
      doc.ink.name,
      new Date(doc.ink.at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }),
      'heure de Paris',
    ),
    11,
    true,
  );
  line('Décision enregistrée · ' + doc.decision);
  const top = pdf.y;
  pdf.save().translate(46, top).scale(0.35).lineWidth(3.2).strokeColor(ink).lineCap('round');
  for (const stroke of doc.ink.strokes) {
    pdf.moveTo(...stroke[0]);
    for (const point of stroke.slice(1)) pdf.lineTo(...point);
    pdf.stroke();
  }
  pdf.restore();
  const pages = pdf.bufferedPageRange().count;
  for (let p = 0; p < pages; p++) {
    pdf.switchToPage(p);
    pdf.page.margins.bottom = 0;
    pdf
      .fontSize(9)
      .fillColor(muted)
      .text(
        `Réception ${doc.id.slice(0, 8).toUpperCase()}   /   ${p + 1} sur ${pages}${doc.demo ? '   /   DÉMONSTRATION' : ''}${doc.cancelled ? '   /   ANNULÉ' : ''}`,
        46,
        809,
        { lineBreak: false },
      );
  }
  pdf.end();
  return result;
}
module.exports = { receipt };
