import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/**
 * Whether `row` is within `margin` of `root`'s visible area (default: one and a half screens either way),
 * by one IntersectionObserver on the row. Without IntersectionObserver the answer is always true.
 */
export function useNearViewport(
  row: RefObject<Element | null>,
  root: RefObject<Element | null>,
  margin = '150% 0px',
): boolean {
  const supported = typeof IntersectionObserver !== 'undefined';
  const [near, setNear] = useState(!supported);

  useEffect(() => {
    const el = row.current;
    if (!supported || !el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const latest = entries[entries.length - 1];
        if (latest) setNear(latest.isIntersecting);
      },
      { root: root.current, rootMargin: margin },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [row, root, margin, supported]);

  return near;
}
