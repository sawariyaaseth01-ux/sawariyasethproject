import { useCallback, useRef } from 'react';

/**
 * How fast a notice should travel across its box, in pixels per second.
 *
 * The marquee used to run for a fixed sixteen seconds however much text it
 * carried. One flyer covered 1089px in that time and two covered 1621px, so
 * adding a second notice made the first one scroll half again as fast, and a
 * third made it twice as fast. 68 px/sec is the pace a single flyer has
 * always moved at, so one flyer looks exactly as it did and the rest slow
 * down to match it instead of racing.
 */
const FLYER_PX_PER_SEC = 68;

/** Never shorter than this, so a very short notice is not a blink. */
const MIN_SECONDS = 8;

/**
 * A ref to put on a .flyer-marquee-wrap. It sets the animation duration from
 * how far the text actually has to travel, and keeps it right as flyers are
 * added or removed, as fonts finish loading, and as the box changes width on
 * a rotate or a resize.
 */
export function useFlyerMarqueeSpeed() {
  const teardown = useRef(null);

  return useCallback((wrap) => {
    if (teardown.current) {
      teardown.current();
      teardown.current = null;
    }
    if (!wrap || typeof ResizeObserver === 'undefined') return;

    const apply = () => {
      const track = wrap.querySelector('.flyer-marquee-track');
      if (!track) return;
      // The text enters from the right edge and leaves past the left, so it
      // covers the width of the box plus the width of itself.
      const travel = wrap.clientWidth + track.scrollWidth;
      if (travel <= 0) return;
      const seconds = Math.max(MIN_SECONDS, travel / FLYER_PX_PER_SEC);
      wrap.style.setProperty('--flyer-marquee-duration', `${seconds.toFixed(2)}s`);
    };

    apply();

    // The box resizing changes the distance; so does the text itself growing
    // when another flyer is published, which only the mutation observer sees
    // because the box keeps its width either way.
    const ro = new ResizeObserver(apply);
    ro.observe(wrap);
    const mo = new MutationObserver(apply);
    mo.observe(wrap, { childList: true, subtree: true, characterData: true });

    teardown.current = () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
}
