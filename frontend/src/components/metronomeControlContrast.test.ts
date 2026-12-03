import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { AA_NORMAL, composite, contrastRatio, parseColor, type Rgba } from '@/utils/contrast';
import { VIEWER_CHROME_BACKDROP, VIEWER_CHROME_WASH_ALPHA } from '@/utils/viewerToolbarLogic';
import { floatingControlSurface } from './metronomeControlLogic';
import { MetronomeFloatingControl, type MetronomeState } from './Metronome';

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

/**
 * The metronome floating control's tempo readout (#710 ruling 2), measured the
 * way `keyChipContrast.test.ts` measures the key chip: the readout's ink token
 * over the pill's black/25 wash over what the control floats over, for each
 * app appearance. Contrast is fixed in the foreground, never by deepening the
 * wash (docs/decisions.md 2026-09-18).
 *
 * - `sheet` (PDF viewer, paged BarStock viewer, follower): the dark floating
 *   ink over the white PDF sheet and the BarStock page's own `.sb-sheet`.
 * - `ground` (the paged BarStock viewer when a portrait page is shorter than
 *   the body): the light floating ink over the viewer's `bg-deep`.
 * - `editor` (SongForge): the body's ink, over the editor card (`bg-surface`)
 *   and the page ground (`bg-a`) of each appearance.
 */
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const themeCss = strip(readFileSync(resolve(process.cwd(), 'src/styles/theme.css'), 'utf8'));
const sheetCss = strip(readFileSync(resolve(process.cwd(), 'src/components/print/printLayouts.css'), 'utf8'));

function blockBody(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`no ${selector} block`);
  const open = css.indexOf('{', start);
  return css.slice(open + 1, css.indexOf('}', open));
}

function tokens(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of blockBody(themeCss, selector).matchAll(/(--mf-[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const color = (value: string | undefined, what: string): Rgba => {
  const parsed = value === undefined ? undefined : parseColor(value);
  if (!parsed) throw new Error(`could not parse ${what}: ${value}`);
  return parsed;
};

const APPEARANCES = [
  ['paper (default)', ':root {'],
  ['light', ":root[data-theme='light']"],
  ['dark', ":root[data-theme='dark']"],
] as const;

const sheetMatch = blockBody(sheetCss, '.sb-sheet {').match(/background:\s*([^;]+);/);
const SHEETS = [
  ['the PDF sheet (bg-white)', '#ffffff'],
  ['the BarStock page (.sb-sheet)', sheetMatch?.[1].trim() ?? 'missing'],
] as const;

// Read the readout's ink utility from the rendered component, so a class
// change there is measured here rather than a copy going stale.
const state = {
  sessionActive: true, isPlaying: false, bpm: 120, beatsPerMeasure: 4, currentBeat: 0,
  beatLevels: ['accent', 'normal', 'normal', 'normal'],
  toggle: () => {}, endSession: () => {}, setBpm: () => {}, adjustBpm: () => {},
} as unknown as MetronomeState;
const markup = renderToStaticMarkup(createElement(MetronomeFloatingControl, { state, onExpand: () => {}, ground: 'sheet' }));
const readoutClasses = markup.match(/<div[^>]*role="slider"[^>]*class="([^"]+)"/)![1];
const inkUtilities = readoutClasses.split(/\s+/).filter(c => /^text-ink/.test(c));
if (inkUtilities.length !== 1) throw new Error(`expected one text-ink utility on the readout, got ${inkUtilities.join(', ')}`);
const INK_TOKEN = { 'text-ink-strong': '--mf-text-strong', 'text-ink': '--mf-text' }[inkUtilities[0]];
if (!INK_TOKEN) throw new Error(`unmapped readout ink ${inkUtilities[0]}`);

const washOver = (ground: Rgba) => composite({ r: 0, g: 0, b: 0, a: VIEWER_CHROME_WASH_ALPHA }, ground);

describe('the metronome floating control readout (#710 ruling 2)', () => {
  it('the pill wash is the shared black/25 the tests measure, on every ground but the dock', () => {
    expect(VIEWER_CHROME_BACKDROP).toContain(`bg-black/${Math.round(VIEWER_CHROME_WASH_ALPHA * 100)}`);
    expect(floatingControlSurface('sheet')).toContain(VIEWER_CHROME_BACKDROP);
    expect(floatingControlSurface('editor')).toContain(VIEWER_CHROME_BACKDROP);
  });

  for (const [appearance, selector] of APPEARANCES) {
    for (const [sheetName, sheet] of SHEETS) {
      it(`${appearance} appearance, over ${sheetName}: the dark floating ink clears AA`, () => {
        // The cascade: the appearance on <html>, the viewer's studio ground, the pill's floating ink.
        const t = { ...tokens(selector), ...tokens("[data-ground='studio']"), ...tokens('.viewer-floating-ink {') };
        const ratio = contrastRatio(color(t[INK_TOKEN], INK_TOKEN), washOver(color(sheet, sheetName)));
        expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
      });
    }

    it(`${appearance} appearance, over the paged viewer's dark ground (bg-deep): the light floating ink clears AA`, () => {
      // 'ground': a portrait page shorter than the body leaves the control over the letterbox.
      const t = { ...tokens(selector), ...tokens("[data-ground='studio']"), ...tokens('.viewer-floating-ink-light {') };
      const ratio = contrastRatio(color(t[INK_TOKEN], INK_TOKEN), washOver(color(t['--mf-deep'], '--mf-deep')));
      expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
      expect(floatingControlSurface('ground')).toContain('viewer-floating-ink-light');
    });

    it(`${appearance} appearance: the light floating ink would fail over a sheet, which is why 'sheet' takes the dark ink`, () => {
      const t = { ...tokens(selector), ...tokens("[data-ground='studio']"), ...tokens('.viewer-floating-ink-light {') };
      const ratio = contrastRatio(color(t[INK_TOKEN], INK_TOKEN), washOver(color('#ffffff', 'white')));
      expect(ratio, `${ratio.toFixed(2)}:1`).toBeLessThan(AA_NORMAL);
    });

    for (const [groundName, groundToken] of [['the editor card (bg-surface)', '--mf-surface'], ['the page ground (bg-a)', '--mf-bg-a']] as const) {
      it(`${appearance} appearance, SongForge over ${groundName}: the body ink clears AA on the wash`, () => {
        // No floating ink class: the readout takes the appearance's own ink.
        const t = tokens(selector);
        const ratio = contrastRatio(color(t[INK_TOKEN], INK_TOKEN), washOver(color(t[groundToken], groundToken)));
        expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
      });
    }
  }
});

/**
 * The metronome overlay's own ember labels (readability sweep, final-review
 * fix wave): the tempo style, Reset and "song default" lines. The SongForge
 * editor variant draws them on its opaque `bg-panel` in the app's appearance
 * (no floating ink); they were the raw `text-[rgb(255,128,0)]`, about 2.3:1 on
 * Paper's panel. They now take `text-accent-ink`. The chart variant keeps
 * `text-ink` inside its `viewer-floating-ink-light` black/60 panel, measured
 * there too so the floating scope still reads.
 */
describe('the metronome overlay labels', () => {
  const metronomeSource = readFileSync(resolve(process.cwd(), 'src/components/Metronome.tsx'), 'utf8');

  it('the editor variant labels take the token ember, the chart variant the floating body ink', () => {
    expect(metronomeSource).not.toContain('text-[rgb(255,128,0)]');
    const pairs = metronomeSource.match(/variant === 'editor' \? 'text-accent-ink' : 'text-ink(?:-muted)?'/g) ?? [];
    expect(pairs).toHaveLength(3);
  });

  for (const [appearance, selector] of APPEARANCES) {
    it(`${appearance} appearance, editor variant on bg-panel: text-accent-ink clears AA`, () => {
      const t = tokens(selector);
      const ratio = contrastRatio(color(t['--mf-accent-ink'], '--mf-accent-ink'), color(t['--mf-panel'], '--mf-panel'));
      expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
    });

    it(`${appearance} appearance, chart variant on its black/60 panel over white: text-ink and text-ink-muted clear AA`, () => {
      const t = { ...tokens(selector), ...tokens("[data-ground='studio']"), ...tokens('.viewer-floating-ink-light {') };
      const panel = composite({ r: 0, g: 0, b: 0, a: 0.6 }, color('#ffffff', 'white'));
      for (const tier of ['--mf-text', '--mf-text-muted']) {
        const ratio = contrastRatio(color(t[tier], tier), panel);
        expect(ratio, `${tier} ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
      }
    });
  }
});
