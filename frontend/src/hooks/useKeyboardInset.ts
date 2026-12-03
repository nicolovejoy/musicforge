import { useEffect, useState } from 'react';
import { computeKeyboardInset } from './keyboardInsetLogic';

/**
 * Extra bottom offset (px) to keep a `position: fixed; bottom: 0` panel above
 * an on-screen keyboard. 0 whenever there is no keyboard, no
 * `visualViewport` support (jsdom/happy-dom included — tests always see 0),
 * or nothing to compensate for — safe to spread into a `transform` unguarded.
 * See `keyboardInsetLogic.ts` for the math and its caveats.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(computeKeyboardInset(window.innerHeight, vv.height, vv.offsetTop));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  return inset;
}
