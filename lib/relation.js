// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, text } = require('./validation');
const { records } = require('./dossiers');
const { today } = require('./business');
const active = (s) =>
  s.simplicite === true && s.suite === true && require('./simplicite').settings(s).modules.portail === true;
const labels = (s) => records(s, 'relation');
const kind = 'etiquette';
const denied = 'Cette étiquette est fermée ou votre accès ne permet pas cette demande.';

// L'étiquette publique ne contient que son identifiant aléatoire. Le compte
// nominatif, son droit et le site doivent être vérifiés à chaque requête.
function resolve(s, id, grants) {
  ensure(active(s) && typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id), 403, denied);
  const label = labels(s).get(kind, id);
  const grant = label && grants.find((g) => g.clientId === label.clientId && g.rights.includes('support'));
  ensure(grant, 403, denied);
  return { ...grant, rights: ['support'] };
}

function state(s) {
  if (!active(s)) return {};
  return { labels: labels(s).list(kind) };
}

function change(s, actor, clientId, body, security) {
  ensure(active(s), 404, 'Commande inconnue.');
  const r = labels(s);
  const current = r.list(kind, clientId)[0];
  const revoke = body.revoke === true;
  ensure(
    (current?.id || '') === body.previous && (!revoke || current),
    409,
    'Étiquette modifiée ou expirée. Actualisez la page.',
  );
  if (current) r.remove(kind, current.id, current.version);
  if (!revoke) {
    const ledger = records(s, 'portail');
    ensure(
      ledger
        .list('droit', clientId)
        .some((g) => g.until >= today() && g.rights.includes('support') && ledger.get('compte', g.accountId)),
      409,
      'Accordez d’abord l’assistance à un compte nominatif de ce site.',
    );
    r.insert(kind, {}, { clientId, days: 365 });
  }
  security.log(
    actor,
    revoke ? 'etiquette-assistance-retrait' : 'etiquette-assistance-creation',
    'clients',
    clientId,
  );
  return state(s);
}

// Projection uniquement à partir des données déjà filtrées pour ce compte.
function decorate(s, data, assistance) {
  if (!active(s)) return data;
  data.relation = { assistance: !!assistance };
  if (data.allowed.includes('visits') || data.allowed.includes('reports')) {
    const visit = data.visits.find((j) => j.type === 'Maintenance');
    // Dernier rapport qui porte une date conseillée, une maintenance de préférence : un rapport
    // récent sans date ne masque plus la date conseillée d'un rapport plus ancien.
    const last =
      data.reports.find((j) => j.type === 'Maintenance' && j.next) || data.reports.find((j) => j.next);
    data.relation.maintenance = visit
      ? { date: visit.date, time: visit.time, status: visit.answer?.status || 'planned' }
      : last?.next && last.next >= today()
        ? { date: last.next, status: 'suggested' }
        : null;
  }
  return data;
}

function quote(s, b) {
  ensure(active(s), 404, 'Commande inconnue.');
  return { subject: 'Demande de devis · ' + text(b.subject, 'Objet', 100, true), detail: b.detail };
}
module.exports = { active, resolve, state, change, decorate, quote };
