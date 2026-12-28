self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  // Network pass-through so live rates & auth remain fresh
});

// ---------------------------------------------------------------------------
// Web Push. This is the only part of the app that can speak to somebody whose
// phone is in their pocket, so it is deliberately forgiving: a payload that
// cannot be read still shows something, because a silent failure here looks
// to the client exactly like a notification that was never sent.
// ---------------------------------------------------------------------------

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (err) {
    data = {};
  }

  const title = data.title || 'S$TT';
  const options = {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    // One notification per event, matching the bell inside the app. The id
    // is unique, so a new order never quietly replaces an unread one.
    tag: data.id || undefined,
    vibrate: [120, 60, 120],
    data: {
      targetView: data.targetView || '',
      role: data.role || '',
      category: data.category || '',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const info = event.notification.data || {};
  // The admin lives at /admin and the client at /, so a tapped notification
  // has to land on the right one of the two portals.
  const path = info.role === 'admin' ? '/admin' : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      // Already open somewhere: bring that window forward rather than
      // opening a second copy, and tell it which section to show.
      for (const client of windowClients) {
        if ('focus' in client) {
          client.postMessage({ type: 'sstt-notification-click', targetView: info.targetView || '' });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(path);
      }
      return undefined;
    })
  );
});
