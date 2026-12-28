import { describe, it, expect } from 'vitest';
import { barstockLeaderSong, pdfLeaderSong, type PdfLeaderView } from './grooveSyncLeaderSongLogic';

const view = (extra: Partial<PdfLeaderView> = {}): PdfLeaderView => ({
  rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 },
  source: 'standard',
  wire: {},
  layout: undefined,
  page: 1,
  pageCount: 3,
  broadcastPages: 1,
  ...extra,
});

describe('pdfLeaderSong (#1073)', () => {
  it('page 2 of 3, one page per view: page 1 (0-indexed), the count, one visible page', () => {
    expect(pdfLeaderSong(view({ page: 2 }))).toMatchObject({ currentPage: 1, pageCount: 3, visiblePages: 1 });
  });

  it('no count yet, on page 3: page 0 and no pageCount', () => {
    const song = pdfLeaderSong(view({ page: 3, pageCount: 0 }));
    expect(song.currentPage).toBe(0);
    expect(song).not.toHaveProperty('pageCount');
  });

  it('two pages per view on page 3 of 3: the pair that holds it starts at page 2 (0-indexed 1)', () => {
    expect(pdfLeaderSong(view({ page: 3, broadcastPages: 2 }))).toMatchObject({ currentPage: 1, pageCount: 3, visiblePages: 2 });
  });

  it('the layout, the source and the wire fields pass through', () => {
    const song = pdfLeaderSong(view({
      source: 'pdf',
      layout: 'compact',
      wire: { chartId: 'nico/x', version: 'sha-x', userHeld: true },
    }));
    expect(song).toMatchObject({ source: 'pdf', layout: 'compact', chartId: 'nico/x', version: 'sha-x', userHeld: true });
  });

  it('carries no songSeq', () => {
    expect(pdfLeaderSong(view())).not.toHaveProperty('songSeq');
  });
});

describe('barstockLeaderSong (#1073)', () => {
  const rendition = { title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0, tempoBpm: 140 };

  it('page 0 and no pageCount: a BarStock follower turns its own pages', () => {
    const song = barstockLeaderSong(rendition, {});
    expect(song).toMatchObject({ title: 'Blue Bossa', concertKey: 'c', source: 'barstock', currentPage: 0, tempoBpm: 140 });
    expect(song).not.toHaveProperty('pageCount');
  });

  it('the wire fields pass through', () => {
    expect(barstockLeaderSong(rendition, { chartId: 'nico/x', version: 'sha-x', userHeld: true }))
      .toMatchObject({ chartId: 'nico/x', version: 'sha-x', userHeld: true });
  });

  it('carries no songSeq', () => {
    expect(barstockLeaderSong(rendition, {})).not.toHaveProperty('songSeq');
  });

  it("a leader on the chords view says so: view 'chords' with the sheet's chart id and version (#1087)", () => {
    const version = 'a'.repeat(64);
    expect(barstockLeaderSong(rendition, { chartId: 'neonscribe/x', version }, 'chords'))
      .toMatchObject({ source: 'barstock', chartId: 'neonscribe/x', version, view: 'chords' });
  });

  it("a leader on the chords view showing another version's form names that version as formVersion", () => {
    const version = 'a'.repeat(64);
    const form = 'b'.repeat(64);
    expect(barstockLeaderSong(rendition, { chartId: 'neonscribe/x', version }, 'chords', form))
      .toMatchObject({ chartId: 'neonscribe/x', version, view: 'chords', formVersion: form });
  });

  it("carries no formVersion when the form is the copy's own version, or off the chords view", () => {
    const version = 'a'.repeat(64);
    expect(barstockLeaderSong(rendition, { chartId: 'neonscribe/x', version }, 'chords', version)).not.toHaveProperty('formVersion');
    expect(barstockLeaderSong(rendition, { chartId: 'neonscribe/x', version }, 'chords')).not.toHaveProperty('formVersion');
    expect(barstockLeaderSong(rendition, { chartId: 'neonscribe/x', version }, undefined, 'b'.repeat(64))).not.toHaveProperty('formVersion');
  });

  it('with no view argument there is no view property', () => {
    expect(barstockLeaderSong(rendition, { chartId: 'neonscribe/x', version: 'a'.repeat(64) })).not.toHaveProperty('view');
  });
});

describe('pdfLeaderSong: one song of a PDF with many songs', () => {
  it('carries the page range; the page numbers it sends are those of the view', () => {
    const withPages = pdfLeaderSong(view({ source: 'pdf', page: 2, pageCount: 6, pages: '7-12' }));
    const without = pdfLeaderSong(view({ source: 'pdf', page: 2, pageCount: 6 }));
    expect(withPages.pages).toBe('7-12');
    expect(withPages).toMatchObject({ currentPage: 1, pageCount: 6 });
    expect({ ...withPages, pages: undefined }).toEqual({ ...without, pages: undefined });
    expect(without).not.toHaveProperty('pages');
  });
});
