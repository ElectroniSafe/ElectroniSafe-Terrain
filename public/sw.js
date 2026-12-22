// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Incrémenter à chaque publication de l’interface. Aucun fichier métier ne figure dans ces listes.
const CACHE = 'terrain-interface-ext1-05';
const shell = [
  '/',
  '/index.html',
  '/compat.js',
  '/liaison.js',
  '/parc.js',
  '/parc.css',
  '/commerce.js',
  '/commerce.css',
  '/logistique.js',
  '/logistique.css',
  '/pilotage.js',
  '/pilotage.css',
  '/arrivee.js',
  '/export.js',
  '/manifest.webmanifest',
  '/style.css',
  '/mobile.css',
  '/catalogue.css',
  '/catalogue.js',
  '/bibliotheque.js',
  '/bibliotheque.css',
  '/facturation.js',
  '/facturation.css',
  '/sms.js',
  '/dictee.js',
  '/marque.js',
  '/importation.js',
  '/plans.js',
  '/plans.css',
  '/abonnements.js',
  '/equipe.js',
  '/espace.js',
  '/espace.css',
  '/controles.js',
  '/controles.css',
  '/stocks.js',
  '/stocks.css',
  '/gestion.js',
  '/outils.js',
  '/outils.css',
  '/fabricants.js',
  '/fabricants.css',
  '/remplacements.js',
  '/remplacements.css',
  '/materiel.css',
  '/materiel.js',
  '/licence.js',
  '/abonnement.js',
  '/licence.css',
  '/carte.css',
  '/carte.js',
  '/positions.js',
  '/tournees.js',
  '/tournees.css',
  '/droits.css',
  '/droits.js',
  '/conservation.js',
  '/conservation.css',
  '/consommation.js',
  '/manrope.woff2',
  '/icons.js',
  '/app.js',
  '/forms.js',
  '/mission.js',
  '/mobile.js',
  '/vendor/scanner.js',
  '/logo.png',
  '/terrain192.png',
  '/terrain512.png',
];
// Mis en cache seulement si la page servie les référence (extensions, suite métier).
const optional = [
  '/simplicite.js',
  '/proximite.js',
  '/bureau.js',
  '/journee.js',
  '/simplicite.css',
  '/bureau.css',
  '/journee.css',
  '/portail.js',
  '/gouvernance.js',
  '/chantiers.js',
  '/chantiers.css',
  '/engagements.js',
  '/engagements.css',
  '/patrimoine.js',
  '/patrimoine.css',
  '/temps.css',
  '/temps.js',
  '/securite.js',
  '/securite.css',
  '/rapports.js',
  '/rapports.css',
  '/sites.js',
  '/sites.css',
];
const resources = new Set([...shell, ...optional]);
function isStatic(request) {
  const url = new URL(request.url);
  return (
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    !url.search &&
    resources.has(url.pathname)
  );
}
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const index = await fetch('/index.html', { cache: 'no-store', credentials: 'omit', redirect: 'error' });
      if (!index.ok) throw Error('Interface indisponible');
      const html = await index.text();
      const required = [...shell, ...optional.filter((name) => html.includes('"' + name + '"'))];
      await cache.addAll(
        required.map(
          (name) => new Request(name, { cache: 'no-store', credentials: 'omit', redirect: 'error' }),
        ),
      );
    })(),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('terrain-interface-') && name !== CACHE)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});
self.addEventListener('fetch', (event) => {
  if (!isStatic(event.request)) return;
  event.respondWith(
    (async () => {
      try {
        // Ne jamais réécrire le cache avec une réponse reçue pendant une session.
        const response = await fetch(event.request);
        if (response.ok || response.status < 500) return response;
        const cache = await caches.open(CACHE);
        return (await cache.match(event.request)) || response;
      } catch (error) {
        const cache = await caches.open(CACHE);
        const existing = await cache.match(event.request);
        if (existing) return existing;
        throw error;
      }
    })(),
  );
});
// Le navigateur choisit le moment de la vérification. Ni planning ni fiche dans le cache.
self.addEventListener('periodicsync', (event) => {
  const match = /^terrain-planning-([0-9a-f-]{36})$/.exec(event.tag);
  if (!match) return;
  event.waitUntil(
    (async () => {
      const result = await fetch('/api/liaison/fond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
        body: JSON.stringify({ action: 'verifier', id: match[1] }),
      });
      if ([401, 403, 404].includes(result.status)) {
        await self.registration.periodicSync.unregister(event.tag);
        return;
      }
      if (!result.ok || !(await result.json()).changed) return;
      if (!(await self.registration.periodicSync.getTags()).includes(event.tag)) return;
      await self.registration.showNotification('ElectroniSafe Terrain', {
        body: 'Votre planning a changé. Consultez votre tournée.',
        tag: 'terrain-planning',
      });
    })(),
  );
});
