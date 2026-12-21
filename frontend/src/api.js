const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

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

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const detail = (data && data.detail) || (typeof data === 'string' && data) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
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
  getRateHistory: () => request('/api/platform/rate-history'),

  // Client
  getClientBootstrap: () => request('/api/client/bootstrap'),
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
    fd.append('file', file);
    fd.append('wallet_address', walletAddress);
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
  markClientNotificationsRead: (notification_id = null) =>
    request('/api/client/notifications/mark-read', {
      method: 'POST',
      body: JSON.stringify(notification_id ? { notification_id } : {}),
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
  toggleAfterHoursOverride: () => request('/api/admin/platform/after-hours-override', { method: 'POST' }),
  toggleSystemOffline: () => request('/api/admin/platform/go-offline', { method: 'POST' }),
  togglePlatformLive: () => request('/api/admin/platform/toggle-live', { method: 'POST' }),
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
  cancelBuyOrder: (orderId) => request(`/api/admin/buy-orders/${orderId}/cancel`, { method: 'POST' }),
  adminReplyBuyOrder: (orderId, payload) =>
    request(`/api/admin/buy-orders/${orderId}/reply`, { method: 'POST', body: JSON.stringify(payload) }),
  adminIssueBuyToken: (orderId, token) =>
    request(`/api/admin/buy-orders/${orderId}/issue-token`, { method: 'POST', body: JSON.stringify(token) }),
  adminUpdateBuyDestToken: (orderId, token) =>
    request(`/api/admin/buy-orders/${orderId}/update-destination-token`, { method: 'POST', body: JSON.stringify(token) }),
  adminUploadBuyReceivedPhoto: (orderId, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/api/admin/buy-orders/${orderId}/received-token-photo`, { method: 'POST', body: fd });
  },
  adminIntimateBuyOffice: (orderId) => request(`/api/admin/buy-orders/${orderId}/intimate-office`, { method: 'POST' }),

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
  adminUploadSellReceivedPhoto: (sellId, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/api/admin/sell-orders/${sellId}/received-token-photo`, { method: 'POST', body: fd });
  },
  adminIntimateSellOffice: (sellId) => request(`/api/admin/sell-orders/${sellId}/intimate-office`, { method: 'POST' }),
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
  adminUploadDomesticReceivedPhoto: (dtId, file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/api/admin/domestic-transfers/${dtId}/received-token-photo`, { method: 'POST', body: fd });
  },
  adminIntimateDomesticOffice: (dtId) =>
    request(`/api/admin/domestic-transfers/${dtId}/intimate-office`, { method: 'POST' }),
  adminCompleteDomesticTransfer: (dtId, file) => {
    const fd = new FormData();
    if (file) fd.append('file', file);
    return request(`/api/admin/domestic-transfers/${dtId}/complete`, { method: 'POST', body: fd });
  },
  adminCancelDomesticTransfer: (dtId) =>
    request(`/api/admin/domestic-transfers/${dtId}/cancel`, { method: 'POST' }),
  adminMarkNotificationsRead: (notification_id = null) =>
    request('/api/admin/notifications/mark-read', {
      method: 'POST',
      body: JSON.stringify(notification_id ? { notification_id } : {}),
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
  adminReplyChat: (clientCode, text) =>
    request(`/api/admin/chats/${clientCode}/reply`, { method: 'POST', body: JSON.stringify({ text }) }),
  adminMarkChatRead: (clientCode) => request(`/api/admin/chats/${clientCode}/mark-read`, { method: 'POST' }),

  adminListAttendance: () => request('/api/admin/attendance'),
  adminMarkAttendanceRead: () => request('/api/admin/attendance/mark-read', { method: 'POST' }),
};
