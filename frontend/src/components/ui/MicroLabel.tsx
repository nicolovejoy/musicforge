// The kit's mono micro-label: 11px, 0.08em tracking, uppercase, weight
// 500 (docs/mocks/2026-09-17-ux-overhaul/AKit.dc.html, every section
// caption). It is the one place uppercase is allowed in this system.
//
// The convention every primitive in this directory follows: variants are
// plain const objects of class strings, looked up by a union-typed prop,
// and composed with a template literal. No cva, no clsx, no cn() helper —
// the app has none and phase 1 does not add a dependency to get one.
// Caller className is appended last; class-list order does not guarantee
// precedence between conflicting Tailwind utilities.
const BASE = 'font-mono text-[11px] leading-[14px] font-medium tracking-[0.08em] uppercase';

const TONE = {
  muted: 'text-ink-muted',
  faint: 'text-ink-faint',
  accent: 'text-accent',
  danger: 'text-danger',
} as const;

export type MicroLabelTone = keyof typeof TONE;

export interface MicroLabelProps {
  children: React.ReactNode;
  tone?: MicroLabelTone;
  as?: 'span' | 'div';
  className?: string;
}

export function MicroLabel({
  children,
  tone = 'faint',
  as: Tag = 'span',
  className = '',
}: MicroLabelProps) {
  return <Tag className={`${BASE} ${TONE[tone]} ${className}`}>{children}</Tag>;
}
