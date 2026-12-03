// @vitest-environment happy-dom
//
// #761: the staff's accidentals are SVG <text> glyphs; left exposed they are
// read as part of the key button's name ("D♭♭♭"). The staff is decoration
// for sighted users — the root is hidden from assistive tech.
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { AmbitusView } from './AmbitusView';
import { ambitusViewBox } from './ambitusViewLogic';

afterEach(cleanup);

// #763: the viewBox was a fixed 52x40, so a range note more than a step or
// two past the staff (a high key on a wide range) drew outside it and was
// clipped — ledger lines, accidental and all. The viewBox now grows to cover
// whatever is drawn; `meet` scales the staff down inside the fixed 40px.
describe('ambitusViewBox (#763)', () => {
  it('is exactly the 52x40 box when both notes sit inside it', () => {
    // C4–C5: one ledger line below, nothing above.
    expect(ambitusViewBox(60, 72, false)).toEqual({ minY: 0, height: 40 });
  });

  it('grows upward for a high note over the top line', () => {
    // C6 sits four steps over the top line (y = 0): its head crosses the top.
    const box = ambitusViewBox(60, 84, false);
    expect(box.minY).toBeLessThan(0);
    expect(box.height).toBeGreaterThan(40);
    expect(box.minY + box.height).toBeGreaterThanOrEqual(40);
  });

  it('grows downward for a low note under the bottom line', () => {
    // C3 is nine steps under the bottom line E4: y = 30 + 9 * 2.5 = 52.5.
    const box = ambitusViewBox(48, 72, false);
    expect(box.minY).toBe(0);
    expect(box.minY + box.height).toBeGreaterThanOrEqual(52.5 + 2.25 + 1);
  });
});

/** Every drawn element's vertical extent, from the rendered attributes. */
function drawnExtents(svg: SVGSVGElement): Array<{ what: string; top: number; bottom: number }> {
  const num = (el: Element, attr: string) => Number(el.getAttribute(attr));
  const out: Array<{ what: string; top: number; bottom: number }> = [];
  for (const e of svg.querySelectorAll('ellipse')) {
    const cy = num(e, 'cy');
    const ry = num(e, 'ry');
    out.push({ what: `ellipse cy=${cy}`, top: cy - ry, bottom: cy + ry });
  }
  for (const l of svg.querySelectorAll('line')) {
    const y1 = num(l, 'y1');
    const y2 = num(l, 'y2');
    out.push({ what: `line y1=${y1}`, top: Math.min(y1, y2), bottom: Math.max(y1, y2) });
  }
  for (const t of svg.querySelectorAll('text')) {
    const y = num(t, 'y');
    const half = num(t, 'font-size') / 2;
    out.push({ what: `text y=${y}`, top: y - half, bottom: y + half });
  }
  return out;
}

function parseViewBox(svg: SVGSVGElement): { minY: number; height: number } {
  const [, minY, , height] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
  return { minY, height };
}

describe('AmbitusView draws inside its viewBox (#763)', () => {
  const expectNothingClips = (lowMidi: number, highMidi: number, useFlats: boolean) => {
    const { container, unmount } = render(
      <AmbitusView lowMidi={lowMidi} highMidi={highMidi} useFlats={useFlats} />,
    );
    const svg = container.querySelector('svg')!;
    const { minY, height } = parseViewBox(svg);
    expect(Number.isFinite(minY) && Number.isFinite(height)).toBe(true);
    const extents = drawnExtents(svg);
    expect(extents.length).toBeGreaterThan(0);
    for (const { what, top, bottom } of extents) {
      expect(top, `${what} top in ${lowMidi}-${highMidi}`).toBeGreaterThanOrEqual(minY);
      expect(bottom, `${what} bottom in ${lowMidi}-${highMidi}`).toBeLessThanOrEqual(minY + height);
    }
    unmount();
  };

  it('a high C6 with its ledger lines stays inside', () => {
    expectNothingClips(60, 84, false);
  });

  it('every transposition of All of Me (D4–E5) stays inside, flats and sharps', () => {
    for (let shift = 0; shift < 12; shift++) {
      expectNothingClips(62 + shift, 76 + shift, false);
      expectNothingClips(62 + shift, 76 + shift, true);
    }
  });

  it('a very low and a very high note at once stays inside', () => {
    expectNothingClips(48, 87, true);
  });

  it('an ordinary cell keeps the 52x40 viewBox byte for byte', () => {
    const { container } = render(<AmbitusView lowMidi={63} highMidi={68} useFlats />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 52 40');
    expect(svg.getAttribute('width')).toBe('100%');
    expect(svg.getAttribute('height')).toBe('40');
    expect(svg.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
  });
});

describe('AmbitusView accessibility (#761)', () => {
  it('hides its root svg from assistive tech and claims no img role', () => {
    const { container } = render(<AmbitusView lowMidi={63} highMidi={68} useFlats />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.hasAttribute('role')).toBe(false);
    // The glyphs are still drawn.
    expect([...svg.querySelectorAll('text')].map((t) => t.textContent)).toEqual(['♭', '♭']);
  });
});
