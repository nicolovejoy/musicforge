// The toolbar pill's own surface and ink (ruled 2026-12-08, round 2): white at
// 72% with no blur, ember ink #8A3D1E. Pure maths plus a read of theme.css; no DOM.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AA_LARGE, AA_NORMAL, composite, contrastRatio, parseColor, type Rgba } from './contrast';
import {
  VIEWER_PILL_BORDER,
  VIEWER_PILL_INK,
  VIEWER_PILL_SURFACE,
  VIEWER_PILL_SURFACE_ALPHA,
} from './viewerToolbarLogic';

const THEME_CSS = readFileSync(
  join(fileURLToPath(new URL('.', import.meta.url)), '..', 'styles', 'theme.css'),
  'utf8',
);

function color(input: string): Rgba {
  const c = parseColor(input);
  if (!c) throw new Error(`unparsed colour ${input}`);
  return c;
}

/** The body of `.name { ... }` in theme.css. */
function scopeBody(name: string): string {
  const m = new RegExp(`(?:^|\\n)\\.${name}\\s*\\{([^}]*)\\}`).exec(THEME_CSS);
  if (!m) throw new Error(`no .${name} block in theme.css`);
  return m[1];
}

function propertyNames(body: string): string[] {
  return [...body.matchAll(/(--mf-[a-z-]+)\s*:/g)].map((m) => m[1]).sort();
}

function propertyValue(body: string, prop: string): string {
  const m = new RegExp(`${prop}\\s*:\\s*([^;]+);`).exec(body);
  if (!m) throw new Error(`no ${prop}`);
  return m[1].trim();
}

describe('the toolbar pill surface', () => {
  it('the class literal carries VIEWER_PILL_SURFACE_ALPHA', () => {
    const m = /^bg-white\/\[([\d.]+)\]$/.exec(VIEWER_PILL_SURFACE);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(VIEWER_PILL_SURFACE_ALPHA);
  });

  it('carries no blur, so nothing blurred sits in the installed app top strip', () => {
    expect(VIEWER_PILL_SURFACE).not.toContain('backdrop-blur');
    expect(VIEWER_PILL_BORDER).not.toContain('backdrop-blur');
  });

  it('the border is 2px, drawn from --mf-pill-border: the ember ink at 55%', () => {
    expect(VIEWER_PILL_BORDER).toContain('border-2');
    expect(VIEWER_PILL_BORDER).toContain('border-[var(--mf-pill-border)]');
    const border = color(propertyValue(scopeBody('viewer-pill-ink'), '--mf-pill-border'));
    const ink = color(VIEWER_PILL_INK);
    expect({ r: border.r, g: border.g, b: border.b }).toEqual({ r: ink.r, g: ink.g, b: ink.b });
    expect(border.a).toBe(0.55);
  });
});

describe('ember ink on the pill surface', () => {
  const ink = color(VIEWER_PILL_INK);
  const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  const studio = color('#14110E');
  const wash: Rgba = { ...white, a: VIEWER_PILL_SURFACE_ALPHA };

  it('reads at 4.5:1 or better over a white page (computed 7.6:1)', () => {
    const ratio = contrastRatio(ink, composite(wash, white));
    expect(ratio).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it('reads at 3:1 or better over the studio ground (computed 4.0:1, on about #BDBCBC)', () => {
    const ratio = contrastRatio(ink, composite(wash, studio));
    expect(ratio).toBeGreaterThanOrEqual(AA_LARGE);
  });
});

describe('.viewer-pill-ink in theme.css', () => {
  const floating = scopeBody('viewer-floating-ink');
  const pill = scopeBody('viewer-pill-ink');

  it('defines every custom property .viewer-floating-ink defines, and only --mf-pill-border besides', () => {
    const have = propertyNames(pill);
    const want = propertyNames(floating);
    expect(want.filter((p) => !have.includes(p))).toEqual([]);
    expect(have.filter((p) => !want.includes(p))).toEqual(['--mf-pill-border']);
  });

  it('puts the ember ink on every text tier, the accent and live', () => {
    for (const p of [
      '--mf-text-strong',
      '--mf-text',
      '--mf-text-hover',
      '--mf-text-muted',
      '--mf-text-dim',
      '--mf-text-faint',
      '--mf-accent',
      '--mf-accent-ink',
      '--mf-live',
      '--mf-border-strong',
    ]) {
      expect(propertyValue(pill, p).toUpperCase()).toBe(VIEWER_PILL_INK);
    }
  });

  it('keeps danger, halo and focus as the dark floating ink has them', () => {
    expect(propertyValue(pill, '--mf-danger')).toBe('#7F1D1D');
    expect(propertyValue(pill, '--mf-floating-halo')).toBe('#FFFFFF');
    expect(propertyValue(pill, '--mf-focus')).toBe(propertyValue(floating, '--mf-focus'));
  });

  it('turns the black surface tints into ember tints at the same alphas', () => {
    for (const p of ['--mf-surface-raised', '--mf-surface-active']) {
      const was = color(propertyValue(floating, p));
      const now = color(propertyValue(pill, p));
      expect({ r: now.r, g: now.g, b: now.b }).toEqual({ r: 138, g: 61, b: 30 });
      expect(now.a).toBe(was.a);
    }
  });
});

describe('the pill children that bring their own colours', () => {
  const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  const studioBody = /\[data-ground='studio'\]\s*\{([^}]*)\}/.exec(THEME_CSS)?.[1] ?? '';
  const studio = color(propertyValue(studioBody, '--mf-bg-a'));
  const pill = scopeBody('viewer-pill-ink');
  const surface = (under: Rgba) => composite({ ...white, a: VIEWER_PILL_SURFACE_ALPHA }, under);

  // Every pill button can take keyboard focus; index.css paints a 2px
  // --mf-focus outline 2px outside it, on the pill surface (UI floor 3:1).
  it('the focus ring reads on the pill over a white page and over the studio ground', () => {
    const ring = color(propertyValue(pill, '--mf-focus'));
    expect(contrastRatio(ring, surface(white))).toBeGreaterThanOrEqual(AA_LARGE);
    expect(contrastRatio(ring, surface(studio))).toBeGreaterThanOrEqual(AA_LARGE);
  });

  // Return to session (ReturnToSessionButton, toolbar variant): text-live on
  // the studio live tint, which the pill scope does not re-point. Its hover
  // darkens the border, not the fill, so rest is the only fill to measure.
  // The glyph is a 28px icon: the UI floor over the studio ground, AA for
  // body text over the white page.
  it('Return to session: ember on the live tint reads over a white page and over the studio ground', () => {
    const ink = color(propertyValue(pill, '--mf-live'));
    const tint = color(propertyValue(studioBody, '--mf-live-tint'));
    expect(contrastRatio(ink, composite(tint, surface(white)))).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrastRatio(ink, composite(tint, surface(studio)))).toBeGreaterThanOrEqual(AA_LARGE);
  });

  // A plain pill button under its hover or pressed fill (TOOLBAR_BUTTON's
  // hover:bg-surface-active, the metronome's bg-surface-active).
  it('ember stays readable under the pill buttons\' hover fill over a white page', () => {
    const ink = color(VIEWER_PILL_INK);
    const active = color(propertyValue(pill, '--mf-surface-active'));
    expect(contrastRatio(ink, composite(active, surface(white)))).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});
