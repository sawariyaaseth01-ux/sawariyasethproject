import {
  friendlyErrorMessage,
  retryDelayMs,
  shouldRetry,
} from './utils/apiRetry';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

// Fired when a call has failed in a way worth repeating and another attempt
// is queued. The app listens so it can say the server is starting up instead
// of leaving the client watching a spinner for a minute with no explanation.
export const API_WAITING_EVENT = 'sstt:api-waiting';
export const API_RECOVERED_EVENT = 'sstt:api-recovered';

const announce = (name) => {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(name));
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TOKEN_KEY = 'sstw_auth_token';
const ROLE_KEY = 'sstw_auth_role';

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function getStoredRole() {
  return localStorage.getItem(ROLE_KEY) || '';
}

export function setAuthSession(token, role) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(ROLE_KEY, role);
}

export function clearAuthSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(ROLE_KEY);
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const headers = { ...(options.headers || {}) };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const method = (options.method || 'GET').toUpperCase();
  let waited = false;

  // A single attempt used to be the whole story: one blip between Vercel's
  // router and the service on Render became a hard error, and the router's
  // own message was shown to the client word for word. Gateway failures are
  // repeated now, with the waits in apiRetry covering a cold start.
  for (let attempt = 0; ; attempt += 1) {
    let res = null;
    let networkError = null;
    try {
      res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    } catch (err) {
      // fetch only rejects when nothing was delivered at all, so there is no
      // request in flight to worry about repeating.
      networkError = err;
    }

    if (res && res.ok) {
      if (waited) announce(API_RECOVERED_EVENT);
      const contentType = res.headers.get('content-type') || '';
      return contentType.includes('application/json') ? res.json() : res.text();
    }

    const status = res ? res.status : null;
    if (shouldRetry({ status, method, attempt })) {
      if (!waited) {
        waited = true;
        announce(API_WAITING_EVENT);
      }
      await sleep(retryDelayMs(attempt));
      continue;
    }

    if (waited) announce(API_RECOVERED_EVENT);

    if (!res) {
      const err = new Error(friendlyErrorMessage('', null));
      err.status = 0;
      err.isNetworkError = true;
      err.cause = networkError;
      throw err;
    }

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    const detail =
      (data && data.detail) || (typeof data === 'string' && data) || `Request failed (${res.status})`;
    const err = new Error(friendlyErrorMessage(detail, res.status));
    err.status = res.status;
    throw err;
  }
}

/**
 * Subscribe to "something changed" pushes from the server.
 *
 * The app used to re-fetch its entire bootstrap every 5 seconds, which made
 * updates feel slow and put every open tab on a constant drip of heavy
 * requests. The server now holds a stream open and says the moment anything
 * changes, so a change reaches the screen in well under a second.
 *
 * This uses fetch + ReadableStream rather than the browser's EventSource on
 * purpose: EventSource cannot send an Authorization header, which would force
 * the login token into the query string, where proxy and access logs would
 * record it.
 *
 * @param {{ onChange: () => void }} handlers
 * @returns {() => void} call to stop listening
 */
export function subscribeToChanges({ onChange }) {
  let stopped = false;
  let controller = null;
  let retryStep = 0;
  let retryTimer = null;

  const scheduleReconnect = () => {
    if (stopped) return;
    retryStep = Math.min(retryStep + 1, 6);
    const waitMs = Math.min(1000 * 2 ** (retryStep - 1), 30000);
    retryTimer = setTimeout(connect, waitMs);
  };

  async function connect() {
    if (stopped) return;
    const token = getStoredToken();
    if (!token) {
      scheduleReconnect();
      return;
    }
    controller = new AbortController();
    try {
      const res = await fetch(`${API_BASE}/api/events/stream`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!res.ok || !res.body) throw new Error(`stream failed (${res.status})`);

      retryStep = 0;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let lastVersion = null;

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let split = buffer.indexOf('\n\n');
        while (split !== -1) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          // Lines starting with ":" are keep-alive comments, not events.
          const dataLine = frame.split('\n').find((line) => line.startsWith('data:'));
          if (dataLine) {
            try {
              const payload = JSON.parse(dataLine.slice(5).trim());
              if (typeof payload.v === 'number') {
                // The first frame only reports where the log stands; the app
                // has just loaded its data, so there is nothing to do.
                if (lastVersion !== null && payload.v !== lastVersion) {
                  // The server names what moved. An older server, or a frame
                  // that somehow carries no topics, means we cannot tell, so
                  // fall back to refreshing everything.
                  const topics = Array.isArray(payload.topics) ? payload.topics : ['everything'];
                  onChange(topics);
                }
                lastVersion = payload.v;
              }
            } catch {
              // A truncated or malformed frame is not worth dropping the
              // stream over; the next one will carry the current version.
            }
          }
          split = buffer.indexOf('\n\n');
        }
      }
    } catch {
      // Network blip, server restart, or the tab being frozen. Reconnect.
    }
    if (!stopped) scheduleReconnect();
  }

  connect();

  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    try {
      controller?.abort();
    } catch {
      // Already closed.
    }
  };
}

// A mark-read call takes nothing (clear every unread one), a single id, or an
// array of ids, so that opening a section can clear all of its notifications
// in one request.
function markReadBody(target) {
  if (Array.isArray(target)) return JSON.stringify({ notification_ids: target });
  return JSON.stringify(target ? { notification_id: target } : {});
}

export const api = {
  // Auth
  clientLogin: (payload) => request('/api/auth/client/login', { method: 'POST', body: JSON.stringify(payload) }),
  clientPinLogin: (pin, source = 'Web Portal') =>
    request('/api/auth/client/pin-login', { method: 'POST', body: JSON.stringify({ pin, source }) }),
  clientCompleteFirstSetup: (payload) =>
    request('/api/auth/client/complete-first-setup', { method: 'POST', body: JSON.stringify(payload) }),
  clientPinUnlock: (pin, source = 'Web Portal') =>
    request('/api/auth/client/pin-unlock', { method: 'POST', body: JSON.stringify({ pin, source }) }),
  clientPinLock: (source = 'Web Portal', reason = '') =>
    request('/api/auth/client/pin-lock', { method: 'POST', body: JSON.stringify({ source, reason }) }),
  clientChangePassword: (new_password) =>
    request('/api/auth/client/change-password', { method: 'POST', body: JSON.stringify({ new_password }) }),
  clientChangePin: (payload) =>
    request('/api/auth/client/change-pin', { method: 'POST', body: JSON.stringify(payload) }),
  clientLogout: () => request('/api/auth/client/logout', { method: 'POST' }),
  adminLogin: (payload) => request('/api/auth/admin/login', { method: 'POST', body: JSON.stringify(payload) }),
  getMe: () => request('/api/auth/me'),

  // Platform
  getPlatformStatus: () => request('/api/platform/status'),
  getProducts: () => request('/api/platform/products'),
  getFlyers: () => request('/api/platform/flyers'),
  getRateHistory: (limit = null) =>
    request(`/api/platform/rate-history${limit ? `?limit=${encodeURIComponent(limit)}` : ''}`),

  // Client
  getClientBootstrap: () => request('/api/client/bootstrap'),
  getClientNotifications: () => request('/api/client/notifications'),
  clientHeartbeat: (source = 'Web Portal') =>
    request('/api/client/heartbeat', { method: 'POST', body: JSON.stringify({ source }) }),
  getStarred: () => request('/api/client/starred'),
  addStarred: (productId) => request(`/api/client/starred/${productId}`, { method: 'POST' }),
  removeStarred: (productId) => request(`/api/client/starred/${productId}`, { method: 'DELETE' }),
  updateClientProfile: (payload) => request('/api/client/profile', { method: 'PUT', body: JSON.stringify(payload) }),
  getClientProfileLogs: () => request('/api/client/profile-logs'),
  getClientOrders: () => request('/api/client/orders'),
  createBuyOrder: (payload) => request('/api/client/buy-orders', { method: 'POST', body: JSON.stringify(payload) }),
  uploadBuyReceipt: (orderId, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/api/client/buy-orders/${orderId}/receipt`, { method: 'POST', body: fd });
  },
  uploadBuyScanner: (orderId, file, walletAddress, embeddedAddress) => {
    const fd = new FormData();
    // Either the scanner image or the typed address is enough, so only append
    // what the client actually gave; appending an absent file would send the
    // string "undefined" as a filename.
    if (file) fd.append('file', file);
    fd.append('wallet_address', walletAddress || '');
    fd.append('embedded_address', embeddedAddress || '');
    return request(`/api/client/buy-orders/${orderId}/scanner`, { method: 'POST', body: fd });
  },
  submitAedBuyCity: (orderId, payload) =>
    request(`/api/client/buy-orders/${orderId}/city`, { method: 'POST', body: JSON.stringify(payload) }),
  replyAedBuy: (orderId, text, stage = '') =>
    request(`/api/client/buy-orders/${orderId}/reply`, { method: 'POST', body: JSON.stringify({ text, stage }) }),
  agreeAedBuy: (orderId) => request(`/api/client/buy-orders/${orderId}/agree`, { method: 'POST' }),
  submitAedBuyDestinationToken: (orderId, token) =>
    request(`/api/client/buy-orders/${orderId}/destination-token`, { method: 'POST', body: JSON.stringify(token) }),
  cancelBuyOrder: (orderId) => request(`/api/client/buy-orders/${orderId}/cancel`, { method: 'POST' }),
  cancelSellOrder: (sellId) => request(`/api/client/sell-orders/${sellId}/cancel`, { method: 'POST' }),
  // Removes the record from the client's own screen only; the admin keeps it.
  deleteBuyOrder: (orderId) => request(`/api/client/buy-orders/${orderId}/delete`, { method: 'POST' }),
  deleteSellOrder: (sellId) => request(`/api/client/sell-orders/${sellId}/delete`, { method: 'POST' }),
  markClientNotificationsRead: (target = null) =>
    request('/api/client/notifications/mark-read', {
      method: 'POST',
      body: markReadBody(target),
    }),

  createSellOrder: (payload) => request('/api/client/sell-orders', { method: 'POST', body: JSON.stringify(payload) }),
  confirmSellBankDetails: (sellId) =>
    request(`/api/client/sell-orders/${sellId}/confirm-bank-details`, { method: 'POST' }),
  replySellOrder: (sellId, text, stage = '') =>
    request(`/api/client/sell-orders/${sellId}/reply`, { method: 'POST', body: JSON.stringify({ text, stage }) }),
  agreeSellOrder: (sellId) => request(`/api/client/sell-orders/${sellId}/agree`, { method: 'POST' }),
  uploadSellReceipt: (sellId, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/api/client/sell-orders/${sellId}/receipt`, { method: 'POST', body: fd });
  },
  submitSellDestinationToken: (sellId, token) =>
    request(`/api/client/sell-orders/${sellId}/destination-token`, { method: 'POST', body: JSON.stringify(token) }),

  createDomesticTransfer: (payload) =>
    request('/api/client/domestic-transfers', { method: 'POST', body: JSON.stringify(payload) }),
  agreeDomesticTransfer: (dtId) => request(`/api/client/domestic-transfers/${dtId}/agree`, { method: 'POST' }),
  replyDomesticTransfer: (dtId, text, stage = '') =>
    request(`/api/client/domestic-transfers/${dtId}/reply`, { method: 'POST', body: JSON.stringify({ text, stage }) }),
  cancelDomesticTransfer: (dtId) => request(`/api/client/domestic-transfers/${dtId}/cancel`, { method: 'POST' }),
  deleteDomesticTransfer: (dtId) => request(`/api/client/domestic-transfers/${dtId}/delete`, { method: 'POST' }),
  uploadDomesticReceipt: (dtId, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/api/client/domestic-transfers/${dtId}/receipt`, { method: 'POST', body: fd });
  },
  submitDomesticDestinationToken: (dtId, token) =>
    request(`/api/client/domestic-transfers/${dtId}/destination-token`, { method: 'POST', body: JSON.stringify(token) }),

  getClientChat: () => request('/api/client/chat'),
  postClientChat: (text, source = 'Website') =>
    request('/api/client/chat', { method: 'POST', body: JSON.stringify({ text, source }) }),

  // Admin
  getAdminBootstrap: () => request('/api/admin/bootstrap'),
  // The two platform switches. One endpoint each, so neither can move the
  // other behind the admin's back.
  toggleTradingPause: () => request('/api/admin/platform/pause-trading', { method: 'POST' }),
  toggleAfterHoursOverride: () => request('/api/admin/platform/after-hours-override', { method: 'POST' }),

  // Web Push. The public key is fetched rather than bundled so that rotating
  // the keypair never means rebuilding the site.
  getPushPublicKey: () => request('/api/push/public-key'),
  clientSubscribePush: (body) =>
    request('/api/push/client/subscribe', { method: 'POST', body: JSON.stringify(body) }),
  clientUnsubscribePush: (body) =>
    request('/api/push/client/unsubscribe', { method: 'POST', body: JSON.stringify(body) }),
  adminSubscribePush: (body) =>
    request('/api/push/admin/subscribe', { method: 'POST', body: JSON.stringify(body) }),
  adminUnsubscribePush: (body) =>
    request('/api/push/admin/unsubscribe', { method: 'POST', body: JSON.stringify(body) }),
  updateBusinessHours: (payload) =>
    request('/api/admin/platform/business-hours', { method: 'PUT', body: JSON.stringify(payload) }),
  updatePolicies: (payload) =>
    request('/api/admin/platform/policies', { method: 'PUT', body: JSON.stringify(payload) }),
  updateProductRates: (productId, payload) =>
    request(`/api/admin/products/${productId}/rates`, { method: 'PUT', body: JSON.stringify(payload) }),
  toggleProductSuspend: (productId, field, extra = {}) =>
    request(`/api/admin/products/${productId}/suspend`, { method: 'PUT', body: JSON.stringify({ field, ...extra }) }),
  editProduct: (productId, payload) =>
    request(`/api/admin/products/${productId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  createProduct: (payload) => request('/api/admin/products', { method: 'POST', body: JSON.stringify(payload) }),

  adminListOrders: () => request('/api/admin/orders'),
  dismissBuyAlerts: () => request('/api/admin/buy-orders/dismiss-alerts', { method: 'POST' }),
  adminMarkBuyRead: (orderId) => request(`/api/admin/buy-orders/${orderId}/mark-read`, { method: 'POST' }),
  confirmBuyPayment: (orderId) => request(`/api/admin/buy-orders/${orderId}/confirm-payment`, { method: 'POST' }),
  completeBuyOrder: (orderId, file) => {
    const fd = new FormData();
    if (file) fd.append('file', file);
    return request(`/api/admin/buy-orders/${orderId}/complete`, { method: 'POST', body: fd });
  },
  adminCancelBuyOrder: (orderId) => request(`/api/admin/buy-orders/${orderId}/cancel`, { method: 'POST' }),
  adminReplyBuyOrder: (orderId, payload) =>
    request(`/api/admin/buy-orders/${orderId}/reply`, { method: 'POST', body: JSON.stringify(payload) }),
  adminIssueBuyToken: (orderId, token) =>
    request(`/api/admin/buy-orders/${orderId}/issue-token`, { method: 'POST', body: JSON.stringify(token) }),
  adminUpdateBuyDestToken: (orderId, token) =>
    request(`/api/admin/buy-orders/${orderId}/update-destination-token`, { method: 'POST', body: JSON.stringify(token) }),

  adminListFaqs: () => request('/api/admin/faqs'),
  adminCreateFaq: (payload) => request('/api/admin/faqs', { method: 'POST', body: JSON.stringify(payload) }),
  adminUpdateFaq: (faqId, payload) =>
    request(`/api/admin/faqs/${faqId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  adminToggleFaq: (faqId) => request(`/api/admin/faqs/${faqId}/toggle`, { method: 'POST' }),
  adminDeleteFaq: (faqId) => request(`/api/admin/faqs/${faqId}`, { method: 'DELETE' }),
  adminReplySellOrder: (sellId, payload) =>
    request(`/api/admin/sell-orders/${sellId}/reply`, { method: 'POST', body: JSON.stringify(payload) }),
  adminMarkSellRead: (sellId) => request(`/api/admin/sell-orders/${sellId}/mark-read`, { method: 'POST' }),
  adminIssueSellToken: (sellId, token) =>
    request(`/api/admin/sell-orders/${sellId}/issue-token`, { method: 'POST', body: JSON.stringify(token) }),
  adminUpdateSellDestToken: (sellId, token) =>
    request(`/api/admin/sell-orders/${sellId}/update-destination-token`, { method: 'POST', body: JSON.stringify(token) }),
  adminConfirmSellReceipt: (sellId) => request(`/api/admin/sell-orders/${sellId}/confirm-receipt`, { method: 'POST' }),
  adminSendSellBankDetails: (sellId) =>
    request(`/api/admin/sell-orders/${sellId}/send-bank-details`, { method: 'POST' }),
  adminCompleteSellOrder: (sellId, file) => {
    const fd = new FormData();
    if (file) fd.append('file', file);
    return request(`/api/admin/sell-orders/${sellId}/complete`, { method: 'POST', body: fd });
  },
  adminCancelSellOrder: (sellId) => request(`/api/admin/sell-orders/${sellId}/cancel`, { method: 'POST' }),

  adminReplyDomesticTransfer: (dtId, payload) =>
    request(`/api/admin/domestic-transfers/${dtId}/reply`, { method: 'POST', body: JSON.stringify(payload) }),
  adminMarkDomesticRead: (dtId) =>
    request(`/api/admin/domestic-transfers/${dtId}/mark-read`, { method: 'POST' }),
  adminChatDomesticTransfer: (dtId, text, stage = '') =>
    request(`/api/admin/domestic-transfers/${dtId}/chat`, { method: 'POST', body: JSON.stringify({ text, stage }) }),
  adminIssueDomesticToken: (dtId, token) =>
    request(`/api/admin/domestic-transfers/${dtId}/issue-token`, { method: 'POST', body: JSON.stringify(token) }),
  adminUpdateDomesticDestToken: (dtId, token) =>
    request(`/api/admin/domestic-transfers/${dtId}/update-destination-token`, { method: 'POST', body: JSON.stringify(token) }),
  adminConfirmDomesticReceipt: (dtId) =>
    request(`/api/admin/domestic-transfers/${dtId}/confirm-receipt`, { method: 'POST' }),
  adminCompleteDomesticTransfer: (dtId, file) => {
    const fd = new FormData();
    if (file) fd.append('file', file);
    return request(`/api/admin/domestic-transfers/${dtId}/complete`, { method: 'POST', body: fd });
  },
  adminCancelDomesticTransfer: (dtId) =>
    request(`/api/admin/domestic-transfers/${dtId}/cancel`, { method: 'POST' }),
  adminMarkNotificationsRead: (target = null) =>
    request('/api/admin/notifications/mark-read', {
      method: 'POST',
      body: markReadBody(target),
    }),

  adminListClients: () => request('/api/admin/clients'),
  adminCreateClient: (payload) => request('/api/admin/clients', { method: 'POST', body: JSON.stringify(payload) }),
  adminUpdateClient: (code, payload) =>
    request(`/api/admin/clients/${code}`, { method: 'PUT', body: JSON.stringify(payload) }),
  adminToggleClientLock: (code) => request(`/api/admin/clients/${code}/toggle-lock`, { method: 'POST' }),
  adminChangeClientPassword: (code, password) =>
    request(`/api/admin/clients/${code}/change-password`, { method: 'POST', body: JSON.stringify({ password }) }),
  adminResetClientPin: (code, pin) =>
    request(`/api/admin/clients/${code}/reset-pin`, { method: 'POST', body: JSON.stringify({ pin }) }),
  adminGetClientProfileLogs: (code) => request(`/api/admin/clients/${code}/profile-logs`),

  adminListGroups: () => request('/api/admin/groups'),
  adminCreateGroup: (payload) => request('/api/admin/groups', { method: 'POST', body: JSON.stringify(payload) }),

  adminListTokens: () => request('/api/admin/tokens'),
  adminCreateToken: (payload) => request('/api/admin/tokens', { method: 'POST', body: JSON.stringify(payload) }),
  adminUpdateToken: (id, payload) => request(`/api/admin/tokens/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  adminMarkTokenUsed: (id) => request(`/api/admin/tokens/${id}/use`, { method: 'POST' }),
  adminRestoreToken: (id) => request(`/api/admin/tokens/${id}/restore`, { method: 'POST' }),

  adminListFlyers: () => request('/api/admin/flyers'),
  adminCreateFlyer: (payload) => request('/api/admin/flyers', { method: 'POST', body: JSON.stringify(payload) }),
  adminToggleFlyer: (id) => request(`/api/admin/flyers/${id}/toggle`, { method: 'POST' }),
  adminClearFlyers: () => request('/api/admin/flyers/clear', { method: 'DELETE' }),
  adminDeleteFlyer: (id) => request(`/api/admin/flyers/${id}`, { method: 'DELETE' }),

  adminListChats: () => request('/api/admin/chats'),
  getAdminNotifications: () => request('/api/admin/notifications'),
  adminReplyChat: (clientCode, text) =>
    request(`/api/admin/chats/${clientCode}/reply`, { method: 'POST', body: JSON.stringify({ text }) }),
  adminMarkChatRead: (clientCode) => request(`/api/admin/chats/${clientCode}/mark-read`, { method: 'POST' }),

  adminListAttendance: () => request('/api/admin/attendance'),
  adminMarkAttendanceRead: () => request('/api/admin/attendance/mark-read', { method: 'POST' }),
};
