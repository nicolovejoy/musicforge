import type { ReactNode } from 'react';

// The kit's bordered chip (AKit.dc.html, "Labels and badges"). A badge is
// a hairline edge around a value, never a filled blob — a filled accent
// means an action in this system, and a badge is not one.
//
// `pill` exists for exactly one caller: the viewer's key chip. Everything
// else is square at the 4px control radius.
// Padding lives in SHAPE, not BASE: Tailwind emits `px-3` and
// `pl-[18px]` in the same layer and the winner is CSS source order, not
// the order of the class string, so a base `px-3` would fight the pill's
// asymmetric inset non-deterministically.
const BASE = 'inline-flex items-center gap-1.5 border h-11 font-medium';

const SHAPE = {
  chip: 'rounded-mcm px-3',
  pill: 'rounded-full pl-[18px] pr-3',
} as const;

const TONE = {
  ink: 'border-ink-strong text-ink-strong',
  muted: 'border-line-strong text-ink-muted',
  accent: 'border-accent-line text-accent-ink',
  danger: 'border-danger-line text-danger',
} as const;

export type BadgeShape = keyof typeof SHAPE;
export type BadgeTone = keyof typeof TONE;

export interface BadgeProps {
  children: ReactNode;
  shape?: BadgeShape;
  tone?: BadgeTone;
  className?: string;
}

export function Badge({ children, shape = 'chip', tone = 'ink', className = '' }: BadgeProps) {
  return <span className={`${BASE} ${SHAPE[shape]} ${TONE[tone]} ${className}`}>{children}</span>;
}
