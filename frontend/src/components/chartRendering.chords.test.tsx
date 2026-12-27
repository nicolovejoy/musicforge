// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { PrettyChordSpan } from './chartRendering';

// Chord qualities all render one shape — root span + whole quality in a
// single <sup> — as in the retired iOS app's PrettyChordView. Guards against the old
// minor split regression ("Dmin" -> inline "m" + superscript "in").
describe('PrettyChordSpan quality shape', () => {
  afterEach(cleanup);

  function shape(displayed: string) {
    const { container } = render(<PrettyChordSpan displayed={displayed} />);
    return {
      sups: [...container.querySelectorAll('sup')].map((s) => s.textContent),
      text: container.textContent,
    };
  }

  it('renders minor the same shape as maj7 — whole quality in one sup', () => {
    expect(shape('Dmin')).toEqual({ sups: ['min'], text: 'Dmin' });
    expect(shape('Gmaj7')).toEqual({ sups: ['maj7'], text: 'Gmaj7' });
  });

  it('covers the other minor spellings and plain qualities', () => {
    expect(shape('Em')).toEqual({ sups: ['m'], text: 'Em' });
    expect(shape('Am7')).toEqual({ sups: ['m7'], text: 'Am7' });
    expect(shape('G7')).toEqual({ sups: ['7'], text: 'G7' });
    expect(shape('C')).toEqual({ sups: [], text: 'C' });
  });
});
