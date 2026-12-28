import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  API_RECOVERED_EVENT,
  API_WAITING_EVENT,
  api,
  clearAuthSession,
  getStoredToken,
  setAuthSession,
  subscribeToChanges,
} from './api';
import { AdminPanel } from './components/AdminPanel';
import { AuthGate } from './components/AuthGate';
import { BrandLogo } from './components/BrandLogo';
import { ClientPortal } from './components/ClientPortal';
import { ImageReviewModal, MobileAppDownloadModal, PhotoViewerModal, SevenFieldTokenModal } from './components/Modals';
import { playNotificationSound } from './utils/notificationSound';
import { disablePush, resumePush } from './utils/pushNotifications';

const CLIENT_LAST_ACTIVE_KEY = 'sstt_client_last_activity';
const CLIENT_PIN_LOCKED_KEY = 'sstt_client_pin_locked';
const CLIENT_SESSION_UNLOCKED_KEY = 'sstt_client_unlocked';
const INACTIVITY_LOCK_MS = 60 * 60 * 1000; // 1 hour

const touchClientActivity = () => {
  localStorage.setItem(CLIENT_LAST_ACTIVE_KEY, String(Date.now()));
  localStorage.removeItem(CLIENT_PIN_LOCKED_KEY);
  // Marks this run of the app as already unlocked. sessionStorage is what
  // makes the PIN come back on every reopen: the browser and the installed
  // app both empty it when the window or the app is closed, while keeping
  // it through a reload and through the app merely going to the background.
  sessionStorage.setItem(CLIENT_SESSION_UNLOCKED_KEY, '1');
};

const isClientInactivityExpired = () => {
  const raw = Number(localStorage.getItem(CLIENT_LAST_ACTIVE_KEY) || 0);
  return raw > 0 && Date.now() - raw >= INACTIVITY_LOCK_MS;
};

// The PIN is asked for on every fresh start of the app, and again after an
// hour of sitting idle while it stays open. The login itself still lasts
// 30 days, so this asks for four digits, never the password.
const isClientLockRequired = () => {
  if (localStorage.getItem(CLIENT_PIN_LOCKED_KEY) === '1') return true;
  if (sessionStorage.getItem(CLIENT_SESSION_UNLOCKED_KEY) !== '1') return true;
  return isClientInactivityExpired();
};

// What the admin's activity log is told. The two are not the same event and
// the log would be misleading if every reopen were filed as an hour idle.
const clientLockReason = () =>
  isClientInactivityExpired() ? '1 Hr Inactivity' : 'App Reopened';

// The slices the server can name in a live update, and the call that fetches
// each one. Anything else it says -- "everything", or a topic a newer server
// knows and this build does not -- means a full bootstrap.
const SLICE_FETCHERS = {
  chat: {
    client: () => api.getClientChat(),
    admin: () => api.adminListChats(),
  },
  orders: {
    client: () => api.getClientOrders(),
    admin: () => api.adminListOrders(),
  },
};

/**
 * Fetch only the slices that changed, as one bootstrap-shaped payload.
 *
 * This is the whole point of the change log on the server. A chat message
 * used to make every open tab re-fetch its entire bootstrap -- about a dozen
 * database queries each -- so with twelve clients and the admin online, one
 * message cost roughly a hundred and fifty queries, and the portal slowed
 * down precisely when it was busiest. Now the tabs that care fetch chat, and
 * the rest are not woken at all.
 *
 * Notifications come with every slice because the write that added a message
 * or moved an order also added the row behind the bell, and the bell is
 * rebuilt from the server's list rather than guessed at.
 *
 * Returns null when the topics are not all ones we can fetch, which tells the
 * caller to do the full bootstrap instead.
 */
async function fetchSlices(activeRole, topics) {
  if (activeRole !== 'client' && activeRole !== 'admin') return null;
  const wanted = [...new Set(topics)];
  if (wanted.length === 0) return null;
  if (!wanted.every((t) => SLICE_FETCHERS[t])) return null;

  const jobs = wanted.map((t) => SLICE_FETCHERS[t][activeRole]());
  jobs.push(activeRole === 'client' ? api.getClientNotifications() : api.getAdminNotifications());

  const parts = await Promise.all(jobs);
  const merged = {};
  parts.forEach((part) => {
    if (!part) return;
    // Each endpoint already returns the field names the bootstrap uses, apart
    // from the chat ones, which call the list "messages".
    if (Array.isArray(part.messages)) merged.chatMessages = part.messages;
    if (Array.isArray(part.buyOrders)) merged.buyOrders = part.buyOrders;
    if (Array.isArray(part.sellOrders)) merged.sellOrders = part.sellOrders;
    if (Array.isArray(part.domesticTransfers)) merged.domesticTransfers = part.domesticTransfers;
    if (Array.isArray(part.notifications)) merged.notifications = part.notifications;
  });
  return merged;
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [role, setRole] = useState(''); // '' | 'client' | 'admin'
  const [clientUser, setClientUser] = useState(null);
  const [adminUser, setAdminUser] = useState(null);
  const [mobileAppLocked, setMobileAppLocked] = useState(false);
  const [busyCount, setBusyCount] = useState(0);
  const busyRef = useRef(0);
  // Mirrors of role / lock state so refreshNow() stays stable across renders.
  const roleRef = useRef('');
  const mobileAppLockedRef = useRef(false);
  roleRef.current = role;
  mobileAppLockedRef.current = mobileAppLocked;

  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 || window.location.pathname === '/mobile' : false
  );

  // Shared live state from backend
  const [platformStatus, setPlatformStatus] = useState({
    isWorkingHours: true,
    adminAfterHoursOverride: false,
    isEffectivelyLive: true,
    currentTimeLabel: 'IST',
    workingDays: [0, 1, 2, 3, 4, 5],
    workingHoursStart: '11:30',
    workingHoursEnd: '19:00',
    workingHoursWindow: 'Mon–Sat 11:30 AM – 7:00 PM IST',
    supportedIndianCities: [],
    termsConditions: [],
    walletSafety: [],
  });
  const [products, setProducts] = useState([]);
  const [flyers, setFlyers] = useState([]);
  const [faqs, setFaqs] = useState([]);
  const [starredProductIds, setStarredProductIds] = useState([]);

  // Client & Admin order/management state
  const [buyOrders, setBuyOrders] = useState([]);
  const [sellOrders, setSellOrders] = useState([]);
  const [domesticTransfers, setDomesticTransfers] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);

  // Admin-only collections
  const [clients, setClients] = useState([]);
  const [groups, setGroups] = useState([]);
  const [tokens, setTokens] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [liveClients, setLiveClients] = useState([]);
  const [rateHistory, setRateHistory] = useState([]);
  const [notifications, setNotifications] = useState([]);

  // Diff & live alert tracking
  const bootstrapInitializedRef = useRef(false);
  const bootstrapRoleRef = useRef('');
  const prevStateRef = useRef({ buys: {}, sells: {}, dts: {}, chatCount: 0 });
  const announcedNotifIdsRef = useRef(new Set());

  // Modals & Toasts
  const [toasts, setToasts] = useState([]);
  const [tokenModal, setTokenModal] = useState(null);
  const [photoModal, setPhotoModal] = useState(null);
  const [stagedImageModal, setStagedImageModal] = useState(null);
  const [appDownloadOpen, setAppDownloadOpen] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null);

  const [appInstalled, setAppInstalled] = useState(false);

  useEffect(() => {
    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const handleInstalled = () => {
      setDeferredInstallPrompt(null);
      setAppInstalled(true);
    };
    // Already launched from the home screen / as a desktop app.
    const launchedStandalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
    if (launchedStandalone) setAppInstalled(true);

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  // One tap on "Download Mobile Application" installs where the browser allows
  // it, and only falls back to the instructions modal where it does not
  // (iOS, in-app browsers, already installed).
  const handleInstallApp = useCallback(async () => {
    if (appInstalled) {
      setAppDownloadOpen(true);
      return;
    }
    if (!deferredInstallPrompt) {
      setAppDownloadOpen(true);
      return;
    }
    try {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      setDeferredInstallPrompt(null);
      if (choice?.outcome === 'accepted') {
        showToast('✅ S$TT App installed! Open it from your Home Screen.', 'success');
      } else {
        // Dismissed: show the modal so they still have the APK and manual steps.
        setAppDownloadOpen(true);
      }
    } catch {
      setAppDownloadOpen(true);
    }
  }, [appInstalled, deferredInstallPrompt]);

  const showToast = useCallback((message, type = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // The service is on Render's free plan, which stops it after fifteen
  // minutes of quiet and takes about a minute to start again. api.js now
  // waits that out instead of failing, but a silent minute looks like the app
  // has frozen, so say what is happening -- once, not on every retry.
  useEffect(() => {
    const onWaiting = () => showToast('⏳ Waking the server up, please wait a moment...', 'info');
    const onRecovered = () => showToast('✅ Connected.', 'success');
    window.addEventListener(API_WAITING_EVENT, onWaiting);
    window.addEventListener(API_RECOVERED_EVENT, onRecovered);
    return () => {
      window.removeEventListener(API_WAITING_EVENT, onWaiting);
      window.removeEventListener(API_RECOVERED_EVENT, onRecovered);
    };
  }, [showToast]);

  useEffect(() => {
    const onResize = () => {
      setIsMobileViewport(window.innerWidth < 768 || window.location.pathname === '/mobile');
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const applyBootstrapPayload = useCallback((data, activeRole) => {
    if (data.platformStatus) setPlatformStatus(data.platformStatus);
    if (data.products) setProducts(data.products);
    if (data.flyers) setFlyers(data.flyers);
    if (data.faqs) setFaqs(data.faqs);
    if (data.buyOrders) setBuyOrders(data.buyOrders);
    if (data.sellOrders) setSellOrders(data.sellOrders);
    if (data.domesticTransfers) setDomesticTransfers(data.domesticTransfers);
    if (data.chatMessages) setChatMessages(data.chatMessages);
    if (data.rateHistory) setRateHistory(data.rateHistory);

    const incomingBuys = data.buyOrders || [];
    const incomingSells = data.sellOrders || [];
    const incomingDts = data.domesticTransfers || [];
    const incomingChats = data.chatMessages || [];
    const backendNotifs = Array.isArray(data.notifications) ? data.notifications : [];

    // A live update now carries only the slice that moved, so this payload is
    // not always the whole bootstrap. What is absent must be left alone
    // rather than treated as empty: the comparisons above already no-op on an
    // empty list, but the snapshot and the notification list below would
    // otherwise be overwritten with nothing.
    const hasBuys = Array.isArray(data.buyOrders);
    const hasSells = Array.isArray(data.sellOrders);
    const hasDts = Array.isArray(data.domesticTransfers);
    const hasChat = Array.isArray(data.chatMessages);
    const hasNotifs = Array.isArray(data.notifications);

    // Detect live order/token transitions across polling intervals (resilient even across server restarts)
    const derivedNew = [];
    const isSameSession = bootstrapInitializedRef.current && bootstrapRoleRef.current === activeRole;
    if (isSameSession) {
      const prevBuys = prevStateRef.current.buys || {};
      const prevSells = prevStateRef.current.sells || {};
      const prevDts = prevStateRef.current.dts || {};
      const timeNow = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

      const pushDiff = (item) => {
        derivedNew.push({ ...item, unread: true, createdAt: `Today, ${timeNow}` });
      };

      if (activeRole === 'client') {
        incomingBuys.forEach((b) => {
          const p = prevBuys[b.id];
          if (!p) return;
          if (!p.paymentConfirmedByAdmin && b.paymentConfirmedByAdmin) {
            const cityLabel = b.originToken?.city || b.indiaPaymentCity || b.pickupCity || 'Delhi';
            const amtLabel = b.originToken?.amount || `₹ ${Number(b.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            const confirmText =
              b.productId === 'aed'
                ? `Your payment at city ${cityLabel} amount ${amtLabel} has been confirmed by the admin. Please send your AED token to admin if not sent yet.`
                : `Admin accepted your payment for ${b.productName}. Please proceed to upload your Wallet QR Scanner.`;
            pushDiff({ id: `DIFF-BUY-ACC-${b.id}-${Date.now()}`, eventType: 'accepted', category: 'buy', refId: b.id, targetView: 'unsettled', title: `✅ Payment Confirmed (${b.id})`, message: confirmText });
          }
          if (p.status !== 'Cancelled' && b.status === 'Cancelled') {
            pushDiff({ id: `DIFF-BUY-DEC-${b.id}-${Date.now()}`, eventType: 'declined', category: 'buy', refId: b.id, targetView: 'pending', title: `❌ Order Declined / Cancelled (${b.id})`, message: `Admin declined/cancelled ${b.productName} (${b.id}).` });
          }
          if (p.status !== 'Completed Sale' && b.status === 'Completed Sale') {
            pushDiff({ id: `DIFF-BUY-CMP-${b.id}-${Date.now()}`, eventType: 'completed', category: 'buy', refId: b.id, targetView: 'settled', title: `🎉 Order Completed (${b.id})`, message: `Delivery/token proof uploaded for ${b.productName}.` });
          }
          if (!p.originToken && b.originToken) {
            pushDiff({ id: `DIFF-BUY-TOK-${b.id}-${Date.now()}`, eventType: 'accepted', category: 'buy', refId: b.id, targetView: 'pending', title: `🎫 Token Issued (${b.id})`, message: `Admin issued your 7-field token (${b.originToken.serial}).` });
          }
          const lastConvo = (b.aedConversation || [])[b.aedConversation?.length - 1];
          if ((b.aedConversation?.length || 0) > (p.convoLen || 0) && lastConvo?.sender === 'Admin') {
            pushDiff({ id: `DIFF-BUY-MSG-${b.id}-${b.aedConversation.length}`, eventType: 'info', category: 'buy', refId: b.id, targetView: b.paymentReceiptUploaded ? 'unsettled' : 'pending', title: `💬 Admin Update (${b.id})`, message: lastConvo.text });
          }
        });
        incomingSells.forEach((s) => {
          const p = prevSells[s.id];
          if (!p) return;
          if (!p.paymentConfirmedByAdmin && s.paymentConfirmedByAdmin) {
            pushDiff({ id: `DIFF-SELL-ACC-${s.id}-${Date.now()}`, eventType: 'accepted', category: 'sell', refId: s.id, targetView: 'unsettled', title: `✅ Sell Token Accepted (${s.id})`, message: `Admin confirmed your paid token on ${s.id}.` });
          }
          if (p.status !== 'Cancelled' && s.status === 'Cancelled') {
            pushDiff({ id: `DIFF-SELL-DEC-${s.id}-${Date.now()}`, eventType: 'declined', category: 'sell', refId: s.id, targetView: 'pending', title: `❌ Sell Request Declined (${s.id})`, message: `Admin declined/cancelled ${s.id}.` });
          }
          if (p.status !== 'Completed Purchase' && s.status === 'Completed Purchase') {
            pushDiff({ id: `DIFF-SELL-CMP-${s.id}-${Date.now()}`, eventType: 'completed', category: 'sell', refId: s.id, targetView: 'settled', title: `🎉 Sell Order Completed (${s.id})`, message: `Purchase order ${s.id} settled & proof uploaded.` });
          }
          if (!p.originToken && s.originToken) {
            pushDiff({ id: `DIFF-SELL-TOK-${s.id}-${Date.now()}`, eventType: 'accepted', category: 'sell', refId: s.id, targetView: 'pending', title: `🎫 Token Issued (${s.id})`, message: `Admin issued token (${s.originToken.serial}) for ${s.id}.` });
          }
        });
        incomingDts.forEach((d) => {
          const p = prevDts[d.id];
          if (!p) return;
          if (!p.paymentConfirmedByAdmin && d.paymentConfirmedByAdmin) {
            pushDiff({ id: `DIFF-DT-ACC-${d.id}-${Date.now()}`, eventType: 'accepted', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `✅ Domestic Payment Accepted (${d.id})`, message: `Admin confirmed your receipt for ${d.fromCity} -> ${d.toCity}.` });
          }
          if (p.status !== 'Cancelled' && d.status === 'Cancelled') {
            pushDiff({ id: `DIFF-DT-DEC-${d.id}-${Date.now()}`, eventType: 'declined', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `❌ Domestic Transfer Declined (${d.id})`, message: `Admin declined/cancelled ${d.id}.` });
          }
          if (p.status !== 'Completed' && d.status === 'Completed') {
            pushDiff({ id: `DIFF-DT-CMP-${d.id}-${Date.now()}`, eventType: 'completed', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `🎉 Domestic Transfer Completed (${d.id})`, message: `Delivery completed for ${d.id}.` });
          }
          if (!p.originToken && d.originToken) {
            pushDiff({ id: `DIFF-DT-TOK-${d.id}-${Date.now()}`, eventType: 'accepted', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `🎫 Origin Token Issued (${d.id})`, message: `Admin issued ${d.fromCity} token (${d.originToken.serial}).` });
          }
          if (!p.charges && d.charges) {
            pushDiff({ id: `DIFF-DT-QT-${d.id}-${Date.now()}`, eventType: 'info', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `💬 Quote Received (${d.id})`, message: `Charges: ${d.charges}` });
          }
          // A buy and a sell both raise a notification when the Admin writes
          // on the order. A domestic transfer did not, although the snapshot
          // below has recorded convoLen all along, so the Admin could answer
          // a client and nothing on their screen said so.
          const lastDtConvo = (d.conversation || [])[d.conversation?.length - 1];
          if ((d.conversation?.length || 0) > (p.convoLen || 0) && lastDtConvo?.sender === 'Admin') {
            pushDiff({ id: `DIFF-DT-MSG-${d.id}-${d.conversation.length}`, eventType: 'info', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `💬 Admin Update (${d.id})`, message: lastDtConvo.text });
          }
        });
        if (incomingChats.length > (prevStateRef.current.chatCount || 0)) {
          const newest = incomingChats[incomingChats.length - 1];
          if (newest?.sender === 'admin') {
            pushDiff({ id: `DIFF-CHAT-${newest.id}`, eventType: 'info', category: 'chat', refId: newest.id, targetView: 'chat', title: '💬 Help Chat Reply from Admin', message: newest.text });
          }
        }
      } else if (activeRole === 'admin') {
        incomingBuys.forEach((b) => {
          const p = prevBuys[b.id];
          if (!p) {
            pushDiff({ id: `DIFF-ABUY-NEW-${b.id}`, clientName: b.clientName, eventType: 'submitted', category: 'buy', refId: b.id, targetView: b.productId === 'aed' ? 'aed-sale' : 'usdt-sale', title: `🛒 New BUY Order (${b.id})`, message: `${b.clientName} ordered ${b.quantity} ${b.productName}` });
            return;
          }
          if (!p.clientAgreed && b.clientAgreed) {
            pushDiff({ id: `DIFF-ABUY-AGR-${b.id}`, clientName: b.clientName, eventType: 'accepted', category: 'buy', refId: b.id, targetView: b.productId === 'aed' ? 'aed-sale' : 'usdt-sale', title: `✅ Client Accepted (${b.id})`, message: `${b.clientName} agreed to terms on ${b.id}` });
          }
          if (p.status !== 'Cancelled' && b.status === 'Cancelled') {
            pushDiff({ id: `DIFF-ABUY-DEC-${b.id}`, clientName: b.clientName, eventType: 'declined', category: 'buy', refId: b.id, targetView: b.productId === 'aed' ? 'aed-sale' : 'usdt-sale', title: `❌ Client Declined (${b.id})`, message: `${b.clientName} cancelled ${b.id}` });
          }
          if (!p.paymentReceiptUploaded && b.paymentReceiptUploaded) {
            pushDiff({ id: `DIFF-ABUY-RCP-${b.id}`, clientName: b.clientName, eventType: 'submitted', category: 'buy', refId: b.id, targetView: b.productId === 'aed' ? 'aed-sale' : 'usdt-sale', title: `📸 Receipt Uploaded (${b.id})`, message: `${b.clientName} uploaded receipt on ${b.id}` });
          }
          if (!p.scannerUploaded && b.scannerUploaded) {
            pushDiff({ id: `DIFF-ABUY-SCN-${b.id}`, clientName: b.clientName, eventType: 'submitted', category: 'buy', refId: b.id, targetView: 'usdt-sale', title: `🔍 Scanner Uploaded (${b.id})`, message: `${b.clientName} uploaded wallet QR on ${b.id}` });
          }
        });
        incomingSells.forEach((s) => {
          const p = prevSells[s.id];
          if (!p) {
            pushDiff({ id: `DIFF-ASELL-NEW-${s.id}`, clientName: s.clientName, eventType: 'submitted', category: 'sell', refId: s.id, targetView: s.productId === 'aed' ? 'aed-purchase' : 'usdt-purchase', title: `💱 New SELL Order (${s.id})`, message: `${s.clientName} submitted ${s.id}` });
            return;
          }
          if (!p.clientAgreed && s.clientAgreed) {
            pushDiff({ id: `DIFF-ASELL-AGR-${s.id}`, clientName: s.clientName, eventType: 'accepted', category: 'sell', refId: s.id, targetView: s.productId === 'aed' ? 'aed-purchase' : 'usdt-purchase', title: `✅ Client Accepted (${s.id})`, message: `${s.clientName} accepted terms on ${s.id}` });
          }
          if (p.status !== 'Cancelled' && s.status === 'Cancelled') {
            pushDiff({ id: `DIFF-ASELL-DEC-${s.id}`, clientName: s.clientName, eventType: 'declined', category: 'sell', refId: s.id, targetView: s.productId === 'aed' ? 'aed-purchase' : 'usdt-purchase', title: `❌ Client Declined (${s.id})`, message: `${s.clientName} cancelled ${s.id}` });
          }
          if (!p.paymentReceiptUploaded && s.paymentReceiptUploaded) {
            pushDiff({ id: `DIFF-ASELL-RCP-${s.id}`, clientName: s.clientName, eventType: 'submitted', category: 'sell', refId: s.id, targetView: s.productId === 'aed' ? 'aed-purchase' : 'usdt-purchase', title: `📸 Receipt Uploaded (${s.id})`, message: `${s.clientName} uploaded receipt on ${s.id}` });
          }
        });
        incomingDts.forEach((d) => {
          const p = prevDts[d.id];
          if (!p) {
            pushDiff({ id: `DIFF-ADT-NEW-${d.id}`, clientName: d.clientName, eventType: 'submitted', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `🚚 New Domestic Transfer (${d.id})`, message: `${d.clientName}: ${d.fromCity} -> ${d.toCity}` });
            return;
          }
          if (!p.clientAgreed && d.clientAgreed) {
            pushDiff({ id: `DIFF-ADT-AGR-${d.id}`, clientName: d.clientName, eventType: 'accepted', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `✅ Client Accepted (${d.id})`, message: `${d.clientName} agreed to charges on ${d.id}` });
          }
          if (p.status !== 'Cancelled' && d.status === 'Cancelled') {
            pushDiff({ id: `DIFF-ADT-DEC-${d.id}`, clientName: d.clientName, eventType: 'declined', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `❌ Client Declined (${d.id})`, message: `${d.clientName} cancelled ${d.id}` });
          }
          if (!p.paymentReceiptUploaded && d.paymentReceiptUploaded) {
            pushDiff({ id: `DIFF-ADT-RCP-${d.id}`, clientName: d.clientName, eventType: 'submitted', category: 'domestic', refId: d.id, targetView: 'domestic-transfers', title: `📸 Receipt Uploaded (${d.id})`, message: `${d.clientName} uploaded receipt on ${d.id}` });
          }
        });
      }
    }

    // Update snapshots, slice by slice. Replacing a key the payload did not
    // carry would lose what the next comparison is measured against -- after
    // a chat-only refresh every order would look newly arrived, and the admin
    // would get a fresh "New BUY Order" alert for each one.
    const prevSnapshot = prevStateRef.current;
    prevStateRef.current = {
      buys: !hasBuys ? prevSnapshot.buys : Object.fromEntries(incomingBuys.map((b) => [b.id, { status: b.status, paymentConfirmedByAdmin: b.paymentConfirmedByAdmin, originToken: Boolean(b.originToken), adminNote: b.adminNote, charges: b.charges, clientAgreed: b.clientAgreed, paymentReceiptUploaded: b.paymentReceiptUploaded, scannerUploaded: b.scannerUploaded, convoLen: b.aedConversation?.length || 0 }])),
      sells: !hasSells ? prevSnapshot.sells : Object.fromEntries(incomingSells.map((s) => [s.id, { status: s.status, paymentConfirmedByAdmin: s.paymentConfirmedByAdmin, originToken: Boolean(s.originToken), adminNote: s.adminNote, charges: s.charges, clientAgreed: s.clientAgreed, paymentReceiptUploaded: s.paymentReceiptUploaded, convoLen: s.aedConversation?.length || 0 }])),
      dts: !hasDts ? prevSnapshot.dts : Object.fromEntries(incomingDts.map((d) => [d.id, { status: d.status, paymentConfirmedByAdmin: d.paymentConfirmedByAdmin, originToken: Boolean(d.originToken), charges: d.charges, clientAgreed: d.clientAgreed, paymentReceiptUploaded: d.paymentReceiptUploaded, convoLen: d.conversation?.length || 0 }])),
      chatCount: hasChat ? incomingChats.length : prevSnapshot.chatCount,
    };

    if (!isSameSession) {
      backendNotifs.forEach((n) => announcedNotifIdsRef.current.add(n.id));
    } else {
      const freshAlerts = [];
      backendNotifs.forEach((n) => {
        if (!announcedNotifIdsRef.current.has(n.id)) {
          announcedNotifIdsRef.current.add(n.id);
          if (n.unread) freshAlerts.push(n);
        }
      });
      if (freshAlerts.length === 0 && derivedNew.length > 0) {
        derivedNew.forEach((n) => freshAlerts.push(n));
      }
      if (freshAlerts.length > 0 && activeRole === 'client') {
        playNotificationSound('chime');
        const top = freshAlerts[0];
        const tType = top.eventType === 'declined' ? 'error' : top.eventType === 'accepted' || top.eventType === 'completed' ? 'success' : 'info';
        showToast(`${top.title}${top.message ? ` — ${top.message}` : ''}`, tType);
      }
    }

    bootstrapInitializedRef.current = true;
    bootstrapRoleRef.current = activeRole;

    // Rebuilt from the server's list, so it is only safe to touch when this
    // payload actually carried one. Every narrow refresh fetches the bell
    // alongside its slice for exactly this reason -- see refreshSlice below.
    if (hasNotifs) setNotifications((prev) => {
      const existingDiffs = prev.filter((x) => String(x.id).startsWith('DIFF-'));
      const seenKeys = new Set(backendNotifs.map((n) => `${n.refId}:${n.eventType}:${n.title}`));
      // Keep the copy already in state ahead of a freshly derived one. A
      // derived entry has a stable id, so re-deriving it produced a second
      // copy of the same thing, unread again -- the bell went back up after
      // the admin had read it, and the only way down was to open the same
      // notification once more from the Notifications page. Whether it has
      // been read is the one thing the old copy knows and the new one does
      // not, so the old copy wins.
      const byId = new Map();
      [...existingDiffs, ...derivedNew].forEach((d) => {
        if (!byId.has(d.id)) byId.set(d.id, d);
      });
      const uniqueDiffs = [...byId.values()].filter(
        (d) => !seenKeys.has(`${d.refId}:${d.eventType}:${d.title}`)
      );
      return [...backendNotifs, ...uniqueDiffs].slice(0, 100);
    });

    if (activeRole === 'client') {
      if (data.starredProductIds) setStarredProductIds(data.starredProductIds);
    } else if (activeRole === 'admin') {
      if (data.clients) setClients(data.clients);
      if (data.groups) setGroups(data.groups);
      if (data.tokens) setTokens(data.tokens);
      if (data.attendanceLogs) setAttendanceLogs(data.attendanceLogs);
      if (data.liveClients) setLiveClients(data.liveClients);
    }
  }, [showToast]);

  const refreshData = useCallback(
    async (activeRole, topics = null) => {
      if (activeRole !== 'client' && activeRole !== 'admin') return;
      try {
        // A narrow refresh when the server named slices we can fetch, and the
        // whole bootstrap otherwise -- including when it says "everything",
        // which is what any write without a narrower topic still reports.
        let data = topics ? await fetchSlices(activeRole, topics) : null;
        if (!data) {
          data =
            activeRole === 'client'
              ? await api.getClientBootstrap()
              : await api.getAdminBootstrap();
        }
        applyBootstrapPayload(data, activeRole);
      } catch (err) {
        if (err.status === 401) {
          // Say why. A client whose account has just been signed in on
          // another phone is put back on the login screen, and without
          // the server's reason that reads as the app breaking rather
          // than as the account being used somewhere else.
          if (/another device/i.test(err.message || '')) {
            showToast(`🔒 ${err.message}`, 'error');
          }
          clearAuthSession();
          setRole('');
          setClientUser(null);
          setAdminUser(null);
        }
      }
    },
    [applyBootstrapPayload, showToast]
  );

  useEffect(() => {
    const init = async () => {
      const token = getStoredToken();
      if (!token) {
        setBooting(false);
        return;
      }
      try {
        const me = await api.getMe();
        if (me.role === 'client') {
          setClientUser(me.client);
          setRole('client');
          if (me.client.firstLoginCompleted && !me.client.mustChangePassword) {
            if (isClientLockRequired()) {
              const wasLocked = localStorage.getItem(CLIENT_PIN_LOCKED_KEY) === '1';
              localStorage.setItem(CLIENT_PIN_LOCKED_KEY, '1');
              setMobileAppLocked(true);
              if (!wasLocked) {
                api
                  .clientPinLock(isMobileViewport ? 'Mobile App' : 'Web Portal', clientLockReason())
                  .catch(() => {});
              }
            } else {
              touchClientActivity();
              loadPortalData('client');
            }
          }
        } else if (me.role === 'admin') {
          setAdminUser(me.admin);
          setRole('admin');
          loadPortalData('admin');
        }
      } catch (err) {
        // Only a token the server actually rejected may end the session. A
        // network failure or a backend still waking up must NOT clear it: the
        // client would then have to type their username and password again,
        // and they should only ever do that after logging out themselves.
        if (err?.status === 401 || err?.status === 403) {
          // Same on a cold start: the phone that was displaced while it
          // sat in a pocket opens on the login screen, and this is the
          // only place the reason can reach the person holding it.
          if (/another device/i.test(err?.message || '')) {
            showToast(`🔒 ${err.message}`, 'error');
          }
          clearAuthSession();
        }
      } finally {
        setBooting(false);
      }
    };
    init();
  }, [refreshData]);

  // Live sync: poll while the tab is in the foreground, and refresh the moment the
  // user comes back to the app instead of making them wait for the next tick.
  const refreshNow = useCallback(() => {
    if (!roleRef.current || mobileAppLockedRef.current) return;
    refreshData(roleRef.current);
  }, [refreshData]);

  /**
   * Mark notifications as read: locally first, so the badge drops at once,
   * then on the server.
   *
   * `target` is null for every unread one, a single id, or an array of ids.
   * An empty array means "nothing matched", which must not be mistaken for
   * "clear everything".
   */
  const applyNotificationsRead = useCallback((target, apiFn) => {
    const isList = Array.isArray(target);
    if (isList && target.length === 0) return;
    const matches = (n) => (isList ? target.includes(n.id) : !target || n.id === target);

    setNotifications((prev) => prev.map((n) => (matches(n) ? { ...n, unread: false } : n)));

    apiFn(target)
      .then((res) => {
        if (!Array.isArray(res?.notifications)) return;
        setNotifications((prev) => {
          // Locally derived entries are not stored server-side, so carry them
          // across the refresh rather than letting the server reply drop them.
          const derived = prev
            .filter((x) => String(x.id).startsWith('DIFF-'))
            .map((x) => (matches(x) ? { ...x, unread: false } : x));
          return [...res.notifications, ...derived].slice(0, 100);
        });
      })
      .catch(() => {});
  }, []);

  // Live updates. The server holds a stream open and says the moment anything
  // changes, so an update reaches the screen in well under a second instead of
  // waiting out a polling tick. The slow interval below is only a safety net,
  // for a dropped stream or a deployment running more than one worker.
  useEffect(() => {
    if (!role) return undefined;
    let retryTimer = null;

    // topics is what the server said moved, or null for a full refresh. The
    // safety net below and the wake-up handlers pass nothing, so they stay a
    // full refresh -- which is what makes them a safety net.
    const pull = (topics = null) => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (document.visibilityState !== 'visible' || mobileAppLockedRef.current) return;
      if (busyRef.current !== 0) {
        // A write of our own is in flight. Re-check shortly so a change that
        // landed mid-write is not held back until the safety net fires.
        retryTimer = setTimeout(() => pull(topics), 1200);
        return;
      }
      refreshData(role, topics);
    };

    const unsubscribe = subscribeToChanges({ onChange: (topics) => pull(topics) });
    const safetyNet = setInterval(() => pull(null), 30000);

    return () => {
      unsubscribe();
      clearInterval(safetyNet);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [role, refreshData]);

  useEffect(() => {
    if (!role) return;
    const onWake = () => {
      if (document.visibilityState !== 'visible' || mobileAppLocked) return;
      refreshData(role);
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('online', onWake);
    return () => {
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [role, mobileAppLocked, refreshData]);

  // Section 3.3: Stay logged in; lock with 4-Digit PIN after 1 hour of inactivity
  useEffect(() => {
    const activeClient =
      role === 'client' && clientUser?.firstLoginCompleted && !clientUser?.mustChangePassword;
    if (!activeClient) return;

    let lastWrite = 0;
    const recordActivity = () => {
      if (mobileAppLocked) return;
      const now = Date.now();
      if (now - lastWrite >= 15000) {
        lastWrite = now;
        localStorage.setItem(CLIENT_LAST_ACTIVE_KEY, String(now));
      }
    };

    const checkTimeout = () => {
      if (!mobileAppLocked && isClientLockRequired()) {
        localStorage.setItem(CLIENT_PIN_LOCKED_KEY, '1');
        setMobileAppLocked(true);
        api
          .clientPinLock(isMobileViewport ? 'Mobile App' : 'Web Portal', clientLockReason())
          .catch(() => {});
      } else if (!mobileAppLocked && document.visibilityState === 'visible') {
        api.clientHeartbeat(isMobileViewport ? 'Mobile App' : 'Web Portal').catch(() => {});
      }
    };

    const events = ['mousedown', 'mousemove', 'keydown', 'touchstart', 'scroll', 'click'];
    events.forEach((ev) => window.addEventListener(ev, recordActivity, { passive: true }));
    window.addEventListener('focus', checkTimeout);
    document.addEventListener('visibilitychange', checkTimeout);
    const timer = setInterval(() => {
      if (!mobileAppLocked && isClientLockRequired()) {
        localStorage.setItem(CLIENT_PIN_LOCKED_KEY, '1');
        setMobileAppLocked(true);
        api
          .clientPinLock(isMobileViewport ? 'Mobile App' : 'Web Portal', clientLockReason())
          .catch(() => {});
      }
    }, 30000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, recordActivity));
      window.removeEventListener('focus', checkTimeout);
      document.removeEventListener('visibilitychange', checkTimeout);
      clearInterval(timer);
    };
  }, [role, clientUser, mobileAppLocked, isMobileViewport]);

  const handleLogout = async () => {
    const leavingRole = role;
    if (role === 'client' && getStoredToken()) {
      api.clientLogout().catch(() => {});
    }
    // Stop this device being notified about an account it can no longer
    // open. Done while the token is still here so the server forgets the
    // device too, and time-boxed so a slow service worker cannot hold up
    // signing out.
    try {
      await Promise.race([
        disablePush(leavingRole),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch (err) {
      // Signing out must never fail because of a notification.
    }
    clearAuthSession();
    localStorage.removeItem(CLIENT_LAST_ACTIVE_KEY);
    localStorage.removeItem(CLIENT_PIN_LOCKED_KEY);
    sessionStorage.removeItem(CLIENT_SESSION_UNLOCKED_KEY);
    sessionStorage.removeItem('sstt_client_view');
    setRole('');
    setClientUser(null);
    setAdminUser(null);
    setMobileAppLocked(false);
    setBuyOrders([]);
    setSellOrders([]);
    setDomesticTransfers([]);
    setChatMessages([]);
    setAttendanceLogs([]);
    setLiveClients([]);
    setNotifications([]);
    bootstrapInitializedRef.current = false;
    bootstrapRoleRef.current = '';
    announcedNotifIdsRef.current = new Set();
    showToast('Signed out securely.', 'info');
  };

  const handleClientLogin = async (payload) => {
    try {
      const source = isMobileViewport ? 'Mobile App' : 'Web Portal';
      const res = await api.clientLogin({ ...payload, source });
      setAuthSession(res.access_token, 'client');
      resumePush('client');
      setClientUser(res.client);
      setRole('client');
      if (res.client.firstLoginCompleted && !res.client.mustChangePassword) {
        localStorage.setItem(CLIENT_PIN_LOCKED_KEY, '1');
        setMobileAppLocked(true);
        showToast('🔐 Credentials verified! Enter your 4-Digit PIN to unlock and view the portal.', 'info');
      } else {
        touchClientActivity();
        setMobileAppLocked(false);
        showToast('🔐 First login verified! Please change your Password & 4-Digit PIN.', 'info');
      }
    } catch (err) {
      showToast(`❌ ${err.message}`, 'error');
    }
  };

  const handleClientPinLogin = async (pin) => {
    try {
      const source = isMobileViewport ? 'Mobile App' : 'Web Portal';
      const res = await api.clientPinLogin(pin, source);
      setAuthSession(res.access_token, 'client');
      resumePush('client');
      touchClientActivity();
      setMobileAppLocked(false);
      setClientUser(res.client);
      setRole('client');
      showToast(`✅ Welcome back, ${res.client.username}!`, 'success');
      if (res.client.firstLoginCompleted && !res.client.mustChangePassword) {
        loadPortalData('client');
      }
      return { ok: true };
    } catch (err) {
      if (err.status === 403 && err.message.toLowerCase().includes('first-time login')) {
        showToast('🔐 First-time login: enter your Username and Password along with your 4-Digit PIN.', 'info');
        return { requiresFirstLogin: true };
      }
      showToast(`❌ ${err.message}`, 'error');
      return { ok: false };
    }
  };

  const handleAdminLogin = async (payload) => {
    try {
      const res = await api.adminLogin(payload);
      setAuthSession(res.access_token, 'admin');
      setAdminUser(res.admin);
      setRole('admin');
      // Permission outlives a logout but the server row may not, so a device
      // that already agreed is quietly re-registered instead of being asked
      // again. Nothing is prompted here: resumePush returns at once unless
      // permission was granted previously.
      resumePush('admin');
      showToast('✅ Admin Panel unlocked.', 'success');
      loadPortalData('admin');
    } catch (err) {
      showToast(`❌ ${err.message}`, 'error');
    }
  };

  const handleCompleteFirstSetup = async (payload) => {
    try {
      await api.clientCompleteFirstSetup(payload);
      clearAuthSession();
      localStorage.removeItem(CLIENT_LAST_ACTIVE_KEY);
      localStorage.removeItem(CLIENT_PIN_LOCKED_KEY);
      sessionStorage.removeItem(CLIENT_SESSION_UNLOCKED_KEY);
      localStorage.removeItem('sstt_saved_password');
      sessionStorage.removeItem('sstt_client_view');
      setRole('');
      setClientUser(null);
      setMobileAppLocked(false);
      showToast('✅ Password & new 4-Digit PIN saved! Please sign in on the Login Page with your User ID & New Password.', 'success');
    } catch (err) {
      showToast(`❌ ${err.message}`, 'error');
    }
  };

  // Load the portal's data without making the person wait on the login
  // screen for it. Signing in used to await the whole bootstrap -- about a
  // second of work and two network round trips -- before the portal was
  // allowed to appear, so the button sat on "Signing In..." long after the
  // password had been accepted. The portal opens as soon as the credentials
  // are good; this fills it in behind the progress bar at the top, which
  // the busy counter already drives.
  const loadPortalData = async (activeRole) => {
    busyRef.current += 1;
    setBusyCount((c) => c + 1);
    try {
      await refreshData(activeRole);
    } finally {
      busyRef.current = Math.max(0, busyRef.current - 1);
      setBusyCount((c) => Math.max(0, c - 1));
    }
  };

  const wrapAction = async (fn, successMsg, updater) => {
    busyRef.current += 1;
    setBusyCount((c) => c + 1);
    try {
      const result = await fn();
      if (updater) {
        updater(result);
      } else {
        await refreshData(role);
      }
      if (successMsg) showToast(successMsg, 'success');
      return result ?? true;
    } catch (err) {
      showToast(`❌ ${err.message}`, 'error');
      return null;
    } finally {
      busyRef.current = Math.max(0, busyRef.current - 1);
      setBusyCount((c) => Math.max(0, c - 1));
    }
  };

  // Targeted state helpers so UI updates instantly on single mutation response
  const upsertById = (setter, item) => {
    if (!item) return;
    setter((prev) => {
      const exists = prev.some((x) => x.id === item.id);
      return exists ? prev.map((x) => (x.id === item.id ? item : x)) : [item, ...prev];
    });
  };

  const toastColors = {
    success: 'bg-emerald-950 border-emerald-400 text-emerald-100',
    error: 'bg-rose-950 border-rose-400 text-rose-100',
    warning: 'bg-amber-950 border-amber-400 text-amber-100',
    info: 'bg-navy-900 border-gold-400 text-gold-100',
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-navy-950 text-gold-300 flex flex-col items-center justify-center gap-3 text-sm font-bold">
        <BrandLogo />
        <span>Loading S$TT Portal...</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col relative">
      {busyCount > 0 && (
        <div className="fixed top-0 left-0 right-0 h-1 z-50 bg-navy-900 overflow-hidden pointer-events-none">
          <div className="h-full w-1/2 gold-gradient animate-pulse" />
        </div>
      )}

      {!role || (role === 'client' && (!clientUser?.firstLoginCompleted || clientUser?.mustChangePassword)) ? (
        <AuthGate
          onClientLogin={handleClientLogin}
          onClientPinLogin={handleClientPinLogin}
          onAdminLogin={handleAdminLogin}
          firstSetupClient={
            role === 'client' && (!clientUser?.firstLoginCompleted || clientUser?.mustChangePassword)
              ? clientUser
              : null
          }
          onCompleteFirstSetup={handleCompleteFirstSetup}
          onLogout={handleLogout}
          onOpenAppDownload={handleInstallApp}
          showToast={showToast}
        />
      ) : role === 'client' && clientUser ? (
        <ClientPortal
          isMobile={isMobileViewport}
          client={clientUser}
          platformStatus={platformStatus}
          onRefreshNow={refreshNow}
          products={products}
          flyers={flyers}
          faqs={faqs}
          starredProductIds={starredProductIds}
          buyOrders={buyOrders}
          sellOrders={sellOrders}
          domesticTransfers={domesticTransfers}
          chatMessages={chatMessages}
          rateHistory={rateHistory}
          notifications={notifications}
          onMarkNotificationsRead={(target = null) =>
            applyNotificationsRead(target, api.markClientNotificationsRead)
          }
          mobileAppLocked={mobileAppLocked}
          onUnlockMobilePin={async (pin) => {
            try {
              const source = isMobileViewport ? 'Mobile App' : 'Web Portal';
              await api.clientPinUnlock(pin, source);
              touchClientActivity();
              setMobileAppLocked(false);
              showToast(`✅ Welcome back, ${clientUser.username}! Unlocked via 4-Digit PIN.`, 'success');
              loadPortalData('client');
            } catch (err) {
              showToast(`❌ ${err.message}`, 'error');
              if (err.status === 401) {
                handleLogout();
              }
            }
          }}
          onReopenMobileLock={() => {
            localStorage.setItem(CLIENT_PIN_LOCKED_KEY, '1');
            setMobileAppLocked(true);
            api.clientPinLock(isMobileViewport ? 'Mobile App' : 'Web Portal', 'Manual Lock').catch(() => {});
            showToast('🔒 Screen Locked — Enter 4-Digit PIN to unlock.', 'info');
          }}
          onOpenAppDownload={handleInstallApp}
          onToggleStar={async (productId) => {
            const isStarred = starredProductIds.includes(productId);
            await wrapAction(
              () => (isStarred ? api.removeStarred(productId) : api.addStarred(productId)),
              isStarred
                ? '☆ Star removed. Product unpinned from center screen.'
                : '★ Product starred! Its rates will stay visible in the center screen until you remove the star or sign out.',
              (res) => setStarredProductIds(res.starredProductIds || [])
            );
          }}
          onCreateBuyOrder={async (payload) => {
            const res = await wrapAction(
              () => api.createBuyOrder(payload),
              payload.product_id === 'aed'
                ? '🔔 AED Buy request sent to Admin! Admin will confirm your India payment city (Ex-Delhi).'
                : '🔔 New Sale order created & notified to Admin Panel!',
              (r) => upsertById(setBuyOrders, r.order)
            );
            return res?.order || null;
          }}
          onUploadBuyReceipt={(orderId, file) =>
            wrapAction(
              () => api.uploadBuyReceipt(orderId, file),
              '⏳ Token receipt uploaded! Please wait for Admin to confirm your payment, so please be patient.',
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onUploadBuyScanner={(orderId, file, walletAddr, embeddedAddr) =>
            wrapAction(
              () => api.uploadBuyScanner(orderId, file, walletAddr, embeddedAddr),
              '✅ Scanner details sent to Admin! Goods will be delivered in maximum time of 30 minutes.',
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onSubmitAedCity={(orderId, city, note) =>
            wrapAction(
              () => api.submitAedBuyCity(orderId, { india_payment_city: city, client_city_note: note }),
              `📍 India payment city (${city}) sent to Admin!`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onReplyAedBuy={(orderId, text, stage = '') =>
            wrapAction(
              () => api.replyAedBuy(orderId, text, stage),
              '💬 Reply sent to Admin!',
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onAgreeAedBuy={(orderId) =>
            wrapAction(
              () => api.agreeAedBuy(orderId),
              '✅ Agreed! Admin can now issue your 7-field token.',
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onSubmitAedBuyDestToken={(orderId, token) =>
            wrapAction(
              () => api.submitAedBuyDestinationToken(orderId, token),
              '✅ Receiving Token sent to Admin!',
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onCancelBuyOrder={(orderId) =>
            wrapAction(
              () => api.cancelBuyOrder(orderId),
              `↩ Purchase ${orderId} cancelled & notified to Admin.`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onCancelSellOrder={(sellId) =>
            wrapAction(
              () => api.cancelSellOrder(sellId),
              `❌ Sell order ${sellId} declined/cancelled & notified to Admin.`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onDeleteBuyOrder={(orderId) =>
            wrapAction(
              () => api.deleteBuyOrder(orderId),
              `🗑️ Purchase ${orderId} removed from your list.`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onDeleteSellOrder={(sellId) =>
            wrapAction(
              () => api.deleteSellOrder(sellId),
              `🗑️ Sale ${sellId} removed from your list.`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onCreateSellOrder={(payload) =>
            wrapAction(
              () => api.createSellOrder(payload),
              '🔔 AED Sell request sent to Admin!',
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onReplySellOrder={(sellId, text, stage = '') =>
            wrapAction(
              () => api.replySellOrder(sellId, text, stage),
              '💬 Reply sent to Admin!',
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onConfirmSellBankDetails={(sellId) =>
            wrapAction(
              () => api.confirmSellBankDetails(sellId),
              '✅ Bank account confirmed! Admin will transfer the payment.',
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onAgreeSellOrder={(sellId) =>
            wrapAction(
              () => api.agreeSellOrder(sellId),
              '✅ Agreed! Admin can now issue your 7-field token.',
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onUploadSellReceipt={(sellId, file) =>
            wrapAction(
              () => api.uploadSellReceipt(sellId, file),
              '📸 Paid token image uploaded & sent to Admin!',
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onSubmitSellDestToken={(sellId, token) =>
            wrapAction(
              () => api.submitSellDestinationToken(sellId, token),
              '✅ Receiving Token sent to Admin!',
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onCreateDomesticTransfer={(payload) =>
            wrapAction(
              () => api.createDomesticTransfer(payload),
              `🚚 Domestic Transfer request (${payload.from_city} → ${payload.to_city}) sent to Admin!`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onAgreeDomesticTransfer={(dtId) =>
            wrapAction(
              () => api.agreeDomesticTransfer(dtId),
              '✅ Agreed! Admin has been notified to issue your Origin City Payment Token.',
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onReplyDomesticTransfer={(dtId, text, stage = '') =>
            wrapAction(
              () => api.replyDomesticTransfer(dtId, text, stage),
              '💬 Message sent to Admin!',
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onCancelDomesticTransfer={(dtId) =>
            wrapAction(
              () => api.cancelDomesticTransfer(dtId),
              `❌ Domestic transfer ${dtId} declined/cancelled & notified to Admin.`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onDeleteDomesticTransfer={(dtId) =>
            wrapAction(
              () => api.deleteDomesticTransfer(dtId),
              `🗑️ Transfer ${dtId} removed from your list.`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onUploadDomesticReceipt={(dtId, file) =>
            wrapAction(
              () => api.uploadDomesticReceipt(dtId, file),
              '📸 Paid token image uploaded & sent to Admin!',
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onSubmitDomesticDestToken={(dtId, token) =>
            wrapAction(
              () => api.submitDomesticDestinationToken(dtId, token),
              '✅ Destination City Receiver Token sent to Admin!',
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onUpdateProfile={(payload) =>
            wrapAction(
              () => api.updateClientProfile(payload),
              '✅ Profile & security settings updated!',
              (r) => {
                if (r?.client) setClientUser(r.client);
              }
            )
          }
          onChangePin={(current_pin, new_pin) =>
            wrapAction(
              () => api.clientChangePin({ current_pin, new_pin }),
              '✅ 4-Digit PIN updated successfully!',
              () => {}
            )
          }
          onPostChat={(text, source) =>
            wrapAction(
              () => api.postClientChat(text, source),
              null,
              (r) => setChatMessages(r.messages || [])
            )
          }
          onOpenChat={() =>
            api.getClientChat().then((r) => setChatMessages(r.messages || [])).catch(() => {})
          }
          onLogout={handleLogout}
          onOpenTokenModal={setTokenModal}
          onOpenPhotoModal={setPhotoModal}
          onPreviewImageUpload={(label, file, onConfirm) => setStagedImageModal({ label, file, onConfirm })}
          showToast={showToast}
        />
      ) : (
        <AdminPanel
          platformStatus={platformStatus}
          onRefreshNow={refreshNow}
          products={products}
          buyOrders={buyOrders}
          sellOrders={sellOrders}
          domesticTransfers={domesticTransfers}
          clients={clients}
          groups={groups}
          tokens={tokens}
          flyers={flyers}
          chatMessages={chatMessages}
          attendanceLogs={attendanceLogs}
          liveClients={liveClients}
          rateHistory={rateHistory}
          notifications={notifications}
          onMarkNotificationsRead={(target = null) =>
            applyNotificationsRead(target, api.adminMarkNotificationsRead)
          }
          onToggleTradingPause={() =>
            wrapAction(
              () => api.toggleTradingPause(),
              null,
              (r) => {
                setPlatformStatus(r);
                showToast(
                  r.tradingPaused
                    ? '⏸ Trading STOPPED. Business hours are unchanged — tomorrow opens as usual.'
                    : '▶ Trading RESTARTED for the current business hours.',
                  r.tradingPaused ? 'warning' : 'success'
                );
              }
            )
          }
          onToggleAfterHoursOverride={() =>
            wrapAction(
              () => api.toggleAfterHoursOverride(),
              null,
              (r) => {
                setPlatformStatus(r);
                showToast(
                  r.adminAfterHoursOverride
                    ? '🚀 After-hours trading is ON — the desk is open outside business hours.'
                    : '🌙 After-hours trading is OFF — back to the normal schedule.',
                  'success'
                );
              }
            )
          }
          onUpdateBusinessHours={(payload) =>
            wrapAction(
              () => api.updateBusinessHours(payload),
              '✅ Business Hours updated & saved!',
              (r) => setPlatformStatus(r)
            )
          }
          onUpdatePolicies={(payload) =>
            wrapAction(
              () => api.updatePolicies(payload),
              '✅ Terms & Wallet Safety Measures saved!',
              (r) => setPlatformStatus(r)
            )
          }
          onUpdateProductRates={(id, base_buy_rate, base_sell_rate) =>
            wrapAction(
              () => api.updateProductRates(id, { base_buy_rate, base_sell_rate }),
              '🤖 Live rates updated! All robot slabs recalculated automatically.',
              (r) => {
                upsertById(setProducts, r.product);
                if (r.rateHistory) setRateHistory(r.rateHistory);
              }
            )
          }
          onToggleProductSuspend={(id, field, extra = {}) =>
            wrapAction(
              () => api.toggleProductSuspend(id, field, extra),
              '✅ Product rate/stock status updated.',
              (r) => upsertById(setProducts, r.product)
            )
          }
          onSaveEditedProduct={(id, draft) =>
            wrapAction(
              () =>
                api.editProduct(id, {
                  name: draft.name,
                  base_buy_rate: Number(draft.baseBuyRate),
                  base_sell_rate: Number(draft.baseSellRate),
                  is_live: Boolean(draft.isLive),
                  disclaimer: draft.disclaimer ?? '',
                  sell_note: draft.sellNote ?? '',
                  buy_slabs: draft.buySlabs.map((s) => ({
                    id: s.id,
                    label: s.label,
                    min_qty: s.min || 1,
                    max_qty: s.max || 999999999,
                    range_text: s.rangeText,
                    offset_value: Number(s.offset) || 0,
                  })),
                  sell_slabs: draft.sellSlabs.map((s) => ({
                    id: s.id,
                    label: s.label,
                    min_qty: s.min || 1,
                    max_qty: s.max || 999999999,
                    range_text: s.rangeText,
                    offset_value: Number(s.offset) || 0,
                  })),
                }),
              '✅ Saved slabs & robot rules!',
              (r) => {
                upsertById(setProducts, r.product);
                if (r.rateHistory) setRateHistory(r.rateHistory);
              }
            )
          }
          onCreateProduct={(payload) =>
            wrapAction(
              () => api.createProduct(payload),
              `🚀 Product "${payload.name}" created & set Live!`,
              (r) => setProducts((prev) => [...prev, r.product])
            )
          }
          onDismissBuyAlerts={() =>
            wrapAction(
              () => api.dismissBuyAlerts(),
              null,
              () => setBuyOrders((prev) => prev.map((o) => ({ ...o, unreadByAdmin: false })))
            )
          }
          onConfirmBuyPayment={(id) =>
            wrapAction(
              () => api.confirmBuyPayment(id),
              `✔ Token payment confirmed for ${id}!`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onCompleteBuyOrder={(id, file) =>
            wrapAction(
              () => api.completeBuyOrder(id, file),
              `🎉 Delivery screenshot uploaded! Order ${id} moved to Completed Sale.`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onCancelBuyOrder={(id) =>
            wrapAction(
              () => api.adminCancelBuyOrder(id),
              `★ Order ${id} cancelled. Unused token returned to Open Token pool with Star (★) badge!`,
              (r) => {
                upsertById(setBuyOrders, r.order);
                api.adminListTokens().then((t) => setTokens(t.tokens || [])).catch(() => {});
              }
            )
          }
          onReplyBuyOrder={(id, payload) =>
            wrapAction(
              () => api.adminReplyBuyOrder(id, payload),
              `✅ Notice / Reply sent for ${id}!`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onMarkBuyRead={(id) =>
            api
              .adminMarkBuyRead(id)
              .then((r) => {
                if (r?.order) upsertById(setBuyOrders, r.order);
              })
              .catch(() => {})
          }
          onIssueBuyToken={(id, tok) =>
            wrapAction(
              () => api.adminIssueBuyToken(id, tok),
              `🎫 7-Field Token sent to Client for ${id}!`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onUpdateBuyDestToken={(id, tok) =>
            wrapAction(
              () => api.adminUpdateBuyDestToken(id, tok),
              `✅ Updated token details sent to Client for ${id}!`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onReplySellOrder={(id, payload) =>
            wrapAction(
              () => api.adminReplySellOrder(id, payload),
              `✅ Notice / Reply sent for ${id}!`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onMarkSellRead={(id) =>
            api
              .adminMarkSellRead(id)
              .then((r) => {
                if (r?.order) upsertById(setSellOrders, r.order);
              })
              .catch(() => {})
          }
          onIssueSellToken={(id, tok) =>
            wrapAction(
              () => api.adminIssueSellToken(id, tok),
              `🎫 7-Field Token sent to Client for ${id}!`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onUpdateSellDestToken={(id, tok) =>
            wrapAction(
              () => api.adminUpdateSellDestToken(id, tok),
              `✅ Updated token details sent to Client for ${id}!`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onSendSellBankDetails={(id) =>
            wrapAction(
              () => api.adminSendSellBankDetails(id),
              '🏦 Bank details sent to client for confirmation!',
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onConfirmSellReceipt={(id) =>
            wrapAction(
              () => api.adminConfirmSellReceipt(id),
              `✔ Token image payment confirmed for ${id}!`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onCompleteSellOrder={(id, file) =>
            wrapAction(
              () => api.adminCompleteSellOrder(id, file),
              `🎉 ${id} moved to Completed Purchase!`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onCancelSellOrder={(id) =>
            wrapAction(
              () => api.adminCancelSellOrder(id),
              `❌ Sell request ${id} declined/cancelled & notified to client!`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onReplyDomesticTransfer={(id, payload) =>
            wrapAction(
              () => api.adminReplyDomesticTransfer(id, payload),
              `✅ Quote & charges sent for ${id}!`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onMarkDomesticRead={(id) =>
            api
              .adminMarkDomesticRead(id)
              .then((r) => {
                if (r?.transfer) upsertById(setDomesticTransfers, r.transfer);
              })
              .catch(() => {})
          }
          onChatDomesticTransfer={(id, text, stage = '') =>
            wrapAction(
              () => api.adminChatDomesticTransfer(id, text, stage),
              '💬 Reply sent to client!',
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onIssueDomesticToken={(id, tok) =>
            wrapAction(
              () => api.adminIssueDomesticToken(id, tok),
              `🎫 Origin Token sent to Client for ${id}!`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onUpdateDomesticDestToken={(id, tok) =>
            wrapAction(
              () => api.adminUpdateDomesticDestToken(id, tok),
              `✅ Updated receiver token sent to Client for ${id}!`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onConfirmDomesticReceipt={(id) =>
            wrapAction(
              () => api.adminConfirmDomesticReceipt(id),
              `✔ Origin payment confirmed for ${id}!`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onCompleteDomesticTransfer={(id, file) =>
            wrapAction(
              () => api.adminCompleteDomesticTransfer(id, file),
              `🎉 Domestic Transfer ${id} completed!`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onCancelDomesticTransfer={(id) =>
            wrapAction(
              () => api.adminCancelDomesticTransfer(id),
              `❌ Domestic Transfer ${id} declined/cancelled & notified to client!`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onCreateClient={(payload) =>
            wrapAction(
              () => api.adminCreateClient(payload),
              `✅ Client "${payload.username}" created with 4-Digit PIN!`,
              (r) => setClients((prev) => [...prev, r.client])
            )
          }
          onUpdateClient={(code, payload) =>
            wrapAction(
              () => api.adminUpdateClient(code, payload),
              '✅ Client details updated!',
              (r) => upsertById(setClients, r.client)
            )
          }
          onToggleClientLock={(code) =>
            wrapAction(
              () => api.adminToggleClientLock(code),
              '🔒 Client lock status updated.',
              (r) => upsertById(setClients, r.client)
            )
          }
          onChangeClientPassword={(code, password) =>
            wrapAction(
              () => api.adminChangeClientPassword(code, password),
              '✅ Client password updated!',
              (r) => upsertById(setClients, r.client)
            )
          }
          onResetClientPin={(code, pin) =>
            wrapAction(
              () => api.adminResetClientPin(code, pin),
              '✅ Client 4-Digit PIN reset!',
              (r) => upsertById(setClients, r.client)
            )
          }
          onCreateGroup={(payload) =>
            wrapAction(
              () => api.adminCreateGroup(payload),
              `✅ Group "${payload.name}" created!`,
              (r) => setGroups((prev) => [...prev, r.group])
            )
          }
          onCreateToken={(payload) =>
            wrapAction(
              () => api.adminCreateToken(payload),
              `🎫 Token ${payload.serial_number} saved & routed to Open Token Pool!`,
              (r) => setTokens((prev) => [...prev, r.token])
            )
          }
          onUpdateToken={(id, payload) =>
            wrapAction(
              () => api.adminUpdateToken(id, payload),
              '✅ Token updated!',
              (r) => upsertById(setTokens, r.token)
            )
          }
          onMarkTokenUsed={(id) =>
            wrapAction(
              () => api.adminMarkTokenUsed(id),
              '✅ Token marked Used by Admin & moved to Used History.',
              (r) => upsertById(setTokens, r.token)
            )
          }
          onRestoreToken={(id) =>
            wrapAction(
              () => api.adminRestoreToken(id),
              '↩ Token sent back to Saved Tokens (Open Pool).',
              (r) => upsertById(setTokens, r.token)
            )
          }
          onCreateFlyer={(payload) =>
            wrapAction(
              () => api.adminCreateFlyer(payload),
              '📢 Notice Flyer published!',
              (r) => setFlyers((prev) => [r.flyer, ...prev])
            )
          }
          onToggleFlyer={(id) =>
            wrapAction(
              () => api.adminToggleFlyer(id),
              '✅ Notice Flyer status updated.',
              (r) => upsertById(setFlyers, r.flyer)
            )
          }
          onClearFlyers={() =>
            wrapAction(
              () => api.adminClearFlyers(),
              '🗑️ All Notice Flyers cleared.',
              () => setFlyers([])
            )
          }
          onDeleteFlyer={(id) =>
            wrapAction(
              () => api.adminDeleteFlyer(id),
              '🗑️ Notice Flyer removed.',
              () => setFlyers((prev) => prev.filter((f) => f.id !== id))
            )
          }
          faqs={faqs}
          onCreateFaq={(payload) =>
            wrapAction(
              () => api.adminCreateFaq(payload),
              '❓ FAQ added and published to the Client Portal.',
              (r) => setFaqs((prev) => [...prev, r.faq])
            )
          }
          onUpdateFaq={(id, payload) =>
            wrapAction(
              () => api.adminUpdateFaq(id, payload),
              '💾 FAQ updated.',
              (r) => upsertById(setFaqs, r.faq)
            )
          }
          onToggleFaq={(id) =>
            wrapAction(
              () => api.adminToggleFaq(id),
              '✅ FAQ visibility updated.',
              (r) => upsertById(setFaqs, r.faq)
            )
          }
          onDeleteFaq={(id) =>
            wrapAction(
              () => api.adminDeleteFaq(id),
              '🗑️ FAQ removed.',
              () => setFaqs((prev) => prev.filter((f) => f.id !== id))
            )
          }
          onReplyChat={(clientCode, text) =>
            wrapAction(
              () => api.adminReplyChat(clientCode, text),
              '✅ Admin reply sent!',
              (r) => setChatMessages(r.messages || [])
            )
          }
          onMarkChatRead={(clientCode) =>
            wrapAction(
              () => api.adminMarkChatRead(clientCode),
              null,
              () =>
                setChatMessages((prev) =>
                  prev.map((m) => (m.clientId === clientCode ? { ...m, unreadByAdmin: false } : m))
                )
            )
          }
          onMarkAttendanceRead={() =>
            wrapAction(
              () => api.adminMarkAttendanceRead(),
              null,
              () =>
                setAttendanceLogs((prev) =>
                  prev.map((a) => ({ ...a, unreadByAdmin: false }))
                )
            )
          }
          onOpenTokenModal={setTokenModal}
          onOpenPhotoModal={setPhotoModal}
          onPreviewImageUpload={(label, file, onConfirm) => setStagedImageModal({ label, file, onConfirm })}
          onLogout={handleLogout}
          showToast={showToast}
        />
      )}

      {/* Toast Container */}
      <div className="fixed bottom-5 left-5 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-4 py-3 rounded-xl border shadow-xl text-xs font-medium transition-all duration-300 ${
              toastColors[t.type] || toastColors.info
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>

      <SevenFieldTokenModal modal={tokenModal} onClose={() => setTokenModal(null)} showToast={showToast} />
      <PhotoViewerModal modal={photoModal} onClose={() => setPhotoModal(null)} showToast={showToast} />
      <ImageReviewModal modal={stagedImageModal} onClose={() => setStagedImageModal(null)} showToast={showToast} />
      <MobileAppDownloadModal
        open={appDownloadOpen}
        onClose={() => setAppDownloadOpen(false)}
        deferredPrompt={deferredInstallPrompt}
        onClearPrompt={() => setDeferredInstallPrompt(null)}
        showToast={showToast}
      />
    </div>
  );
}
