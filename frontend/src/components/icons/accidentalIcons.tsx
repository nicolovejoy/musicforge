import type { SVGProps } from 'react';

/**
 * Flat and sharp glyphs for the chart toolbar's key chip.
 *
 * Drawn on Phosphor's 256-unit grid at its "bold" stroke (24 units), sized
 * with `1em` like the react-icons/pi glyphs around them, so giving one the
 * chip's own font-size class (`text-[19px]` today) puts it at the cap height
 * of the letter beside it — no hard-coded pixel size to keep in step. The
 * app's typeface (Instrument Sans) has no ♭/♯, and a fallback-font accidental sits
 * visibly off-weight next to the letter — hence SVG.
 */
const common = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 256 256',
  width: '1em',
  height: '1em',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 26,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: 'false',
} as const;

export function FlatIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...props}>
      <path d="M100 32v184" />
      <path d="M100 216c40-16 74-48 68-80-6-28-42-28-68 8" />
    </svg>
  );
}

export function SharpIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...props}>
      <path d="M104 44v168M144 36v168M76 122l96-26M76 178l96-26" />
    </svg>
  );
}
