// Service worker: only shows push notifications (plan 9). It caches nothing, so after
// an update of the app nobody sees an old version.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const send = (method, url, body) =>
  fetch(url, {
    method,
    headers: { 'x-fwzug': '1', 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body),
  });

self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration
      .showNotification(data.title || 'Neue Mitteilung', {
        body: data.body || '',
        icon: '/icons/icon-192.png',
        // A newer notification about the same chat replaces the old one, but rings again
        ...(data.tag ? { tag: data.tag, renotify: true } : {}),
        data: { url: data.url || '/', back: data.back || '/' },
      })
      // The admin sees that it arrived (plan 9.6)
      .then(() => data.id && send('POST', '/api/push/delivered', { id: data.id }))
      .catch(() => {}),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url, back } = event.notification.data || { url: '/', back: '/' };
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((w) => w.visibilityState === 'visible') || windows[0];
      if (!open) return self.clients.openWindow(url);
      const shown = await open.focus().catch(() => null);
      if (!shown) return self.clients.openWindow(url);
      shown.postMessage({ type: 'open', url, back });
    }),
  );
});

// The browser may replace a subscription at any time
self.addEventListener('pushsubscriptionchange', (event) => {
  const options = event.oldSubscription && event.oldSubscription.options;
  if (!options) return;
  event.waitUntil(
    self.registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: options.applicationServerKey })
      .then((s) => {
        const { endpoint, keys } = s.toJSON();
        return send('PUT', '/api/push/subscription', { endpoint, keys });
      })
      .catch(() => {}),
  );
});
