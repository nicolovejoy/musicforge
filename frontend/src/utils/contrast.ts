/**
 * WCAG contrast math (#287).
 *
 * Nico, 2026-08-08: "a lot of the text in the web app now is a bit too hard to
 * differentiate from the background color… I can barely read the time/date
 * stamp." The #268 phase-3 token sweep moved the app's muted text onto named
 * tiers without ever checking what those tiers actually measured — three of
 * them sat between 1.9:1 and 3.7:1 against the canvas, where WCAG AA wants
 * 4.5:1 for body text.
 *
 * These helpers exist so the answer is computed rather than eyeballed, and so
 * `themeContrast.test.ts` can hold the line: a future sweep that re-dims a text
 * token fails a test instead of shipping.
 *
 * Formulas are WCAG 2.1 §1.4.3 verbatim — sRGB channel linearization, the
 * 0.2126/0.7152/0.0722 luminance weights, and (L_light + 0.05) / (L_dark + 0.05).
 */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  /** 0..1. Opaque colors are 1. */
  a: number;
}

/** WCAG AA floor for normal-size body text. */
export const AA_NORMAL = 4.5;
/** WCAG AA floor for large text (≥18.66px bold or ≥24px) and for UI glyphs. */
export const AA_LARGE = 3;

/**
 * Parse the color notations `theme.css` actually uses: `#rgb`, `#rrggbb`, and
 * `rgba(r, g, b, a)`. Anything else returns undefined rather than a wrong
 * number — a silently mis-parsed color would make the contrast test pass for
 * the wrong reason.
 */
export function parseColor(input: string): Rgba | undefined {
  const s = input.trim();

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const h = hex[1];
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
      a: 1,
    };
  }

  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
  if (rgba) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }

  return undefined;
}

/**
 * Flatten a translucent color onto an opaque one. The app's surfaces are
 * `rgba(255,255,255,0.05)`-style washes over the canvas gradient, so the
 * background text actually sits on is the composite — testing against the raw
 * token would understate how light the surface really is.
 */
export function composite(over: Rgba, under: Rgba): Rgba {
  const a = over.a;
  return {
    r: over.r * a + under.r * (1 - a),
    g: over.g * a + under.g * (1 - a),
    b: over.b * a + under.b * (1 - a),
    a: 1,
  };
}

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance. Alpha is ignored — composite first. */
export function relativeLuminance({ r, g, b }: Rgba): number {
  return (
    0.2126 * channelLuminance(r) +
    0.7152 * channelLuminance(g) +
    0.0722 * channelLuminance(b)
  );
}

/** Contrast ratio between two opaque colors, 1..21. Order does not matter. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
