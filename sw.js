/**
 * Service Worker für die Wacken Bier-Petition PWA
 * Strategie:
 *  - Precache aller App-Dateien (mit cache: 'reload' gegen veraltete Browser-Caches)
 *  - Stale-While-Revalidate: sofortiger Offline-/Lie-Fi-Start aus dem Cache +
 *    stille Hintergrund-Aktualisierung bei aktiver Internetverbindung
 */

const CACHE_NAME = 'wacken-bier-petition-v5';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json'
];

const OPTIONAL_ASSETS = [
  './icon-192.png',
  './icon-512.png'
];

// Installation: Alle Kern-Dateien frisch vom Server laden und cachen
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Pflicht-Assets frisch laden (umgeht veralteten HTTP-Cache)
      await Promise.all(
        CORE_ASSETS.map(async (url) => {
          const response = await fetch(new Request(url, { cache: 'reload' }));
          if (!response.ok) {
            throw new Error(`Precache fehlgeschlagen für ${url}: ${response.status}`);
          }
          await cache.put(url, response);
        })
      );

      // Icons ebenfalls frisch cachen (resilient, damit Installation nie an einem Icon scheitert)
      await Promise.allSettled(
        OPTIONAL_ASSETS.map(async (url) => {
          const response = await fetch(new Request(url, { cache: 'reload' }));
          if (response.ok) {
            await cache.put(url, response);
          }
        })
      );
    })
  );
  self.skipWaiting();
});

// Aktivierung: Alle älteren Cache-Versionen (z. B. v1–v4) löschen & Clients übernehmen
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      )
    )
  );
  self.clients.claim();
});

// Fetch: Sofortige Auslieferung aus dem Cache (100 % offline & Lie-Fi-fest)
// + stilles Aktualisieren im Hintergrund, sobald Internet verfügbar ist
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') {
    return;
  }

  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cachedResponse = await cache.match(event.request, { ignoreSearch: true });

      const networkUpdatePromise = fetch(event.request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            networkResponse.type === 'basic'
          ) {
            cache.put(event.request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        })
        .catch(() => null);

      if (cachedResponse) {
        // Hintergrund-Update anstoßen, ohne die Offline-/Startgeschwindigkeit zu verzögern
        event.waitUntil(networkUpdatePromise);
        return cachedResponse;
      }

      const freshResponse = await networkUpdatePromise;
      if (freshResponse) {
        return freshResponse;
      }

      // Offline-Fallback für Seitenaufrufe (auch bei Unterpfaden / Query-Parametern)
      if (event.request.mode === 'navigate') {
        const fallback =
          (await cache.match('./index.html')) ||
          (await cache.match('./'));
        if (fallback) {
          return fallback;
        }
      }

      return new Response('Offline', {
        status: 503,
        statusText: 'Offline'
      });
    })
  );
});
