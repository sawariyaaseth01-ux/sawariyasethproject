import { useEffect, useRef } from 'react';

/**
 * Keeps a chat box showing its newest message.
 *
 * Every chat here is a short, fixed-height scroller and new messages are
 * appended at the bottom, so without this the view stays where it was and a
 * reply that has already arrived sits out of sight below the fold. Both sides
 * then re-send, which is how the same question ended up in a thread twice.
 *
 * Pass the ref to the scrolling element and the values that mean "there is
 * something new to look at" — normally the message count, plus whatever
 * reveals the box again, such as a minimized flag or the open thread's id.
 * The box is not rendered while it is collapsed, so the ref is null then and
 * the scroll simply runs on the render that brings it back.
 *
 * The jump is instant rather than smooth: a smooth scroll on every arriving
 * message animates the text away under the reader's eyes.
 */
export function useChatAutoScroll(deps = []) {
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    // deps are supplied by the caller: the message count and whatever else
    // puts a different conversation, or the same one, back on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return ref;
}
