import { PianoKeyGrid, type PianoKeyCell } from '@/components/PianoKeyGrid';

/**
 * #396: dev-only harness for the piano-key-grid-phone-layout Playwright
 * spec. Mounted only behind the IS_E2E route guard in App.tsx — IS_E2E is a
 * compile-time `false` in every real build (dev/preview/production; see
 * src/e2e/seam.ts), so this route and this component are dead-code-
 * eliminated exactly like the rest of the e2e seam. Nothing reachable in
 * production.
 *
 * Reproduces ChartOptionsModal's real panel width chain — `p-6 max-w-xl
 * w-full border-2 border-line-strong max-h-[90vh] overflow-y-auto`
 * (ChartOptionsModal.tsx:357) — so the grid renders at the identical inner
 * width it does inside the real modal, at whatever viewport the spec
 * drives. The border eats 4px of horizontal space either side; the
 * max-h/overflow-y-auto reproduces the vertical scrollbar the real panel
 * grows at phone height once its content exceeds 90vh, which itself claims
 * ~15px of horizontal room in headless Chromium — both matter because
 * without them this harness measures a slightly roomier box than what
 * ships (#396 final review, finding 1). No catalog/song/API mocks needed:
 * PianoKeyGrid is a pure presentational component.
 *
 * Two grids: one with ambitus set on every key (the worst-case failure
 * mode — an AmbitusView SVG per key, plus the trailing clef-glyph column,
 * matching what ChartOptionsModal renders whenever songRange is set) and
 * one without (the plain variant — no ambitus, no clef glyph, exactly the
 * shape BarstockViewer's key picker renders, per BarstockViewer.tsx:144-148
 * passing only blackKeys/whiteKeys/onSelect). The Playwright spec's main
 * containment assertion runs against the ambitus grid, since that's the
 * reported failure and the worst case; it also runs a lighter containment
 * check against the plain grid so the barstock shape has real coverage too
 * (#396 final review, finding 2), not just the "inherits with no separate
 * change" claim in the design doc.
 */

const WHITE_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const WHITE_VALUES = ['c', 'd', 'e', 'f', 'g', 'a', 'b'];
const BLACK_NAMES: (string | null)[] = ['D♭', 'E♭', null, 'G♭', 'A♭', 'B♭', null];
const BLACK_VALUES: (string | null)[] = ['df', 'ef', null, 'gf', 'af', 'bf', null];

// G3-G5: a full two-octave range (needs ledger lines at both ends — the
// widest AmbitusView staff gets) whose low AND high note are natural on
// BOTH the sharp and flat pitch-class tables (AmbitusView.tsx's
// pitchClassToSharp/pitchClassToFlat), so no accidental glyph renders and
// each button's accessible name stays exactly its plain label ("C", not
// something with an extra ♭/♯ character) for the role-based locators below.
const WORST_CASE_AMBITUS = { low: 55, high: 79 };

function buildWhiteKeys(withAmbitus: boolean): PianoKeyCell[] {
  return WHITE_NAMES.map((label, i) => ({
    value: WHITE_VALUES[i],
    label,
    isSelected: false,
    isStandard: false,
    ambitus: withAmbitus ? WORST_CASE_AMBITUS : null,
  }));
}

function buildBlackKeys(withAmbitus: boolean): (PianoKeyCell | null)[] {
  return BLACK_NAMES.map((label, i) => {
    if (label === null) return null;
    return {
      value: BLACK_VALUES[i] as string,
      label,
      isSelected: false,
      isStandard: false,
      ambitus: withAmbitus ? WORST_CASE_AMBITUS : null,
    };
  });
}

export function PianoKeyGridHarness() {
  return (
    <div className="flex flex-col gap-8 p-4">
      <div
        data-testid="ambitus-grid"
        className="bg-panel p-6 max-w-xl w-full border-2 border-line-strong max-h-[90vh] overflow-y-auto"
      >
        <PianoKeyGrid
          blackKeys={buildBlackKeys(true)}
          whiteKeys={buildWhiteKeys(true)}
          onSelect={() => {}}
          showClefGlyph
        />
      </div>
      <div
        data-testid="plain-grid"
        className="bg-panel p-6 max-w-xl w-full border-2 border-line-strong max-h-[90vh] overflow-y-auto"
      >
        <PianoKeyGrid
          blackKeys={buildBlackKeys(false)}
          whiteKeys={buildWhiteKeys(false)}
          onSelect={() => {}}
        />
      </div>
    </div>
  );
}
