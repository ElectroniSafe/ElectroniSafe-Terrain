// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { config, enabled } = require('../lib/droits');

const script = new vm.Script(readFileSync(join(__dirname, '../public/droits.js'), 'utf8') + '\nDroits;');

// Exécute les gestionnaires du formulaire avec les profils réels, sans dépendance de navigateur.
function fixture() {
  const permissions = config({ setting: () => '' });
  const users = [
    { role: 'admin', id: 'a' },
    { role: 'tech', id: 't', name: 'Luc' },
  ];
  const empty = () => '';
  const form = {
    elements: { profile: { focus: empty } },
    querySelector: () => ({ querySelector: () => ({}) }),
    change(name, checked) {
      this.onchange({ target: { name, checked } });
    },
    reset(key) {
      this.onclick({ target: { closest: () => ({ dataset: { reset: key } }) } });
    },
  };
  const ctx = {
    admin: true,
    editing: false,
    db: { permissions, users },
    byId: (list, id) => users.find((u) => u.id === id),
    btn: (key) => key,
    icon: empty,
    many: empty,
    esc: String,
    submit: empty,
    errorBox: '',
    avatar: empty,
    option: empty,
    select: empty,
    field: empty,
    $: () => form,
    show(title, html) {
      form.html = html;
      for (const [, name, attrs] of html.matchAll(/type="checkbox" name="(\w+)"([^>]*)>/g))
        form.elements[name] = { checked: attrs.includes('checked'), focus: empty };
    },
    onSubmit: (node, submit) => {
      node.save = submit;
    },
    request: (path, body) => {
      form.sent = { path, body: structuredClone(body) };
    },
    load: empty,
    render: empty,
    toast: empty,
  };
  return { ctx, permissions, form, ui: script.runInNewContext(ctx) };
}

test('accès aux droits réservé au responsable et aux fiches de techniciens existants', () => {
  const { ui, ctx, form } = fixture();
  assert.equal(ui.settings(), 'droits:open');
  assert.equal(ui.fiche('a'), '');
  assert.equal(ui.fiche('inconnu'), '');
  assert.equal(ui.fiche('t'), 'droits:fiche:t');
  ctx.admin = false;
  assert.equal(ui.settings(), '');
  assert.equal(ui.fiche('t'), '');
  ui.action('person', 't');
  ui.action('new');
  assert.equal(form.html, undefined);
});

test('les six groupes couvrent exactement les droits du serveur et conservent les deux portées', async () => {
  const { ui, permissions, form } = fixture();
  for (const { id, name, rights } of permissions.profiles) {
    ui.action('profile', id);
    assert.equal(form.html.match(/<legend>/g).length, 6);
    assert.equal(form.html.match(/type="checkbox"/g).length, Object.keys(rights).length);
    const data = {};
    for (const key of Object.keys(rights)) {
      assert.match(form.html, new RegExp(`<small id="dr-text-${key}">[^<]+</small>`));
      assert.equal(form.elements[key].checked, enabled(rights, key), key);
      if (form.elements[key].checked) data[key] = 'on';
    }
    await form.save(data);
    assert.deepEqual(form.sent, { path: 'droits/profile', body: { id, name, rights, version: 0 } });
  }
});

test('création sans identifiant et transmission de la version affichée', async () => {
  const { ui, form, permissions } = fixture();
  permissions.version = 7;
  ui.action('new');
  permissions.version = 8;
  await form.save({ name: '  Équipe de nuit ', voir_historique_site: 'on', voir_contrats: 'on' });
  const body = form.sent.body;
  assert.equal(body.version, 7);
  assert.equal(body.id, undefined);
  assert.equal(body.name, 'Équipe de nuit');
  assert.equal(body.rights.voir_historique_site, 'tous');
  assert.equal(body.rights.voir_sites, 'ouverts');
  assert.equal(body.rights.voir_contrats, true);
  assert.equal(body.rights.voir_coordonnees_client, false);
});

test('chaque case peut déroger au profil puis en reprendre la valeur sans conserver d’exception', async () => {
  const { ui, form, permissions } = fixture();
  const { rights } = permissions.profiles.find((p) => p.id === 'technicien');
  ui.action('person', 't');
  for (const [key, initial] of Object.entries(rights)) {
    const active = enabled(rights, key);
    form.change(key, !active);
    await form.save();
    assert.deepEqual(form.sent.body.overrides, { [key]: typeof initial === 'boolean' ? !active : 'tous' });
    form.change(key, active);
    await form.save();
    assert.deepEqual(form.sent.body.overrides, {});
  }
});

test('un technicien hérite du profil et les exceptions se retirent une à une ou ensemble', async () => {
  const { ui, form, permissions } = fixture();
  ui.action('person', 't');
  assert.equal(form.elements.voir_sites.checked, false);
  form.change('voir_paiements', true);
  form.change('modifier_cartes_sim', false);
  form.change('tournee_hors_ligne', false);
  form.change('tournee_hors_ligne', true);
  form.onchange({ target: { name: 'profile', value: 'chef' } });
  assert.equal(form.elements.voir_sites.checked, true);
  assert.equal(form.elements.modifier_cartes_sim.checked, false);
  form.change('voir_historique_site', false);
  form.change('voir_sites', false);
  form.reset('voir_sites');
  assert.equal(form.elements.voir_sites.checked, true);
  await form.save();
  assert.deepEqual(form.sent, {
    path: 'droits/assign',
    body: {
      id: 't',
      profile: 'chef',
      version: 0,
      overrides: { voir_paiements: true, modifier_cartes_sim: false, voir_historique_site: 'miens' },
    },
  });
  permissions.assignments.t = form.sent.body;
  ui.action('person', 't');
  assert.equal(form.elements.voir_historique_site.checked, false);
  form.reset('all');
  assert.equal(form.elements.voir_historique_site.checked, true);
  assert.equal(form.elements.modifier_cartes_sim.checked, true);
  await form.save();
  assert.deepEqual(form.sent.body.overrides, {});
  assert.equal(permissions.assignments.t.overrides.voir_paiements, true);
});
