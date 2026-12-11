import { Tooltip } from './Tooltip';
import { FlatIcon, SharpIcon } from './icons/accidentalIcons';
import type { KeyChipParts } from '@/utils/keyChipLogic';
import { KEY_CHIP_BUTTON } from '@/utils/viewerToolbarLogic';

/**
 * The chip inside the button. The accidental is an SVG glyph (see
 * accidentalIcons) so it matches the letter's weight. Sized to the 56px
 * button (chip 40px, type 19px — was 32px / 15px).
 *
 * #568: the LABEL is ink, not ember. At black/60 over the white PDF sheet,
 * ember measured 2.21:1. Task 2 (viewer-chrome-2b) lightened the pill to
 * bg-black/25 for the translucent-chrome rule; that composites to about
 * #BFBFBF (relative luminance ~0.52), and on it ember (studio --mf-accent
 * #EE9468) measures 1.26:1 — worse, because a lighter backdrop pulls a
 * light-on-light pair closer together. Deepening the pill would raise it,
 * but chrome over a chart has to let the music read through it —
 * docs/decisions.md 2026-09-18. The studio ink (#FAF7F1) also composites
 * low there, 1.72:1, so it was ruled 2026-09-25 ("darker ink"): the toolbar
 * carries viewer-floating-ink and the label is dark ink (#111111), 10.27:1 on
 * the #BFBFBF composite, with the black/25 wash unchanged.
 *
 * #737: the BarStock opener used to be a small text badge beside the title.
 * It is now this chip in the paged viewer's controls row — the same
 * viewer-floating-ink over the same black/25 wash, over the page's near-white
 * sheet — so it takes the same ink label. `keyChipContrast.test.ts` measures
 * it over both viewers' sheets, in every appearance, at rest and on hover.
 *
 * Since 2026-12-08 (round 2) the PDF pill is white at 72% under
 * `.viewer-pill-ink`, so there the label is ember (#8A3D1E) on the same
 * accent tint: 6.91:1 over the white page, 3.89:1 over the studio ground
 * (keyChipContrast.test.ts measures both). The BarStock toolbar is unchanged.
 *
 * Below sm the chip's padding is px-2, not px-3: on a phone with BarStock
 * setlist paging the 8px it saves keeps the row from overlapping (#737 final
 * review). The PDF pill's geometry still budgets the wider chip.
 */
const KEY_CHIP = 'h-10 min-w-10 px-2 sm:px-3 flex items-center gap-px rounded-full bg-accent-tint border border-accent-line text-ink-strong font-bold text-[19px] leading-none tabular-nums';

interface KeyChipButtonProps {
  chip: KeyChipParts;
  tooltip: string;
  onClick: () => void;
  /** The label carries the floating halo (theme.css .viewer-floating-halo):
   *  the paged BarStock toolbar, whose labels can straddle two grounds. */
  halo?: boolean;
}

/**
 * The key chip: the one opener of Chart Options in both chart viewers. A
 * 56px round toolbar button carrying the live key, so a player reads "tap the
 * key to change it". The PDF pill and, since #737, the paged BarStock
 * toolbar render this same component, so the two cannot drift.
 *
 * The accessible name is exactly "Chart Options" (naming ruling 2026-09-29;
 * e2e specs select it by exact match), and nothing else in a viewer may take
 * it. The tooltip says what tapping does (`keyChipTooltip`, #366).
 */
export function KeyChipButton({ chip, tooltip, onClick, halo = false }: KeyChipButtonProps) {
  return (
    <Tooltip label={tooltip}>
      <button onClick={onClick} className={KEY_CHIP_BUTTON} aria-label="Chart Options">
        <span className={halo ? `${KEY_CHIP} viewer-floating-halo` : KEY_CHIP}>
          {chip.letter || 'Key'}
          {chip.accidental === 'flat' && <FlatIcon className="text-[19px]" />}
          {chip.accidental === 'sharp' && <SharpIcon className="text-[19px]" />}
          {chip.minor && <span className="font-semibold">m</span>}
        </span>
      </button>
    </Tooltip>
  );
}
