const CACHE = 'container-log-app-v8';
const PRECACHE = [
  '/app/',
  '/app/manifest.json',
  '/app/icon-192-192-any.png',
  '/app/icon-512-512-any.png',
  '/app/icon-192-192-maskable.png',
  '/app/icon-512-512-maskable.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(names => Promise.all(
      names.filter(name => name.startsWith('container-log-') && name !== CACHE)
        .map(name => caches.delete(name))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      !url.pathname.startsWith('/app/')) return;

  // Navigations are network-first so app updates do not need a reinstall.
  // An offline deep link falls back only to the app shell, never the website.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
          await cache.put('/app/', response.clone());
        }
        return response;
      } catch (error) {
        const cached = await cache.match('/app/');
        if (cached) return cached;
        throw error;
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});

function containerTarget(data = {}) {
  const proposed = new URL(data.url || '/app/', self.location.origin);
  const stickerId = data.stickerId || proposed.searchParams.get('container');
  if (stickerId) return '/app/?container=' + encodeURIComponent(stickerId);
  return proposed.origin === self.location.origin && proposed.pathname.startsWith('/app/')
    ? proposed.pathname + proposed.search + proposed.hash
    : '/app/';
}

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) {}
  event.waitUntil(self.registration.showNotification(
    data.title || 'ContainerLog reminder',
    {
      body: data.body || 'An item is approaching its expiry date.',
      icon: '/app/icon-192-192-any.png',
      badge: '/app/icon-192-192-any.png',
      tag: data.stickerId ? `expiry-${data.stickerId}` : 'expiry-reminder',
      data: { url: containerTarget(data), stickerId: data.stickerId || null },
    }
  ));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = containerTarget(event.notification.data);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      const url = new URL(client.url);
      if (url.origin === self.location.origin && url.pathname.startsWith('/app/')) {
        const navigated = await client.navigate(target);
        if (navigated) return navigated.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});
