/**
 * Service Worker für die Wacken Bier-Petition PWA
 * Strategie:
 *  - Precache aller App-Dateien (mit cache: 'reload' gegen veraltete Browser-Caches)
 *  - Stale-While-Revalidate: sofortiger Offline-/Lie-Fi-Start aus dem Cache +
 *    stille Hintergrund-Aktualisierung bei aktiver Internetverbindung
 */

const CACHE_NAME = 'wacken-bier-petition-v7';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json'
];

const OPTIONAL_ASSETS = [
  './icon-192.png',
  './icon-512.png'
];

/**
 * Entfernt das redirected-Flag einer Antwort (wichtig für GitHub Pages & Safari),
 * damit Navigationen aus dem Cache niemals mit einem Redirect-Fehler abbrechen.
 * @param {Response} response
 * @returns {Promise<Response>}
 */
async function sanitizeForCache(response) {
  if (!response.redirected) {
    return response;
  }
  const body = await response.blob();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  });
}

// Installation: Alle Kern-Dateien frisch vom Server laden und cachen
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        // Pflicht-Assets frisch laden (umgeht veralteten HTTP-Cache)
        await Promise.all(
          CORE_ASSETS.map(async (url) => {
            const response = await fetch(new Request(url, { cache: 'reload' }));
            if (!response.ok) {
              throw new Error(`Precache fehlgeschlagen für ${url}: ${response.status}`);
            }
            const clean = await sanitizeForCache(response);
            await cache.put(url, clean);
          })
        );

        // Icons ebenfalls frisch cachen (resilient, damit Installation nie an einem Icon scheitert)
        await Promise.allSettled(
          OPTIONAL_ASSETS.map(async (url) => {
            const response = await fetch(new Request(url, { cache: 'reload' }));
            if (response.ok) {
              const clean = await sanitizeForCache(response);
              await cache.put(url, clean);
            }
          })
        );
      })
      .then(() => self.skipWaiting())
  );
});

// Aktivierung: Alle älteren Cache-Versionen (v1–v6) löschen & Clients übernehmen
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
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

  // Service Worker selbst niemals aus dem Cache ausliefern
  if (requestUrl.pathname.endsWith('/sw.js')) {
    return;
  }

  // Netzwerk-Update SYNCHRON starten und klonen, bevor respondWith die Response liest
  const networkUpdatePromise = fetch(event.request)
    .then(async (networkResponse) => {
      if (
        networkResponse &&
        networkResponse.status === 200 &&
        networkResponse.type === 'basic'
      ) {
        const cloneForCache = networkResponse.clone();
        caches
          .open(CACHE_NAME)
          .then(async (cache) => {
            const clean = await sanitizeForCache(cloneForCache);
            await cache.put(event.request, clean);
          })
          .catch(() => {});
      }
      return networkResponse;
    })
    .catch(() => null);

  // WICHTIG: event.waitUntil MUSS synchron im fetch-Handler aufgerufen werden
  // (ein Aufruf erst nach einem await innerhalb von respondWith wirft InvalidStateError!)
  event.waitUntil(networkUpdatePromise);

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cachedResponse = await cache.match(event.request, { ignoreSearch: true });
      if (cachedResponse) {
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
