import React, { useEffect, useState } from 'react';
import { api } from '../api';
import {
  copyTextToClipboard,
  downloadTokenOrProofImage,
  format7FieldTokenText,
  shareScannerAndWalletViaWhatsApp,
  shareTokenOrProofViaWhatsApp,
  shareTokenTextViaWhatsApp,
} from '../utils/helpers';

export function ModalShell({ open, onClose, children }) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-navy-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-gold-500/40 p-5">
        {children}
      </div>
    </div>
  );
}

export function SevenFieldTokenModal({ modal, onClose, showToast }) {
  if (!modal) return null;
  const formatted = format7FieldTokenText(modal.token);
  return (
    <ModalShell open={Boolean(modal)} onClose={onClose}>
      <div className="space-y-3 text-xs">
        <div className="flex justify-between items-center border-b pb-2">
          <h3 className="font-bold text-navy-900 text-sm">{modal.title}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 font-mono text-slate-800">
          <div><strong>1. Denomination:</strong> {modal.token.denomination || '-'}</div>
          <div><strong>2. Serial:</strong> {modal.token.serial || '-'}</div>
          <div><strong>3. Name:</strong> {modal.token.name || '-'}</div>
          <div><strong>4. Mobile number:</strong> {modal.token.mobile || '-'}</div>
          <div><strong>5. City:</strong> {modal.token.city || '-'}</div>
          <div><strong>6. Amount:</strong> {modal.token.amount || '-'}</div>
          <div><strong>7. Remark:</strong> {modal.token.remark || '-'}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => copyTextToClipboard(formatted, 'Token', showToast)}
            className="flex-1 py-2 rounded-xl gold-gradient text-navy-950 font-bold"
          >
            📋 Copy Token Details
          </button>
          <button
            onClick={() => shareTokenTextViaWhatsApp(formatted, modal.title, showToast)}
            className="flex-1 py-2 rounded-xl bg-emerald-600 text-white font-bold"
          >
            📲 Share via WhatsApp
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function PhotoViewerModal({ modal, onClose, showToast }) {
  if (!modal) return null;
  return (
    <ModalShell open={Boolean(modal)} onClose={onClose}>
      <div className="space-y-3 text-xs">
        <div className="flex justify-between items-center border-b pb-2">
          <div>
            <h3 className="font-bold text-navy-900 text-sm">{modal.title}</h3>
            <div className="text-[11px] text-slate-500">{modal.subtitle}</div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <div className="p-3 rounded-xl bg-slate-900 text-center">
          {modal.previewUrl ? (
            <img
              src={modal.previewUrl}
              alt={modal.fileName}
              className="max-h-80 mx-auto rounded-lg border border-gold-400 object-contain"
            />
          ) : (
            <div className="py-12 text-gold-300 font-mono">🖼️ Attached Image File: {modal.fileName}</div>
          )}
        </div>
        <div className="space-y-0.5 text-[11px] text-slate-600 font-mono">
          {modal.location && (
            <div className="text-navy-900 font-bold truncate">Location: {modal.location}</div>
          )}
          <div className="truncate">File: {modal.fileName}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() =>
              downloadTokenOrProofImage(modal.fileName, modal.previewUrl, modal.title, modal.subtitle, showToast)
            }
            className="flex-1 py-2 rounded-xl gold-gradient text-navy-950 font-bold"
          >
            ⬇️ Download Image
          </button>
          <button
            onClick={() =>
              modal.rawWalletAddress
                ? shareScannerAndWalletViaWhatsApp({
                    fileName: modal.fileName,
                    previewUrl: modal.previewUrl,
                    walletAddress: modal.rawWalletAddress,
                    showToast,
                  })
                : shareTokenOrProofViaWhatsApp(
                    modal.title,
                    modal.subtitle,
                    modal.fileName,
                    modal.previewUrl,
                    showToast,
                    modal.location || ''
                  )
            }
            className="flex-1 py-2 rounded-xl bg-emerald-600 text-white font-bold"
          >
            📲 Share via WhatsApp
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function ImageReviewModal({ modal, onClose, showToast }) {
  const [activeFile, setActiveFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [fullView, setFullView] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setActiveFile(modal?.file || null);
    setFullView(false);
    setEditMode(false);
    setSubmitting(false);
  }, [modal]);

  useEffect(() => {
    if (!activeFile) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(activeFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [activeFile]);

  if (!modal || !activeFile) return null;

  const rotateImage = () => {
    if (!previewUrl) return;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.height;
      canvas.height = img.width;
      const ctx = canvas.getContext('2d');
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      const mime = activeFile.type && activeFile.type.startsWith('image/') ? activeFile.type : 'image/png';
      canvas.toBlob(
        (blob) => {
          if (!blob) return;
          const nextFile = new File([blob], activeFile.name || 'edited-image.png', { type: mime });
          setActiveFile(nextFile);
          showToast && showToast('↻ Image rotated 90°.', 'info');
        },
        mime,
        0.92
      );
    };
    img.src = previewUrl;
  };

  const replaceWithFile = (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) {
      setActiveFile(f);
      setEditMode(false);
      showToast && showToast(`🖼️ Replaced image with ${f.name}`, 'info');
    }
  };

  const handleSubmit = async () => {
    if (!activeFile || submitting) return;
    setSubmitting(true);
    try {
      await modal.onConfirm(activeFile);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell open={Boolean(modal)} onClose={() => !submitting && onClose()}>
      <div className="space-y-3 text-xs">
        <div className="flex justify-between items-center border-b pb-2">
          <div className="min-w-0">
            <h3 className="font-bold text-navy-900 text-sm truncate">
              🖼️ Confirm Image Upload — {modal.label || 'Selected Image'}
            </h3>
            <div className="text-[11px] text-slate-500 font-mono truncate">
              {activeFile.name} ({Math.max(1, Math.round(activeFile.size / 1024))} KB)
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 font-bold text-base px-1"
          >
            ✕
          </button>
        </div>

        <div
          className={`p-3 rounded-xl bg-slate-900 text-center transition-all ${
            fullView ? 'max-h-[70vh] overflow-auto' : ''
          }`}
        >
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={activeFile.name}
              className={`mx-auto rounded-lg border border-gold-400 object-contain ${
                fullView ? 'max-h-[65vh] w-auto' : 'max-h-60'
              }`}
            />
          ) : (
            <div className="py-10 text-gold-300 font-mono">Loading preview...</div>
          )}
        </div>

        {editMode && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
            <div className="font-bold text-navy-900">
              ✏️ Edit Selected Image (Swap wrong file or rotate):
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="px-3 py-1.5 rounded-lg bg-navy-900 text-gold-300 font-bold cursor-pointer">
                📁 Choose Different Image
                <input type="file" accept="image/*" onChange={replaceWithFile} className="hidden" />
              </label>
              <label className="px-3 py-1.5 rounded-lg bg-white border border-navy-800 text-navy-900 font-bold cursor-pointer">
                📷 Retake Photo
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={replaceWithFile}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={rotateImage}
                className="px-3 py-1.5 rounded-lg bg-amber-200 hover:bg-amber-300 text-amber-950 font-bold"
              >
                ↻ Rotate 90°
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={() => setFullView((v) => !v)}
            className={`py-2.5 rounded-xl font-extrabold border transition ${
              fullView
                ? 'bg-navy-900 text-gold-300 border-gold-500'
                : 'bg-slate-100 hover:bg-slate-200 text-navy-900 border-slate-300'
            }`}
          >
            {fullView ? '👁️ EXIT VIEW' : '👁️ VIEW'}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => setEditMode((e) => !e)}
            className={`py-2.5 rounded-xl font-extrabold border transition ${
              editMode
                ? 'bg-amber-500 text-navy-950 border-amber-600'
                : 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-300'
            }`}
          >
            ✏️ EDIT
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="py-2.5 rounded-xl gold-gradient text-navy-950 font-extrabold shadow hover:opacity-95 disabled:opacity-60"
          >
            {submitting ? '⏳ Uploading...' : '✅ SUBMIT'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function ClientProfileModal({ open, client, onClose, onSave, showToast }) {
  const [email, setEmail] = useState(client?.email || '');
  const [phone, setPhone] = useState(client?.phone || '');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [profileLogs, setProfileLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    if (!open || !client) return;
    setEmail(client.email || '');
    setPhone(client.phone || '');
    setPassword('');
    setPin('');
    let active = true;
    setLoadingLogs(true);
    api
      .getClientProfileLogs()
      .then((res) => {
        if (active) setProfileLogs(res?.logs || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingLogs(false);
      });
    return () => {
      active = false;
    };
  }, [open, client?.uuid, client?.email, client?.phone]);

  if (!open || !client) return null;

  const handleSave = async () => {
    if (pin && !/^\d{4}$/.test(pin.trim())) {
      showToast('4-Digit PIN must be exactly 4 numeric digits.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await onSave({
        email: email.trim(),
        phone: phone.trim(),
        password: password || undefined,
        pin: pin.trim() || undefined,
      });
      if (res) {
        if (res.profileLogs) setProfileLogs(res.profileLogs);
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} onClose={onClose}>
      <div className="space-y-4 text-xs">
        <div className="flex justify-between items-center border-b pb-2">
          <h3 className="font-bold text-navy-900 text-sm">Client Profile & Security Settings</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <div className="space-y-2.5">
          <div>
            <label className="block font-semibold mb-1">Client Name</label>
            <input type="text" value={client.username} readOnly className="w-full px-3 py-2 border rounded-xl bg-slate-50" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Mobile Number</label>
            <input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
          </div>
          <div>
            <label className="block font-semibold mb-1">New Password (leave blank to keep current)</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter new password..."
              className="w-full px-3 py-2 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">New 4-Digit Quick PIN (leave blank to keep current)</label>
            <input
              maxLength={4}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="w-full px-3 py-2 border rounded-xl font-mono text-center tracking-widest"
            />
          </div>
        </div>
        <button
          disabled={saving}
          onClick={handleSave}
          className="w-full py-2.5 rounded-xl gold-gradient text-navy-950 font-bold disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save Profile Settings'}
        </button>

        <div className="border-t pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-navy-900">Saved Change History</span>
            <span className="text-[11px] text-slate-500">{profileLogs.length} record{profileLogs.length === 1 ? '' : 's'}</span>
          </div>
          {loadingLogs ? (
            <div className="text-[11px] text-slate-500">Loading change history...</div>
          ) : profileLogs.length === 0 ? (
            <div className="text-[11px] text-slate-400">No profile changes recorded yet.</div>
          ) : (
            <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
              {profileLogs.map((log) => (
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
    </ModalShell>
  );
}

export function MobileAppDownloadModal({ open, onClose, deferredPrompt, onClearPrompt, showToast }) {
  if (!open) return null;
  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) ||
    // iPadOS 13+ reports itself as a Mac; the touch point count gives it away.
    (/Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  // In-app browsers (WhatsApp, Instagram, Facebook, Telegram) cannot add to the
  // home screen at all. Without this warning the user just thinks it is broken.
  const isInAppBrowser = /FBAN|FBAV|Instagram|Line|WhatsApp|Telegram|wv\)/i.test(ua);
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true);
  const APK_URL = '/SSTT.apk';
  const APK_SIZE = '2.1 MB';
  const APK_VERSION = '1.0.0';

  const handleNativeInstall = async () => {
    if (!deferredPrompt) {
      showToast &&
        showToast(
          isIOS
            ? '📲 On iPhone/iPad: tap Share (⬆️) in Safari and select "Add to Home Screen".'
            : '📲 Open Chrome menu (⋮) → tap "Install app" or "Add to Home screen".',
          'info'
        );
      return;
    }
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        showToast && showToast('✅ S$TT Mobile App installed! Launch it directly from your Home Screen.', 'success');
        onClearPrompt && onClearPrompt();
        onClose();
      }
    } catch {
      showToast && showToast('Use browser menu → "Add to Home screen" to install.', 'info');
    }
  };

  const handleDownloadApk = () => {
    const link = document.createElement('a');
    link.href = APK_URL;
    link.download = 'SSTT.apk';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast &&
      showToast('\u2B07\uFE0F Downloading S$TT.apk — open it from your Downloads to install.', 'success');
  };

  return (
    <ModalShell open={open} onClose={onClose}>
      <div className="space-y-3.5 text-xs">
        <div className="flex justify-between items-center border-b pb-2.5">
          <div>
            <h3 className="font-bold text-navy-900 text-base">📱 Get the S$TT App</h3>
            <p className="text-[11px] text-slate-500">Install it on your Home Screen for one-tap access</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 font-bold text-base">✕</button>
        </div>

        {isStandalone && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 font-semibold">
            ✅ You are already running the installed S$TT App.
          </div>
        )}

        {isInAppBrowser && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-400 text-amber-950 space-y-1">
            <div className="font-bold">⚠️ Open this page in your browser first</div>
            <p className="leading-relaxed">
              You opened this link inside another app (WhatsApp, Telegram, Instagram). Those
              cannot install apps. Tap the <strong>⋮</strong> or <strong>Share</strong> icon and choose{' '}
              <strong>Open in {isIOS ? 'Safari' : 'Chrome'}</strong>, then try again.
            </p>
          </div>
        )}

        {!isStandalone && (
          <div className="p-3.5 rounded-2xl bg-navy-900 text-white border border-gold-500/40 space-y-2.5">
            <div className="font-bold text-gold-300 text-sm">Install on this device</div>
            <p className="text-slate-200 leading-relaxed">
              Stay signed in and unlock with your 4-Digit PIN, without typing the website address each time.
            </p>
            <button
              type="button"
              onClick={handleNativeInstall}
              className="w-full py-2.5 px-3 rounded-xl gold-gradient text-navy-950 font-extrabold shadow"
            >
              {deferredPrompt
                ? '📲 Install App Now →'
                : isIOS
                ? '🍎 How to add on iPhone / iPad'
                : '🤖 How to install'}
            </button>
          </div>
        )}

        {isIOS ? (
          <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 space-y-1.5">
            <div className="font-bold text-sky-900">🍎 iPhone / iPad — 3 steps in Safari</div>
            <ol className="list-decimal pl-4 space-y-1 text-sky-950">
              <li>Make sure this page is open in <strong>Safari</strong>.</li>
              <li>
                Tap the <strong>Share</strong> icon <span className="font-mono">[↑]</span>{' '}
                — bottom bar on iPhone, top-right on iPad.
              </li>
              <li>Scroll down, tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            </ol>
            <p className="text-[11px] text-sky-800 pt-1 border-t border-sky-200">
              Apple does not allow websites to install apps automatically, so these steps must be
              done by hand. There is no Android-style one-tap install on iPhone or iPad.
            </p>
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1">
            <div className="font-bold text-emerald-900">🤖 Android / Computer (Chrome, Edge)</div>
            <ol className="list-decimal pl-4 space-y-0.5 text-emerald-950">
              <li>Tap <strong>Install App Now</strong> above.</li>
              <li>Confirm <strong>Install</strong> in the pop-up.</li>
              <li>Open <strong>S$TT</strong> from your Home Screen.</li>
            </ol>
            <p className="text-[11px] text-emerald-800">
              No pop-up? Use the browser menu <strong>⋮</strong> → <strong>Install app</strong>.
            </p>
          </div>
        )}

        {!isIOS && (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-300 space-y-2">
            <div className="font-bold text-navy-900">📦 Android APK file (shareable)</div>
            <p className="text-slate-700 leading-relaxed">
              Prefer a file you can forward on WhatsApp or Telegram? Download the signed APK.
              Android will ask you to allow installing from this source — that is normal for
              apps not installed from the Play Store.
            </p>
            <button
              type="button"
              onClick={handleDownloadApk}
              className="w-full py-2.5 px-3 rounded-xl bg-navy-800 hover:bg-navy-700 text-gold-300 border border-gold-500/40 font-bold"
            >
              ⬇️ Download S$TT.apk — {APK_SIZE}
            </button>
            <p className="text-[10px] text-slate-500 font-mono break-all">
              v{APK_VERSION} • live.sstt.app • Android 7.0+
            </p>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
