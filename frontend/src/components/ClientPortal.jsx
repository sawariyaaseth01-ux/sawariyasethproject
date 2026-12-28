import React, { useEffect, useRef, useState } from 'react';
import { useChatAutoScroll } from '../utils/useChatAutoScroll';
import { useFlyerMarqueeSpeed } from '../utils/useFlyerMarqueeSpeed';
import { seenNotificationIds, unreadTxCountFor } from '../utils/notificationScope';
import { TxTimestamps } from './TxTimestamps';
import { PushToggle } from './PushToggle';
import {
  copyTextToClipboard,
  decodeQrFromFile,
  downloadTokenOrProofImage,
  format7FieldTokenText,
  formatINR,
  formatWeightKg,
  getChargesTotalBreakdown,
  getSlabEffectiveRate,
  getVerticalTokenText,
  shareTokenOrProofViaWhatsApp,
  shareTokenTextViaWhatsApp,
  shrinkImageForUpload,
  splitConversationStages,
} from '../utils/helpers';
import { BrandLogo } from './BrandLogo';
import { ClientProfileModal, ModalShell } from './Modals';
import { OrderChatBox } from './OrderChatBox';
import { DeleteOrderButton } from './DeleteOrderButton';
import { ActionButton } from './ActionButton';
import { TransactionLog } from './TransactionLog';
import { RateHistoryTable } from './RateHistoryTable';

export function ClientPortal({
  isMobile = false,
  client,
  platformStatus,
  onRefreshNow,
  products,
  flyers,
  faqs = [],
  starredProductIds,
  buyOrders: allBuyOrders,
  sellOrders: allSellOrders,
  domesticTransfers: allDomesticTransfers,
  chatMessages,
  rateHistory = [],
  notifications = [],
  onMarkNotificationsRead,
  mobileAppLocked,
  onUnlockMobilePin,
  onReopenMobileLock,
  onToggleStar,
  onCreateBuyOrder,
  onUploadBuyReceipt,
  onUploadBuyScanner,
  onSubmitAedCity,
  onReplyAedBuy,
  onAgreeAedBuy,
  onSubmitAedBuyDestToken,
  onCancelBuyOrder,
  onDeleteBuyOrder,
  onCreateSellOrder,
  onReplySellOrder,
  onAgreeSellOrder,
  onConfirmSellBankDetails,
  onCancelSellOrder,
  onDeleteSellOrder,
  onUploadSellReceipt,
  onSubmitSellDestToken,
  onCreateDomesticTransfer,
  onAgreeDomesticTransfer,
  onReplyDomesticTransfer,
  onCancelDomesticTransfer,
  onDeleteDomesticTransfer,
  onUploadDomesticReceipt,
  onSubmitDomesticDestToken,
  onUpdateProfile,
  onChangePin,
  onPostChat,
  onOpenChat,
  onLogout,
  onOpenTokenModal,
  onOpenPhotoModal,
  onPreviewImageUpload,
  onOpenAppDownload,
  showToast,
}) {
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [activeView, setActiveViewState] = useState(
    () => sessionStorage.getItem('sstt_client_view') || 'home'
  );
  const setActiveView = (view) => {
    sessionStorage.setItem('sstt_client_view', view);
    setOpenSlabActionByProduct({});
    setExpandedDtIds({});
    setExpandedTxIds({});
    setActiveViewState(view);
  };
  const navigateTo = (view, productId = null) => {
    setProfileDropdownOpen(false);
    if (productId) setSelectedProductId(productId);
    setActiveView(view);
  };
  // Opens on the Sale column alone. It used to open on All, which put the
  // Purchase column alongside it and halved the width of both, so a token's
  // seven fields wrapped over a dozen lines on a laptop. The Purchase column
  // appears when its own tab is chosen.
  const [txSubTab, setTxSubTab] = useState('sale');
  const [notifFilter, setNotifFilter] = useState('active');
  // Transaction History: 'purchase' = things the client bought, 'sell' = sold.
  const [historyTab, setHistoryTab] = useState('purchase');
  // 5.5: the client picks the language the FAQ is read in.
  const [faqLang, setFaqLang] = useState('en');
  const [openFaqId, setOpenFaqId] = useState('');
  const [openHistoryId, setOpenHistoryId] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('usdt');
  const [openSlabActionByProduct, setOpenSlabActionByProduct] = useState({});
  // A record the client deleted is gone from every list on their side. The
  // admin keeps the row, so nothing is lost; this is the client tidying their
  // own screen. Filtered once here rather than in each list below, so a list
  // added later cannot forget to do it.
  const buyOrders = (allBuyOrders || []).filter((o) => !o.deletedByClient);
  const sellOrders = (allSellOrders || []).filter((o) => !o.deletedByClient);
  const domesticTransfers = (allDomesticTransfers || []).filter((d) => !d.deletedByClient);

  // Point 6: the Trash Box. Everything the client took off their own
  // screen, kept where they can still look at it until Sunday night
  // clears the week. There is no way back from here on purpose -- the
  // client asked for a record, not an undo.
  const deletedRecords = [
    ...(allBuyOrders || [])
      .filter((o) => o.deletedByClient)
      .map((o) => ({ item: o, kind: 'Purchase', amount: o.totalAmount, detail: `${o.productName} (${Number(o.quantity || 0).toLocaleString('en-IN')})` })),
    ...(allSellOrders || [])
      .filter((o) => o.deletedByClient)
      .map((o) => ({ item: o, kind: 'Sale', amount: o.totalInr, detail: o.type || '' })),
    ...(allDomesticTransfers || [])
      .filter((d) => d.deletedByClient)
      .map((d) => ({ item: d, kind: 'Domestic Transfer', amount: d.amountInr, detail: `${d.fromCity} → ${d.toCity}` })),
  ];
  const deletedCount = deletedRecords.length;

  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [pinUnlockInput, setPinUnlockInput] = useState('');
  const [issuedTokenModal, setIssuedTokenModal] = useState(null);

  // Buy form state
  const [buySlabId, setBuySlabId] = useState('');
  const [buyQty, setBuyQty] = useState('');
  const [aedBuyCity, setAedBuyCity] = useState('Dubai (DXB)');

  // AED Sell form state
  const [aedSellSlabId, setAedSellSlabId] = useState('');
  const [aedSellQty, setAedSellQty] = useState('');
  // Sell payout — Option 1: cash in an Indian city
  const [aedCashCity, setAedCashCity] = useState('');
  const [aedUpiNote, setAedUpiNote] = useState('');
  // Sell payout — Option 2: bank account / UPI
  // Bank / UPI payout is arranged with Admin over chat now, so the client
  // portal no longer collects account fields. Orders that already carry bank
  // details still display them from the order record.

  // Domestic transfer form
  const [dtFrom, setDtFrom] = useState('');
  const [dtTo, setDtTo] = useState('');
  const [dtAmount, setDtAmount] = useState('');
  const [dtWeight, setDtWeight] = useState('');
  const [expandedDtIds, setExpandedDtIds] = useState({});
  const [expandedTxIds, setExpandedTxIds] = useState({});

  // Payment-confirmation banners the client has already dealt with.
  //
  // The banner is derived from the order itself (payment confirmed, not yet
  // completed), so it reappeared on every screen and survived Home, a tab
  // change and a reload -- there was no way to put it down. Dismissals are
  // kept in localStorage rather than in state because state is rebuilt on
  // every reload, and a banner that comes back each time has not really
  // been dismissed. The order keeps its own place in Unsettled, with its
  // own unread badge, so nothing is lost by closing this.
  const DISMISSED_BANNERS_KEY = 'sstt_dismissed_pay_banners';
  const [dismissedBanners, setDismissedBanners] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(DISMISSED_BANNERS_KEY) || '[]');
      return new Set(Array.isArray(raw) ? raw : []);
    } catch {
      return new Set();
    }
  });
  const dismissPaymentBanner = (orderId) => {
    setDismissedBanners((prev) => {
      const next = new Set(prev);
      next.add(orderId);
      try {
        localStorage.setItem(DISMISSED_BANNERS_KEY, JSON.stringify([...next]));
      } catch {
        // Private browsing with storage blocked: the banner then returns on
        // the next reload, which is no worse than before.
      }
      return next;
    });
  };
  const toggleTxExpanded = (txKey) =>
    setExpandedTxIds((prev) => {
      const next = { ...prev, [txKey]: !prev[txKey] };
      // Refetch on open so an order never shows a stale copy from the last poll.
      if (next[txKey]) onRefreshNow?.();
      return next;
    });

  // Section 7.3: Auto minimize/maximize state for Admin Notice & Conversation
  const [minimizedPanels, setMinimizedPanels] = useState({});
  const autoMinimizedAgreedRef = useRef(new Set());

  const setPanelMinimized = (panelKey, value) =>
    setMinimizedPanels((prev) => ({ ...prev, [panelKey]: value }));

  useEffect(() => {
    const nextUpdates = {};
    buyOrders.forEach((o) => {
      const k = `buy-${o.id}`;
      if (o.clientAgreed && !autoMinimizedAgreedRef.current.has(k)) {
        autoMinimizedAgreedRef.current.add(k);
        nextUpdates[`notice-${k}`] = true;
        nextUpdates[`convo-${k}`] = true;
        nextUpdates[`bottomconvo-${k}`] = true;
      }
    });
    sellOrders.forEach((s) => {
      const k = `sell-${s.id}`;
      if (s.clientAgreed && !autoMinimizedAgreedRef.current.has(k)) {
        autoMinimizedAgreedRef.current.add(k);
        nextUpdates[`notice-${k}`] = true;
        nextUpdates[`convo-${k}`] = true;
        nextUpdates[`bottomconvo-${k}`] = true;
      }
    });
    domesticTransfers.forEach((d) => {
      const k = `dt-${d.id}`;
      if (d.clientAgreed && !autoMinimizedAgreedRef.current.has(k)) {
        autoMinimizedAgreedRef.current.add(k);
        nextUpdates[`notice-${k}`] = true;
        nextUpdates[`convo-${k}`] = true;
        nextUpdates[`bottomconvo-${k}`] = true;
      }
    });
    if (Object.keys(nextUpdates).length > 0) {
      setMinimizedPanels((prev) => ({ ...prev, ...nextUpdates }));
    }
  }, [buyOrders, sellOrders, domesticTransfers]);

  // Change PIN form
  const [cpCurrentPin, setCpCurrentPin] = useState('');
  const [cpNewPin, setCpNewPin] = useState('');
  const [cpConfirmPin, setCpConfirmPin] = useState('');

  // Per-order dynamic form states
  const [walletInputs, setWalletInputs] = useState({});
  const [scannerFiles, setScannerFiles] = useState({});
  const [stagedTokenImages, setStagedTokenImages] = useState({});
  const [sendingTokenImageKey, setSendingTokenImageKey] = useState('');
  const [aedCityInputs, setAedCityInputs] = useState({});
  const [aedReplyInputs, setAedReplyInputs] = useState({});
  const [destTokenForms, setDestTokenForms] = useState({});

  const productOrderIndex = new Map(products.map((p, idx) => [p.id, idx]));
  const liveProducts = [...products].sort((a, b) => {
    const aStar = starredProductIds.includes(a.id) ? 0 : 1;
    const bStar = starredProductIds.includes(b.id) ? 0 : 1;
    if (aStar !== bStar) return aStar - bStar;
    return (productOrderIndex.get(a.id) ?? 0) - (productOrderIndex.get(b.id) ?? 0);
  });

  const stageImageFile = async (label, event, onConfirm) => {
    const raw = event.target.files?.[0];
    event.target.value = '';
    if (!raw) return;
    // A receipt photographed on a phone is several megabytes, most of which
    // is detail no one reads. Shrinking it here is the difference between a
    // send that takes a moment and one that takes most of a minute on a
    // phone signal.
    const file = await shrinkImageForUpload(raw);
    if (onPreviewImageUpload) {
      onPreviewImageUpload(label, file, onConfirm);
    } else {
      onConfirm(file);
    }
  };

  const handleSelectTokenImage = async (stageKey, event) => {
    const raw = event.target.files?.[0];
    event.target.value = '';
    if (!raw) return;
    const file = await shrinkImageForUpload(raw);
    setStagedTokenImages((prev) => {
      const old = prev[stageKey];
      if (old?.previewUrl) {
        try {
          URL.revokeObjectURL(old.previewUrl);
        } catch {}
      }
      return {
        ...prev,
        [stageKey]: {
          file,
          previewUrl: URL.createObjectURL(file),
          saved: false,
        },
      };
    });
  };

  const formatPaymentConfirmedBannerText = (ord, isBuy = true) => {
    if (!ord) return '';
    const cityName =
      ord.originToken?.city ||
      ord.indiaPaymentCity ||
      (isBuy ? 'Delhi' : ord.city || 'Dubai (DXB)');
    const calc = getChargesTotalBreakdown(
      ord.charges,
      isBuy ? ord.totalAmount : ord.totalInr,
      '',
      !isBuy
    );
    const amtStr =
      ord.originToken?.amount ||
      (calc ? formatINR(calc.totalAmount) : formatINR(isBuy ? ord.totalAmount : ord.totalInr));
    return `Your payment at city ${cityName} amount ${amtStr} has been confirmed by the admin. Please send your AED token to admin if not sent yet.`;
  };

  const renderTokenImageUploadControls = ({
    stageKey,
    label,
    dark = false,
    uploaded = false,
    uploadedFileName = '',
    uploadedPreviewUrl = '',
    // Shown between the saved image and Send to Admin, where the client's
    // guide asks for it. Only the places named there pass one.
    note = '',
    onSend,
  }) => {
    const staged = stagedTokenImages[stageKey];
    const isSending = sendingTokenImageKey === stageKey;
    // Once the client saves the image the picker is locked, so the proof they
    // checked is the proof that gets sent. "Change Image" is the way back, so
    // a wrong picture does not trap them.
    const locked = Boolean(staged?.saved);
    return (
      <div className="space-y-2">
        <div className={`flex flex-wrap gap-1.5 ${locked ? 'hidden' : ''}`}>
          <label
            className={`${
              dark
                ? 'px-2.5 py-1 rounded-lg gold-gradient text-navy-950 font-bold text-[11px]'
                : 'px-3 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold'
            } cursor-pointer`}
          >
            📷 {dark ? 'Camera' : 'Take Photo'}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleSelectTokenImage(stageKey, e)}
              className="hidden"
            />
          </label>
          <label
            className={`${
              dark
                ? 'px-2.5 py-1 rounded-lg bg-navy-800 text-gold-300 border border-gold-500/40 font-bold text-[11px]'
                : 'px-3 py-1.5 rounded-xl bg-navy-900 text-gold-300 font-bold'
            } cursor-pointer`}
          >
            🖼️ {dark ? 'Gallery' : 'Choose from Gallery'}
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleSelectTokenImage(stageKey, e)}
              className="hidden"
            />
          </label>
        </div>

        {staged?.file && (
          <div
            className={`p-2.5 rounded-xl border space-y-2 ${
              dark
                ? 'bg-navy-800/90 border-gold-500/45 text-white'
                : 'bg-amber-50 border-amber-300 text-navy-900'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-mono font-bold truncate">
                📎 Selected: {staged.file.name}
              </span>
              {staged.saved && (
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold text-[10px]">
                    🔒 Saved
                  </span>
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() =>
                      setStagedTokenImages((prev) => ({
                        ...prev,
                        [stageKey]: prev[stageKey] ? { ...prev[stageKey], saved: false } : prev[stageKey],
                      }))
                    }
                    className="px-2 py-0.5 rounded-full bg-white text-navy-900 border border-slate-300 font-bold text-[10px] disabled:opacity-60"
                  >
                    🔓 Change Image
                  </button>
                </span>
              )}
            </div>

            {/* 3 Options: View, Edit, Save */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={isSending}
                onClick={() =>
                  onOpenPhotoModal({
                    title: label,
                    subtitle: staged.file.name,
                    fileName: staged.file.name,
                    previewUrl: staged.previewUrl,
                  })
                }
                className="py-1.5 px-2 rounded-lg bg-white hover:bg-slate-100 text-navy-900 border border-slate-300 font-bold text-[11px]"
              >
                👁️ View
              </button>
              <button
                type="button"
                disabled={isSending || locked}
                onClick={() => {
                  if (onPreviewImageUpload) {
                    onPreviewImageUpload(label, staged.file, (editedFile) => {
                      setStagedTokenImages((prev) => {
                        const old = prev[stageKey];
                        if (old?.previewUrl) {
                          try {
                            URL.revokeObjectURL(old.previewUrl);
                          } catch {}
                        }
                        return {
                          ...prev,
                          [stageKey]: {
                            file: editedFile,
                            previewUrl: URL.createObjectURL(editedFile),
                            saved: false,
                          },
                        };
                      });
                    });
                  }
                }}
                className="py-1.5 px-2 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-bold text-[11px]"
              >
                ✏️ Edit
              </button>
              <button
                type="button"
                disabled={isSending}
                onClick={() => {
                  setStagedTokenImages((prev) => ({
                    ...prev,
                    [stageKey]: prev[stageKey] ? { ...prev[stageKey], saved: true } : prev[stageKey],
                  }));
                  showToast('💾 Token image saved! Click "Send to Admin" below.', 'success');
                }}
                className={`py-1.5 px-2 rounded-lg font-bold text-[11px] border ${
                  staged.saved
                    ? 'bg-emerald-600 text-white border-emerald-700'
                    : 'bg-blue-600 hover:bg-blue-700 text-white border-blue-700'
                }`}
              >
                {staged.saved ? '✔ Saved' : '💾 Save'}
              </button>
            </div>

            {note && (
              <div
                className={`p-2.5 rounded-xl border text-[11px] font-semibold leading-relaxed ${
                  dark
                    ? 'bg-navy-900/80 border-gold-500/40 text-gold-100'
                    : 'bg-white border-amber-300 text-navy-900'
                }`}
              >
                {note}
              </div>
            )}

            {/* Right below Save: Send to Admin */}
            <button
              type="button"
              disabled={isSending}
              onClick={async () => {
                setSendingTokenImageKey(stageKey);
                try {
                  const res = await onSend(staged.file);
                  if (res !== false) {
                    setStagedTokenImages((prev) => {
                      const next = { ...prev };
                      if (next[stageKey]?.previewUrl) {
                        try {
                          URL.revokeObjectURL(next[stageKey].previewUrl);
                        } catch {}
                      }
                      delete next[stageKey];
                      return next;
                    });
                  }
                } finally {
                  setSendingTokenImageKey('');
                }
              }}
              className="w-full py-2 rounded-xl gold-gradient text-navy-950 font-extrabold text-xs shadow hover:brightness-105 disabled:opacity-60"
            >
              {isSending ? '⏳ Sending to Admin...' : '📤 Send to Admin'}
            </button>
          </div>
        )}

        {uploaded && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`${dark ? 'text-emerald-300' : 'text-emerald-700'} font-semibold`}>
              ✔ Sent to Admin: {uploadedFileName}
            </span>
            {uploadedPreviewUrl && (
              <button
                type="button"
                onClick={() =>
                  onOpenPhotoModal({
                    title: label,
                    subtitle: 'Uploaded Token Image',
                    fileName: uploadedFileName || 'paid_token.png',
                    previewUrl: uploadedPreviewUrl,
                  })
                }
                className="px-2 py-0.5 rounded bg-navy-800 text-gold-300 border border-gold-500/40 font-bold text-[10px]"
              >
                👁️ View Uploaded
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const findMatchingSlab = (slabs, qtyVal) => {
    const q = Number(qtyVal);
    if (!Number.isFinite(q) || q <= 0 || !slabs?.length) return null;
    return slabs.find((s) => q >= Number(s.min) && q <= Number(s.max)) || null;
  };

  const selectedProduct = liveProducts.find((p) => p.id === selectedProductId) || liveProducts[0];

  useEffect(() => {
    if (selectedProduct?.buySlabs?.length) {
      const matched = findMatchingSlab(selectedProduct.buySlabs, buyQty);
      if (matched) {
        if (buySlabId !== matched.id) setBuySlabId(matched.id);
      } else if (!selectedProduct.buySlabs.some((s) => s.id === buySlabId)) {
        setBuySlabId(selectedProduct.buySlabs[0].id);
      }
    }
    const aedProd = liveProducts.find((p) => p.id === 'aed');
    if (aedProd?.sellSlabs?.length) {
      const matchedSell = findMatchingSlab(aedProd.sellSlabs, aedSellQty);
      if (matchedSell) {
        if (aedSellSlabId !== matchedSell.id) setAedSellSlabId(matchedSell.id);
      } else if (!aedProd.sellSlabs.some((s) => s.id === aedSellSlabId)) {
        setAedSellSlabId(aedProd.sellSlabs[0].id);
      }
    }
  }, [selectedProductId, products, buyQty, aedSellQty]);

  const sellPanelOpen = Object.values(openSlabActionByProduct).includes('sell');
  useEffect(() => {
    if (sellPanelOpen && onOpenChat) onOpenChat();
  }, [sellPanelOpen]);

  // Which product/action panel is open, as a stable string. Changing it means the
  // client opened a different panel, so the quantity boxes start empty again and
  // no slab is shown as ACTIVE before they have typed anything.
  const openSlabKey = Object.entries(openSlabActionByProduct)
    .filter(([, action]) => Boolean(action))
    .map(([pid, action]) => `${pid}:${action}`)
    .join(',');
  useEffect(() => {
    if (!openSlabKey) return;
    setBuyQty('');
    setAedSellQty('');
  }, [openSlabKey]);

  // Two-way seen sync. Opening a section counts as having seen the
  // notifications that pointed at it, so the bell stops advertising updates
  // the client has already read in place. This watches activeView rather than
  // hooking navigateTo because several places set the view directly.
  useEffect(() => {
    if (!activeView || activeView === 'notifications') return;
    // Domestic transfers are the exception: every one of their
    // notifications points at this one view, so clearing on arrival would
    // put out all of the per-transfer bells at once and leave the client
    // hunting for which transfer the Admin had replied to. Those clear
    // when the client opens the transfer itself.
    //
    // All but the orphans. A notification for a transfer the client
    // cancelled, or that the Sunday purge has taken away, has no row left
    // to open, so it would hold the section's count above zero for good.
    // Arriving at the list clears those and nothing else.
    if (activeView === 'domestic-transfers') {
      const openable = new Set(
        (domesticTransfers || []).filter((d) => !d.cancelledByClient).map((d) => d.id)
      );
      const orphans = notifications
        .filter((n) => n.unread && n.targetView === 'domestic-transfers' && !openable.has(n.refId))
        .map((n) => n.id);
      if (orphans.length > 0) onMarkNotificationsRead?.(orphans);
      return;
    }
    // Pending, Unsettled and Completed each hold two columns, and only the
    // chosen one is on screen. Clearing the whole view used to put out the
    // other side's updates as well, so a reply about a sell order was marked
    // read while the client was looking at their buys -- the bell went down
    // and nothing anywhere said which order had moved. Only what is visible
    // counts as seen; the other side keeps its badge until it is opened.
    const ids = seenNotificationIds(notifications, activeView, txSubTab);
    if (ids.length > 0) onMarkNotificationsRead?.(ids);
  }, [activeView, txSubTab, notifications, domesticTransfers, onMarkNotificationsRead]);

  // The help chat is not a view of its own, so it needs its own sync.
  useEffect(() => {
    if (!chatOpen) return;
    const ids = notifications.filter((n) => n.unread && n.targetView === 'chat').map((n) => n.id);
    if (ids.length > 0) onMarkNotificationsRead?.(ids);
  }, [chatOpen, notifications, onMarkNotificationsRead]);

  // Leaving Transaction History closes whatever log was open, so coming back
  // shows the plain list instead of someone's expanded record.
  useEffect(() => {
    if (activeView !== 'history') setOpenHistoryId('');
  }, [activeView]);

  // Help-chat drawer: show the newest message, and again each time the
  // drawer is opened. Declared here, above the lock screen's early
  // return, because a hook below it is skipped while the app is locked
  // and React then refuses the render that unlocks it.
  const helpChatRef = useChatAutoScroll([(chatMessages || []).length, chatOpen]);

  // Declared here, above the mobileAppLocked return below, because a hook
  // after an early return is not reached on every render. The refs take no
  // arguments and watch their own box, so they do not need the flyer lists,
  // which are worked out further down.
  const topFlyerRef = useFlyerMarqueeSpeed();
  const bottomFlyerRef = useFlyerMarqueeSpeed();

  // PIN lock screen (Web & Mobile). Shown on every fresh start of the
  // app, and again after an hour idle with it left open.
  if (mobileAppLocked) {
    const submitPinUnlock = async (e) => {
      e.preventDefault();
      if (!/^\d{4}$/.test(pinUnlockInput)) {
        showToast('Please enter your 4-digit PIN.', 'error');
        return;
      }
      await onUnlockMobilePin(pinUnlockInput);
      setPinUnlockInput('');
    };
    return (
      <div className="min-h-screen flex-1 bg-navy-950 text-white p-6 flex items-center justify-center">
        <form
          onSubmit={submitPinUnlock}
          className="w-full max-w-sm bg-navy-900/90 border border-gold-500/40 rounded-3xl p-6 shadow-2xl space-y-5 text-center"
        >
          <div className="space-y-2">
            <div className="flex justify-center">
              <BrandLogo compact />
            </div>
            <div className="text-xs text-gold-300 font-semibold uppercase tracking-widest">
              PIN Screen Lock
            </div>
            <div className="text-base font-bold text-white">
              {client.username} <span className="text-xs text-gold-300 font-mono">({client.id})</span>
            </div>
            <p className="text-[11px] text-slate-300">
              App Lock Active • Enter your 4-Digit PIN to view the dashboard
            </p>
          </div>

          <div className="space-y-3">
            <input
              type="password"
              maxLength={4}
              inputMode="numeric"
              autoFocus
              value={pinUnlockInput}
              onChange={(e) => setPinUnlockInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="• • • •"
              className="w-full py-3 rounded-2xl bg-navy-950 border border-gold-500/50 text-center text-2xl tracking-[0.75em] font-mono text-gold-300 focus:outline-none focus:border-gold-400"
            />
            <button
              type="submit"
              className="w-full py-3 rounded-2xl gold-gradient text-navy-950 font-extrabold text-sm shadow-lg"
            >
              Unlock Portal with PIN →
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="w-full py-1.5 text-xs text-gold-300 hover:underline"
            >
              Sign Out (Login with User ID &amp; Password)
            </button>
          </div>
          <div className="text-[10px] text-slate-400">5 failed attempts clears session automatically</div>
        </form>
      </div>
    );
  }

  const pendingBuys = buyOrders.filter(
    (o) => o.status === 'Pending Sale' || (!o.paymentReceiptUploaded && o.status !== 'Completed Sale' && o.status !== 'Cancelled')
  );
  const unsettledBuys = buyOrders.filter((o) => o.status === 'Unsettled Sale' && o.paymentReceiptUploaded);
  const settledBuys = buyOrders.filter((o) => o.status === 'Completed Sale');
  // A purchase the client cancelled themselves leaves their screen entirely.
  // One the ADMIN declined stays, so the client can see that it was refused
  // and why.
  const cancelledBuys = buyOrders.filter((o) => o.status === 'Cancelled' && !o.cancelledByClient);

  const pendingSells = sellOrders.filter((s) => s.status === 'Pending Purchase' && !s.paymentReceiptUploaded);
  const unsettledSells = sellOrders.filter((s) => s.status === 'Pending Purchase' && s.paymentReceiptUploaded);
  const settledSells = sellOrders.filter((s) => s.status === 'Completed Purchase');
  const cancelledSells = sellOrders.filter((s) => s.status === 'Cancelled' && !s.cancelledByClient);

  const pendingCount = pendingBuys.length + pendingSells.length;
  const unsettledCount = unsettledBuys.length + unsettledSells.length;
  const settledCount = settledBuys.length + settledSells.length;
  const unreadNotifCount = notifications.filter((n) => n.unread).length;
  // Domestic Transfers was the one section with no count on its button, so
  // an admin's quote arrived with nothing on screen pointing at it. The
  // client had to open the section to find out anything had happened.
  const unreadDomesticCount = notifications.filter(
    (n) => n.unread && n.targetView === 'domestic-transfers'
  ).length;

  /**
   * How many unread updates a transaction section holds, optionally for one
   * side of it.
   *
   * The count already on each section button is how many orders are in it,
   * which is a different question and was the only thing on screen. An admin
   * could reply on a sell order and, unless the client happened to be on that
   * very sub-tab, nothing pointed at it: the section button looked the same,
   * and the sub-tab looked the same. Domestic Transfers had been given this
   * treatment a while ago and the other three had not.
   */
  const unreadTxCount = (view, side = null) => unreadTxCountFor(notifications, view, side);

  const unreadPendingCount = unreadTxCount('pending');
  const unreadUnsettledCount = unreadTxCount('unsettled');
  const unreadSettledCount = unreadTxCount('settled');

  // How many unread updates belong to each product, so a product's own tab
  // carries the count the way Domestic Transfers does.
  //
  // An admin's reply on an AED sale is filed under Pending or Unsettled, so
  // on a phone it showed up on the bottom bar and nowhere else. A client
  // sitting on the AED page, waiting for exactly that reply, had nothing on
  // that page pointing at it. The notification carries the order id, and the
  // order knows its product, which is enough to put the count on the tab.
  //
  // A plain object, not useMemo: everything from here down runs after the
  // mobileAppLocked return above, where a hook would not be reached on every
  // render. The lists are a handful of rows, so there is nothing to memoise.
  const productIdByOrderId = {};
  (buyOrders || []).forEach((o) => {
    if (o?.id) productIdByOrderId[o.id] = o.productId;
  });
  (sellOrders || []).forEach((s) => {
    if (s?.id) productIdByOrderId[s.id] = s.productId;
  });
  const unreadByProductId = {};
  (notifications || []).forEach((n) => {
    if (!n.unread) return;
    const pid = productIdByOrderId[n.refId];
    if (!pid) return;
    unreadByProductId[pid] = (unreadByProductId[pid] || 0) + 1;
  });
  const unreadForProduct = (productId) => unreadByProductId[productId] || 0;

  // A small rose pill, the same one Domestic Transfers already used, so an
  // unread update reads the same wherever it appears.
  const renderUnreadPill = (count, extra = '') =>
    count > 0 ? (
      <span
        className={`px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold animate-pulse ${extra}`}
      >
        {count}
      </span>
    ) : null;

  const activeChannelFlyers = flyers.filter((f) => {
    if (f.isActive === false) return false;
    const ch = f.targetChannel || 'Both';
    if (!(ch === 'Both' || (isMobile ? ch === 'Mobile App' : ch === 'Website'))) return false;

    const sec = (f.targetSection || 'All Sections').trim();
    if (!sec || sec === 'All Sections') return true;
    if (sec === 'All Products') return activeView === 'all-products';
    if (sec === 'Domestic Transfer' || sec === 'Domestic Transfers') {
      return activeView === 'domestic-transfers';
    }
    if (sec === 'Rate History') return activeView === 'rate-history';
    if (sec === 'Pending') return activeView === 'pending';
    if (sec === 'Unsettled') return activeView === 'unsettled';
    if (sec === 'Settled') return activeView === 'settled';
    if (sec === 'Policies & Safety') return activeView === 'policies';
    if (sec === 'Working Hours') return activeView === 'working-hours';

    // Match specific product by id or name strictly when viewing that product
    const matchingProd = products.find(
      (p) =>
        p.id.toLowerCase() === sec.toLowerCase() ||
        p.name.toLowerCase() === sec.toLowerCase() ||
        (p.shortName && p.shortName.toLowerCase() === sec.toLowerCase()) ||
        (sec.toLowerCase() === 'aed' && p.id === 'aed') ||
        (sec.toLowerCase() === 'usdt' && p.id === 'usdt')
    );
    if (matchingProd) {
      return activeView === 'product' && selectedProduct?.id === matchingProd.id;
    }
    return false;
  });

  const topChannelFlyers = activeChannelFlyers.filter((f) => (f.placement || 'Top Banner') !== 'Bottom Banner');
  const bottomChannelFlyers = activeChannelFlyers.filter((f) => f.placement === 'Bottom Banner');

  // Returns false when nothing was sent, so the button does not announce
  // "Request sent" over the top of the toast explaining why it was not.
  const handleProceedBuy = async (prod) => {
    if (!platformStatus.isEffectivelyLive) {
      showToast(
        platformStatus.tradingPaused
          ? '⛔ Trading is temporarily STOPPED by Admin. Please try again shortly.'
          : `⛔ Purchases cannot be made outside operating hours (${platformStatus.workingHoursWindow || 'Mon–Sat 11:30 AM – 7:00 PM IST'}).`,
        'error'
      );
      return false;
    }
    if (prod.sellingOutOfStock || !prod.isLive) {
      showToast(`📦 ${prod.name} Selling is currently out of stock and will be back in stock soon.`, 'warning');
      return false;
    }
    if (prod.buySuspended) {
      showToast('⛔ Buying rates are currently suspended for this product.', 'error');
      return false;
    }
    const qty = Number(buyQty || 0);
    const slab = findMatchingSlab(prod.buySlabs, qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      showToast('⚠️ Please enter a valid quantity greater than 0.', 'error');
      return false;
    }
    if (!slab) {
      showToast('⚠️ No rate slab matches the entered quantity. Please check the slab quantity ranges above.', 'error');
      return false;
    }
    const order = await onCreateBuyOrder({
      product_id: prod.id,
      slab_id: slab.id,
      quantity: qty,
      pickup_city: prod.id === 'aed' ? aedBuyCity : '',
    });
    if (!order) return false;
    if (prod.id === 'aed') {
      setActiveView('pending');
      setTxSubTab('sale');
    } else {
      setIssuedTokenModal(order);
    }
    return true;
  };

  const handleVerifyScanner = async (orderId) => {
    const file = scannerFiles[orderId];
    const enteredAddr = (walletInputs[orderId] || '').trim();
    // Either one is enough. A client with only a QR screenshot, or only the
    // address text, could not submit at all before this.
    if (!file && !enteredAddr) {
      showToast('⚠️ Please upload your Wallet QR Scanner image or enter your Wallet Address. Either one is enough.', 'error');
      return;
    }
    // The cross-check only applies when both were given; with one of them the
    // there is nothing to compare against.
    const decoded = file ? await decodeQrFromFile(file) : '';
    if (file && enteredAddr && decoded && decoded.toLowerCase() !== enteredAddr.toLowerCase()) {
      showToast(`❌ Wallet Address mismatch! Scanner QR contains "${decoded}" which does not match your entered address.`, 'error');
      return;
    }
    await onUploadBuyScanner(orderId, file, enteredAddr, decoded);
  };

  const updateDestForm = (key, field, value) => {
    setDestTokenForms((prev) => ({
      ...prev,
      [key]: { ...(prev[key] || {}), [field]: value },
    }));
  };

  // `view` is which section these tabs belong to, so each side can show how
  // many unread updates are waiting on it. Without it the client had to click
  // through both sides to find out where the admin had replied.
  const renderTxSubTabs = (saleCount, purchaseCount, view = '') => {
    const unreadBuy = view ? unreadTxCount(view, 'buy') : 0;
    const unreadSell = view ? unreadTxCount(view, 'sell') : 0;
    return (
      <div className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-2xl border border-gold-500/40 shadow-sm text-xs">
        <button
          onClick={() => setTxSubTab('sale')}
          className={`px-3.5 py-1.5 rounded-xl font-bold transition inline-flex items-center gap-1.5 ${
            txSubTab === 'sale' ? 'gold-gradient text-navy-950 shadow' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span>🛒 Client Purchase ({saleCount})</span>
          {renderUnreadPill(unreadBuy)}
        </button>
        <button
          onClick={() => setTxSubTab('purchase')}
          className={`px-3.5 py-1.5 rounded-xl font-bold transition inline-flex items-center gap-1.5 ${
            txSubTab === 'purchase' ? 'gold-gradient text-navy-950 shadow' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span>💰 Client Sale ({purchaseCount})</span>
          {renderUnreadPill(unreadSell)}
        </button>
        <button
          onClick={() => setTxSubTab('all')}
          className={`px-3.5 py-1.5 rounded-xl font-bold transition inline-flex items-center gap-1.5 ${
            txSubTab === 'all' ? 'bg-navy-900 text-gold-300 shadow' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span>All ({saleCount + purchaseCount})</span>
          {renderUnreadPill(unreadBuy + unreadSell)}
        </button>
      </div>
    );
  };

  const renderSingleProductWorkspace = (prod, compactBoard = false) => {
    if (!prod) return null;
    const siteLive = platformStatus.isEffectivelyLive;
    const sellingOos = Boolean(prod.sellingOutOfStock || !prod.isLive);
    const purchasingOos = Boolean(prod.purchasingOutOfStock || !prod.isLive);
    const anyOutOfStock = sellingOos || purchasingOos;
    const bothOutOfStock = sellingOos && purchasingOos;
    const productRatesSuspended = Boolean(prod.buySuspended || prod.sellSuspended);
    const ratesSuspended = !siteLive || productRatesSuspended;
    const rawSlabAction = !ratesSuspended ? openSlabActionByProduct[prod.id] || null : null;
    const activeSlabAction =
      rawSlabAction === 'buy' && !sellingOos
        ? 'buy'
        : rawSlabAction === 'sell' && !purchasingOos
        ? 'sell'
        : null;
    const slabsOpen = activeSlabAction === 'buy' || activeSlabAction === 'sell';
    const hasBuySlabs = Boolean(prod.buySlabs && prod.buySlabs.length > 0);
    const hasSellSlabs = Boolean(prod.sellSlabs && prod.sellSlabs.length > 0);
    const isStarred = starredProductIds.includes(prod.id);

    const previewQty = Number(buyQty || 0);
    const matchedBuySlab = findMatchingSlab(prod.buySlabs, previewQty);
    const activeBuySlab = matchedBuySlab || prod.buySlabs?.find((s) => s.id === buySlabId) || prod.buySlabs?.[0];
    const previewRate = activeBuySlab ? getSlabEffectiveRate(prod, activeBuySlab, false) : 0;
    const previewValid = Boolean(matchedBuySlab && previewQty > 0);
    const matchedSellSlab = findMatchingSlab(prod.sellSlabs, aedSellQty);
    // An untouched box is not a mistake, so it must not be shown in red.
    const buyQtyEntered = String(buyQty ?? '').trim() !== '';
    const sellQtyEntered = String(aedSellQty ?? '').trim() !== '';

    const sellFieldCls =
      'w-full px-2.5 py-1.5 text-xs rounded-lg bg-navy-800/90 border border-gold-500/40 text-white placeholder:text-slate-400 focus:outline-none focus:border-gold-400';

    // Shared by both payout boxes: "Notify to Admin" (cash) and "Send to Admin" (bank/UPI).
    // Returns false when nothing was sent, so the button does not show
    // "Sent to Admin" beside a toast saying it was refused.
    const submitAedSellRequest = async (mode) => {
      if (purchasingOos || !prod.isLive) {
        showToast(
          `📦 ${prod.name} Purchasing is currently out of stock and will be back in stock soon.`,
          'warning'
        );
        return false;
      }
      const sellQtyNum = Number(aedSellQty || 0);
      const resolvedSellSlab = findMatchingSlab(prod.sellSlabs, sellQtyNum);
      if (!Number.isFinite(sellQtyNum) || sellQtyNum <= 0 || !resolvedSellSlab) {
        showToast('⚠️ Please enter a valid AED quantity matching a sell slab.', 'error');
        return false;
      }

      const payload = {
        product_id: 'aed',
        slab_id: resolvedSellSlab.id,
        quantity: sellQtyNum,
        settlement_mode: mode,
      };

      if (mode === 'Cash in India') {
        const city = aedCashCity.trim();
        if (!city) {
          showToast('⚠️ Please enter the city in India where you need the payment.', 'error');
          return false;
        }
        payload.city = city;
      } else {
        // Bank or UPI. Whatever the client writes here is the payout
        // destination, so it travels on the order itself rather than into
        // the support chat: that is what puts the Admin's notification in
        // this section instead of in Chatbot Logs.
        const note = aedUpiNote.trim();
        if (!note) {
          showToast('⚠️ Please type your UPI ID or bank account details for the Admin.', 'error');
          return false;
        }
        payload.upi_details = note;
      }

      const ok = await onCreateSellOrder(payload);
      if (!ok) return false;
      setAedUpiNote('');
      setActiveView('pending');
      setTxSubTab('purchase');
      return true;
    };

    const stockLabelText =
      sellingOos && purchasingOos
        ? 'OUT OF STOCK (BUYING & SELLING)'
        : sellingOos
        ? 'OUT OF STOCK (SELLING)'
        : purchasingOos
        ? 'OUT OF STOCK (PURCHASING)'
        : 'IN STOCK';

    return (
      <div
        key={prod.id}
        className={`bg-white rounded-2xl border ${
          isStarred ? 'border-gold-500 ring-1 ring-gold-400/50' : 'border-gold-500/40'
        } p-4 sm:p-5 shadow-sm space-y-4`}
      >
        <div className={`flex flex-wrap justify-between items-start gap-3 ${slabsOpen ? 'border-b pb-3' : ''}`}>
          <div className="flex flex-col items-start gap-2.5">
            <div className="flex items-center gap-2.5">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleStar(prod.id);
                }}
                title={isStarred ? 'Unpin from Top' : 'Star to Keep on Top'}
                className={`w-8 h-8 rounded-xl border flex items-center justify-center text-base transition ${
                  isStarred
                    ? 'bg-amber-50 border-gold-500 text-gold-600'
                    : 'bg-slate-50 border-slate-300 text-slate-400 hover:text-gold-600'
                }`}
              >
                {isStarred ? '★' : '☆'}
              </button>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold uppercase text-navy-900">{prod.name}</h2>
                {isStarred && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                    ★ Pinned Top
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {ratesSuspended ? (
                <span className="px-3.5 py-2 rounded-xl font-bold border bg-rose-100 text-rose-800 border-rose-300">
                  {platformStatus.tradingPaused
                    ? '⛔ Trading is temporarily STOPPED by Admin'
                    : !siteLive
                    ? `⛔ Rates & Transactions Suspended (${platformStatus.workingHoursWindow || 'After Working Hours'})`
                    : `⛔ Rates for ${prod.name} are currently SUSPENDED by Admin. All buying and selling are temporarily paused. Be patient as new rates will be update soon!!`}
                </span>
              ) : (
                <>
                  {slabsOpen && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenSlabActionByProduct({});
                      }}
                      className="px-4 py-2 rounded-xl font-bold shadow transition flex items-center gap-1.5 bg-slate-800 text-gold-300 border border-gold-400/50"
                    >
                      <span>📊</span>
                      <span>Hide {activeSlabAction === 'buy' ? 'BUY' : 'SELL'} Slabs ▲</span>
                    </button>
                  )}
                  {compactBoard && (
                    <button
                      onClick={() => {
                        setActiveView('product');
                        setSelectedProductId(prod.id);
                      }}
                      className="px-3 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold border border-gold-500/30"
                    >
                      Select Product →
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end gap-2 ml-auto">
            <div className="relative">
              <div
                className={`flex flex-wrap items-center justify-end gap-2.5 text-xs sm:text-sm ${
                  ratesSuspended ? 'opacity-35 grayscale-[35%] pointer-events-none select-none' : ''
                }`}
                aria-disabled={ratesSuspended}
              >
                <button
                  type="button"
                  disabled={ratesSuspended}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (ratesSuspended) return;
                    if (purchasingOos) {
                      showToast(
                        `📦 ${prod.name} Purchasing is currently out of stock and will be back in stock soon.`,
                        'warning'
                      );
                      return;
                    }
                    if (hasSellSlabs) {
                      if (compactBoard) {
                        navigateTo('product', prod.id);
                      }
                      setOpenSlabActionByProduct({ [prod.id]: 'sell' });
                    } else {
                      setChatOpen(true);
                      onOpenChat();
                      setChatInput(
                        `Hi, I want to SELL ${prod.name} at ₹${Number(prod.baseSellRate).toFixed(2)}. Please share location & handover details.`
                      );
                      showToast(
                        `💬 ${prod.name} is handled via physical desk — Help Chat opened with your SELL inquiry!`,
                        'info'
                      );
                    }
                  }}
                  className={`min-w-[150px] sm:min-w-[172px] px-4 py-2.5 rounded-xl bg-white text-left flex flex-row items-baseline gap-1.5 border shadow-sm transition-all duration-150 ${
                    ratesSuspended
                      ? 'border-slate-300 cursor-not-allowed'
                      : purchasingOos
                      ? 'opacity-55 grayscale-[35%] cursor-not-allowed border-amber-400'
                      : `border-slate-300 hover:border-emerald-500 hover:bg-emerald-50/30 hover:shadow-md cursor-pointer ${
                          activeSlabAction === 'sell' ? 'border-emerald-500 ring-2 ring-emerald-400/50' : ''
                        }`
                  }`}
                >
                  <span className="text-[11px] sm:text-xs font-bold tracking-[0.14em] uppercase text-slate-600 flex items-center gap-1.5 shrink-0">
                    {(purchasingOos || ratesSuspended) && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    )}
                    <span>SELL:</span>
                  </span>
                  <span
                    className={`${
                      ratesSuspended || purchasingOos ? '' : 'rate-blink '
                    }text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-emerald-700 tracking-tight leading-tight`}
                  >
                    ₹{Number(prod.baseSellRate).toFixed(2)}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={ratesSuspended}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (ratesSuspended) return;
                    if (sellingOos) {
                      showToast(
                        `📦 ${prod.name} Selling is currently out of stock and will be back in stock soon.`,
                        'warning'
                      );
                      return;
                    }
                    if (hasBuySlabs) {
                      if (compactBoard) {
                        navigateTo('product', prod.id);
                      }
                      setOpenSlabActionByProduct({ [prod.id]: 'buy' });
                    } else {
                      setChatOpen(true);
                      onOpenChat();
                      setChatInput(
                        `Hi, I want to BUY ${prod.name} at ₹${Number(prod.baseBuyRate).toFixed(2)}. Please share location & pickup details.`
                      );
                      showToast(
                        `💬 ${prod.name} is handled via physical desk — Help Chat opened with your BUY inquiry!`,
                        'info'
                      );
                    }
                  }}
                  className={`min-w-[150px] sm:min-w-[172px] px-4 py-2.5 rounded-xl bg-gradient-to-br from-navy-900 to-navy-950 text-left flex flex-row items-baseline gap-1.5 border shadow-sm transition-all duration-150 ${
                    ratesSuspended
                      ? 'border-slate-700 cursor-not-allowed'
                      : sellingOos
                      ? 'opacity-55 grayscale-[35%] cursor-not-allowed border-amber-400/60'
                      : `border-gold-500/45 hover:border-gold-400 hover:shadow-md cursor-pointer ${
                          activeSlabAction === 'buy' ? 'ring-2 ring-gold-400 border-gold-300' : ''
                        }`
                  }`}
                >
                  {/* Label and figure read as one line now, the way the
                      desk writes a rate. The status dot only appears when
                      there is something to say -- suspended, or out of
                      stock -- so the ordinary rate stays uncluttered
                      without losing the warning. */}
                  <span className="text-[11px] sm:text-xs font-bold tracking-[0.14em] uppercase text-gold-300 flex items-center gap-1.5 shrink-0">
                    {(sellingOos || ratesSuspended) && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    )}
                    <span>BUY:</span>
                  </span>
                  <span
                    className={`${
                      ratesSuspended || sellingOos ? '' : 'rate-blink '
                    }text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-gold-300 tracking-tight leading-tight`}
                  >
                    ₹{Number(prod.baseBuyRate).toFixed(2)}
                  </span>
                </button>
              </div>

              {ratesSuspended && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-transparent cursor-not-allowed"
                >
                  <span className="px-4 py-1.5 rounded-lg text-xs sm:text-sm font-black uppercase tracking-widest bg-transparent text-red-600 border-2 border-red-600">
                    SUSPENDED
                  </span>
                </div>
              )}
            </div>

            {!ratesSuspended && (
              <div className="flex flex-col items-end gap-1">
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border inline-flex items-center gap-1.5 ${
                    !anyOutOfStock
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                      : bothOutOfStock
                      ? 'bg-rose-50 text-rose-700 border-rose-300'
                      : 'bg-amber-50 text-amber-800 border-amber-300'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      !anyOutOfStock
                        ? 'bg-emerald-500 animate-pulse'
                        : bothOutOfStock
                        ? 'bg-rose-500'
                        : 'bg-amber-500'
                    }`}
                  />
                  <span>{stockLabelText}</span>
                </span>
                {/* The badge names the side that is shut; it does not say
                    what the client can still do, and "selling" reads from
                    the desk's side of the counter, not theirs. Spelled out
                    for the one-sided cases, which are the only ones the
                    stock prompt can now produce. */}
                {sellingOos !== purchasingOos && (
                  <span className="text-[10px] font-semibold text-amber-800 text-right leading-snug max-w-[220px]">
                    {sellingOos
                      ? "You can't buy from us, only you can sell to us."
                      : "You can't sell to us, only you can buy from us."}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {activeSlabAction === 'buy' && hasBuySlabs && (
          <div className="space-y-3 pt-1">
            <div>
              <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-navy-900 mb-1.5 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-gold-500" />
                <span>BUY RATE SLABS (DISPLAY ONLY)</span>
              </h3>
              <div className="overflow-x-auto rounded-2xl border-2 border-gold-500/45 bg-white shadow-md">
                <table className="w-full table-fixed border-collapse text-xs">
                  <thead className="bg-gradient-to-r from-navy-950 via-navy-900 to-navy-950 text-gold-300 uppercase tracking-wider text-[11px]">
                    <tr>
                      <th className="w-[26%] px-3 py-2.5 text-center border-b border-r border-gold-500/25">Slab</th>
                      <th className="w-[44%] px-3 py-2.5 text-center border-b border-r border-gold-500/25">Quantity Range</th>
                      <th className="w-[30%] px-3 py-2.5 text-center border-b border-gold-500/25">Rate (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prod.buySlabs.map((s) => {
                      const isActiveMatch = !compactBoard && matchedBuySlab?.id === s.id && previewValid;
                      return (
                        <tr
                          key={s.id}
                          className={`transition-colors ${
                            isActiveMatch
                              ? 'bg-amber-50/95 ring-1 ring-inset ring-gold-400/70'
                              : 'even:bg-slate-50/70 hover:bg-amber-50/40'
                          }`}
                        >
                          <td className="px-3 py-2 text-center font-bold text-navy-900 border-b border-r border-slate-300">
                            <span className="inline-flex items-center gap-1.5">
                              <span>{s.label}</span>
                              {isActiveMatch && (
                                <span className="px-1.5 py-0.5 rounded bg-gold-400/30 text-navy-950 text-[9px] font-extrabold uppercase">
                                  Active
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-center text-slate-700 font-medium border-b border-r border-slate-300">
                            {s.rangeText}
                          </td>
                          <td className="px-3 py-2 text-center font-mono tabular-nums font-extrabold text-sm sm:text-base text-emerald-700 border-b border-slate-300">
                            ₹{getSlabEffectiveRate(prod, s, false).toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {!compactBoard && (
              <div className="max-w-2xl p-3.5 rounded-2xl bg-gradient-to-br from-navy-950 via-navy-900 to-navy-950 text-white border border-gold-500/50 shadow-lg space-y-2.5 text-xs">
                <div className="flex items-center justify-between border-b border-gold-500/25 pb-2">
                  <div className="font-extrabold text-gold-300 text-xs sm:text-sm uppercase tracking-wider flex items-center gap-1.5">
                    <span>💰</span>
                    <span>BUY {prod.name}</span>
                  </div>
                  {matchedBuySlab && (
                    <span className="px-2 py-0.5 rounded-full bg-gold-400/20 border border-gold-400/40 text-gold-200 font-bold text-[10px] uppercase">
                      {matchedBuySlab.label} Selected
                    </span>
                  )}
                </div>
                {prod.buySuspended ? (
                  <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-400/50 text-rose-200 font-bold">
                    ⛔ Buying rates are temporarily suspended by Admin.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-gold-200 mb-1">
                          Enter Desired Quantity
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={buyQty}
                          onChange={(e) => {
                            const val = e.target.value;
                            setBuyQty(val);
                            const matched = findMatchingSlab(prod.buySlabs, val);
                            if (matched) setBuySlabId(matched.id);
                          }}
                          placeholder="e.g., 10000"
                          className="no-spinner w-full px-2.5 py-1.5 text-xs border border-gold-500/40 rounded-lg bg-navy-800/90 text-white placeholder-slate-400 font-mono focus:outline-none focus:border-gold-400"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gold-200 mb-1">
                          Auto-Selected Slab
                        </label>
                        <div
                          className={`w-full px-2.5 py-1.5 text-xs border rounded-lg font-semibold truncate ${
                            matchedBuySlab
                              ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                              : buyQtyEntered
                              ? 'bg-rose-500/15 border-rose-400/45 text-rose-200'
                              : 'bg-navy-800/60 border-gold-500/25 text-slate-400 font-normal'
                          }`}
                        >
                          {matchedBuySlab
                            ? `${matchedBuySlab.label}: ${matchedBuySlab.rangeText} (@ ₹${previewRate.toFixed(2)})`
                            : buyQtyEntered
                            ? 'Enter valid quantity to match slab'
                            : '—'}
                        </div>
                      </div>
                    </div>
                    {prod.id === 'aed' && (
                      <div className="max-w-xs">
                        <label className="block text-[11px] font-semibold text-gold-200 mb-1">
                          AED Delivery / Collection City
                        </label>
                        <input
                          type="text"
                          value={aedBuyCity}
                          onChange={(e) => setAedBuyCity(e.target.value)}
                          placeholder="e.g., Dubai (DXB)"
                          className="w-full px-2.5 py-1.5 text-xs border border-gold-500/40 rounded-lg bg-navy-800/90 text-white placeholder-slate-400 focus:outline-none focus:border-gold-400"
                        />
                      </div>
                    )}
                    <div className="p-2.5 rounded-xl bg-navy-900/95 border border-gold-500/40 text-xs">
                      {!previewValid ? (
                        buyQtyEntered ? (
                          <span className="text-rose-300 font-semibold text-[11px]">
                            ⚠️ Enter a valid quantity within the available slab ranges above.
                          </span>
                        ) : (
                          <span className="text-slate-400 text-[11px]">
                            Enter your quantity above to see the applicable slab, rate and amount.
                          </span>
                        )
                      ) : (
                        (() => {
                          const totalPayable = previewQty * previewRate;
                          const formattedTotal = Number(totalPayable).toLocaleString('en-IN', {
                            minimumFractionDigits: totalPayable % 1 === 0 ? 0 : 2,
                            maximumFractionDigits: 2,
                          });
                          return (
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 border-b border-navy-800 pb-1">
                                <span>
                                  Applied Slab: <strong className="text-gold-300">{matchedBuySlab.label}</strong> ({matchedBuySlab.rangeText})
                                </span>
                                <span className="font-mono">Rate: ₹{previewRate.toFixed(2)}</span>
                              </div>
                              <div className="font-mono text-xs text-slate-100 leading-relaxed">
                                <span className="text-gold-300 font-sans font-bold">Amount Payable</span> ={' '}
                                <span>Rate ({previewRate.toFixed(2)})</span> ×{' '}
                                <span>Quantity ({previewQty.toLocaleString('en-IN')})</span> ={' '}
                                <strong className="text-emerald-300 text-sm font-extrabold">
                                  {formattedTotal} ₹
                                </strong>
                              </div>
                            </div>
                          );
                        })()
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <ActionButton
                        onClick={() => handleProceedBuy(prod)}
                        busyLabel="⏳ Sending request..."
                        doneLabel="✅ Request sent"
                        className="px-4 py-2 rounded-xl gold-gradient text-navy-950 font-extrabold text-xs shadow hover:brightness-105 transition"
                      >
                        {prod.id === 'aed' ? '🔔 NOTIFY ADMIN & REQUEST AED BUY TOKEN →' : 'Proceed to BUY →'}
                      </ActionButton>
                      {prod.id === 'aed' && (
                        <span className="flex-1 min-w-[180px] text-[11px] font-bold uppercase tracking-wide text-gold-300 leading-snug">
                          After pressing Notify Admin tab you can see your purchase in Pending Purchase.
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {activeSlabAction === 'sell' && hasSellSlabs && (
          <div className="pt-2 border-t space-y-2.5 text-xs">
            <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-navy-900 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>CLIENT SELL RATES</span>
            </h3>
            <div className="overflow-x-auto rounded-2xl border-2 border-gold-500/45 bg-white shadow-md">
              <table className="w-full table-fixed border-collapse text-xs">
                <thead className="bg-gradient-to-r from-navy-950 via-navy-900 to-navy-950 text-gold-300 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="w-[26%] px-3 py-2.5 text-center border-b border-r border-gold-500/25">Slab</th>
                    <th className="w-[44%] px-3 py-2.5 text-center border-b border-r border-gold-500/25">Quantity Range</th>
                    <th className="w-[30%] px-3 py-2.5 text-center border-b border-gold-500/25">Our Buying Rate (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {prod.sellSlabs.map((s) => {
                    const isSellMatch = !compactBoard && prod.id === 'aed' && matchedSellSlab?.id === s.id && Number(aedSellQty || 0) > 0;
                    return (
                      <tr
                        key={s.id}
                        className={`transition-colors ${
                          isSellMatch
                            ? 'bg-emerald-50/90 ring-1 ring-inset ring-emerald-400/70'
                            : 'even:bg-slate-50/70 hover:bg-amber-50/40'
                        }`}
                      >
                        <td className="px-3 py-2 text-center font-bold text-navy-900 border-b border-r border-slate-300">
                          {s.label}
                        </td>
                        <td className="px-3 py-2 text-center text-slate-700 font-medium border-b border-r border-slate-300">
                          {s.rangeText}
                        </td>
                        <td className="px-3 py-2 text-center font-mono tabular-nums font-extrabold text-sm sm:text-base text-navy-900 border-b border-slate-300">
                          ₹{getSlabEffectiveRate(prod, s, true).toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {prod.sellNote && (
              // Centred: this notice sits under the sell slabs and reads as a
              // statement to the client, not as a label for the row above it.
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 font-semibold text-center">
                {prod.sellNote}
              </div>
            )}
            {prod.id === 'aed' && prod.disclaimer && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold">
                ⚠️ {prod.disclaimer}
              </div>
            )}
          </div>
        )}

        {activeSlabAction === 'sell' && !compactBoard && prod.id === 'aed' && (
          <div className="max-w-2xl p-3.5 rounded-2xl bg-gradient-to-br from-navy-950 via-navy-900 to-navy-950 text-white border border-gold-500/50 shadow-lg space-y-2.5 text-xs">
            <div className="flex items-center justify-between border-b border-gold-500/25 pb-2">
              <div className="font-extrabold text-gold-300 text-xs sm:text-sm uppercase tracking-wider">
                Selling in DXB &amp; Payment in India — Yes
              </div>
              {matchedSellSlab && (
                <span className="px-2 py-0.5 rounded-full bg-gold-400/20 border border-gold-400/40 text-gold-200 font-bold text-[10px] uppercase">
                  {matchedSellSlab.label} Selected
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-gold-200 mb-1">AED Amount</label>
                <input
                  type="number"
                  min="1"
                  value={aedSellQty}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAedSellQty(val);
                    const matched = findMatchingSlab(prod.sellSlabs, val);
                    if (matched) setAedSellSlabId(matched.id);
                  }}
                  placeholder="e.g., 25000"
                  className="no-spinner w-full px-2.5 py-1.5 text-xs rounded-lg bg-navy-800/90 border border-gold-500/40 text-white font-mono focus:outline-none focus:border-gold-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gold-200 mb-1">Auto-Selected SELL Slab</label>
                <div
                  className={`w-full px-2.5 py-1.5 text-xs rounded-lg border font-semibold truncate ${
                    matchedSellSlab
                      ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                      : sellQtyEntered
                      ? 'bg-rose-500/15 border-rose-400/45 text-rose-200'
                      : 'bg-navy-800/60 border-gold-500/25 text-slate-400 font-normal'
                  }`}
                >
                  {matchedSellSlab
                    ? `${matchedSellSlab.label}: ${matchedSellSlab.rangeText} (@ ₹${getSlabEffectiveRate(prod, matchedSellSlab, true).toFixed(2)})`
                    : sellQtyEntered
                    ? 'Enter valid AED quantity'
                    : '—'}
                </div>
              </div>
            </div>
            {matchedSellSlab && Number(aedSellQty || 0) > 0 && (() => {
              const sellQtyNum = Number(aedSellQty || 0);
              const sellRateNum = getSlabEffectiveRate(prod, matchedSellSlab, true);
              const sellTotal = sellQtyNum * sellRateNum;
              const formattedSellTotal = Number(sellTotal).toLocaleString('en-IN', {
                minimumFractionDigits: sellTotal % 1 === 0 ? 0 : 2,
                maximumFractionDigits: 2,
              });
              return (
                <div className="p-2.5 rounded-xl bg-navy-900/95 border border-gold-500/40 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 border-b border-navy-800 pb-1">
                    <span>
                      Applied Slab: <strong className="text-gold-300">{matchedSellSlab.label}</strong> ({matchedSellSlab.rangeText})
                    </span>
                    <span className="font-mono">Rate: ₹{sellRateNum.toFixed(2)}</span>
                  </div>
                  <div className="font-mono text-xs text-slate-100 leading-relaxed">
                    <span className="text-gold-300 font-sans font-bold">Amount Receivable</span> ={' '}
                    <span>Rate ({sellRateNum.toFixed(2)})</span> ×{' '}
                    <span>Quantity ({sellQtyNum.toLocaleString('en-IN')})</span> ={' '}
                    <strong className="text-emerald-300 text-sm font-extrabold">{formattedSellTotal} ₹</strong>
                  </div>
                </div>
              );
            })()}
            {/* ---- How the client wants to RECEIVE the India payment ---- */}
            <div className="pt-1 border-t border-gold-500/25 space-y-2.5">
              {/* Rates on the board are Delhi cash rates. */}
              <div className="p-2.5 rounded-xl bg-amber-400/10 border border-amber-400/40 text-amber-100 text-[11px] font-semibold leading-relaxed">
                The slab rates displayed above apply to cash payments in Delhi. If your receiving
                payment city is not Delhi and you want payment in your city, please fill in your city
                details and send them to the admin for applicable charges.
              </div>

              {/* Cash payout: the city is the only thing we need from the client. */}
              <div className="p-3 rounded-2xl bg-navy-900/80 border border-emerald-400/45 space-y-2">
                <div>
                  <label className="block text-[11px] font-semibold text-gold-200 mb-1">
                    In which city of India do you need payment?
                  </label>
                  <input
                    list="sstt-supported-india-cities"
                    value={aedCashCity}
                    onChange={(e) => setAedCashCity(e.target.value)}
                    placeholder="Type your city, e.g., Delhi"
                    className={sellFieldCls}
                  />
                  <datalist id="sstt-supported-india-cities">
                    {(platformStatus.supportedIndianCities || []).map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <ActionButton
                  onClick={() => submitAedSellRequest('Cash in India')}
                  busyLabel="⏳ Sending to Admin..."
                  doneLabel="✅ Sent to Admin"
                  className="w-full px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-extrabold text-xs shadow transition"
                >
                  📤 Send to Admin
                </ActionButton>
                <div className="text-[10px] text-slate-400 leading-relaxed">
                  If your city is not Delhi, Admin will reply with the charges for your city. Those
                  charges are taken off the amount you receive.
                </div>
              </div>

              {/* ---- OR divider ---- */}
              <div className="flex items-center gap-2">
                <span className="flex-1 h-px bg-gold-500/25" />
                <span className="text-[10px] font-extrabold text-gold-300 uppercase tracking-wider">OR</span>
                <span className="flex-1 h-px bg-gold-500/25" />
              </div>

              {/* Bank / UPI payout is arranged over chat, so no account fields
                  are collected on this screen any more. */}
              <div className="p-3 rounded-2xl bg-navy-900/80 border border-sky-400/45 space-y-2">
                <div className="font-extrabold text-sky-200 text-[11px] uppercase tracking-wider border-b border-sky-400/20 pb-1.5">
                  Client wants to receive payment in bank account or by UPI.
                </div>
                <div className="p-2.5 rounded-xl bg-sky-400/10 border border-sky-400/40 text-sky-100 text-[11px] font-semibold leading-relaxed">
                  If you want payment in your Indian bank account, you will be paid ₹0.50 less than the
                  displayed rate. To get money in your Indian account, chat with admin for further
                  details.
                </div>
                {/* A message box for this sale, and nothing else.
                    It used to be a chat box wired to the support chatbot: it
                    showed the whole support thread, so sending a UPI detail
                    made the chatbot appear inside this panel, and the Admin
                    was notified in Chatbot Logs rather than here. It also
                    inherited this panel's white text onto a white field, so
                    the client could not see what they were typing.
                    Now it sends an AED SELL request the same way the city box
                    above does, and the conversation carries on in the order. */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-sky-200">
                    Your UPI ID or bank account details
                  </label>
                  <textarea
                    rows={3}
                    value={aedUpiNote}
                    onChange={(e) => setAedUpiNote(e.target.value)}
                    placeholder="e.g. name@upi — or your account number, IFSC, bank and account holder name"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-navy-800/90 border border-sky-400/40 text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-300 resize-y"
                  />
                  <ActionButton
                    onClick={() => submitAedSellRequest('Bank / UPI Transfer')}
                    busyLabel="⏳ Sending to Admin..."
                    doneLabel="✅ Sent to Admin"
                    className="w-full px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-navy-950 font-extrabold text-xs shadow transition"
                  >
                    📤 Send to Admin
                  </ActionButton>
                  <div className="text-[10px] text-slate-400 leading-relaxed">
                    This goes to the Admin as an AED SELL request. You will find it under Pending,
                    and the two of you carry on the conversation there.
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {prod.id !== 'aed' && prod.disclaimer && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold">
            ⚠️ {prod.disclaimer}
          </div>
        )}
      </div>
    );
  };

  // What the Admin has sent on this order that the client has not opened
  // yet. A domestic transfer has carried this badge for a while; a purchase
  // or a sale did not, so a reply that arrived while the app was closed left
  // no mark anywhere on the order and the client had to open each one to
  // find it. The status pill says where an order stands, never that
  // something new arrived on it.
  const unreadNotifIdsFor = (refId) =>
    (notifications || []).filter((n) => n.unread && n.refId === refId).map((n) => n.id);

  const renderUnreadBadge = (unreadIds) =>
    unreadIds.length > 0 ? (
      <span
        title="Admin has sent you a new message or update on this order"
        className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-bold animate-pulse"
      >
        🔔 {unreadIds.length}
      </span>
    ) : null;

  const renderClientAedTwoWayTokenCard = (kind, item) => {
    const isBuy = kind === 'buy';
    const title = isBuy ? item.productName : item.type;
    const totalDisplay = isBuy ? formatINR(item.totalAmount) : formatINR(item.totalInr);
    const qtyDisplay = isBuy
      ? `${Number(item.quantity || 0).toLocaleString('en-IN')} AED • Delivery: ${item.pickupCity || 'Dubai (DXB)'}`
      : `${Number(item.amountForeign || 0).toLocaleString('en-IN')} AED • Settlement: ${item.settlementMode} (${item.city})`;
    const originLabel = isBuy ? `${item.indiaPaymentCity || 'Delhi'} Payment Token` : 'DXB Handover Token';
    const destLabel = isBuy ? `AED Receiving Token (${item.pickupCity || 'Dubai DXB'})` : `India Receiving Token (${item.city || 'India'})`;
    const key = `${kind}-${item.id}`;
    const isTxOpen = Boolean(expandedTxIds[key]);
    const unreadIds = unreadNotifIdsFor(item.id);
    const { preToken: preConvo, postToken: postConvo } = splitConversationStages(item.aedConversation);
    // A sell pays the client out, so the city charge is deducted from what
    // they receive rather than added to what they owe.
    const chargeCalc = getChargesTotalBreakdown(
      item.charges,
      isBuy ? item.totalAmount : item.totalInr,
      '',
      !isBuy
    );
    const cityState = aedCityInputs[item.id] || {};
    const rawDestForm = destTokenForms[key] || { city: isBuy ? item.pickupCity || 'Dubai (DXB)' : item.city || 'Jaipur' };
    // Step 2B: start Amount at the figure this order is for, so the client
    // does not retype something the order already knows. Checking for
    // undefined rather than falsiness means a client who deliberately clears
    // the box keeps it clear instead of having the default snap back.
    //
    // The two directions want opposite currencies, and a sell was getting the
    // wrong one. On a BUY the client is collecting AED in Dubai, so the token
    // they send is the AED they need. On a SELL they hand AED over in Dubai
    // and are paid in India, so the token they send is the rupees they
    // receive -- after the slab, and after the city or bank charge is taken
    // off. It was showing the AED quantity instead, so a 5000 AED order read
    // "5000" where it should have read the rupee payout.
    const destPayoutInr = chargeCalc ? chargeCalc.totalAmount : item.totalInr;
    const defaultDestAmount = String(
      isBuy
        ? item.quantity ?? ''
        : (Number(destPayoutInr) > 0 ? formatINR(destPayoutInr) : '')
    );
    const destForm =
      rawDestForm.amount === undefined ? { ...rawDestForm, amount: defaultDestAmount } : rawDestForm;
    // Bank payout: Admin sends the details back for confirmation instead of a second cash token.
    const isBankPayout = !isBuy && (item.settlementMode || '').toLowerCase().includes('bank');

    return (
      <div key={key} className="rounded-xl border border-amber-300 bg-slate-50/70 p-3 space-y-2.5 text-xs">
        <div className={`flex flex-wrap justify-between items-center gap-2 ${isTxOpen ? 'border-b pb-2' : ''}`}>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="font-mono font-bold px-2 py-0.5 rounded bg-navy-900 text-gold-300">{item.id}</span>
            <strong className="text-sm text-navy-900">{title}</strong>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {/* Only while the order is pending, and only before any money
                has been put against it: once a receipt is up, the order is
                the Admin's business too and is cancelled from inside it. */}
            {activeView === 'pending' && !item.paymentReceiptUploaded && (
              <DeleteOrderButton
                onDelete={() => (isBuy ? onCancelBuyOrder?.(item.id) : onCancelSellOrder?.(item.id))}
              />
            )}
            {/* In Completed the first button is Delete, so the order reads
                Delete, View, amount. This is not a cancellation: the deal
                is done and the admin keeps the record. */}
            {activeView === 'settled' && (
              <DeleteOrderButton
                onDelete={() => (isBuy ? onDeleteBuyOrder?.(item.id) : onDeleteSellOrder?.(item.id))}
              />
            )}
            <button
              type="button"
              onClick={() => {
                // Opening the order is the client reading what arrived on
                // it, so the badge clears here rather than only from the
                // Notifications screen.
                if (!isTxOpen && unreadIds.length > 0) onMarkNotificationsRead?.(unreadIds);
                toggleTxExpanded(key);
              }}
              className={`px-3 py-1 rounded-xl text-[11px] font-bold border transition inline-flex items-center gap-1 ${
                isTxOpen
                  ? 'bg-navy-900 text-gold-300 border-navy-900'
                  : 'bg-white hover:bg-slate-100 text-navy-900 border-slate-300'
              }`}
            >
              <span>View</span>
              <span>{isTxOpen ? '▲' : '▼'}</span>
            </button>
            <span className="font-bold text-emerald-700 text-sm">{totalDisplay}</span>
            {renderUnreadBadge(unreadIds)}
          </div>
        </div>
        <TxTimestamps item={item} />
        {isTxOpen && (
          <>
        <div className="text-slate-700 font-medium">{qtyDisplay}</div>

        {item.adminNote && (
          <div className="p-2.5 rounded-xl bg-white border border-amber-300 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-navy-900">
                📢 Admin Notice{' '}
                {item.charges && <span className="text-rose-700">• Extra Charge: {item.charges}</span>}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPanelMinimized(`notice-${key}`, true)}
                  className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold ${
                    minimizedPanels[`notice-${key}`]
                      ? 'bg-navy-900 text-gold-300 border-navy-900'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                  }`}
                >
                  — Minimize
                </button>
                <button
                  type="button"
                  onClick={() => setPanelMinimized(`notice-${key}`, false)}
                  className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold ${
                    !minimizedPanels[`notice-${key}`]
                      ? 'bg-navy-900 text-gold-300 border-navy-900'
                      : 'bg-amber-50 hover:bg-amber-100 text-navy-900 border-amber-300'
                  }`}
                >
                  ⤢ Maximize
                </button>
              </div>
            </div>
            {!minimizedPanels[`notice-${key}`] && (
              <div className="space-y-1.5">
                <div className="p-2 rounded-lg bg-amber-50 text-navy-950 font-semibold border border-amber-200">
                  {item.adminNote}
                </div>
              </div>
            )}
          </div>
        )}

        {(item.charges || chargeCalc) && (
          <div className="p-3 rounded-xl bg-gradient-to-r from-navy-950 via-navy-900 to-navy-950 text-white border border-gold-500/45 shadow-sm space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gold-500/25 pb-1.5">
              <span className="font-extrabold text-gold-300 text-[11px] uppercase tracking-wider">
                {isBuy ? '💳 Total Payable Amount' : '💰 Net Payout to You'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  item.clientAgreed
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                    : 'bg-amber-500/20 text-gold-200 border border-gold-400/40'
                }`}
              >
                {item.clientAgreed ? '✔ Payment Confirmed' : '⏳ Awaiting Confirmation'}
              </span>
            </div>
            {chargeCalc ? (
              <div className="text-xs font-mono leading-relaxed">
                <span>
                  {isBuy ? 'AED Purchase Amount' : 'AED Amount'} ({formatINR(chargeCalc.realAmount)})
                </span>{' '}
                {chargeCalc.deducted ? '−' : '+'}{' '}
                <span>
                  {chargeCalc.deducted ? 'City Charges' : 'Service Charge'} (
                  {formatINR(chargeCalc.chargesAmount)})
                </span>{' '}
                ={' '}
                <strong className="text-emerald-300 text-sm font-extrabold">
                  {chargeCalc.deducted ? 'Net Payout' : 'Total Payable Amount'}:{' '}
                  {formatINR(chargeCalc.totalAmount)}
                </strong>
              </div>
            ) : (
              <div className="text-xs leading-relaxed">
                <span>
                  {isBuy ? 'AED Purchase Amount' : 'AED Amount'}:{' '}
                  <strong className="font-mono">{totalDisplay}</strong>
                </span>{' '}
                {isBuy ? '+' : '−'}{' '}
                <span>
                  {isBuy ? 'Service Charge' : 'City Charges'}:{' '}
                  <strong className="text-gold-300">{item.charges}</strong>
                </span>
              </div>
            )}
          </div>
        )}

        {/* The charges conversation is rendered once, below the charge card.
            It used to appear here as well, so the same thread was drawn twice
            on one screen and overflowed the page. */}

        {isBuy && !item.indiaPaymentCity && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
            <div className="font-bold text-navy-900">
              📍 Which city in India will you give payment in? (Displayed rates are Ex-Delhi)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <input
                value={cityState.city || ''}
                onChange={(e) =>
                  setAedCityInputs((p) => ({ ...p, [item.id]: { ...(p[item.id] || {}), city: e.target.value } }))
                }
                placeholder="e.g., Delhi, Mumbai, Jaipur..."
                className="px-2.5 py-1.5 border rounded-lg bg-white"
              />
              <input
                value={cityState.note || ''}
                onChange={(e) =>
                  setAedCityInputs((p) => ({ ...p, [item.id]: { ...(p[item.id] || {}), note: e.target.value } }))
                }
                placeholder="Optional message to Admin"
                className="px-2.5 py-1.5 border rounded-lg bg-white"
              />
            </div>
            <button
              onClick={() => onSubmitAedCity(item.id, cityState.city || '', cityState.note || '')}
              className="px-4 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold"
            >
              Send Payment City to Admin
            </button>
          </div>
        )}

        {item.status === 'Cancelled' ? (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 font-bold">
            ❌ Request Declined / Cancelled — This order is closed.
          </div>
        ) : !item.charges &&
          !item.adminNote &&
          !item.clientAgreed &&
          !item.originToken &&
          (!isBuy || item.indiaPaymentCity) ? (
          <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 font-semibold flex flex-wrap items-center justify-between gap-2">
            <span>🔔 Notification sent to Admin! Please wait for Admin&apos;s reply &amp; quote...</span>
            {!item.paymentReceiptUploaded && (
              <button
                type="button"
                onClick={() => (isBuy ? onCancelBuyOrder?.(item.id) : onCancelSellOrder?.(item.id))}
                className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px]"
              >
                ❌ Decline / Cancel
              </button>
            )}
          </div>
        ) : item.charges || item.adminNote || item.clientAgreed || item.originToken ? (
          !item.clientAgreed ? (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
              <div className="font-bold text-navy-900">Proceed for Payment — Fund Disclaimer:</div>
              <p className="text-amber-950">
                First you have to complete payment/handover against Admin&apos;s token
                {item.charges ? (
                  <>
                    {' '}
                    (including charge: <strong>{item.charges}</strong>)
                  </>
                ) : null}
                , then you will receive your funds/AED at the destination. Do you agree to proceed?
              </p>
              {chargeCalc && (
                <div className="p-2.5 rounded-lg bg-white border border-emerald-300 text-emerald-950 font-bold">
                  {/* On a sell the charges come off what the client receives.
                      This line read "+ Service Charge = Total Payable" against
                      the deducted figure, directly under a NET PAYOUT line
                      giving the same number: two contradictory accounts of the
                      same money, one of them telling the client to pay it. */}
                  {chargeCalc.deducted ? (
                    <>
                      💰 AED Amount ({formatINR(chargeCalc.realAmount)}) − City Charges ({formatINR(chargeCalc.chargesAmount)}) ={' '}
                      <strong className="text-navy-900">Net Payout to You: {formatINR(chargeCalc.totalAmount)}</strong>
                    </>
                  ) : (
                    <>
                      💰 {isBuy ? 'AED Purchase Amount' : 'AED Amount'} ({formatINR(chargeCalc.realAmount)}) + Service Charge ({formatINR(chargeCalc.chargesAmount)}) ={' '}
                      <strong className="text-navy-900">Total Payable: {formatINR(chargeCalc.totalAmount)}</strong>
                    </>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => (isBuy ? onAgreeAedBuy(item.id) : onAgreeSellOrder(item.id))}
                  className="px-4 py-2 rounded-xl gold-gradient text-navy-950 font-bold shadow-sm"
                >
                  {chargeCalc?.deducted ? '✅ Yes, I Agree to Proceed' : '✅ Yes, I Agree for the Payment'}
                  {chargeCalc ? ` (${formatINR(chargeCalc.totalAmount)})` : ''}
                </button>
                {!item.paymentReceiptUploaded && (
                  <button
                    type="button"
                    onClick={() => (isBuy ? onCancelBuyOrder?.(item.id) : onCancelSellOrder?.(item.id))}
                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold"
                  >
                    ❌ Decline / Cancel
                  </button>
                )}
              </div>
            </div>
          ) : !item.originToken ? (
            <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 font-semibold">
              ⏳ Agreed! Waiting for Admin to issue your 7-Field {originLabel}...
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5">
              <div className="p-3 rounded-xl bg-navy-900 text-white border border-gold-500/40 space-y-2">
                <div className="flex flex-wrap justify-between items-center gap-1.5">
                  <span className="font-bold text-gold-300">Admin {originLabel}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => copyTextToClipboard(format7FieldTokenText(item.originToken), originLabel, showToast)}
                      className="px-2.5 py-1 rounded-lg gold-gradient text-navy-950 font-bold text-[11px]"
                    >
                      📋 Copy Token
                    </button>
                    <button
                      onClick={() =>
                        shareTokenTextViaWhatsApp(
                          format7FieldTokenText(item.originToken),
                          `${originLabel} (${item.id})`,
                          showToast
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                    >
                      📲 Share via WhatsApp
                    </button>
                  </div>
                </div>
                <div className="font-mono text-[11px] space-y-0.5 text-slate-200">
                  <div>1. Denomination: {item.originToken.denomination}</div>
                  <div>2. Serial: {item.originToken.serial}</div>
                  <div>3. Name: {item.originToken.name}</div>
                  <div>4. Mobile number: {item.originToken.mobile}</div>
                  <div>5. City: {item.originToken.city}</div>
                  <div>6. Amount: {item.originToken.amount}</div>
                  <div>7. Remark: {item.originToken.remark}</div>
                </div>
                <div className="pt-2 border-t border-gold-500/20 space-y-1.5">
                  <div className="font-bold text-gold-300">Step 2A: Upload Paid Token Image</div>
                  {renderTokenImageUploadControls({
                    stageKey: `${kind}-receipt-${item.id}`,
                    label: `Paid Token Image (${item.id})`,
                    dark: true,
                    uploaded: item.paymentReceiptUploaded,
                    uploadedFileName: item.paymentReceiptFileName,
                    uploadedPreviewUrl: item.paymentReceiptPreviewUrl,
                    note:
                      'Once you upload your payment token image, please save it. You can verify or edit your token image right here. After sending the token image to the admin, your purchase will appear in the Unsettled section — please check Unsettled for further updates on your purchase. Below is the AED receiving token, which you can fill out here and send to the admin, or fill out in the Unsettled section and send to the admin.',
                    onSend: (file) =>
                      isBuy ? onUploadBuyReceipt(item.id, file) : onUploadSellReceipt(item.id, file),
                  })}
                </div>
              </div>

              {item.paymentConfirmedByAdmin && (
                <div className="p-3 rounded-xl bg-emerald-100 border-2 border-emerald-500 text-emerald-950 space-y-1 shadow-sm">
                  <div className="font-extrabold text-emerald-900 flex items-center gap-1.5">
                    <span>✅</span>
                    <span>Payment Confirmed by Admin</span>
                  </div>
                  <div className="font-semibold leading-relaxed">
                    {formatPaymentConfirmedBannerText(item, isBuy)}
                  </div>
                  {item.destinationToken && (
                    <div className="text-[11px] font-bold text-emerald-800">
                      ✔ Once the admin receives your AED receiving token and your payment is
                      confirmed, you can view your payment-received token in the Completed section.
                    </div>
                  )}
                </div>
              )}

              {isBankPayout ? (
                <div className="p-3 rounded-xl bg-sky-50 border-2 border-sky-400 space-y-2">
                  <div className="font-extrabold text-navy-900">
                    Step 2B: Confirm Your Bank Account for Payment
                  </div>
                  {!item.bankDetailsSentToClient ? (
                    <div className="text-slate-600">
                      ⏳ Admin will send your bank details here for a final check. No second token is
                      needed for a bank payment.
                    </div>
                  ) : (
                    <>
                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 font-bold">
                        📢 Admin: "Please confirm and check your details."
                      </div>
                      <div className="p-2.5 rounded-lg bg-white border border-sky-300 font-mono text-[11px] space-y-0.5">
                        {item.upiDetails && <div>UPI: {item.upiDetails}</div>}
                        {item.accountHolderName && <div>Account Holder: {item.accountHolderName}</div>}
                        {item.bankAccountNumber && <div>Account No: {item.bankAccountNumber}</div>}
                        {item.bankIfsc && <div>IFSC: {item.bankIfsc}</div>}
                        {item.bankName && <div>Bank: {item.bankName}</div>}
                        {item.bankBranch && <div>Branch: {item.bankBranch}</div>}
                      </div>
                      {item.bankDetailsConfirmedByClient ? (
                        <div className="p-2.5 rounded-lg bg-emerald-100 border border-emerald-400 text-emerald-900 font-extrabold">
                          ✅ Confirmed — Admin will transfer the payment to this account and upload the
                          receipt here.
                        </div>
                      ) : (
                        <>
                          <div className="text-[11px] text-slate-600 leading-relaxed">
                            Check every digit. Admin pays to exactly these details. If anything is wrong,
                            tell Admin in the chat below instead of confirming.
                          </div>
                          {/* Locked while it is in flight. This confirms where
                              real money is sent, and a second press during a
                              slow moment used to be possible. */}
                          <ActionButton
                            busyLabel="\u23f3 Confirming..."
                            doneLabel="\u2705 Confirmed"
                            onClick={() => onConfirmSellBankDetails?.(item.id)}
                            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold shadow transition"
                          >
                            ✅ OK, Make Payment in This Account
                          </ActionButton>
                        </>
                      )}
                    </>
                  )}
                </div>
              ) : (
              <div className="p-3 rounded-xl bg-white border border-slate-300 space-y-2">
                <div className="font-bold text-navy-900">Step 2B: Upload Your {destLabel}</div>
                {item.destinationToken ? (
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-300 font-mono text-[11px] space-y-0.5">
                    <div className="font-bold text-emerald-900 font-sans">✔ Receiving Token Submitted to Admin:</div>
                    <div>1. Denomination: {item.destinationToken.denomination}</div>
                    <div>2. Serial: {item.destinationToken.serial}</div>
                    <div>3. Name: {item.destinationToken.name}</div>
                    <div>4. Mobile: {item.destinationToken.mobile}</div>
                    <div>5. City: {item.destinationToken.city}</div>
                    <div>6. Amount: {item.destinationToken.amount}</div>
                    <div>7. Remark: {item.destinationToken.remark}</div>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        value={destForm.denomination || ''}
                        onChange={(e) => updateDestForm(key, 'denomination', e.target.value)}
                        placeholder="1. Denomination"
                        className="px-2.5 py-1.5 border rounded-lg bg-slate-50"
                      />
                      <input
                        value={destForm.serial || ''}
                        onChange={(e) => updateDestForm(key, 'serial', e.target.value)}
                        placeholder="2. Serial Number"
                        className="px-2.5 py-1.5 border rounded-lg bg-slate-50 font-mono"
                      />
                      <input
                        value={destForm.name || ''}
                        onChange={(e) => updateDestForm(key, 'name', e.target.value)}
                        placeholder="3. Receiver Name"
                        className="px-2.5 py-1.5 border rounded-lg bg-slate-50"
                      />
                      <input
                        value={destForm.mobile || ''}
                        onChange={(e) => updateDestForm(key, 'mobile', e.target.value)}
                        placeholder="4. Mobile Number"
                        className="px-2.5 py-1.5 border rounded-lg bg-slate-50"
                      />
                      <input
                        value={destForm.city || ''}
                        onChange={(e) => updateDestForm(key, 'city', e.target.value)}
                        placeholder="5. City"
                        className="px-2.5 py-1.5 border rounded-lg bg-slate-50"
                      />
                      <input
                        value={destForm.amount || ''}
                        onChange={(e) => updateDestForm(key, 'amount', e.target.value)}
                        placeholder="6. Amount"
                        className="px-2.5 py-1.5 border rounded-lg bg-slate-50"
                      />
                      <input
                        value={destForm.remark || ''}
                        onChange={(e) => updateDestForm(key, 'remark', e.target.value)}
                        placeholder="7. Remark"
                        className="col-span-2 px-2.5 py-1.5 border rounded-lg bg-slate-50"
                      />
                    </div>
                    <div className="flex justify-end pt-1">
                      <ActionButton
                        onClick={() =>
                          isBuy
                            ? onSubmitAedBuyDestToken(item.id, destForm)
                            : onSubmitSellDestToken(item.id, destForm)
                        }
                        doneLabel="✅ Sent to Admin"
                        className="px-3 py-1.5 rounded-lg gold-gradient text-navy-950 font-bold"
                      >
                        Send Receiving Token to Admin
                      </ActionButton>
                    </div>
                  </>
                )}
              </div>
              )}
            </div>
          )
        ) : null}

        {item.originToken && (
          <OrderChatBox
            title="💬 Chat with Admin (About Generated Tokens)"
            messages={postConvo}
            placeholder="Ask a question about the token, share a number, or message Admin..."
            buttonLabel="Send to Admin"
            minimized={Boolean(minimizedPanels[`posttoken-${key}`])}
            onMinimize={() => setPanelMinimized(`posttoken-${key}`, true)}
            onMaximize={() => setPanelMinimized(`posttoken-${key}`, false)}
            onSend={(txt) =>
              isBuy ? onReplyAedBuy(item.id, txt, 'post_token') : onReplySellOrder(item.id, txt, 'post_token')
            }
          />
        )}

        {item.adminReceivedTokenPhotoName && (
          <div className="p-2.5 rounded-xl bg-white border border-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-navy-900">
              🖼️ Admin Token Photo: <code className="font-mono font-normal">{item.adminReceivedTokenPhotoName}</code>
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() =>
                  onOpenPhotoModal({
                    title: `Admin Token Photo (${item.id})`,
                    subtitle: 'Uploaded by Admin Desk',
                    fileName: item.adminReceivedTokenPhotoName,
                    previewUrl: item.adminReceivedTokenPhotoUrl,
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
              >
                🔍 View
              </button>
              <button
                onClick={() =>
                  downloadTokenOrProofImage(
                    item.adminReceivedTokenPhotoName,
                    item.adminReceivedTokenPhotoUrl,
                    `Admin Token Photo (${item.id})`,
                    'Uploaded by Admin Desk',
                    showToast
                  )
                }
                className="px-2.5 py-1 rounded-lg gold-gradient text-navy-950 font-bold text-[11px]"
              >
                ⬇️ Download
              </button>
              <button
                onClick={() =>
                  shareTokenOrProofViaWhatsApp(
                    `Admin Token Photo (${item.id})`,
                    'Uploaded by Admin Desk',
                    item.adminReceivedTokenPhotoName,
                    item.adminReceivedTokenPhotoUrl,
                    showToast
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
              >
                📲 Share via WhatsApp
              </button>
            </div>
          </div>
        )}

        {item.deliveryScreenshotUploaded && (
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-300 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-emerald-950">
              📸 Completed AED Token Image:{' '}
              <code className="font-mono font-normal">
                {item.deliveryScreenshotFileName || `delivery_proof_${item.id}.png`}
              </code>
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() =>
                  onOpenPhotoModal({
                    title: `Completed AED Token Image (${item.id})`,
                    subtitle: 'AED Settlement Completed',
                    fileName: item.deliveryScreenshotFileName || `delivery_proof_${item.id}.png`,
                    previewUrl: item.deliveryScreenshotPreviewUrl,
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
              >
                🔍 View
              </button>
              <button
                onClick={() =>
                  downloadTokenOrProofImage(
                    item.deliveryScreenshotFileName || `AED_Token_Proof_${item.id}.png`,
                    item.deliveryScreenshotPreviewUrl,
                    `Completed AED Token Image (${item.id})`,
                    'AED Settlement Completed',
                    showToast
                  )
                }
                className="px-2.5 py-1 rounded-lg gold-gradient text-navy-950 font-bold text-[11px]"
              >
                ⬇️ Download Token
              </button>
              <button
                onClick={() =>
                  shareTokenOrProofViaWhatsApp(
                    `Completed AED Token Image (${item.id})`,
                    'AED Settlement Completed',
                    item.deliveryScreenshotFileName || `AED_Token_Proof_${item.id}.png`,
                    item.deliveryScreenshotPreviewUrl,
                    showToast
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
              >
                📲 Share via WhatsApp
              </button>
            </div>
          </div>
        )}
        {/* The single charges / payment stream, directly under the charge card
            so the card reads as part of the same timeline. */}
        {/* Always here, even before the admin has said anything. It used to
            appear only once there was a note or a message to show, so a client
            looking at their bank details had no box to raise a query in and
            used the floating support chatbot instead -- which is a different
            thread, and opened on their old chatbot messages. The step above
            tells them to "tell Admin in the chat below", so the chat below
            has to exist. */}
        {(
          <OrderChatBox
            title={item.originToken ? '💬 Charges / Payment Conversation' : '💬 Chat with Admin (Charges / Payment)'}
            messages={preConvo}
            placeholder="Ask Admin about charges, city cash or bank payment..."
            buttonLabel="Send to Admin"
            minimized={Boolean(minimizedPanels[`bottomconvo-${key}`])}
            onMinimize={() => setPanelMinimized(`bottomconvo-${key}`, true)}
            onMaximize={() => setPanelMinimized(`bottomconvo-${key}`, false)}
            onSend={(txt) => (isBuy ? onReplyAedBuy(item.id, txt) : onReplySellOrder(item.id, txt))}
          />
        )}
          </>
        )}
      </div>
    );
  };

  const starredProducts = liveProducts.filter((p) => starredProductIds.includes(p.id));
  const pinnedCenterHtml =
    starredProducts.length > 0 ? (
      <div className="space-y-3 mb-4">
        <div className="flex items-center justify-between px-1">
          <span className="text-xs font-extrabold uppercase tracking-wider text-navy-900">
            ★ Starred Products (Pinned on Center Screen)
          </span>
          <span className="text-[11px] text-slate-500">Remains visible until unstarred or signed out</span>
        </div>
        {starredProducts.map((sp) => renderSingleProductWorkspace(sp, false))}
      </div>
    ) : null;

  const showSaleCol = txSubTab === 'all' || txSubTab === 'sale';
  const showPurchaseCol = txSubTab === 'all' || txSubTab === 'purchase';
  // Always one column across the full width, never two side by side. On All
  // the two stack instead, so choosing it cannot squeeze either of them.
  const gridCols = 'grid-cols-1';

  return (
    <div className={`flex-1 flex flex-col bg-slate-100 relative ${isMobile ? 'min-h-0 h-full overflow-hidden' : ''}`}>
      {/* Client Top Header */}
      <div className="bg-navy-900 text-white px-4 py-2.5 border-b border-gold-500/30 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setActiveView('home');
                setProfileDropdownOpen(false);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 border ${
                activeView === 'home'
                  ? 'gold-gradient text-navy-950 border-gold-300 shadow'
                  : 'bg-navy-800 hover:bg-navy-700 text-gold-300 border-gold-500/40'
              }`}
            >
              <span>🏠</span>
              <span>Home</span>
            </button>
            <span className="font-display font-bold text-gold-300 text-sm hidden sm:inline">
              S$TT — Sanwariya Seth Trust Trade
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo('notifications')}
              title="Notifications & Order Updates"
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 border ${
                activeView === 'notifications'
                  ? 'gold-gradient text-navy-950 border-gold-300 shadow'
                  : 'bg-navy-800 hover:bg-navy-700 text-gold-300 border-gold-500/40'
              }`}
            >
              <span>🔔</span>
              <span className="hidden sm:inline">Notifications</span>
              {unreadNotifCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold animate-pulse">
                  {unreadNotifCount}
                </span>
              )}
            </button>

          {isMobile && (
            <div className="relative">
              <div className="flex items-center gap-2.5 bg-navy-800 border border-gold-500/50 rounded-2xl px-3.5 py-2 shadow">
                <button onClick={() => setProfileModalOpen(true)} className="flex items-center gap-2.5 text-left">
                  <span className="w-7 h-7 rounded-full gold-gradient text-navy-950 font-extrabold text-sm flex items-center justify-center">
                    {client.username.charAt(0)}
                  </span>
                  <span className="text-sm font-bold text-white">{client.username}</span>
                </button>
                <button
                  onClick={() => setProfileDropdownOpen((o) => !o)}
                  className="px-2.5 py-1 rounded-lg bg-navy-700 text-gold-300 font-extrabold text-sm"
                >
                  {profileDropdownOpen ? '▲' : '▼'}
                </button>
              </div>

              {profileDropdownOpen && (
                <div className="absolute right-0 mt-1.5 w-56 bg-white text-slate-900 rounded-2xl shadow-2xl border border-gold-500/40 py-2 z-40 text-xs font-semibold">
                  <button
                    onClick={() => {
                      setActiveView('notifications');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100 flex items-center justify-between"
                  >
                    <span>🔔 Notifications</span>
                    {unreadNotifCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold">
                        {unreadNotifCount}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('pending');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100 flex items-center gap-2"
                  >
                    <span>⏳ Pending ({pendingCount})</span>
                    {renderUnreadPill(unreadPendingCount)}
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('unsettled');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100 flex items-center gap-2"
                  >
                    <span>🔄 Unsettled ({unsettledCount})</span>
                    {renderUnreadPill(unreadUnsettledCount)}
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('settled');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100 flex items-center gap-2"
                  >
                    <span>✅ Completed ({settledCount})</span>
                    {renderUnreadPill(unreadSettledCount)}
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('history');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100"
                  >
                    📚 Transaction History ({settledCount})
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('trash');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100"
                  >
                    🗑️ Trash Box ({deletedCount})
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('change-pin');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100"
                  >
                    🔢 Change PIN
                  </button>
                  {onReopenMobileLock && (
                    <button
                      onClick={() => {
                        setProfileDropdownOpen(false);
                        onReopenMobileLock();
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-slate-100"
                    >
                      🔒 Lock App (4-Digit PIN)
                    </button>
                  )}
                  <div className="border-t my-1" />
                  <button
                    onClick={() => {
                      setActiveView('rate-history');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100 flex items-center justify-between"
                  >
                    <span>📈 Rate History</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{rateHistory.length}</span>
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('faq');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100 flex items-center justify-between"
                  >
                    <span>❓ FAQ / सामान्य प्रश्न</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{faqs.length}</span>
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('policies');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100"
                  >
                    📜 Terms & Wallet Safety
                  </button>
                  <button
                    onClick={() => {
                      setActiveView('working-hours');
                      setProfileDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100"
                  >
                    {platformStatus.isEffectivelyLive ? '🟢 Working Hours (Open)' : '⛔ After-Hours Suspension'}
                  </button>
                  <button
                    onClick={() => {
                      setChatOpen(true);
                      setProfileDropdownOpen(false);
                      onOpenChat();
                    }}
                    className="w-full text-left px-4 py-2 hover:bg-slate-100"
                  >
                    💬 Chat with Us
                  </button>
                  {onOpenAppDownload && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileDropdownOpen(false);
                        onOpenAppDownload();
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-slate-100 text-navy-900 font-bold"
                    >
                      📱 Download Mobile Application
                    </button>
                  )}
                  <div className="border-t my-1" />
                  <button
                    onClick={onLogout}
                    className="w-full text-left px-4 py-2.5 hover:bg-rose-50 text-rose-700 font-bold text-sm"
                  >
                    🚪 Sign Out
                  </button>
                </div>
              )}
            </div>
          )}
          </div>
        </div>

        {topChannelFlyers.length > 0 && (
          <div className={`mt-2 pt-2 border-t border-gold-500/20 flex ${isMobile ? 'flex-col items-stretch' : 'justify-end'}`}>
            <div
              className={`${
                isMobile ? 'w-full' : 'max-w-xl w-full'
              } flyer-marquee-wrap overflow-hidden bg-navy-950/95 border border-gold-400/70 rounded-xl px-3 py-2 text-xs text-gold-200 shadow-lg golden-blink`}
              ref={topFlyerRef}
            >
              <div className="flyer-marquee-shift">
                <div className="flyer-marquee-track">
                  {topChannelFlyers.map((f, idx) => (
                    <React.Fragment key={f.id}>
                      {idx > 0 && <span className="text-gold-400">✦</span>}
                      <span className="inline-flex items-center gap-1.5">
                        <span>📢</span>
                        <strong className="text-gold-300">{f.title}:</strong>
                        <span className="text-slate-100">{f.message}</span>
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Body */}
      <div className={`flex-1 flex flex-col ${isMobile ? 'min-h-0 overflow-hidden' : 'md:flex-row'}`}>
        {isMobile ? (
          <div className="bg-navy-900 text-white px-3 py-2.5 border-b border-gold-500/20 space-y-2 shrink-0">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                onClick={() => setActiveView('all-products')}
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold shrink-0 transition ${
                  activeView === 'all-products'
                    ? 'gold-gradient text-navy-950 shadow'
                    : 'bg-navy-800 text-gold-300 border border-gold-500/30'
                }`}
              >
                📊 All ({liveProducts.length})
              </button>
              {liveProducts.map((p) => {
                const isStarred = starredProductIds.includes(p.id);
                const isSelected = activeView === 'product' && selectedProductId === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      setActiveView('product');
                      setSelectedProductId(p.id);
                    }}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-semibold shrink-0 transition flex items-center gap-1 ${
                      isSelected
                        ? 'gold-gradient text-navy-950 font-bold shadow'
                        : 'bg-navy-800/90 text-slate-200 border border-slate-700'
                    }`}
                  >
                    {isStarred && <span className="text-gold-400">★</span>}
                    <span>{p.shortName || p.name}</span>
                    {renderUnreadPill(unreadForProduct(p.id))}
                  </button>
                );
              })}
            </div>
            <div>
              <button
                onClick={() => setActiveView('domestic-transfers')}
                className={`w-full py-1.5 px-3 rounded-xl text-[11px] font-bold text-center transition border flex items-center justify-center gap-1.5 ${
                  activeView === 'domestic-transfers'
                    ? 'gold-gradient text-navy-950 border-gold-300 shadow'
                    : 'bg-navy-800 text-gold-300 border-gold-500/40'
                }`}
              >
                <span>🚚</span>
                <span>Domestic Transfers</span>
                {unreadDomesticCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold animate-pulse">
                    {unreadDomesticCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        ) : (
              <aside className="w-full md:w-64 bg-navy-900 text-white p-3 border-r border-gold-500/20 shrink-0 space-y-3">
                {/* Sidebar Client Profile & Account Dropdown */}
                <div className="relative">
                  <div className="w-full flex items-center justify-between gap-2 bg-navy-800 border border-gold-500/50 rounded-2xl px-3.5 py-3 shadow-md">
                    <button
                      onClick={() => setProfileModalOpen(true)}
                      className="flex items-center gap-2.5 text-left min-w-0 flex-1"
                    >
                      <span className="w-8 h-8 rounded-full gold-gradient text-navy-950 font-extrabold text-sm flex items-center justify-center shrink-0">
                        {client.username.charAt(0)}
                      </span>
                      <span className="text-sm font-extrabold text-white truncate">{client.username}</span>
                    </button>
                    <button
                      onClick={() => setProfileDropdownOpen((o) => !o)}
                      aria-label="Toggle Account Menu"
                      className="px-3 py-1.5 rounded-xl bg-navy-700 hover:bg-navy-600 text-gold-300 font-extrabold text-sm border border-gold-500/30 shrink-0 transition"
                    >
                      {profileDropdownOpen ? '▲' : '▼'}
                    </button>
                  </div>

                  {profileDropdownOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 w-full bg-white text-slate-900 rounded-2xl shadow-2xl border border-gold-500/40 py-2 z-50 text-xs font-semibold">
                      <button
                        onClick={() => {
                          setActiveView('change-pin');
                          setProfileDropdownOpen(false);
                        }}
                        className="w-full text-left px-4 py-2 hover:bg-slate-100"
                      >
                        🔢 Change PIN
                      </button>
                      {onReopenMobileLock && (
                        <button
                          onClick={() => {
                            setProfileDropdownOpen(false);
                            onReopenMobileLock();
                          }}
                          className="w-full text-left px-4 py-2 hover:bg-slate-100"
                        >
                          🔒 Lock Screen (PIN Lock)
                        </button>
                      )}
                      {onOpenAppDownload && (
                        <button
                          onClick={() => {
                            setProfileDropdownOpen(false);
                            onOpenAppDownload();
                          }}
                          className="w-full text-left px-4 py-2 hover:bg-slate-100 font-bold text-navy-900"
                        >
                          📱 Download Mobile App
                        </button>
                      )}
                      <div className="border-t my-1" />
                      <button
                        onClick={onLogout}
                        className="w-full text-left px-4 py-2.5 hover:bg-rose-50 text-rose-700 font-bold text-sm"
                      >
                        🚪 Sign Out
                      </button>
                    </div>
                  )}
                </div>

                <div>
              <div className="text-[11px] uppercase tracking-wider text-gold-400 font-bold px-2 mb-1.5">
                Products & Live Rates
              </div>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => navigateTo('all-products')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 ${
                    activeView === 'all-products'
                      ? 'gold-gradient text-navy-950 font-bold'
                      : 'text-gold-300 bg-navy-800/80 hover:bg-navy-800 border border-gold-500/30'
                  }`}
                >
                  <span>📊 All Products (Live Board)</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/20">{liveProducts.length}</span>
                </button>
                {liveProducts.map((p) => {
                  const isStarred = starredProductIds.includes(p.id);
                  const isSelected = activeView === 'product' && selectedProductId === p.id;
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center gap-1 shrink-0 rounded-xl transition ${
                        isSelected ? 'gold-gradient text-navy-950 font-bold' : 'text-slate-200 hover:bg-navy-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleStar(p.id);
                        }}
                        title={isStarred ? 'Pinned to Top (Click to Unpin)' : 'Star to Keep on Top'}
                        className={`pl-2.5 pr-1 py-2 text-xs ${
                          isSelected ? 'text-navy-950' : isStarred ? 'text-gold-400' : 'text-slate-500 hover:text-gold-300'
                        }`}
                      >
                        {isStarred ? '★' : '☆'}
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateTo('product', p.id)}
                        className="flex-1 text-left pr-3 py-2 text-xs font-bold uppercase flex items-center gap-1.5 min-w-0"
                      >
                        <span className="truncate">{p.name}</span>
                        {renderUnreadPill(unreadForProduct(p.id))}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <button
                type="button"
                onClick={() => navigateTo('domestic-transfers')}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 border cursor-pointer ${
                  activeView === 'domestic-transfers'
                    ? 'gold-gradient text-navy-950 border-gold-300 shadow-lg'
                    : 'text-gold-300 bg-navy-800/80 hover:bg-navy-800 border-gold-500/30'
                }`}
              >
                <span>🚚</span>
                <span>Domestic Transfers</span>
                {unreadDomesticCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold animate-pulse">
                    {unreadDomesticCount}
                  </span>
                )}
              </button>
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wider text-gold-400 font-bold px-2 mb-1.5">
                Transactions (Purchase & Sale)
              </div>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => navigateTo('notifications')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 ${
                    activeView === 'notifications' ? 'gold-gradient text-navy-950 font-bold' : 'text-slate-200 hover:bg-navy-800'
                  }`}
                >
                  <span>🔔 Notifications</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                      unreadNotifCount > 0
                        ? 'bg-rose-600 text-white animate-pulse'
                        : activeView === 'notifications'
                        ? 'bg-navy-950 text-gold-300'
                        : 'bg-slate-700 text-slate-300'
                    }`}
                  >
                    {unreadNotifCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('pending')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 ${
                    activeView === 'pending' ? 'gold-gradient text-navy-950 font-bold' : 'text-slate-200 hover:bg-navy-800'
                  }`}
                >
                  <span>⏳ Pending</span>
                  <span className="flex items-center gap-1.5">
                    {renderUnreadPill(unreadPendingCount)}
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                        activeView === 'pending' ? 'bg-navy-950 text-gold-300' : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {pendingCount}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('unsettled')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 ${
                    activeView === 'unsettled' ? 'gold-gradient text-navy-950 font-bold' : 'text-slate-200 hover:bg-navy-800'
                  }`}
                >
                  <span>🔄 Unsettled</span>
                  <span className="flex items-center gap-1.5">
                    {renderUnreadPill(unreadUnsettledCount)}
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                        activeView === 'unsettled' ? 'bg-navy-950 text-gold-300' : 'bg-indigo-500/20 text-indigo-300'
                      }`}
                    >
                      {unsettledCount}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('settled')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 ${
                    activeView === 'settled' ? 'gold-gradient text-navy-950 font-bold' : 'text-slate-200 hover:bg-navy-800'
                  }`}
                >
                  <span>✅ Completed</span>
                  <span className="flex items-center gap-1.5">
                    {renderUnreadPill(unreadSettledCount)}
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                        activeView === 'settled' ? 'bg-navy-950 text-gold-300' : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {settledCount}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('history')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 ${
                    activeView === 'history' ? 'gold-gradient text-navy-950 font-bold' : 'text-slate-200 hover:bg-navy-800'
                  }`}
                >
                  <span>📚 Transaction History</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('trash')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 ${
                    activeView === 'trash' ? 'gold-gradient text-navy-950 font-bold' : 'text-slate-200 hover:bg-navy-800'
                  }`}
                >
                  <span>🗑️ Trash Box</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                      activeView === 'trash' ? 'bg-navy-950 text-gold-300' : 'bg-slate-500/25 text-slate-200'
                    }`}
                  >
                    {deletedCount}
                  </span>
                </button>
              </div>
            </div>

            <div>
              <button
                type="button"
                onClick={() => navigateTo('rate-history')}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 mb-2 ${
                  activeView === 'rate-history'
                    ? 'gold-gradient text-navy-950 font-bold'
                    : 'text-slate-200 hover:bg-navy-800 border border-gold-500/20'
                }`}
              >
                <span>📈 Rate History</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    activeView === 'rate-history' ? 'bg-navy-950 text-gold-300' : 'bg-black/25 text-gold-300'
                  }`}
                >
                  {rateHistory.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => navigateTo('faq')}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 mb-2 ${
                  activeView === 'faq'
                    ? 'gold-gradient text-navy-950 font-bold'
                    : 'text-slate-200 hover:bg-navy-800 border border-gold-500/20'
                }`}
              >
                <span>❓ FAQ / सामान्य प्रश्न</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    activeView === 'faq' ? 'bg-navy-950 text-gold-300' : 'bg-black/25 text-gold-300'
                  }`}
                >
                  {faqs.length}
                </span>
              </button>
              <div className="text-[11px] uppercase tracking-wider text-gold-400 font-bold px-2 mb-1.5">
                Policies & Safety
              </div>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => navigateTo('policies')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 ${
                    activeView === 'policies' ? 'gold-gradient text-navy-950 font-bold' : 'text-slate-200 hover:bg-navy-800'
                  }`}
                >
                  📜 Terms & Wallet Safety
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('working-hours')}
                  className={`text-left px-3 py-2 rounded-xl text-xs font-semibold transition shrink-0 flex items-center justify-between gap-2 ${
                    activeView === 'working-hours'
                      ? 'gold-gradient text-navy-950 font-bold'
                      : !platformStatus.isEffectivelyLive
                      ? 'bg-rose-950/70 text-rose-200 border border-rose-500/40 hover:bg-rose-900/70'
                      : 'text-emerald-300 hover:bg-navy-800'
                  }`}
                >
                  <span className="truncate">
                    {platformStatus.isEffectivelyLive
                      ? '🟢 Desk Hours (Open)'
                      : platformStatus.tradingPaused
                      ? '⛔ Trading Stopped'
                      : '⛔ After-Hours Status'}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      activeView === 'working-hours'
                        ? 'bg-navy-950 text-gold-300'
                        : platformStatus.isEffectivelyLive
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/30 text-rose-200'
                    }`}
                  >
                    {platformStatus.tradingPaused ? 'Stopped' : platformStatus.isEffectivelyLive ? 'Open' : 'Closed'}
                  </span>
                </button>
                {onOpenAppDownload && (
                  <button
                    type="button"
                    onClick={onOpenAppDownload}
                    className="text-left px-3 py-2.5 rounded-xl text-xs font-extrabold transition shrink-0 flex items-center gap-2 bg-navy-800/90 hover:bg-navy-800 text-gold-300 border border-gold-500/40 mt-1"
                  >
                    <span>📱</span>
                    <span>Download Mobile App</span>
                  </button>
                )}
              </div>
            </div>
          </aside>
        )}

        {/* Main Center Workspace */}
        <div className={`flex-1 ${isMobile ? 'min-h-0 p-3.5 pb-4 overflow-y-auto' : 'p-4 overflow-y-auto'}`}>
          <div className="max-w-4xl mx-auto w-full space-y-4">
            {(() => {
              const fixedConfirmedAedOrders = [
                ...buyOrders
                  .filter(
                    (b) =>
                      b.productId === 'aed' &&
                      b.paymentConfirmedByAdmin &&
                      b.status !== 'Completed Sale' &&
                      b.status !== 'Cancelled' &&
                      !dismissedBanners.has(b.id)
                  )
                  .map((b) => ({ item: b, isBuy: true })),
                ...sellOrders
                  .filter(
                    (s) =>
                      s.productId === 'aed' &&
                      s.paymentConfirmedByAdmin &&
                      s.status !== 'Completed Purchase' &&
                      s.status !== 'Cancelled' &&
                      !dismissedBanners.has(s.id)
                  )
                  .map((s) => ({ item: s, isBuy: false })),
              ];
              if (fixedConfirmedAedOrders.length === 0) return null;
              return (
                <div className="space-y-2">
                  {fixedConfirmedAedOrders.map(({ item, isBuy }) => (
                    <div
                      key={`fixed-confirm-${item.id}`}
                      className="p-3.5 rounded-2xl bg-emerald-100 border-2 border-emerald-500 text-emerald-950 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-extrabold text-emerald-900 flex items-center gap-1.5">
                          <span>✅</span>
                          <span>Payment Confirmation Notice ({item.id})</span>
                        </div>
                        <div className="font-semibold leading-relaxed">
                          {formatPaymentConfirmedBannerText(item, isBuy)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            // Acting on the notice is reading it, so it goes
                            // as the order opens.
                            dismissPaymentBanner(item.id);
                            setActiveView('unsettled');
                            setTxSubTab(isBuy ? 'sale' : 'purchase');
                            setExpandedTxIds((prev) => ({ ...prev, [`${isBuy ? 'buy' : 'sell'}-${item.id}`]: true }));
                          }}
                          className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold shrink-0"
                        >
                          {item.destinationToken ? 'View Order →' : 'Send AED Token →'}
                        </button>
                        <button
                          type="button"
                          onClick={() => dismissPaymentBanner(item.id)}
                          title="Dismiss this notice"
                          aria-label="Dismiss this notice"
                          className="h-9 w-9 flex items-center justify-center rounded-xl bg-white hover:bg-emerald-50 border border-emerald-600 text-emerald-800 font-bold shrink-0"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
            {activeView === 'all-products' && (
              <div className="space-y-4">
                <div className="bg-navy-900 text-white rounded-2xl border border-gold-500/40 p-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-gold-300">
                      All Live Products & Rates ({liveProducts.length})
                    </h2>
                    <p className="text-xs text-slate-300">
                      Tap the <strong>★ Star</strong> icon on any product to pin it to the top. Unmark to restore normal order.
                    </p>
                  </div>
                  {platformStatus.isEffectivelyLive ? (
                    <span className="px-3 py-1 rounded-full bg-emerald-950 border border-emerald-500/50 text-emerald-300 text-xs font-bold">
                      ● Live Board
                    </span>
                  ) : (
                    <span className="px-3 py-1 rounded-full bg-rose-950 border border-rose-500/50 text-rose-300 text-xs font-bold">
                      ⛔ Suspended (After Hours)
                    </span>
                  )}
                </div>
                {liveProducts.map((p) => renderSingleProductWorkspace(p, true))}
              </div>
            )}

            {activeView === 'product' && selectedProduct && (
              <>
                {pinnedCenterHtml}
                {!starredProductIds.includes(selectedProduct.id) && renderSingleProductWorkspace(selectedProduct, false)}
              </>
            )}

            {activeView === 'pending' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-navy-900">⏳ Pending Transactions ({pendingCount})</h2>
                </div>
                {renderTxSubTabs(pendingBuys.length, pendingSells.length, 'pending')}
                <div className={`grid ${gridCols} gap-4`}>
                  {showSaleCol && (
                    <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                        <h3 className="text-sm font-extrabold text-navy-900">💰 MY BUY ORDERS</h3>
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">
                          {pendingBuys.length}
                        </span>
                      </div>
                      {pendingBuys.length === 0 && (
                        <div className="p-4 rounded-xl bg-slate-50 text-xs text-slate-500">No pending Sale (BUY) orders.</div>
                      )}
                      {pendingBuys.map((ord) => {
                        if (ord.productId === 'aed') return renderClientAedTwoWayTokenCard('buy', ord);
                        const txKey = `pending-buy-${ord.id}`;
                        const isTxOpen = Boolean(expandedTxIds[txKey]);
                        const unreadIds = unreadNotifIdsFor(ord.id);
                        return (
                          <div key={ord.id} className="rounded-xl border border-amber-200 bg-slate-50/60 p-3 space-y-2.5 text-xs">
                            <div className={`flex flex-wrap justify-between items-center gap-2 ${isTxOpen ? 'border-b pb-2' : ''}`}>
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span className="font-mono font-bold px-2 py-0.5 rounded bg-navy-900 text-gold-300">
                                  {ord.id}
                                </span>
                                <strong className="text-sm text-navy-900">{ord.productName}</strong>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {!ord.paymentReceiptUploaded && (
                                  <DeleteOrderButton onDelete={() => onCancelBuyOrder?.(ord.id)} />
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!isTxOpen && unreadIds.length > 0) onMarkNotificationsRead?.(unreadIds);
                                    toggleTxExpanded(txKey);
                                  }}
                                  className={`px-3 py-1 rounded-xl text-[11px] font-bold border transition inline-flex items-center gap-1 ${
                                    isTxOpen
                                      ? 'bg-navy-900 text-gold-300 border-navy-900'
                                      : 'bg-white hover:bg-slate-100 text-navy-900 border-slate-300'
                                  }`}
                                >
                                  <span>View</span>
                                  <span>{isTxOpen ? '▲' : '▼'}</span>
                                </button>
                                <span className="font-bold text-emerald-700 text-sm">{formatINR(ord.totalAmount)}</span>
                                {renderUnreadBadge(unreadIds)}
                              </div>
                            </div>
                            <TxTimestamps item={ord} />
                            {isTxOpen && (
                              <>
                            {(() => {
                              const verticalToken = getVerticalTokenText(ord);
                              return (
                                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:justify-between sm:items-start gap-2.5">
                                  <div className="space-y-1">
                                    <div className="font-bold text-navy-900">Admin Token Details:</div>
                                    <div className="font-mono text-slate-800 whitespace-pre-line leading-relaxed">
                                      {verticalToken}
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap gap-1.5 min-w-0">
                                    <button
                                      onClick={() => copyTextToClipboard(verticalToken, 'Token Details', showToast)}
                                      className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
                                    >
                                      📋 Copy Token
                                    </button>
                                    <button
                                      onClick={() =>
                                        shareTokenTextViaWhatsApp(verticalToken, `Payment Token (${ord.id})`, showToast)
                                      }
                                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                                    >
                                      📲 Share via WhatsApp
                                    </button>
                                    {!ord.paymentReceiptUploaded && onCancelBuyOrder && (
                                      <button
                                        onClick={() => onCancelBuyOrder(ord.id)}
                                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px]"
                                      >
                                        ❌ Cancel Purchase
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })()}

                            <OrderChatBox
                              title="💬 Chat with Admin (About Generated Token)"
                              messages={ord.aedConversation || []}
                              placeholder="Ask about the token, share a number, or message Admin..."
                              buttonLabel="Send to Admin"
                              minimized={Boolean(minimizedPanels[`posttoken-buy-${ord.id}`])}
                              onMinimize={() => setPanelMinimized(`posttoken-buy-${ord.id}`, true)}
                              onMaximize={() => setPanelMinimized(`posttoken-buy-${ord.id}`, false)}
                              onSend={(txt) => onReplyAedBuy(ord.id, txt)}
                            />
                            <div className="p-2.5 rounded-xl bg-white border border-dashed border-navy-700 space-y-2">
                              <div className="font-bold text-navy-900">
                                Upload Paid Token Picture to move to Unsettled:
                              </div>
                              {renderTokenImageUploadControls({
                                stageKey: `usdt-receipt-${ord.id}`,
                                label: `Paid Token Picture (${ord.id})`,
                                dark: false,
                                uploaded: ord.paymentReceiptUploaded,
                                uploadedFileName: ord.paymentReceiptFileName,
                                uploadedPreviewUrl: ord.paymentReceiptPreviewUrl,
                                note:
                                  'Once you upload your payment token image, please save it. You can verify or edit your token image right here. After sending the token image to the admin, your purchase will appear in the Unsettled section — please check Unsettled for further updates on your purchase.',
                                onSend: (file) => onUploadBuyReceipt(ord.id, file),
                              })}
                            </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {showPurchaseCol && (
                    <div className="bg-white rounded-2xl border border-navy-800/30 p-4 shadow-sm space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                        <h3 className="text-sm font-extrabold text-navy-900">🛒 MY SELL ORDERS</h3>
                        <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 text-[11px] font-bold">
                          {pendingSells.length}
                        </span>
                      </div>
                      {pendingSells.length === 0 && (
                        <div className="p-4 rounded-xl bg-slate-50 text-xs text-slate-500">
                          No pending Purchase (SELL) orders.
                        </div>
                      )}
                      {pendingSells.map((s) => renderClientAedTwoWayTokenCard('sell', s))}
                    </div>
                  )}
                </div>

                {(cancelledBuys.length > 0 || cancelledSells.length > 0) && (
                  <div className="bg-white rounded-2xl border border-rose-300 p-4 shadow-sm space-y-2.5 text-xs">
                    <div className="flex items-center justify-between border-b border-rose-200 pb-2">
                      <h3 className="text-sm font-extrabold text-rose-800">
                        ❌ Declined / Cancelled Requests ({cancelledBuys.length + cancelledSells.length})
                      </h3>
                    </div>
                    {cancelledBuys.map((ord) => (
                      <div key={ord.id} className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold px-2 py-0.5 rounded bg-rose-700 text-white">{ord.id}</span>{' '}
                          <strong className="text-navy-900">{ord.productName}</strong> ({Number(ord.quantity).toLocaleString('en-IN')}) —{' '}
                          <strong>{formatINR(ord.totalAmount)}</strong>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="px-2.5 py-0.5 rounded-full bg-rose-200 text-rose-900 font-bold">
                            ❌ Declined / Cancelled
                          </span>
                          <DeleteOrderButton onDelete={() => onDeleteBuyOrder?.(ord.id)} />
                        </div>
                      </div>
                    ))}
                    {cancelledSells.map((s) => (
                      <div key={s.id} className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold px-2 py-0.5 rounded bg-rose-700 text-white">{s.id}</span>{' '}
                          <strong className="text-navy-900">{s.type}</strong> ({Number(s.amountForeign).toLocaleString('en-IN')}) —{' '}
                          <strong>{formatINR(s.totalInr)}</strong>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="px-2.5 py-0.5 rounded-full bg-rose-200 text-rose-900 font-bold">
                            ❌ Declined / Cancelled
                          </span>
                          <DeleteOrderButton onDelete={() => onDeleteSellOrder?.(s.id)} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeView === 'trash' && (
              <div className="bg-white rounded-2xl border border-slate-300 p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-navy-900">🗑️ Trash Box ({deletedCount})</h2>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed">
                  Everything you have removed from your lists. It is kept here so you can still look
                  it up, and it cannot be put back. Like the rest of your portal, this clears every
                  Sunday at 11:55 PM. The admin keeps their own copy of every record.
                </div>
                {deletedCount === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Nothing deleted. Anything you remove from Pending, Completed or Domestic
                    Transfers will be listed here.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {deletedRecords.map(({ item, kind, amount, detail }) => (
                      <div
                        key={`${kind}-${item.id}`}
                        className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="font-mono font-bold px-2 py-0.5 rounded bg-slate-700 text-white shrink-0">
                              {item.id}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-white border border-slate-300 font-bold text-slate-700 shrink-0">
                              {kind}
                            </span>
                            {detail && <strong className="text-navy-900 truncate">{detail}</strong>}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-bold text-slate-700">{formatINR(amount)}</span>
                            <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold">
                              {item.status}
                            </span>
                          </div>
                        </div>
                        <TxTimestamps item={item} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeView === 'history' && (() => {
              const rows = historyTab === 'purchase' ? settledBuys : settledSells;
              const kind = historyTab === 'purchase' ? 'buy' : 'sell';
              const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
              return (
                <div className="space-y-4">
                  <div className="bg-white rounded-2xl border border-gold-500/40 p-4 sm:p-5 shadow-sm space-y-3">
                    <div className="border-b pb-3">
                      <h2 className="text-lg font-bold text-navy-900">📚 Transaction History</h2>
                      <p className="text-xs text-slate-500">
                        Every completed deal, with the full log behind each one — which token was issued,
                        what you uploaded and when, and which token the payment was made against.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs font-bold">
                      {[
                        { id: 'purchase', label: `🧾 Purchase History (${settledBuys.length})` },
                        { id: 'sell', label: `💰 Sell History (${settledSells.length})` },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setHistoryTab(tab.id);
                            setOpenHistoryId('');
                          }}
                          className={`px-3.5 py-1.5 rounded-xl border transition ${
                            historyTab === tab.id
                              ? 'bg-navy-900 text-gold-300 border-gold-500'
                              : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[11px] font-semibold leading-relaxed">
                      ⏳ History is cleared every <strong>Sunday at 11:55 PM IST</strong> along with the rest of
                      your portal. Please download any token image or receipt you want to keep before then.
                    </div>
                  </div>

                  {rows.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-slate-200 p-6 text-xs text-slate-500">
                      {historyTab === 'purchase'
                        ? 'No completed purchases yet this week.'
                        : 'No completed sells yet this week.'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {rows.map((ord) => {
                        const isOpen = openHistoryId === ord.id;
                        return (
                          <div
                            key={ord.id}
                            className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-bold text-navy-900">{ord.id}</span>
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[10px] font-bold uppercase">
                                    {ord.status}
                                  </span>
                                  {ord.createdAt && (
                                    <span className="text-[11px] text-slate-500">• {ord.createdAt}</span>
                                  )}
                                </div>
                                <div className="text-slate-700">
                                  <strong>{ord.productName}</strong> —{' '}
                                  {Number(ord.quantity || 0).toLocaleString('en-IN')} @ {money(ord.rate)} ={' '}
                                  <strong>{money(ord.totalAmount)}</strong>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => setOpenHistoryId(isOpen ? '' : ord.id)}
                                className="px-3.5 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold shrink-0"
                              >
                                {isOpen ? 'Hide Log ↑' : 'View Full Log →'}
                              </button>
                            </div>
                            {isOpen && (
                              <div className="pt-1 border-t border-slate-200">
                                <TransactionLog order={ord} kind={kind} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {activeView === 'notifications' && (() => {
              const viewedCount = notifications.filter((n) => !n.unread).length;
              const filteredNotifs = notifications.filter((n) => {
                // "Active" is the default so that read items clear themselves
                // out of the way instead of stacking up as stale icons.
                if (notifFilter === 'active') return n.unread;
                if (notifFilter === 'viewed') return !n.unread;
                if (notifFilter === 'accepted') return n.eventType === 'accepted' || n.eventType === 'completed';
                if (notifFilter === 'declined') return n.eventType === 'declined';
                if (notifFilter === 'updates') return n.eventType !== 'accepted' && n.eventType !== 'completed' && n.eventType !== 'declined';
                return true;
              });
              const badgeFor = (t) =>
                t === 'accepted' || t === 'completed'
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : t === 'declined'
                  ? 'bg-rose-100 text-rose-800 border-rose-200'
                  : 'bg-amber-100 text-amber-900 border-amber-200';
              return (
                <div className="space-y-4">
                  <div className="bg-white rounded-2xl border border-gold-500/40 p-4 sm:p-5 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                      <div>
                        <h2 className="text-lg font-bold text-navy-900">
                          🔔 Notifications &amp; Order Status Updates ({unreadNotifCount} Unread)
                        </h2>
                        <p className="text-xs text-slate-500">
                          Instant updates whenever Admin accepts, declines, issues a token, quotes, or completes your requests.
                        </p>
                      </div>
                      {unreadNotifCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onMarkNotificationsRead?.()}
                          className="px-3.5 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold text-xs shadow-sm"
                        >
                          ✔ Mark All Read
                        </button>
                      )}
                    </div>
                    {/* One tap, once per device: alerts on a locked phone. */}
                    <PushToggle role="client" onToast={showToast} />
                    <div className="flex flex-wrap gap-2 text-xs font-bold">
                      {[
                        { id: 'active', label: `🔔 Active (${unreadNotifCount})` },
                        { id: 'accepted', label: '✅ Accepted / Completed' },
                        { id: 'declined', label: '❌ Declined / Cancelled' },
                        { id: 'updates', label: '💬 Quotes & Updates' },
                        { id: 'viewed', label: `✓ Viewed (${viewedCount})` },
                        { id: 'all', label: `All (${notifications.length})` },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setNotifFilter(tab.id)}
                          className={`px-3.5 py-1.5 rounded-xl border transition ${
                            notifFilter === tab.id
                              ? 'bg-navy-900 text-gold-300 border-gold-500'
                              : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredNotifs.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-slate-200 p-6 text-xs text-slate-500">
                      {notifFilter === 'active'
                        ? '✅ You are all caught up — nothing new to read.'
                        : 'No notifications in this category yet.'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredNotifs.map((n) => (
                        <div
                          key={n.id}
                          className={`rounded-2xl border p-4 shadow-sm flex flex-wrap items-center justify-between gap-3 text-xs transition ${
                            n.unread ? 'bg-amber-50/40 border-gold-400' : 'bg-white border-slate-200'
                          }`}
                        >
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {n.unread && (
                                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold animate-pulse">
                                  NEW
                                </span>
                              )}
                              <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${badgeFor(n.eventType)}`}>
                                {n.eventType}
                              </span>
                              <strong className="text-sm text-navy-900">{n.title}</strong>
                              {n.createdAt && <span className="text-[11px] text-slate-500">• {n.createdAt}</span>}
                            </div>
                            {n.message && <p className="text-slate-700">{n.message}</p>}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (n.unread) onMarkNotificationsRead?.(n.id);
                              if (n.targetView === 'chat') {
                                setChatOpen(true);
                                onOpenChat();
                              } else if (n.targetView) {
                                navigateTo(n.targetView);
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold shrink-0"
                          >
                            View →
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {activeView === 'unsettled' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-navy-900">🔄 Unsettled Transactions ({unsettledCount})</h2>
                </div>
                {renderTxSubTabs(unsettledBuys.length, unsettledSells.length, 'unsettled')}
                <div className={`grid ${gridCols} gap-4`}>
                  {showSaleCol && (
                    <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                        <h3 className="text-sm font-extrabold text-navy-900">💰 MY BUY ORDERS</h3>
                        <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 text-[11px] font-bold">
                          {unsettledBuys.length}
                        </span>
                      </div>
                      {unsettledBuys.length === 0 && (
                        <div className="p-4 rounded-xl bg-slate-50 text-xs text-slate-500">
                          No unsettled Sale (BUY) orders.
                        </div>
                      )}
                      {unsettledBuys.map((ord) => {
                        if (ord.productId === 'aed') return renderClientAedTwoWayTokenCard('buy', ord);
                        const txKey = `unsettled-buy-${ord.id}`;
                        const isTxOpen = Boolean(expandedTxIds[txKey]);
                        const unreadIds = unreadNotifIdsFor(ord.id);
                        return (
                          <div key={ord.id} className="rounded-xl border border-indigo-200 bg-slate-50/60 p-3 space-y-2.5 text-xs">
                            <div className={`flex flex-wrap justify-between items-center gap-2 ${isTxOpen ? 'border-b pb-2' : ''}`}>
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span className="font-mono font-bold px-2 py-0.5 rounded bg-navy-900 text-gold-300">
                                  {ord.id}
                                </span>
                                <strong className="text-sm text-navy-900">{ord.productName}</strong>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!isTxOpen && unreadIds.length > 0) onMarkNotificationsRead?.(unreadIds);
                                    toggleTxExpanded(txKey);
                                  }}
                                  className={`px-3 py-1 rounded-xl text-[11px] font-bold border transition inline-flex items-center gap-1 ${
                                    isTxOpen
                                      ? 'bg-navy-900 text-gold-300 border-navy-900'
                                      : 'bg-white hover:bg-slate-100 text-navy-900 border-slate-300'
                                  }`}
                                >
                                  <span>View</span>
                                  <span>{isTxOpen ? '▲' : '▼'}</span>
                                </button>
                                <span className="font-bold text-emerald-700 text-sm">{formatINR(ord.totalAmount)}</span>
                                {renderUnreadBadge(unreadIds)}
                              </div>
                            </div>
                            <TxTimestamps item={ord} />
                            {isTxOpen && (
                              <>
                            {(() => {
                              const verticalToken = getVerticalTokenText(ord);
                              return (
                                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:justify-between sm:items-start gap-2.5">
                                  <div className="space-y-1">
                                    <div className="font-bold text-navy-900">Admin Token Details:</div>
                                    <div className="font-mono text-slate-800 whitespace-pre-line leading-relaxed">
                                      {verticalToken}
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap gap-1.5 min-w-0">
                                    <button
                                      onClick={() => copyTextToClipboard(verticalToken, 'Token Details', showToast)}
                                      className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
                                    >
                                      📋 Copy Token
                                    </button>
                                    <button
                                      onClick={() =>
                                        shareTokenTextViaWhatsApp(verticalToken, `Payment Token (${ord.id})`, showToast)
                                      }
                                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                                    >
                                      📲 Share via WhatsApp
                                    </button>
                                    {!ord.paymentReceiptUploaded && onCancelBuyOrder && (
                                      <button
                                        onClick={() => onCancelBuyOrder(ord.id)}
                                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px]"
                                      >
                                        ❌ Cancel Purchase
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })()}

                            <OrderChatBox
                              title="💬 Chat with Admin (About Generated Token)"
                              messages={ord.aedConversation || []}
                              placeholder="Ask about the token, share a number, or message Admin..."
                              buttonLabel="Send to Admin"
                              minimized={Boolean(minimizedPanels[`posttoken-buy-${ord.id}`])}
                              onMinimize={() => setPanelMinimized(`posttoken-buy-${ord.id}`, true)}
                              onMaximize={() => setPanelMinimized(`posttoken-buy-${ord.id}`, false)}
                              onSend={(txt) => onReplyAedBuy(ord.id, txt)}
                            />

                            {!ord.paymentConfirmedByAdmin ? (
                              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 font-semibold">
                                ⏳ Receipt uploaded ({ord.paymentReceiptFileName || 'Attached'}). Please wait for Admin to confirm your payment, so please be patient.
                              </div>
                            ) : !ord.scannerUploaded ? (
                              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 space-y-2.5">
                                <div className="font-bold text-emerald-900">
                                  ✔ Admin Confirmed Payment! Send Your Wallet QR Scanner or Address:
                                </div>
                                <div className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-900">
                                  You can send the scanner image, the wallet address, or both — either one on
                                  its own is enough.
                                </div>
                                <div>
                                  <label className="block font-semibold mb-1">
                                    1. Upload Your Scanner (Mobile Gallery / Laptop File) — optional
                                  </label>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    onChange={(e) =>
                                      stageImageFile(`Wallet QR Scanner (${ord.id})`, e, (f) =>
                                        setScannerFiles((p) => ({ ...p, [ord.id]: f }))
                                      )
                                    }
                                    className="w-full text-xs bg-white p-1.5 rounded-xl border"
                                  />
                                  {scannerFiles[ord.id] && (
                                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-emerald-200 text-[11px]">
                                      <span className="font-mono font-bold text-emerald-800 truncate">
                                        ✔ Selected: {scannerFiles[ord.id].name}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onPreviewImageUpload?.(
                                            `Wallet QR Scanner (${ord.id})`,
                                            scannerFiles[ord.id],
                                            (f) => setScannerFiles((p) => ({ ...p, [ord.id]: f }))
                                          )
                                        }
                                        className="px-2.5 py-0.5 rounded bg-navy-900 text-gold-300 font-bold"
                                      >
                                        👁️ View / ✏️ Edit
                                      </button>
                                    </div>
                                  )}
                                </div>
                                <div>
                                  <label className="block font-semibold mb-1">
                                    2. Wallet Address (Paste or type the exact address on your QR scanner) — optional
                                  </label>
                                  <input
                                    type="text"
                                    value={walletInputs[ord.id] || ''}
                                    onChange={(e) => setWalletInputs((p) => ({ ...p, [ord.id]: e.target.value }))}
                                    placeholder="Paste or type wallet address..."
                                    className="w-full px-3 py-2 border rounded-xl font-mono bg-white"
                                  />
                                </div>
                                <ActionButton
                                  onClick={() => handleVerifyScanner(ord.id)}
                                  doneLabel="✅ Sent to Admin"
                                  className="px-4 py-2 rounded-xl gold-gradient text-navy-950 font-bold"
                                >
                                  Send Scanner Details to Admin
                                </ActionButton>
                              </div>
                            ) : (
                              <div className="p-3 rounded-xl bg-emerald-100 border border-emerald-400 text-emerald-950 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-700 text-white font-bold text-[11px]">
                                    ✔ Scanner Details Sent to Admin
                                  </span>
                                  {ord.scannerFileName && (
                                    <span className="text-[11px] font-mono text-emerald-900">
                                      File: {ord.scannerFileName}
                                    </span>
                                  )}
                                </div>
                                <div className="font-semibold text-xs leading-relaxed">
                                  Scanner uploaded successfully! Please bear with us while your order is processed—delivery takes up to 30 minutes. Check the Completed Purchases section to view the delivery receipt uploaded by the admin.
                                </div>
                              </div>
                            )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {showPurchaseCol && (
                    <div className="bg-white rounded-2xl border border-navy-800/30 p-4 shadow-sm space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                        <h3 className="text-sm font-extrabold text-navy-900">🛒 MY SELL ORDERS</h3>
                        <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 text-[11px] font-bold">
                          {unsettledSells.length}
                        </span>
                      </div>
                      {unsettledSells.length === 0 && (
                        <div className="p-4 rounded-xl bg-slate-50 text-xs text-slate-500">
                          No unsettled Purchase (SELL) orders awaiting verification.
                        </div>
                      )}
                      {unsettledSells.map((s) => renderClientAedTwoWayTokenCard('sell', s))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeView === 'settled' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-navy-900">
                    ✅ Completed Transactions ({settledCount})
                  </h2>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold leading-relaxed">
                  ⏳ Your portal is cleared every <strong>Sunday at 11:55 PM IST</strong>, so each week
                  starts fresh. Please download or screenshot any token image or receipt you want to keep
                  before then.
                </div>
                {renderTxSubTabs(settledBuys.length, settledSells.length, 'settled')}
                <div className={`grid ${gridCols} gap-4`}>
                  {showSaleCol && (
                    <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                        <h3 className="text-sm font-extrabold text-navy-900">💰 MY COMPLETED PURCHASES</h3>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[11px] font-bold">
                          {settledBuys.length}
                        </span>
                      </div>
                      {settledBuys.length === 0 && (
                        <div className="p-4 rounded-xl bg-slate-50 text-xs text-slate-500">
                          No settled Sale (BUY) orders yet.
                        </div>
                      )}
                      {settledBuys.map((ord) => {
                        const txKey = `settled-buy-${ord.id}`;
                        const isTxOpen = Boolean(expandedTxIds[txKey]);
                        const unreadIds = unreadNotifIdsFor(ord.id);
                        return (
                        <div key={ord.id} className="rounded-xl border border-emerald-200 bg-slate-50/60 p-3 space-y-2.5 text-xs">
                          <div className={`flex flex-wrap justify-between items-center gap-2 ${isTxOpen ? 'border-b pb-2' : ''}`}>
                            <div className="min-w-0 space-y-0.5">
                              <div>
                                <span className="font-mono font-bold text-navy-900">{ord.id}</span> —{' '}
                                <strong>{ord.productName}</strong> ({Number(ord.quantity).toLocaleString('en-IN')})
                              </div>
                              <div className="text-[11px] text-slate-600 font-semibold">
                                {ord.createdAt && <span>{ord.createdAt} • </span>}
                                {ord.rate ? <span>Rate ₹{Number(ord.rate).toFixed(2)} • </span> : null}
                                <span className="text-emerald-700 font-bold">{formatINR(ord.totalAmount)}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {/* Delete first, then View, then the Settled
                                  badge. Deleting a completed record takes it
                                  off this client's screen; the admin keeps
                                  their copy, so the deal itself stands. */}
                              <DeleteOrderButton onDelete={() => onDeleteBuyOrder?.(ord.id)} />
                              <button
                                type="button"
                                onClick={() => {
                                  if (!isTxOpen && unreadIds.length > 0) onMarkNotificationsRead?.(unreadIds);
                                  toggleTxExpanded(txKey);
                                }}
                                className={`px-3 py-1 rounded-xl text-[11px] font-bold border transition inline-flex items-center gap-1 ${
                                  isTxOpen
                                    ? 'bg-navy-900 text-gold-300 border-navy-900'
                                    : 'bg-white hover:bg-slate-100 text-navy-900 border-slate-300'
                                }`}
                              >
                                <span>View</span>
                                <span>{isTxOpen ? '▲' : '▼'}</span>
                              </button>
                              <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">Settled</span>
                              {renderUnreadBadge(unreadIds)}
                            </div>
                          </div>
                          <TxTimestamps item={ord} />
                          {isTxOpen && (
                            <>
                          <div>
                            Amount: <strong>{formatINR(ord.totalAmount)}</strong>{' '}
                            {ord.enteredWalletAddress && (
                              <>
                                • Wallet: <code className="font-mono">{ord.enteredWalletAddress}</code>
                              </>
                            )}
                          </div>
                          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {ord.deliveryScreenshotPreviewUrl ? (
                                <img
                                  src={ord.deliveryScreenshotPreviewUrl}
                                  alt="Admin Token Proof"
                                  onClick={() =>
                                    onOpenPhotoModal({
                                      title: `Completed Token Proof (${ord.id})`,
                                      subtitle: 'Completed Settlement',
                                      fileName: ord.deliveryScreenshotFileName || 'delivery_proof.png',
                                      previewUrl: ord.deliveryScreenshotPreviewUrl,
                                    })
                                  }
                                  className="w-11 h-11 rounded-lg object-cover border border-emerald-500 cursor-pointer bg-white"
                                />
                              ) : (
                                <span className="text-lg">📸</span>
                              )}
                              <div>
                                <div className="text-emerald-950 font-bold">Completed Token / Delivery Proof</div>
                                <div className="text-[10px] font-mono text-emerald-800">
                                  {ord.deliveryScreenshotFileName || `delivery_proof_${ord.id}.png`}
                                </div>
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                onClick={() =>
                                  onOpenPhotoModal({
                                    title: `Completed Token Proof (${ord.id})`,
                                    subtitle: 'Completed Settlement',
                                    fileName: ord.deliveryScreenshotFileName || 'delivery_proof.png',
                                    previewUrl: ord.deliveryScreenshotPreviewUrl,
                                  })
                                }
                                className="px-2.5 py-1 rounded-xl bg-navy-900 text-gold-300 font-bold text-[11px]"
                              >
                                🔍 View
                              </button>
                              <button
                                onClick={() =>
                                  downloadTokenOrProofImage(
                                    ord.deliveryScreenshotFileName || `Token_Proof_${ord.id}.png`,
                                    ord.deliveryScreenshotPreviewUrl,
                                    `Completed Token Proof (${ord.id})`,
                                    'Completed Settlement',
                                    showToast
                                  )
                                }
                                className="px-2.5 py-1 rounded-xl gold-gradient text-navy-950 font-bold text-[11px]"
                              >
                                ⬇️ Download Image
                              </button>
                              <button
                                onClick={() =>
                                  shareTokenOrProofViaWhatsApp(
                                    `Completed Token Proof (${ord.id})`,
                                    'Completed Settlement',
                                    ord.deliveryScreenshotFileName || `Token_Proof_${ord.id}.png`,
                                    ord.deliveryScreenshotPreviewUrl,
                                    showToast
                                  )
                                }
                                className="px-2.5 py-1 rounded-xl bg-emerald-600 text-white font-bold text-[11px]"
                              >
                                📲 Share via WhatsApp
                              </button>
                            </div>
                          </div>
                            </>
                          )}
                        </div>
                        );
                      })}
                    </div>
                  )}

                  {showPurchaseCol && (
                    <div className="bg-white rounded-2xl border border-navy-800/30 p-4 shadow-sm space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                        <h3 className="text-sm font-extrabold text-navy-900">🛒 MY SELL ORDERS</h3>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[11px] font-bold">
                          {settledSells.length}
                        </span>
                      </div>
                      {settledSells.length === 0 && (
                        <div className="p-4 rounded-xl bg-slate-50 text-xs text-slate-500">
                          No settled Purchase (SELL) orders yet.
                        </div>
                      )}
                      {settledSells.map((s) => renderClientAedTwoWayTokenCard('sell', s))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeView === 'change-pin' && (
              <div className="bg-white rounded-2xl border border-gold-500/40 p-5 space-y-4 text-xs max-w-md shadow-sm">
                <div className="border-b pb-2">
                  <h2 className="text-lg font-bold text-navy-900">🔢 Change 4-Digit Quick PIN</h2>
                  <p className="text-slate-500 mt-0.5">Update your 4-digit PIN used for quick mobile app unlocking.</p>
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="block font-semibold mb-1 text-navy-900">Current PIN</label>
                    <input
                      type="password"
                      maxLength={4}
                      value={cpCurrentPin}
                      onChange={(e) => setCpCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="••••"
                      className="w-full px-3 py-2 border rounded-xl font-mono text-center text-base tracking-[0.5em]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1 text-navy-900">New 4-Digit PIN</label>
                      <input
                        type="password"
                        maxLength={4}
                        value={cpNewPin}
                        onChange={(e) => setCpNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        placeholder="••••"
                        className="w-full px-3 py-2 border rounded-xl font-mono text-center text-base tracking-[0.5em]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1 text-navy-900">Confirm New PIN</label>
                      <input
                        type="password"
                        maxLength={4}
                        value={cpConfirmPin}
                        onChange={(e) => setCpConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        placeholder="••••"
                        className="w-full px-3 py-2 border rounded-xl font-mono text-center text-base tracking-[0.5em]"
                      />
                    </div>
                  </div>
                </div>
                <button
                  onClick={async () => {
                    if (!/^\d{4}$/.test(cpNewPin)) {
                      showToast('⚠️ New PIN must be exactly 4 digits.', 'error');
                      return;
                    }
                    if (cpNewPin !== cpConfirmPin) {
                      showToast('⚠️ New PIN and Confirm PIN do not match.', 'error');
                      return;
                    }
                    const ok = await onChangePin(cpCurrentPin, cpNewPin);
                    if (ok) {
                      setCpCurrentPin('');
                      setCpNewPin('');
                      setCpConfirmPin('');
                      setActiveView('home');
                    }
                  }}
                  className="w-full py-2.5 rounded-xl gold-gradient text-navy-950 font-bold shadow"
                >
                  Save New 4-Digit PIN
                </button>
              </div>
            )}

            {activeView === 'working-hours' && (
              <div className="space-y-4 text-xs">
                <div
                  className={`rounded-2xl border p-5 space-y-3 shadow-sm ${
                    platformStatus.isEffectivelyLive
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      : 'bg-rose-950 border-rose-500/50 text-rose-100'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-current/20 pb-2.5">
                    <h2 className="text-base font-extrabold">
                      {platformStatus.isEffectivelyLive
                        ? '🟢 Operating Hours — Desk Currently Open'
                        : platformStatus.tradingPaused
                        ? '⛔ Trading Stopped — Paused by Admin'
                        : '⛔ After-Hours Suspension'}
                    </h2>
                    <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-black/20">
                      {platformStatus.currentTimeLabel}
                    </span>
                  </div>
                  {platformStatus.isEffectivelyLive ? (
                    <p className="font-semibold">
                      Live rates and transactions are currently active ({platformStatus.workingHoursWindow || 'Mon–Sat 11:30 AM – 7:00 PM IST'}). You can place BUY, SELL, and Domestic Transfer requests.
                    </p>
                  ) : platformStatus.tradingPaused ? (
                    <div className="space-y-1.5">
                      <p className="font-bold">
                        TRADING STOPPED: All live rates and transactions are temporarily paused by Admin.
                      </p>
                      <p className="text-rose-300">
                        Please check back shortly. Normal Business Hours: {platformStatus.workingHoursWindow || 'Mon–Sat 11:30 AM – 7:00 PM IST'}.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <p className="font-bold">
                        AFTER-HOURS SUSPENSION: All live rates and transactions are currently suspended outside Business Hours ({platformStatus.workingHoursWindow || 'Mon–Sat 11:30 AM – 7:00 PM IST'}).
                      </p>
                      <p className="text-rose-300">
                        Rates &amp; orders resume during scheduled Business Hours, or when Admin opens the desk after hours.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeView === 'policies' && (
              <div className="space-y-4 text-xs">
                <div className="bg-white rounded-2xl border border-gold-500/40 p-5 space-y-2">
                  <h2 className="text-base font-bold text-navy-900 border-b pb-2">Terms & Conditions</h2>
                  <ul className="list-disc pl-5 space-y-1.5 text-slate-700">
                    {(platformStatus.termsConditions || []).map((item, idx) => (
                      <li key={idx}>
                        {item.title && <strong>{item.title} </strong>}
                        {item.text}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="bg-navy-900 text-white rounded-2xl border border-gold-500/40 p-5 space-y-2">
                  <h2 className="text-base font-bold text-gold-300 border-b border-gold-500/30 pb-2">Wallet Safety Measures</h2>
                  <ul className="list-disc pl-5 space-y-1.5 text-slate-200">
                    {(platformStatus.walletSafety || []).map((item, idx) => (
                      <li key={idx}>
                        {item.title && <strong>{item.title} </strong>}
                        {item.text}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {activeView === 'rate-history' && <RateHistoryTable rateHistory={rateHistory} />}

            {/* 5.5: whatever the admin publishes shows up here. Each entry can
                carry English, Hindi or both, so the toggle only offers a
                language that at least one published entry actually has. */}
            {activeView === 'faq' && (() => {
              const hasHindi = faqs.some((f) => (f.questionHi || '').trim() || (f.answerHi || '').trim());
              const hasEnglish = faqs.some((f) => (f.questionEn || '').trim() || (f.answerEn || '').trim());
              const useHindi = faqLang === 'hi' && hasHindi;
              const pick = (f) => {
                // Fall back to the other language rather than showing a blank
                // row when one side has not been written yet.
                const q = useHindi ? f.questionHi || f.questionEn : f.questionEn || f.questionHi;
                const a = useHindi ? f.answerHi || f.answerEn : f.answerEn || f.answerHi;
                return { q: (q || '').trim(), a: (a || '').trim() };
              };
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold text-navy-900">
                        ❓ {useHindi ? 'सामान्य प्रश्न (FAQ)' : 'Frequently Asked Questions'}
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        {useHindi
                          ? 'अगर आपका उत्तर यहाँ नहीं है, तो कृपया चैट में हमसे संपर्क करें।'
                          : 'If your answer is not here, please come back to us and chat over here.'}
                      </p>
                    </div>
                    {hasHindi && hasEnglish && (
                      <div className="flex rounded-xl overflow-hidden border border-navy-900">
                        <button
                          type="button"
                          onClick={() => setFaqLang('en')}
                          className={`px-3 py-1.5 text-[11px] font-bold transition ${
                            !useHindi ? 'bg-navy-900 text-gold-300' : 'bg-white text-navy-900'
                          }`}
                        >
                          English
                        </button>
                        <button
                          type="button"
                          onClick={() => setFaqLang('hi')}
                          className={`px-3 py-1.5 text-[11px] font-bold transition ${
                            useHindi ? 'bg-navy-900 text-gold-300' : 'bg-white text-navy-900'
                          }`}
                        >
                          हिंदी
                        </button>
                      </div>
                    )}
                  </div>

                  {faqs.length === 0 ? (
                    <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-center text-slate-500 text-sm">
                      No questions have been published yet. Please chat with the admin for any help.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {faqs.map((f, idx) => {
                        const { q, a } = pick(f);
                        if (!q) return null;
                        const isOpen = openFaqId === f.id;
                        return (
                          <div
                            key={f.id}
                            className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() => setOpenFaqId(isOpen ? '' : f.id)}
                              className="w-full flex items-start justify-between gap-3 px-3.5 py-3 text-left hover:bg-slate-50 transition"
                            >
                              <span className="flex items-start gap-2 min-w-0">
                                <span className="font-mono text-[11px] text-slate-400 pt-0.5">
                                  {String(idx + 1).padStart(2, '0')}
                                </span>
                                <span className="font-bold text-navy-900 text-sm leading-snug">{q}</span>
                              </span>
                              <span className="text-gold-600 font-bold shrink-0">{isOpen ? '−' : '+'}</span>
                            </button>
                            {isOpen && (
                              <div className="px-3.5 pb-3 pt-0 border-t border-slate-100">
                                <div className="pt-2.5 text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                                  {a || (useHindi ? 'उत्तर जल्द ही जोड़ा जाएगा।' : 'Answer coming soon.')}
                                </div>
                                {f.category && f.category !== 'General' && (
                                  <div className="mt-2 inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                                    {f.category}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {activeView === 'domestic-transfers' && (
              <div className="space-y-4">
                <div className="bg-white rounded-2xl border border-gold-500/40 p-4 sm:p-5 shadow-sm space-y-3 text-xs">
                  <h2 className="text-lg font-bold text-navy-900">🚚 Domestic Transfers</h2>
                  {!platformStatus.isEffectivelyLive ? (
                    <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 font-bold">
                      {platformStatus.tradingPaused
                        ? '⛔ Trading is temporarily STOPPED by Admin. New Domestic Transfer requests are paused.'
                        : `⛔ New Domestic Transfer requests are suspended outside working hours (${platformStatus.workingHoursWindow || 'Mon–Sat 11:30 AM – 7:00 PM IST'}).`}
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-semibold mb-1">From City</label>
                          <input
                            value={dtFrom}
                            onChange={(e) => setDtFrom(e.target.value)}
                            placeholder="e.g., Bhopal"
                            className="w-full px-3 py-2 border rounded-xl"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold mb-1">To City</label>
                          <input
                            value={dtTo}
                            onChange={(e) => setDtTo(e.target.value)}
                            placeholder="e.g., Delhi"
                            className="w-full px-3 py-2 border rounded-xl"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold mb-1">Amount (in ₹ Rupees)</label>
                          <input
                            type="number"
                            value={dtAmount}
                            onChange={(e) => setDtAmount(e.target.value)}
                            placeholder="e.g., 250000"
                            className="no-spinner w-full px-3 py-2 border rounded-xl"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold mb-1">OR Weight (in kg)</label>
                          <input
                            value={dtWeight}
                            onChange={(e) => setDtWeight(e.target.value)}
                            placeholder="e.g., 10 kg"
                            className="w-full px-3 py-2 border rounded-xl"
                          />
                        </div>
                      </div>
                      <ActionButton
                        onClick={async () => {
                          const ok = await onCreateDomesticTransfer({
                            from_city: dtFrom,
                            to_city: dtTo,
                            amount_inr: Number(dtAmount || 0),
                            weight_kg: dtWeight,
                          });
                          if (ok) {
                            setDtFrom('');
                            setDtTo('');
                            setDtAmount('');
                            setDtWeight('');
                          }
                        }}
                        busyLabel="⏳ Sending request..."
                        doneLabel="✅ Sent to Admin"
                        className="px-5 py-2.5 rounded-xl gold-gradient text-navy-950 font-bold shadow"
                      >
                        Send Request to Admin
                      </ActionButton>
                    </>
                  )}
                </div>

                <div className="space-y-3">
                  {/* A transfer the client cancelled themselves leaves their
                      screen. One the ADMIN declined stays, so they can see
                      that it was refused. */}
                  {domesticTransfers
                    .filter((dt) => !dt.cancelledByClient)
                    .map((dt) => {
                    const key = `dt-${dt.id}`;
                    const destForm = destTokenForms[key] || { city: dt.toCity };
                    const isDtOpen = Boolean(expandedDtIds[dt.id]);
                    // What the Admin has sent on this transfer and the
                    // client has not opened yet. The status pill alone only
                    // says where the transfer stands, not that it moved.
                    const dtUnreadIds = notifications
                      .filter((n) => n.unread && n.refId === dt.id)
                      .map((n) => n.id);
                    return (
                      <div key={dt.id} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
                        <div className={`flex flex-wrap justify-between items-center gap-2 ${isDtOpen ? 'border-b pb-2' : ''}`}>
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="font-mono font-bold px-2 py-0.5 rounded bg-navy-900 text-gold-300">{dt.id}</span>
                            <strong className="text-sm text-navy-900 ml-0.5">
                              {dt.fromCity} → {dt.toCity}
                            </strong>
                            {!isDtOpen && dt.amountInr > 0 && (
                              <span className="text-[11px] font-semibold text-emerald-700 ml-1">
                                • {formatINR(dt.amountInr)}
                              </span>
                            )}
                            {!isDtOpen && dt.weightKg && (
                              <span className="text-[11px] font-semibold text-amber-800 ml-1">
                                • {formatWeightKg(dt.weightKg)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (!isDtOpen && dtUnreadIds.length > 0) {
                                  onMarkNotificationsRead?.(dtUnreadIds);
                                }
                                setExpandedDtIds((prev) => ({ ...prev, [dt.id]: !isDtOpen }));
                              }}
                              className={`px-3 py-1 rounded-xl text-[11px] font-bold border transition inline-flex items-center gap-1 ${
                                isDtOpen
                                  ? 'bg-navy-900 text-gold-300 border-navy-900'
                                  : 'bg-slate-50 hover:bg-slate-100 text-navy-900 border-slate-300'
                              }`}
                            >
                              <span>View</span>
                              <span>{isDtOpen ? '▲' : '▼'}</span>
                            </button>
                            <span
                              className={`px-2.5 py-0.5 rounded-full font-bold ${
                                dt.status === 'Cancelled'
                                  ? 'bg-rose-100 text-rose-800'
                                  : dt.status === 'Completed'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-gold-300/40 text-navy-900'
                              }`}
                            >
                              {dt.status === 'Cancelled' ? '❌ Declined / Cancelled' : dt.status}
                            </span>
                            {dtUnreadIds.length > 0 && (
                              <span
                                title="Admin has sent you an update on this transfer"
                                className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-bold animate-pulse"
                              >
                                🔔 {dtUnreadIds.length}
                              </span>
                            )}
                            {/* Allowed whatever the status, Completed
                                included: this takes the row off the client's
                                list, it does not undo the transfer. */}
                            <DeleteOrderButton onDelete={() => onDeleteDomesticTransfer?.(dt.id)} />
                          </div>
                        </div>
                        <TxTimestamps item={dt} />

                        {isDtOpen && (
                          <>
                        <div className="flex flex-wrap gap-3 text-slate-700">
                          {dt.amountInr > 0 && (
                            <span>
                              Amount: <strong>{formatINR(dt.amountInr)}</strong>
                            </span>
                          )}
                          {dt.weightKg && (
                            <span>
                              Weight: <strong>{formatWeightKg(dt.weightKg)}</strong>
                            </span>
                          )}
                        </div>

                        {dt.charges ? (
                          <>
                            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-bold text-navy-900">
                                  📢 Admin Notice{' '}
                                  <span className="text-emerald-700 font-bold">• Charges: {dt.charges}</span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setPanelMinimized(`notice-${key}`, true)}
                                    className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold ${
                                      minimizedPanels[`notice-${key}`]
                                        ? 'bg-navy-900 text-gold-300 border-navy-900'
                                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                                    }`}
                                  >
                                    — Minimize
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPanelMinimized(`notice-${key}`, false)}
                                    className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold ${
                                      !minimizedPanels[`notice-${key}`]
                                        ? 'bg-navy-900 text-gold-300 border-navy-900'
                                        : 'bg-amber-50 hover:bg-amber-100 text-navy-900 border-amber-300'
                                    }`}
                                  >
                                    ⤢ Maximize
                                  </button>
                                </div>
                              </div>
                              {!minimizedPanels[`notice-${key}`] && (
                                <div className="space-y-1.5 pt-0.5">
                                  <div>
                                    <strong>Charges:</strong>{' '}
                                    <span className="text-emerald-700 font-bold">{dt.charges}</span>
                                  </div>
                                  <div>
                                    <strong>Note from Admin:</strong> {dt.adminNote}
                                  </div>
                                </div>
                              )}
                            </div>

                            {(() => {
                              const dtChargeCalc = getChargesTotalBreakdown(dt.charges, dt.amountInr, dt.weightKg);
                              return (
                                <div className="p-3 rounded-xl bg-gradient-to-r from-navy-950 via-navy-900 to-navy-950 text-white border border-gold-500/45 shadow-sm space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gold-500/25 pb-1.5">
                                    <span className="font-extrabold text-gold-300 text-[11px] uppercase tracking-wider">
                                      💳 Total Payable Amount
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                        dt.clientAgreed
                                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                                          : 'bg-amber-500/20 text-gold-200 border border-gold-400/40'
                                      }`}
                                    >
                                      {dt.clientAgreed ? '✔ Payment Confirmed' : '⏳ Awaiting Confirmation'}
                                    </span>
                                  </div>
                                  {dtChargeCalc ? (
                                    <div className="text-xs font-mono leading-relaxed">
                                      <span>Transfer Amount ({formatINR(dtChargeCalc.realAmount)})</span> +{' '}
                                      <span>Service Charge ({formatINR(dtChargeCalc.chargesAmount)})</span> ={' '}
                                      <strong className="text-emerald-300 text-sm font-extrabold">
                                        Total Payable Amount: {formatINR(dtChargeCalc.totalAmount)}
                                      </strong>
                                    </div>
                                  ) : (
                                    <div className="text-xs leading-relaxed">
                                      <span>
                                        Transfer Amount: <strong className="font-mono">{formatINR(dt.amountInr)}</strong>
                                      </span>{' '}
                                      + <span>Service Charge: <strong className="text-gold-300">{dt.charges}</strong></span>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {(() => {
                              const { preToken: dtPreConvo, postToken: dtPostConvo } = splitConversationStages(dt.conversation);
                              return (
                                <>
                            <OrderChatBox
                              title="💬 Conversation"
                              messages={dtPreConvo}
                              placeholder="Chat with Admin about quote or pickup..."
                              buttonLabel="💬 Reply"
                              minimized={Boolean(minimizedPanels[`convo-${key}`])}
                              onMinimize={() => setPanelMinimized(`convo-${key}`, true)}
                              onMaximize={() => setPanelMinimized(`convo-${key}`, false)}
                              onSend={(txt) => onReplyDomesticTransfer(dt.id, txt)}
                            />

                            {dt.status === 'Cancelled' ? (
                              <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 font-bold">
                                ❌ Domestic transfer was declined / cancelled.
                              </div>
                            ) : !dt.clientAgreed ? (() => {
                              const dtChargeCalc = getChargesTotalBreakdown(dt.charges, dt.amountInr, dt.weightKg);
                              return (
                              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                                <div className="font-bold text-navy-900">Proceed for Payment — Fund Disclaimer:</div>
                                <p className="text-amber-950">
                                  First you have to pay the funds &amp; charges to us at <strong>{dt.fromCity}</strong>, then you will receive the desired amount in <strong>{dt.toCity}</strong>. Do you agree on this condition?
                                </p>
                                {dtChargeCalc && (
                                  <div className="p-2.5 rounded-lg bg-white border border-emerald-300 text-emerald-950 font-bold">
                                    💰 Transfer Amount ({formatINR(dtChargeCalc.realAmount)}) + Service Charge ({formatINR(dtChargeCalc.chargesAmount)}) ={' '}
                                    <strong className="text-navy-900">Total Payable: {formatINR(dtChargeCalc.totalAmount)}</strong>
                                  </div>
                                )}
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    onClick={() => onAgreeDomesticTransfer(dt.id)}
                                    className="px-4 py-2 rounded-xl gold-gradient text-navy-950 font-bold shadow-sm"
                                  >
                                    ✅ Yes, I Agree for the Payment
                                    {dtChargeCalc ? ` (${formatINR(dtChargeCalc.totalAmount)})` : ''}
                                  </button>
                                  {!dt.paymentReceiptUploaded && onCancelDomesticTransfer && (
                                    <button
                                      type="button"
                                      onClick={() => onCancelDomesticTransfer(dt.id)}
                                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold"
                                    >
                                      ❌ Decline / Cancel
                                    </button>
                                  )}
                                </div>
                              </div>
                              );
                            })() : !dt.originToken ? (
                              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 font-semibold">
                                ⏳ Waiting for Admin to issue your {dt.fromCity} Payment Token...
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                <div className="p-3 rounded-xl bg-navy-900 text-white border border-gold-500/40 space-y-2">
                                  <div className="flex flex-wrap justify-between items-center gap-1.5">
                                    <span className="font-bold text-gold-300">Admin {dt.fromCity} Token (Pay Here)</span>
                                    <div className="flex flex-wrap gap-1.5">
                                      <button
                                        onClick={() =>
                                          copyTextToClipboard(format7FieldTokenText(dt.originToken), `${dt.fromCity} Token`, showToast)
                                        }
                                        className="px-2.5 py-1 rounded-lg gold-gradient text-navy-950 font-bold text-[11px]"
                                      >
                                        📋 Copy Token
                                      </button>
                                      <button
                                        onClick={() =>
                                          shareTokenTextViaWhatsApp(
                                            format7FieldTokenText(dt.originToken),
                                            `${dt.fromCity} Token (${dt.id})`,
                                            showToast
                                          )
                                        }
                                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                                      >
                                        📲 Share via WhatsApp
                                      </button>
                                    </div>
                                  </div>
                                  <div className="font-mono text-[11px] space-y-0.5 text-slate-200">
                                    <div>1. Denomination: {dt.originToken.denomination}</div>
                                    <div>2. Serial: {dt.originToken.serial}</div>
                                    <div>3. Name: {dt.originToken.name}</div>
                                    <div>4. Mobile number: {dt.originToken.mobile}</div>
                                    <div>5. City: {dt.originToken.city}</div>
                                    <div>6. Amount: {dt.originToken.amount}</div>
                                    <div>7. Remark: {dt.originToken.remark}</div>
                                  </div>
                                  <div className="pt-2 border-t border-gold-500/20 space-y-1.5">
                                    <div className="font-bold text-gold-300">Step 2A: Upload Paid {dt.fromCity} Token Image</div>
                                    {renderTokenImageUploadControls({
                                      stageKey: `dt-receipt-${dt.id}`,
                                      label: `Paid ${dt.fromCity} Token Image (${dt.id})`,
                                      dark: true,
                                      uploaded: dt.paymentReceiptUploaded,
                                      uploadedFileName: dt.paymentReceiptFileName,
                                      uploadedPreviewUrl: dt.paymentReceiptPreviewUrl,
                                      onSend: (file) => onUploadDomesticReceipt(dt.id, file),
                                    })}
                                    {/* 4.3: the confirmation is shown here too,
                                        right under the token the client
                                        uploaded, not only in Notifications. */}
                                    {dt.paymentConfirmedByAdmin && (
                                      <div className="p-2.5 rounded-xl bg-emerald-100 border-2 border-emerald-500 text-emerald-950 space-y-1 shadow-sm">
                                        <div className="font-extrabold text-emerald-900 flex items-center gap-1.5">
                                          <span>✅</span>
                                          <span>Payment Confirmed by Admin</span>
                                        </div>
                                        <div className="font-semibold leading-relaxed text-[11px]">
                                          Your payment at origin city {dt.fromCity} (amount{' '}
                                          {dt.originToken?.amount || formatINR(dt.amountInr)}) has been
                                          confirmed/received by the admin.
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <div className="p-3 rounded-xl bg-slate-50 border border-slate-300 space-y-2">
                                  <div className="font-bold text-navy-900">
                                    Step 2B: Upload {dt.toCity} Receiver Token
                                  </div>
                                  {dt.destinationToken ? (
                                    <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-300 font-mono text-[11px] space-y-0.5">
                                      <div className="font-bold text-emerald-900 font-sans">
                                        ✔ {dt.toCity} Token Submitted to Admin:
                                      </div>
                                      <div>1. Denomination: {dt.destinationToken.denomination}</div>
                                      <div>2. Serial: {dt.destinationToken.serial}</div>
                                      <div>3. Name: {dt.destinationToken.name}</div>
                                      <div>4. Mobile: {dt.destinationToken.mobile}</div>
                                      <div>5. City: {dt.destinationToken.city}</div>
                                      <div>6. Amount: {dt.destinationToken.amount}</div>
                                      <div>7. Remark: {dt.destinationToken.remark}</div>
                                      {/* 4.6: the admin's image opens right
                                          here, under the client's own token,
                                          instead of only in a tab at the
                                          bottom of the transfer. */}
                                      {(dt.deliveryScreenshotPreviewUrl || dt.adminReceivedTokenPhotoUrl) && (
                                        <div className="pt-1.5 font-sans">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onOpenPhotoModal({
                                                title: `Token Image from Admin (${dt.id})`,
                                                subtitle: `${dt.fromCity} → ${dt.toCity}`,
                                                fileName:
                                                  dt.deliveryScreenshotFileName ||
                                                  dt.adminReceivedTokenPhotoName ||
                                                  `token_image_${dt.id}.png`,
                                                previewUrl:
                                                  dt.deliveryScreenshotPreviewUrl ||
                                                  dt.adminReceivedTokenPhotoUrl,
                                              })
                                            }
                                            className="w-full py-1.5 px-3 rounded-lg bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold text-[11px]"
                                          >
                                            🔍 View Uploaded Image by Admin
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <>
                                      <div className="grid grid-cols-2 gap-1.5">
                                        <input
                                          value={destForm.denomination || ''}
                                          onChange={(e) => updateDestForm(key, 'denomination', e.target.value)}
                                          placeholder="1. Denomination"
                                          className="px-2.5 py-1.5 border rounded-lg bg-white"
                                        />
                                        <input
                                          value={destForm.serial || ''}
                                          onChange={(e) => updateDestForm(key, 'serial', e.target.value)}
                                          placeholder="2. Serial Number"
                                          className="px-2.5 py-1.5 border rounded-lg bg-white font-mono"
                                        />
                                        <input
                                          value={destForm.name || ''}
                                          onChange={(e) => updateDestForm(key, 'name', e.target.value)}
                                          placeholder="3. Receiver Name"
                                          className="px-2.5 py-1.5 border rounded-lg bg-white"
                                        />
                                        <input
                                          value={destForm.mobile || ''}
                                          onChange={(e) => updateDestForm(key, 'mobile', e.target.value)}
                                          placeholder="4. Mobile Number"
                                          className="px-2.5 py-1.5 border rounded-lg bg-white"
                                        />
                                        <input
                                          value={destForm.city || ''}
                                          onChange={(e) => updateDestForm(key, 'city', e.target.value)}
                                          placeholder="5. City"
                                          className="px-2.5 py-1.5 border rounded-lg bg-white"
                                        />
                                        <input
                                          value={destForm.amount || ''}
                                          onChange={(e) => updateDestForm(key, 'amount', e.target.value)}
                                          placeholder="6. Amount"
                                          className="px-2.5 py-1.5 border rounded-lg bg-white"
                                        />
                                        <input
                                          value={destForm.remark || ''}
                                          onChange={(e) => updateDestForm(key, 'remark', e.target.value)}
                                          placeholder="7. Remark"
                                          className="col-span-2 px-2.5 py-1.5 border rounded-lg bg-white"
                                        />
                                      </div>
                                      <div className="flex justify-end pt-1">
                                        <button
                                          onClick={() => onSubmitDomesticDestToken(dt.id, destForm)}
                                          className="px-3 py-1.5 rounded-lg gold-gradient text-navy-950 font-bold"
                                        >
                                          Send {dt.toCity} Token to Admin
                                        </button>
                                      </div>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}

                            {dt.originToken && (
                              <OrderChatBox
                                title="💬 Chat with Admin (About Generated Tokens)"
                                messages={dtPostConvo}
                                placeholder="Ask about the token, share a number, or message Admin..."
                                buttonLabel="Send to Admin"
                                minimized={Boolean(minimizedPanels[`posttoken-${key}`])}
                                onMinimize={() => setPanelMinimized(`posttoken-${key}`, true)}
                                onMaximize={() => setPanelMinimized(`posttoken-${key}`, false)}
                                onSend={(txt) => onReplyDomesticTransfer(dt.id, txt, 'post_token')}
                              />
                            )}
                                </>
                              );
                            })()}
                          </>
                        ) : (
                          <div className="text-slate-500 italic">Awaiting Admin quote &amp; charges...</div>
                        )}

                        {dt.adminReceivedTokenPhotoName && (
                          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-300 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {dt.adminReceivedTokenPhotoUrl ? (
                                <img
                                  src={dt.adminReceivedTokenPhotoUrl}
                                  alt="Admin Token Photo"
                                  onClick={() =>
                                    onOpenPhotoModal({
                                      title: `Admin Token Photo (${dt.id})`,
                                      subtitle: 'Uploaded by Admin Desk',
                                      fileName: dt.adminReceivedTokenPhotoName,
                                      previewUrl: dt.adminReceivedTokenPhotoUrl,
                                    })
                                  }
                                  className="w-11 h-11 rounded-lg object-cover border border-navy-800 cursor-pointer"
                                />
                              ) : (
                                <span>🖼️</span>
                              )}
                              <div>
                                <div className="font-bold text-navy-900">Admin Uploaded Token Photo</div>
                                <div className="text-[11px] font-mono text-slate-600">{dt.adminReceivedTokenPhotoName}</div>
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                onClick={() =>
                                  onOpenPhotoModal({
                                    title: `Admin Token Photo (${dt.id})`,
                                    subtitle: 'Uploaded by Admin Desk',
                                    fileName: dt.adminReceivedTokenPhotoName,
                                    previewUrl: dt.adminReceivedTokenPhotoUrl,
                                  })
                                }
                                className="px-2.5 py-1 rounded-xl bg-navy-900 text-gold-300 font-bold text-[11px]"
                              >
                                🔍 View
                              </button>
                              <button
                                onClick={() =>
                                  downloadTokenOrProofImage(
                                    dt.adminReceivedTokenPhotoName,
                                    dt.adminReceivedTokenPhotoUrl,
                                    `Admin Token Photo (${dt.id})`,
                                    'Uploaded by Admin Desk',
                                    showToast
                                  )
                                }
                                className="px-2.5 py-1 rounded-xl gold-gradient text-navy-950 font-bold text-[11px]"
                              >
                                ⬇️ Download
                              </button>
                              <button
                                onClick={() =>
                                  shareTokenOrProofViaWhatsApp(
                                    `Admin Token Photo (${dt.id})`,
                                    'Uploaded by Admin Desk',
                                    dt.adminReceivedTokenPhotoName,
                                    dt.adminReceivedTokenPhotoUrl,
                                    showToast
                                  )
                                }
                                className="px-2.5 py-1 rounded-xl bg-emerald-600 text-white font-bold text-[11px]"
                              >
                                📲 Share via WhatsApp
                              </button>
                            </div>
                          </div>
                        )}

                        {/* 4.6: the Admin Delivery Confirmation Screenshot tab
                            is gone. The image opens under the client's own
                            token above; here only the plain result is shown. */}
                        {dt.deliveryScreenshotUploaded && (
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 font-extrabold text-center">
                            ✅ Transaction Completed by the Admin
                          </div>
                        )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {bottomChannelFlyers.length > 0 && (
          <div className="bg-navy-950 border-t border-gold-400/70 px-3 py-2 shrink-0">
            <div
              ref={bottomFlyerRef}
              className="flyer-marquee-wrap overflow-hidden text-xs text-gold-200 golden-blink rounded-xl px-3 py-1.5 border border-gold-400/40"
            >
              <div className="flyer-marquee-shift">
                <div className="flyer-marquee-track">
                  {bottomChannelFlyers.map((f, idx) => (
                    <React.Fragment key={f.id}>
                      {idx > 0 && <span className="text-gold-400">✦</span>}
                      <span className="inline-flex items-center gap-1.5">
                        <span>📢</span>
                        <strong className="text-gold-300">{f.title}:</strong>
                        <span className="text-slate-100">{f.message}</span>
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {isMobile && (
          <div className="bg-navy-900 text-white px-2.5 py-2 border-t border-gold-500/30 shrink-0 z-20">
            {/* Four tabs now (Pending, Unsettled, Completed, Transaction
                History), so the grid and type size are tuned to keep them on
                one row on a phone. "Transaction History" does not fit in a
                quarter of a phone's width and was cut down to "History",
                which reads as the Rate History section listed elsewhere.
                Abbreviated instead, so it fits and still says which one. */}
            <div className="grid grid-cols-4 gap-1 text-[10px]">
              <button
                onClick={() => setActiveView('pending')}
                className={`relative py-2 px-1 rounded-xl font-semibold text-center transition ${
                  activeView === 'pending'
                    ? 'gold-gradient text-navy-950 font-bold shadow'
                    : 'bg-navy-800 text-slate-200 border border-slate-700'
                }`}
              >
                <span className="block truncate">⏳ Pending ({pendingCount})</span>
                {unreadPendingCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold leading-[16px] animate-pulse">
                    {unreadPendingCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => setActiveView('unsettled')}
                className={`relative py-2 px-1 rounded-xl font-semibold text-center transition ${
                  activeView === 'unsettled'
                    ? 'gold-gradient text-navy-950 font-bold shadow'
                    : 'bg-navy-800 text-slate-200 border border-slate-700'
                }`}
              >
                <span className="block truncate">🔄 Unsettled ({unsettledCount})</span>
                {unreadUnsettledCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold leading-[16px] animate-pulse">
                    {unreadUnsettledCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => setActiveView('settled')}
                className={`relative py-2 px-1 rounded-xl font-semibold text-center transition ${
                  activeView === 'settled'
                    ? 'gold-gradient text-navy-950 font-bold shadow'
                    : 'bg-navy-800 text-slate-200 border border-slate-700'
                }`}
              >
                <span className="block truncate">✅ Done ({settledCount})</span>
                {unreadSettledCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold leading-[16px] animate-pulse">
                    {unreadSettledCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => setActiveView('history')}
                className={`py-2 px-1 rounded-xl font-semibold text-center truncate transition ${
                  activeView === 'history'
                    ? 'gold-gradient text-navy-950 font-bold shadow'
                    : 'bg-navy-800 text-slate-200 border border-slate-700'
                }`}
              >
                📚 Tr History
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Floating Support Chatbot */}
      <div className="fixed bottom-4 right-4 z-40">
        {chatOpen ? (
          <div className="w-80 bg-white rounded-2xl shadow-2xl border border-gold-500/50 overflow-hidden text-xs">
            <div className="bg-navy-900 text-white px-4 py-2.5 flex justify-between items-center">
              <div>
                <div className="font-bold text-gold-300">💬 S$TT Support Chatbot</div>
                <div className={`text-[10px] ${platformStatus.isEffectivelyLive ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {platformStatus.tradingPaused
                    ? '● Trading Stopped • Leave WhatsApp Number'
                    : platformStatus.isEffectivelyLive
                    ? `● Working Hours (${platformStatus.workingHoursWindow || '11:30 AM – 7:00 PM IST'}) • Live Agent Queue`
                    : '● After Working Hours • Leave WhatsApp Number'}
                </div>
              </div>
              {/* Was a bare 10x16px grey glyph: visible on a desktop, all
                  but unhittable on a phone, which is why the chat read as
                  having no way out. Now a 40px square with a border. */}
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                title="Close chat"
                aria-label="Close chat"
                className="shrink-0 h-10 w-10 flex items-center justify-center rounded-lg bg-white/10 hover:bg-rose-600 border border-white/40 text-white text-base font-bold leading-none transition"
              >
                ✕
              </button>
            </div>
            <div ref={helpChatRef} className="p-3 h-52 overflow-y-auto space-y-2 bg-slate-50">
              {chatMessages.map((m) => (
                <div key={m.id} className={m.sender === 'user' ? 'text-right' : 'text-left'}>
                  <span
                    className={`inline-block px-3 py-1.5 rounded-xl ${
                      m.sender === 'user'
                        ? 'bg-navy-900 text-white'
                        : m.sender === 'admin'
                        ? 'bg-amber-50 border border-gold-500 text-navy-950 font-semibold'
                        : 'bg-white border text-slate-800'
                    }`}
                  >
                    {m.sender === 'admin' && (
                      <span className="block text-[10px] font-extrabold text-gold-700">🛡️ Admin Desk:</span>
                    )}
                    {m.text}
                  </span>
                </div>
              ))}
            </div>
            <div className="p-2 border-t bg-white flex gap-1.5">
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && chatInput.trim()) {
                    const txt = chatInput.trim();
                    setChatInput('');
                    await onPostChat(txt, isMobile ? 'Mobile App' : 'Website');
                  }
                }}
                placeholder={
                  platformStatus.isWorkingHours
                    ? 'Raise your query...'
                    : 'Type your query or leave your WhatsApp number...'
                }
                className="flex-1 px-2.5 py-1.5 border rounded-xl"
              />
              <button
                onClick={async () => {
                  if (!chatInput.trim()) return;
                  const txt = chatInput.trim();
                  setChatInput('');
                  await onPostChat(txt, isMobile ? 'Mobile App' : 'Website');
                }}
                className="px-3 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold"
              >
                Send
              </button>
            </div>
            {/* A second way out, at the end of the conversation rather than
                above it. After typing, the eye and the thumb are down here,
                not back at the header, so this is where a client looks for
                the way to shut the chat. */}
            <div className="px-2 pb-2 bg-white">
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                className="w-full py-2 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold transition"
              >
                ✕ Close Chat
              </button>
            </div>
          </div>
        ) : (
          !isMobile && (
            <button
              onClick={() => {
                setChatOpen(true);
                onOpenChat();
              }}
              className="px-4 py-2.5 rounded-full gold-gradient text-navy-950 font-bold text-xs shadow-xl border border-navy-900"
            >
              💬 S$TT Help Chat
            </button>
          )
        )}
      </div>

      {/* Payment Token Issued Modal */}
      <ModalShell open={Boolean(issuedTokenModal)} onClose={() => setIssuedTokenModal(null)}>
        {issuedTokenModal && (() => {
          const liveOrd = buyOrders.find((o) => o.id === issuedTokenModal.id) || issuedTokenModal;
          const verticalToken = getVerticalTokenText(liveOrd);
          return (
            <div className="space-y-4">
              <div className="bg-navy-900 text-white p-4 rounded-xl border border-gold-500/40">
                <div className="text-xs text-gold-300 font-bold uppercase">Payment Token Issued</div>
                <div className="text-lg font-extrabold mt-0.5">Payable: {formatINR(liveOrd.totalAmount)}</div>
              </div>
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs space-y-1.5">
                <div className="font-bold text-navy-900">Admin Token Details:</div>
                <div className="font-mono text-slate-800 whitespace-pre-line leading-relaxed">
                  {verticalToken}
                </div>
              </div>

              <OrderChatBox
                title="💬 Chat with Admin (About This Token)"
                messages={liveOrd.aedConversation || []}
                placeholder="Question about token, share contact number, or message Admin..."
                buttonLabel="Send"
                minimized={Boolean(minimizedPanels[`modal-chat-${liveOrd.id}`])}
                onMinimize={() => setPanelMinimized(`modal-chat-${liveOrd.id}`, true)}
                onMaximize={() => setPanelMinimized(`modal-chat-${liveOrd.id}`, false)}
                onSend={(txt) => onReplyAedBuy(liveOrd.id, txt)}
              />

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => copyTextToClipboard(verticalToken, 'Token Details', showToast)}
                  className="flex-1 py-2.5 rounded-xl bg-navy-900 text-gold-300 font-bold text-xs"
                >
                  📋 Copy Token Details
                </button>
                <button
                  onClick={() =>
                    shareTokenTextViaWhatsApp(
                      verticalToken,
                      `Payment Token (${liveOrd.id})`,
                      showToast
                    )
                  }
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-xs"
                >
                  📲 Share via WhatsApp
                </button>
                {onCancelBuyOrder && (
                  <button
                    onClick={async () => {
                      await onCancelBuyOrder(liveOrd.id);
                      setIssuedTokenModal(null);
                    }}
                    className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow"
                  >
                    ❌ Cancel Purchase
                  </button>
                )}
                <div className="w-full p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[11px] font-semibold leading-relaxed">
                  If you have copied the token details or shared them on WhatsApp and wish to pay against this token, this purchase will appear in Pending Purchase. Please upload the payment token image there. Click the tab below to move this purchase to Pending Purchase, or cancel it if you do not wish to proceed.
                </div>
                <button
                  onClick={() => {
                    setIssuedTokenModal(null);
                    setActiveView('pending');
                  }}
                  className="w-full py-2.5 rounded-xl gold-gradient text-navy-950 font-bold text-xs leading-snug"
                >
                  TO MOVE THIS PURCHASE TO PENDING CLICK HERE
                </button>
              </div>
            </div>
          );
        })()}
      </ModalShell>

      <ClientProfileModal
        open={profileModalOpen}
        client={client}
        onClose={() => setProfileModalOpen(false)}
        onSave={onUpdateProfile}
        showToast={showToast}
      />
    </div>
  );
}
