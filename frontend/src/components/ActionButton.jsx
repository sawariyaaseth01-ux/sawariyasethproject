import React, { useEffect, useRef, useState } from 'react';

/**
 * A submit button that cannot be fired twice, and that says what it is doing.
 *
 * Clients were tapping "Send Request to Admin" again and again because nothing
 * on screen acknowledged the first tap, which sent the same request four or
 * five times. This disables itself for the whole round trip and reports
 * progress, so there is no silent gap to tap into.
 *
 * `onClick` may be async; the button stays busy until it settles.
 */
export function ActionButton({
  onClick,
  children,
  busyLabel = '⏳ Sending...',
  doneLabel = '✅ Sent',
  doneMs = 1800,
  className = '',
  disabled = false,
  type = 'button',
  ...rest
}) {
  const [phase, setPhase] = useState('idle'); // 'idle' | 'busy' | 'done'
  const mounted = useRef(true);
  const resetTimer = useRef(null);

  useEffect(() => {
    // Set on every mount, not just the first: React's development double-mount
    // runs the cleanup in between, and a stale `false` here would freeze the
    // button on "Sending..." forever.
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, []);

  const handleClick = async (event) => {
    if (phase === 'busy' || disabled) return;
    setPhase('busy');
    try {
      const result = await onClick?.(event);
      if (!mounted.current) return;
      // A handler that reports failure by returning null or false, rather
      // than by throwing, must not leave the button saying "Sent". The app's
      // wrapAction catches the error itself and returns null, so a refused
      // request used to show a red toast and a green "Sent to Admin" side by
      // side, and the client was left waiting on a reply to something that
      // was never sent. Only an explicit null or false counts: the many
      // handlers that return nothing at all still read as success.
      if (result === null || result === false) {
        setPhase('idle');
        return;
      }
      setPhase('done');
      resetTimer.current = setTimeout(() => {
        if (mounted.current) setPhase('idle');
      }, doneMs);
    } catch {
      // Let the caller's own toast explain the failure; just free the button
      // so the client can correct something and try again.
      if (mounted.current) setPhase('idle');
    }
  };

  return (
    <button
      type={type}
      disabled={disabled || phase === 'busy'}
      onClick={handleClick}
      className={`${className} disabled:opacity-60 disabled:cursor-not-allowed`}
      {...rest}
    >
      {phase === 'busy' ? busyLabel : phase === 'done' ? doneLabel : children}
    </button>
  );
}
