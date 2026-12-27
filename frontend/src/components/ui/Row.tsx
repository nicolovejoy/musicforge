// The ruled list row (AKit.dc.html, "List row"): at least 60px tall (it
// grows with large text), 12px side padding, one hairline rule beneath it.
// Rows replace cards for lists — no shadow, no radius, no fill at rest.
//
// Selected is a 2px ember OUTLINE with ink text at 600 (ruling 11, which
// overrode the mock author's ink-fill recommendation). The outline is
// inset via a negative offset rather than drawn as `border-2`, so a
// selection never changes the row's height. `outline-offset-[-2px]` is an
// arbitrary value on purpose: it renders identically on every Tailwind 3
// minor, unlike the negative-utility spelling.
const BASE =
  'flex min-h-[60px] w-full items-center justify-between gap-6 px-3 text-left ' +
  'border-b border-line transition-colors';

const STATE = {
  rest: 'bg-transparent text-ink hover:bg-surface',
  selected:
    'bg-transparent text-ink-strong font-semibold ' +
    'outline outline-2 outline-offset-[-2px] outline-accent-strong',
} as const;

// The app-wide :focus-visible rule uses the outline shorthand. A selected
// clickable row reasserts its inset selection outline at focus-visible
// specificity, then adds the keyboard focus indicator outside it as a ring.
const SELECTED_BUTTON_FOCUS =
  'focus-visible:outline focus-visible:outline-2 ' +
  'focus-visible:outline-offset-[-2px] focus-visible:outline-accent-strong ' +
  'focus-visible:ring-2 focus-visible:ring-focus ' +
  'focus-visible:ring-offset-2 focus-visible:ring-offset-ground';

export type RowState = keyof typeof STATE;

export interface RowProps {
  children: React.ReactNode;
  state?: RowState;
  onClick?: () => void;
  ariaLabel?: string;
  className?: string;
}

export function Row({ children, state = 'rest', onClick, ariaLabel, className = '' }: RowProps) {
  const selectedButtonFocus = onClick && state === 'selected' ? SELECTED_BUTTON_FOCUS : '';
  const classes = `${BASE} ${STATE[state]} ${selectedButtonFocus} ${className}`;
  if (!onClick) {
    return <div className={classes}>{children}</div>;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-current={state === 'selected' ? true : undefined}
      className={classes}
    >
      {children}
    </button>
  );
}
