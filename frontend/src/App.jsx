import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, clearAuthSession, getStoredToken, setAuthSession } from './api';
import { AdminPanel } from './components/AdminPanel';
import { AuthGate } from './components/AuthGate';
import { BrandLogo } from './components/BrandLogo';
import { ClientPortal } from './components/ClientPortal';
import { PhotoViewerModal, SevenFieldTokenModal } from './components/Modals';

const CLIENT_LAST_ACTIVE_KEY = 'sstt_client_last_activity';
const CLIENT_PIN_LOCKED_KEY = 'sstt_client_pin_locked';
const INACTIVITY_LOCK_MS = 60 * 60 * 1000; // 1 hour

const touchClientActivity = () => {
  localStorage.setItem(CLIENT_LAST_ACTIVE_KEY, String(Date.now()));
  localStorage.removeItem(CLIENT_PIN_LOCKED_KEY);
};

const isClientInactivityExpired = () => {
  if (localStorage.getItem(CLIENT_PIN_LOCKED_KEY) === '1') return true;
  const raw = Number(localStorage.getItem(CLIENT_LAST_ACTIVE_KEY) || 0);
  return raw > 0 && Date.now() - raw >= INACTIVITY_LOCK_MS;
};

export default function App() {
  const [booting, setBooting] = useState(true);
  const [role, setRole] = useState(''); // '' | 'client' | 'admin'
  const [clientUser, setClientUser] = useState(null);
  const [adminUser, setAdminUser] = useState(null);
  const [mobileAppLocked, setMobileAppLocked] = useState(false);
  const [busyCount, setBusyCount] = useState(0);
  const busyRef = useRef(0);

  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 || window.location.pathname === '/mobile' : false
  );

  // Shared live state from backend
  const [platformStatus, setPlatformStatus] = useState({
    isWorkingHours: true,
    adminAfterHoursOverride: false,
    systemOffline: false,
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

  // Modals & Toasts
  const [toasts, setToasts] = useState([]);
  const [tokenModal, setTokenModal] = useState(null);
  const [photoModal, setPhotoModal] = useState(null);

  const showToast = useCallback((message, type = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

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
    if (data.buyOrders) setBuyOrders(data.buyOrders);
    if (data.sellOrders) setSellOrders(data.sellOrders);
    if (data.domesticTransfers) setDomesticTransfers(data.domesticTransfers);
    if (data.chatMessages) setChatMessages(data.chatMessages);
    if (data.rateHistory) setRateHistory(data.rateHistory);

    if (activeRole === 'client') {
      if (data.starredProductIds) setStarredProductIds(data.starredProductIds);
    } else if (activeRole === 'admin') {
      if (data.clients) setClients(data.clients);
      if (data.groups) setGroups(data.groups);
      if (data.tokens) setTokens(data.tokens);
      if (data.attendanceLogs) setAttendanceLogs(data.attendanceLogs);
      if (data.liveClients) setLiveClients(data.liveClients);
    }
  }, []);

  const refreshData = useCallback(
    async (activeRole) => {
      try {
        if (activeRole === 'client') {
          const data = await api.getClientBootstrap();
          applyBootstrapPayload(data, 'client');
        } else if (activeRole === 'admin') {
          const data = await api.getAdminBootstrap();
          applyBootstrapPayload(data, 'admin');
        }
      } catch (err) {
        if (err.status === 401) {
          clearAuthSession();
          setRole('');
          setClientUser(null);
          setAdminUser(null);
        }
      }
    },
    [applyBootstrapPayload]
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
            if (isClientInactivityExpired()) {
              localStorage.setItem(CLIENT_PIN_LOCKED_KEY, '1');
              setMobileAppLocked(true);
            } else {
              touchClientActivity();
              await refreshData('client');
            }
          }
        } else if (me.role === 'admin') {
          setAdminUser(me.admin);
          await refreshData('admin');
          setRole('admin');
        }
      } catch {
        clearAuthSession();
      } finally {
        setBooting(false);
      }
    };
    init();
  }, [refreshData]);

  useEffect(() => {
    if (!role) return;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible' && busyRef.current === 0 && !mobileAppLocked) {
        refreshData(role);
      }
    }, 15000);
    return () => clearInterval(interval);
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
      if (!mobileAppLocked && isClientInactivityExpired()) {
        localStorage.setItem(CLIENT_PIN_LOCKED_KEY, '1');
        setMobileAppLocked(true);
      } else if (!mobileAppLocked && document.visibilityState === 'visible') {
        api.clientHeartbeat(isMobileViewport ? 'Mobile App' : 'Web Portal').catch(() => {});
      }
    };

    const events = ['mousedown', 'mousemove', 'keydown', 'touchstart', 'scroll', 'click'];
    events.forEach((ev) => window.addEventListener(ev, recordActivity, { passive: true }));
    window.addEventListener('focus', checkTimeout);
    document.addEventListener('visibilitychange', checkTimeout);
    const timer = setInterval(() => {
      if (!mobileAppLocked && isClientInactivityExpired()) {
        localStorage.setItem(CLIENT_PIN_LOCKED_KEY, '1');
        setMobileAppLocked(true);
      }
    }, 30000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, recordActivity));
      window.removeEventListener('focus', checkTimeout);
      document.removeEventListener('visibilitychange', checkTimeout);
      clearInterval(timer);
    };
  }, [role, clientUser, mobileAppLocked, isMobileViewport]);

  const handleLogout = () => {
    if (role === 'client' && getStoredToken()) {
      api.clientLogout().catch(() => {});
    }
    clearAuthSession();
    localStorage.removeItem(CLIENT_LAST_ACTIVE_KEY);
    localStorage.removeItem(CLIENT_PIN_LOCKED_KEY);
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
    showToast('Signed out securely.', 'info');
  };

  const handleClientLogin = async (payload) => {
    try {
      const source = isMobileViewport ? 'Mobile App' : 'Web Portal';
      const res = await api.clientLogin({ ...payload, source });
      setAuthSession(res.access_token, 'client');
      touchClientActivity();
      setMobileAppLocked(false);
      setClientUser(res.client);
      setRole('client');
      if (res.client.firstLoginCompleted && !res.client.mustChangePassword) {
        await refreshData('client');
        showToast(`✅ Welcome, ${res.client.username}!`, 'success');
      } else {
        showToast('🔐 Verified! Please reset your Password & 4-Digit PIN.', 'info');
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
      touchClientActivity();
      setMobileAppLocked(false);
      setClientUser(res.client);
      if (res.client.firstLoginCompleted && !res.client.mustChangePassword) {
        await refreshData('client');
      }
      setRole('client');
      showToast(`✅ Welcome back, ${res.client.username}!`, 'success');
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
      await refreshData('admin');
      setRole('admin');
      showToast('✅ Admin Panel unlocked.', 'success');
    } catch (err) {
      showToast(`❌ ${err.message}`, 'error');
    }
  };

  const handleCompleteFirstSetup = async (payload) => {
    try {
      const res = await api.clientCompleteFirstSetup(payload);
      touchClientActivity();
      setMobileAppLocked(false);
      setClientUser(res.client);
      await refreshData('client');
      showToast('✅ Password & new 4-Digit PIN saved! You will stay logged in (1-hr inactivity PIN lock active).', 'success');
    } catch (err) {
      showToast(`❌ ${err.message}`, 'error');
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
          showToast={showToast}
        />
      ) : role === 'client' && clientUser ? (
        <ClientPortal
          isMobile={isMobileViewport}
          client={clientUser}
          platformStatus={platformStatus}
          products={products}
          flyers={flyers}
          starredProductIds={starredProductIds}
          buyOrders={buyOrders}
          sellOrders={sellOrders}
          domesticTransfers={domesticTransfers}
          chatMessages={chatMessages}
          rateHistory={rateHistory}
          mobileAppLocked={mobileAppLocked}
          onUnlockMobilePin={async (pin) => {
            try {
              const source = isMobileViewport ? 'Mobile App' : 'Web Portal';
              await api.clientPinUnlock(pin, source);
              touchClientActivity();
              setMobileAppLocked(false);
              await refreshData('client');
              showToast(`✅ Welcome back, ${clientUser.username}! Unlocked via 4-Digit PIN.`, 'success');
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
            showToast('🔒 Session locked — Enter 4-Digit PIN to unlock.', 'info');
          }}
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
              '✅ Scanner uploaded & wallet address verified! Goods will be successfully delivered in maximum time of 30 minutes.',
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
          onReplyAedBuy={(orderId, text) =>
            wrapAction(
              () => api.replyAedBuy(orderId, text),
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
              `↩ Purchase ${orderId} cancelled! Popped-up token returned to Saved Token pool.`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onCreateSellOrder={(payload) =>
            wrapAction(
              () => api.createSellOrder(payload),
              '🔔 AED Sell request sent to Admin!',
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onReplySellOrder={(sellId, text) =>
            wrapAction(
              () => api.replySellOrder(sellId, text),
              '💬 Reply sent to Admin!',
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
          onReplyDomesticTransfer={(dtId, text) =>
            wrapAction(
              () => api.replyDomesticTransfer(dtId, text),
              '💬 Message sent to Admin!',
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
          showToast={showToast}
        />
      ) : (
        <AdminPanel
          platformStatus={platformStatus}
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
          onToggleAfterHoursOverride={() =>
            wrapAction(
              () => api.toggleAfterHoursOverride(),
              '✅ Updated Website Go Live status.',
              (r) => setPlatformStatus(r)
            )
          }
          onToggleSystemOffline={() =>
            wrapAction(
              () => api.toggleSystemOffline(),
              '✅ Updated System Offline status.',
              (r) => setPlatformStatus(r)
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
              () => api.cancelBuyOrder(id),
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
              `🎫 7-Field Token issued for ${id}!`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onUploadBuyReceivedPhoto={(id, file) =>
            wrapAction(
              () => api.adminUploadBuyReceivedPhoto(id, file),
              `🖼️ Token image uploaded for ${id}!`,
              (r) => upsertById(setBuyOrders, r.order)
            )
          }
          onIntimateBuyOffice={(id) =>
            wrapAction(
              () => api.adminIntimateBuyOffice(id),
              `📞 Counter office intimated for ${id}!`,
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
              `🎫 7-Field Token issued for ${id}!`,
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
          onUploadSellReceivedPhoto={(id, file) =>
            wrapAction(
              () => api.adminUploadSellReceivedPhoto(id, file),
              `🖼️ Token image uploaded for ${id}!`,
              (r) => upsertById(setSellOrders, r.order)
            )
          }
          onIntimateSellOffice={(id) =>
            wrapAction(
              () => api.adminIntimateSellOffice(id),
              `📞 Counter office intimated for ${id}!`,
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
          onChatDomesticTransfer={(id, text) =>
            wrapAction(
              () => api.adminChatDomesticTransfer(id, text),
              '💬 Reply sent to client!',
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onIssueDomesticToken={(id, tok) =>
            wrapAction(
              () => api.adminIssueDomesticToken(id, tok),
              `🎫 Origin Token issued for ${id}!`,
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
          onUploadDomesticReceivedPhoto={(id, file) =>
            wrapAction(
              () => api.adminUploadDomesticReceivedPhoto(id, file),
              `🖼️ Token image uploaded for ${id}!`,
              (r) => upsertById(setDomesticTransfers, r.transfer)
            )
          }
          onIntimateDomesticOffice={(id) =>
            wrapAction(
              () => api.adminIntimateDomesticOffice(id),
              `📞 Destination office intimated for ${id}!`,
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
    </div>
  );
}
