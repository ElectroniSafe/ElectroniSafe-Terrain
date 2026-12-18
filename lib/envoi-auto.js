// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// La file utilise le reçu existant. Ne pas dupliquer l’adresse, la signature
// ou le PDF dans un autre stockage. Un seul serveur dessert une même base.
function service({ database, reports, security }) {
  const { db } = database;
  const actor = { id: 'service-rapports' };
  db.exec(`CREATE INDEX IF NOT EXISTS receipts_waiting ON receipts(delivery)
    WHERE delivery='queued' AND sentAt IS NULL`);
  const waiting = db.prepare(`SELECT id FROM receipts
    WHERE delivery='queued' AND sentAt IS NULL ORDER BY rowid LIMIT 1`);
  const cancel = db.prepare(`UPDATE receipts SET delivery='cancelled'
    WHERE delivery='queued' AND sentAt IS NULL RETURNING id`);
  const reserve = db.prepare(`UPDATE receipts SET delivery='sending'
    WHERE id=? AND delivery='queued' AND sentAt IS NULL`);
  const uncertain = db.prepare(`UPDATE receipts SET delivery='uncertain'
    WHERE id=? AND delivery='sending' AND sentAt IS NULL`);

  function authorized() {
    try {
      return database.allowAutomatic() === true;
    } catch {
      return false;
    }
  }

  // Appel synchrone dans la transaction de retrait ou d’import de licence.
  // Un renouvellement ne doit pas expédier rétroactivement les anciens PDF.
  function cancelPending() {
    const changed = cancel.all();
    for (const { id } of changed) security.log(actor, 'auto-cancelled', 'jobs', id);
    return changed.length;
  }

  function unconfirmed(id) {
    if (uncertain.run(id).changes) security.log(actor, 'auto-uncertain', 'jobs', id);
  }

  database.atomic(() => {
    // Une coupure peut survenir entre l’acceptation SMTP et l’écriture du reçu.
    // Ne jamais réessayer automatiquement un envoi dont l’issue est inconnue.
    db.exec(`UPDATE receipts SET delivery='sent'
      WHERE delivery IN ('sending','queued') AND sentAt IS NOT NULL`);
    const interrupted = db.prepare("SELECT id FROM receipts WHERE delivery='sending'").all();
    for (const { id } of interrupted) unconfirmed(id);
    if (waiting.get() && !authorized()) cancelPending();
  });

  async function sendNext() {
    const next = waiting.get();
    if (!next) return;
    const claimed = database.atomic(() => {
      if (!authorized()) {
        cancelPending();
        return false;
      }
      return reserve.run(next.id).changes === 1;
    });
    if (!claimed) return;
    try {
      // Aucun verrou de base pendant la collecte du PDF ou le transport.
      // deliver revérifie les droits et le destinataire, puis écrit le reçu.
      await reports.deliver(next.id);
    } catch {
      // Les erreurs du relais peuvent contenir une adresse. Seul l’état du reçu
      // sert de trace ici, y compris si le relais n’a pas rendu d’accusé.
    } finally {
      database.atomic(() => unconfirmed(next.id));
    }
  }

  let running = null;
  let stopped = false;
  function pump() {
    if (stopped || running) return running;
    running = sendNext()
      .catch(() => console.warn('File de rapports indisponible. Vérifiez le stockage local.'))
      .finally(() => {
        running = null;
      });
    return running;
  }
  const timer = setInterval(pump, 5000);
  timer.unref();
  function stop() {
    stopped = true;
    clearInterval(timer);
    // Laisser le transport terminer son unique tentative avant de fermer SQLite.
    return running;
  }
  return { pump, stop, cancelPending };
}

module.exports = { service };
