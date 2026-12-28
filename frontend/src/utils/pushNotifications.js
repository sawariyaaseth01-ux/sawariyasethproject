import { api } from '../api';

// Turning device notifications on and off.
//
// Permission can never be granted quietly - the browser requires a real tap
// and shows its own dialog - so everything here hangs off a button the person
// presses. It is also deliberately one tap: once granted, the subscription is
// restored silently on every later visit.

export function pushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function pushPermission() {
  if (!pushSupported()) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

// The server hands out its key as base64url; the browser wants raw bytes.
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

function splitSubscription(sub) {
  const json = sub.toJSON();
  return {
    endpoint: json.endpoint,
    p256dh: json.keys?.p256dh || '',
    auth: json.keys?.auth || '',
    user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
  };
}

async function registration() {
  // main.jsx registers the worker on load; ready resolves once it is active.
  return navigator.serviceWorker.ready;
}

/**
 * Ask for permission, subscribe, and tell the backend. Returns
 * { ok, reason } so the caller can show a toast in its own words.
 */
export async function enablePush(role) {
  if (!pushSupported()) {
    return {
      ok: false,
      reason:
        'This browser cannot show app notifications. On iPhone, add the app to your Home Screen first.',
    };
  }

  let keyInfo;
  try {
    keyInfo = await api.getPushPublicKey();
  } catch (err) {
    return { ok: false, reason: 'Could not reach the server. Please try again.' };
  }
  if (!keyInfo?.enabled || !keyInfo?.publicKey) {
    return { ok: false, reason: 'Notifications are not switched on for this server yet.' };
  }

  // Must be called from a user gesture, which is why this whole function is
  // only ever reached from a button.
  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission === 'denied') {
    return {
      ok: false,
      reason:
        'Notifications are blocked for this site. Allow them in your browser settings, then tap again.',
    };
  }
  if (permission !== 'granted') {
    return { ok: false, reason: 'Notifications were not allowed.' };
  }

  try {
    const reg = await registration();
    // An existing subscription is reused. Re-subscribing would hand the
    // server a second endpoint for the same phone and notify it twice.
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyInfo.publicKey),
      });
    }
    const body = splitSubscription(sub);
    if (role === 'admin') await api.adminSubscribePush(body);
    else await api.clientSubscribePush(body);
    return { ok: true, reason: '' };
  } catch (err) {
    return { ok: false, reason: 'Could not switch on notifications on this device.' };
  }
}

/** Stop this device receiving notifications. */
export async function disablePush(role) {
  if (!pushSupported()) return { ok: true, reason: '' };
  try {
    const reg = await registration();
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return { ok: true, reason: '' };
    const { endpoint } = splitSubscription(sub);
    await sub.unsubscribe();
    try {
      if (role === 'admin') await api.adminUnsubscribePush({ endpoint });
      else await api.clientUnsubscribePush({ endpoint });
    } catch (err) {
      // The device has already stopped listening; a stale row on the server
      // deletes itself the first time a push bounces off it.
    }
    return { ok: true, reason: '' };
  } catch (err) {
    return { ok: false, reason: 'Could not switch notifications off.' };
  }
}

/** Is this device currently subscribed? */
export async function isPushActive() {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  try {
    const reg = await registration();
    return Boolean(await reg.pushManager.getSubscription());
  } catch (err) {
    return false;
  }
}

/**
 * Re-register a device that already has permission.
 *
 * Permission survives a logout but the server row may not, and a browser can
 * rotate an endpoint on its own. Called quietly after login so somebody who
 * said yes last week keeps working without being asked again.
 */
export async function resumePush(role) {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  try {
    const result = await enablePush(role);
    return result;
  } catch (err) {
    // Silence is correct here: the person did not ask for anything.
  }
  return undefined;
}
