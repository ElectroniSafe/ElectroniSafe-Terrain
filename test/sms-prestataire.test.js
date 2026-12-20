// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { store } = require('../lib/store');
const { service, supplier, notice } = require('../lib/sms');
const base = { TERRAIN_SMS_ENABLED: '1', TERRAIN_SMS_PROVIDER: 'Passerelle test', TERRAIN_SMS_COUNTRY: 'FR' };
function open(t, env) {
  const s = store(':memory:', () => ({
    company: 'Entreprise test',
    users: [{ id: 'u0', role: 'admin', active: true }],
    customers: [{ id: 'org', name: 'Test' }],
    clients: [{ id: 'a', customerId: 'org', name: 'Site', country: 'FR', phone: '06 00 00 00 00' }],
  }));
  const warn = console.warn;
  console.warn = () => {};
  const sms = service({
    database: s,
    demo: false,
    schedule: false,
    publicOrigin: new URL('https://terrain.example.invalid'),
    env,
    signedIn: () => s.get('users', 'u0'),
    security: { log: () => {} },
    transport: async () => true,
  });
  console.warn = warn;
  t.after(async () => {
    await sms.stop();
    s.db.close();
  });
  return sms.preferences(s.get('clients', 'a'));
}
test('Canal fermé sans prestataire, pays valide ou garantie de transfert hors EEE', () => {
  assert.equal(supplier({}), null);
  assert.equal(supplier({ TERRAIN_SMS_PROVIDER: 'Passerelle test' }), null);
  assert.equal(supplier({ TERRAIN_SMS_PROVIDER: 'X', TERRAIN_SMS_COUNTRY: 'FR' }), null);
  assert.equal(supplier({ TERRAIN_SMS_PROVIDER: 'Passerelle <b>', TERRAIN_SMS_COUNTRY: 'FR' }), null);
  assert.equal(supplier({ TERRAIN_SMS_PROVIDER: 'Passerelle test', TERRAIN_SMS_COUNTRY: 'ZZ' }), null);
  assert.equal(supplier({ TERRAIN_SMS_PROVIDER: 'Passerelle test', TERRAIN_SMS_COUNTRY: 'France' }), null);
  const outside = { TERRAIN_SMS_PROVIDER: 'Passerelle test', TERRAIN_SMS_COUNTRY: 'US' };
  assert.equal(supplier(outside), null);
  assert.equal(supplier({ ...outside, TERRAIN_SMS_TRANSFER: 'constructor' }), null);
  assert.equal(supplier({ ...outside, TERRAIN_SMS_TRANSFER: 'autre' }), null);
  assert.equal(supplier({ ...outside, TERRAIN_SMS_TRANSFER: 'clauses' }).transfer, 'clauses');
  const inside = supplier({ ...base, TERRAIN_SMS_COUNTRY: 'de', TERRAIN_SMS_TRANSFER: 'clauses' });
  assert.deepEqual(inside, { name: 'Passerelle test', country: 'DE', label: 'Allemagne', transfer: '' });
});
test('Sans prestataire déclaré, aucun envoi possible', (t) => {
  const info = open(t, { TERRAIN_SMS_ENABLED: '1' });
  assert.equal(info.configured, false);
  assert.equal(info.provider, null);
  assert.equal(info.notice, '');
});
test('Information du client : prestataire, pays, durée et droits', (t) => {
  const info = open(t, base);
  assert.equal(info.configured, true);
  assert.deepEqual(info.provider, { name: 'Passerelle test', country: 'France' });
  assert.match(info.notice, /Prestataire SMS : Passerelle test, France\./);
  assert.match(info.notice, /pour le compte de Entreprise test/);
  assert.match(info.notice, /effacées 90 jours/);
  assert.match(info.notice, /retirer cet accord à tout moment/);
  assert.match(info.notice, /d’accès, de rectification, d’effacement, de limitation et d’opposition/);
  assert.doesNotMatch(info.notice, /hors de l’Espace économique européen/);
  assert.ok(!JSON.stringify(info).includes('600000000'));
  const abroad = notice(
    supplier({ ...base, TERRAIN_SMS_COUNTRY: 'US', TERRAIN_SMS_TRANSFER: 'adequation' }),
    'X',
  );
  assert.match(abroad, /États-Unis\. Ce pays est situé hors de l’Espace économique européen/);
  assert.match(abroad, /décision d’adéquation/);
});
