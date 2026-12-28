import React, { useCallback, useEffect, useState } from 'react';
import {
  disablePush,
  enablePush,
  isPushActive,
  pushPermission,
  pushSupported,
} from '../utils/pushNotifications';

/**
 * One tap to receive notifications on the device itself.
 *
 * The browser will not grant permission without a real tap, so this is a
 * button rather than something that happens on load - and firing the prompt
 * on load is also penalised by Chrome and risks a permanent Block, which is
 * far harder to undo than a missed notification.
 *
 * Used by both portals, so it stays on a light card and takes its role from
 * the caller.
 */
export function PushToggle({ role = 'client', onToast }) {
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [permission, setPermission] = useState(() => pushPermission());

  const refresh = useCallback(async () => {
    setPermission(pushPermission());
    setActive(await isPushActive());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!pushSupported()) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
        🔕 This browser cannot show notifications when the app is closed.
        <span className="block text-slate-500">
          On iPhone, use Share → Add to Home Screen first.
        </span>
      </div>
    );
  }

  const turnOn = async () => {
    setBusy(true);
    const result = await enablePush(role);
    setBusy(false);
    await refresh();
    if (result.ok) onToast?.('🔔 Notifications are on for this device.', 'success');
    else onToast?.(result.reason, 'error');
  };

  const turnOff = async () => {
    setBusy(true);
    const result = await disablePush(role);
    setBusy(false);
    await refresh();
    if (result.ok) onToast?.('🔕 Notifications are off for this device.', 'info');
    else onToast?.(result.reason, 'error');
  };

  const blocked = permission === 'denied';

  return (
    <div
      className={`rounded-xl border px-3 py-2.5 ${
        active ? 'border-emerald-300 bg-emerald-50' : 'border-amber-300 bg-amber-50'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] leading-relaxed">
          <div className={`font-extrabold ${active ? 'text-emerald-900' : 'text-amber-900'}`}>
            {active ? '🔔 Notifications are ON for this device' : '🔕 Notifications are OFF for this device'}
          </div>
          <div className={active ? 'text-emerald-800' : 'text-amber-800'}>
            {active
              ? 'Alerts reach this phone even when the app is closed.'
              : blocked
                ? 'Blocked in your browser settings. Allow notifications for this site, then tap again.'
                : 'Turn this on to be alerted with the app closed. You only do this once per device.'}
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={active ? turnOff : turnOn}
          className={`px-3.5 py-2 rounded-xl font-extrabold text-[11px] shadow transition disabled:opacity-60 ${
            active
              ? 'bg-white border border-emerald-400 text-emerald-800 hover:bg-emerald-100'
              : 'bg-navy-900 hover:bg-navy-800 text-gold-300'
          }`}
        >
          {busy ? '⏳ Please wait...' : active ? 'Turn Off' : '🔔 Turn On Notifications'}
        </button>
      </div>
    </div>
  );
}

export default PushToggle;
