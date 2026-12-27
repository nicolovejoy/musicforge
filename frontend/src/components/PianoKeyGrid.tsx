import { choiceClasses } from './ui/choiceClasses';
/**
 * Shared piano-layout key grid — the presentational layer used by BOTH the
 * Chart Options modal (LilyPond songs, lily-form values) and the barstock
 * viewer's key picker (chart-form, mode-carrying values per #275).
 *
 * The two consumers keep their own key models and emit adapters: each builds
 * cells with whatever `value` its store expects and whatever `label` the song
 * demands, and this component only lays them out. Ported from the retired iOS app's
 * PianoKeyPicker.swift — 7 white keys below a row of 5 black keys with gaps
 * between E–F and B–C, yellow highlight on the song's standard key, accent
 * outline on the selection, optional ambitus column under each key.
 */

import type { CSSProperties } from 'react';
import { AmbitusView } from './AmbitusView';
import { shouldUseFlats } from './transposeLogic';

export interface PianoKeyCell {
  /** What onSelect emits — lily form for Chart Options, chart form for barstock. */
  value: string;
  /** Display label, mode marker included ('E♭m' on a minor song). */
  label: string;
  isSelected: boolean;
  /** The song's own (published/standard) key — yellow highlight. */
  isStandard: boolean;
  /** Transposed vocal range to draw under the label; null/undefined = no column. */
  ambitus?: { low: number; high: number } | null;
  /**
   * The key the range staff spells by, mode included ('gm' on a minor song
   * whose value is the major-form 'g'); defaults to `value`. #764.
   */
  spellingKey?: string;
}

interface PianoKeyGridProps {
  /** Black-key row, null = gap (E–F, B–C). */
  blackKeys: (PianoKeyCell | null)[];
  whiteKeys: PianoKeyCell[];
  onSelect: (value: string) => void;
  /** Show the treble-clef glyph beside the white row (when ranges render). */
  showClefGlyph?: boolean;
}

function keyClasses(cell: PianoKeyCell, isBlack: boolean, hasAmbitus: boolean): string {
  // #389: ≥44px targets. Heights are minimums so the ambitus rows still grow.
  const size = hasAmbitus
    ? isBlack ? 'min-h-[72px] py-1.5' : 'min-h-20 py-2'
    : isBlack ? 'min-h-14 py-2' : 'min-h-16 py-3';
  const state = cell.isSelected
    ? choiceClasses(true)
    : cell.isStandard
    ? 'bg-yellow-500/20 border-yellow-500/50 text-yellow-200 hover:border-yellow-400'
    : isBlack
    ? 'bg-panel-raised border-line text-ink-hover hover:border-line-hover'
    : 'bg-surface border-line text-ink-hover hover:border-line-hover';
  // Grid items stretch to fill their column span by default (no flex-1
  // needed). Black keys get a horizontal margin to render narrower than
  // white keys while staying centred within their (identical-width) span.
  const width = isBlack ? 'mx-1' : '';
  return `flex flex-col items-center justify-center ${width} ${size} text-base rounded-none border-2 transition-all ${state}`;
}

function KeyButton({
  cell,
  isBlack,
  onSelect,
  style,
}: {
  cell: PianoKeyCell;
  isBlack: boolean;
  onSelect: (value: string) => void;
  style: CSSProperties;
}) {
  return (
    // #761: named by its label alone. The ambitus staff under the label
    // draws its accidentals as SVG text, which would otherwise join the
    // name ("D♭" + two flatted range notes read "D♭♭♭").
    <button
      onClick={() => onSelect(cell.value)}
      aria-label={cell.label}
      className={keyClasses(cell, isBlack, !!cell.ambitus)}
      style={style}
    >
      <span className={cell.ambitus ? 'text-xs' : ''}>{cell.label}</span>
      {cell.ambitus && (
        <AmbitusView
          lowMidi={cell.ambitus.low}
          highMidi={cell.ambitus.high}
          // #764: the range notes are concert pitches, so their accidentals
          // spell by the cell's concert key, not by the row the key sits on
          // (black keys used to draw flats and white keys sharps, so F's
          // range read E♯ and G's read A♭).
          useFlats={shouldUseFlats(cell.spellingKey ?? cell.value)}
        />
      )}
    </button>
  );
}

/**
 * #389 follow-up: black and white keys used to render as two independent
 * flex rows, each with its own `flex-1` track pitch — the black row's pitch
 * was ~6px narrower (no clef gutter, 44px inset instead), so the drift
 * compounded across the row (B♭ landed 48px off its boundary at 1024px).
 *
 * Both rows now share ONE 14-column CSS grid (2 columns per white key,
 * `column-gap`/`row-gap` = 12px, matching the old `gap-3`/`space-y-3`).
 * White key i spans grid columns 2i+1..2i+3 (row 2); black key i spans
 * 2i+2..2i+4 (row 1) — structurally centred on the boundary line 2i+3
 * between white key i and white key i+1, at any container width. The
 * optional clef glyph gets its own trailing fixed-width column so its
 * presence never perturbs the 14 key columns' track sizing.
 */
export function PianoKeyGrid({ blackKeys, whiteKeys, onSelect, showClefGlyph }: PianoKeyGridProps) {
  const keyCols = whiteKeys.length * 2;
  // #396: minmax(0, 1fr), not bare 1fr (== minmax(auto, 1fr)) — a bare 1fr
  // lets a column's min-content (the AmbitusView SVG, a wide label) force
  // it past its fair share of the track, which is how the ambitus staff
  // spilled out of its button at 390px. minmax(0, 1fr) is a strict subset:
  // identical at any width with room to spare (>=640px today), but caps
  // every column at its track share when content doesn't shrink.
  const gridTemplateColumns = showClefGlyph
    ? `repeat(${keyCols}, minmax(0, 1fr)) 24px`
    : `repeat(${keyCols}, minmax(0, 1fr))`;

  return (
    // #396: 8px gap below Tailwind `sm` (640px), 12px at `sm` and up — the
    // 12px value and the >=640px threshold are unchanged from #389.
    <div className="grid gap-2 sm:gap-3" style={{ gridTemplateColumns }}>
      {blackKeys.map((cell, i) =>
        cell ? (
          <KeyButton
            key={cell.value}
            cell={cell}
            isBlack
            onSelect={onSelect}
            style={{ gridColumn: `${2 * i + 2} / ${2 * i + 4}`, gridRow: 1 }}
          />
        ) : null,
      )}
      {whiteKeys.map((cell, i) => (
        <KeyButton
          key={cell.value}
          cell={cell}
          isBlack={false}
          onSelect={onSelect}
          style={{ gridColumn: `${2 * i + 1} / ${2 * i + 3}`, gridRow: 2 }}
        />
      ))}
      {showClefGlyph && (
        <span
          className="text-ink-dim text-lg text-center self-center"
          style={{ gridColumn: `${keyCols + 1} / ${keyCols + 2}`, gridRow: 2 }}
          title="Treble clef"
        >
          𝄞
        </span>
      )}
    </div>
  );
}
