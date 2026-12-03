// @vitest-environment happy-dom
//
// #389: keys must be at least 44px tall with clear gaps — the picker
// applies-and-dismisses on tap, so a fat finger on a 32px black key
// silently renders the wrong chart. Asserts the size classes, not pixels
// (happy-dom does no layout).
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { PianoKeyGrid } from './PianoKeyGrid';

afterEach(cleanup);

const cell = (value: string, label: string) => ({ value, label, isSelected: false, isStandard: false });

describe('PianoKeyGrid touch targets (#389)', () => {
  it('white keys are 64px min height, black keys 56px, rows 12px apart', () => {
    render(
      <PianoKeyGrid
        blackKeys={[cell('df', 'D♭'), null]}
        whiteKeys={[cell('c', 'C'), cell('d', 'D')]}
        onSelect={() => {}}
      />,
    );
    const white = screen.getByRole('button', { name: 'C' });
    const black = screen.getByRole('button', { name: 'D♭' });
    expect(white.className).toContain('min-h-16');
    expect(black.className).toContain('min-h-14');
    expect(white.className).toContain('text-base');
    // #396: 8px gap below Tailwind `sm` (640px), 12px at `sm` and up — was
    // a flat 12px (`gap-3`) at every width.
    expect(white.parentElement?.className).toContain('gap-2');
    expect(white.parentElement?.className).toContain('sm:gap-3');
    expect(black.parentElement?.className).toContain('gap-2');
    expect(black.parentElement?.className).toContain('sm:gap-3');
  });
});

// #396: below 640px a bare `1fr` track (== `minmax(auto, 1fr)`) let a
// column's min-content — the AmbitusView SVG's old fixed 52px width, or
// just a wide label — force it past its fair share of the grid, which is
// how the ambitus staff spilled out of its button at 390px (happy-dom does
// no layout, so nothing here catches the overflow itself — that's the
// Playwright spec in e2e/piano-key-grid-phone-layout.spec.ts). This only
// pins that the inline style always reads minmax(0, 1fr), not bare 1fr.
describe('PianoKeyGrid grid-template-columns (#396)', () => {
  const gridTemplateColumns = (style: string) => {
    const match = /(?:^|;)\s*grid-template-columns:\s*([^;]+);?/.exec(style);
    return match?.[1]?.trim();
  };

  it('uses minmax(0, 1fr) per key column, not bare 1fr', () => {
    render(
      <PianoKeyGrid
        blackKeys={[cell('df', 'D♭'), null]}
        whiteKeys={[cell('c', 'C'), cell('d', 'D')]}
        onSelect={() => {}}
      />,
    );
    const container = screen.getByRole('button', { name: 'C' }).parentElement;
    expect(gridTemplateColumns(container?.getAttribute('style') ?? '')).toBe(
      'repeat(4, minmax(0, 1fr))',
    );
  });

  it('with the clef glyph: minmax(0, 1fr) key columns plus the fixed 24px trailing column', () => {
    render(
      <PianoKeyGrid
        blackKeys={[cell('df', 'D♭'), null]}
        whiteKeys={[cell('c', 'C'), cell('d', 'D')]}
        onSelect={() => {}}
        showClefGlyph
      />,
    );
    const container = screen.getByRole('button', { name: 'C' }).parentElement;
    expect(gridTemplateColumns(container?.getAttribute('style') ?? '')).toBe(
      'repeat(4, minmax(0, 1fr)) 24px',
    );
  });
});

// #389 follow-up: black keys drifted off the white-key boundaries because the
// black/white rows were two independent flex tracks with different pitch
// (see centring-brief.md). Both rows now live in one 14-column CSS grid
// (2 columns per white key) so a black key's span is structurally locked to
// straddle the boundary between its neighbouring white keys, at any width.
describe('PianoKeyGrid black-key centring (#389 follow-up)', () => {
  const columnRange = (style: string, prop: 'gridColumn' | 'gridRow') => {
    // happy-dom serializes inline `style` as CSS text with kebab-case props.
    const kebab = prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    const match = new RegExp(`(?:^|;)\\s*${kebab}:\\s*([^;]+);?`).exec(style);
    return match?.[1]?.trim();
  };

  it('shares one grid: white key i spans cols 2i+1..2i+2, black key i spans 2i+2..2i+3 (same row of gaps)', () => {
    render(
      <PianoKeyGrid
        blackKeys={[cell('df', 'D♭'), cell('ef', 'E♭'), null, cell('gf', 'G♭'), cell('af', 'A♭'), cell('bf', 'B♭'), null]}
        whiteKeys={[
          cell('c', 'C'),
          cell('d', 'D'),
          cell('e', 'E'),
          cell('f', 'F'),
          cell('g', 'G'),
          cell('a', 'A'),
          cell('b', 'B'),
        ]}
        onSelect={() => {}}
      />,
    );

    const white = ['C', 'D', 'E', 'F', 'G', 'A', 'B'].map((name) =>
      screen.getByRole('button', { name }),
    );
    const black = ['D♭', 'E♭', 'G♭', 'A♭', 'B♭'].map((name) =>
      screen.getByRole('button', { name }),
    );

    // Every key lives in the same grid container — the shared track/gap
    // structure is what guarantees equal pitch on both rows.
    const container = white[0].parentElement;
    expect(container).toBe(black[0].parentElement);
    black.forEach((btn) => expect(btn.parentElement).toBe(container));

    // White key i (0-indexed) spans grid columns 2i+1..2i+3 (line numbers).
    white.forEach((btn, i) => {
      expect(columnRange(btn.getAttribute('style') ?? '', 'gridColumn')).toBe(
        `${2 * i + 1} / ${2 * i + 3}`,
      );
      expect(columnRange(btn.getAttribute('style') ?? '', 'gridRow')).toBe('2');
    });

    // Black key at white-array index i spans 2i+2..2i+4, straddling the
    // boundary line (2i+3) between white key i and white key i+1.
    const blackWhiteIndices = [0, 1, 3, 4, 5];
    black.forEach((btn, k) => {
      const i = blackWhiteIndices[k];
      expect(columnRange(btn.getAttribute('style') ?? '', 'gridColumn')).toBe(
        `${2 * i + 2} / ${2 * i + 4}`,
      );
      expect(columnRange(btn.getAttribute('style') ?? '', 'gridRow')).toBe('1');
    });
  });

  it('null black-key gaps (E-F, B-C) render nothing', () => {
    render(
      <PianoKeyGrid
        blackKeys={[cell('df', 'D♭'), null]}
        whiteKeys={[cell('c', 'C'), cell('d', 'D')]}
        onSelect={() => {}}
      />,
    );
    // Only one black button (D♭) plus two white buttons — no placeholder
    // element rendered for the null gap.
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });

  it('the clef-glyph column sits in its own trailing grid column, row 2 only, and does not shift key columns', () => {
    render(
      <PianoKeyGrid
        blackKeys={[cell('df', 'D♭'), null]}
        whiteKeys={[cell('c', 'C'), cell('d', 'D')]}
        onSelect={() => {}}
        showClefGlyph
      />,
    );
    const white = screen.getByRole('button', { name: 'D' });
    // Last white key (index 1 of 2) still spans cols 3..5 — unaffected by
    // the clef column appended after column 4.
    expect(columnRange(white.getAttribute('style') ?? '', 'gridColumn')).toBe('3 / 5');

    const clef = screen.getByTitle('Treble clef');
    expect(columnRange(clef.getAttribute('style') ?? '', 'gridColumn')).toBe('5 / 6');
    expect(columnRange(clef.getAttribute('style') ?? '', 'gridRow')).toBe('2');
  });
});

it('outlines a selected key and leaves unselected keys without the selection outline', () => {
  render(<PianoKeyGrid blackKeys={[cell('df', 'D♭')]} whiteKeys={[{ ...cell('c', 'C'), isSelected: true }]} onSelect={() => {}} />);
  expect(screen.getByRole('button', { name: 'C' }).classList.contains('outline-accent-strong')).toBe(true);
  expect(screen.getByRole('button', { name: 'D♭' }).classList.contains('outline-accent-strong')).toBe(false);
});

// #761: the PDF viewer's key row draws an ambitus staff under each label, and
// that staff's accidentals are SVG <text> glyphs. Without its own name the
// button's text read "D♭♭♭" (label + two flatted range notes) to anything
// reading content — a smoke, a screen reader. The button is named by its
// label alone and the staff is hidden from assistive tech.
describe('PianoKeyGrid accessible names with an ambitus (#761)', () => {
  it('names a black key by its label even when both range notes are flatted', () => {
    // E♭4 (63) and A♭4 (68): black keys draw flats, so the staff holds two ♭.
    const dFlat = { ...cell('df', 'D♭'), ambitus: { low: 63, high: 68 } };
    const { container } = render(
      <PianoKeyGrid blackKeys={[dFlat]} whiteKeys={[cell('c', 'C')]} onSelect={() => {}} showClefGlyph />,
    );
    expect(container.querySelectorAll('svg text')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'D♭' })).toBeTruthy();
  });

  it('names a white key by its label even when both range notes are sharped', () => {
    // F♯4 (66) and G♯5 (80): white keys draw sharps.
    const e = { ...cell('e', 'E'), ambitus: { low: 66, high: 80 } };
    const { container } = render(
      <PianoKeyGrid blackKeys={[null]} whiteKeys={[e]} onSelect={() => {}} showClefGlyph />,
    );
    expect(container.querySelectorAll('svg text')).toHaveLength(2);
    const button = screen.getByRole('button', { name: 'E' });
    expect(button.getAttribute('aria-label')).toBe('E');
    // The visible label text is unchanged.
    expect(button.querySelector('span')?.textContent).toBe('E');
  });
});

// #764: the staff used to spell by the row the key sits on (black keys
// flats, white keys sharps), so F's range read E♯ instead of F and G's read
// A♭ instead of G♯. The range notes are concert pitches; their spelling
// follows the cell's concert key through `shouldUseFlats`, the one rule.
describe('PianoKeyGrid range accidentals spell by the key (#764)', () => {
  const glyphs = (container: HTMLElement) =>
    [...container.querySelectorAll('svg text')].map((t) => t.textContent);

  it('a white flat key (F) draws flats', () => {
    // E♭4 (63) and A♭4 (68).
    const f = { ...cell('f', 'F'), ambitus: { low: 63, high: 68 } };
    const { container } = render(
      <PianoKeyGrid blackKeys={[null]} whiteKeys={[f]} onSelect={() => {}} showClefGlyph />,
    );
    expect(glyphs(container)).toEqual(['♭', '♭']);
  });

  it('a black sharp key (F♯) draws sharps', () => {
    // C♯4 (61) and F♯4 (66).
    const fs = { ...cell('fs', 'F♯'), ambitus: { low: 61, high: 66 } };
    const { container } = render(
      <PianoKeyGrid blackKeys={[fs]} whiteKeys={[cell('c', 'C')]} onSelect={() => {}} showClefGlyph />,
    );
    expect(glyphs(container)).toEqual(['♯', '♯']);
  });

  it('on a minor song the cell spells by its spellingKey, not its value', () => {
    // The lily-form value stays 'g' (what onSelect emits); spellingKey
    // carries the mode. G minor has two flats: B♭4 (70) and E♭5 (75).
    const gm = { ...cell('g', 'Gm'), spellingKey: 'gm', ambitus: { low: 70, high: 75 } };
    const { container } = render(
      <PianoKeyGrid blackKeys={[null]} whiteKeys={[gm]} onSelect={() => {}} showClefGlyph />,
    );
    expect(glyphs(container)).toEqual(['♭', '♭']);
  });
});
