import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  AA_NORMAL,
  AA_LARGE,
  composite,
  contrastRatio,
  parseColor,
  type Rgba,
} from '@/utils/contrast';
import { VIEWER_CHROME_WASH_ALPHA } from '@/utils/viewerToolbarLogic';

/** Studio body copy is held above WCAG AA for a stand in a dim room. */
const STUDIO_FLOOR = 7;

/**
 * Contrast floors for the Paper and Studio text tiers (#287).
 *
 * The #268 phase-3 sweep named the muted tiers after colors the app already
 * painted and never measured them; `--mf-text-faint` turned out to be 1.9:1
 * against the canvas, which is how Nico ended up unable to read a timestamp.
 * Paper body copy clears WCAG AA (4.5:1). Studio body copy on the ground is
 * held to 7:1 after field evidence from a music stand in a dim room; its raised
 * surfaces remain at 4.5:1. This file computes ratios from `theme.css` itself,
 * so the numbers cannot drift from what ships.
 *
 * Read as text rather than imported: vitest does not process CSS, so a `?raw`
 * import of a stylesheet comes back empty (same reason as theme.test.ts).
 */
const cssSource = readFileSync(resolve(process.cwd(), 'src/styles/theme.css'), 'utf8');

/** Strip comments before parsing — the header discusses the very hex values below. */
const css = cssSource.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations inside one selector block, as a token → raw-value map. */
function blockTokens(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`theme.css has no ${selector} block`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const body = css.slice(open + 1, close);
  const out: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/(--mf-[\w-]+)\s*:\s*([^;]+);/g)) {
    out[name] = value.trim();
  }
  return out;
}

function color(tokens: Record<string, string>, name: string): Rgba {
  const raw = tokens[name];
  if (raw === undefined) throw new Error(`theme.css block is missing ${name}`);
  const parsed = parseColor(raw);
  if (!parsed) throw new Error(`could not parse ${name}: ${raw}`);
  return parsed;
}

/**
 * Flatten each named surface onto the canvas so the comparison uses the colour
 * text really sits against. `--mf-surface` and friends are white washes, so
 * measuring against the raw token would understate how light the surface is —
 * and understating it is exactly how the sub-AA tiers passed unnoticed. Both
 * ends of the canvas gradient are checked rather than guessed at.
 */
function surfaces(
  tokens: Record<string, string>,
  names: string[]
): Array<{ name: string; rgba: Rgba }> {
  const canvasA = color(tokens, '--mf-bg-a');
  const canvasB = color(tokens, '--mf-bg-b');
  const out: Array<{ name: string; rgba: Rgba }> = [];
  for (const name of names) {
    const c = color(tokens, name);
    if (c.a >= 1) {
      out.push({ name, rgba: c });
    } else {
      out.push({ name: `${name} over --mf-bg-a`, rgba: composite(c, canvasA) });
      out.push({ name: `${name} over --mf-bg-b`, rgba: composite(c, canvasB) });
    }
  }
  return out;
}

/**
 * The ground itself — the sheet of paper, or the black a chart is read on.
 * This is what the appearance's floor is about: the Studio 7:1 floor came
 * from a stand in a dim room, which is this surface and no other.
 */
const GROUND_SURFACES = ['--mf-bg-a', '--mf-bg-b'];

/**
 * Everything raised off the ground: a panel, a popover, a hovered or selected
 * row. Held to AA_NORMAL on both appearances. `--mf-deep` stays out: it is the
 * Studio ground in every appearance, and anything on it belongs inside a
 * `[data-ground='studio']` subtree measured by the Studio blocks.
 */
const RAISED_SURFACES = [
  '--mf-panel',
  '--mf-panel-raised',
  '--mf-surface',
  '--mf-surface-solid',
  '--mf-surface-hover',
  '--mf-surface-active',
];

/**
 * The button/input fill ladder. Its minimum is the 3:1 glyph floor, because no
 * site sets a muted tier on one — verified, not assumed: grepping every
 * className in `frontend/src` for an element carrying both a
 * `text-ink-{faint,dim}` and a `bg-surface-{raised,active}` returns zero hits,
 * while buttons themselves label in the strong tiers. Holding the ladder to
 * 4.5:1 here would have forced `--mf-text-muted` brighter than
 * `--mf-text-hover`, inverting the emphasis hierarchy to fix a case the app
 * does not have. Active surfaces also appear in RAISED_SURFACES above and
 * therefore clear the stricter 4.5:1 body floor. This stays as a tripwire: if
 * someone does put dim text on a button fill, this catches the worst of it.
 */
const FILL_SURFACES = ['--mf-surface-raised', '--mf-surface-active'];

/** Every tier that carries body copy. `--mf-text-hover` included: nav labels use it at rest size. */
const BODY_TEXT_TIERS = [
  '--mf-text-strong',
  '--mf-text',
  '--mf-text-hover',
  '--mf-text-muted',
  '--mf-text-dim',
  '--mf-text-faint',
];

/** Semantic colors used for glyphs, badges and short labels — the 3:1 floor. */
const GLYPH_TIERS = ['--mf-accent', '--mf-danger', '--mf-live', '--mf-pref'];

/** Each appearance, with the floor its body copy is held to. The studio
 * ground gets 7:1 rather than 4.5:1: raconte shipped 5.8:1 on the same
 * surface and it failed in the field, on a stand, in a dim room. */
describe.each([
  ['paper (bare :root — the default with no data-theme)', ':root {', AA_NORMAL],
  ["paper (explicit :root[data-theme='light'])", ":root[data-theme='light']", AA_NORMAL],
  ["studio (:root[data-theme='dark'])", ":root[data-theme='dark']", STUDIO_FLOOR],
  ["studio (subtree [data-ground='studio'])", "[data-ground='studio']", STUDIO_FLOOR],
])('%s', (_label, selector, floor) => {
  const tokens = blockTokens(selector);
  const groundSurfaces = surfaces(tokens, GROUND_SURFACES);
  const raisedSurfaces = surfaces(tokens, RAISED_SURFACES);
  const fillSurfaces = surfaces(tokens, FILL_SURFACES);

  /** Every (tier, surface) pair under `floor`, formatted for the failure message. */
  const below = (
    tier: string,
    against: Array<{ name: string; rgba: Rgba }>,
    floor: number
  ): string[] =>
    against
      .map((bg) => ({ bg: bg.name, ratio: contrastRatio(color(tokens, tier), bg.rgba) }))
      .filter((r) => r.ratio < floor)
      .map((r) => `${tier} on ${r.bg}: ${r.ratio.toFixed(2)}:1`);

  // Collect and assert once: a per-background expect() inside a loop reports
  // only the first failure and hides how far the tier is from the floor.
  it.each(BODY_TEXT_TIERS)('%s clears the appearance floor on every body surface', (tier) => {
    expect(
      below(tier, groundSurfaces, floor),
      `${tier} must reach ${floor}:1 — it is body-copy text`
    ).toEqual([]);
    expect(below(tier, raisedSurfaces, AA_NORMAL)).toEqual([]);
  });

  it.each(BODY_TEXT_TIERS)('%s stays legible even on a button fill', (tier) => {
    expect(below(tier, fillSurfaces, AA_LARGE)).toEqual([]);
  });

  it.each(GLYPH_TIERS)('%s clears the 3:1 glyph floor on every body surface', (tier) => {
    expect(below(tier, [...groundSurfaces, ...raisedSurfaces], AA_LARGE)).toEqual([]);
  });

  // #421: the keyboard focus ring. Not text, so the floor is the 3:1 non-text
  // one — and `outline-offset: 2px` (index.css) paints the ring just OUTSIDE
  // the focused control, on the surface behind it. That is why it is measured
  // against the chrome and the body surfaces: those are what it is actually
  // drawn on. Its relationship to a filled accent control is pinned separately
  // below.
  it('--mf-focus clears the 3:1 ring floor on the chrome and every body surface', () => {
    expect(
      below(
        '--mf-focus',
        [...groundSurfaces, ...raisedSurfaces, ...surfaces(tokens, ['--mf-chrome'])],
        AA_LARGE
      ),
      '--mf-focus must reach 3:1 — an invisible focus ring is the bug #421 fixes'
    ).toEqual([]);
  });

  // Readability sweep, 2026-10-29: the ember as small text (badges, key
  // chips, a stored value) is held to the body floor, on every surface and on
  // the ember's own tints, where the kit's --mf-accent measured 3.86-4.40:1.
  it('--mf-accent-ink clears AA as small text on every surface and on the accent tints', () => {
    const tints = ['--mf-accent-tint', '--mf-live-tint'].flatMap((tint) =>
      [...groundSurfaces, ...raisedSurfaces].map((bg) => ({
        name: `${tint} over ${bg.name}`,
        rgba: composite(color(tokens, tint), bg.rgba),
      })));
    expect(below('--mf-accent-ink', [...groundSurfaces, ...raisedSurfaces, ...tints], AA_NORMAL)).toEqual([]);
  });

  it('--mf-on-accent is readable on the fills it labels', () => {
    for (const fill of ['--mf-accent-strong', '--mf-accent-press', '--mf-danger-strong', '--mf-danger-press']) {
      const ratio = contrastRatio(color(tokens, '--mf-on-accent'), color(tokens, fill));
      expect(ratio, `--mf-on-accent on ${fill} measured ${ratio.toFixed(2)}:1`)
        .toBeGreaterThanOrEqual(AA_NORMAL);
    }
  });

  it('the one mark is one mark — live and accent are the same tone', () => {
    // Ruling 10 collapsed the colour-coded states to ink and one accent.
    // If a future change re-introduces a second hue it shows up here.
    expect(tokens['--mf-live']).toBe(tokens['--mf-accent']);
    expect(tokens['--mf-pref']).toBe(tokens['--mf-text-strong']);
  });

  it('keeps the text tiers ordered brightest to faintest', () => {
    // The ladder is a design contract, not just a set of passing numbers: if
    // raising a tier for contrast ever reorders it, `text-ink-faint` would read
    // louder than `text-ink-muted` and the emphasis hierarchy inverts.
    const canvas = color(tokens, '--mf-bg-a');
    const ratios = BODY_TEXT_TIERS.map((t) => contrastRatio(color(tokens, t), canvas));
    const descending = [...ratios].sort((a, b) => b - a);
    expect(ratios.map((r) => r.toFixed(2))).toEqual(descending.map((r) => r.toFixed(2)));
  });

  it('gives each tier a visible step, so the ladder reads as tiers', () => {
    const canvas = color(tokens, '--mf-bg-a');
    const ratios = BODY_TEXT_TIERS.map((t) => contrastRatio(color(tokens, t), canvas));
    const tooClose = ratios
      .slice(1)
      .map((r, i) => ({ pair: `${BODY_TEXT_TIERS[i]} → ${BODY_TEXT_TIERS[i + 1]}`, gap: ratios[i] - r }))
      .filter((s) => s.gap < 0.5);
    expect(tooClose.map((s) => `${s.pair} differ by only ${s.gap.toFixed(2)}`)).toEqual([]);
  });
});

describe('the focus ring against a filled accent control (#421)', () => {
  // Still measured rather than enforced, for the reason the original block
  // gave: `outline-offset: 2px` paints the ring on the surface BEHIND the
  // control, so the enforced numbers are the ones above. Ink clears 3:1 on
  // paper; Studio records the contrast without pretending the fill is where
  // the offset ring renders.
  it.each([
    [':root {', 3.09],
    [":root[data-theme='dark']", 1.89],
  ])('in %s the ring measures about %s:1 against --mf-accent-strong', (selector, expected) => {
    const tokens = blockTokens(selector);
    const actual = contrastRatio(color(tokens, '--mf-focus'), color(tokens, '--mf-accent-strong'));
    expect(actual).toBeCloseTo(expected, 1);
  });
});

// Paper and Studio each have their one-source-of-truth assertions below.

describe('the #287 regression itself', () => {
  // Named explicitly so the reason these values are what they are survives in
  // the suite: these three exact colors are what Nico could not read.
  it.each([
    ['--mf-text-faint', '#4b5563'],
    ['--mf-text-dim', '#6b7280'],
    ['--mf-text-muted', '#9ca3af'],
  ])('%s is no longer the sub-AA value %s', (tier, oldValue) => {
    const bare = blockTokens(':root {');
    expect(bare[tier]).not.toBe(oldValue);
  });

  it('the exact surface that made the timestamp unreadable now passes', () => {
    // HistoryView sets timestamps as `text-xs text-ink-faint`, on a card whose
    // fill is the white/5 wash over the canvas. That composite is the surface
    // Nico was reading against.
    const bare = blockTokens(':root {');
    const card = composite(color(bare, '--mf-surface'), color(bare, '--mf-bg-b'));
    expect(contrastRatio(color(bare, '--mf-text-faint'), card)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

describe('paper is the default appearance (UX overhaul phase 1)', () => {
  it('bare :root is the paper ground, not a dark canvas', () => {
    expect(blockTokens(':root {')['--mf-bg-a']).toBe('#F7F4EE');
  });

  it('bare :root and [data-theme=light] are one source of truth', () => {
    const bare = blockTokens(':root {');
    const light = blockTokens(":root[data-theme='light']");
    for (const [name, value] of Object.entries(bare)) {
      expect(light[name], `${name} drifted between the two paper blocks`).toBe(value);
    }
  });

  it('exposes the page ground as a token, for labels painted in it', () => {
    expect(blockTokens(':root {')['--mf-ground']).toBe('#F7F4EE');
  });
});

describe('the studio ground is one source of truth (UX overhaul phase 1)', () => {
  it("[data-theme='dark'] and [data-ground='studio'] carry identical values", () => {
    const dark = blockTokens(":root[data-theme='dark']");
    const studio = blockTokens("[data-ground='studio']");
    expect(Object.keys(studio).length).toBeGreaterThan(0);
    for (const [name, value] of Object.entries(dark)) {
      expect(studio[name], `${name} drifted between the two studio blocks`).toBe(value);
    }
  });

  it('pins the studio ground to the kit value, appearance-invariant', () => {
    expect(blockTokens("[data-ground='studio']")['--mf-bg-a']).toBe('#14110E');
  });
});


describe('translucent viewer surfaces (#624)', () => {
  // Two floating inks, chosen by the chart beneath (ruled 2026-09-25, Nico:
  // "darker ink"). `.viewer-floating-ink` is dark ink for chrome over the
  // white PDF sheet; `.viewer-floating-ink-light` is light ink for chrome
  // over a dark ground (Barstock panels on the studio ground, and the
  // metronome's own black/60 panel). Both sit on the studio tokens.
  const INKS = [
    ['dark ink (over the PDF sheet)', '.viewer-floating-ink {'],
    ['light ink (over a dark ground)', '.viewer-floating-ink-light {'],
  ] as const;
  const inkTokens = (selector: string) => ({ ...blockTokens("[data-ground='studio']"), ...blockTokens(selector) });
  const wash = (alpha: number, chart: string) => composite(parseColor(`rgba(0,0,0,${alpha})`)!, parseColor(chart)!);

  it.each(INKS)('%s preserves red danger, amber live/accent, and a visible text hierarchy', (_label, selector) => {
    const tokens = inkTokens(selector);
    const danger = color(tokens, '--mf-danger');
    const live = color(tokens, '--mf-live');
    const accent = color(tokens, '--mf-accent');
    // Channel separation prevents near-white (or near-black) replacements
    // from erasing meaning. Principle, not the shipped value: red needs to
    // read as red rather than as a tinted grey, so red must lead green by at
    // least a tenth of red's own magnitude (10%) — a relative floor that
    // survives a future retune of the exact hex.
    expect(danger.r - danger.g).toBeGreaterThanOrEqual(Math.round(danger.r * 0.1));
    expect(danger.g - danger.b).toBeLessThan(12);
    for (const amber of [live, accent]) {
      expect(amber.r).toBeGreaterThan(amber.g);
      expect(amber.g - amber.b).toBeGreaterThanOrEqual(50);
    }
    expect(contrastRatio(color(tokens, '--mf-text'), color(tokens, '--mf-text-muted'))).toBeGreaterThan(1.2);
  });

  it.each(INKS)('%s holds muted/dim/faint collapsed to one tone on purpose (#626 round 3, fix round 1)', (_label, selector) => {
    // The AA floor on floating chrome leaves too narrow a luminance band for
    // a perceptible step between three tiers (an attempted E9/E6/E4 ladder
    // measured correctly but read as one shade). Ruled: collapse
    // muted/dim/faint to one value; hierarchy there comes from weight and
    // size, not colour. Their contrast is asserted per surface below.
    const tokens = inkTokens(selector);
    const tiers = ['--mf-text-muted', '--mf-text-dim', '--mf-text-faint'] as const;
    expect(new Set(tiers.map((t) => tokens[t])).size).toBe(1);
  });

  // Each ink is measured over the surfaces it actually ships on, never over
  // a deepened wash (docs/decisions.md 2026-09-18: fix chart chrome in the
  // foreground). The earlier version of this test also asked the one ink to
  // read over black chart content. No single ink can: dark ink over
  // black/25-on-black is ~1:1, light ink over black/25-on-white was
  // 1.5-1.8:1 (the failure this ruling fixes). The code answers it by
  // surface instead: the PDF viewer paints a white sheet (bg-white, no
  // invert filter anywhere), so its chrome takes dark ink; the Barstock
  // viewer renders on the studio ground (bg-deep #14110E), so its panels
  // take light ink; the metronome floats over either chart on its own
  // black/60 panel, whose worst case is white paper beneath.
  const SURFACES = [
    ['dark ink', '.viewer-floating-ink {', 'PDF chrome: black/25 over the white sheet', VIEWER_CHROME_WASH_ALPHA, '#ffffff'],
    ['light ink', '.viewer-floating-ink-light {', 'Barstock panels: black/25 over the studio ground', VIEWER_CHROME_WASH_ALPHA, '#14110E'],
    ['light ink', '.viewer-floating-ink-light {', 'metronome panel: black/60 over the white sheet', 0.6, '#ffffff'],
  ] as const;

  it.each(SURFACES)('%s keeps text and control outlines readable on %s', (_ink, selector, _where, alpha, chart) => {
    const tokens = inkTokens(selector);
    const surface = wash(alpha, chart);
    for (const tier of [...BODY_TEXT_TIERS, '--mf-live', '--mf-danger', '--mf-accent']) {
      const ratio = contrastRatio(color(tokens, tier), surface);
      expect(ratio, `${tier} measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
    }
    for (const tier of ['--mf-border-strong', '--mf-focus']) {
      const ratio = contrastRatio(color(tokens, tier), surface);
      expect(ratio, `${tier} measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });

  it('dark ink never sits on an opaque studio fill (pill hover, note textarea)', () => {
    // Studio's opaque #1D1A16/#2E2A24 fills under dark ink would be
    // dark-on-dark; the dark-ink block re-points them at black tints.
    const tokens = inkTokens('.viewer-floating-ink {');
    const surface = wash(VIEWER_CHROME_WASH_ALPHA, '#ffffff');
    for (const fill of ['--mf-surface-raised', '--mf-surface-active']) {
      const flattened = composite(color(tokens, fill), surface);
      for (const tier of BODY_TEXT_TIERS) {
        expect(contrastRatio(color(tokens, tier), flattened), `${tier} on ${fill}`).toBeGreaterThanOrEqual(AA_NORMAL);
      }
    }
  });
});

/**
 * Panel ink (#719): the one text token that always contrasts with `--mf-panel`.
 * The floating-ink scopes re-point every text tier at the chart beneath (dark
 * ink over the white PDF sheet) but leave `--mf-panel` alone, so an opaque
 * `bg-panel text-ink-strong` popup inside the PDF toolbar pill painted #111111
 * on #1D1A16: the Share with band tooltip was a black box. `--mf-panel-ink` is
 * set beside `--mf-panel` in each theme block and never touched by a floating
 * scope, so a tooltip reads wherever it opens.
 */
describe('panel ink (#719)', () => {
  const THEME_BLOCKS = [
    ['paper (bare :root)', ':root {'],
    ["paper (explicit :root[data-theme='light'])", ":root[data-theme='light']"],
    ["studio (:root[data-theme='dark'])", ":root[data-theme='dark']"],
    ["studio (subtree [data-ground='studio'])", "[data-ground='studio']"],
  ] as const;

  it.each(THEME_BLOCKS)('%s sets --mf-panel-ink readable on --mf-panel', (_label, selector) => {
    const tokens = blockTokens(selector);
    for (const panel of ['--mf-panel', '--mf-panel-raised']) {
      const ratio = contrastRatio(color(tokens, '--mf-panel-ink'), color(tokens, panel));
      expect(ratio, `--mf-panel-ink on ${panel} measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_NORMAL);
    }
  });

  it.each([
    ['dark ink (over the PDF sheet)', '.viewer-floating-ink {'],
    ['light ink (over a dark ground)', '.viewer-floating-ink-light {'],
  ])('%s leaves --mf-panel-ink alone, so a tooltip inside the scope still reads', (_label, selector) => {
    expect(blockTokens(selector)['--mf-panel-ink']).toBeUndefined();
    // The failure #719 fixes, measured: a popup inside the scope, on the
    // studio ground, with the scope's own strong ink versus the panel ink.
    const tokens = { ...blockTokens("[data-ground='studio']"), ...blockTokens(selector) };
    const panel = color(tokens, '--mf-panel');
    expect(contrastRatio(color(tokens, '--mf-panel-ink'), panel)).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it('the exact pair that made Share with band a black box now passes', () => {
    const tokens = { ...blockTokens("[data-ground='studio']"), ...blockTokens('.viewer-floating-ink {') };
    // The scope's strong ink on the studio panel is the shipped bug; recorded so
    // the reason the tooltip does not use text-ink-strong survives.
    expect(contrastRatio(color(tokens, '--mf-text-strong'), color(tokens, '--mf-panel'))).toBeLessThan(AA_LARGE);
    expect(contrastRatio(color(tokens, '--mf-panel-ink'), color(tokens, '--mf-panel'))).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

/**
 * Chart ink (#698): what ChartPreview draws the BarStock chart with. On paper
 * it is held to AA like body copy — SongForge's preview sat at 1.4:1 before
 * these tokens existed. On studio the values are pinned to the greys the
 * viewer has always used (chords are 3.7:1 there, below the floor; raising
 * them is a viewer change that waits for a look by eye), so a retune is a
 * deliberate edit to this test, not drift.
 */
const CHART_INK = ['--mf-chart-lyric', '--mf-chart-lead', '--mf-chart-chord', '--mf-chart-section'];

describe.each([
  ['paper (bare :root)', ':root {'],
  ["paper (explicit :root[data-theme='light'])", ":root[data-theme='light']"],
])('chart ink on %s', (_label, selector) => {
  const tokens = blockTokens(selector);
  const against = surfaces(tokens, [...GROUND_SURFACES, ...RAISED_SURFACES]);
  it.each(CHART_INK)('%s clears AA on every surface a chart is previewed on', (tier) => {
    const failing = against
      .map((bg) => ({ bg: bg.name, ratio: contrastRatio(color(tokens, tier), bg.rgba) }))
      .filter((r) => r.ratio < AA_NORMAL)
      .map((r) => `${tier} on ${r.bg}: ${r.ratio.toFixed(2)}:1`);
    expect(failing).toEqual([]);
  });
});

/**
 * The paged BarStock sheet's small print (readability sweep, 2026-10-29): the
 * footer and the header's "·" separators, drawn by printLayouts.css on the
 * near-white `.sb-sheet` in every appearance and in print. One value in every
 * block, so the sheet prints as it reads. Held to AA on the sheet and under
 * the floating chrome's black/25 wash (VIEWER_CHROME_BACKDROP): the setlist
 * note panel wears it, and on a phone that panel is a bottom sheet over the
 * page's foot, where the footer is. The toolbar pill (white at 72%, PR 2) no
 * longer wears it and is not what this certifies; the page pill and the
 * metronome control sit in the band the page reserves for them, clear of the
 * footer (#740).
 */
describe('chart meta ink on the paged sheet', () => {
  const sheetCss = readFileSync(resolve(process.cwd(), 'src/components/print/printLayouts.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const sheetStart = sheetCss.indexOf('.sb-sheet {');
  const sheetBody = sheetCss.slice(sheetStart, sheetCss.indexOf('}', sheetStart));
  const sheet = parseColor(sheetBody.match(/background:\s*([^;]+);/)![1].trim())!;
  const BLOCKS = [':root {', ":root[data-theme='light']", ":root[data-theme='dark']", "[data-ground='studio']"];

  it('is one value in every appearance block', () => {
    expect(new Set(BLOCKS.map((b) => blockTokens(b)['--mf-chart-meta'])).size).toBe(1);
  });

  it('the footer and the separators take it, with a fallback equal to the token', () => {
    const value = blockTokens(':root {')['--mf-chart-meta'].toLowerCase();
    for (const rule of ['.sb-sep {', '.sb-foot {']) {
      const start = sheetCss.indexOf(rule);
      expect(sheetCss.slice(start, sheetCss.indexOf('}', start)).toLowerCase()).toContain(`color: var(--mf-chart-meta, ${value})`);
    }
  });

  it.each(BLOCKS)('clears AA on the sheet and under the note panel\'s black/25 wash (%s)', (selector) => {
    const ink = color(blockTokens(selector), '--mf-chart-meta');
    const wash = { r: 0, g: 0, b: 0, a: VIEWER_CHROME_WASH_ALPHA };
    expect(contrastRatio(ink, sheet)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrastRatio(composite(wash, ink), composite(wash, sheet))).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

it("studio chart ink is pinned to the viewer's historical greys", () => {
  const tokens = blockTokens("[data-ground='studio']");
  expect([...CHART_INK, '--mf-chart-slash', '--mf-chart-measure-num'].map((t) => `${t}: ${tokens[t]}`)).toEqual([
    '--mf-chart-lyric: #E5E7EB',
    '--mf-chart-lead: #D1D5DB',
    '--mf-chart-chord: #6B7280',
    '--mf-chart-section: #D4714A',
    '--mf-chart-slash: #4B5563',
    '--mf-chart-measure-num: #4B5563',
  ]);
});
