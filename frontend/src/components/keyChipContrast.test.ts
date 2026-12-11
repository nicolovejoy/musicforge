import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { AA_LARGE, AA_NORMAL, composite, contrastRatio, parseColor, type Rgba } from '@/utils/contrast';
import { VIEWER_CHROME_BACKDROP, VIEWER_CHROME_WASH_ALPHA, VIEWER_PILL_SURFACE_ALPHA } from '@/utils/viewerToolbarLogic';
import { KeyChipButton } from './KeyChipButton';

/**
 * The key chip's label on the translucent viewer toolbar (#737).
 *
 * #737 moved the BarStock opener off its own header strip and onto the paged
 * viewer's floating toolbar, as the same chip the PDF pill carries. Both
 * toolbars are `viewer-floating-ink` over the black/25 wash, and both float
 * over a sheet: the PDF viewer's white page and the BarStock page's own
 * near-white `.sb-sheet`. The chip label is measured over each, inside the
 * chip's own accent tint, at rest and under the button's hover wash, for each
 * app appearance (the viewer stamps the studio ground in every one, then the
 * floating ink re-points the text tiers).
 *
 * Contrast failures are fixed in the foreground, never by deepening the wash
 * (docs/decisions.md 2026-09-18). The floor is AA for body text even though
 * the label is 19px bold, matching the other floating-chrome tests.
 *
 * Since 2026-12-08 (round 2) the PDF viewer's pill is its own surface: white
 * at 72%, no blur, under the `.viewer-pill-ink` scope, so the chip's label is
 * the ember ink there. The last block measures that pill; the black/25 blocks
 * above now stand for the paged BarStock toolbar alone.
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

// The cascade the chip sits in: the appearance on <html>, the viewer's
// data-ground="studio" root, then the toolbar's floating ink.
const APPEARANCES = [
  ['paper (default)', ':root {'],
  ['light', ":root[data-theme='light']"],
  ['dark', ":root[data-theme='dark']"],
] as const;
const scope = (appearance: string) => ({
  ...tokens(appearance),
  ...tokens("[data-ground='studio']"),
  ...tokens('.viewer-floating-ink {'),
});

const sheetMatch = blockBody(sheetCss, '.sb-sheet {').match(/background:\s*([^;]+);/);
const GROUNDS = [
  ['the PDF sheet (bg-white)', '#ffffff'],
  ['the BarStock page (.sb-sheet)', sheetMatch?.[1].trim() ?? 'missing'],
] as const;

// Read the chip's utilities from the rendered component, so a class change
// there is measured here rather than a copy going stale.
const markup = renderToStaticMarkup(createElement(KeyChipButton, {
  chip: { letter: 'B', accidental: 'flat', minor: true, label: 'B♭m' },
  tooltip: 'Chart Options: key, octave, voicings',
  onClick: () => {},
}));
const UTILITY_TOKENS: Record<string, string> = {
  'text-ink-strong': '--mf-text-strong',
  'bg-accent-tint': '--mf-accent-tint',
  'hover:bg-surface-active': '--mf-surface-active',
};
function utility(classes: string, prefix: RegExp): string {
  const found = classes.split(/\s+/).filter(c => prefix.test(c));
  if (found.length !== 1) throw new Error(`expected one ${prefix} utility in "${classes}", got ${found.join(', ')}`);
  const token = UTILITY_TOKENS[found[0]];
  if (!token) throw new Error(`unmapped utility ${found[0]}: add it to UTILITY_TOKENS`);
  return token;
}
const buttonClasses = markup.match(/<button[^>]*class="([^"]+)"/)![1];
const chipClasses = markup.match(/<span[^>]*class="([^"]*rounded-full[^"]*)"/)![1];
const LABEL = utility(chipClasses, /^text-(?!\[)/); // text-[19px] is a size
const FILL = utility(chipClasses, /^bg-/);
const HOVER = utility(buttonClasses, /^hover:bg-/);

// The paged BarStock toolbar takes the light floating ink when its text line
// sits in the dark letterbox above a portrait page (pagedToolbarGround,
// readability sweep 2026-10-29): the chip is measured there too.
const letterboxScope = (appearance: string) => ({
  ...tokens(appearance),
  ...tokens("[data-ground='studio']"),
  ...tokens('.viewer-floating-ink-light {'),
});
const STUDIO_GROUND = tokens("[data-ground='studio']")['--mf-bg-a'];

describe('the key chip label on the BarStock toolbar over the dark letterbox', () => {
  for (const [appearance, selector] of APPEARANCES) {
    it(`${appearance} appearance: label clears AA at rest and on hover`, () => {
      const t = letterboxScope(selector);
      const wash = composite({ r: 0, g: 0, b: 0, a: VIEWER_CHROME_WASH_ALPHA }, color(STUDIO_GROUND, 'the studio ground'));
      const label = color(t[LABEL], LABEL);
      const rest = composite(color(t[FILL], FILL), wash);
      const hover = composite(color(t[FILL], FILL), composite(color(t[HOVER], HOVER), wash));
      expect(contrastRatio(label, rest)).toBeGreaterThanOrEqual(AA_NORMAL);
      expect(contrastRatio(label, hover)).toBeGreaterThanOrEqual(AA_NORMAL);
    });
  }
});

describe('the key chip label on the floating toolbar (#737)', () => {
  it('the toolbar wash is the shared black/25 the tests measure', () => {
    expect(VIEWER_CHROME_BACKDROP).toContain(`bg-black/${Math.round(VIEWER_CHROME_WASH_ALPHA * 100)}`);
  });

  for (const [appearance, selector] of APPEARANCES) {
    for (const [ground, sheet] of GROUNDS) {
      it(`${appearance} appearance, over ${ground}: label clears AA at rest and on hover`, () => {
        const t = scope(selector);
        const wash = composite({ r: 0, g: 0, b: 0, a: VIEWER_CHROME_WASH_ALPHA }, color(sheet, ground));
        const label = color(t[LABEL], LABEL);
        const rest = composite(color(t[FILL], FILL), wash);
        const hover = composite(color(t[FILL], FILL), composite(color(t[HOVER], HOVER), wash));
        const atRest = contrastRatio(label, rest);
        const onHover = contrastRatio(label, hover);
        expect(atRest, `at rest ${atRest.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
        expect(onHover, `on hover ${onHover.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
      });
    }
  }
});

// The PDF viewer's pill (ruled 2026-12-08, round 2): the chip's label takes
// the ember ink of `.viewer-pill-ink`, its fill keeps the studio accent tint,
// over white at 72% over the page. Over the white sheet it must clear AA for
// body text; over the studio ground (the dark margin a narrow page leaves
// beside the pill) the floor is large text, which the 19px bold label is.
const pillScope = (appearance: string) => ({
  ...tokens(appearance),
  ...tokens("[data-ground='studio']"),
  ...tokens('.viewer-pill-ink {'),
});
const PILL_GROUNDS = [
  ['the PDF sheet (bg-white)', '#ffffff', AA_NORMAL],
  ['the studio ground', STUDIO_GROUND ?? 'missing', AA_LARGE],
] as const;

describe('the key chip label on the PDF toolbar pill (white 72%, ember ink)', () => {
  for (const [appearance, selector] of APPEARANCES) {
    for (const [ground, under, floor] of PILL_GROUNDS) {
      it(`${appearance} appearance, over ${ground}: label clears ${floor}:1 at rest and on hover`, () => {
        const t = pillScope(selector);
        const surface = composite({ r: 255, g: 255, b: 255, a: VIEWER_PILL_SURFACE_ALPHA }, color(under, ground));
        const label = color(t[LABEL], LABEL);
        const rest = composite(color(t[FILL], FILL), surface);
        const hover = composite(color(t[FILL], FILL), composite(color(t[HOVER], HOVER), surface));
        const atRest = contrastRatio(label, rest);
        const onHover = contrastRatio(label, hover);
        expect(atRest, `at rest ${atRest.toFixed(2)}:1`).toBeGreaterThanOrEqual(floor);
        expect(onHover, `on hover ${onHover.toFixed(2)}:1`).toBeGreaterThanOrEqual(floor);
      });
    }
  }
});
