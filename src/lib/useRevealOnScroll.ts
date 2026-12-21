import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** How far each list was revealed, so returning to it keeps its scroll height. */
const revealed = new Map<string, number>();

/**
 * Render a long list in steps: `count` items now, more as the end nears.
 *
 * For lists whose items differ in height and can expand, where a virtual grid
 * would have to measure and remember every item. Attach `sentinelRef` to an
 * element after the last item, inside `scroller`.
 */
export function useRevealOnScroll(
  key: string,
  total: number,
  scroller: RefObject<HTMLElement | null>,
  step = 24
): { count: number; sentinelRef: (node: HTMLElement | null) => void } {
  const [limit, setLimit] = useState(() => Math.max(step, revealed.get(key) ?? 0));
  const observer = useRef<IntersectionObserver | null>(null);
  const count = Math.min(limit, total);

  useEffect(() => { revealed.set(key, limit); }, [key, limit]);
  useEffect(() => () => observer.current?.disconnect(), []);

  // `limit` is a dependency on purpose: a new callback re-attaches the observer
  // after each step, so a screen the new items do not fill reveals more.
  const sentinelRef = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    if (!node || limit >= total) return;
    observer.current = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((current) => current + step);
    }, { root: scroller.current, rootMargin: '1200px 0px' });
    observer.current.observe(node);
  }, [limit, total, step, scroller]);

  return { count, sentinelRef };
}
