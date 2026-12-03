import { choiceClasses } from '@/components/ui/choiceClasses';
import chordNamesCopy from '@/content/chordNames.json';
import chordsViewCopy from '@/content/chordsView.json';
import type { ChordNames } from '@/lib/chordNumerals';
import type { BarlineStyle } from '@/lib/songbookBarlines';
import { TEXT_STEP_MAX, TEXT_STEP_MIN, clampTextStep, textStepLabel } from '@/lib/songbookTextStep';
import { StepperRow } from './OctaveRow';
import { ToggleRow } from './ToggleRow';

/** Personal settings judged by looking at the chart. Never part of a rendition. */
export interface YourViewSettings {
  barlineStyle: BarlineStyle;
  onBarlineStyleChange: (style: BarlineStyle) => void;
  textStep: number;
  onTextStepChange: (step: number) => void;
  /** #1074: the Chords row, this song only. `available` is false on a chart
   *  with no usable key: the row shows Letters, cannot change, and says why. */
  chordNames?: {
    choice: ChordNames;
    available: boolean;
    onChange: (choice: ChordNames) => void;
  };
  /** #1087: the chords view's Lyrics switch, on the chords view only. Viewer
   *  state: it redraws the projected chart and never enters a rendition. */
  lyrics?: { on: boolean; onChange: (on: boolean) => void };
}

const CHORD_NAME_CHOICES: ReadonlyArray<{ id: ChordNames; label: string }> = [
  { id: 'letters', label: chordNamesCopy.letters },
  { id: 'numerals', label: chordNamesCopy.numerals },
];

const BARLINE_STYLE_CHOICES: ReadonlyArray<{ id: BarlineStyle; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'chords', label: 'Chords only' },
  { id: 'full', label: 'Full' },
];

interface YourViewSectionProps {
  /** The note-names row: a per-user global, shown only when it was on at open. */
  noteNames?: { on: boolean; onToggle: () => void };
  yourView?: YourViewSettings;
}

/**
 * "Your view" — the second section of Chart Options (docs/decisions.md
 * 2026-09-29). Nothing here ever enters a ChartRendition or calls
 * onUpdateRendition; it is not applyForm. The heading text is load-bearing:
 * it is the accessible name the e2e specs select by.
 */
export function YourViewSection({ noteNames, yourView }: YourViewSectionProps) {
  return (
    <div className="mt-6 pt-4 border-t-2 border-line">
      <h3 className="text-sm font-semibold text-ink-strong">Your view</h3>
      <p className="text-xs text-ink-muted mt-1 mb-3">These options apply to your account only.</p>

      {noteNames && (
        <div className="mb-6">
          <ToggleRow label="Note names" on={noteNames.on} onToggle={noteNames.onToggle} />
          <p className="text-xs text-ink-dim mt-1">
            Turning off applies to all songs
          </p>
        </div>
      )}

      {yourView && (
        <>
          {yourView.lyrics && <LyricsRow {...yourView.lyrics} />}

          <div className="mb-4 flex items-center justify-between px-3 py-2 text-sm rounded-none border-2 border-line">
            <span className="text-ink">Barlines</span>
            <div className="flex gap-1" role="radiogroup" aria-label="Barlines">
              {BARLINE_STYLE_CHOICES.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={yourView.barlineStyle === id}
                  onClick={() => yourView.onBarlineStyleChange(id)}
                  className={`px-3 py-1.5 text-sm border-2 transition-colors ${choiceClasses(yourView.barlineStyle === id)}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {yourView.chordNames && <ChordNamesRow {...yourView.chordNames} />}

          <StepperRow
            label="Text size"
            value={textStepLabel(yourView.textStep)}
            onNudge={(delta) => yourView.onTextStepChange(clampTextStep(yourView.textStep + delta))}
            atMin={yourView.textStep <= TEXT_STEP_MIN}
            atMax={yourView.textStep >= TEXT_STEP_MAX}
            downLabel="Smaller text"
            upLabel="Larger text"
            live
          />
        </>
      )}
    </div>
  );
}

/** #1087: the chords view's words on or off. Never calls onUpdateRendition. */
function LyricsRow({ on, onChange }: NonNullable<YourViewSettings['lyrics']>) {
  return (
    <div className="mb-4">
      <ToggleRow label={chordsViewCopy.lyricsLabel} on={on} onToggle={() => onChange(!on)} />
    </div>
  );
}

/** #1074: Letters or Numerals for this song; disabled, in letters, on a chart with no key. */
function ChordNamesRow({ choice, available, onChange }: NonNullable<YourViewSettings['chordNames']>) {
  const shown: ChordNames = available ? choice : 'letters';
  return (
    <div className="mb-4">
      <div className="flex items-center justify-between px-3 py-2 text-sm rounded-none border-2 border-line">
        <span className={available ? 'text-ink' : 'text-ink-dim'}>{chordNamesCopy.row}</span>
        <div className="flex gap-1" role="radiogroup" aria-label={chordNamesCopy.row} aria-disabled={!available || undefined}>
          {CHORD_NAME_CHOICES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={shown === id}
              disabled={!available}
              onClick={() => onChange(id)}
              className={`px-3 py-1.5 text-sm border-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${choiceClasses(shown === id)}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {!available && <p className="text-xs text-ink-dim mt-1">{chordNamesCopy.noKey}</p>}
    </div>
  );
}
