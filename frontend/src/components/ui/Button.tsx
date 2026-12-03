// The kit's button anatomy (AKit.dc.html, "Buttons"): 44px tall, 4px
// radius, 16px side padding, a 14px/20px label. Ruling 10 and 11:
//
//   primary   outlined ink, label 600 — the default action on a screen
//   secondary outlined at the border tone, label 500 — Cancel
//   ghost     no border, underlined at the border tone — Skip
//   action    FILLED ember — reserved for actions like Follow, and the
//             only variant that may be a filled accent. A selected option
//             is an ember OUTLINE with ink text, which is Row's business,
//             not a Button variant.
//   danger    outlined in the one danger red
//
// Disabled is a dotted border at the faint tier, never `opacity-50`: a
// faded control reads as "still loading" on paper.
const BASE =
  'inline-flex items-center justify-center whitespace-nowrap rounded-mcm ' +
  'border transition-colors disabled:cursor-not-allowed';

const VARIANT = {
  primary:
    'border-ink-strong text-ink-strong bg-transparent font-semibold ' +
    'hover:bg-ink-strong hover:text-ground',
  secondary:
    'border-line-strong text-ink-strong bg-transparent font-medium ' +
    'hover:bg-surface',
  ghost:
    'border-transparent text-ink-strong bg-transparent font-medium ' +
    'underline decoration-line-strong underline-offset-4 hover:decoration-ink-strong',
  action:
    'border-accent-strong bg-accent-strong text-on-accent font-semibold ' +
    'hover:bg-accent-press hover:border-accent-press',
  danger:
    'border-danger text-danger bg-transparent font-semibold ' +
    'hover:bg-danger hover:text-on-accent',
} as const;

const SIZE = {
  sm: 'h-9 px-3 text-sm leading-5',
  md: 'h-11 px-4 text-sm leading-5',
  lg: 'h-12 px-5 text-base leading-6',
} as const;

/** Overrides every variant, so a disabled action button is not still ember. */
const DISABLED = 'border-dotted border-ink-faint text-ink-faint bg-transparent font-medium';

export type ButtonVariant = keyof typeof VARIANT;
export type ButtonSize = keyof typeof SIZE;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, React.RefAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  disabled = false,
  children,
  ...rest
}: ButtonProps) {
  const look = disabled ? DISABLED : VARIANT[variant];
  return (
    <button type={type} disabled={disabled} className={`${BASE} ${SIZE[size]} ${look} ${className}`} {...rest}>
      {children}
    </button>
  );
}
