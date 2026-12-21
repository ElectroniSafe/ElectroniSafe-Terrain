// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const { day: validateDay } = require('./validation');
const prefix = 'mission.externe.';

// Appel dans la transaction de conservation, même si les effacements clients sont manuels.
// Les soldes réels, coûts clôturés et réservations ne sont pas recalculés depuis ce journal.
function trimStaff(s, day) {
  const { db } = s;
  const on = validateDay(day, true);
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  let changes = 0;
  if (table.get('stock_loads')) {
    // La tournée peut être très éloignée. Prendre le jour réel de confirmation.
    // Seules les anciennes fiches dépourvues d’horodatage utilisent le jour de tournée.
    changes += db
      .prepare(
        `DELETE FROM stock_loads WHERE
        coalesce(CASE WHEN json_valid(data) THEN date(json_extract(data,'$.at'),'localtime') END, day)
        <= date(?,'-180 days')`,
      )
      .run(on).changes;
  }
  if (table.get('stock_movements')) {
    // Une visite permet aussi de retrouver l’intervenant, y compris après retrait de son compte.
    // Préserver les entrées et sorties du seul dépôt, sans intervenant ni intervention.
    changes += db
      .prepare(
        `DELETE FROM stock_movements
        WHERE (source IS NOT NULL OR destination IS NOT NULL OR jobId IS NOT NULL)
        AND date(at,'localtime') <= date(?,'-365 days')`,
      )
      .run(on).changes;
  }
  if (table.get('settings') && table.get('users')) {
    const expired = db
      .prepare(
        `SELECT key, substr(key,?) AS id FROM settings
        WHERE key GLOB 'mission.externe.*'
        AND CASE WHEN json_valid(value) THEN date(json_extract(value,'$.to')) END
        <= date(?,'-365 days')`,
      )
      .all(prefix.length + 1, on);
    for (const { key, id } of expired) {
      const user = s.get('users', id);
      if (!user) {
        changes += db.prepare('DELETE FROM settings WHERE key=?').run(key).changes;
      } else if (user.role === 'tech') {
        // L’absence de réglage rendrait au compte son profil ordinaire.
        // L’objet conserve le plafonnement des droits et aucune plage de dates.
        // La borne supérieure vide exclut aussi toute proposition du planning.
        s.set(key, JSON.stringify({ expired: true, to: '' }));
        s.revoke(id);
        changes++;
      }
    }
  }
  return changes;
}

module.exports = { trimStaff };
