import React, { useEffect, useRef, useState } from 'react';
import { useChatAutoScroll } from '../utils/useChatAutoScroll';

export function OrderChatBox({
  title = '💬 Chat with Admin',
  badge = null,
  messages = [],
  placeholder = 'Type a message...',
  buttonLabel = 'Send',
  minimized = false,
  onMinimize,
  onMaximize,
  onSend,
  headerExtra = null,
}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  // Shown briefly after a send lands. Without it the button looked unchanged,
  // so clients tapped again and the same message went four or five times.
  const [justSent, setJustSent] = useState(false);
  // "Sending..." then "Sent to Admin" / "Sent to Client": the send button
  // already names the recipient, so the confirmation reuses that wording
  // rather than a bare "Sent" that leaves the client guessing.
  const sentLabel = /\bSend\b/i.test(buttonLabel)
    ? `✅ ${buttonLabel.replace(/\bSend\b/i, 'Sent')}`
    : '✅ Sent';
  const sentTimer = useRef(null);
  const mounted = useRef(true);
  // Jump to the newest message, and again when the box is re-opened.
  const listRef = useChatAutoScroll([messages.length, minimized]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (sentTimer.current) clearTimeout(sentTimer.current);
    };
  }, []);

  const handleSend = async () => {
    const txt = draft.trim();
    if (!txt || sending) return;
    setSending(true);
    setDraft('');
    try {
      await onSend(txt);
      if (!mounted.current) return;
      setJustSent(true);
      sentTimer.current = setTimeout(() => {
        if (mounted.current) setJustSent(false);
      }, 1800);
    } finally {
      if (mounted.current) setSending(false);
    }
  };

  return (
    // text-navy-900 on a white box: the panels this is dropped into often set
    // text-white on their container, and anything in here without a colour of
    // its own would inherit it and vanish.
    <div className="p-2.5 rounded-xl bg-white border border-amber-300 space-y-2 text-xs text-navy-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-navy-900 flex flex-wrap items-center gap-1.5">
          <span>{title}</span>
          {badge}
          {messages.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold">
              {messages.length}
            </span>
          )}
        </div>
        {(onMinimize || onMaximize) && (
          <div className="flex items-center gap-1 shrink-0">
            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                title="Minimize"
                className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold transition ${
                  minimized
                    ? 'bg-navy-900 text-gold-300 border-navy-900'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                }`}
              >
                — Minimize
              </button>
            )}
            {onMaximize && (
              <button
                type="button"
                onClick={onMaximize}
                title="Maximize"
                className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold transition ${
                  !minimized
                    ? 'bg-navy-900 text-gold-300 border-navy-900'
                    : 'bg-amber-50 hover:bg-amber-100 text-navy-900 border-amber-300'
                }`}
              >
                ⤢ Maximize
              </button>
            )}
          </div>
        )}
      </div>

      {!minimized && (
        <>
          {headerExtra}
          {messages.length > 0 ? (
            <div ref={listRef} className="space-y-1 max-h-32 overflow-y-auto">
              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`px-2.5 py-1.5 rounded-lg ${
                    m.sender === 'Admin'
                      ? 'bg-amber-50 text-navy-950 font-semibold border border-amber-200'
                      : 'bg-sky-50 text-sky-950 border border-sky-200'
                  }`}
                >
                  <strong>{m.sender}:</strong> {m.text}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-slate-400 italic">No messages yet. Start chatting below...</div>
          )}

          {onSend && (
            <div className="flex gap-1.5 pt-0.5">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSend();
                }}
                placeholder={placeholder}
                // text-navy-900 is not decoration. This box is dropped into
                // panels that set text-white on their container, and the
                // field has a near-white background, so without a colour of
                // its own the client types white on white and cannot see a
                // word of it.
                className="flex-1 px-2.5 py-1.5 border border-slate-200 rounded-lg bg-slate-50 text-navy-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-gold-500"
              />
              <button
                type="button"
                disabled={sending}
                onClick={handleSend}
                className="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {sending ? '⏳ Sending...' : justSent ? sentLabel : buttonLabel}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
