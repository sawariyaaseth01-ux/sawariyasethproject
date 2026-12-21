import React, { useEffect, useState } from 'react';
import { api } from '../api';
import {
  copyTextToClipboard,
  downloadTokenOrProofImage,
  format7FieldTokenText,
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
        <div className="text-[11px] text-slate-600 font-mono truncate">File: {modal.fileName}</div>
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
              shareTokenOrProofViaWhatsApp(modal.title, modal.subtitle, modal.fileName, modal.previewUrl, showToast)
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
