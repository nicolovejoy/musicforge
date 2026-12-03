// The kit's toast (AKit.dc.html, "Toast"): a 44px inverted bar — ink
// ground, a label in the page's own ground colour, 4px radius, a 20px
// leading glyph. The inversion is the whole signal; it carries no border.
// 44px is one line; a longer message wraps and the bar grows with it (#730),
// so no line ever sits outside the ink. Place it with TOAST_DOCK (toastDock.ts).
//
// role="status" + aria-live="polite": a confirmation must reach a screen
// reader without stealing focus from whatever the player is doing.
const BASE = 'inline-flex min-h-11 items-center gap-2.5 rounded-mcm py-[11px] pl-3.5 pr-[18px] text-[15px] leading-[22px]';

const TONE = {
  ink: 'bg-ink-strong text-ground',
  danger: 'bg-danger-strong text-on-accent',
} as const;

export type ToastTone = keyof typeof TONE;

export interface ToastProps {
  children: React.ReactNode;
  tone?: ToastTone;
  leading?: React.ReactNode;
}

export function Toast({ children, tone = 'ink', leading }: ToastProps) {
  return (
    <div role="status" aria-live="polite" className={`${BASE} ${TONE[tone]}`}>
      {leading && <span aria-hidden="true" className="flex-none">{leading}</span>}
      <span>{children}</span>
    </div>
  );
}
