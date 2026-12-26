// @vitest-environment happy-dom
//
// Issue #129: excess caret fragments beyond the chord-slot count were
// silently dropped — words vanished from the rendered chart. They must
// merge into the last slot instead.
//
// Queries scope to .bs-lyric: each line also renders its #267 flow row
// (.bs-flow, CSS-hidden outside lyrics-only mode) carrying the same text.

import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { BarsLine, ChordLyricPair, lilyToChartKey, KeyPicker } from './chartRendering';

const identity = (c: string) => c;

const lyricTexts = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.bs-lyric')).map(el => el.textContent ?? '');

describe('ChordLyricPair caret alignment (#129)', () => {
  it('renders every caret fragment when fragments match slots', () => {
    const { container } = render(
      <ChordLyricPair chords={['C', 'F']} lyric="^Monday comes ^early" displayChord={identity} />
    );
    const texts = lyricTexts(container);
    expect(texts.some(t => /Monday comes/.test(t))).toBe(true);
    expect(texts.some(t => /early/.test(t))).toBe(true);
  });

  it('merges excess caret fragments into the last slot — nothing dropped', () => {
    const { container } = render(
      <ChordLyricPair chords={['C', 'F']} lyric="^one ^two ^three ^four" displayChord={identity} />
    );
    const last = lyricTexts(container).find(t => /two/.test(t));
    expect(last).toBeDefined();
    expect(last).toContain('three');
    expect(last).toContain('four');
  });

  it('pads with empty slots when there are fewer fragments than slots', () => {
    const { container } = render(
      <ChordLyricPair chords={['C', 'F', 'G']} lyric="^only" displayChord={identity} />
    );
    expect(lyricTexts(container).some(t => /only/.test(t))).toBe(true);
    expect(container.querySelectorAll('.bs-slot')).toHaveLength(3);
  });

  it('renders the #267 flow row with the full joined lyric', () => {
    const { container } = render(
      <ChordLyricPair chords={['C', 'F']} lyric="we're ^Monday comes ^early" displayChord={identity} />
    );
    const flow = container.querySelector('.bs-flow');
    expect(flow?.textContent).toBe("we're Monday comes early");
  });

  it('renders the lyric under a chordless bar (parser now emits one empty-chord slot per empty bar)', () => {
    // Reproduces the bug found live in SongForge: a rest bar line like
    // "|||" paired with a lyric used to render nothing at all because the
    // parser gave the chordless bar zero slots — no slot, nowhere for the
    // lyric to align. The parser fix hands ChordLyricPair a slot with an
    // empty chord (['', '']), which this pins at the render layer.
    const { container } = render(
      <ChordLyricPair chords={['', '']} lyric="And I took refuge in You" displayChord={identity} />
    );
    const joined = lyricTexts(container).join('').replace(/\s+/g, ' ').trim();
    expect(joined).toBe('And I took refuge in You');
  });
});

// The API→chart display bridge. Read boundaries now hand it the canonical API
// form (#240), so it has to render minor keys — 'efm' used to fall through the
// table and come out 'Efm'.
describe('lilyToChartKey', () => {
  it('converts API-form minor keys', () => {
    expect(lilyToChartKey('efm')).toBe('Ebm');
    expect(lilyToChartKey('fsm')).toBe('F#m');
    expect(lilyToChartKey('bfm')).toBe('Bbm');
    expect(lilyToChartKey('gsm')).toBe('Abm');
  });

  it('still converts major keys', () => {
    expect(lilyToChartKey('ef')).toBe('Eb');
    expect(lilyToChartKey('c')).toBe('C');
  });

  it('leaves already-chart-form keys alone', () => {
    expect(lilyToChartKey('Ebm')).toBe('Ebm');
    expect(lilyToChartKey('Am')).toBe('Am');
    expect(lilyToChartKey('Ab')).toBe('Ab');
  });

  it('does not mistake a single-letter key for a mode marker', () => {
    expect(lilyToChartKey('b')).toBe('B');
    expect(lilyToChartKey('am')).toBe('Am');
  });
});

// SongForge authoring key picker (#275 parity follow-up): buttons must carry
// the song's mode both in their label and in the value they emit — a minor
// song's picker reads (and writes) 'Cm', never 'C'.
describe('KeyPicker (SongForge authoring)', () => {
  it('labels every button in the song mode when defaultKey is minor', () => {
    render(
      <KeyPicker viewKey="Cm" defaultKey="Cm" onChange={() => {}} />
    );
    const labels = screen.getAllByRole('button').map(b => b.textContent);
    expect(labels).toContain('Cm');
    expect(labels).toContain('Ebm');
    expect(labels).toContain('F#m');
    // No bare major label leaks through.
    expect(labels).not.toContain('C');
  });

  it('labels every button major (no suffix) when defaultKey is major', () => {
    render(
      <KeyPicker viewKey="C" defaultKey="C" onChange={() => {}} />
    );
    const labels = screen.getAllByRole('button').map(b => b.textContent);
    expect(labels).toContain('C');
    expect(labels).not.toContain('Cm');
  });

  it('emits a mode-carrying value on click for a minor song', () => {
    const onChange = vi.fn();
    render(
      <KeyPicker viewKey="Cm" defaultKey="Cm" onChange={onChange} />
    );
    const gButton = screen.getAllByRole('button').find(b => b.textContent === 'Gm')!;
    fireEvent.click(gButton);
    expect(onChange).toHaveBeenCalledWith('Gm');
  });

  it('emits a bare (major) value on click for a major song', () => {
    const onChange = vi.fn();
    render(
      <KeyPicker viewKey="C" defaultKey="C" onChange={onChange} />
    );
    const gButton = screen.getAllByRole('button').find(b => b.textContent === 'G')!;
    fireEvent.click(gButton);
    expect(onChange).toHaveBeenCalledWith('G');
  });

  it('falls back to viewKey mode when defaultKey is absent (new draft)', () => {
    render(
      <KeyPicker viewKey="Am" onChange={() => {}} />
    );
    const labels = screen.getAllByRole('button').map(b => b.textContent);
    expect(labels).toContain('Am');
    expect(labels).toContain('Cm');
  });

  it('highlights the selected button form-insensitively', () => {
    // viewKey in API form ('efm') must still highlight the chart-form 'Ebm' button.
    render(
      <KeyPicker viewKey="efm" defaultKey="Cm" onChange={() => {}} />
    );
    const ebButton = screen.getAllByRole('button').find(b => b.textContent === 'Ebm')!;
    expect(ebButton.className).toContain('outline-accent-strong');
  });
});

// Ruled 2026-12-26: the outline diamond is too faint in a lighter ink, so the hold mark takes its chord's own
// colour (it sets none, on screen or in print); push and stop keep theirs. All three stay 70% of the chord's size.
describe('chord marks in the SongForge preview', () => {
  const mark = (container: HTMLElement, glyph: string) => {
    const found = Array.from(container.querySelectorAll('span')).filter(el => el.textContent === glyph && el.children.length === 0);
    expect(found).toHaveLength(1);
    return found[0];
  };
  const coloured = (el: Element) => el.className.split(/\s+/).filter(c => /(^|:)text-(?!\[)/.test(c));

  it('draws the hold mark in the colour of its chord, in a bars line and over words', () => {
    const measures = [{ slots: [{ chord: 'C', annotation: 'push' as const }, { chord: 'F', annotation: 'stop' as const }, { chord: 'G', annotation: 'hold' as const }] }];
    for (const node of [
      <BarsLine measures={measures} displayChord={identity} />,
      <ChordLyricPair measures={measures} lyric="^one ^two ^three" displayChord={identity} />,
    ]) {
      const { container, unmount } = render(node);
      const hold = mark(container, '\u25C7');
      expect(coloured(hold)).toEqual([]);
      expect(hold.className).toContain('text-[0.7em]');
      expect(hold.parentElement?.className).toContain('text-chart-chord');
      expect(hold.parentElement?.className).toContain('print:text-black');
      for (const glyph of ['>', '^']) {
        expect(coloured(mark(container, glyph))).toEqual(['text-amber-500', 'print:text-gray-700']);
        expect(mark(container, glyph).className).toContain('text-[0.7em]');
      }
      unmount();
    }
  });
});
