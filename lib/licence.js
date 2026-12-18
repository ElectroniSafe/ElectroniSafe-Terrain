// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createPublicKey, KeyObject, verify } = require('node:crypto');
const v = require('./validation');
const { ensure } = v;
const { json, readJson } = require('./http');
const { localDay } = require('./conservation');
const OPTIONS = Object.freeze([
  'envoi_auto',
  'techniciens_illimites',
  'multi_agences',
  'export_compta',
  'espace_client',
  'cartographie_europe',
]);
const FREE = 3;
const KEY = 'licence.pro';
const LIMIT = 8192;

// Clé publique Ed25519 ElectroniSafe, au format PEM SPKI.
const ELECTRONISAFE_PUBLIC_KEY = ''; // à remplir par l'éditeur
// Lors d’une rotation, conserver les clés précédentes tant que leurs licences restent valides.
const ACCEPTED_PUBLIC_KEYS = Object.freeze([ELECTRONISAFE_PUBLIC_KEY]);

function verificationKey(value) {
  let key = value;
  if (typeof value === 'string') {
    const pem = value.trim();
    if (!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\n-----END PUBLIC KEY-----$/.test(pem))
      return null;
    try {
      key = createPublicKey(pem);
    } catch {
      return null;
    }
  }
  return key instanceof KeyObject && key.type === 'public' && key.asymmetricKeyType === 'ed25519'
    ? key
    : null;
}
function shape(object, keys) {
  v.object(object);
  ensure(
    Object.keys(object).length === keys.length && keys.every((k) => Object.hasOwn(object, k)),
    400,
    'Champs de licence inattendus.',
  );
}
function decode(s) {
  ensure(
    typeof s === 'string' && s.length > 0 && s.length <= LIMIT && /^[a-zA-Z0-9_-]+$/.test(s),
    400,
    'Encodage de licence invalide.',
  );
  const bytes = Buffer.from(s, 'base64url');
  ensure(bytes.toString('base64url') === s, 400, 'Encodage non canonique.');
  return bytes;
}
function inspect(envelope, keys, company) {
  ensure(
    keys.length > 0,
    409,
    'Cette version de Terrain ne contient aucune clé publique ElectroniSafe valide.',
  );
  shape(envelope, ['payload', 'signature']);
  const bytes = decode(envelope.payload);
  const proof = decode(envelope.signature);
  const message = Buffer.from(envelope.payload, 'ascii');
  ensure(
    proof.length === 64 && keys.some((key) => verify(null, message, key, proof)),
    400,
    'Signature de licence invalide.',
  );
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    ensure(false, 400, 'Contenu de licence invalide.');
  }
  shape(data, ['version', 'id', 'company', 'options', 'technicians', 'expires']);
  ensure(data.version === 1, 400, 'Version de licence inconnue.');
  v.identifier(data.id);
  const name = v.text(data.company, 'Entreprise', 180, true).normalize('NFC');
  ensure(name === company?.trim().normalize('NFC'), 409, 'Licence émise pour une autre entreprise.');
  ensure(
    Array.isArray(data.options) &&
      data.options.length <= OPTIONS.length &&
      new Set(data.options).size === data.options.length &&
      data.options.every((o) => OPTIONS.includes(o)),
    400,
    'Options de licence invalides.',
  );
  v.number(data.technicians, 1, 100000, 'Nombre de techniciens');
  ensure(v.day(data.expires, true) === data.expires, 400, 'Fin de licence invalide.');
  return data;
}
function daysLeft(end, now) {
  return (Date.parse(end) - Date.parse(now)) / 86400000;
}
function service({
  database,
  security,
  signedIn,
  licencePublicKey = ACCEPTED_PUBLIC_KEYS,
  clock = () => new Date(),
  onChange = () => {},
}) {
  // Seuls les tests fournissent ce paramètre. Le serveur utilise les clés de l’éditeur.
  const keys = [licencePublicKey].flat().map(verificationKey).filter(Boolean);
  const day = () => localDay(clock());
  const get = () => database.setting(KEY);
  function evaluate() {
    const saved = get();
    const base = {
      keyReady: keys.length > 0,
      company: '',
      id: '',
      expires: '',
      options: [],
      technicians: 0,
      limit: FREE,
      warning: false,
      days: null,
    };
    if (!saved) return { ...base, state: 'free' };
    if (!keys.length) return { ...base, state: 'missing_key' };
    try {
      const data = inspect(JSON.parse(saved).file, keys, database.setting('company'));
      const days = daysLeft(data.expires, day());
      const valid = days >= 0;
      const options = valid ? data.options : [];
      return {
        ...base,
        company: data.company,
        id: data.id,
        expires: data.expires,
        technicians: data.technicians,
        days,
        options,
        state: valid ? 'active' : 'expired',
        warning: valid && days <= 30,
        limit: options.includes('techniciens_illimites')
          ? null
          : valid
            ? Math.max(FREE, data.technicians)
            : FREE,
      };
    } catch {
      return { ...base, state: 'invalid' };
    }
  }
  const info = () => ({ ...evaluate(), active: activeCount(database) });
  const has = (option) => evaluate().options.includes(option);
  const remove = () => database.db.prepare('DELETE FROM settings WHERE key=?').run(KEY);
  function sweep() {
    const raw = get();
    if (!raw) return;
    try {
      const { expires } = JSON.parse(raw);
      if (daysLeft(expires, day()) < -90) {
        database.atomic(() => {
          remove();
          security.log({ id: 'system' }, 'licence-expired', 'licence', 'pro');
        });
      }
    } catch {
      console.warn('Vérifier la licence enregistrée.');
    }
  }
  function change(actor, operation, body) {
    ensure(actor.role === 'admin', 403, 'Seul le responsable peut gérer la licence.');
    database.atomic(() => {
      const previous = evaluate();
      if (operation === 'import') {
        const data = inspect(body, keys, database.setting('company'));
        ensure(data.expires >= day(), 409, 'Cette licence est expirée.');
        database.set(KEY, JSON.stringify({ file: body, expires: data.expires }));
      } else {
        ensure(operation === 'remove', 404, 'Commande inconnue.');
        remove();
      }
      if (!previous.options.includes('envoi_auto') || !has('envoi_auto')) onChange();
      security.log(actor, operation === 'import' ? 'licence-import' : 'licence-remove', 'licence', 'pro');
    });
  }
  async function route(req, res, pathname) {
    const who = signedIn(req);
    ensure(who.role === 'admin', 403, 'Accès réservé au responsable.');
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const body = await readJson(req, LIMIT);
    ensure(signedIn(req).id === who.id, 403, 'Session modifiée.');
    change(who, pathname.slice('/api/licence/'.length), body);
    json(res, { ok: true });
  }
  sweep();
  const timer = setInterval(sweep, 3600000);
  timer.unref();
  return { info, has, change, route, sweep, installed: () => !!get(), stop: () => clearInterval(timer) };
}
function activeCount(store) {
  return store.db
    .prepare(
      "SELECT count(*) AS n FROM users WHERE json_extract(data,'$.role')='tech' AND json_extract(data,'$.active')=1",
    )
    .get().n;
}
function checkSeat(store, user, previous) {
  if (user.role !== 'tech' || !user.active || previous?.active) return;
  // Appelé dans la transaction d’écriture, après la dérivation du mot de passe.
  const limit = store.licence ? store.licence.info().limit : FREE;
  ensure(
    limit === null || activeCount(store) < limit,
    409,
    'Limite de ' + limit + ' techniciens actifs atteinte. Vérifiez la licence dans Paramètres.',
  );
}
module.exports = { service, checkSeat };
