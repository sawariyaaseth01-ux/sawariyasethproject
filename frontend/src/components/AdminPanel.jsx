import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useChatAutoScroll } from '../utils/useChatAutoScroll';
import { api } from '../api';
import {
  copyTextToClipboard,
  downloadTokenOrProofImage,
  format7FieldTokenText,
  formatINR,
  formatWeightKg,
  getChargesTotalBreakdown,
  getSlabEffectiveRate,
  getVerticalTokenText,
  shareScannerAndWalletViaWhatsApp,
  shareTokenOrProofViaWhatsApp,
  shareTokenTextViaWhatsApp,
  shrinkImageForUpload,
  splitConversationStages,
} from '../utils/helpers';
import { ActionButton } from './ActionButton';
import { NOTIFICATION_SOUNDS, playNotificationSound } from '../utils/notificationSound';
import { PushToggle } from './PushToggle';
import { ModalShell } from './Modals';
import { OrderChatBox } from './OrderChatBox';
import { RateHistoryTable } from './RateHistoryTable';
import { TxTimestamps } from './TxTimestamps';

export function AdminPanel({
  platformStatus,
  onRefreshNow,
  products,
  buyOrders,
  sellOrders,
  domesticTransfers,
  clients,
  groups,
  tokens,
  flyers,
  chatMessages,
  attendanceLogs = [],
  liveClients = [],
  rateHistory = [],
  notifications = [],
  onMarkNotificationsRead,
  onToggleAfterHoursOverride,
  onToggleTradingPause,
  onUpdateBusinessHours,
  onUpdatePolicies,
  onUpdateProductRates,
  onToggleProductSuspend,
  onSaveEditedProduct,
  onCreateProduct,
  onDismissBuyAlerts,
  onConfirmBuyPayment,
  onCompleteBuyOrder,
  onCancelBuyOrder,
  onReplyBuyOrder,
  onMarkBuyRead,
  onIssueBuyToken,
  onUpdateBuyDestToken,
  onReplySellOrder,
  onMarkSellRead,
  onIssueSellToken,
  onUpdateSellDestToken,
  onConfirmSellReceipt,
  onSendSellBankDetails,
  onCompleteSellOrder,
  onCancelSellOrder,
  onReplyDomesticTransfer,
  onMarkDomesticRead,
  onChatDomesticTransfer,
  onIssueDomesticToken,
  onUpdateDomesticDestToken,
  onConfirmDomesticReceipt,
  onCompleteDomesticTransfer,
  faqs = [],
  onCreateFaq,
  onUpdateFaq,
  onToggleFaq,
  onDeleteFaq,
  onCancelDomesticTransfer,
  onCreateClient,
  onUpdateClient,
  onToggleClientLock,
  onChangeClientPassword,
  onResetClientPin,
  onCreateGroup,
  onCreateToken,
  onUpdateToken,
  onMarkTokenUsed,
  onRestoreToken,
  onCreateFlyer,
  onToggleFlyer,
  onClearFlyers,
  onDeleteFlyer,
  onReplyChat,
  onMarkChatRead,
  onMarkAttendanceRead,
  onOpenTokenModal,
  onOpenPhotoModal,
  onPreviewImageUpload,
  onLogout,
  showToast,
}) {
  const [activeModule, setActiveModule] = useState('update-rates');
  const [dtFilter, setDtFilter] = useState('Pending');
  const [usdtSaleFilter, setUsdtSaleFilter] = useState('Pending Sale');
  const [aedSaleFilter, setAedSaleFilter] = useState('Pending Sale');
  const [usdtPurchaseFilter, setUsdtPurchaseFilter] = useState('Pending Purchase');
  const [aedPurchaseFilter, setAedPurchaseFilter] = useState('Pending Purchase');
  const [clientTab, setClientTab] = useState('Active Clients');
  const [expandedProductId, setExpandedProductId] = useState(null);
  const [editingProductId, setEditingProductId] = useState(null);
  const [editProdDraft, setEditProdDraft] = useState(null);
  const [rateDrafts, setRateDrafts] = useState({});

  const [newProdName, setNewProdName] = useState('');
  const [newProdBuy, setNewProdBuy] = useState('100.00');
  const [newProdSell, setNewProdSell] = useState('98.50');
  const [newProdIsLive, setNewProdIsLive] = useState(true);
  const [newProdDisclaimer, setNewProdDisclaimer] = useState('');
  const [newProdBuySlabs, setNewProdBuySlabs] = useState([
    { range_text: '50000 – above', sign: '+', offset: '0.00' },
    { range_text: '10000 – 49999', sign: '+', offset: '0.05' },
  ]);
  const [newProdSellSlabs, setNewProdSellSlabs] = useState([
    { range_text: '50000 – above', sign: '-', offset: '0.00' },
    { range_text: '10000 – 49999', sign: '-', offset: '0.10' },
  ]);

  // Add New Client & Group Creation states (WITH 4-Digit PIN)
  const [ncUsername, setNcUsername] = useState('');
  const [ncPassword, setNcPassword] = useState('Welcome@123');
  const [ncConfirm, setNcConfirm] = useState('Welcome@123');
  const [ncShowPass, setNcShowPass] = useState(false);
  const [ncPin, setNcPin] = useState('');
  const [ncEmail, setNcEmail] = useState('');
  const [ncPhone, setNcPhone] = useState('');
  const [ncReferred, setNcReferred] = useState('');
  const [ncGroup, setNcGroup] = useState(groups[0]?.name || '');

  const [ngName, setNgName] = useState('');
  const [ngMobile, setNgMobile] = useState('');
  const [ngGroupName, setNgGroupName] = useState('');

  // Upload Token Pool form
  const [tokDenom, setTokDenom] = useState('');
  const [tokSerial, setTokSerial] = useState('');
  const [tokName, setTokName] = useState('');
  const [tokMobile, setTokMobile] = useState('');
  const [tokCity, setTokCity] = useState('');
  const [tokAmount, setTokAmount] = useState('');
  const [tokRemarks, setTokRemarks] = useState('');

  // Flyers form
  const [flyTitle, setFlyTitle] = useState('');
  const [flyMessage, setFlyMessage] = useState('');
  const [flyPlacement, setFlyPlacement] = useState('Top Banner');
  const [flySection, setFlySection] = useState('All Sections');
  const [flyChannel, setFlyChannel] = useState('Both');

  // Chat state
  const [selectedChatClientCode, setSelectedChatClientCode] = useState(clients[0]?.id || '');
  // The thread panel under the client table. It used to have no closed
  // state: its client fell back to clients[0], so something was always
  // open and there was nothing to shut. View opens it, the cross shuts it.
  const [chatThreadOpen, setChatThreadOpen] = useState(true);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const [adminChatInput, setAdminChatInput] = useState('');
  const [drawerChatInput, setDrawerChatInput] = useState('');

  // Order dynamic drafts
  const [replyDrafts, setReplyDrafts] = useState({});
  const [tokenIssueDrafts, setTokenIssueDrafts] = useState({});
  const [editingOriginTokenIds, setEditingOriginTokenIds] = useState({});
  const [originSavedIds, setOriginSavedIds] = useState({});
  const [destTokenUpdateDrafts, setDestTokenUpdateDrafts] = useState({});

  // Client & Token management modals
  const [clientModal, setClientModal] = useState(null); // { mode: 'view'|'edit', client }
  const [editShowPass, setEditShowPass] = useState(false);
  const [clientProfileLogs, setClientProfileLogs] = useState([]);
  const [loadingClientProfileLogs, setLoadingClientProfileLogs] = useState(false);
  const [tokenPoolModal, setTokenPoolModal] = useState(null); // { mode: 'view'|'edit', token }
  const [stockPromptProduct, setStockPromptProduct] = useState(null);
  const [selectedDtId, setSelectedDtId] = useState(null);
  const [selectedUsdtSaleId, setSelectedUsdtSaleId] = useState(null);
  const [selectedUsdtPurchaseId, setSelectedUsdtPurchaseId] = useState(null);
  const [selectedAedSaleId, setSelectedAedSaleId] = useState(null);
  const [selectedAedPurchaseId, setSelectedAedPurchaseId] = useState(null);
  const [notifFilter, setNotifFilter] = useState('Active');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const stageAdminImage = (label, event, onConfirm) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (onPreviewImageUpload) {
      onPreviewImageUpload(label, file, onConfirm);
    } else {
      onConfirm(file);
    }
  };

  const putStagedDelivery = async (key, rawFile) => {
    // Shrink here, once, rather than at send time: the staged copy, the
    // preview and the bytes that go to the server are then all the same
    // image, and the admin's wait at the end is a fraction of what it was.
    const file = await shrinkImageForUpload(rawFile);
    setStagedDelivery((prev) => {
      const old = prev[key];
      if (old?.previewUrl) {
        try {
          URL.revokeObjectURL(old.previewUrl);
        } catch {
          // The URL was already released; nothing to clean up.
        }
      }
      return { ...prev, [key]: { file, previewUrl: URL.createObjectURL(file), saved: false } };
    });
  };

  const clearStagedDelivery = (key) => {
    setStagedDelivery((prev) => {
      const next = { ...prev };
      if (next[key]?.previewUrl) {
        try {
          URL.revokeObjectURL(next[key].previewUrl);
        } catch {
          // Already released.
        }
      }
      delete next[key];
      return next;
    });
  };

  /**
   * The image block on its own: Upload Token Image first, and only once an
   * image exists do View, Edit and Save appear.
   *
   * The file picker used to complete the order the instant a file was chosen,
   * so a wrong image could not be caught. The image is staged here and sent
   * by a separate action, which may sit right below (renderDeliveryUpload) or
   * at the foot of the order (renderSendCompleteButton).
   */
  const renderTokenImageBlock = ({ key, label }) => {
    const staged = stagedDelivery[key];
    const isSending = sendingDeliveryKey === key;
    return (
      <div className="w-full">
        <div className="p-2.5 rounded-xl bg-white border border-dashed border-navy-400 space-y-2">
          <label className="px-3.5 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold text-xs shadow cursor-pointer inline-flex items-center gap-1">
            <span>{staged ? '🔄 Replace Token Image' : '📤 Upload Token Image'}</span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) putStagedDelivery(key, file);
              }}
              className="hidden"
            />
          </label>

          {staged && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-mono font-bold text-navy-900 truncate">📎 {staged.file.name}</span>
                {staged.saved && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold text-[10px]">
                    ✔ Saved
                  </span>
                )}
              </div>
              {/* Only once an image exists: View, Edit, Save. */}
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
                  disabled={isSending}
                  onClick={() =>
                    onPreviewImageUpload?.(label, staged.file, (edited) => putStagedDelivery(key, edited))
                  }
                  className="py-1.5 px-2 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-bold text-[11px]"
                >
                  ✏️ Edit
                </button>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => {
                    setStagedDelivery((prev) => ({
                      ...prev,
                      [key]: prev[key] ? { ...prev[key], saved: true } : prev[key],
                    }));
                    showToast('💾 Token image saved! Use the button below to send it to the client.', 'success');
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
            </>
          )}
        </div>
      </div>
    );
  };

  /**
   * The send action on its own, for the foot of an order. It sends the image
   * already staged in the block above under the same key, so the admin is not
   * asked to pick the file a second time.
   */
  const renderSendCompleteButton = ({ key, sendLabel, waitingLabel, onSend }) => {
    const staged = stagedDelivery[key];
    const isSending = sendingDeliveryKey === key;
    return (
      <div className="w-full space-y-1">
        <button
          type="button"
          disabled={!staged || isSending}
          onClick={async () => {
            if (!staged) return;
            setSendingDeliveryKey(key);
            try {
              const res = await onSend(staged.file);
              // A failed action resolves to null, so only a truthy result
              // means the image reached the client and may be discarded.
              if (res) clearStagedDelivery(key);
            } finally {
              setSendingDeliveryKey('');
            }
          }}
          className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[11px] shadow disabled:opacity-50 disabled:cursor-not-allowed leading-snug"
        >
          {isSending ? '⏳ Sending to Client...' : sendLabel}
        </button>
        {!staged && waitingLabel && (
          <div className="text-[10px] text-slate-500 text-center leading-snug">{waitingLabel}</div>
        )}
      </div>
    );
  };

  /** Block and send action together, for places that want them adjacent. */
  const renderDeliveryUpload = ({ key, label, sendLabel, onSend }) => (
    <div className="w-full space-y-2">
      {renderTokenImageBlock({ key, label })}
      {renderSendCompleteButton({ key, sendLabel, onSend })}
    </div>
  );

  const getAdminOrderLocation = (item) => {
    if (!item) return 'Head Office Counter';
    if (item.fromCity || item.toCity) {
      return [item.fromCity, item.toCity].filter(Boolean).join(' → ');
    }
    if (item.productId === 'aed' && (item.indiaPaymentCity || item.pickupCity || item.city)) {
      const aedPts = [item.indiaPaymentCity, item.pickupCity || item.city]
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      if (aedPts.length > 0) return [...new Set(aedPts)].join(' → ');
    }
    const tokenParts = String(item.tokenSummary || '')
      .split('|')
      .map((x) => x.trim())
      .filter(Boolean);
    const tokenCity = tokenParts.length >= 4 ? tokenParts[tokenParts.length - 1] : '';
    const locs = [
      item.indiaPaymentCity,
      item.pickupCity,
      item.city,
      item.originToken?.city,
      item.destinationToken?.city,
      tokenCity,
    ]
      .map((v) => String(v || '').trim())
      .filter(Boolean);
    const unique = [...new Set(locs)];
    return unique.length > 0 ? unique.join(' / ') : 'Head Office Counter';
  };
  const [adminControlOpen, setAdminControlOpen] = useState(false);

  useEffect(() => {
    if (clientModal?.mode !== 'view' || !clientModal?.client?.id) {
      setClientProfileLogs([]);
      return;
    }
    let active = true;
    setLoadingClientProfileLogs(true);
    api
      .adminGetClientProfileLogs(clientModal.client.id)
      .then((res) => {
        if (active) setClientProfileLogs(res?.logs || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingClientProfileLogs(false);
      });
    return () => {
      active = false;
    };
  }, [clientModal?.mode, clientModal?.client?.id]);

  // Policies edit drafts
  const [editingTerms, setEditingTerms] = useState(false);
  const [editingSafety, setEditingSafety] = useState(false);
  const [termsDraft, setTermsDraft] = useState([]);
  const [safetyDraft, setSafetyDraft] = useState([]);

  // Business Hours edit draft (Day / Timing IST / Save)
  const [bhDays, setBhDays] = useState(() => platformStatus.workingDays || [0, 1, 2, 3, 4, 5]);
  const [bhStart, setBhStart] = useState(() => platformStatus.workingHoursStart || '11:30');
  const [bhEnd, setBhEnd] = useState(() => platformStatus.workingHoursEnd || '19:00');

  useEffect(() => {
    if (Array.isArray(platformStatus.workingDays)) setBhDays(platformStatus.workingDays);
    if (platformStatus.workingHoursStart) setBhStart(platformStatus.workingHoursStart);
    if (platformStatus.workingHoursEnd) setBhEnd(platformStatus.workingHoursEnd);
  }, [platformStatus.workingDays, platformStatus.workingHoursStart, platformStatus.workingHoursEnd]);

  const itemUnreadCount = (item) =>
    Number(item?.unreadCount) > 0 ? Number(item.unreadCount) : item?.unreadByAdmin ? 1 : 0;

  const sumUnread = (arr) => arr.reduce((sum, x) => sum + itemUnreadCount(x), 0);

  const unreadDtCount = sumUnread(domesticTransfers);
  const usdtBuyOrders = buyOrders.filter((o) => o.productId !== 'aed');
  const aedBuyOrders = buyOrders.filter((o) => o.productId === 'aed');
  const usdtSellOrders = sellOrders.filter((s) => s.productId !== 'aed');
  const aedSellOrders = sellOrders.filter((s) => s.productId === 'aed');

  const unreadUsdtSaleCount = sumUnread(usdtBuyOrders);
  const unreadAedSaleCount = sumUnread(aedBuyOrders);
  const unreadUsdtPurchaseCount = sumUnread(usdtSellOrders);
  const unreadAedPurchaseCount = sumUnread(aedSellOrders);
  const unreadSaleCount = sumUnread(buyOrders);
  const unreadChatCount = chatMessages.filter((m) => m.sender === 'user' && m.unreadByAdmin).length;
  const unreadAttendanceCount = attendanceLogs.filter((a) => a.unreadByAdmin).length;

  // Attendance filed under the day it happened. A week of sign-ins for every
  // client is a very long list to scroll, so each day is a folder: the newest
  // is open and the rest are a click away.
  const attendanceByDay = useMemo(() => {
    const groups = [];
    const index = new Map();
    (attendanceLogs || []).forEach((row) => {
      const key = row.dateKey || 'earlier';
      if (!index.has(key)) {
        const group = { key, label: row.dateLabel || 'Earlier', rows: [], unread: 0 };
        index.set(key, group);
        groups.push(group);
      }
      const group = index.get(key);
      group.rows.push(row);
      if (row.unreadByAdmin) group.unread += 1;
    });
    return groups;
  }, [attendanceLogs]);

  // Only the days the admin has actually clicked are remembered here; the rest
  // follow the default, which is that the newest day is open.
  const [attendanceDayOpen, setAttendanceDayOpen] = useState({});
  const isAttendanceDayOpen = (key, isNewest) =>
    Object.prototype.hasOwnProperty.call(attendanceDayOpen, key) ? attendanceDayOpen[key] : isNewest;
  const toggleAttendanceDay = (key, isNewest) =>
    setAttendanceDayOpen((prev) => ({ ...prev, [key]: !isAttendanceDayOpen(key, isNewest) }));
  const unreadNotifCount = notifications.filter((n) => n.unread).length;

  // Two-way seen sync. Opening a section counts as having seen the
  // notifications that pointed at it, so the bell stops carrying items the
  // admin has already dealt with inside the section itself.
  useEffect(() => {
    if (!activeModule || activeModule === 'notifications') return;
    // The order the admin has open right now. Anything that arrives on it
    // lands on the screen they are already looking at, so leaving it unread
    // on the bell asked them to go to Notifications and open a message they
    // had just watched appear. Cleared whichever module it was filed under.
    const openIds = new Set(
      [
        selectedDtId,
        selectedUsdtSaleId,
        selectedUsdtPurchaseId,
        selectedAedSaleId,
        selectedAedPurchaseId,
      ].filter(Boolean)
    );
    const ids = notifications
      .filter((n) => n.unread && (n.targetView === activeModule || openIds.has(n.refId)))
      .map((n) => n.id);
    if (ids.length > 0) onMarkNotificationsRead?.(ids);
  }, [
    activeModule,
    notifications,
    onMarkNotificationsRead,
    selectedDtId,
    selectedUsdtSaleId,
    selectedUsdtPurchaseId,
    selectedAedSaleId,
    selectedAedPurchaseId,
  ]);

  // Anything that lands on an order the admin already has open counts as seen.
  //
  // Marking an order read used to happen only inside the click that opened it.
  // So a message or a token image that arrived a moment later, while the admin
  // was looking straight at it, raised the count on the module button and left
  // it there: the only way to clear it was to leave the order and come back.
  // This keeps the open one read for as long as it stays open.
  const liveMarkedRef = useRef(new Map());
  useEffect(() => {
    const targets = [
      { id: selectedUsdtSaleId, list: buyOrders, mark: onMarkBuyRead, kind: 'buy' },
      { id: selectedAedSaleId, list: buyOrders, mark: onMarkBuyRead, kind: 'buy' },
      { id: selectedUsdtPurchaseId, list: sellOrders, mark: onMarkSellRead, kind: 'sell' },
      { id: selectedAedPurchaseId, list: sellOrders, mark: onMarkSellRead, kind: 'sell' },
      { id: selectedDtId, list: domesticTransfers, mark: onMarkDomesticRead, kind: 'dt' },
    ];
    targets.forEach(({ id, list, mark, kind }) => {
      if (!id || !mark) return;
      const row = (list || []).find((x) => x.id === id);
      const unread = itemUnreadCount(row);
      const key = `${kind}-${id}`;
      if (unread <= 0) {
        // Cleared. Forgetting it here matters: otherwise the next message on
        // this same order could arrive at a count we have already seen once,
        // and the guard below would wave it through unread.
        liveMarkedRef.current.delete(key);
        return;
      }
      // The mark-read round trip and the refresh that follows take a moment,
      // during which this effect can run again on the same still-unread row.
      // Remembering the count we asked to clear stops a burst of identical
      // calls, while still letting the next arrival through.
      if (liveMarkedRef.current.get(key) === unread) return;
      liveMarkedRef.current.set(key, unread);
      mark(id);
    });
  }, [
    selectedUsdtSaleId,
    selectedAedSaleId,
    selectedUsdtPurchaseId,
    selectedAedPurchaseId,
    selectedDtId,
    buyOrders,
    sellOrders,
    domesticTransfers,
    onMarkBuyRead,
    onMarkSellRead,
    onMarkDomesticRead,
  ]);

  // The same for the help chat: a reply that arrives while the admin is
  // sitting in that client's thread is already on their screen.
  useEffect(() => {
    if (activeModule !== 'chatbot-logs' || !selectedChatClientCode || !onMarkChatRead) return;
    const unread = (chatMessages || []).filter(
      (m) => m.sender === 'user' && m.unreadByAdmin && (!m.clientId || m.clientId === selectedChatClientCode)
    ).length;
    const key = `chat-${selectedChatClientCode}`;
    if (unread <= 0) {
      liveMarkedRef.current.delete(key);
      return;
    }
    if (liveMarkedRef.current.get(key) === unread) return;
    liveMarkedRef.current.set(key, unread);
    onMarkChatRead(selectedChatClientCode);
  }, [activeModule, selectedChatClientCode, chatMessages, onMarkChatRead]);

  const liveClientCount = liveClients.length;

  // Section 7.1: Admin notification alert sound selector + auto-play on new unread alerts
  const [alertSound, setAlertSound] = useState(
    () => (typeof window !== 'undefined' ? localStorage.getItem('sstt_admin_alert_sound') : null) || 'chime'
  );
  const totalUnreadAlerts =
    unreadSaleCount + unreadDtCount + unreadUsdtPurchaseCount + unreadAedPurchaseCount + unreadChatCount;
  const combinedAlertSignal = totalUnreadAlerts + unreadNotifCount;
  const prevAlertsRef = useRef(null);

  useEffect(() => {
    if (prevAlertsRef.current === null) {
      prevAlertsRef.current = combinedAlertSignal;
      return;
    }
    if (combinedAlertSignal > prevAlertsRef.current) {
      playNotificationSound(alertSound);
    }
    prevAlertsRef.current = combinedAlertSignal;
  }, [combinedAlertSignal, alertSound]);

  // Section 7.3: Auto minimize & maximize Admin Notice and Conversation
  const [minimizedPanels, setMinimizedPanels] = useState({});
  // Delivery screenshots are now staged before sending, so the admin can look
  // at the image and correct it rather than the file picker completing the
  // order the moment a file is chosen.
  const [stagedDelivery, setStagedDelivery] = useState({});
  const emptyFaqDraft = {
    question_en: '',
    answer_en: '',
    question_hi: '',
    answer_hi: '',
    category: 'General',
    sort_order: 1,
    is_published: true,
  };
  const [faqDraft, setFaqDraft] = useState(emptyFaqDraft);
  const [editingFaqId, setEditingFaqId] = useState('');
  const [sendingDeliveryKey, setSendingDeliveryKey] = useState('');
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
      }
    });
    sellOrders.forEach((s) => {
      const k = `sell-${s.id}`;
      if (s.clientAgreed && !autoMinimizedAgreedRef.current.has(k)) {
        autoMinimizedAgreedRef.current.add(k);
        nextUpdates[`notice-${k}`] = true;
        nextUpdates[`convo-${k}`] = true;
      }
    });
    domesticTransfers.forEach((d) => {
      const k = `dt-${d.id}`;
      if (d.clientAgreed && !autoMinimizedAgreedRef.current.has(k)) {
        autoMinimizedAgreedRef.current.add(k);
        nextUpdates[`notice-${k}`] = true;
        nextUpdates[`convo-${k}`] = true;
      }
    });
    if (Object.keys(nextUpdates).length > 0) {
      setMinimizedPanels((prev) => ({ ...prev, ...nextUpdates }));
    }
  }, [buyOrders, sellOrders, domesticTransfers]);

  const primaryModules = [
    { id: 'notifications', icon: '🔔', label: '0. NOTIFICATIONS', badge: unreadNotifCount },
    { id: 'update-rates', icon: '📈', label: '1. UPDATE RATES', badge: 0 },
    { id: 'products', icon: '📦', label: '2. PRODUCTS', badge: 0 },
    { id: 'domestic-transfers', icon: '🚚', label: '3. DOMESTIC TRANSFERS', badge: unreadDtCount },
    { id: 'usdt-sale', icon: '💰', label: '4. USDT SALE', badge: unreadUsdtSaleCount },
    { id: 'usdt-purchase', icon: '🛒', label: '5. USDT PURCHASE', badge: unreadUsdtPurchaseCount },
    { id: 'aed-sale', icon: '🇦🇪', label: '6. AED SALE', badge: unreadAedSaleCount },
    { id: 'aed-purchase', icon: '💱', label: '7. AED PURCHASE', badge: unreadAedPurchaseCount },
    { id: 'add-client', icon: '➕', label: '8. ADD NEW CLIENT', badge: 0 },
    { id: 'clients-list', icon: '👥', label: '9. LIST OF CLIENTS', badge: 0 },
    { id: 'upload-token', icon: '🎫', label: '10. UPLOAD NEW TOKEN', badge: 0 },
    { id: 'attendance', icon: '🟢', label: '13. ATTENDANCE', badge: liveClientCount > 0 ? liveClientCount : unreadAttendanceCount },
  ];

  const adminControlModules = [
    { id: 'notice-flyers', icon: '📢', label: '11. NOTICE FLYERS', badge: 0 },
    { id: 'chatbot-logs', icon: '💬', label: '12. CHATBOT LOGS', badge: unreadChatCount },
    { id: 'faq-builder', icon: '❓', label: '18. FAQ (ENGLISH & HINDI)', badge: 0 },
    { id: 'policies', icon: '📜', label: '14. TERMS & WALLET SAFETY', badge: 0 },
    { id: 'working-hours', icon: '🕒', label: '15. WORKING HOURS & TRADING', badge: 0 },
    { id: 'rate-history', icon: '📈', label: '16. RATE HISTORY', badge: 0 },
    { id: 'notification-sound', icon: '🔊', label: '17. NOTIFICATION SOUND', badge: 0 },
    { id: 'completed-transactions', icon: '🧾', label: '19. COMPLETED TRANSACTIONS', badge: 0 },
    { id: 'trash-box', icon: '🗑️', label: '20. DELETED / TRASH BOX', badge: 0 },
  ];

  const isAdminControlActive = adminControlModules.some((m) => m.id === activeModule);
  const adminControlUnread = adminControlModules.reduce((sum, m) => sum + (m.badge || 0), 0);

  const selectAdminModule = (moduleId) => {
    setActiveModule(moduleId);
    resetSelectedRowViews();
    setMobileSidebarOpen(false);
    if (adminControlModules.some((m) => m.id === moduleId)) {
      setAdminControlOpen(true);
    }
    if (moduleId === 'chatbot-logs' && selectedChatClientCode) {
      onMarkChatRead(selectedChatClientCode);
    }
    if (moduleId === 'attendance' && unreadAttendanceCount > 0 && onMarkAttendanceRead) {
      onMarkAttendanceRead();
    }
  };

  const resetSelectedRowViews = () => {
    setSelectedDtId(null);
    setSelectedUsdtSaleId(null);
    setSelectedUsdtPurchaseId(null);
    setSelectedAedSaleId(null);
    setSelectedAedPurchaseId(null);
  };

  const parseSlabRange = (rangeText, fallbackMin = 1, fallbackMax = 999999999) => {
    const cleaned = String(rangeText || '').replace(/,/g, '');
    const nums = cleaned.match(/\d+/g)?.map((n) => parseInt(n, 10)).filter((n) => !Number.isNaN(n)) || [];
    if (nums.length === 0) return { min: fallbackMin, max: fallbackMax };
    const min = nums[0];
    const isAbove = /above|\+|unlimited/i.test(cleaned) || nums.length === 1;
    const max = isAbove ? 999999999 : Math.max(min, nums[1]);
    return { min, max };
  };

  const renderFilterTabs = (tabs, activeTab, onSelectTab, getUnreadForTab) => (
    <div className="flex flex-wrap gap-2">
      {tabs.map((tab) => {
        const tabUnread = getUnreadForTab ? getUnreadForTab(tab) : 0;
        const isActive = activeTab === tab;
        return (
          <button
            key={tab}
            type="button"
            onClick={() => onSelectTab(tab)}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition ${
              isActive
                ? 'bg-navy-900 text-gold-300 border-gold-500 shadow-sm'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <span>{tab}</span>
            {tabUnread > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold inline-flex items-center gap-0.5 bg-rose-600 text-white animate-pulse">
                <span>🔔</span>
                <span>{tabUnread}</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  /**
   * The three platform switches, drawn the same way wherever they appear.
   *
   * There used to be two of these on the rates screen and a third, different
   * one on the business-hours screen that wrote both of their settings at
   * once. Three buttons for two settings, disagreeing with each other. This
   * is one panel, used in both places, with one switch per question:
   *
   *   1. Trading during business hours - stop or restart the desk now.
   *   2. After business hours          - open outside the schedule.
   *   3. Complete system               - the master; nothing else clears it.
   */
  const renderPlatformSwitches = (compact = false) => {
    const paused = Boolean(platformStatus.tradingPaused);
    const override = Boolean(platformStatus.adminAfterHoursOverride);
    const inHours = Boolean(platformStatus.isWorkingHours);
    const live = Boolean(platformStatus.isEffectivelyLive);

    // Two switches, matching the client's own list. The schedule underneath
    // them opens and closes the portal on its own; neither switch changes it.
    //
    // Each card separates what IS from what a tap WILL DO. A label that said
    // both at once ("TRADING IS ON - Tap to Stop") had the admin guessing
    // which half of it applied.
    //
    // Colour means one thing only: red is "clients cannot trade". A switch
    // sitting in its ordinary everyday position is never red, because a red
    // box on a normal afternoon reads as a fault that needs attention.
    const switches = [
      {
        key: 'pause',
        n: '1',
        title: 'DURING WORKING HOURS',
        // This one is what stands between an open desk and a shut one, so it
        // is the only switch whose own position can turn the card red.
        tone: paused ? 'danger' : 'ok',
        state: paused ? 'Trading is STOPPED' : 'Trading is RUNNING',
        action: paused ? '▶ START TRADING AGAIN' : '⏸ STOP TRADING NOW',
        note: paused
          ? 'Stopped by you. Working hours are unchanged, so tomorrow opens by itself as usual.'
          : 'Running normally. Use this to halt the desk without touching the schedule.',
        activeNow: inHours,
        onClick: onToggleTradingPause,
      },
      {
        key: 'override',
        n: '2',
        title: 'AFTER WORKING HOURS & HOLIDAYS',
        // Off is this switch's normal resting position, so off is neutral,
        // not an alarm. On is unusual rather than wrong, hence amber.
        tone: override ? 'alert' : 'neutral',
        state: override ? 'Override is ON' : 'Override is OFF',
        action: override ? '🌙 STOP AFTER-HOURS TRADING' : '🚀 START AFTER-HOURS TRADING',
        note: override
          ? 'The desk is open outside working hours, Sunday included, until you switch this off.'
          : 'Normal setting. The portal follows your saved working hours only.',
        activeNow: !inHours,
        onClick: onToggleAfterHoursOverride,
      },
    ];

    const skin = {
      ok: { box: 'bg-emerald-50 border-emerald-300', btn: 'bg-emerald-600 hover:bg-emerald-700 text-white', txt: 'text-emerald-900' },
      danger: { box: 'bg-rose-50 border-rose-300', btn: 'bg-rose-600 hover:bg-rose-700 text-white', txt: 'text-rose-900' },
      alert: { box: 'bg-amber-50 border-amber-300', btn: 'bg-amber-500 hover:bg-amber-600 text-navy-950', txt: 'text-amber-900' },
      neutral: { box: 'bg-slate-50 border-slate-300', btn: 'bg-navy-900 hover:bg-navy-800 text-white', txt: 'text-slate-700' },
    };

    return (
      <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2' : 'lg:grid-cols-2'} gap-2.5`}>
        {/* The hours and the clock sit with the switches, so the admin can see
            which of the two is the one that matters at this moment. */}
        <div className={`${compact ? 'sm:col-span-2' : 'lg:col-span-2'} rounded-xl border border-navy-200 bg-white px-3 py-2 text-[10px] leading-snug text-slate-700`}>
          <strong className="text-navy-900">Working hours:</strong>{' '}
          {platformStatus.workingHoursWindow || 'Mon–Sat 11:30 AM – 7:00 PM IST'}
          <span className="mx-1.5 text-slate-300">|</span>
          <strong className="text-navy-900">Now:</strong>{' '}
          <span className="font-mono">{platformStatus.currentTimeLabel || 'IST'}</span>
          <span className="mx-1.5 text-slate-300">|</span>
          The portal opens and closes on these hours by itself. Neither switch below changes them.
        </div>

        {switches.map((s) => {
          const sk = skin[s.tone];
          return (
            <div key={s.key} className={`rounded-xl border p-2.5 flex flex-col gap-1.5 ${sk.box}`}>
              <div className="flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-navy-900 text-gold-300 text-[9px] font-extrabold flex items-center justify-center shrink-0">
                  {s.n}
                </span>
                <span className="text-[10px] font-extrabold uppercase tracking-wide text-navy-900 min-w-0 truncate">
                  {s.title}
                </span>
                {s.activeNow && (
                  <span className="ml-auto shrink-0 px-1.5 py-0.5 rounded-full bg-navy-900 text-white text-[8px] font-extrabold uppercase tracking-wide">
                    Applies now
                  </span>
                )}
              </div>

              {/* What it IS. */}
              <div className={`text-[11px] font-extrabold ${sk.txt}`}>{s.state}</div>

              {/* What a tap WILL DO - nothing else on the button. */}
              <button
                type="button"
                onClick={s.onClick}
                className={`w-full px-3 py-2 rounded-lg font-extrabold text-[11px] shadow transition ${sk.btn}`}
              >
                {s.action}
              </button>

              <span className="text-[10px] leading-snug text-slate-600">{s.note}</span>
            </div>
          );
        })}

        {/* What the two switches and the clock add up to, so the admin never
            has to work it out from their positions. */}
        <div
          className={`${compact ? 'sm:col-span-2' : 'lg:col-span-2'} rounded-xl border px-3 py-2 text-[11px] font-bold ${
            live ? 'bg-emerald-100 border-emerald-400 text-emerald-900' : 'bg-rose-100 border-rose-400 text-rose-900'
          }`}
        >
          {live
            ? `🟢 RIGHT NOW: clients CAN trade${inHours ? '.' : ' — open after hours by switch 2.'}`
            : `⛔ RIGHT NOW: clients CANNOT trade — ${
                paused
                  ? 'you stopped trading (switch 1).'
                  : 'it is outside working hours, and switch 2 is off.'
              }`}
        </div>
      </div>
    );
  };

  const renderCompactRowList = (items, emptyText, getMeta, onViewItemRaw) => {
    // Opening an order always refetches, so the detail view is never a stale copy
    // from the previous poll.
    const onViewItem = (item, rowUnread) => {
      onViewItemRaw(item, rowUnread);
      onRefreshNow?.();
    };
    if (items.length === 0) {
      return (
        <div className="p-6 bg-white rounded-2xl border border-slate-200 text-xs text-slate-500">
          {emptyText}
        </div>
      );
    }
    return (
      <div className="space-y-2 max-w-4xl">
        {items.map((item, idx) => {
          const rowUnread = itemUnreadCount(item);
          const meta = getMeta(item);
          return (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              onClick={() => onViewItem(item, rowUnread)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onViewItem(item, rowUnread);
                }
              }}
              className={`bg-white rounded-xl border px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3 text-xs transition cursor-pointer hover:border-gold-500/60 hover:shadow focus:outline-none focus:ring-2 focus:ring-gold-400 ${
                rowUnread > 0 ? 'border-rose-300 bg-rose-50/20' : 'border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-xs font-extrabold text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                <span className="font-mono font-bold px-2 py-0.5 rounded-lg bg-navy-900 text-gold-300 shrink-0">
                  {item.id}
                </span>
                <span className="font-bold text-navy-900 text-sm truncate">{item.clientName}</span>
                {meta.subtitle && <span className="text-slate-600 font-semibold shrink-0">{meta.subtitle}</span>}
                {meta.amount && (
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 font-bold border border-emerald-200 shrink-0">
                    {meta.amount}
                  </span>
                )}
                {meta.extra && (
                  <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-900 font-bold border border-amber-200 shrink-0">
                    {meta.extra}
                  </span>
                )}
                <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-navy-900 font-bold border border-slate-200 shrink-0">
                  {item.status}
                </span>
              </div>

              {/* Point 24: the admin panel printed no date or time anywhere,
                  so a completed row said nothing about when it completed.
                  Every list in every module renders through here. */}
              <TxTimestamps item={item} className="basis-full" />

              <div className="flex items-center gap-2 shrink-0 ml-auto">
                {rowUnread > 0 && (
                  <span
                    title={`${rowUnread} unread notification${rowUnread === 1 ? '' : 's'}`}
                    className="px-2.5 py-1 rounded-full bg-rose-600 text-white font-extrabold text-[11px] inline-flex items-center gap-1 shadow-sm animate-pulse"
                  >
                    <span>🔔</span>
                    <span>{rowUnread}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onViewItem(item, rowUnread);
                  }}
                  className="px-4 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold border border-gold-500/30 transition"
                >
                  View →
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const getComputedOrderTokenAmount = (item, isBuy) => {
    if (!item) return '';
    if (typeof item.amountInr === 'number') {
      const dtCalc = getChargesTotalBreakdown(item.charges, item.amountInr, item.weightKg);
      if (dtCalc) return formatINR(dtCalc.totalAmount);
      return item.amountInr > 0 ? formatINR(item.amountInr) : '';
    }
    if (isBuy) {
      const buyCalc = getChargesTotalBreakdown(item.charges, item.totalAmount);
      return buyCalc ? formatINR(buyCalc.totalAmount) : formatINR(item.totalAmount);
    }
    return item.amountForeign ? `${item.amountForeign} AED` : '';
  };

  const getTokenDraft = (key, item, isBuy) => {
    if (tokenIssueDrafts[key]) return tokenIssueDrafts[key];
    if (item.originToken) return item.originToken;
    return {
      denomination: '',
      serial: '',
      name: '',
      mobile: '',
      city: isBuy ? item.indiaPaymentCity || 'Delhi' : item.fromCity || 'Dubai (DXB)',
      amount: getComputedOrderTokenAmount(item, isBuy),
      remark: '',
    };
  };

  const setTokenField = (key, item, isBuy, field, val) => {
    const base = getTokenDraft(key, item, isBuy);
    setTokenIssueDrafts((prev) => ({
      ...prev,
      [key]: { ...base, [field]: val },
    }));
    setOriginSavedIds((prev) => ({ ...prev, [key]: false }));
  };

  const renderClientReceivingTokenVerticalBox = ({
    draftKey,
    item,
    tokenTitle,
    tokenLabel,
    photoLabel,
    onUpdateDestToken,
    onAutoCompleted,
    // The image staged here is sent by the action at the foot of the order,
    // so both sides have to agree on one key.
    imageKey,
  }) => {
    const dest = item.destinationToken;
    const draft = destTokenUpdateDrafts[draftKey] || {};
    const activeToken = draft.fields || dest;
    const verticalText = format7FieldTokenText(activeToken);

    const openDestEdit = () => {
      setDestTokenUpdateDrafts((prev) => ({
        ...prev,
        [draftKey]: {
          ...prev[draftKey],
          editing: !prev[draftKey]?.editing,
          fields: prev[draftKey]?.fields || { ...dest },
          saved: false,
        },
      }));
    };

    const setDestField = (field, val) => {
      setDestTokenUpdateDrafts((prev) => ({
        ...prev,
        [draftKey]: {
          ...prev[draftKey],
          fields: { ...(prev[draftKey]?.fields || dest), [field]: val },
          saved: false,
        },
      }));
    };

    const handleSaveDestUpdate = async () => {
      // Save now persists. It used to only stage the edit in local state, and
      // the separate "Send to Client" button underneath was the only thing
      // that wrote it to the server. That button is gone (the action at the
      // bottom of the order sends and completes in one step), so saving here
      // has to be what actually stores the change.
      const fields = draft.fields || { ...dest };
      if (onUpdateDestToken) {
        const res = await onUpdateDestToken(item.id, fields);
        if (res === false || res === null) return;
        const updatedOrder = res?.order || res?.transfer;
        if (
          onAutoCompleted &&
          updatedOrder &&
          (updatedOrder.status === 'Completed Sale' ||
            updatedOrder.status === 'Completed Purchase' ||
            updatedOrder.status === 'Completed')
        ) {
          onAutoCompleted(updatedOrder.status);
        }
      }
      setDestTokenUpdateDrafts((prev) => ({
        ...prev,
        [draftKey]: {
          ...prev[draftKey],
          editing: false,
          fields,
          saved: true,
        },
      }));
      showToast('💾 Token changes saved and sent to the client.', 'success');
    };

    return (
      <div className="space-y-2.5">
        {/* Full Vertical 7-Field Token Display */}
        {!draft.editing ? (
          <div className="bg-white p-3 rounded-xl border border-amber-300 space-y-2">
            <div className="font-mono text-xs text-slate-900 space-y-0.5 leading-relaxed">
              <div>1. Denomination: {activeToken.denomination || '-'}</div>
              <div>2. Serial: {activeToken.serial || '-'}</div>
              <div>3. Name: {activeToken.name || '-'}</div>
              <div>4. Mobile number: {activeToken.mobile || '-'}</div>
              <div>5. City: {activeToken.city || '-'}</div>
              <div>6. Amount: {activeToken.amount || '-'}</div>
              <div>7. Remark: {activeToken.remark || '-'}</div>
            </div>
            {/* Right below token on same screen: Copy Token & Send Token to WhatsApp */}
            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => copyTextToClipboard(verticalText, tokenLabel, showToast)}
                className="flex-1 min-w-[130px] py-1.5 px-3 rounded-lg bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold text-[11px]"
              >
                📋 Copy Token
              </button>
              <button
                type="button"
                onClick={() => shareTokenTextViaWhatsApp(verticalText, tokenTitle, showToast)}
                className="flex-1 min-w-[160px] py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px]"
              >
                📲 Send Token to WhatsApp
              </button>
              {/* Correcting the client's token is kept, but named plainly: the
                  View / Edit / Save trio below belongs to the token image. */}
              <button
                type="button"
                onClick={openDestEdit}
                className="flex-1 min-w-[150px] py-1.5 px-3 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-bold text-[11px]"
              >
                ✏️ Edit Token Fields
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-white p-3 rounded-xl border border-amber-400 space-y-1.5">
            <div className="font-bold text-navy-900 text-[11px] uppercase">Edit 7-Field Token Details</div>
            <input
              value={activeToken.denomination || ''}
              onChange={(e) => setDestField('denomination', e.target.value)}
              placeholder="1. Denomination"
              className="w-full px-2.5 py-1.5 border rounded-lg bg-slate-50 text-xs"
            />
            <input
              value={activeToken.serial || ''}
              onChange={(e) => setDestField('serial', e.target.value)}
              placeholder="2. Serial Number"
              className="w-full px-2.5 py-1.5 border rounded-lg bg-slate-50 font-mono text-xs"
            />
            <input
              value={activeToken.name || ''}
              onChange={(e) => setDestField('name', e.target.value)}
              placeholder="3. Name"
              className="w-full px-2.5 py-1.5 border rounded-lg bg-slate-50 text-xs"
            />
            <input
              value={activeToken.mobile || ''}
              onChange={(e) => setDestField('mobile', e.target.value)}
              placeholder="4. Mobile Number"
              className="w-full px-2.5 py-1.5 border rounded-lg bg-slate-50 text-xs"
            />
            <input
              value={activeToken.city || ''}
              onChange={(e) => setDestField('city', e.target.value)}
              placeholder="5. City"
              className="w-full px-2.5 py-1.5 border rounded-lg bg-slate-50 text-xs"
            />
            <input
              value={activeToken.amount || ''}
              onChange={(e) => setDestField('amount', e.target.value)}
              placeholder="6. Amount"
              className="w-full px-2.5 py-1.5 border rounded-lg bg-slate-50 text-xs"
            />
            <input
              value={activeToken.remark || ''}
              onChange={(e) => setDestField('remark', e.target.value)}
              placeholder="7. Remark"
              className="w-full px-2.5 py-1.5 border rounded-lg bg-slate-50 text-xs"
            />
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                onClick={openDestEdit}
                className="py-1.5 px-2 rounded-lg bg-white hover:bg-slate-100 text-navy-900 border border-slate-300 font-bold text-[11px]"
              >
                ✖ Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveDestUpdate}
                className="py-1.5 px-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white border border-blue-700 font-bold text-[11px]"
              >
                💾 Save Token Fields
              </button>
            </div>
          </div>
        )}

        {/* An image already sent to the client stays reachable here. */}
        {item.adminReceivedTokenPhotoName && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-emerald-800 font-bold text-[11px] truncate">
              ✔ {item.adminReceivedTokenPhotoName}
            </span>
            {item.adminReceivedTokenPhotoUrl && (
              <button
                type="button"
                onClick={() =>
                  onOpenPhotoModal({
                    title: photoLabel,
                    subtitle: 'Uploaded Token Image',
                    location: getAdminOrderLocation(item),
                    fileName: item.adminReceivedTokenPhotoName || 'token_image.png',
                    previewUrl: item.adminReceivedTokenPhotoUrl,
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
              >
                🔍 View
              </button>
            )}
          </div>
        )}

        {/* Directly beneath the token card: Upload Token Image first, with
            View / Edit / Save appearing only once an image exists. The
            separate "Send to Client" control here is gone -- the action at the
            foot of the order sends this image and closes the transaction. */}
        {imageKey && renderTokenImageBlock({ key: imageKey, label: photoLabel })}
      </div>
    );
  };

  const prefillFromOpenPool = (key, item, isBuy) => {
    const openTok = tokens.find((t) => t.status === 'Open');
    if (!openTok) {
      showToast('No Open Tokens left in pool—enter token fields manually.', 'warning');
      return;
    }
    const orderTotalAmt = getComputedOrderTokenAmount(item, isBuy);
    // A pool token holds "Open / Match Order" until it is matched to an order.
    // Never carry that placeholder across: the client would be shown it in
    // place of what they owe. The server refuses it too.
    const poolAmount = /open|match order/i.test(String(openTok.amount || ''))
      ? ''
      : openTok.amount;
    setTokenIssueDrafts((prev) => ({
      ...prev,
      [key]: {
        denomination: openTok.denomination,
        serial: openTok.serialNumber,
        name: openTok.name,
        mobile: openTok.mobile,
        city: openTok.city,
        amount: orderTotalAmt || poolAmount,
        remark: openTok.remarks,
      },
    }));
    showToast(`Pre-filled from Open Token ${openTok.serialNumber}`, 'info');
  };

  // Where the client asked to be paid: city cash, or bank account / UPI.
  const renderSellPayoutDestination = (item) => {
    const isBank = (item.settlementMode || '').toLowerCase().includes('bank');
    const bankRows = [
      ['UPI Details', item.upiDetails],
      ['Account Holder Name', item.accountHolderName],
      ['Bank Account Number', item.bankAccountNumber],
      ['IFSC Code', item.bankIfsc],
      ['Bank Name', item.bankName],
      ['Bank Branch', item.bankBranch],
    ].filter(([, v]) => Boolean(v));

    return (
      <div
        className={`p-3 rounded-xl border space-y-1.5 ${
          isBank ? 'bg-sky-50 border-sky-300' : 'bg-emerald-50 border-emerald-300'
        }`}
      >
        <div className="font-extrabold text-navy-900 uppercase tracking-wider text-[11px]">
          {isBank ? '🏦 Client Wants Payment by Bank Account / UPI' : '💵 Client Wants Cash Payment in City'}
        </div>
        {isBank ? (
          bankRows.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
              {bankRows.map(([label, value]) => (
                <div key={label} className="flex flex-wrap items-baseline gap-1.5">
                  <span className="text-slate-600 font-semibold">{label}:</span>
                  <span className="font-mono font-bold text-navy-900 break-all">{value}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-slate-600 italic">
              No bank/UPI details submitted yet — ask the client in the chat below.
            </div>
          )
        ) : (
          <>
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span className="text-slate-600 font-semibold">Payment City:</span>
              <span className="font-bold text-navy-900">{item.city || '-'}</span>
            </div>
            {item.cityPayoutNote && (
              <div className="flex flex-wrap items-baseline gap-1.5">
                <span className="text-slate-600 font-semibold">Client Note:</span>
                <span className="text-navy-900">{item.cityPayoutNote}</span>
              </div>
            )}
          </>
        )}
        <div className="pt-1 border-t border-black/5 text-[11px] text-slate-600">
          <strong>Mode:</strong> {item.settlementMode || '-'} • <strong>Receiving Token:</strong>{' '}
          {item.inrTokenDetails || '-'}
        </div>
      </div>
    );
  };

  const renderAdminAedTwoWayTokenSection = (kind, item) => {
    const isBuy = kind === 'buy';
    const key = `${kind}-${item.id}`;
    const tokenDirectionLabel = isBuy ? `${item.indiaPaymentCity || 'Delhi'} Payment Token` : 'DXB Handover Token';
    const destLabel = isBuy ? item.pickupCity || 'Dubai (DXB)' : item.city || 'India';
    const isCompleted = item.status === 'Completed Sale' || item.status === 'Completed Purchase';
    const canIssueToken = Boolean(
      item.clientAgreed || item.aedConversation?.length > 0 || item.adminNote || item.indiaPaymentCity || !isBuy
    );
    const rawReplyState = replyDrafts[key] || { charges: item.charges || '', note: item.adminNote || '' };
    // The payout city the client asked for. Seeded from the order so the admin
    // sees what the client sent, and can correct it before quoting the charges.
    const replyState = rawReplyState.city === undefined
      ? { ...rawReplyState, city: item.city || '' }
      : rawReplyState;
    const tokDraft = getTokenDraft(key, item, isBuy);
    const { preToken: preConvo, postToken: postConvo } = splitConversationStages(item.aedConversation);
    // A sell pays the client out, so the city charge is deducted from the
    // receivable rather than added to it.
    const chargeCalc = getChargesTotalBreakdown(
      item.charges,
      isBuy ? item.totalAmount : item.totalInr,
      '',
      !isBuy
    );

    // Bank payout replaces the second (cash) token with a details-confirmation handshake.
    const isBankPayout = !isBuy && (item.settlementMode || '').toLowerCase().includes('bank');
    const bankConfirmed = Boolean(item.bankDetailsConfirmedByClient);

    return (
      <div className="space-y-2.5 pt-1">
        {/* The same four moments as on the list row, so the admin does not
            have to go back out to see when any of this happened. */}
        <TxTimestamps item={item} className="px-1" />
        {isBuy && (
          <div className="p-2 rounded-xl bg-amber-50 border border-amber-300 text-navy-950 flex flex-wrap justify-between items-center gap-2">
            <span>
              📍 <strong>Client India Payment City:</strong>{' '}
              {item.indiaPaymentCity ? (
                <>
                  <span className="text-emerald-800 font-bold">{item.indiaPaymentCity}</span>
                  {item.clientCityNote ? ` (${item.clientCityNote})` : ''}
                </>
              ) : (
                <span className="text-rose-700 font-bold">Not confirmed yet (Rates are Ex-Delhi)</span>
              )}
            </span>
          </div>
        )}

        {item.adminNote && (
          <div className="p-2.5 rounded-xl bg-white border border-amber-300 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-navy-900 text-[11px]">
                📢 Admin Notice {item.charges && <span className="text-rose-700">• Charge: {item.charges}</span>}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPanelMinimized(`notice-${key}`, true)}
                  className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${
                    minimizedPanels[`notice-${key}`]
                      ? 'bg-navy-900 text-gold-300 border-navy-900'
                      : 'bg-slate-100 text-slate-700 border-slate-300'
                  }`}
                >
                  — Minimize
                </button>
                <button
                  type="button"
                  onClick={() => setPanelMinimized(`notice-${key}`, false)}
                  className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${
                    !minimizedPanels[`notice-${key}`]
                      ? 'bg-navy-900 text-gold-300 border-navy-900'
                      : 'bg-amber-50 text-navy-900 border-amber-300'
                  }`}
                >
                  ⤢ Maximize
                </button>
              </div>
            </div>
            {!minimizedPanels[`notice-${key}`] && (
              <div className="space-y-1.5">
                <div className="px-2.5 py-1.5 rounded bg-amber-50 text-navy-950 font-semibold border border-amber-200 text-[11px]">
                  {item.adminNote}
                </div>
                {chargeCalc && (
                  <div className="px-2.5 py-1.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-950 font-bold text-[11px]">
                    {/* On a sell the charges come OFF what the client receives,
                        so the line read "1,500 (Charges) + 6,81,250 = 6,79,750",
                        a sum that does not add up and reads as if the client
                        were being paid more, not less. */}
                    {isBuy ? (
                      <>
                        💰 {formatINR(chargeCalc.chargesAmount)} (Charges) + {formatINR(chargeCalc.realAmount)} (Real Amount) ={' '}
                        <strong className="text-navy-900">{formatINR(chargeCalc.totalAmount)} Total Payable by Client</strong>
                      </>
                    ) : (
                      <>
                        💰 {formatINR(chargeCalc.realAmount)} (Real Amount) − {formatINR(chargeCalc.chargesAmount)} (City Charges) ={' '}
                        <strong className="text-navy-900">{formatINR(chargeCalc.totalAmount)} Net Payable to Client</strong>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {preConvo.length > 0 && (
          <OrderChatBox
            title="💬 Conversation"
            messages={preConvo}
            placeholder="Reply to client in conversation..."
            buttonLabel="Send"
            minimized={Boolean(minimizedPanels[`convo-${key}`])}
            onMinimize={() => setPanelMinimized(`convo-${key}`, true)}
            onMaximize={() => setPanelMinimized(`convo-${key}`, false)}
            // An ordinary message carries no charge. This used to send
            // whatever was still typed in the charge box above, so once the
            // admin had quoted a city the backend stamped
            // "[Extra Charge: Rs 1000]" onto the end of every later reply.
            // The charge belongs to the quote button, which sends it.
            onSend={(txt) =>
              isBuy
                ? onReplyBuyOrder(item.id, { charges: '', admin_note: txt, quick_ask_city: false })
                : onReplySellOrder(item.id, { charges: '', admin_note: txt, quick_ask_city: false })
            }
          />
        )}

        <div className={`grid grid-cols-1 ${isBuy ? 'sm:grid-cols-3' : 'sm:grid-cols-4'} gap-2 items-end bg-slate-50 p-2.5 rounded-xl border`}>
          {!isBuy && (
            <div>
              <label className="block font-semibold mb-1">City of Payment (India)</label>
              <input
                value={replyState.city}
                onChange={(e) => setReplyDrafts((p) => ({ ...p, [key]: { ...replyState, city: e.target.value } }))}
                placeholder="e.g., Delhi / Nagpur"
                className="w-full px-3 py-1.5 border rounded-xl bg-white"
              />
            </div>
          )}
          <div>
            <label className="block font-semibold mb-1">Extra Charges (INR)</label>
            <input
              value={replyState.charges}
              onChange={(e) => setReplyDrafts((p) => ({ ...p, [key]: { ...replyState, charges: e.target.value } }))}
              placeholder="e.g., ₹0 (Delhi) / ₹1,500"
              className="w-full px-3 py-1.5 border rounded-xl bg-white"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Reply / Note from Admin</label>
            <input
              value={replyState.note}
              onChange={(e) => setReplyDrafts((p) => ({ ...p, [key]: { ...replyState, note: e.target.value } }))}
              placeholder="Ask city in India (Ex-Delhi) or reply..."
              className="w-full px-3 py-1.5 border rounded-xl bg-white"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {isBuy && (
              <button
                onClick={() =>
                  onReplyBuyOrder(item.id, { charges: replyState.charges, admin_note: '', quick_ask_city: true })
                }
                className="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 font-bold border border-amber-300"
              >
                ⚡ Ask City (Ex-Delhi)
              </button>
            )}
            <ActionButton
              busyLabel="\u23f3 Sending..."
              doneLabel="\u2705 Sent to Client"
              onClick={async () => {
                const ok = isBuy
                  ? await onReplyBuyOrder(item.id, { charges: replyState.charges, admin_note: replyState.note, quick_ask_city: false })
                  : await onReplySellOrder(item.id, {
                      charges: replyState.charges,
                      admin_note: replyState.note,
                      quick_ask_city: false,
                      city: replyState.city,
                    });
                if (ok && !item.originToken) {
                  setTokenIssueDrafts((prev) => {
                    if (!prev[key]) return prev;
                    const updatedItem = { ...item, charges: replyState.charges };
                    return {
                      ...prev,
                      [key]: { ...prev[key], amount: getComputedOrderTokenAmount(updatedItem, isBuy) },
                    };
                  });
                }
              }}
              className="flex-1 px-4 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold"
            >
              📤 Send to Client
            </ActionButton>
          </div>
        </div>

        {canIssueToken ? (
          <>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              {item.originToken && !editingOriginTokenIds[key] ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">✔ SENT TO CLIENT</span>
                      <span className="font-bold text-navy-900">{tokenDirectionLabel}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        onClick={() =>
                          onOpenTokenModal({ title: `${tokenDirectionLabel} (${item.id})`, token: item.originToken })
                        }
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold"
                      >
                        👁️ View
                      </button>
                      <button
                        onClick={() => setEditingOriginTokenIds((p) => ({ ...p, [key]: true }))}
                        className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 font-bold"
                      >
                        ✏️ Edit
                      </button>
                    </div>
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-slate-200 font-mono text-[11px] space-y-0.5 leading-relaxed text-slate-900">
                    <div>1. Denomination: {item.originToken.denomination || '-'}</div>
                    <div>2. Serial: {item.originToken.serial || '-'}</div>
                    <div>3. Name: {item.originToken.name || '-'}</div>
                    <div>4. Mobile number: {item.originToken.mobile || '-'}</div>
                    <div>5. City: {item.originToken.city || '-'}</div>
                    <div>6. Amount: {item.originToken.amount || '-'}</div>
                    <div>7. Remark: {item.originToken.remark || '-'}</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() =>
                        copyTextToClipboard(format7FieldTokenText(item.originToken), tokenDirectionLabel, showToast)
                      }
                      className="flex-1 py-1.5 px-3 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
                    >
                      📋 Copy Token
                    </button>
                    <button
                      onClick={() =>
                        shareTokenTextViaWhatsApp(
                          format7FieldTokenText(item.originToken),
                          `${tokenDirectionLabel} (${item.id})`,
                          showToast
                        )
                      }
                      className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                    >
                      📲 Send Token to WhatsApp
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <span className="font-bold text-navy-900">Issue 7-Field {tokenDirectionLabel}</span>
                    <button
                      onClick={() => prefillFromOpenPool(key, item, isBuy)}
                      className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
                    >
                      Pre-fill from Open Token Pool
                    </button>
                  </div>
                  {isBuy && chargeCalc && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-950 font-bold text-[11px]">
                      💰 Token Amount includes Service Charge: {formatINR(chargeCalc.realAmount)} +{' '}
                      {formatINR(chargeCalc.chargesAmount)} ={' '}
                      <strong className="text-navy-900">{formatINR(chargeCalc.totalAmount)}</strong>
                    </div>
                  )}
                  <div className="space-y-1.5 max-w-md">
                    <input
                      value={tokDraft.denomination}
                      onChange={(e) => setTokenField(key, item, isBuy, 'denomination', e.target.value)}
                      placeholder="1. Denomination (e.g., ₹10 / AED 5 Note)"
                      className="w-full px-3 py-1.5 border rounded-lg bg-white"
                    />
                    <input
                      value={tokDraft.serial}
                      onChange={(e) => setTokenField(key, item, isBuy, 'serial', e.target.value)}
                      placeholder="2. Serial Number"
                      className="w-full px-3 py-1.5 border rounded-lg bg-white font-mono"
                    />
                    <input
                      value={tokDraft.name}
                      onChange={(e) => setTokenField(key, item, isBuy, 'name', e.target.value)}
                      placeholder="3. Name"
                      className="w-full px-3 py-1.5 border rounded-lg bg-white"
                    />
                    <input
                      value={tokDraft.mobile}
                      onChange={(e) => setTokenField(key, item, isBuy, 'mobile', e.target.value)}
                      placeholder="4. Mobile Number"
                      className="w-full px-3 py-1.5 border rounded-lg bg-white"
                    />
                    <input
                      value={tokDraft.city}
                      onChange={(e) => setTokenField(key, item, isBuy, 'city', e.target.value)}
                      placeholder="5. City"
                      className="w-full px-3 py-1.5 border rounded-lg bg-white"
                    />
                    <input
                      value={tokDraft.amount}
                      onChange={(e) => setTokenField(key, item, isBuy, 'amount', e.target.value)}
                      placeholder="6. Amount"
                      className="w-full px-3 py-1.5 border rounded-lg bg-white"
                    />
                    <input
                      value={tokDraft.remark}
                      onChange={(e) => setTokenField(key, item, isBuy, 'remark', e.target.value)}
                      placeholder="7. Remark"
                      className="w-full px-3 py-1.5 border rounded-lg bg-white"
                    />
                    <div className="space-y-1.5 pt-1">
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenTokenModal({ title: `${tokenDirectionLabel} (${item.id})`, token: tokDraft })}
                          className="py-1.5 px-2 rounded-lg bg-white border border-slate-300 text-navy-900 font-bold text-[11px]"
                        >
                          👁️ View
                        </button>
                        <button
                          type="button"
                          onClick={() => setOriginSavedIds((p) => ({ ...p, [key]: false }))}
                          className="py-1.5 px-2 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 font-bold text-[11px]"
                        >
                          ✏️ Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOriginSavedIds((p) => ({ ...p, [key]: true }));
                            showToast('💾 Token saved! Click "Send to Client" below.', 'success');
                          }}
                          className={`py-1.5 px-2 rounded-lg font-bold text-[11px] border ${
                            originSavedIds[key]
                              ? 'bg-emerald-600 text-white border-emerald-700'
                              : 'bg-blue-600 hover:bg-blue-700 text-white border-blue-700'
                          }`}
                        >
                          {originSavedIds[key] ? '✔ Saved' : '💾 Save'}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = isBuy
                            ? await onIssueBuyToken(item.id, tokDraft)
                            : await onIssueSellToken(item.id, tokDraft);
                          if (ok) {
                            setEditingOriginTokenIds((p) => ({ ...p, [key]: false }));
                            setOriginSavedIds((p) => ({ ...p, [key]: false }));
                          }
                        }}
                        className="w-full py-2 rounded-xl gold-gradient text-navy-950 font-extrabold text-xs shadow"
                      >
                        📤 Send to Client
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2">
                <div className="font-bold text-navy-900">Client Paid Token Photo:</div>
                {item.paymentReceiptUploaded ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded-lg border">
                      <span className="font-mono truncate">✔ {item.paymentReceiptFileName}</span>
                      <div className="flex flex-wrap gap-1">
                        <button
                          onClick={() =>
                            onOpenPhotoModal({
                              title: `Client Paid Token (${item.id})`,
                              subtitle: `Uploaded by ${item.clientName}`,
                              location: getAdminOrderLocation(item),
                              fileName: item.paymentReceiptFileName,
                              previewUrl: item.paymentReceiptPreviewUrl,
                            })
                          }
                          className="px-2 py-1 rounded bg-navy-900 text-gold-300 font-bold"
                        >
                          🔍 View
                        </button>
                        <button
                          onClick={() =>
                            downloadTokenOrProofImage(
                              item.paymentReceiptFileName || `Paid_Token_${item.id}.png`,
                              item.paymentReceiptPreviewUrl,
                              `Client Paid Token (${item.id})`,
                              `Uploaded by ${item.clientName}`,
                              showToast
                            )
                          }
                          className="px-2 py-1 rounded gold-gradient text-navy-950 font-bold"
                        >
                          ⬇️ Download
                        </button>
                        <button
                          onClick={() =>
                            shareTokenOrProofViaWhatsApp(
                              `Client Paid Token (${item.id})`,
                              `Uploaded by ${item.clientName}`,
                              item.paymentReceiptFileName || `Paid_Token_${item.id}.png`,
                              item.paymentReceiptPreviewUrl,
                              showToast,
                              getAdminOrderLocation(item)
                            )
                          }
                          className="px-2 py-1 rounded bg-emerald-600 text-white font-bold"
                        >
                          📲 Share via WhatsApp
                        </button>
                      </div>
                    </div>
                    {!item.paymentConfirmedByAdmin ? (
                      <button
                        onClick={() =>
                          isBuy ? onConfirmBuyPayment(item.id) : onConfirmSellReceipt(item.id)
                        }
                        className="w-full py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        ✔ Verify Token &amp; Confirm Payment
                      </button>
                    ) : (
                      <div className="text-emerald-800 font-bold">✔ Payment Confirmed by Admin</div>
                    )}
                  </>
                ) : (
                  <div className="text-slate-500">⏳ Awaiting client paid token photo...</div>
                )}
              </div>

              {isBankPayout ? (
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-300 space-y-2">
                  <div className="font-bold text-navy-900">
                    🏦 Bank Payout — Confirm Details Instead of Cash Token
                  </div>
                  {!item.paymentConfirmedByAdmin ? (
                    <div className="text-slate-500">
                      ⏳ Confirm the client's DXB token payment above first.
                    </div>
                  ) : !item.bankDetailsSentToClient ? (
                    <>
                      <div className="text-[11px] text-slate-700 leading-relaxed">
                        No second cash token is needed. Send the client's own bank details back to them
                        with the message <strong>"Please confirm and check your details."</strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white border border-sky-200 space-y-0.5 font-mono text-[11px]">
                        {item.upiDetails && <div>UPI: {item.upiDetails}</div>}
                        {item.accountHolderName && <div>Name: {item.accountHolderName}</div>}
                        {item.bankAccountNumber && <div>A/c: {item.bankAccountNumber}</div>}
                        {item.bankIfsc && <div>IFSC: {item.bankIfsc}</div>}
                        {item.bankName && <div>Bank: {item.bankName}</div>}
                        {item.bankBranch && <div>Branch: {item.bankBranch}</div>}
                      </div>
                      <button
                        type="button"
                        onClick={() => onSendSellBankDetails?.(item.id)}
                        className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold transition"
                      >
                        📤 Send to Customer
                      </button>
                    </>
                  ) : !bankConfirmed ? (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-bold">
                      ⏳ Sent — waiting for the client to confirm the account.
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-900 font-bold">
                      ✅ Client confirmed: "OK, Make Payment in This Account".
                      <div className="font-normal text-[11px] mt-0.5">
                        Transfer the amount, then upload the bank payment receipt below to complete.
                      </div>
                    </div>
                  )}
                </div>
              ) : (
              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                <div className="font-bold text-navy-900">Client Receiving Token ({destLabel}):</div>
                {item.destinationToken ? (
                  renderClientReceivingTokenVerticalBox({
                    draftKey: key,
                    item,
                    tokenTitle: `Client Receiving Token (${item.id})`,
                    tokenLabel: `${destLabel} Token`,
                    photoLabel: `Admin Token Photo (${item.id})`,
                    imageKey: `aed-complete-${item.id}`,
                    onUpdateDestToken: isBuy ? onUpdateBuyDestToken : onUpdateSellDestToken,
                    onAutoCompleted: (newStatus) => {
                      if (newStatus === 'Completed Sale') setAedSaleFilter('Completed Sale');
                      if (newStatus === 'Completed Purchase') setAedPurchaseFilter('Completed Purchase');
                    },
                  })
                ) : (
                  <div className="text-slate-500">⏳ Client has not submitted receiving token yet.</div>
                )}
              </div>
              )}
            </div>

            {item.originToken && (
              <OrderChatBox
                title="💬 Post-Token Chat with Client"
                messages={postConvo}
                placeholder="Reply directly to client about generated tokens..."
                buttonLabel="Send to Client"
                minimized={Boolean(minimizedPanels[`posttoken-${key}`])}
                onMinimize={() => setPanelMinimized(`posttoken-${key}`, true)}
                onMaximize={() => setPanelMinimized(`posttoken-${key}`, false)}
                onSend={(txt) =>
                  isBuy
                    ? onReplyBuyOrder(item.id, {
                        charges: '',
                        admin_note: txt,
                        quick_ask_city: false,
                        stage: 'post_token',
                      })
                    : onReplySellOrder(item.id, {
                        charges: '',
                        admin_note: txt,
                        quick_ask_city: false,
                        stage: 'post_token',
                      })
                }
              />
            )}

            {/* The send action used to appear only once the payment had been
                confirmed, and was otherwise rendered as nothing at all. With
                the receipt in and the payment not yet confirmed, the admin
                saw an order with no way to finish it and read the button as
                missing. The block now always shows from the receipt onward
                and says which step is outstanding. */}
            {item.paymentReceiptUploaded && !item.paymentConfirmedByAdmin && !isCompleted && (
              <div className="pt-1">
                <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 font-bold text-[11px] leading-snug">
                  ⏳ Confirm the payment first. Press{' '}
                  <span className="text-emerald-800">✔ Verify Token &amp; Confirm Payment</span> above, and
                  <span className="text-navy-900"> 📤 SEND TO CLIENT AND MOVE TO COMPLETED SECTION</span>{' '}
                  appears here.
                </div>
              </div>
            )}
            {item.paymentReceiptUploaded && item.paymentConfirmedByAdmin && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {isBankPayout && !bankConfirmed && !isCompleted ? (
                  <div className="px-3.5 py-1.5 rounded-xl bg-slate-100 border border-slate-300 text-slate-600 font-bold">
                    🔒 Waiting for the client to confirm their bank account before the receipt can be uploaded.
                  </div>
                ) : !isCompleted ? (
                  // The upload block normally sits beneath the token card, so
                  // here only the send action is needed. A bank payout has no
                  // receiving token, and so no block above it -- there the
                  // receipt is uploaded and sent in one place, as before.
                  (isBankPayout || !item.destinationToken ? renderDeliveryUpload : renderSendCompleteButton)({
                    key: `aed-complete-${item.id}`,
                    label: isBankPayout
                      ? `Bank Payment Receipt (${item.id})`
                      : `Completed Token Proof (${item.id})`,
                    sendLabel: '📤 SEND TO CLIENT AND MOVE TO COMPLETED SECTION',
                    waitingLabel: 'Upload the token image beneath the token card above first.',
                    onSend: async (file) => {
                      const res = isBuy
                        ? await onCompleteBuyOrder(item.id, file)
                        : await onCompleteSellOrder(item.id, file);
                      if (res) {
                        // Close the order that was open and go back to the
                        // home screen, so the admin is not left looking at a
                        // record that has just moved out of this section.
                        resetSelectedRowViews();
                        setActiveModule('home');
                        // Re-read the lists from the server rather than
                        // trusting the patched copy in memory. Only the row
                        // the server actually changed can then look
                        // completed, whatever the panel held before.
                        onRefreshNow?.();
                      }
                      return res;
                    },
                  })
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-emerald-700 font-bold">
                      🎉 Completed ({item.deliveryScreenshotFileName || 'Proof Uploaded'})
                    </span>
                    <button
                      onClick={() =>
                        onOpenPhotoModal({
                          title: `Completed Token Proof (${item.id})`,
                          subtitle: 'AED Settlement Completed',
                          location: getAdminOrderLocation(item),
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
                        shareTokenOrProofViaWhatsApp(
                          `Completed Token Proof (${item.id})`,
                          'AED Settlement Completed',
                          item.deliveryScreenshotFileName || `delivery_proof_${item.id}.png`,
                          item.deliveryScreenshotPreviewUrl,
                          showToast,
                          getAdminOrderLocation(item)
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                    >
                      📲 Share via WhatsApp
                    </button>
                  </div>
                )}
              </div>
            )}
            {item.status !== 'Completed Sale' && item.status !== 'Completed Purchase' && item.status !== 'Cancelled' && (
              <div className="pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => (isBuy ? onCancelBuyOrder(item.id) : onCancelSellOrder?.(item.id))}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-xs"
                >
                  ✖ Decline / Cancel Order
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="space-y-2">
            <div className="text-slate-500 italic">
              {item.status === 'Cancelled'
                ? '❌ This order has been declined / cancelled.'
                : 'Send a reply / Ex-Delhi city check to client above to proceed...'}
            </div>
            {item.status !== 'Completed Sale' && item.status !== 'Completed Purchase' && item.status !== 'Cancelled' && (
              <button
                type="button"
                onClick={() => (isBuy ? onCancelBuyOrder(item.id) : onCancelSellOrder?.(item.id))}
                className="px-3.5 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-xs"
              >
                ✖ Decline / Cancel Order
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const activeDrawerClient = clients.find((c) => c.id === selectedChatClientCode) || clients[0];
  const activeDrawerMsgs = activeDrawerClient
    ? chatMessages.filter((m) => !m.clientId || m.clientId === activeDrawerClient.id)
    : [];

  // Both admin chats show the newest message: the floating drawer, and the
  // thread in 12. CHATBOT LOGS, which reads the same filtered list. Switching
  // client counts as new to look at, so the admin does not open a thread
  // already scrolled to the top of an old conversation.
  const drawerChatRef = useChatAutoScroll([
    activeDrawerMsgs.length, chatDrawerOpen, selectedChatClientCode,
  ]);
  // chatThreadOpen is in here because re-opening the same client's thread
  // changes none of the others, and without it the thread would come back
  // scrolled to the top of an old conversation.
  // Leaving 12. CHATBOT LOGS closes whatever thread was open, so returning
  // shows the client list rather than someone's conversation left on screen.
  useEffect(() => {
    if (activeModule !== 'chatbot-logs') setChatThreadOpen(false);
  }, [activeModule]);

  const chatLogThreadRef = useChatAutoScroll([
    activeDrawerMsgs.length, activeModule, selectedChatClientCode, chatThreadOpen,
  ]);

  const renderSidebarNavButton = (m, nested = false) => (
    <button
      key={m.id}
      type="button"
      onClick={() => selectAdminModule(m.id)}
      className={`w-full text-left ${
        nested ? 'px-3 py-2 text-[11px]' : 'px-3 py-2.5 text-xs'
      } rounded-xl font-bold uppercase transition flex items-center justify-between gap-2 ${
        activeModule === m.id
          ? 'gold-gradient text-navy-950 font-extrabold shadow'
          : nested
          ? 'text-slate-300 hover:bg-navy-800/80'
          : 'text-slate-200 hover:bg-navy-800'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span>{m.icon}</span>
        <span className="truncate uppercase">{m.label}</span>
      </span>
      {m.id === 'working-hours' && (
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
            platformStatus.isEffectivelyLive ? 'bg-emerald-500 text-white' : 'bg-rose-600 text-white'
          }`}
        >
          {platformStatus.tradingPaused
            ? 'STOPPED'
            : platformStatus.adminAfterHoursOverride && !platformStatus.isWorkingHours
            ? 'LIVE ON'
            : platformStatus.isWorkingHours
            ? 'OPEN'
            : 'CLOSED'}
        </span>
      )}
      {m.badge > 0 && (
        <span
          className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold shrink-0 inline-flex items-center gap-1 ${
            m.id === 'attendance'
              ? 'bg-emerald-600 text-white'
              : activeModule === m.id
              ? 'bg-navy-950 text-gold-300'
              : 'bg-rose-600 text-white animate-pulse'
          }`}
        >
          {m.id !== 'attendance' && <span>🔔</span>}
          <span>{m.badge}</span>
        </span>
      )}
    </button>
  );

  const renderSidebarBody = (isMobileDrawer = false) => (
    <>
      <div className="px-2.5 py-2 mb-2 border-b border-gold-500/20 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-bold text-gold-400 uppercase tracking-wider truncate">S$TT Admin Control</div>
          <div className="text-[11px] text-slate-400 truncate">Sanwariya Seth Trust Trade</div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveModule('home');
              resetSelectedRowViews();
              setMobileSidebarOpen(false);
            }}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-extrabold transition flex items-center gap-1 border ${
              activeModule === 'home'
                ? 'gold-gradient text-navy-950 border-gold-300 shadow'
                : 'bg-navy-800 hover:bg-navy-700 text-gold-300 border-gold-500/40'
            }`}
          >
            <span>🏠</span>
            <span>Home</span>
          </button>
          {isMobileDrawer && (
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              aria-label="Close Sidebar"
              className="px-2.5 py-1.5 rounded-xl bg-navy-800 hover:bg-navy-700 text-slate-200 border border-slate-600 text-xs font-extrabold"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      <nav className="flex flex-col gap-1 flex-1 overflow-y-auto pr-0.5">
        {primaryModules.map((m) => renderSidebarNavButton(m, false))}

        {/* Collapsible Admin Control Group (11, 12, 14, 15, 16, 17) */}
        <div className="pt-1 mt-1 border-t border-gold-500/20">
          <button
            type="button"
            onClick={() => setAdminControlOpen((o) => !o)}
            className={`w-full text-left px-3 py-2.5 rounded-xl text-xs font-extrabold uppercase transition flex items-center justify-between gap-2 border ${
              isAdminControlActive
                ? 'bg-navy-800 text-gold-300 border-gold-400/60 shadow'
                : 'bg-navy-900/90 text-gold-300 border-gold-500/25 hover:bg-navy-800'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <span>🛡️</span>
              <span className="truncate">ADMIN CONTROL</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              {adminControlUnread > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center gap-0.5 animate-pulse">
                  <span>🔔</span>
                  <span>{adminControlUnread}</span>
                </span>
              )}
              <span className="text-[11px]">{adminControlOpen ? '▲' : '▼'}</span>
            </span>
          </button>

          {adminControlOpen && (
            <div className="mt-1 ml-2 pl-2 border-l border-gold-500/30 flex flex-col gap-1">
              {adminControlModules.map((m) => renderSidebarNavButton(m, true))}
            </div>
          )}
        </div>
      </nav>

      <div className="pt-3 mt-3 border-t border-gold-500/20 shrink-0">
        <button
          onClick={onLogout}
          className="w-full py-2 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-200 border border-rose-500/40 text-xs font-bold"
        >
          🚪 Admin Sign Out
        </button>
      </div>
    </>
  );

  const activeModuleMeta = [...primaryModules, ...adminControlModules].find((m) => m.id === activeModule);

  return (
    <div className="flex-1 flex flex-col lg:flex-row bg-slate-100 relative min-h-screen">
      {/* Compact Mobile Top Header with Sidebar Menu Toggle */}
      <div className="lg:hidden bg-navy-950 text-white px-3.5 py-2.5 border-b border-gold-500/30 flex items-center justify-between gap-2 shrink-0 sticky top-0 z-30 shadow-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label="Open Admin Menu"
            className="px-3 py-1.5 rounded-xl bg-navy-800 hover:bg-navy-700 text-gold-300 border border-gold-500/40 text-xs font-extrabold flex items-center gap-1.5 shrink-0"
          >
            <span>☰</span>
            <span>Menu</span>
            {(totalUnreadAlerts > 0 || unreadNotifCount > 0) && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold animate-pulse">
                {Math.max(totalUnreadAlerts, unreadNotifCount)}
              </span>
            )}
          </button>
          <div className="min-w-0">
            <div className="text-xs font-bold text-gold-300 truncate">
              {activeModule === 'home' ? 'S$TT Admin Control' : activeModuleMeta?.label || 'Admin Panel'}
            </div>
            <div className="text-[10px] text-slate-400 truncate">Sanwariya Seth Trust Trade</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setActiveModule('home');
            resetSelectedRowViews();
            setMobileSidebarOpen(false);
          }}
          className={`px-2.5 py-1.5 rounded-xl text-xs font-extrabold transition flex items-center gap-1 border shrink-0 ${
            activeModule === 'home'
              ? 'gold-gradient text-navy-950 border-gold-300 shadow'
              : 'bg-navy-800 hover:bg-navy-700 text-gold-300 border-gold-500/40'
          }`}
        >
          <span>🏠</span>
          <span>Home</span>
        </button>
      </div>

      {/* Mobile Slide-Out Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <aside className="w-72 max-w-[85vw] h-full bg-navy-950 text-white border-r border-gold-500/40 p-3 flex flex-col shadow-2xl">
            {renderSidebarBody(true)}
          </aside>
          <div
            onClick={() => setMobileSidebarOpen(false)}
            className="flex-1 bg-black/60 backdrop-blur-[1px]"
          />
        </div>
      )}

      {/* Desktop Left Admin Sidebar */}
      <aside className="hidden lg:flex lg:w-64 bg-navy-950 text-white border-r border-gold-500/30 p-3 shrink-0 flex-col">
        {renderSidebarBody(false)}
      </aside>

      {/* Main Content */}
      <section className="flex-1 p-4 sm:p-6 overflow-y-auto">
        {activeModule !== 'home' && (
          <div className="max-w-5xl mx-auto space-y-4">
          {/* 0. NOTIFICATIONS */}
          {activeModule === 'notifications' && (() => {
            const viewedNotifCount = notifications.filter((n) => !n.unread).length;
            const filteredNotifs = notifications.filter((n) => {
              // "Active" is the default so read items clear out of the way
              // instead of stacking up as stale icons.
              if (notifFilter === 'Active') return n.unread;
              if (notifFilter === 'Viewed') return !n.unread;
              if (notifFilter === 'Accepted') return n.eventType === 'accepted';
              if (notifFilter === 'Declined') return n.eventType === 'declined';
              if (notifFilter === 'Submitted & Messages') return n.eventType === 'submitted' || n.eventType === 'info';
              return true;
            });
            const openNotificationTarget = (n) => {
              if (n.unread) onMarkNotificationsRead?.(n.id);
              const mod = n.targetView || 'update-rates';
              setActiveModule(mod);
              resetSelectedRowViews();
              // Line the status filter up with the order being opened, so the row is
              // still reachable from the list after "← Back".
              const syncFilter = (orders, setFilter) => {
                const found = orders.find((o) => o.id === n.refId);
                if (found?.status) setFilter(found.status);
              };
              if (mod === 'domestic-transfers' && n.refId) {
                setSelectedDtId(n.refId);
                onMarkDomesticRead?.(n.refId);
              } else if (mod === 'usdt-sale' && n.refId) {
                setSelectedUsdtSaleId(n.refId);
                syncFilter(usdtBuyOrders, setUsdtSaleFilter);
                onMarkBuyRead?.(n.refId);
              } else if (mod === 'aed-sale' && n.refId) {
                setSelectedAedSaleId(n.refId);
                syncFilter(aedBuyOrders, setAedSaleFilter);
                onMarkBuyRead?.(n.refId);
              } else if (mod === 'usdt-purchase' && n.refId) {
                setSelectedUsdtPurchaseId(n.refId);
                syncFilter(usdtSellOrders, setUsdtPurchaseFilter);
                onMarkSellRead?.(n.refId);
              } else if (mod === 'aed-purchase' && n.refId) {
                setSelectedAedPurchaseId(n.refId);
                syncFilter(aedSellOrders, setAedPurchaseFilter);
                onMarkSellRead?.(n.refId);
              } else if (mod === 'chatbot-logs' && n.refId) {
                setSelectedChatClientCode(n.refId);
                onMarkChatRead?.(n.refId);
              }
              onRefreshNow?.();
            };
            const tagColor = (t) =>
              t === 'accepted'
                ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                : t === 'declined'
                ? 'bg-rose-100 text-rose-800 border-rose-200'
                : t === 'submitted'
                ? 'bg-amber-100 text-amber-900 border-amber-200'
                : 'bg-blue-100 text-blue-800 border-blue-200';
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xl font-bold text-navy-900 uppercase">
                    🔔 0. CLIENT ACTIVITY &amp; NOTIFICATIONS ({unreadNotifCount} Unread)
                  </h2>
                  {unreadNotifCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onMarkNotificationsRead?.()}
                      className="px-4 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold text-xs shadow-sm"
                    >
                      ✔ Mark All Read
                    </button>
                  )}
                </div>
                {renderFilterTabs(
                  ['Active', 'Accepted', 'Declined', 'Submitted & Messages', 'Viewed', 'All'],
                  notifFilter,
                  setNotifFilter,
                  null
                )}
                {filteredNotifs.length === 0 ? (
                  <div className="p-6 bg-white rounded-2xl border border-slate-200 text-xs text-slate-500">
                    {notifFilter === 'Active'
                      ? '✅ All caught up — no unread client activity.'
                      : 'No client activity notifications in this filter yet.'}
                  </div>
                ) : (
                  <div className="space-y-2 max-w-4xl">
                    {filteredNotifs.map((n, idx) => (
                      <div
                        key={n.id}
                        className={`bg-white rounded-xl border px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3 text-xs transition ${
                          n.unread ? 'border-rose-300 bg-rose-50/20' : 'border-slate-200'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                          <span className="text-xs font-extrabold text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase shrink-0 ${tagColor(n.eventType)}`}>
                            {n.eventType}
                          </span>
                          {n.clientName && <span className="font-bold text-navy-900 shrink-0">{n.clientName}</span>}
                          <span className="font-semibold text-navy-900 truncate">{n.title}</span>
                          {n.message && <span className="text-slate-600 truncate hidden sm:inline">• {n.message}</span>}
                          {n.createdAt && <span className="text-[11px] text-slate-400 shrink-0">({n.createdAt})</span>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 ml-auto">
                          {n.unread && (
                            <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-extrabold text-[10px] inline-flex items-center gap-1 animate-pulse">
                              <span>🔔</span>
                              <span>NEW</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => openNotificationTarget(n)}
                            className="px-3.5 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold border border-gold-500/30 transition"
                          >
                            View →
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* 1. UPDATE RATES */}
          {activeModule === 'update-rates' && (
            <div className="space-y-4">
              {/* The three platform switches, same panel as the business
                  hours screen so the two can never disagree. */}
              <div className="bg-white rounded-2xl border border-gold-500/40 px-5 py-3 shadow-sm space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-slate-700">
                    <strong>Business Hours:</strong>{' '}
                    {platformStatus.workingHoursWindow || 'Mon–Sat, 11:30 AM – 7:00 PM IST'}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-bold text-[11px] ${
                      platformStatus.tradingPaused
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : platformStatus.adminAfterHoursOverride
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : platformStatus.isEffectivelyLive
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-100 text-rose-800 border border-rose-200'
                    }`}
                  >
                    {platformStatus.currentTimeLabel}
                  </span>
                </div>
                {renderPlatformSwitches(true)}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-bold text-navy-900 uppercase">
                  1. UPDATE RATES (LIVE RATE &amp; STOCK CONTROL)
                </h2>
                <button
                  onClick={() => selectAdminModule('rate-history')}
                  className="px-3.5 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold text-xs shadow"
                >
                  📈 View Rate History ({rateHistory.length}) →
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {products.map((p) => {
                  const draft = rateDrafts[p.id] || {
                    buy: p.baseBuyRate,
                    sell: p.baseSellRate,
                  };
                  const sellingOos = Boolean(p.sellingOutOfStock || !p.isLive);
                  const purchasingOos = Boolean(p.purchasingOutOfStock || !p.isLive);
                  const anyOutOfStock = sellingOos || purchasingOos;
                  const outOfStockLabel =
                    sellingOos && purchasingOos
                      ? 'OUT OF STOCK (BOTH)'
                      : sellingOos
                      ? 'OUT OF STOCK (SELLING)'
                      : purchasingOos
                      ? 'OUT OF STOCK (PURCHASING)'
                      : 'IN STOCK';
                  const suspended = Boolean(p.buySuspended || p.sellSuspended);
                  const ratesDirty =
                    Number(draft.buy) !== Number(p.baseBuyRate) ||
                    Number(draft.sell) !== Number(p.baseSellRate);

                  return (
                    <div
                      key={p.id}
                      className={`bg-white rounded-2xl border p-5 shadow-sm space-y-4 text-xs transition ${
                        anyOutOfStock
                          ? 'border-amber-400 bg-amber-50/20'
                          : suspended
                          ? 'border-rose-300 bg-rose-50/20'
                          : 'border-gold-500/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                        <div>
                          <div className="font-extrabold text-navy-900 text-base uppercase">{p.name}</div>
                          <div className="text-slate-500 text-[11px]">Robot slabs auto-recalculate on save</div>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <span
                            className={`px-2.5 py-1 rounded-lg font-extrabold text-[11px] uppercase tracking-wide ${
                              anyOutOfStock
                                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {outOfStockLabel}
                          </span>
                          {suspended && (
                            <span className="px-2.5 py-1 rounded-lg font-extrabold text-[11px] uppercase tracking-wide bg-rose-100 text-rose-800 border border-rose-300">
                              SUSPENDED
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                            SELL RATE (₹)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            value={draft.sell}
                            onChange={(e) =>
                              setRateDrafts((r) => ({ ...r, [p.id]: { ...draft, sell: e.target.value } }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                onUpdateProductRates(p.id, Number(draft.buy), Number(draft.sell));
                              }
                            }}
                            className="no-spinner w-full px-3.5 py-2.5 border border-slate-200 bg-slate-50 rounded-xl font-mono font-extrabold text-lg text-emerald-700 focus:outline-none focus:border-gold-500 focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                            BUY RATE (₹)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            value={draft.buy}
                            onChange={(e) =>
                              setRateDrafts((r) => ({ ...r, [p.id]: { ...draft, buy: e.target.value } }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                onUpdateProductRates(p.id, Number(draft.buy), Number(draft.sell));
                              }
                            }}
                            className="no-spinner w-full px-3.5 py-2.5 border border-slate-200 bg-slate-50 rounded-xl font-mono font-extrabold text-lg text-navy-900 focus:outline-none focus:border-gold-500 focus:bg-white"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                          <button
                            type="button"
                            onClick={() => {
                              if (anyOutOfStock) {
                                onToggleProductSuspend(p.id, 'stock_status', {
                                  selling_out_of_stock: false,
                                  purchasing_out_of_stock: false,
                                });
                              }
                            }}
                            className={`px-3 py-1.5 rounded-lg font-bold transition ${
                              !anyOutOfStock
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : 'text-slate-600 hover:text-navy-900'
                            }`}
                          >
                            ● In Stock
                          </button>
                          <button
                            type="button"
                            onClick={() => setStockPromptProduct(p)}
                            className={`px-3 py-1.5 rounded-lg font-bold transition ${
                              anyOutOfStock
                                ? 'bg-amber-600 text-white shadow-sm'
                                : 'text-slate-600 hover:text-navy-900'
                            }`}
                          >
                            📦 Out of Stock
                          </button>
                        </div>
                        <button
                          onClick={() => onToggleProductSuspend(p.id, 'buy_suspended')}
                          className={`px-3 py-2 rounded-xl font-bold border transition ${
                            suspended
                              ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                          }`}
                        >
                          {suspended ? '▶ Resume Rates' : '⏸ Suspend Rates'}
                        </button>
                        <button
                          onClick={() =>
                            onUpdateProductRates(p.id, Number(draft.buy), Number(draft.sell))
                          }
                          className={`ml-auto px-3.5 py-2 rounded-xl font-bold transition ${
                            ratesDirty
                              ? 'gold-gradient text-navy-950 shadow ring-2 ring-gold-400'
                              : 'gold-gradient text-navy-950 shadow-sm opacity-90 hover:opacity-100'
                          }`}
                        >
                          Update Live
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2. PRODUCTS */}
          {activeModule === 'products' && (
            <div className="space-y-5">
              <h2 className="text-xl font-bold text-navy-900 uppercase">
                2. PRODUCTS (Slabs, Robot Settings &amp; Live Control)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                {products.map((p) => {
                  const isExpanded = expandedProductId === p.id;
                  const isEditing = editingProductId === p.id && editProdDraft;
                  const sellingOos = Boolean(p.sellingOutOfStock || !p.isLive);
                  const purchasingOos = Boolean(p.purchasingOutOfStock || !p.isLive);
                  const anyOutOfStock = sellingOos || purchasingOos;
                  const outOfStockLabel =
                    sellingOos && purchasingOos
                      ? 'OUT OF STOCK (BOTH)'
                      : sellingOos
                      ? 'OUT OF STOCK (SELLING)'
                      : purchasingOos
                      ? 'OUT OF STOCK (PURCHASING)'
                      : 'IN STOCK';
                  const suspended = Boolean(p.buySuspended || p.sellSuspended);
                  return (
                    <div
                      key={p.id}
                      className={`bg-white rounded-2xl border shadow-sm overflow-hidden text-xs transition ${
                        isExpanded ? 'md:col-span-2 border-gold-500' : 'border-gold-500/40'
                      }`}
                    >
                      <div className="p-5 space-y-4">
                        <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                          <div>
                            <div className="font-extrabold text-navy-900 text-base uppercase">{p.name}</div>
                            <div className="text-slate-500 text-[11px]">
                              {p.buySlabs.length} BUY Slabs • {p.sellSlabs.length} SELL Slabs
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <span
                              className={`px-2.5 py-1 rounded-lg font-extrabold text-[11px] uppercase tracking-wide ${
                                anyOutOfStock
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              {outOfStockLabel}
                            </span>
                            {suspended && (
                              <span className="px-2.5 py-1 rounded-lg font-extrabold text-[11px] uppercase tracking-wide bg-rose-100 text-rose-800 border border-rose-300">
                                SUSPENDED
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-[10px] font-bold text-slate-500 uppercase">SELL RATE (₹)</div>
                            <div className="font-mono font-extrabold text-lg text-emerald-700 mt-0.5">
                              {Number(p.baseSellRate)}
                            </div>
                          </div>
                          <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-[10px] font-bold text-slate-500 uppercase">BUY RATE (₹)</div>
                            <div className="font-mono font-extrabold text-lg text-navy-900 mt-0.5">
                              {Number(p.baseBuyRate)}
                            </div>
                          </div>
                        </div>

                        {/* In Stock / Out of Stock Tab directly below rates + Expand */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                            <button
                              type="button"
                              onClick={() => {
                                if (anyOutOfStock) {
                                  onToggleProductSuspend(p.id, 'stock_status', {
                                    selling_out_of_stock: false,
                                    purchasing_out_of_stock: false,
                                  });
                                }
                              }}
                              className={`px-3 py-1.5 rounded-lg font-bold transition ${
                                !anyOutOfStock
                                  ? 'bg-emerald-600 text-white shadow-sm'
                                  : 'text-slate-600 hover:text-navy-900'
                              }`}
                            >
                              ● In Stock
                            </button>
                            <button
                              type="button"
                              onClick={() => setStockPromptProduct(p)}
                              className={`px-3 py-1.5 rounded-lg font-bold transition ${
                                anyOutOfStock
                                  ? 'bg-amber-600 text-white shadow-sm'
                                  : 'text-slate-600 hover:text-navy-900'
                              }`}
                            >
                              📦 Out of Stock
                            </button>
                          </div>

                          <button
                            onClick={() => {
                              setExpandedProductId(isExpanded ? null : p.id);
                              setEditingProductId(null);
                              setEditProdDraft(null);
                            }}
                            className="px-3.5 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold"
                          >
                            {isExpanded ? 'Hide Rates & Slabs ▲' : 'Edit Rates, Slabs & Notices ▼'}
                          </button>
                        </div>

                        {p.disclaimer && !isExpanded && (
                          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-[11px] font-medium line-clamp-2">
                            ⚠️ {p.disclaimer}
                          </div>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="p-4 border-t space-y-4">
                          <div className="flex justify-between items-center">
                            <div className="font-bold text-navy-900">
                              Buy &amp; Sell Rates, Slabs, Stock Status &amp; Notices
                            </div>
                            {!isEditing ? (
                              <button
                                onClick={() => {
                                  setEditingProductId(p.id);
                                  setEditProdDraft({
                                    name: p.name,
                                    baseBuyRate: p.baseBuyRate,
                                    baseSellRate: p.baseSellRate,
                                    isLive: Boolean(p.isLive),
                                    disclaimer: p.disclaimer || '',
                                    sellNote: p.sellNote || '',
                                    buySlabs: p.buySlabs.map((s) => ({ ...s })),
                                    sellSlabs: p.sellSlabs.map((s) => ({ ...s })),
                                  });
                                }}
                                className="px-3 py-1.5 rounded-xl bg-navy-900 text-gold-300 font-bold"
                              >
                                ✏️ Edit Rates, Slabs &amp; Notices
                              </button>
                            ) : (
                              <div className="flex gap-1.5">
                                <button
                                  onClick={async () => {
                                    await onSaveEditedProduct(p.id, editProdDraft);
                                    setEditingProductId(null);
                                    setEditProdDraft(null);
                                  }}
                                  className="px-3 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold"
                                >
                                  Save Changes
                                </button>
                                <button
                                  onClick={() => {
                                    setEditingProductId(null);
                                    setEditProdDraft(null);
                                  }}
                                  className="px-3 py-1.5 rounded-xl bg-slate-100 font-semibold"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}
                          </div>

                          {!isEditing && p.disclaimer && (
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-semibold">
                              ⚠️ Disclaimer / Notice: {p.disclaimer}
                            </div>
                          )}

                          {isEditing && (
                            <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                                <div>
                                  <label className="block font-semibold mb-1">Product Name</label>
                                  <input
                                    value={editProdDraft.name}
                                    onChange={(e) => setEditProdDraft((d) => ({ ...d, name: e.target.value }))}
                                    className="w-full px-2.5 py-1.5 border rounded-lg bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block font-semibold uppercase mb-1">SELL Rate</label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={editProdDraft.baseSellRate}
                                    onChange={(e) => setEditProdDraft((d) => ({ ...d, baseSellRate: e.target.value }))}
                                    className="w-full px-2.5 py-1.5 border rounded-lg bg-white font-mono"
                                  />
                                </div>
                                <div>
                                  <label className="block font-semibold uppercase mb-1">BUY Rate</label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={editProdDraft.baseBuyRate}
                                    onChange={(e) => setEditProdDraft((d) => ({ ...d, baseBuyRate: e.target.value }))}
                                    className="w-full px-2.5 py-1.5 border rounded-lg bg-white font-mono"
                                  />
                                </div>
                                <div>
                                  <label className="block font-semibold mb-1">Stock Status</label>
                                  <div className="grid grid-cols-2 rounded-lg bg-white border p-0.5">
                                    <button
                                      type="button"
                                      onClick={() => setEditProdDraft((d) => ({ ...d, isLive: true }))}
                                      className={`py-1 rounded font-bold text-[11px] ${
                                        editProdDraft.isLive ? 'bg-emerald-600 text-white' : 'text-slate-600'
                                      }`}
                                    >
                                      In Stock
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditProdDraft((d) => ({ ...d, isLive: false }))}
                                      className={`py-1 rounded font-bold text-[11px] ${
                                        !editProdDraft.isLive ? 'bg-amber-600 text-white' : 'text-slate-600'
                                      }`}
                                    >
                                      Out of Stock
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <div>
                                <label className="block font-semibold mb-1">
                                  Disclaimer / Notice (Displayed below rates on Client Portal)
                                </label>
                                <textarea
                                  rows={2}
                                  value={editProdDraft.disclaimer || ''}
                                  onChange={(e) => setEditProdDraft((d) => ({ ...d, disclaimer: e.target.value }))}
                                  placeholder="Optional disclaimer or city/delivery notice for clients..."
                                  className="w-full px-3 py-2 border rounded-lg bg-white"
                                />
                              </div>
                              {/* Seeded from the database and previously with
                                  no editor at all, so a line such as the USDT
                                  upline notice could not be reworded or
                                  cleared without a developer. */}
                              <div>
                                <label className="block font-semibold mb-1">
                                  Sell-Side Note (Shown under the CLIENT SELL RATES slabs — leave empty to show nothing)
                                </label>
                                <textarea
                                  rows={2}
                                  value={editProdDraft.sellNote || ''}
                                  onChange={(e) => setEditProdDraft((d) => ({ ...d, sellNote: e.target.value }))}
                                  placeholder="e.g. TO SELL YOUR PRODUCT TO US ON THE ABOVE RATES, PLEASE CONTACT YOUR UPLINE."
                                  className="w-full px-3 py-2 border rounded-lg bg-white"
                                />
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <div className="flex justify-between items-center font-bold text-navy-900 uppercase">
                                <span>BUY SLABS (₹{Number(p.baseBuyRate).toFixed(2)})</span>
                                {isEditing && (
                                  <button
                                    onClick={() =>
                                      setEditProdDraft((d) => ({
                                        ...d,
                                        buySlabs: [
                                          ...d.buySlabs,
                                          {
                                            label: `SLAB ${d.buySlabs.length + 1}`,
                                            min: 100,
                                            max: 499,
                                            rangeText: '100 – 499',
                                            offset: 0.1,
                                          },
                                        ],
                                      }))
                                    }
                                    className="text-[11px] px-2 py-0.5 rounded bg-navy-900 text-gold-300"
                                  >
                                    + Add Slab
                                  </button>
                                )}
                              </div>
                              {(isEditing ? editProdDraft.buySlabs : p.buySlabs).map((s, idx) => (
                                <div
                                  key={s.id || idx}
                                  className="p-2 rounded-lg bg-slate-50 border flex items-center justify-between gap-2"
                                >
                                  {isEditing ? (
                                    <>
                                      <input
                                        value={s.rangeText}
                                        onChange={(e) => {
                                          const next = [...editProdDraft.buySlabs];
                                          const parsed = parseSlabRange(e.target.value, next[idx].min, next[idx].max);
                                          next[idx] = { ...next[idx], rangeText: e.target.value, ...parsed };
                                          setEditProdDraft((d) => ({ ...d, buySlabs: next }));
                                        }}
                                        className="flex-1 px-2 py-1 border rounded bg-white"
                                      />
                                      <select
                                        value={Number(s.offset) >= 0 ? '+' : '-'}
                                        onChange={(e) => {
                                          const next = [...editProdDraft.buySlabs];
                                          const mag = Math.abs(Number(next[idx].offset) || 0);
                                          next[idx] = { ...next[idx], offset: e.target.value === '-' ? -mag : mag };
                                          setEditProdDraft((d) => ({ ...d, buySlabs: next }));
                                        }}
                                        className="px-1.5 py-1 border rounded bg-white font-bold"
                                      >
                                        <option value="+">+ Plus</option>
                                        <option value="-">- Minus</option>
                                      </select>
                                      <input
                                        type="number"
                                        step="0.01"
                                        value={Math.abs(Number(s.offset) || 0)}
                                        onChange={(e) => {
                                          const next = [...editProdDraft.buySlabs];
                                          const sign = Number(next[idx].offset) < 0 ? -1 : 1;
                                          next[idx] = {
                                            ...next[idx],
                                            offset: sign * Math.abs(parseFloat(e.target.value) || 0),
                                          };
                                          setEditProdDraft((d) => ({ ...d, buySlabs: next }));
                                        }}
                                        className="w-16 px-2 py-1 border rounded bg-white font-mono"
                                      />
                                      <button
                                        type="button"
                                        title="Delete Slab"
                                        onClick={() =>
                                          setEditProdDraft((d) => ({
                                            ...d,
                                            buySlabs: d.buySlabs
                                              .filter((_, i) => i !== idx)
                                              .map((item, i) => ({ ...item, label: `SLAB ${i + 1}` })),
                                          }))
                                        }
                                        className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] shrink-0"
                                      >
                                        🗑️ Delete
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <span>
                                        <strong>{s.label}:</strong> {s.rangeText}
                                      </span>
                                      <span className="font-mono font-bold text-emerald-700">
                                        {s.offset >= 0 ? '+' : ''}
                                        {Number(s.offset).toFixed(2)} → ₹{getSlabEffectiveRate(p, s, false).toFixed(2)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              ))}
                            </div>

                            <div className="space-y-1.5">
                              <div className="flex justify-between items-center font-bold text-navy-900 uppercase">
                                <span>SELL SLABS (₹{Number(p.baseSellRate).toFixed(2)})</span>
                                {isEditing && (
                                  <button
                                    onClick={() =>
                                      setEditProdDraft((d) => ({
                                        ...d,
                                        sellSlabs: [
                                          ...d.sellSlabs,
                                          {
                                            label: `SLAB ${d.sellSlabs.length + 1}`,
                                            min: 100,
                                            max: 9999,
                                            rangeText: '100 – 9,999',
                                            offset: -0.1,
                                          },
                                        ],
                                      }))
                                    }
                                    className="text-[11px] px-2 py-0.5 rounded bg-navy-900 text-gold-300"
                                  >
                                    + Add Slab
                                  </button>
                                )}
                              </div>
                              {(isEditing ? editProdDraft.sellSlabs : p.sellSlabs).map((s, idx) => (
                                <div
                                  key={s.id || idx}
                                  className="p-2 rounded-lg bg-slate-50 border flex items-center justify-between gap-2"
                                >
                                  {isEditing ? (
                                    <>
                                      <input
                                        value={s.rangeText}
                                        onChange={(e) => {
                                          const next = [...editProdDraft.sellSlabs];
                                          const parsed = parseSlabRange(e.target.value, next[idx].min, next[idx].max);
                                          next[idx] = { ...next[idx], rangeText: e.target.value, ...parsed };
                                          setEditProdDraft((d) => ({ ...d, sellSlabs: next }));
                                        }}
                                        className="flex-1 px-2 py-1 border rounded bg-white"
                                      />
                                      <select
                                        value={Number(s.offset) >= 0 ? '+' : '-'}
                                        onChange={(e) => {
                                          const next = [...editProdDraft.sellSlabs];
                                          const mag = Math.abs(Number(next[idx].offset) || 0);
                                          next[idx] = { ...next[idx], offset: e.target.value === '-' ? -mag : mag };
                                          setEditProdDraft((d) => ({ ...d, sellSlabs: next }));
                                        }}
                                        className="px-1.5 py-1 border rounded bg-white font-bold"
                                      >
                                        <option value="+">+ Plus</option>
                                        <option value="-">- Minus</option>
                                      </select>
                                      <input
                                        type="number"
                                        step="0.01"
                                        value={Math.abs(Number(s.offset) || 0)}
                                        onChange={(e) => {
                                          const next = [...editProdDraft.sellSlabs];
                                          const sign = Number(next[idx].offset) < 0 ? -1 : 1;
                                          next[idx] = {
                                            ...next[idx],
                                            offset: sign * Math.abs(parseFloat(e.target.value) || 0),
                                          };
                                          setEditProdDraft((d) => ({ ...d, sellSlabs: next }));
                                        }}
                                        className="w-16 px-2 py-1 border rounded bg-white font-mono"
                                      />
                                      <button
                                        type="button"
                                        title="Delete Slab"
                                        onClick={() =>
                                          setEditProdDraft((d) => ({
                                            ...d,
                                            sellSlabs: d.sellSlabs
                                              .filter((_, i) => i !== idx)
                                              .map((item, i) => ({ ...item, label: `SLAB ${i + 1}` })),
                                          }))
                                        }
                                        className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] shrink-0"
                                      >
                                        🗑️ Delete
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <span>
                                        <strong>{s.label}:</strong> {s.rangeText}
                                      </span>
                                      <span className="font-mono font-bold text-navy-900">
                                        {s.offset >= 0 ? '+' : ''}
                                        {Number(s.offset).toFixed(2)} → ₹{getSlabEffectiveRate(p, s, true).toFixed(2)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="bg-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-3 text-xs">
                <h3 className="text-base font-bold text-navy-900 border-b pb-2">
                  Add New Product (Custom Slabs + Plus/Minus Robot)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label className="block font-semibold mb-1">Product Name</label>
                    <input
                      value={newProdName}
                      onChange={(e) => setNewProdName(e.target.value)}
                      placeholder="e.g., Euro Gold"
                      className="w-full px-3 py-2 border rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 uppercase">BUY Rate (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={newProdBuy}
                      onChange={(e) => setNewProdBuy(e.target.value)}
                      className="w-full px-3 py-2 border rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 uppercase">SELL Rate (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={newProdSell}
                      onChange={(e) => setNewProdSell(e.target.value)}
                      className="w-full px-3 py-2 border rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Stock Status</label>
                    <div className="grid grid-cols-2 rounded-xl bg-slate-100 border border-slate-200 p-1">
                      <button
                        type="button"
                        onClick={() => setNewProdIsLive(true)}
                        className={`py-1.5 rounded-lg font-bold text-xs transition ${
                          newProdIsLive ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600'
                        }`}
                      >
                        In Stock
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewProdIsLive(false)}
                        className={`py-1.5 rounded-lg font-bold text-xs transition ${
                          !newProdIsLive ? 'bg-amber-600 text-white shadow-sm' : 'text-slate-600'
                        }`}
                      >
                        Out of Stock
                      </button>
                    </div>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">
                    Disclaimer / Notice (Displayed below rates on Client Portal)
                  </label>
                  <textarea
                    rows={2}
                    value={newProdDisclaimer}
                    onChange={(e) => setNewProdDisclaimer(e.target.value)}
                    placeholder="Optional disclaimer or physical/city notice for clients..."
                    className="w-full px-3 py-2 border rounded-xl"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="flex justify-between items-center font-bold uppercase">
                      <span>BUY Slabs (Qty / Robot +/-)</span>
                      <button
                        onClick={() =>
                          setNewProdBuySlabs((s) => [...s, { range_text: '100 – 999', sign: '+', offset: '0.10' }])
                        }
                        className="px-2 py-0.5 rounded bg-navy-900 text-gold-300"
                      >
                        + Slab
                      </button>
                    </div>
                    {newProdBuySlabs.map((s, idx) => (
                      <div key={idx} className="flex gap-1.5">
                        <input
                          value={s.range_text}
                          onChange={(e) => {
                            const n = [...newProdBuySlabs];
                            n[idx] = { ...n[idx], range_text: e.target.value };
                            setNewProdBuySlabs(n);
                          }}
                          className="flex-1 px-2.5 py-1.5 border rounded-lg"
                        />
                        <select
                          value={s.sign}
                          onChange={(e) => {
                            const n = [...newProdBuySlabs];
                            n[idx] = { ...n[idx], sign: e.target.value };
                            setNewProdBuySlabs(n);
                          }}
                          className="px-2 py-1.5 border rounded-lg font-bold"
                        >
                          <option value="+">+ Plus</option>
                          <option value="-">- Minus</option>
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          value={s.offset}
                          onChange={(e) => {
                            const n = [...newProdBuySlabs];
                            n[idx] = { ...n[idx], offset: e.target.value };
                            setNewProdBuySlabs(n);
                          }}
                          className="w-20 px-2 py-1.5 border rounded-lg font-mono"
                        />
                        <button
                          type="button"
                          title="Delete Slab"
                          onClick={() => setNewProdBuySlabs((prev) => prev.filter((_, i) => i !== idx))}
                          className="px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold shrink-0"
                        >
                          🗑️
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between items-center font-bold uppercase">
                      <span>SELL Slabs (Qty / Robot +/-)</span>
                      <button
                        onClick={() =>
                          setNewProdSellSlabs((s) => [...s, { range_text: '100 – 999', sign: '-', offset: '0.15' }])
                        }
                        className="px-2 py-0.5 rounded bg-navy-900 text-gold-300"
                      >
                        + Slab
                      </button>
                    </div>
                    {newProdSellSlabs.map((s, idx) => (
                      <div key={idx} className="flex gap-1.5">
                        <input
                          value={s.range_text}
                          onChange={(e) => {
                            const n = [...newProdSellSlabs];
                            n[idx] = { ...n[idx], range_text: e.target.value };
                            setNewProdSellSlabs(n);
                          }}
                          className="flex-1 px-2.5 py-1.5 border rounded-lg"
                        />
                        <select
                          value={s.sign}
                          onChange={(e) => {
                            const n = [...newProdSellSlabs];
                            n[idx] = { ...n[idx], sign: e.target.value };
                            setNewProdSellSlabs(n);
                          }}
                          className="px-2 py-1.5 border rounded-lg font-bold"
                        >
                          <option value="+">+ Plus</option>
                          <option value="-">- Minus</option>
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          value={s.offset}
                          onChange={(e) => {
                            const n = [...newProdSellSlabs];
                            n[idx] = { ...n[idx], offset: e.target.value };
                            setNewProdSellSlabs(n);
                          }}
                          className="w-20 px-2 py-1.5 border rounded-lg font-mono"
                        />
                        <button
                          type="button"
                          title="Delete Slab"
                          onClick={() => setNewProdSellSlabs((prev) => prev.filter((_, i) => i !== idx))}
                          className="px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold shrink-0"
                        >
                          🗑️
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
                <button
                  onClick={async () => {
                    if (!newProdName.trim()) {
                      showToast('⚠️ Please enter a Product Name.', 'error');
                      return;
                    }
                    const ok = await onCreateProduct({
                      name: newProdName.trim(),
                      base_buy_rate: parseFloat(newProdBuy) || 100,
                      base_sell_rate: parseFloat(newProdSell) || 99,
                      is_live: newProdIsLive,
                      disclaimer: newProdDisclaimer.trim(),
                      buy_slabs: newProdBuySlabs.map((s) => {
                        const parsed = parseSlabRange(s.range_text, 1, 999999999);
                        return {
                          min_qty: parsed.min,
                          max_qty: parsed.max,
                          range_text: s.range_text,
                          offset_value: (s.sign === '-' ? -1 : 1) * Math.abs(parseFloat(s.offset) || 0),
                        };
                      }),
                      sell_slabs: newProdSellSlabs.map((s) => {
                        const parsed = parseSlabRange(s.range_text, 1, 999999999);
                        return {
                          min_qty: parsed.min,
                          max_qty: parsed.max,
                          range_text: s.range_text,
                          offset_value: (s.sign === '-' ? -1 : 1) * Math.abs(parseFloat(s.offset) || 0),
                        };
                      }),
                    });
                    if (ok) {
                      setNewProdName('');
                      setNewProdIsLive(true);
                      setNewProdDisclaimer('');
                    }
                  }}
                  className="px-5 py-2.5 rounded-xl gold-gradient text-navy-950 font-bold shadow"
                >
                  Save &amp; Go Live
                </button>
              </div>
            </div>
          )}

          {/* 3. DOMESTIC TRANSFERS */}
          {activeModule === 'domestic-transfers' && (() => {
            const selectedDt = selectedDtId ? domesticTransfers.find((d) => d.id === selectedDtId) : null;
            const dtBuckets = {
              Pending: (d) => ['Requested', 'Quoted', 'Agreed'].includes(d.status),
              Unsettled: (d) => d.status === 'Token Issued',
              Completed: (d) => d.status === 'Completed',
              All: () => true,
            };
            const dtFiltered = domesticTransfers.filter(dtBuckets[dtFilter] || dtBuckets.All);

            if (!selectedDt) {
              return (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 max-w-4xl">
                    <h2 className="text-xl font-bold text-navy-900 uppercase">
                      3. DOMESTIC TRANSFERS ({domesticTransfers.length} INQUIRIES)
                    </h2>
                  </div>
                  {renderFilterTabs(
                    ['Pending', 'Unsettled', 'Completed', 'All'],
                    dtFilter,
                    setDtFilter,
                    (tab) =>
                      tab === 'Pending' || tab === 'Unsettled'
                        ? sumUnread(domesticTransfers.filter(dtBuckets[tab]))
                        : 0
                  )}
                  {renderCompactRowList(
                    dtFiltered,
                    `No domestic transfer inquiries in "${dtFilter}".`,
                    (item) => ({
                      subtitle: `(${item.fromCity} → ${item.toCity})`,
                      amount: item.amountInr > 0 ? formatINR(item.amountInr) : '',
                      extra: item.weightKg ? formatWeightKg(item.weightKg) : '',
                    }),
                    (item, rowUnread) => {
                      setSelectedDtId(item.id);
                      if (rowUnread > 0 && onMarkDomesticRead) onMarkDomesticRead(item.id);
                    }
                  )}
                </div>
              );
            }

            const item = selectedDt;
            const dtKey = `dt-${item.id}`;
            const dtReply = replyDrafts[dtKey] || { charges: item.charges || '', note: item.adminNote || '' };
            const dtTok = getTokenDraft(dtKey, item, false);
            const { preToken: dtPreConvo, postToken: dtPostConvo } = splitConversationStages(item.conversation);

            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedDtId(null)}
                      className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-navy-900 font-bold text-xs border border-slate-300 shadow-sm transition"
                    >
                      ← Back
                    </button>
                    <h2 className="text-lg sm:text-xl font-bold text-navy-900 uppercase">
                      {item.id} • {item.clientName} ({item.fromCity} → {item.toCity})
                    </h2>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 text-xs font-bold">
                    {item.status}
                  </span>
                </div>

                <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm space-y-3 text-xs">
                  <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2.5">
                    <div>
                      <span className="font-mono font-bold px-2.5 py-0.5 rounded-lg bg-navy-900 text-gold-300">
                        {item.id}
                      </span>
                      <strong className="text-sm text-navy-900 ml-1.5">{item.clientName}:</strong>{' '}
                      <span className="font-bold text-navy-800">
                        {item.fromCity} → {item.toCity}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {item.amountInr > 0 && (
                        <span className="px-3 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                          Amount: {formatINR(item.amountInr)}
                        </span>
                      )}
                      {item.weightKg && (
                        <span className="px-3 py-0.5 rounded-lg bg-amber-50 text-amber-900 font-bold border border-amber-200">
                          Weight: {formatWeightKg(item.weightKg)}
                        </span>
                      )}
                      <span className="px-3 py-0.5 rounded-full bg-navy-900 text-gold-300 font-bold">
                        {item.status}
                      </span>
                    </div>
                  </div>

                      {(item.adminNote || item.charges) && (
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-navy-900">
                              📢 Admin Notice {item.charges && <span className="text-emerald-700">• {item.charges}</span>}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setPanelMinimized(`notice-${dtKey}`, true)}
                                className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${
                                  minimizedPanels[`notice-${dtKey}`]
                                    ? 'bg-navy-900 text-gold-300 border-navy-900'
                                    : 'bg-slate-100 text-slate-700 border-slate-300'
                                }`}
                              >
                                — Minimize
                              </button>
                              <button
                                type="button"
                                onClick={() => setPanelMinimized(`notice-${dtKey}`, false)}
                                className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${
                                  !minimizedPanels[`notice-${dtKey}`]
                                    ? 'bg-navy-900 text-gold-300 border-navy-900'
                                    : 'bg-amber-50 text-navy-900 border-amber-300'
                                }`}
                              >
                                ⤢ Maximize
                              </button>
                            </div>
                          </div>
                          {!minimizedPanels[`notice-${dtKey}`] && (() => {
                            const dtChargeCalc = getChargesTotalBreakdown(item.charges, item.amountInr, item.weightKg);
                            return (
                            <div className="space-y-1.5 text-slate-700">
                              <div>
                                <strong>Charges:</strong> {item.charges || '—'} • <strong>Note:</strong> {item.adminNote || '—'}
                              </div>
                              {dtChargeCalc && (
                                <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950 font-bold text-[11px]">
                                  💰 {formatINR(dtChargeCalc.realAmount)} (Transfer Amount) +{' '}
                                  {formatINR(dtChargeCalc.chargesAmount)} (Service Charge) ={' '}
                                  <strong className="text-navy-900">{formatINR(dtChargeCalc.totalAmount)} Total Payable</strong>
                                </div>
                              )}
                            </div>
                            );
                          })()}
                        </div>
                      )}

                      {dtPreConvo.length > 0 && (
                        <OrderChatBox
                          title="💬 Conversation"
                          messages={dtPreConvo}
                          placeholder="Reply to client in conversation..."
                          buttonLabel="💬 Send"
                          minimized={Boolean(minimizedPanels[`convo-${dtKey}`])}
                          onMinimize={() => setPanelMinimized(`convo-${dtKey}`, true)}
                          onMaximize={() => setPanelMinimized(`convo-${dtKey}`, false)}
                          onSend={(txt) => onChatDomesticTransfer(item.id, txt)}
                        />
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                        <div>
                          <label className="block font-bold text-navy-900 mb-1">Charges (INR)</label>
                          <input
                            value={dtReply.charges}
                            onChange={(e) =>
                              setReplyDrafts((p) => ({ ...p, [dtKey]: { ...dtReply, charges: e.target.value } }))
                            }
                            placeholder="e.g., ₹1,250"
                            className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl focus:outline-none focus:border-gold-500 focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-navy-900 mb-1">Note from Admin</label>
                          <input
                            value={dtReply.note}
                            onChange={(e) =>
                              setReplyDrafts((p) => ({ ...p, [dtKey]: { ...dtReply, note: e.target.value } }))
                            }
                            placeholder="Pickup / delivery note..."
                            className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl focus:outline-none focus:border-gold-500 focus:bg-white"
                          />
                        </div>
                        <button
                          onClick={async () => {
                            const ok = await onReplyDomesticTransfer(item.id, {
                              charges: dtReply.charges,
                              admin_note: dtReply.note,
                            });
                            if (ok && !item.originToken) {
                              setTokenIssueDrafts((prev) => {
                                if (!prev[dtKey]) return prev;
                                const updatedItem = { ...item, charges: dtReply.charges };
                                return {
                                  ...prev,
                                  [dtKey]: { ...prev[dtKey], amount: getComputedOrderTokenAmount(updatedItem, false) },
                                };
                              });
                            }
                          }}
                          className="px-4 py-2 rounded-xl gold-gradient text-navy-950 font-extrabold shadow-sm hover:opacity-95"
                        >
                          Send Quote Reply
                        </button>
                      </div>

                      {item.clientAgreed && (
                        <>
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                            {item.originToken && !editingOriginTokenIds[dtKey] ? (
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                                      ✔ SENT TO CLIENT
                                    </span>
                                    <span className="font-bold text-navy-900">{item.fromCity} Token</span>
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    <button
                                      onClick={() =>
                                        onOpenTokenModal({
                                          title: `${item.fromCity} Origin Token (${item.id})`,
                                          token: item.originToken,
                                        })
                                      }
                                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold"
                                    >
                                      👁️ View
                                    </button>
                                    <button
                                      onClick={() => setEditingOriginTokenIds((p) => ({ ...p, [dtKey]: true }))}
                                      className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 font-bold"
                                    >
                                      ✏️ Edit
                                    </button>
                                  </div>
                                </div>
                                <div className="bg-white p-2.5 rounded-xl border border-slate-200 font-mono text-[11px] space-y-0.5 leading-relaxed text-slate-900">
                                  <div>1. Denomination: {item.originToken.denomination || '-'}</div>
                                  <div>2. Serial: {item.originToken.serial || '-'}</div>
                                  <div>3. Name: {item.originToken.name || '-'}</div>
                                  <div>4. Mobile number: {item.originToken.mobile || '-'}</div>
                                  <div>5. City: {item.originToken.city || '-'}</div>
                                  <div>6. Amount: {item.originToken.amount || '-'}</div>
                                  <div>7. Remark: {item.originToken.remark || '-'}</div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    onClick={() =>
                                      copyTextToClipboard(
                                        format7FieldTokenText(item.originToken),
                                        `${item.fromCity} Token`,
                                        showToast
                                      )
                                    }
                                    className="flex-1 py-1.5 px-3 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
                                  >
                                    📋 Copy Token
                                  </button>
                                  <button
                                    onClick={() =>
                                      shareTokenTextViaWhatsApp(
                                        format7FieldTokenText(item.originToken),
                                        `${item.fromCity} Token (${item.id})`,
                                        showToast
                                      )
                                    }
                                    className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                                  >
                                    📲 Send Token to WhatsApp
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="flex justify-between items-center">
                                  <span className="font-bold text-navy-900">
                                    Issue {item.fromCity} Payment Token (7 Vertical Fields)
                                  </span>
                                  <button
                                    onClick={() => prefillFromOpenPool(dtKey, item, false)}
                                    className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
                                  >
                                    Pre-fill from Open Token Pool
                                  </button>
                                </div>
                                {(() => {
                                  const dtTokCalc = getChargesTotalBreakdown(item.charges, item.amountInr, item.weightKg);
                                  if (!dtTokCalc) return null;
                                  return (
                                    <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-950 font-bold text-[11px]">
                                      💰 Token Amount includes Service Charge: {formatINR(dtTokCalc.realAmount)} +{' '}
                                      {formatINR(dtTokCalc.chargesAmount)} ={' '}
                                      <strong className="text-navy-900">{formatINR(dtTokCalc.totalAmount)}</strong>
                                    </div>
                                  );
                                })()}
                                <div className="space-y-1.5 max-w-md">
                                  <input
                                    value={dtTok.denomination}
                                    onChange={(e) => setTokenField(dtKey, item, false, 'denomination', e.target.value)}
                                    placeholder="1. Denomination (e.g., ₹10 Note)"
                                    className="w-full px-3 py-1.5 border rounded-lg bg-white"
                                  />
                                  <input
                                    value={dtTok.serial}
                                    onChange={(e) => setTokenField(dtKey, item, false, 'serial', e.target.value)}
                                    placeholder="2. Serial Number"
                                    className="w-full px-3 py-1.5 border rounded-lg bg-white font-mono"
                                  />
                                  <input
                                    value={dtTok.name}
                                    onChange={(e) => setTokenField(dtKey, item, false, 'name', e.target.value)}
                                    placeholder="3. Name"
                                    className="w-full px-3 py-1.5 border rounded-lg bg-white"
                                  />
                                  <input
                                    value={dtTok.mobile}
                                    onChange={(e) => setTokenField(dtKey, item, false, 'mobile', e.target.value)}
                                    placeholder="4. Mobile Number"
                                    className="w-full px-3 py-1.5 border rounded-lg bg-white"
                                  />
                                  <input
                                    value={dtTok.city}
                                    onChange={(e) => setTokenField(dtKey, item, false, 'city', e.target.value)}
                                    placeholder="5. City"
                                    className="w-full px-3 py-1.5 border rounded-lg bg-white"
                                  />
                                  <input
                                    value={dtTok.amount}
                                    onChange={(e) => setTokenField(dtKey, item, false, 'amount', e.target.value)}
                                    placeholder="6. Amount"
                                    className="w-full px-3 py-1.5 border rounded-lg bg-white"
                                  />
                                  <input
                                    value={dtTok.remark}
                                    onChange={(e) => setTokenField(dtKey, item, false, 'remark', e.target.value)}
                                    placeholder="7. Remark"
                                    className="w-full px-3 py-1.5 border rounded-lg bg-white"
                                  />
                                  <div className="space-y-1.5 pt-1">
                                    <div className="grid grid-cols-3 gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenTokenModal({
                                            title: `${item.fromCity} Origin Token (${item.id})`,
                                            token: dtTok,
                                          })
                                        }
                                        className="py-1.5 px-2 rounded-lg bg-white border border-slate-300 text-navy-900 font-bold text-[11px]"
                                      >
                                        👁️ View
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setOriginSavedIds((p) => ({ ...p, [dtKey]: false }))}
                                        className="py-1.5 px-2 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 font-bold text-[11px]"
                                      >
                                        ✏️ Edit
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOriginSavedIds((p) => ({ ...p, [dtKey]: true }));
                                          showToast('💾 Token saved! Click "Send to Client" below.', 'success');
                                        }}
                                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] border ${
                                          originSavedIds[dtKey]
                                            ? 'bg-emerald-600 text-white border-emerald-700'
                                            : 'bg-blue-600 hover:bg-blue-700 text-white border-blue-700'
                                        }`}
                                      >
                                        {originSavedIds[dtKey] ? '✔ Saved' : '💾 Save'}
                                      </button>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const ok = await onIssueDomesticToken(item.id, dtTok);
                                        if (ok) {
                                          setEditingOriginTokenIds((p) => ({ ...p, [dtKey]: false }));
                                          setOriginSavedIds((p) => ({ ...p, [dtKey]: false }));
                                        }
                                      }}
                                      className="w-full py-2 rounded-xl gold-gradient text-navy-950 font-extrabold text-xs shadow"
                                    >
                                      📤 Send to Client
                                    </button>
                                  </div>
                                </div>
                              </>
                            )}
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2">
                              <div className="font-bold text-navy-900">Client Paid {item.fromCity} Token Image:</div>
                              {item.paymentReceiptUploaded ? (
                                <>
                                  <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded-lg border">
                                    <span className="font-mono truncate">✔ {item.paymentReceiptFileName}</span>
                                    <div className="flex flex-wrap gap-1">
                                      <button
                                        onClick={() =>
                                          onOpenPhotoModal({
                                            title: `Client Paid ${item.fromCity} Token (${item.id})`,
                                            subtitle: `Uploaded by ${item.clientName}`,
                                            location: getAdminOrderLocation(item),
                                            fileName: item.paymentReceiptFileName,
                                            previewUrl: item.paymentReceiptPreviewUrl,
                                          })
                                        }
                                        className="px-2 py-1 rounded bg-navy-900 text-gold-300 font-bold"
                                      >
                                        🔍 View
                                      </button>
                                      <button
                                        onClick={() =>
                                          downloadTokenOrProofImage(
                                            item.paymentReceiptFileName || `Paid_${item.id}.png`,
                                            item.paymentReceiptPreviewUrl,
                                            `Client Paid ${item.fromCity} Token (${item.id})`,
                                            `Uploaded by ${item.clientName}`,
                                            showToast
                                          )
                                        }
                                        className="px-2 py-1 rounded gold-gradient text-navy-950 font-bold"
                                      >
                                        ⬇️ Download
                                      </button>
                                      <button
                                        onClick={() =>
                                          shareTokenOrProofViaWhatsApp(
                                            `Client Paid ${item.fromCity} Token (${item.id})`,
                                            `Uploaded by ${item.clientName}`,
                                            item.paymentReceiptFileName || `Paid_${item.id}.png`,
                                            item.paymentReceiptPreviewUrl,
                                            showToast,
                                            getAdminOrderLocation(item)
                                          )
                                        }
                                        className="px-2 py-1 rounded bg-emerald-600 text-white font-bold"
                                      >
                                        📲 Share via WhatsApp
                                      </button>
                                    </div>
                                  </div>
                                  {!item.paymentConfirmedByAdmin ? (
                                    <button
                                      onClick={() => onConfirmDomesticReceipt(item.id)}
                                      className="w-full py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                                    >
                                      ✔ Verify Token &amp; Confirm Payment ({item.fromCity})
                                    </button>
                                  ) : (
                                    <div className="text-emerald-800 font-bold">✔ Payment Confirmed by Admin</div>
                                  )}
                                </>
                              ) : (
                                <div className="text-slate-500">⏳ Awaiting client paid token image...</div>
                              )}
                            </div>

                            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                              <div className="font-bold text-navy-900">Client {item.toCity} Receiver Token:</div>
                              {item.destinationToken ? (
                                renderClientReceivingTokenVerticalBox({
                                  draftKey: dtKey,
                                  item,
                                  tokenTitle: `${item.toCity} Receiver Token (${item.id})`,
                                  tokenLabel: `${item.toCity} Receiver Token`,
                                  photoLabel: `Uploaded Token Image (${item.id})`,
                                  imageKey: `dt-complete-${item.id}`,
                                  onUpdateDestToken: onUpdateDomesticDestToken,
                                })
                              ) : (
                                <div className="text-slate-500">
                                  ⏳ Client has not submitted {item.toCity} receiver token yet.
                                </div>
                              )}
                            </div>
                          </div>

                          {item.originToken && (
                            <OrderChatBox
                              title="💬 Post-Token Chat with Client"
                              messages={dtPostConvo}
                              placeholder="Reply directly to client about generated tokens..."
                              buttonLabel="Send to Client"
                              minimized={Boolean(minimizedPanels[`posttoken-${dtKey}`])}
                              onMinimize={() => setPanelMinimized(`posttoken-${dtKey}`, true)}
                              onMaximize={() => setPanelMinimized(`posttoken-${dtKey}`, false)}
                              onSend={(txt) => onChatDomesticTransfer(item.id, txt, 'post_token')}
                            />
                          )}

                          {item.paymentReceiptUploaded && item.paymentConfirmedByAdmin && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {item.status !== 'Completed' ? (
                                // The token image is uploaded beneath the
                                // receiver token card above; this only sends
                                // it. Without a receiver token there is no
                                // block above, so upload and send sit here.
                                (item.destinationToken ? renderSendCompleteButton : renderDeliveryUpload)({
                                  key: `dt-complete-${item.id}`,
                                  label: `Uploaded Token Image (${item.id})`,
                                  sendLabel: '📤 SEND TOKEN IMAGE TO CLIENT AND MAKE THIS TRANSACTION COMPLETE',
                                  waitingLabel:
                                    'Upload the token image beneath the receiver token card above first.',
                                  onSend: async (file) => {
                                    const res = await onCompleteDomesticTransfer(item.id, file);
                                    if (res) {
                                      // 4.5: close the open transfer and go
                                      // back to the admin home screen.
                                      resetSelectedRowViews();
                                      setActiveModule('home');
                                    }
                                    return res;
                                  },
                                })
                              ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-emerald-700 font-bold">
                                    🎉 Delivery Completed ({item.deliveryScreenshotFileName || 'Proof Uploaded'})
                                  </span>
                                  <button
                                    onClick={() =>
                                      onOpenPhotoModal({
                                        title: `Admin Delivery Screenshot (${item.id})`,
                                        subtitle: `${item.fromCity} → ${item.toCity}`,
                                        location: getAdminOrderLocation(item),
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
                                      shareTokenOrProofViaWhatsApp(
                                        `Admin Delivery Screenshot (${item.id})`,
                                        `${item.fromCity} → ${item.toCity}`,
                                        item.deliveryScreenshotFileName || `delivery_proof_${item.id}.png`,
                                        item.deliveryScreenshotPreviewUrl,
                                        showToast,
                                        getAdminOrderLocation(item)
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                                  >
                                    📲 Share via WhatsApp
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      )}

                      {item.status !== 'Completed' && item.status !== 'Cancelled' && (
                        <div className="pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => onCancelDomesticTransfer?.(item.id)}
                            className="px-3.5 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-xs"
                          >
                            ✖ Decline / Cancel Transfer
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

          {/* 4. USDT SALE */}
          {activeModule === 'usdt-sale' && (() => {
            const filters = ['Pending Sale', 'Unsettled Sale', 'Completed Sale', 'All'];
            const filteredOrders =
              usdtSaleFilter === 'All' ? usdtBuyOrders : usdtBuyOrders.filter((o) => o.status === usdtSaleFilter);
            const selectedOrd = selectedUsdtSaleId ? usdtBuyOrders.find((o) => o.id === selectedUsdtSaleId) : null;

            if (!selectedOrd) {
              return (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold text-navy-900 uppercase">4. USDT SALE (Client USDT BUY Orders)</h2>
                  {renderFilterTabs(filters, usdtSaleFilter, setUsdtSaleFilter, (tab) =>
                    tab === 'Pending Sale' || tab === 'Unsettled Sale'
                      ? sumUnread(usdtBuyOrders.filter((o) => o.status === tab))
                      : 0
                  )}
                  {renderCompactRowList(
                    filteredOrders,
                    `No USDT Sale orders in "${usdtSaleFilter}".`,
                    (ord) => ({
                      subtitle: `${ord.productName} (${Number(ord.quantity).toLocaleString('en-IN')})`,
                      amount: formatINR(ord.totalAmount),
                    }),
                    (ord, rowUnread) => {
                      setSelectedUsdtSaleId(ord.id);
                      if (rowUnread > 0 && onMarkBuyRead) onMarkBuyRead(ord.id);
                    }
                  )}
                </div>
              );
            }

            const ord = selectedOrd;
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedUsdtSaleId(null)}
                      className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-navy-900 font-bold text-xs border border-slate-300 shadow-sm transition"
                    >
                      ← Back
                    </button>
                    <h2 className="text-lg sm:text-xl font-bold text-navy-900 uppercase">
                      {ord.id} • {ord.clientName} ({ord.productName})
                    </h2>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 text-xs font-bold">
                    {ord.status}
                  </span>
                </div>
                <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm space-y-2.5 text-xs">
                  <div className="flex flex-wrap justify-between items-center gap-2 border-b pb-2">
                    <div>
                      <span className="font-mono font-bold px-2 py-0.5 rounded bg-navy-900 text-gold-300">
                        {ord.id}
                      </span>
                      <strong className="text-sm text-navy-900 ml-1">{ord.clientName}</strong> —{' '}
                      <span>
                        {ord.productName} ({Number(ord.quantity).toLocaleString('en-IN')})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-emerald-700 text-sm">{formatINR(ord.totalAmount)}</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-100 font-bold">{ord.status}</span>
                    </div>
                    <TxTimestamps item={ord} className="basis-full" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
                      <strong>Issued Token:</strong>
                      <div className="font-mono whitespace-pre-line text-slate-800 leading-relaxed">
                        {getVerticalTokenText(ord)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>Client Paid Token Receipt:</strong>
                      {ord.paymentReceiptUploaded ? (
                        <>
                          <span className="text-emerald-700 font-bold">
                            ✔ Uploaded ({ord.paymentReceiptFileName || 'receipt.jpg'})
                          </span>
                          <button
                            onClick={() =>
                              onOpenPhotoModal({
                                title: `Client Paid Token Receipt (${ord.id})`,
                                subtitle: `Uploaded by ${ord.clientName}`,
                                location: getAdminOrderLocation(ord),
                                fileName: ord.paymentReceiptFileName || 'receipt.jpg',
                                previewUrl: ord.paymentReceiptPreviewUrl,
                              })
                            }
                            className="px-2.5 py-0.5 rounded bg-navy-900 text-gold-300 font-bold text-[11px]"
                          >
                            🔍 View
                          </button>
                          <button
                            onClick={() =>
                              downloadTokenOrProofImage(
                                ord.paymentReceiptFileName || `Receipt_${ord.id}.png`,
                                ord.paymentReceiptPreviewUrl,
                                `Client Paid Token (${ord.id})`,
                                `Uploaded by ${ord.clientName}`,
                                showToast
                              )
                            }
                            className="px-2.5 py-0.5 rounded gold-gradient text-navy-950 font-bold text-[11px]"
                          >
                            ⬇️ Download
                          </button>
                          <button
                            onClick={() =>
                              shareTokenOrProofViaWhatsApp(
                                `Client Paid Token (${ord.id})`,
                                `Uploaded by ${ord.clientName}`,
                                ord.paymentReceiptFileName || `Receipt_${ord.id}.png`,
                                ord.paymentReceiptPreviewUrl,
                                showToast,
                                getAdminOrderLocation(ord)
                              )
                            }
                            className="px-2.5 py-0.5 rounded bg-emerald-600 text-white font-bold text-[11px]"
                          >
                            📲 Share via WhatsApp
                          </button>
                        </>
                      ) : (
                        <span className="text-slate-500">⏳ Awaiting client upload</span>
                      )}
                    </div>
                    <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <strong>Client QR Scanner &amp; Wallet:</strong>{' '}
                          {ord.scannerUploaded ? (
                            <>
                              ✅ Verified (<code className="font-mono font-bold text-navy-900">{ord.enteredWalletAddress}</code>)
                            </>
                          ) : (
                            <span className="text-slate-500">⏳ Awaiting Client Scanner</span>
                          )}
                        </div>
                        {ord.scannerUploaded && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              onClick={() =>
                                onOpenPhotoModal({
                                  title: `Client USDT QR Scanner (${ord.id})`,
                                  subtitle: `Wallet: ${ord.enteredWalletAddress}`,
                                  location: getAdminOrderLocation(ord),
                                  fileName: ord.scannerFileName || 'wallet_qr.png',
                                  previewUrl: ord.scannerPreviewUrl,
                                  rawWalletAddress: ord.enteredWalletAddress,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
                            >
                              🔍 View QR Scanner
                            </button>
                            <button
                              onClick={() =>
                                copyTextToClipboard(ord.enteredWalletAddress, 'Wallet Address', showToast)
                              }
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-navy-900 font-bold text-[11px]"
                            >
                              📋 Copy Address
                            </button>
                            <button
                              onClick={() =>
                                shareScannerAndWalletViaWhatsApp({
                                  fileName: ord.scannerFileName || 'usdt_qr_scanner.png',
                                  previewUrl: ord.scannerPreviewUrl,
                                  walletAddress: ord.enteredWalletAddress,
                                  showToast,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px]"
                            >
                              📲 Share QR &amp; Address on WhatsApp
                            </button>
                          </div>
                        )}
                      </div>
                      {ord.scannerUploaded && ord.scannerPreviewUrl && (
                        <div className="flex items-center gap-3 pt-1">
                          <img
                            src={ord.scannerPreviewUrl}
                            alt="Client Wallet QR Scanner"
                            onClick={() =>
                              onOpenPhotoModal({
                                title: `Client USDT QR Scanner (${ord.id})`,
                                subtitle: `Wallet: ${ord.enteredWalletAddress}`,
                                location: getAdminOrderLocation(ord),
                                fileName: ord.scannerFileName || 'wallet_qr.png',
                                previewUrl: ord.scannerPreviewUrl,
                                rawWalletAddress: ord.enteredWalletAddress,
                              })
                            }
                            className="w-16 h-16 rounded-xl object-cover border-2 border-emerald-500 bg-white cursor-pointer shadow-sm"
                          />
                          <div className="text-[11px] text-slate-700">
                            <div className="font-semibold text-navy-900">Scanner File: {ord.scannerFileName}</div>
                            <div>Click thumbnail to enlarge or share directly to WhatsApp.</div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {ord.status !== 'Completed Sale' && ord.status !== 'Cancelled' ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {!ord.paymentConfirmedByAdmin && (
                        <button
                          onClick={() => onConfirmBuyPayment(ord.id)}
                          className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs"
                        >
                          ✔ Verify Token &amp; Confirm Payment (Unlock Client Scanner)
                        </button>
                      )}
                      <button
                        onClick={() => onCancelBuyOrder(ord.id)}
                        className="px-3.5 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-xs"
                      >
                        ✖ Cancel Order (Return Token ★)
                      </button>
                      {renderDeliveryUpload({
                        key: `usdt-delivery-${ord.id}`,
                        label: `Delivery Screenshot (${ord.id})`,
                        sendLabel: '📤 SEND TO CLIENT AND MOVE TO COMPLETED PURCHASE SECTION',
                        onSend: async (file) => {
                          const res = await onCompleteBuyOrder(ord.id, file);
                          if (res) {
                            // The AED path already did this; USDT did not,
                            // so the admin was left on a record that had
                            // moved out of the section, with no way back
                            // except scrolling up to Back.
                            resetSelectedRowViews();
                            setActiveModule('home');
                            onRefreshNow?.();
                          }
                          return res;
                        },
                      })}
                    </div>
                  ) : ord.status === 'Completed Sale' ? (
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-emerald-700 font-bold">
                        🎉 Delivery Proof Uploaded ({ord.deliveryScreenshotFileName || 'Proof Attached'})
                      </span>
                      <button
                        onClick={() =>
                          onOpenPhotoModal({
                            title: `Admin Delivery Screenshot (${ord.id})`,
                            subtitle: `Goods Delivered to ${ord.enteredWalletAddress}`,
                            location: getAdminOrderLocation(ord),
                            fileName: ord.deliveryScreenshotFileName || `delivery_proof_${ord.id}.png`,
                            previewUrl: ord.deliveryScreenshotPreviewUrl,
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-navy-900 text-gold-300 font-bold text-[11px]"
                      >
                        🔍 View Screenshot
                      </button>
                    </div>
                  ) : null}

                  <OrderChatBox
                    title="💬 Chat with Client (Order Support)"
                    messages={ord.aedConversation || []}
                    placeholder="Reply to client's token question..."
                    buttonLabel="Send to Client"
                    minimized={Boolean(minimizedPanels[`usdt-chat-${ord.id}`])}
                    onMinimize={() => setPanelMinimized(`usdt-chat-${ord.id}`, true)}
                    onMaximize={() => setPanelMinimized(`usdt-chat-${ord.id}`, false)}
                    onSend={(txt) =>
                      onReplyBuyOrder(ord.id, { charges: '', admin_note: txt, quick_ask_city: false })
                    }
                  />
                </div>
              </div>
            );
          })()}

          {/* 5. USDT PURCHASE */}
          {activeModule === 'usdt-purchase' && (() => {
            const sellBuckets = {
              'Pending Purchase': (s) => s.status === 'Pending Purchase' && !s.paymentReceiptUploaded,
              'Unsettled Purchase': (s) => s.status === 'Pending Purchase' && s.paymentReceiptUploaded,
              'Completed Purchase': (s) => s.status === 'Completed Purchase',
              All: () => true,
            };
            const filtered = usdtSellOrders.filter(sellBuckets[usdtPurchaseFilter] || sellBuckets.All);
            const selectedItem = selectedUsdtPurchaseId
              ? usdtSellOrders.find((s) => s.id === selectedUsdtPurchaseId)
              : null;

            if (!selectedItem) {
              return (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold text-navy-900 uppercase">
                    5. USDT PURCHASE (Client USDT SELL Orders)
                  </h2>
                  {renderFilterTabs(
                    ['Pending Purchase', 'Unsettled Purchase', 'Completed Purchase', 'All'],
                    usdtPurchaseFilter,
                    setUsdtPurchaseFilter,
                    (tab) =>
                      tab === 'Pending Purchase' || tab === 'Unsettled Purchase'
                        ? sumUnread(usdtSellOrders.filter(sellBuckets[tab]))
                        : 0
                  )}
                  {renderCompactRowList(
                    filtered,
                    `No USDT Purchase orders in "${usdtPurchaseFilter}".`,
                    (item) => ({
                      subtitle: item.type,
                      amount: formatINR(item.totalInr),
                    }),
                    (item, rowUnread) => {
                      setSelectedUsdtPurchaseId(item.id);
                      if (rowUnread > 0 && onMarkSellRead) onMarkSellRead(item.id);
                    }
                  )}
                </div>
              );
            }

            const item = selectedItem;
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedUsdtPurchaseId(null)}
                      className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-navy-900 font-bold text-xs border border-slate-300 shadow-sm transition"
                    >
                      ← Back
                    </button>
                    <h2 className="text-lg sm:text-xl font-bold text-navy-900 uppercase">
                      {item.id} • {item.clientName} ({item.type})
                    </h2>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 text-xs font-bold">
                    {item.status}
                  </span>
                </div>
                <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm space-y-3 text-xs">
                  <div className="flex justify-between items-center border-b pb-2">
                    <div>
                      <span className="font-mono font-bold px-2 py-0.5 rounded bg-navy-900 text-gold-300">
                        {item.id}
                      </span>{' '}
                      <strong className="ml-1">{item.clientName}</strong> — <span>{item.type}</span>
                    </div>
                    <span className="font-bold text-emerald-700">{formatINR(item.totalInr)}</span>
                  </div>
                  {renderSellPayoutDestination(item)}
                  {renderAdminAedTwoWayTokenSection('sell', item)}
                </div>
              </div>
            );
          })()}

          {/* 6. AED SALE */}
          {activeModule === 'aed-sale' && (() => {
            const filters = ['Pending Sale', 'Unsettled Sale', 'Completed Sale', 'All'];
            const filtered =
              aedSaleFilter === 'All' ? aedBuyOrders : aedBuyOrders.filter((o) => o.status === aedSaleFilter);
            const selectedOrd = selectedAedSaleId ? aedBuyOrders.find((o) => o.id === selectedAedSaleId) : null;

            if (!selectedOrd) {
              return (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold text-navy-900 uppercase">
                    6. AED SALE (Client AED BUY Orders — Ex-Delhi &amp; Two-Way Token)
                  </h2>
                  {renderFilterTabs(filters, aedSaleFilter, setAedSaleFilter, (tab) =>
                    tab === 'Pending Sale' || tab === 'Unsettled Sale'
                      ? sumUnread(aedBuyOrders.filter((o) => o.status === tab))
                      : 0
                  )}
                  {renderCompactRowList(
                    filtered,
                    `No AED Sale orders in "${aedSaleFilter}".`,
                    (ord) => ({
                      subtitle: `${ord.productName} (${Number(ord.quantity).toLocaleString('en-IN')} AED)`,
                      amount: formatINR(ord.totalAmount),
                    }),
                    (ord, rowUnread) => {
                      setSelectedAedSaleId(ord.id);
                      if (rowUnread > 0 && onMarkBuyRead) onMarkBuyRead(ord.id);
                    }
                  )}
                </div>
              );
            }

            const ord = selectedOrd;
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedAedSaleId(null)}
                      className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-navy-900 font-bold text-xs border border-slate-300 shadow-sm transition"
                    >
                      ← Back
                    </button>
                    <h2 className="text-lg sm:text-xl font-bold text-navy-900 uppercase">
                      {ord.id} • {ord.clientName} ({ord.productName})
                    </h2>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 text-xs font-bold">
                    {ord.status}
                  </span>
                </div>
                <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm space-y-2.5 text-xs">
                  <div className="flex flex-wrap justify-between items-center gap-2 border-b pb-2">
                    <div>
                      <span className="font-mono font-bold px-2 py-0.5 rounded bg-navy-900 text-gold-300">
                        {ord.id}
                      </span>
                      <strong className="text-sm text-navy-900 ml-1">{ord.clientName}</strong> —{' '}
                      <span>
                        {ord.productName} ({Number(ord.quantity).toLocaleString('en-IN')} AED)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-emerald-700 text-sm">{formatINR(ord.totalAmount)}</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-100 font-bold">{ord.status}</span>
                    </div>
                  </div>
                  {renderAdminAedTwoWayTokenSection('buy', ord)}
                </div>
              </div>
            );
          })()}

          {/* 7. AED PURCHASE */}
          {activeModule === 'aed-purchase' && (() => {
            const sellBuckets = {
              'Pending Purchase': (s) => s.status === 'Pending Purchase' && !s.paymentReceiptUploaded,
              'Unsettled Purchase': (s) => s.status === 'Pending Purchase' && s.paymentReceiptUploaded,
              'Completed Purchase': (s) => s.status === 'Completed Purchase',
              All: () => true,
            };
            const filtered = aedSellOrders.filter(sellBuckets[aedPurchaseFilter] || sellBuckets.All);
            const selectedItem = selectedAedPurchaseId
              ? aedSellOrders.find((s) => s.id === selectedAedPurchaseId)
              : null;

            if (!selectedItem) {
              return (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold text-navy-900 uppercase">7. AED PURCHASE (Client AED SELL Orders)</h2>
                  {renderFilterTabs(
                    ['Pending Purchase', 'Unsettled Purchase', 'Completed Purchase', 'All'],
                    aedPurchaseFilter,
                    setAedPurchaseFilter,
                    (tab) =>
                      tab === 'Pending Purchase' || tab === 'Unsettled Purchase'
                        ? sumUnread(aedSellOrders.filter(sellBuckets[tab]))
                        : 0
                  )}
                  {renderCompactRowList(
                    filtered,
                    `No AED Purchase orders in "${aedPurchaseFilter}".`,
                    (item) => ({
                      subtitle: item.type,
                      amount: formatINR(item.totalInr),
                    }),
                    (item, rowUnread) => {
                      setSelectedAedPurchaseId(item.id);
                      if (rowUnread > 0 && onMarkSellRead) onMarkSellRead(item.id);
                    }
                  )}
                </div>
              );
            }

            const item = selectedItem;
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedAedPurchaseId(null)}
                      className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-navy-900 font-bold text-xs border border-slate-300 shadow-sm transition"
                    >
                      ← Back
                    </button>
                    <h2 className="text-lg sm:text-xl font-bold text-navy-900 uppercase">
                      {item.id} • {item.clientName} ({item.type})
                    </h2>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 text-xs font-bold">
                    {item.status}
                  </span>
                </div>
                <div className="bg-white rounded-2xl border border-gold-500/40 p-4 shadow-sm space-y-3 text-xs">
                  <div className="flex justify-between items-center border-b pb-2">
                    <div>
                      <span className="font-mono font-bold px-2 py-0.5 rounded bg-navy-900 text-gold-300">
                        {item.id}
                      </span>
                      <strong className="text-sm text-navy-900 ml-1.5">{item.clientName}</strong> —{' '}
                      <span>{item.type}</span>
                    </div>
                    <span className="font-bold text-emerald-700 text-sm">{formatINR(item.totalInr)}</span>
                  </div>
                  {renderSellPayoutDestination(item)}
                  {renderAdminAedTwoWayTokenSection('sell', item)}
                </div>
              </div>
            );
          })()}

          {/* 8. ADD NEW CLIENT (INCLUDES 4-DIGIT PIN) */}
          {activeModule === 'add-client' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-3 text-xs">
                <h2 className="text-lg font-bold text-navy-900 border-b pb-2 uppercase">8. ADD NEW CLIENT</h2>
                <div>
                  <label className="block font-semibold mb-1">Username</label>
                  <input
                    value={ncUsername}
                    onChange={(e) => setNcUsername(e.target.value)}
                    placeholder="e.g., Govind Narayan"
                    className="w-full px-3 py-2 border rounded-xl"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">Password</label>
                    <div className="relative">
                      <input
                        type={ncShowPass ? 'text' : 'password'}
                        value={ncPassword}
                        onChange={(e) => setNcPassword(e.target.value)}
                        className="w-full pl-3 pr-10 py-2 border rounded-xl"
                      />
                      <button
                        type="button"
                        onClick={() => setNcShowPass((v) => !v)}
                        title={ncShowPass ? 'Hide password' : 'Show password'}
                        aria-label={ncShowPass ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 right-0 px-3 flex items-center text-base leading-none"
                      >
                        {ncShowPass ? '\uD83D\uDE48' : '\uD83D\uDC41\uFE0F'}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Confirm Password</label>
                    <div className="relative">
                      <input
                        type={ncShowPass ? 'text' : 'password'}
                        value={ncConfirm}
                        onChange={(e) => setNcConfirm(e.target.value)}
                        className={`w-full pl-3 pr-10 py-2 border rounded-xl ${
                          ncConfirm && ncPassword !== ncConfirm
                            ? 'border-red-500 bg-red-50'
                            : ncConfirm && ncPassword === ncConfirm
                            ? 'border-emerald-500 bg-emerald-50'
                            : ''
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setNcShowPass((v) => !v)}
                        title={ncShowPass ? 'Hide password' : 'Show password'}
                        aria-label={ncShowPass ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 right-0 px-3 flex items-center text-base leading-none"
                      >
                        {ncShowPass ? '\uD83D\uDE48' : '\uD83D\uDC41\uFE0F'}
                      </button>
                    </div>
                    {ncConfirm && ncPassword !== ncConfirm && (
                      <p className="mt-1 text-[11px] font-semibold text-red-600">Passwords do not match.</p>
                    )}
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">
                    4-Digit Number PIN <span className="text-amber-700">(Required for First Login)</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={ncPin}
                    onChange={(e) => setNcPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="Enter 4-digit PIN (e.g., 4589)"
                    className="w-full px-3 py-2 border rounded-xl font-mono tracking-widest"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">Email</label>
                    <input
                      value={ncEmail}
                      onChange={(e) => setNcEmail(e.target.value)}
                      placeholder="govind@trustmail.in"
                      className="w-full px-3 py-2 border rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Phone</label>
                    <input
                      value={ncPhone}
                      onChange={(e) => setNcPhone(e.target.value)}
                      placeholder="+91 98290 55443"
                      className="w-full px-3 py-2 border rounded-xl"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">Referred By</label>
                    <input
                      value={ncReferred}
                      onChange={(e) => setNcReferred(e.target.value)}
                      placeholder="Upline Name"
                      className="w-full px-3 py-2 border rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Group Name</label>
                    <select
                      value={ncGroup}
                      onChange={(e) => setNcGroup(e.target.value)}
                      className="w-full px-3 py-2 border rounded-xl bg-white"
                    >
                      {groups.map((g) => (
                        <option key={g.id} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <button
                  onClick={async () => {
                    if (!ncUsername.trim() || !ncPassword) {
                      showToast('⚠️ Please enter Username and Password.', 'error');
                      return;
                    }
                    if (ncPassword !== ncConfirm) {
                      showToast('⚠️ Password and Confirm Password do not match.', 'error');
                      return;
                    }
                    if (!/^\d{4}$/.test(ncPin)) {
                      showToast('⚠️ Please enter a valid 4-digit numeric PIN.', 'error');
                      return;
                    }
                    const ok = await onCreateClient({
                      username: ncUsername.trim(),
                      password: ncPassword,
                      pin: ncPin,
                      email: ncEmail.trim(),
                      phone: ncPhone.trim(),
                      referred_by: ncReferred.trim(),
                      group_name: ncGroup,
                    });
                    if (ok) {
                      setNcUsername('');
                      setNcPassword('Welcome@123');
                      setNcConfirm('Welcome@123');
                      setNcShowPass(false);
                      setNcPin('');
                      setNcEmail('');
                      setNcPhone('');
                      setNcReferred('');
                      setActiveModule('clients-list');
                    }
                  }}
                  className="w-full py-2.5 rounded-xl gold-gradient text-navy-950 font-bold text-sm shadow"
                >
                  Create Client Account
                </button>
              </div>

              <div className="bg-navy-900 text-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-3 text-xs">
                <h2 className="text-lg font-bold text-gold-300 border-b border-gold-500/30 pb-2">Group Creation</h2>
                <div>
                  <label className="block text-slate-300 mb-1">Group Holder Name</label>
                  <input
                    value={ngName}
                    onChange={(e) => setNgName(e.target.value)}
                    placeholder="e.g., Bhagwati Prasad"
                    className="w-full px-3 py-2 rounded-xl bg-navy-800 border border-gold-500/30 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 mb-1">Mobile</label>
                  <input
                    value={ngMobile}
                    onChange={(e) => setNgMobile(e.target.value)}
                    placeholder="+91 94140 11223"
                    className="w-full px-3 py-2 rounded-xl bg-navy-800 border border-gold-500/30 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 mb-1">Group Name</label>
                  <input
                    value={ngGroupName}
                    onChange={(e) => setNgGroupName(e.target.value)}
                    placeholder="e.g., Marwar Bullion Syndicate"
                    className="w-full px-3 py-2 rounded-xl bg-navy-800 border border-gold-500/30 text-white"
                  />
                </div>
                <button
                  onClick={async () => {
                    if (!ngName.trim() || !ngGroupName.trim()) {
                      showToast('⚠️ Please enter Group Holder Name and Group Name.', 'error');
                      return;
                    }
                    const ok = await onCreateGroup({
                      holder_name: ngName.trim(),
                      mobile: ngMobile.trim(),
                      name: ngGroupName.trim(),
                    });
                    if (ok) {
                      setNgName('');
                      setNgMobile('');
                      setNgGroupName('');
                    }
                  }}
                  className="w-full py-2.5 rounded-xl gold-gradient text-navy-950 font-bold text-sm shadow"
                >
                  Create Group
                </button>
              </div>
            </div>
          )}

          {/* 9. LIST OF CLIENTS */}
          {activeModule === 'clients-list' && (
            <div className="space-y-3 max-w-2xl">
              <h2 className="text-xl font-bold text-navy-900 uppercase">9. LIST OF CLIENTS</h2>
              <div className="flex flex-wrap gap-2">
                {['Active Clients', 'Locked Clients', 'Group Holders'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setClientTab(t)}
                    className={`px-4 py-1.5 rounded-xl text-xs font-bold border ${
                      clientTab === t
                        ? 'bg-navy-900 text-gold-300 border-gold-500'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                {clientTab === 'Group Holders' ? (
                  groups.length === 0 ? (
                    <div className="bg-white rounded-xl border border-slate-200 p-4 text-xs text-slate-500">
                      No group holders created yet.
                    </div>
                  ) : (
                    groups.map((g) => (
                      <div
                        key={g.id}
                        className="bg-white rounded-xl border border-slate-200 p-4 flex justify-between items-center text-xs"
                      >
                        <div>
                          <div className="font-bold text-navy-900 text-sm">{g.name}</div>
                          <div className="text-slate-600">
                            Holder: <strong>{g.holderName}</strong>
                            {g.mobile ? ` • ${g.mobile}` : ''}
                            {g.email ? ` • ${g.email}` : ''}
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-gold-300/40 text-navy-900 font-bold">{g.id}</span>
                      </div>
                    ))
                  )
                ) : (() => {
                  const targetStatus = clientTab === 'Active Clients' ? 'Active' : 'Locked';
                  const visibleClients = clients.filter((c) => c.status === targetStatus);
                  if (visibleClients.length === 0) {
                    return (
                      <div className="bg-white rounded-xl border border-slate-200 p-4 text-xs text-slate-500">
                        No {clientTab.toLowerCase()} found.
                      </div>
                    );
                  }
                  return visibleClients.map((c, idx) => (
                    <div
                      key={c.id}
                      className="bg-white rounded-xl border border-slate-200 px-4 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-y-2 gap-x-3"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-bold text-slate-400 shrink-0">{idx + 1}.</span>
                        <span className="font-bold text-navy-900 text-sm truncate">{c.username}</span>
                        {c.phone && (
                          <span className="text-xs text-slate-500 shrink-0">({c.phone})</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-xs ml-auto">
                        <button
                          onClick={() => {
                            setEditShowPass(false);
                            setClientModal({
                              mode: 'edit',
                              client: c,
                              username: c.username || '',
                              phone: c.phone || '',
                              email: c.email || '',
                              referredBy: c.referredBy || '',
                              groupName: c.groupName || '',
                              password: '',
                              pin: '',
                            });
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold border border-amber-200 transition"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => onToggleClientLock(c.id)}
                          className={`px-3.5 py-1.5 rounded-xl font-bold border transition ${
                            c.status === 'Active'
                              ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {c.status === 'Active' ? 'Lock' : 'Unlock'}
                        </button>
                        <button
                          onClick={() => setClientModal({ mode: 'view', client: c })}
                          className="px-3.5 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-navy-900 font-bold border border-slate-200 transition"
                        >
                          View
                        </button>
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </div>
          )}

          {/* 10. UPLOAD NEW TOKEN */}
          {activeModule === 'upload-token' && (() => {
            const openTokens = tokens.filter((t) => t.status === 'Open');
            const usedTokens = tokens.filter((t) => t.status !== 'Open');
            return (
              <div className="space-y-5">
                <h2 className="text-xl font-bold text-navy-900 uppercase">
                  10. UPLOAD NEW TOKEN (Serial Token Pool)
                </h2>
                <div className="bg-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block font-bold text-navy-900 mb-1">Denomination</label>
                      <input
                        value={tokDenom}
                        onChange={(e) => setTokDenom(e.target.value)}
                        placeholder="e.g., ₹10 Note"
                        className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl focus:bg-white focus:outline-none focus:border-gold-500"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-navy-900 mb-1">Serial Number</label>
                      <input
                        value={tokSerial}
                        onChange={(e) => setTokSerial(e.target.value)}
                        placeholder="e.g., 77K 883210"
                        className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl font-mono focus:bg-white focus:outline-none focus:border-gold-500"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-navy-900 mb-1">Name</label>
                      <input
                        value={tokName}
                        onChange={(e) => setTokName(e.target.value)}
                        placeholder="Receiver Name"
                        className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl focus:bg-white focus:outline-none focus:border-gold-500"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-navy-900 mb-1">Mobile Number</label>
                      <input
                        value={tokMobile}
                        onChange={(e) => setTokMobile(e.target.value)}
                        placeholder="+91 98290 12345"
                        className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl focus:bg-white focus:outline-none focus:border-gold-500"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-navy-900 mb-1">City</label>
                      <input
                        value={tokCity}
                        onChange={(e) => setTokCity(e.target.value)}
                        placeholder="Jaipur"
                        className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl focus:bg-white focus:outline-none focus:border-gold-500"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-navy-900 mb-1">Amount</label>
                      <input
                        value={tokAmount}
                        onChange={(e) => setTokAmount(e.target.value)}
                        placeholder="Open / Match Order"
                        className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl focus:bg-white focus:outline-none focus:border-gold-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-bold text-navy-900 mb-1">Remarks</label>
                      <input
                        value={tokRemarks}
                        onChange={(e) => setTokRemarks(e.target.value)}
                        placeholder="Counter notes..."
                        className="w-full px-3.5 py-2 border border-slate-200 bg-slate-50 rounded-xl focus:bg-white focus:outline-none focus:border-gold-500"
                      />
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      if (!tokSerial.trim()) {
                        showToast('⚠️ Please enter a Serial Number for the token.', 'error');
                        return;
                      }
                      const ok = await onCreateToken({
                        denomination: tokDenom || '₹10 Note',
                        serial_number: tokSerial.trim(),
                        holder_name: tokName || 'Desk Holder',
                        mobile: tokMobile || '+91 90000 00000',
                        city: tokCity || 'Jaipur',
                        amount: tokAmount || 'Open / Match Order',
                        remarks: tokRemarks || 'Open Token Pool',
                      });
                      if (ok) {
                        setTokDenom('');
                        setTokSerial('');
                        setTokName('');
                        setTokMobile('');
                        setTokCity('');
                        setTokAmount('');
                        setTokRemarks('');
                      }
                    }}
                    className="px-5 py-2.5 rounded-xl gold-gradient text-navy-950 font-bold text-xs shadow"
                  >
                    Save &amp; Route to Open Token Pool
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                  {/* Open Pool: Saved Tokens */}
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3">
                      <h3 className="text-sm font-bold text-navy-900">Saved Tokens ({openTokens.length})</h3>
                      <span className="text-[11px] font-semibold text-slate-400">Open Pool</span>
                    </div>
                    {openTokens.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">
                        No open tokens in pool yet.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {openTokens.map((t, idx) => (
                          <div
                            key={t.id}
                            className={`py-2 px-3 flex items-center justify-between gap-2 text-xs rounded-xl ${
                              t.returnedStar ? 'bg-amber-50/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-bold text-navy-900 w-5 shrink-0">{idx + 1}.</span>
                              <span className="font-mono font-bold text-navy-900 truncate">{t.serialNumber}</span>
                              <span className="text-slate-500 truncate">• {t.denomination}</span>
                              {t.returnedStar && (
                                <span className="text-gold-600 font-extrabold" title="Returned from Cancelled Order">
                                  ★
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                onClick={() => setTokenPoolModal({ mode: 'view', token: t })}
                                className="px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-navy-900 font-bold border border-slate-200"
                              >
                                View
                              </button>
                              <button
                                onClick={() => setTokenPoolModal({ mode: 'edit', token: { ...t } })}
                                className="px-2.5 py-1 rounded-lg bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold"
                              >
                                Edit
                              </button>
                              <button
                                onClick={() => onMarkTokenUsed(t.id)}
                                className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold border border-amber-300"
                              >
                                Used by Admin
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Used History: Used Tokens */}
                  <div className="bg-white rounded-2xl border border-emerald-300 p-4 shadow-sm">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3">
                      <h3 className="text-sm font-bold text-navy-900">Used Tokens ({usedTokens.length})</h3>
                      <span className="text-[11px] font-bold text-emerald-700">Used History</span>
                    </div>
                    {usedTokens.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">
                        No used tokens yet.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {usedTokens.map((t, idx) => {
                          const linkedOrder = buyOrders.find((o) => o.tokenId === t.id);
                          const usedWhereLabel =
                            t.usedWhere ||
                            (t.status === 'Used'
                              ? 'Used by Admin'
                              : linkedOrder
                              ? `${linkedOrder.productName || 'USDT'} Sale (${linkedOrder.id})`
                              : 'USDT Sale');
                          const isOrderUsage = t.status === 'Assigned' || Boolean(linkedOrder);
                          return (
                            <div
                              key={t.id}
                              className="py-2 px-3 flex flex-wrap items-center justify-between gap-2 text-xs rounded-xl bg-slate-50/70"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-bold text-navy-900 w-5 shrink-0">{idx + 1}.</span>
                                <span className="font-mono font-bold text-navy-900 truncate">{t.serialNumber}</span>
                                <span className="text-slate-500 truncate">• {t.denomination}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                                    isOrderUsage
                                      ? 'bg-sky-100 text-sky-900 border border-sky-200'
                                      : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  }`}
                                >
                                  {usedWhereLabel}
                                </span>
                                <button
                                  onClick={() => setTokenPoolModal({ mode: 'view', token: t })}
                                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-navy-900 font-bold border border-slate-200"
                                >
                                  View
                                </button>
                                <button
                                  onClick={() => onRestoreToken(t.id)}
                                  className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-navy-900 font-bold border border-gold-500/60"
                                >
                                  Resend to Saved Token
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 11. NOTICE FLYERS */}
          {activeModule === 'notice-flyers' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-bold text-navy-900 uppercase">
                  11. NOTICE FLYERS ({flyers.length})
                </h2>
                {flyers.length > 0 && onClearFlyers && (
                  <button
                    type="button"
                    onClick={onClearFlyers}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs"
                  >
                    🗑️ Clear All Flyers
                  </button>
                )}
              </div>
              <div className="bg-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-navy-900 mb-1">Headline</label>
                    <input
                      value={flyTitle}
                      onChange={(e) => setFlyTitle(e.target.value)}
                      placeholder="Important Desk Notice"
                      className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-gold-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-navy-900 mb-1">Message</label>
                    <input
                      value={flyMessage}
                      onChange={(e) => setFlyMessage(e.target.value)}
                      placeholder="Enter notice message..."
                      className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-gold-500"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-navy-900 mb-1">Client Portal Placement</label>
                    <select
                      value={flyPlacement}
                      onChange={(e) => setFlyPlacement(e.target.value)}
                      className="w-full px-3.5 py-2 border border-slate-200 rounded-xl bg-slate-50 font-semibold text-navy-900 focus:outline-none focus:border-gold-500"
                    >
                      <option value="Top Banner">Top Banner</option>
                      <option value="Bottom Banner">Bottom Banner</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-navy-900 mb-1">Target Product / Segment</label>
                    <select
                      value={flySection}
                      onChange={(e) => setFlySection(e.target.value)}
                      className="w-full px-3.5 py-2 border border-slate-200 rounded-xl bg-slate-50 font-semibold text-navy-900 focus:outline-none focus:border-gold-500"
                    >
                      <option value="All Sections">All Sections</option>
                      <option value="All Products">All Products</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.name}>
                          {p.name}
                        </option>
                      ))}
                      <option value="Domestic Transfers">Domestic Transfers</option>
                      <option value="Rate History">Rate History</option>
                      <option value="Pending">Pending Transactions</option>
                      <option value="Unsettled">Unsettled Transactions</option>
                      <option value="Settled">Settled Transactions</option>
                      <option value="Policies & Safety">Policies &amp; Safety</option>
                      <option value="Working Hours">Working Hours</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-navy-900 mb-1">Channel</label>
                    <select
                      value={flyChannel}
                      onChange={(e) => setFlyChannel(e.target.value)}
                      className="w-full px-3.5 py-2 border border-slate-200 rounded-xl bg-slate-50 font-semibold text-navy-900 focus:outline-none focus:border-gold-500"
                    >
                      <option value="Both">Both (Website &amp; Mobile)</option>
                      <option value="Website">Website Only</option>
                      <option value="Mobile App">Mobile App Only</option>
                    </select>
                  </div>
                </div>
                <button
                  onClick={async () => {
                    if (!flyTitle.trim() || !flyMessage.trim()) {
                      showToast('⚠️ Please enter both a headline and notice message.', 'error');
                      return;
                    }
                    const ok = await onCreateFlyer({
                      title: flyTitle.trim(),
                      target_channel: flyChannel,
                      target_section: flySection,
                      placement: flyPlacement,
                      message: flyMessage.trim(),
                      is_active: true,
                    });
                    if (ok) {
                      setFlyTitle('');
                      setFlyMessage('');
                    }
                  }}
                  className="px-5 py-2.5 rounded-xl gold-gradient text-navy-950 font-bold text-xs shadow"
                >
                  📢 Publish Notice Flyer
                </button>
              </div>
              <div className="space-y-2">
                {flyers.map((f, idx) => {
                  const active = f.isActive !== false;
                  return (
                    <div
                      key={f.id}
                      className={`rounded-xl px-4 py-3 border text-xs flex flex-wrap items-center justify-between gap-3 shadow-sm ${
                        active
                          ? 'bg-navy-900 text-white border-gold-500/40'
                          : 'bg-slate-100 text-slate-600 border-slate-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                        <span className="font-bold opacity-60">{idx + 1}.</span>
                        <span className={`font-bold ${active ? 'text-gold-300' : 'text-slate-800'}`}>
                          📢 {f.title}
                        </span>
                        <span className="truncate opacity-85">— {f.message}</span>
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-gold-300 border border-gold-500/30 text-[10px] font-bold">
                          {f.placement || 'Top Banner'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-200 border border-sky-400/30 text-[10px] font-bold">
                          {f.targetSection || 'All Sections'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            active
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                              : 'bg-rose-500/20 text-rose-700 border border-rose-300'
                          }`}
                        >
                          {active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onToggleFlyer && (
                          <button
                            type="button"
                            onClick={() => onToggleFlyer(f.id)}
                            className={`px-2.5 py-1 rounded-lg font-bold text-[11px] ${
                              active
                                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            {active ? 'Pause' : 'Activate'}
                          </button>
                        )}
                        <button
                          onClick={() => onDeleteFlyer(f.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-900/80 hover:bg-rose-800 text-rose-200 font-bold text-[11px] shrink-0"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 12. CHATBOT LOGS */}
          {activeModule === 'chatbot-logs' && (() => {
            const selectedClient = clients.find((c) => c.id === selectedChatClientCode) || clients[0];
            const threadMessages = selectedClient
              ? chatMessages.filter((m) => !m.clientId || m.clientId === selectedClient.id)
              : [];
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-bold text-navy-900 uppercase">
                      12. CHATBOT LOGS &amp; LIVE CLIENT SUPPORT
                    </h2>
                    <p className="text-xs text-slate-500">
                      All customer conversations from Website Portal &amp; Mobile App are automatically saved here.
                    </p>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 text-xs font-bold">
                    Total Saved Messages: {chatMessages.length}
                  </span>
                </div>

                {/* 5.3: saved conversations in serial order, one compact row
                    each, with a View button that opens the client's name,
                    the date and time, and the whole chat history below. */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
                  <table className="w-full text-xs min-w-[640px]">
                    <thead className="bg-navy-900 text-gold-300">
                      <tr>
                        <th className="px-3 py-2 text-left font-bold w-12">#</th>
                        <th className="px-3 py-2 text-left font-bold">Client Name</th>
                        <th className="px-3 py-2 text-left font-bold">Last Message (Date &amp; Time)</th>
                        <th className="px-3 py-2 text-left font-bold w-20">Messages</th>
                        <th className="px-3 py-2 text-left font-bold w-24">Status</th>
                        <th className="px-3 py-2 text-right font-bold w-28">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {clients.length === 0 && (
                        <tr>
                          <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                            No clients yet.
                          </td>
                        </tr>
                      )}
                      {clients.map((c, idx) => {
                        const clientMsgs = chatMessages.filter((m) => m.clientId === c.id);
                        const unread = clientMsgs.filter((m) => m.sender === 'user' && m.unreadByAdmin).length;
                        const lastMsg = clientMsgs[clientMsgs.length - 1];
                        const isSel = selectedClient?.id === c.id;
                        return (
                          <tr
                            key={c.id}
                            className={`border-b border-slate-100 ${
                              isSel ? 'bg-amber-50' : idx % 2 ? 'bg-slate-50/60' : 'bg-white'
                            }`}
                          >
                            <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                            <td className="px-3 py-2 font-bold text-navy-900 truncate">{c.username}</td>
                            <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                              {lastMsg?.timestamp || '—'}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-700">{clientMsgs.length}</td>
                            <td className="px-3 py-2">
                              {unread > 0 ? (
                                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold animate-pulse">
                                  {unread} New
                                </span>
                              ) : (
                                <span className="text-slate-400 text-[11px]">Read</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedChatClientCode(c.id);
                                  setChatThreadOpen(true);
                                  onMarkChatRead(c.id);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold text-[11px]"
                              >
                                👁️ View
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 gap-4">
                  {selectedClient && !chatThreadOpen && (
                    <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 text-center text-[11px] text-slate-500">
                      Chat thread closed. Tap <strong className="text-navy-900">👁️ View</strong> on any
                      client above to open it again.
                    </div>
                  )}

                  {selectedClient && chatThreadOpen && (
                    <div className="bg-white rounded-2xl border border-gold-500/40 shadow-sm overflow-hidden flex flex-col text-xs">
                      <div className="bg-navy-900 text-white px-4 py-3 flex items-center justify-between">
                        <div>
                          <div className="font-bold text-gold-300 text-sm">
                            💬 {selectedClient.username} ({selectedClient.id})
                          </div>
                          <div className="text-[11px] text-slate-300">
                            {selectedClient.phone} • Group: {selectedClient.groupName}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => onMarkChatRead(selectedClient.id)}
                            className="px-2.5 py-1 rounded-lg bg-navy-800 text-gold-300 border border-gold-500/30 font-semibold text-[11px]"
                          >
                            ✔ Mark Read
                          </button>
                          <button
                            type="button"
                            onClick={() => setChatThreadOpen(false)}
                            title="Close this chat thread"
                            aria-label="Close this chat thread"
                            className="h-9 w-9 flex items-center justify-center rounded-lg bg-white/10 hover:bg-rose-600 border border-white/40 text-white text-base font-bold leading-none transition"
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      <div ref={chatLogThreadRef} className="p-4 h-80 overflow-y-auto space-y-2.5 bg-slate-50">
                        {threadMessages.length === 0 && (
                          <div className="text-slate-400 text-center py-10">
                            No chat history saved for this client yet.
                          </div>
                        )}
                        {threadMessages.map((m) => (
                          <div key={m.id} className={m.sender === 'user' ? 'text-left' : 'text-right'}>
                            <div
                              className={`inline-block max-w-[85%] px-3.5 py-2 rounded-2xl text-left shadow-sm ${
                                m.sender === 'user'
                                  ? 'bg-white border border-slate-300 text-slate-900'
                                  : m.sender === 'admin'
                                  ? 'bg-navy-900 text-white border border-gold-500/50'
                                  : 'bg-amber-50 border border-amber-300 text-amber-950'
                              }`}
                            >
                              <div
                                className={`text-[10px] font-bold mb-0.5 ${
                                  m.sender === 'admin' ? 'text-gold-300' : 'text-slate-500'
                                }`}
                              >
                                {m.sender === 'user'
                                  ? `👤 ${m.clientName} (${m.source || 'Client'})`
                                  : m.sender === 'admin'
                                  ? '🛡️ Admin Reply'
                                  : '🤖 Auto-Bot Reply'}{' '}
                                • {m.timestamp || ''}
                              </div>
                              <div>{m.text}</div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="p-3 border-t bg-white flex gap-2">
                        <input
                          value={adminChatInput}
                          onChange={(e) => setAdminChatInput(e.target.value)}
                          onKeyDown={async (e) => {
                            if (e.key === 'Enter' && adminChatInput.trim()) {
                              const t = adminChatInput.trim();
                              setAdminChatInput('');
                              await onReplyChat(selectedClient.id, t);
                            }
                          }}
                          placeholder={`Type direct Admin reply to ${selectedClient.username}...`}
                          className="flex-1 px-3 py-2 border rounded-xl"
                        />
                        <button
                          onClick={async () => {
                            if (!adminChatInput.trim()) return;
                            const t = adminChatInput.trim();
                            setAdminChatInput('');
                            await onReplyChat(selectedClient.id, t);
                          }}
                          className="px-4 py-2 rounded-xl gold-gradient text-navy-950 font-bold shadow"
                        >
                          Send Reply
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
          {/* 13. TERMS & WALLET SAFETY */}
          {activeModule === 'policies' && (() => {
            const currentTerms = platformStatus.termsConditions || [];
            const currentSafety = platformStatus.walletSafety || [];
            return (
              <div className="space-y-5 text-xs">
                <h2 className="text-xl font-bold text-navy-900 uppercase">
                  14. TERMS &amp; WALLET SAFETY MEASURES
                </h2>

                {/* Terms & Conditions Card */}
                <div className="bg-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
                    <h3 className="text-base font-bold text-navy-900">Terms &amp; Conditions</h3>
                    {!editingTerms ? (
                      <button
                        onClick={() => {
                          setTermsDraft(currentTerms.map((item) => ({ ...item })));
                          setEditingTerms(true);
                        }}
                        className="px-3.5 py-1.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold"
                      >
                        ✏️ Edit Terms &amp; Conditions
                      </button>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() =>
                            setTermsDraft((prev) => [...prev, { title: '', text: '' }])
                          }
                          className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold"
                        >
                          ➕ Add Term
                        </button>
                        <button
                          onClick={async () => {
                            const cleaned = termsDraft
                              .map((i) => ({ title: (i.title || '').trim(), text: (i.text || '').trim() }))
                              .filter((i) => i.text);
                            if (cleaned.length === 0) {
                              showToast('⚠️ Please keep at least one term with text.', 'error');
                              return;
                            }
                            const ok = await onUpdatePolicies({
                              terms_conditions: cleaned,
                              wallet_safety: currentSafety,
                            });
                            if (ok) setEditingTerms(false);
                          }}
                          className="px-3.5 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold shadow"
                        >
                          💾 Save Terms
                        </button>
                        <button
                          onClick={() => setEditingTerms(false)}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 font-semibold"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>

                  {!editingTerms ? (
                    <ul className="list-disc pl-5 space-y-1.5 text-slate-700">
                      {currentTerms.map((item, idx) => (
                        <li key={idx}>
                          {item.title && <strong>{item.title} </strong>}
                          {item.text}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="space-y-2.5">
                      {termsDraft.map((item, idx) => (
                        <div key={idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-navy-900">Item #{idx + 1}</span>
                            <button
                              onClick={() => setTermsDraft((prev) => prev.filter((_, i) => i !== idx))}
                              className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold"
                            >
                              🗑️ Delete
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              value={item.title || ''}
                              onChange={(e) => {
                                const next = [...termsDraft];
                                next[idx] = { ...next[idx], title: e.target.value };
                                setTermsDraft(next);
                              }}
                              placeholder="Heading (e.g., Operating Hours:)"
                              className="px-3 py-1.5 border rounded-lg bg-white font-semibold"
                            />
                            <textarea
                              rows={2}
                              value={item.text || ''}
                              onChange={(e) => {
                                const next = [...termsDraft];
                                next[idx] = { ...next[idx], text: e.target.value };
                                setTermsDraft(next);
                              }}
                              placeholder="Enter term details..."
                              className="sm:col-span-2 px-3 py-1.5 border rounded-lg bg-white"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Wallet Safety Measures Card */}
                <div className="bg-navy-900 text-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gold-500/30 pb-2.5">
                    <h3 className="text-base font-bold text-gold-300">Wallet Safety Measures</h3>
                    {!editingSafety ? (
                      <button
                        onClick={() => {
                          setSafetyDraft(currentSafety.map((item) => ({ ...item })));
                          setEditingSafety(true);
                        }}
                        className="px-3.5 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold"
                      >
                        ✏️ Edit Wallet Safety
                      </button>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() =>
                            setSafetyDraft((prev) => [...prev, { title: '', text: '' }])
                          }
                          className="px-3 py-1.5 rounded-xl bg-emerald-950 hover:bg-emerald-900 text-emerald-300 border border-emerald-500/40 font-bold"
                        >
                          ➕ Add Measure
                        </button>
                        <button
                          onClick={async () => {
                            const cleaned = safetyDraft
                              .map((i) => ({ title: (i.title || '').trim(), text: (i.text || '').trim() }))
                              .filter((i) => i.text);
                            if (cleaned.length === 0) {
                              showToast('⚠️ Please keep at least one safety measure with text.', 'error');
                              return;
                            }
                            const ok = await onUpdatePolicies({
                              terms_conditions: currentTerms,
                              wallet_safety: cleaned,
                            });
                            if (ok) setEditingSafety(false);
                          }}
                          className="px-3.5 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold shadow"
                        >
                          💾 Save Wallet Safety
                        </button>
                        <button
                          onClick={() => setEditingSafety(false)}
                          className="px-3 py-1.5 rounded-xl bg-navy-800 text-slate-200 font-semibold border border-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>

                  {!editingSafety ? (
                    <ul className="list-disc pl-5 space-y-1.5 text-slate-200">
                      {currentSafety.map((item, idx) => (
                        <li key={idx}>
                          {item.title && <strong>{item.title} </strong>}
                          {item.text}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="space-y-2.5">
                      {safetyDraft.map((item, idx) => (
                        <div key={idx} className="p-3 rounded-xl bg-navy-800 border border-gold-500/30 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-gold-300">Measure #{idx + 1}</span>
                            <button
                              onClick={() => setSafetyDraft((prev) => prev.filter((_, i) => i !== idx))}
                              className="px-2.5 py-1 rounded-lg bg-rose-900 hover:bg-rose-800 text-rose-100 font-bold"
                            >
                              🗑️ Delete
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              value={item.title || ''}
                              onChange={(e) => {
                                const next = [...safetyDraft];
                                next[idx] = { ...next[idx], title: e.target.value };
                                setSafetyDraft(next);
                              }}
                              placeholder="Heading (e.g., Keep your wallet private:)"
                              className="px-3 py-1.5 border border-gold-500/30 rounded-lg bg-navy-950 text-white font-semibold"
                            />
                            <textarea
                              rows={2}
                              value={item.text || ''}
                              onChange={(e) => {
                                const next = [...safetyDraft];
                                next[idx] = { ...next[idx], text: e.target.value };
                                setSafetyDraft(next);
                              }}
                              placeholder="Enter safety measure details..."
                              className="sm:col-span-2 px-3 py-1.5 border border-gold-500/30 rounded-lg bg-navy-950 text-white"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* 15. WORKING HOURS + the two switches that bend them */}
          {activeModule === 'working-hours' && (() => {
            const isOverride = Boolean(platformStatus.adminAfterHoursOverride);
            const isPaused = Boolean(platformStatus.tradingPaused);
            const isLive = Boolean(platformStatus.isEffectivelyLive);
            const isRegularOpen = Boolean(platformStatus.isWorkingHours);
            const dayDefs = [
              { idx: 0, short: 'Mon', full: 'Monday' },
              { idx: 1, short: 'Tue', full: 'Tuesday' },
              { idx: 2, short: 'Wed', full: 'Wednesday' },
              { idx: 3, short: 'Thu', full: 'Thursday' },
              { idx: 4, short: 'Fri', full: 'Friday' },
              { idx: 5, short: 'Sat', full: 'Saturday' },
              { idx: 6, short: 'Sun', full: 'Sunday' },
            ];
            const fmt12 = (hhmm) => {
              const [hStr, mStr] = (hhmm || '00:00').split(':');
              const h = parseInt(hStr, 10) || 0;
              const suffix = h >= 12 ? 'PM' : 'AM';
              const h12 = h % 12 === 0 ? 12 : h % 12;
              return `${h12}:${mStr || '00'} ${suffix} IST`;
            };

            return (
              <div className="space-y-5 text-xs">
                <h2 className="text-xl font-bold text-navy-900 uppercase">
                  15. WORKING HOURS &amp; TRADING SWITCHES
                </h2>

                <div
                  className={`rounded-2xl border-2 p-5 shadow-sm space-y-4 ${
                    isLive ? 'bg-emerald-50 border-emerald-400' : 'bg-rose-50 border-rose-300'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide ${
                          isPaused
                            ? 'bg-amber-600 text-white'
                            : isOverride && !isRegularOpen
                            ? 'bg-amber-500 text-navy-950'
                            : isLive
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-600 text-white'
                        }`}
                      >
                        {isPaused
                          ? '⏸ TRADING STOPPED (Switch 1)'
                          : isOverride && !isRegularOpen
                          ? '⚡ OPEN AFTER HOURS (Switch 2)'
                          : isRegularOpen
                          ? '🟢 WEBSITE LIVE (Regular Business Hours)'
                          : '⛔ WEBSITE CLOSED (Day Off / After Hours)'}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-navy-900">
                      Current Server Time: <span className="font-mono">{platformStatus.currentTimeLabel}</span>
                    </div>
                    <div className="text-slate-700 font-medium">
                      Saved Business Hours:{' '}
                      <strong>{platformStatus.workingHoursWindow || 'Mon–Sat 11:30 AM – 7:00 PM IST'}</strong>
                    </div>
                  </div>

                  {renderPlatformSwitches(false)}
                </div>

                {/* BUSINESS HOURS Editor: Day / Timing (IST) / Save */}
                <div className="bg-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
                    <div>
                      <h3 className="text-base font-bold text-navy-900 uppercase">🕒 BUSINESS HOURS (IST)</h3>
                      <p className="text-slate-500 mt-0.5">
                        Edit active working days and opening/closing timings (IST) without needing developer updates.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!bhStart || !bhEnd) {
                          showToast('⚠️ Please choose both Opening and Closing times (IST).', 'error');
                          return;
                        }
                        if (bhStart >= bhEnd) {
                          showToast('⚠️ Opening time must be earlier than Closing time.', 'error');
                          return;
                        }
                        await onUpdateBusinessHours({
                          working_days: bhDays,
                          working_hours_start: bhStart,
                          working_hours_end: bhEnd,
                        });
                      }}
                      className="px-5 py-2.5 rounded-xl gold-gradient text-navy-950 font-extrabold text-xs shadow"
                    >
                      💾 Save Business Hours
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                    <div className="space-y-2">
                      <label className="block font-bold text-navy-900 uppercase">1. Select Working Days</label>
                      <div className="flex flex-wrap gap-2">
                        {dayDefs.map((d) => {
                          const active = bhDays.includes(d.idx);
                          return (
                            <button
                              key={d.idx}
                              type="button"
                              onClick={() =>
                                setBhDays((prev) =>
                                  prev.includes(d.idx)
                                    ? prev.filter((x) => x !== d.idx)
                                    : [...prev, d.idx].sort((a, b) => a - b)
                                )
                              }
                              className={`px-3.5 py-2 rounded-xl font-bold border transition ${
                                active
                                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                                  : 'bg-slate-100 text-slate-500 border-slate-300 hover:bg-slate-200'
                              }`}
                            >
                              {d.short} {active ? '✓' : 'Off'}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-navy-900 uppercase mb-1">
                          2. Opening Time (IST)
                        </label>
                        <input
                          type="time"
                          value={bhStart}
                          onChange={(e) => setBhStart(e.target.value)}
                          className="w-full px-3.5 py-2 border border-slate-300 rounded-xl bg-slate-50 font-mono font-bold text-navy-900"
                        />
                        <div className="text-[11px] text-emerald-700 font-semibold mt-1">{fmt12(bhStart)}</div>
                      </div>
                      <div>
                        <label className="block font-bold text-navy-900 uppercase mb-1">
                          3. Closing Time (IST)
                        </label>
                        <input
                          type="time"
                          value={bhEnd}
                          onChange={(e) => setBhEnd(e.target.value)}
                          className="w-full px-3.5 py-2 border border-slate-300 rounded-xl bg-slate-50 font-mono font-bold text-navy-900"
                        />
                        <div className="text-[11px] text-emerald-700 font-semibold mt-1">{fmt12(bhEnd)}</div>
                      </div>
                    </div>
                  </div>

                  {/* Day / Timing (IST) Preview Table */}
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-navy-900 text-gold-300">
                        <tr>
                          <th className="px-3.5 py-2">Day</th>
                          <th className="px-3.5 py-2">Timing (IST)</th>
                          <th className="px-3.5 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {dayDefs.map((d) => {
                          const active = bhDays.includes(d.idx);
                          return (
                            <tr key={d.idx} className={active ? 'bg-white' : 'bg-rose-50/40'}>
                              <td className="px-3.5 py-2 font-bold text-navy-900">{d.full}</td>
                              <td className="px-3.5 py-2 font-mono font-semibold text-slate-700">
                                {active ? `${fmt12(bhStart)} – ${fmt12(bhEnd)}` : 'Closed (Day Off)'}
                              </td>
                              <td className="px-3.5 py-2">
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                    active
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  {active ? 'Working Day' : 'Holiday / Off'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 13. ATTENDANCE */}
          {activeModule === 'attendance' && (() => {
            const liveByUuid = Object.fromEntries(liveClients.map((lc) => [lc.clientUuid || lc.clientId, lc]));
            const clientCodeByUuid = Object.fromEntries(clients.map((c) => [c.uuid || c.id, c.id]));
            const latestEventFor = (clientObj, matchFn) =>
              attendanceLogs.find(
                (a) =>
                  ((clientObj.uuid && a.clientId === clientObj.uuid) || a.clientName === clientObj.username) &&
                  matchFn(a.event || '')
              )?.time || '—';

            return (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xl font-bold text-navy-900 uppercase">
                    13. ATTENDANCE &amp; LIVE CLIENT TRACKING
                  </h2>
                  {unreadAttendanceCount > 0 && onMarkAttendanceRead && (
                    <button
                      onClick={onMarkAttendanceRead}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow"
                    >
                      ✔ Mark All Seen
                    </button>
                  )}
                </div>

                {/* Currently Live on Portal Now */}
                <div className="bg-white rounded-2xl border border-emerald-300 p-4 shadow-sm space-y-2.5 text-xs">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="font-bold text-navy-900 text-sm flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Currently Live on Portal Now ({liveClients.length})</span>
                    </div>
                    <span className="text-[11px] font-semibold text-emerald-700">Real-Time Presence</span>
                  </div>
                  {liveClients.length === 0 ? (
                    <div className="text-slate-400 py-2">No clients currently live on the portal right now.</div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {liveClients.map((lc) => (
                        <div
                          key={lc.clientUuid || lc.clientId}
                          className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-300 flex items-center gap-2"
                        >
                          <span className="w-2 h-2 rounded-full bg-emerald-600 animate-ping" />
                          <div>
                            <div className="font-bold text-navy-900">
                              {lc.clientName}{' '}
                              {lc.phone && <span className="text-slate-500 font-normal">({lc.phone})</span>}
                            </div>
                            <div className="text-[10px] text-emerald-800 font-semibold">
                              LIVE ({lc.portalMode}) • Active {lc.lastSeen}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Per-Client Summary: Login, PIN Re-entry, Logout & Live Status */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-navy-900 uppercase">
                    Client Session Summary (Login / PIN Re-entry / Logout / Live Status)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-navy-950 text-gold-300 font-bold">
                        <tr>
                          <th className="px-4 py-3">User ID &amp; Client</th>
                          <th className="px-4 py-3">Portal Status</th>
                          <th className="px-4 py-3">Entered via User ID &amp; Password</th>
                          <th className="px-4 py-3">Entered via PIN</th>
                          <th className="px-4 py-3">PIN Lock / Exit Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {clients.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                              No clients registered yet.
                            </td>
                          </tr>
                        ) : (
                          clients.map((c) => {
                            const liveInfo = liveByUuid[c.uuid] || liveByUuid[c.id];
                            const loginTime = latestEventFor(c, (ev) => {
                              const lower = ev.toLowerCase();
                              return lower.includes('user id and password') || lower.includes('login');
                            });
                            const pinReentryTime = latestEventFor(c, (ev) => {
                              const lower = ev.toLowerCase();
                              return lower.includes('entered through pin') || lower.includes('pin re-entry');
                            });
                            const logoutTime = latestEventFor(c, (ev) => {
                              const lower = ev.toLowerCase();
                              return lower.includes('exited') || lower.includes('locked via pin') || lower.includes('sign out');
                            });
                            return (
                              <tr key={c.id} className={liveInfo ? 'bg-emerald-50/40' : 'hover:bg-slate-50'}>
                                <td className="px-4 py-3 font-bold text-navy-900">
                                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-navy-900 text-gold-300 mr-1.5">
                                    {c.id}
                                  </span>
                                  {c.username}{' '}
                                  {c.phone && <span className="text-slate-400 font-normal">({c.phone})</span>}
                                </td>
                                <td className="px-4 py-3">
                                  {liveInfo ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-300">
                                      <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
                                      Live Now ({liveInfo.portalMode})
                                    </span>
                                  ) : (
                                    <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-500 font-semibold">
                                      Offline
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3 font-mono text-slate-700">{loginTime}</td>
                                <td className="px-4 py-3 font-mono text-slate-700">{pinReentryTime}</td>
                                <td className="px-4 py-3 font-mono text-slate-700">{logoutTime}</td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Activity Log Feed */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-navy-900 uppercase">
                    Recent Client Activity Log
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-navy-950 text-gold-300 font-bold">
                      <tr>
                        <th className="px-4 py-3">User ID &amp; Client</th>
                        <th className="px-4 py-3">Entry / Exit Method</th>
                        <th className="px-4 py-3">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {attendanceLogs.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="px-4 py-8 text-center text-slate-400">
                            No client login, PIN unlock, or exit activity recorded yet.
                          </td>
                        </tr>
                      ) : (
                        attendanceByDay.map((group, groupIndex) => {
                          const isNewest = groupIndex === 0;
                          const open = isAttendanceDayOpen(group.key, isNewest);
                          return (
                            <React.Fragment key={group.key}>
                              <tr
                                className="bg-slate-100 hover:bg-slate-200 cursor-pointer select-none"
                                onClick={() => toggleAttendanceDay(group.key, isNewest)}
                              >
                                <td colSpan={3} className="px-4 py-2.5">
                                  <div className="flex items-center gap-2">
                                    <span className="text-slate-500 text-[11px] w-3">{open ? '\u25bc' : '\u25b6'}</span>
                                    <span aria-hidden="true">{open ? '\ud83d\udcc2' : '\ud83d\udcc1'}</span>
                                    <span className="font-bold text-navy-900 uppercase text-[11px]">{group.label}</span>
                                    <span className="font-mono text-[11px] text-slate-500">
                                      ({group.rows.length})
                                    </span>
                                    {group.unread > 0 && (
                                      <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                                        {group.unread} new
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </tr>
                              {open && group.rows.map((row) => {
                                const userCode = clientCodeByUuid[row.clientId];
                                return (
                                  <tr key={row.id} className={row.unreadByAdmin ? 'bg-emerald-50/40' : 'hover:bg-slate-50'}>
                                    <td className="px-4 py-3 font-bold text-navy-900">
                                      {userCode && (
                                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-navy-900 text-gold-300 mr-1.5">
                                          {userCode}
                                        </span>
                                      )}
                                      {row.clientName}
                                    </td>
                                    <td className="px-4 py-3 text-slate-700 font-medium">{row.event}</td>
                                    <td className="px-4 py-3 font-mono text-slate-500">{row.time}</td>
                                  </tr>
                                );
                              })}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* 16. RATE HISTORY */}
          {activeModule === 'rate-history' && (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-navy-900 uppercase">16. RATE HISTORY</h2>
              <RateHistoryTable rateHistory={rateHistory} />
            </div>
          )}

          {/* 17. NOTIFICATION SOUND */}
          {/* 5.5: FAQs written here in English and Hindi appear in the
              Client Portal as soon as they are saved and published. */}
          {activeModule === 'faq-builder' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xl font-bold text-navy-900 uppercase">18. FAQ (ENGLISH &amp; HINDI)</h2>
                  <p className="text-xs text-slate-500">
                    Questions saved here show up in the client's FAQ section straight away. Unpublish
                    one to hold it back without deleting it.
                  </p>
                </div>
                <span className="px-3 py-1 rounded-full bg-navy-900 text-gold-300 text-xs font-bold">
                  {faqs.filter((f) => f.isPublished).length} published / {faqs.length} total
                </span>
              </div>

              <div className="bg-white rounded-2xl border border-gold-500/40 shadow-sm p-4 space-y-3">
                <div className="font-bold text-navy-900 text-sm">
                  {editingFaqId ? `✏️ Editing ${editingFaqId}` : '➕ Add a New FAQ'}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="font-bold text-navy-900 uppercase text-[11px]">English</div>
                    <input
                      value={faqDraft.question_en}
                      onChange={(e) => setFaqDraft((p) => ({ ...p, question_en: e.target.value }))}
                      placeholder="Question in English"
                      className="w-full px-3 py-2 border rounded-xl bg-white"
                    />
                    <textarea
                      value={faqDraft.answer_en}
                      onChange={(e) => setFaqDraft((p) => ({ ...p, answer_en: e.target.value }))}
                      placeholder="Answer in English"
                      rows={4}
                      className="w-full px-3 py-2 border rounded-xl bg-white resize-y"
                    />
                  </div>

                  <div className="space-y-2 p-3 rounded-xl bg-amber-50/60 border border-amber-200">
                    <div className="font-bold text-navy-900 uppercase text-[11px]">हिंदी (Hindi)</div>
                    <input
                      value={faqDraft.question_hi}
                      onChange={(e) => setFaqDraft((p) => ({ ...p, question_hi: e.target.value }))}
                      placeholder="प्रश्न हिंदी में"
                      className="w-full px-3 py-2 border rounded-xl bg-white"
                    />
                    <textarea
                      value={faqDraft.answer_hi}
                      onChange={(e) => setFaqDraft((p) => ({ ...p, answer_hi: e.target.value }))}
                      placeholder="उत्तर हिंदी में"
                      rows={4}
                      className="w-full px-3 py-2 border rounded-xl bg-white resize-y"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end text-xs">
                  <div>
                    <label className="block font-semibold mb-1">Category</label>
                    <input
                      value={faqDraft.category}
                      onChange={(e) => setFaqDraft((p) => ({ ...p, category: e.target.value }))}
                      placeholder="General"
                      className="w-full px-3 py-1.5 border rounded-xl bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Order</label>
                    <input
                      type="number"
                      min={1}
                      value={faqDraft.sort_order}
                      onChange={(e) =>
                        setFaqDraft((p) => ({ ...p, sort_order: Number(e.target.value) || 1 }))
                      }
                      className="w-full px-3 py-1.5 border rounded-xl bg-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 font-semibold pb-1.5">
                    <input
                      type="checkbox"
                      checked={faqDraft.is_published}
                      onChange={(e) => setFaqDraft((p) => ({ ...p, is_published: e.target.checked }))}
                      className="w-4 h-4"
                    />
                    <span>Show to clients</span>
                  </label>
                  <div className="flex gap-1.5">
                    {editingFaqId && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFaqId('');
                          setFaqDraft(emptyFaqDraft);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold border border-slate-300"
                      >
                        ✖ Cancel
                      </button>
                    )}
                    <ActionButton
                      busyLabel="⏳ Saving..."
                      doneLabel="✅ Saved"
                      onClick={async () => {
                        if (!faqDraft.question_en.trim() && !faqDraft.question_hi.trim()) {
                          showToast('Please enter the question in English or in Hindi.', 'warning');
                          return;
                        }
                        const res = editingFaqId
                          ? await onUpdateFaq?.(editingFaqId, faqDraft)
                          : await onCreateFaq?.(faqDraft);
                        if (res) {
                          setEditingFaqId('');
                          setFaqDraft(emptyFaqDraft);
                        }
                      }}
                      className="flex-1 px-4 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold"
                    >
                      {editingFaqId ? '💾 Save Changes' : '➕ Add FAQ'}
                    </ActionButton>
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
                <table className="w-full text-xs min-w-[720px]">
                  <thead className="bg-navy-900 text-gold-300">
                    <tr>
                      <th className="px-3 py-2 text-left font-bold w-12">#</th>
                      <th className="px-3 py-2 text-left font-bold">Question (English)</th>
                      <th className="px-3 py-2 text-left font-bold">प्रश्न (हिंदी)</th>
                      <th className="px-3 py-2 text-left font-bold w-24">Category</th>
                      <th className="px-3 py-2 text-left font-bold w-24">Visible</th>
                      <th className="px-3 py-2 text-right font-bold w-44">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {faqs.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                          No FAQs yet. Add the first one above.
                        </td>
                      </tr>
                    )}
                    {faqs.map((f, idx) => (
                      <tr
                        key={f.id}
                        className={`border-b border-slate-100 ${idx % 2 ? 'bg-slate-50/60' : 'bg-white'}`}
                      >
                        <td className="px-3 py-2 font-mono text-slate-500">{f.sortOrder || idx + 1}</td>
                        <td className="px-3 py-2 text-navy-900 font-semibold">{f.questionEn || '—'}</td>
                        <td className="px-3 py-2 text-navy-900">{f.questionHi || '—'}</td>
                        <td className="px-3 py-2 text-slate-600">{f.category}</td>
                        <td className="px-3 py-2">
                          {f.isPublished ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                              Published
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-slate-400 text-white text-[10px] font-bold">
                              Hidden
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1 justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFaqId(f.id);
                                setFaqDraft({
                                  question_en: f.questionEn || '',
                                  answer_en: f.answerEn || '',
                                  question_hi: f.questionHi || '',
                                  answer_hi: f.answerHi || '',
                                  category: f.category || 'General',
                                  sort_order: f.sortOrder || 1,
                                  is_published: f.isPublished !== false,
                                });
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-bold text-[11px]"
                            >
                              ✏️ Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleFaq?.(f.id)}
                              className="px-2.5 py-1 rounded-lg bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold text-[11px]"
                            >
                              {f.isPublished ? '🙈 Hide' : '👁️ Show'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteFaq?.(f.id)}
                              className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 font-bold text-[11px]"
                            >
                              🗑️
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeModule === 'notification-sound' && (
            <div className="space-y-4 max-w-2xl">
              <h2 className="text-xl font-bold text-navy-900 uppercase">17. NOTIFICATION SOUND</h2>
              {/* The sound below only plays while this page is open. This
                  switch is what reaches the phone with the app closed. */}
              <div className="bg-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-3 text-xs">
                <div>
                  <div className="font-bold text-navy-900 text-sm">Device Notifications</div>
                  <p className="text-slate-500 mt-0.5">
                    Alerts the phone or laptop even when S$TT is closed. Turn this on once on each device you use.
                  </p>
                </div>
                <PushToggle role="admin" onToast={showToast} />
              </div>
              <div className="bg-white rounded-2xl border border-gold-500/40 p-5 shadow-sm space-y-4 text-xs">
                <div>
                  <div className="font-bold text-navy-900 text-sm">Alert Sound Preference</div>
                  <p className="text-slate-500 mt-0.5">
                    Plays automatically whenever a client sends a new order, domestic inquiry, or support message.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={alertSound}
                    onChange={(e) => {
                      const next = e.target.value;
                      setAlertSound(next);
                      localStorage.setItem('sstt_admin_alert_sound', next);
                      playNotificationSound(next);
                    }}
                    className="flex-1 min-w-[220px] px-3.5 py-2.5 border border-slate-300 rounded-xl bg-slate-50 font-bold text-navy-900"
                  >
                    {NOTIFICATION_SOUNDS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} — {s.desc}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => playNotificationSound(alertSound)}
                    className="px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold shadow"
                  >
                    🔊 Test Sound
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {NOTIFICATION_SOUNDS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setAlertSound(s.id);
                        localStorage.setItem('sstt_admin_alert_sound', s.id);
                        playNotificationSound(s.id);
                      }}
                      className={`text-left p-3 rounded-xl border transition ${
                        alertSound === s.id
                          ? 'bg-navy-900 text-gold-300 border-gold-500 font-bold shadow'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                      }`}
                    >
                      <div className="font-bold">{s.label}</div>
                      <div className={`text-[11px] mt-0.5 ${alertSound === s.id ? 'text-slate-300' : 'text-slate-500'}`}>
                        {s.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 20. DELETED / TRASH BOX -- what clients removed from their view */}
          {activeModule === 'trash-box' && (() => {
            // A client deleting a record takes it off their own screen and
            // nothing more: the row is never removed from the database, so
            // this is simply the admin's view of what they hid. Read-only
            // by design -- there is no restore, as the client asked.
            const rows = [
              ...buyOrders
                .filter((o) => o.deletedByClient)
                .map((o) => ({
                  item: o,
                  label: o.productId === 'aed' ? 'AED Sale' : 'USDT Sale',
                  amount: o.totalAmount,
                  detail: `${o.productName} (${Number(o.quantity || 0).toLocaleString('en-IN')})`,
                })),
              ...sellOrders
                .filter((sv) => sv.deletedByClient)
                .map((sv) => ({
                  item: sv,
                  label: sv.productId === 'aed' ? 'AED Purchase' : 'USDT Purchase',
                  amount: sv.totalInr,
                  detail: sv.type || '',
                })),
              ...domesticTransfers
                .filter((d) => d.deletedByClient)
                .map((d) => ({
                  item: d,
                  label: 'Domestic Transfer',
                  amount: d.amountInr,
                  detail: `${d.fromCity} \u2192 ${d.toCity}`,
                })),
            ];
            return (
              <div className="space-y-4">
                <h2 className="text-xl font-bold text-navy-900 uppercase">
                  20. DELETED / TRASH BOX ({rows.length})
                </h2>
                <div className="bg-white rounded-2xl border border-gold-500/40 p-3.5 shadow-sm text-xs text-slate-600">
                  Records a client has removed from their own portal. Nothing is deleted from the
                  database and nothing can be restored from here; the full record is still in its own
                  section, and this list clears with everything else on Sunday at 11:55 PM.
                </div>
                {rows.length === 0 ? (
                  <div className="p-6 bg-white rounded-2xl border border-slate-200 text-xs text-slate-500">
                    No client has deleted anything.
                  </div>
                ) : (
                  <div className="space-y-2 max-w-4xl">
                    {rows.map((r, idx) => (
                      <div
                        key={`${r.label}-${r.item.id}`}
                        className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-sm text-xs space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-xs font-extrabold text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                            <span className="font-mono font-bold px-2 py-0.5 rounded-lg bg-slate-700 text-white shrink-0">
                              {r.item.id}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-300 font-bold text-slate-700 shrink-0">
                              {r.label}
                            </span>
                            <span className="font-bold text-navy-900 text-sm truncate">{r.item.clientName}</span>
                            {r.detail && <span className="text-slate-600 font-semibold shrink-0">{r.detail}</span>}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="px-2 py-0.5 rounded-lg bg-slate-50 text-slate-700 font-bold border border-slate-200">
                              {formatINR(r.amount)}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-navy-900 font-bold border border-slate-200">
                              {r.item.status}
                            </span>
                          </div>
                        </div>
                        <TxTimestamps item={r.item} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* 19. COMPLETED TRANSACTIONS -- every settled deal in one place */}
          {activeModule === 'completed-transactions' && (() => {
            // Each completed record keeps its own section; this gathers
            // copies so the admin can reconcile without walking five
            // modules. The label is the module the row actually lives in,
            // which is the admin's own wording, not the client's.
            const rows = [
              ...buyOrders
                .filter((o) => o.status === 'Completed Sale')
                .map((o) => ({
                  item: o,
                  label: o.productId === 'aed' ? 'AED Sale' : 'USDT Sale',
                  tone: o.productId === 'aed' ? 'bg-amber-100 text-amber-900 border-amber-300'
                                               : 'bg-sky-100 text-sky-900 border-sky-300',
                  module: o.productId === 'aed' ? 'aed-sale' : 'usdt-sale',
                  open: () => (o.productId === 'aed' ? setSelectedAedSaleId(o.id) : setSelectedUsdtSaleId(o.id)),
                  amount: o.totalAmount,
                  detail: `${o.productName} (${Number(o.quantity || 0).toLocaleString('en-IN')})`,
                })),
              ...sellOrders
                .filter((sv) => sv.status === 'Completed Purchase')
                .map((sv) => ({
                  item: sv,
                  label: sv.productId === 'aed' ? 'AED Purchase' : 'USDT Purchase',
                  tone: sv.productId === 'aed' ? 'bg-rose-100 text-rose-900 border-rose-300'
                                               : 'bg-violet-100 text-violet-900 border-violet-300',
                  module: sv.productId === 'aed' ? 'aed-purchase' : 'usdt-purchase',
                  open: () => (sv.productId === 'aed' ? setSelectedAedPurchaseId(sv.id) : setSelectedUsdtPurchaseId(sv.id)),
                  amount: sv.totalInr,
                  detail: sv.type || '',
                })),
              ...domesticTransfers
                .filter((d) => d.status === 'Completed')
                .map((d) => ({
                  item: d,
                  label: 'Domestic Transfer',
                  tone: 'bg-emerald-100 text-emerald-900 border-emerald-300',
                  module: 'domestic-transfers',
                  open: () => setSelectedDtId(d.id),
                  amount: d.amountInr,
                  detail: `${d.fromCity} \u2192 ${d.toCity}`,
                })),
            ];
            // Newest settlement first. A row settled before the timestamp
            // columns existed has no completedAt, so it sorts to the end
            // rather than jumping to the top on an empty string.
            const order = (r) => r.item.completedAt || '';
            rows.sort((a, b) => (order(a) < order(b) ? 1 : order(a) > order(b) ? -1 : 0));

            const totals = rows.reduce((acc, r) => {
              acc[r.label] = (acc[r.label] || 0) + 1;
              return acc;
            }, {});

            return (
              <div className="space-y-4">
                <h2 className="text-xl font-bold text-navy-900 uppercase">
                  19. COMPLETED TRANSACTIONS ({rows.length})
                </h2>
                <div className="bg-white rounded-2xl border border-gold-500/40 p-3.5 shadow-sm text-xs space-y-2">
                  <p className="text-slate-600">
                    Every settled deal across AED, USDT and Domestic Transfers. Each one also stays in
                    its own section; nothing is moved here.
                  </p>
                  {rows.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(totals).map(([label, n]) => (
                        <span
                          key={label}
                          className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 font-bold text-navy-900"
                        >
                          {label}: {n}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {rows.length === 0 ? (
                  <div className="p-6 bg-white rounded-2xl border border-slate-200 text-xs text-slate-500">
                    No completed transactions yet. Settled deals appear here as soon as they complete.
                  </div>
                ) : (
                  <div className="space-y-2 max-w-4xl">
                    {rows.map((r, idx) => (
                      <div
                        key={`${r.module}-${r.item.id}`}
                        className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-sm text-xs space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-xs font-extrabold text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                            <span className="font-mono font-bold px-2 py-0.5 rounded-lg bg-navy-900 text-gold-300 shrink-0">
                              {r.item.id}
                            </span>
                            <span className={`px-2 py-0.5 rounded-full border font-bold shrink-0 ${r.tone}`}>
                              {r.label}
                            </span>
                            <span className="font-bold text-navy-900 text-sm truncate">{r.item.clientName}</span>
                            {r.detail && <span className="text-slate-600 font-semibold shrink-0">{r.detail}</span>}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                              {formatINR(r.amount)}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                // Open the record where it lives, for the
                                // times the admin does need the full order.
                                selectAdminModule(r.module);
                                r.open();
                              }}
                              className="px-3 py-1 rounded-xl bg-white hover:bg-slate-100 text-navy-900 border border-slate-300 font-bold text-[11px]"
                            >
                              Open in {r.label} →
                            </button>
                          </div>
                        </div>
                        <TxTimestamps item={r.item} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          </div>
        )}
      </section>

      {/* Floating Admin Chatbot Drawer */}
      <div className="fixed bottom-4 right-4 z-40">
        {chatDrawerOpen && activeDrawerClient ? (
          <div className="w-80 sm:w-96 bg-white rounded-2xl shadow-2xl border-2 border-gold-500 overflow-hidden text-xs">
            <div className="bg-navy-950 text-white px-4 py-2.5 flex justify-between items-center border-b border-gold-500/40">
              <div>
                <div className="font-bold text-gold-300 flex items-center gap-1.5">
                  <span>💬 Live Client Chatbot</span>
                  {unreadChatCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px]">
                      {unreadChatCount} New
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-300">Client: {activeDrawerClient.username}</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setActiveModule('chatbot-logs');
                    setChatDrawerOpen(false);
                    onMarkChatRead(activeDrawerClient.id);
                  }}
                  className="px-2 py-0.5 rounded bg-navy-800 text-gold-300 border border-gold-500/40 text-[10px] font-bold"
                >
                  Open All Logs
                </button>
                <button
                  onClick={() => {
                    setChatDrawerOpen(false);
                    onMarkChatRead(activeDrawerClient.id);
                  }}
                  className="text-slate-300 hover:text-white font-bold"
                >
                  ✕
                </button>
              </div>
            </div>
            <div ref={drawerChatRef} className="p-3 h-56 overflow-y-auto space-y-2 bg-slate-50">
              {activeDrawerMsgs.map((m) => (
                <div key={m.id} className={m.sender === 'user' ? 'text-left' : 'text-right'}>
                  <div
                    className={`inline-block max-w-[85%] px-3 py-1.5 rounded-xl text-left ${
                      m.sender === 'user'
                        ? 'bg-white border border-slate-300 text-slate-900 font-medium'
                        : m.sender === 'admin'
                        ? 'bg-navy-900 text-white'
                        : 'bg-amber-50 border border-amber-300 text-amber-950'
                    }`}
                  >
                    <span
                      className={`block text-[9px] font-bold ${
                        m.sender === 'admin' ? 'text-gold-300' : 'text-slate-500'
                      }`}
                    >
                      {m.sender === 'user'
                        ? `${m.clientName} (${m.source || 'Client'})`
                        : m.sender === 'admin'
                        ? 'Admin'
                        : 'Bot'}
                    </span>
                    {m.text}
                  </div>
                </div>
              ))}
            </div>
            <div className="p-2 border-t bg-white flex gap-1.5">
              <input
                value={drawerChatInput}
                onChange={(e) => setDrawerChatInput(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && drawerChatInput.trim()) {
                    const t = drawerChatInput.trim();
                    setDrawerChatInput('');
                    await onReplyChat(activeDrawerClient.id, t);
                  }
                }}
                placeholder={`Reply directly to ${activeDrawerClient.username}...`}
                className="flex-1 px-2.5 py-1.5 border rounded-xl"
              />
              <button
                onClick={async () => {
                  if (!drawerChatInput.trim()) return;
                  const t = drawerChatInput.trim();
                  setDrawerChatInput('');
                  await onReplyChat(activeDrawerClient.id, t);
                }}
                className="px-3 py-1.5 rounded-xl gold-gradient text-navy-950 font-bold"
              >
                Send
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => {
              setChatDrawerOpen(true);
              if (activeDrawerClient) onMarkChatRead(activeDrawerClient.id);
            }}
            className="px-4 py-2.5 rounded-full gold-gradient text-navy-950 font-bold text-xs shadow-xl border border-navy-900 flex items-center gap-1.5"
          >
            <span>💬 Admin Chatbot</span>
            {unreadChatCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold animate-pulse">
                {unreadChatCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Client View / Edit / Password Modal */}
      <ModalShell open={Boolean(clientModal)} onClose={() => setClientModal(null)}>
        {clientModal?.mode === 'view' && (
          <div className="space-y-3 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-bold text-navy-900 text-sm">
                {clientModal.client.username} ({clientModal.client.id})
              </h3>
              <button onClick={() => setClientModal(null)} className="text-slate-400 hover:text-slate-700 font-bold">
                ✕
              </button>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border space-y-1.5">
              <div><strong>Status:</strong> {clientModal.client.status}</div>
              <div><strong>Phone:</strong> {clientModal.client.phone}</div>
              <div><strong>Email:</strong> {clientModal.client.email}</div>
              <div><strong>Referred By:</strong> {clientModal.client.referredBy}</div>
              <div><strong>Group Name:</strong> {clientModal.client.groupName}</div>
              <div><strong>First Login Completed:</strong> {clientModal.client.firstLoginCompleted ? 'Yes' : 'Pending (Requires Username + Password + 4-Digit PIN)'}</div>
            </div>
            <div className="border-t pt-2.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <strong className="text-navy-900">Profile Change Records</strong>
                <span className="text-[11px] text-slate-500">{clientProfileLogs.length} record{clientProfileLogs.length === 1 ? '' : 's'}</span>
              </div>
              {loadingClientProfileLogs ? (
                <div className="text-[11px] text-slate-500">Loading change records...</div>
              ) : clientProfileLogs.length === 0 ? (
                <div className="text-[11px] text-slate-400">No profile changes recorded yet.</div>
              ) : (
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  {clientProfileLogs.map((log) => (
                    <div key={log.id} className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px]">
                      <div className="flex justify-between items-center gap-2">
                        <span className="font-bold text-navy-900">{log.fieldName}</span>
                        <span className="text-[10px] text-slate-500">{log.changedAt}</span>
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        {log.oldValue ? `${log.oldValue} → ` : ''}<strong className="text-navy-800">{log.newValue}</strong>
                        {log.changedBy ? ` (${log.changedBy})` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        {clientModal?.mode === 'edit' && (
          <div className="space-y-3 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-bold text-navy-900">Edit Client — {clientModal.client.username}</h3>
              <button onClick={() => setClientModal(null)} className="text-slate-400 hover:text-slate-700 font-bold">
                ✕
              </button>
            </div>
            <div>
              <label className="font-semibold">Name</label>
              <input
                value={clientModal.username}
                onChange={(e) => setClientModal((m) => ({ ...m, username: e.target.value }))}
                className="w-full px-3 py-2 border rounded-xl"
              />
            </div>
            <div>
              <label className="font-semibold">Phone</label>
              <input
                value={clientModal.phone}
                onChange={(e) => setClientModal((m) => ({ ...m, phone: e.target.value }))}
                className="w-full px-3 py-2 border rounded-xl"
              />
            </div>
            <div>
              <label className="font-semibold">Email</label>
              <input
                value={clientModal.email}
                onChange={(e) => setClientModal((m) => ({ ...m, email: e.target.value }))}
                className="w-full px-3 py-2 border rounded-xl"
              />
            </div>
            <div>
              <label className="font-semibold">Referred By</label>
              <input
                value={clientModal.referredBy}
                onChange={(e) => setClientModal((m) => ({ ...m, referredBy: e.target.value }))}
                className="w-full px-3 py-2 border rounded-xl"
              />
            </div>
            <div>
              <label className="font-semibold">Group</label>
              <select
                value={clientModal.groupName}
                onChange={(e) => setClientModal((m) => ({ ...m, groupName: e.target.value }))}
                className="w-full px-3 py-2 border rounded-xl bg-white"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.name}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="border-t pt-3 space-y-3">
              <p className="font-bold text-navy-900">
                Reset Login Credentials{' '}
                <span className="font-normal text-slate-500">(leave blank to keep the current one)</span>
              </p>
              <div>
                <label className="font-semibold">Reset Password</label>
                <div className="relative">
                  <input
                    type={editShowPass ? 'text' : 'password'}
                    value={clientModal.password}
                    onChange={(e) => setClientModal((m) => ({ ...m, password: e.target.value }))}
                    placeholder="Enter a new password for this client"
                    className="w-full pl-3 pr-10 py-2 border rounded-xl font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setEditShowPass((v) => !v)}
                    title={editShowPass ? 'Hide password' : 'Show password'}
                    aria-label={editShowPass ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-base leading-none"
                  >
                    {editShowPass ? '\uD83D\uDE48' : '\uD83D\uDC41\uFE0F'}
                  </button>
                </div>
              </div>
              <div>
                <label className="font-semibold">Reset 4-Digit PIN</label>
                <input
                  maxLength={4}
                  value={clientModal.pin}
                  onChange={(e) =>
                    setClientModal((m) => ({ ...m, pin: e.target.value.replace(/\D/g, '').slice(0, 4) }))
                  }
                  placeholder="Enter a new 4-digit PIN"
                  className="w-full px-3 py-2 border rounded-xl font-mono tracking-widest"
                />
              </div>
            </div>
            <button
              onClick={async () => {
                const newPin = (clientModal.pin || '').trim();
                const newPass = clientModal.password || '';
                // Warn instead of silently skipping a half-typed credential.
                if (newPin && !/^\d{4}$/.test(newPin)) {
                  showToast('\u26A0\uFE0F The new PIN must be exactly 4 digits.', 'error');
                  return;
                }
                if (newPass && newPass.length < 4) {
                  showToast('\u26A0\uFE0F The new password must be at least 4 characters.', 'error');
                  return;
                }
                await onUpdateClient(clientModal.client.id, {
                  username: clientModal.username,
                  phone: clientModal.phone,
                  email: clientModal.email,
                  referred_by: clientModal.referredBy,
                  group_name: clientModal.groupName,
                });
                if (newPass) {
                  await onChangeClientPassword(clientModal.client.id, newPass);
                }
                if (newPin) {
                  await onResetClientPin(clientModal.client.id, newPin);
                }
                setEditShowPass(false);
                setClientModal(null);
              }}
              className="w-full py-2 rounded-xl gold-gradient text-navy-950 font-bold"
            >
              Save Changes
            </button>
          </div>
        )}
      </ModalShell>

      {/* Token Pool View / Edit Modal */}
      <ModalShell open={Boolean(tokenPoolModal)} onClose={() => setTokenPoolModal(null)}>
        {tokenPoolModal?.mode === 'view' && (
          <div className="space-y-3 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-bold text-navy-900 text-sm">
                Token Details — {tokenPoolModal.token.serialNumber} {tokenPoolModal.token.returnedStar ? '★' : ''}
              </h3>
              <button onClick={() => setTokenPoolModal(null)} className="text-slate-400 hover:text-slate-700 font-bold">
                ✕
              </button>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border space-y-1.5 font-mono">
              <div><strong>1. Denomination:</strong> {tokenPoolModal.token.denomination}</div>
              <div><strong>2. Serial Number:</strong> {tokenPoolModal.token.serialNumber}</div>
              <div><strong>3. Name:</strong> {tokenPoolModal.token.name}</div>
              <div><strong>4. Mobile Number:</strong> {tokenPoolModal.token.mobile}</div>
              <div><strong>5. City:</strong> {tokenPoolModal.token.city}</div>
              <div><strong>6. Amount:</strong> {tokenPoolModal.token.amount}</div>
              <div><strong>7. Remarks:</strong> {tokenPoolModal.token.remarks}</div>
              <div><strong>Pool Status:</strong> {tokenPoolModal.token.status}</div>
            </div>
          </div>
        )}
        {tokenPoolModal?.mode === 'edit' && (
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-bold text-navy-900 text-sm">
                Edit Token — {tokenPoolModal.token.serialNumber}
              </h3>
              <button onClick={() => setTokenPoolModal(null)} className="text-slate-400 hover:text-slate-700 font-bold">
                ✕
              </button>
            </div>
            <div>
              <label className="font-semibold">1. Denomination</label>
              <input
                value={tokenPoolModal.token.denomination}
                onChange={(e) =>
                  setTokenPoolModal((m) => ({ ...m, token: { ...m.token, denomination: e.target.value } }))
                }
                className="w-full px-3 py-1.5 border rounded-lg"
              />
            </div>
            <div>
              <label className="font-semibold">2. Serial Number</label>
              <input
                value={tokenPoolModal.token.serialNumber}
                onChange={(e) =>
                  setTokenPoolModal((m) => ({ ...m, token: { ...m.token, serialNumber: e.target.value } }))
                }
                className="w-full px-3 py-1.5 border rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="font-semibold">3. Name</label>
              <input
                value={tokenPoolModal.token.name}
                onChange={(e) =>
                  setTokenPoolModal((m) => ({ ...m, token: { ...m.token, name: e.target.value } }))
                }
                className="w-full px-3 py-1.5 border rounded-lg"
              />
            </div>
            <div>
              <label className="font-semibold">4. Mobile Number</label>
              <input
                value={tokenPoolModal.token.mobile}
                onChange={(e) =>
                  setTokenPoolModal((m) => ({ ...m, token: { ...m.token, mobile: e.target.value } }))
                }
                className="w-full px-3 py-1.5 border rounded-lg"
              />
            </div>
            <div>
              <label className="font-semibold">5. City</label>
              <input
                value={tokenPoolModal.token.city}
                onChange={(e) =>
                  setTokenPoolModal((m) => ({ ...m, token: { ...m.token, city: e.target.value } }))
                }
                className="w-full px-3 py-1.5 border rounded-lg"
              />
            </div>
            <div>
              <label className="font-semibold">6. Amount</label>
              <input
                value={tokenPoolModal.token.amount}
                onChange={(e) =>
                  setTokenPoolModal((m) => ({ ...m, token: { ...m.token, amount: e.target.value } }))
                }
                className="w-full px-3 py-1.5 border rounded-lg"
              />
            </div>
            <div>
              <label className="font-semibold">7. Remarks</label>
              <input
                value={tokenPoolModal.token.remarks}
                onChange={(e) =>
                  setTokenPoolModal((m) => ({ ...m, token: { ...m.token, remarks: e.target.value } }))
                }
                className="w-full px-3 py-1.5 border rounded-lg"
              />
            </div>
            <button
              onClick={async () => {
                const t = tokenPoolModal.token;
                await onUpdateToken(t.id, {
                  denomination: t.denomination,
                  serial_number: t.serialNumber,
                  holder_name: t.name,
                  mobile: t.mobile,
                  city: t.city,
                  amount: t.amount,
                  remarks: t.remarks,
                });
                setTokenPoolModal(null);
              }}
              className="w-full py-2 rounded-xl gold-gradient text-navy-950 font-bold"
            >
              Save Token Changes
            </button>
          </div>
        )}
      </ModalShell>

      {/* Out of Stock Side Prompt Modal */}
      <ModalShell open={Boolean(stockPromptProduct)} onClose={() => setStockPromptProduct(null)}>
        {stockPromptProduct && (
          <div className="space-y-3.5 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-bold text-navy-900 text-sm uppercase">
                📦 Out of Stock — {stockPromptProduct.name}
              </h3>
              <button
                onClick={() => setStockPromptProduct(null)}
                className="text-slate-400 hover:text-slate-700 font-bold"
              >
                ✕
              </button>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Select which side to mark <strong>Out of Stock</strong>. Rates will remain visible on the Client Portal with a blinking status label.
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={async () => {
                  const prodId = stockPromptProduct.id;
                  setStockPromptProduct(null);
                  await onToggleProductSuspend(prodId, 'stock_status', {
                    selling_out_of_stock: true,
                    purchasing_out_of_stock: false,
                  });
                }}
                className="w-full text-left p-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 transition"
              >
                <div className="font-extrabold text-amber-950">📦 Selling Out of Stock Only</div>
                <div className="text-[11px] text-amber-800 mt-0.5">
                  Stops clients from buying from us (BUY rate); Buying from clients (SELL rate) stays open.
                </div>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const prodId = stockPromptProduct.id;
                  setStockPromptProduct(null);
                  await onToggleProductSuspend(prodId, 'stock_status', {
                    selling_out_of_stock: false,
                    purchasing_out_of_stock: true,
                  });
                }}
                className="w-full text-left p-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 transition"
              >
                <div className="font-extrabold text-amber-950">📦 Buying (Purchasing) Out of Stock Only</div>
                <div className="text-[11px] text-amber-800 mt-0.5">
                  Stops clients from selling to us (SELL rate); Selling to clients (BUY rate) stays open.
                </div>
              </button>

              {/* Shutting both sides from here is gone. It told a client
                  only that neither side was open, which is what suspending
                  the rates says plainly, and the two readings of the same
                  state were confusing the desk. To stop both, suspend the
                  rates. */}
              {(stockPromptProduct.sellingOutOfStock || stockPromptProduct.purchasingOutOfStock || !stockPromptProduct.isLive) && (
                <button
                  type="button"
                  onClick={async () => {
                    const prodId = stockPromptProduct.id;
                    setStockPromptProduct(null);
                    await onToggleProductSuspend(prodId, 'stock_status', {
                      selling_out_of_stock: false,
                      purchasing_out_of_stock: false,
                    });
                  }}
                  className="w-full text-center py-2.5 rounded-xl border border-emerald-400 bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition"
                >
                  ✅ Mark Both Sides In Stock
                </button>
              )}
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
}
