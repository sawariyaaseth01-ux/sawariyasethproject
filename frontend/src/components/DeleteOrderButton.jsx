import React, { useEffect, useRef, useState } from 'react';

/**
 * Delete, behind a second tap.
 *
 * A client who raised ten enquiries in a day wants the nine they did not
 * go through with off their screen, rather than waiting for Sunday's
 * purge. Nothing in this portal asked before acting until now, and the
 * other buttons could afford that: this one ends an order, so a stray tap
 * on a phone would cost the client a real enquiry. The first tap arms it
 * and says so; the second carries it out. It disarms itself after a few
 * seconds, so a button left armed in a scrolled-past row cannot be set
 * off by a later tap meant for something else.
 */
export function DeleteOrderButton({ onDelete, label = '🗑️ Delete', className = '' }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const disarm = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (mounted.current) setArmed(false);
  };

  const handleClick = async (e) => {
    e.stopPropagation();
    if (busy) return;
    if (!armed) {
      setArmed(true);
      timer.current = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    setBusy(true);
    try {
      await onDelete?.();
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const base = 'px-2.5 py-1 rounded-xl text-[11px] font-bold border transition whitespace-nowrap';
  const look = busy
    ? 'bg-slate-200 text-slate-500 border-slate-300 cursor-not-allowed'
    : armed
    ? 'bg-rose-600 text-white border-rose-700 animate-pulse'
    : 'bg-white hover:bg-rose-50 text-rose-700 border-rose-300';

  return (
    <button type="button" disabled={busy} onClick={handleClick} className={`${base} ${look} ${className}`}>
      {busy ? '⏳ Deleting...' : armed ? '⚠️ Tap again to delete' : label}
    </button>
  );
}
