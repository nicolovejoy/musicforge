import { describe, it, expect } from 'vitest';
import { BUNDLE_JSON_ONLY_MESSAGE, exportSetlist, jsonOnlyImportRefusal, parseInterchangeSetlist } from './setlistInterchange';
import type { Setlist } from '@/types/setlist';
import type { SongSummary } from '@/types/catalog';

function makeSetlist(overrides: Partial<Setlist> = {}): Setlist {
  return {
    id: 'test-id',
    name: 'Friday Night Gig',
    ownerId: 'user-1',
    shares: [],
    createdAt: new Date('2026-02-28T00:00:00Z'),
    updatedAt: new Date('2026-02-28T00:00:00Z'),
    items: [],
    ...overrides,
  };
}

describe('exportSetlist', () => {
  it('exports empty setlist with metadata', () => {
    const result = exportSetlist(makeSetlist());
    expect(result.format).toBe('musicforge-setlist');
    expect(result.version).toBe(1);
    expect(result.name).toBe('Friday Night Gig');
    expect(result.songs).toEqual([]);
    expect(result.group).toBeUndefined();
    expect(result.exportedAt).toBeTruthy();
  });

  it('includes group name when provided', () => {
    const result = exportSetlist(makeSetlist(), 'Manine');
    expect(result.group).toBe('Manine');
  });

  it('exports song with key as object', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([{ title: 'Autumn Leaves', key: 'Gm' }]);
  });

  it('exports song without key as title-only object', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'All the Things You Are', concertKey: null, position: 0, octaveOffset: 0, notes: null },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([{ title: 'All the Things You Are' }]);
  });

  it('includes octave offset', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'My Funny Valentine', concertKey: 'c', position: 0, octaveOffset: -1, notes: null },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([{ title: 'My Funny Valentine', key: 'C', octave: -1 }]);
  });

  it('includes notes', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Blue Bossa', concertKey: 'cm', position: 0, octaveOffset: 0, notes: 'Slow intro' },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([{ title: 'Blue Bossa', key: 'Cm', notes: 'Slow intro' }]);
  });

  it('includes language', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null, lyricsLanguage: 'french' },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([{ title: 'Autumn Leaves', key: 'Gm', language: 'french' }]);
  });

  it('exports set breaks', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null },
        { id: '2', songTitle: '', concertKey: null, position: 1, octaveOffset: 0, notes: null, isSetBreak: true },
        { id: '3', songTitle: 'Blue Bossa', concertKey: 'cm', position: 2, octaveOffset: 0, notes: null },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([
      { title: 'Autumn Leaves', key: 'Gm' },
      { break: true },
      { title: 'Blue Bossa', key: 'Cm' },
    ]);
  });

  it('converts API keys to ASCII display keys', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Song 1', concertKey: 'bf', position: 0, octaveOffset: 0, notes: null },
        { id: '2', songTitle: 'Song 2', concertKey: 'fs', position: 1, octaveOffset: 0, notes: null },
        { id: '3', songTitle: 'Song 3', concertKey: 'efm', position: 2, octaveOffset: 0, notes: null, lyricsLanguage: 'english' },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([
      { title: 'Song 1', key: 'Bb' },
      { title: 'Song 2', key: 'F#' },
      { title: 'Song 3', key: 'Ebm', language: 'english' },
    ]);
  });

  it('exports extra params from setlist items', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Blue Bossa', position: 0, octaveOffset: 0, notes: null, params: { whatKey: 'cm', useAlternateChords: true, whatClef: 'alto' } },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([
      { title: 'Blue Bossa', key: 'Cm', params: { useAlternateChords: true, whatClef: 'alto' } },
    ]);
  });

  it('exports key from params.whatKey with concertKey fallback', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Song A', position: 0, octaveOffset: 0, notes: null, params: { whatKey: 'ef' } },
        { id: '2', songTitle: 'Song B', position: 1, octaveOffset: 0, notes: null, concertKey: 'bf' },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([
      { title: 'Song A', key: 'Eb' },
      { title: 'Song B', key: 'Bb' },
    ]);
  });

  it('includes tempoBPM from user metronome settings', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null },
        { id: '2', songTitle: 'Blue Bossa', concertKey: 'cm', position: 1, octaveOffset: 0, notes: null },
      ],
    });
    const metronomeSettings = {
      'Autumn Leaves': { bpm: 160 },
    };
    const result = exportSetlist(setlist, undefined, metronomeSettings);
    expect(result.songs).toEqual([
      { title: 'Autumn Leaves', key: 'Gm', tempoBPM: 160 },
      { title: 'Blue Bossa', key: 'Cm' },
    ]);
  });

  it('prefers item-level tempo over metronome settings', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null, params: { whatKey: 'gm', tempoBpm: '140' } },
      ],
    });
    const metronomeSettings = { 'Autumn Leaves': { bpm: 160 } };
    const result = exportSetlist(setlist, undefined, metronomeSettings);
    expect((result.songs[0] as { tempoBPM?: number }).tempoBPM).toBe(140);
  });

  it('exports songID when the item carries one, omits it otherwise', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', songID: 'id-1', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null },
        { id: '2', songTitle: 'Custom Chart', concertKey: null, position: 1, octaveOffset: 0, notes: null },
      ],
    });
    const result = exportSetlist(setlist);
    expect(result.songs).toEqual([
      { title: 'Autumn Leaves', songID: 'id-1', key: 'Gm' },
      { title: 'Custom Chart' },
    ]);
  });

  it('round-trips songID through export and import', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', songID: 'id-1', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null },
      ],
    });
    const imported = parseInterchangeSetlist(JSON.stringify(exportSetlist(setlist)));
    expect(imported.items[0].songID).toBe('id-1');
  });

  it('falls back to the catalog default tempo when no override or metronome setting', () => {
    const catalog = [
      { title: 'Autumn Leaves', default_key: 'gm', tempo_bpm: 120 },
      { title: 'Blue Bossa', default_key: 'cm', tempo_bpm: null },
    ] as SongSummary[];
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null },
        { id: '2', songTitle: 'Blue Bossa', concertKey: 'cm', position: 1, octaveOffset: 0, notes: null },
      ],
    });
    const result = exportSetlist(setlist, undefined, undefined, catalog);
    expect(result.songs).toEqual([
      { title: 'Autumn Leaves', key: 'Gm', tempoBPM: 120 },
      { title: 'Blue Bossa', key: 'Cm' },
    ]);
  });

  it('catalog fallback resolves by songID over title', () => {
    const catalog = [
      { title: 'Black Orpheus (A Day in the Life of a Fool)', song_id: 'id-1', default_key: 'am', tempo_bpm: 130 },
    ] as SongSummary[];
    const setlist = makeSetlist({
      items: [
        // Stale title on the item; songID still resolves (#88).
        { id: '1', songTitle: 'Black Orpheus', songID: 'id-1', concertKey: 'am', position: 0, octaveOffset: 0, notes: null },
      ],
    });
    const result = exportSetlist(setlist, undefined, undefined, catalog);
    expect((result.songs[0] as { tempoBPM?: number }).tempoBPM).toBe(130);
  });

  it('item override beats metronome settings and catalog default', () => {
    const catalog = [
      { title: 'Autumn Leaves', default_key: 'gm', tempo_bpm: 120 },
    ] as SongSummary[];
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', position: 0, octaveOffset: 0, notes: null, rendition: { title: 'Autumn Leaves', concertKey: 'gm', octaveOffset: 0, tempoBpm: 140 } },
      ],
    });
    const result = exportSetlist(setlist, undefined, { 'Autumn Leaves': { bpm: 160 } }, catalog);
    expect((result.songs[0] as { tempoBPM?: number }).tempoBPM).toBe(140);
  });

  it('exports timeSignature from item params', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Take Five', concertKey: 'efm', position: 0, octaveOffset: 0, notes: null, params: { whatKey: 'efm', tempoBpm: '176', timeSignature: '5/4' } },
      ],
    });
    const result = exportSetlist(setlist);
    const song = result.songs[0] as { tempoBPM?: number; timeSignature?: string };
    expect(song.tempoBPM).toBe(176);
    expect(song.timeSignature).toBe('5/4');
  });
});

describe('parseInterchangeSetlist', () => {
  function makeJson(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({
      format: 'musicforge-setlist',
      version: 1,
      name: 'Friday Night Gig',
      exportedAt: '2026-02-28T00:00:00.000Z',
      songs: [],
      ...overrides,
    });
  }

  it('parses empty setlist', () => {
    const result = parseInterchangeSetlist(makeJson());
    expect(result.name).toBe('Friday Night Gig');
    expect(result.items).toEqual([]);
    expect(result.group).toBeUndefined();
    expect(result.tempoOverrides).toEqual({});
  });

  it('parses group name', () => {
    const result = parseInterchangeSetlist(makeJson({ group: 'Manine' }));
    expect(result.group).toBe('Manine');
  });

  it('parses song objects', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        { title: 'Autumn Leaves', key: 'Gm' },
        { title: 'All the Things You Are' },
      ],
    }));
    expect(result.items).toEqual([
      { songTitle: 'Autumn Leaves', concertKey: 'gm', octaveOffset: 0, notes: null, params: { whatKey: 'gm' } },
      { songTitle: 'All the Things You Are', concertKey: null, octaveOffset: 0, notes: null },
    ]);
  });

  it('parses octave, notes, and language', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        { title: 'My Funny Valentine', key: 'C', octave: -1, notes: 'Slow', language: 'french' },
      ],
    }));
    expect(result.items).toEqual([
      { songTitle: 'My Funny Valentine', concertKey: 'c', octaveOffset: -1, notes: 'Slow', lyricsLanguage: 'french', params: { whatKey: 'c', lyricsLanguage: 'french' } },
    ]);
  });

  it('parses set breaks', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        { title: 'Autumn Leaves', key: 'Gm' },
        { break: true },
        { title: 'Blue Bossa', key: 'Cm' },
      ],
    }));
    expect(result.items[1]).toEqual({
      songTitle: '', concertKey: null, octaveOffset: 0, notes: null, isSetBreak: true,
    });
  });

  it('converts ASCII keys to API keys', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        { title: 'Song 1', key: 'Bb' },
        { title: 'Song 2', key: 'F#' },
        { title: 'Song 3', key: 'Ebm' },
      ],
    }));
    expect(result.items.map(i => i.concertKey)).toEqual(['bf', 'fs', 'efm']);
    // params.whatKey should match
    expect(result.items.map(i => i.params?.whatKey)).toEqual(['bf', 'fs', 'efm']);
  });

  it('extracts tempo overrides and stores in params', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        { title: 'Autumn Leaves', key: 'Gm', tempoBPM: 160 },
        { title: 'Blue Bossa', key: 'Cm' },
      ],
    }));
    expect(result.tempoOverrides).toEqual({ 'Autumn Leaves': 160 });
    expect(result.items[0].params?.tempoBpm).toBe('160');
    expect(result.items[1].params?.tempoBpm).toBeUndefined();
  });

  it('stores timeSignature in params on import', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        { title: 'Take Five', key: 'Ebm', tempoBPM: 176, timeSignature: '5/4' },
      ],
    }));
    expect(result.items[0].params?.tempoBpm).toBe('176');
    expect(result.items[0].params?.timeSignature).toBe('5/4');
  });

  it('handles string shorthand (backward compat)', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        'Autumn Leaves - Gm',
        'All the Things You Are',
      ],
    }));
    expect(result.items).toEqual([
      { songTitle: 'Autumn Leaves', concertKey: 'gm', octaveOffset: 0, notes: null },
      { songTitle: 'All the Things You Are', concertKey: null, octaveOffset: 0, notes: null },
    ]);
  });

  it('rejects wrong format', () => {
    expect(() => parseInterchangeSetlist(JSON.stringify({ format: 'other', version: 1, name: 'X', songs: [] })))
      .toThrow('Not a MusicForge setlist file');
  });

  it('rejects unsupported version', () => {
    expect(() => parseInterchangeSetlist(makeJson({ version: 99 })))
      .toThrow('Unsupported version: 99');
  });

  it('rejects missing name', () => {
    expect(() => parseInterchangeSetlist(makeJson({ name: '' })))
      .toThrow('Invalid setlist file');
  });

  it('parses params object on songs', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        { title: 'Blue Bossa', key: 'Cm', params: { useAlternateChords: true, whatClef: 'alto' } },
      ],
    }));
    expect(result.items[0].params).toEqual({ whatKey: 'cm', useAlternateChords: true, whatClef: 'alto' });
  });

  it('parses legacy string[] params (backward compat)', () => {
    const result = parseInterchangeSetlist(makeJson({
      songs: [
        { title: 'Blue Bossa', key: 'Cm', params: ['useAlternateChords', 'noIntro'] },
      ],
    }));
    expect(result.items[0].params).toEqual({ whatKey: 'cm', useAlternateChords: true, noIntro: true });
  });

  it('round-trips export then import', () => {
    const setlist = makeSetlist({
      items: [
        { id: '1', songTitle: 'Autumn Leaves', concertKey: 'gm', position: 0, octaveOffset: 0, notes: null, lyricsLanguage: 'french' },
        { id: '2', songTitle: '', concertKey: null, position: 1, octaveOffset: 0, notes: null, isSetBreak: true },
        { id: '3', songTitle: 'Blue Bossa', concertKey: 'cm', position: 2, octaveOffset: -1, notes: 'Slow intro' },
      ],
    });
    const exported = exportSetlist(setlist, 'Manine', { 'Autumn Leaves': { bpm: 160 } });
    const imported = parseInterchangeSetlist(JSON.stringify(exported));

    expect(imported.name).toBe('Friday Night Gig');
    expect(imported.group).toBe('Manine');
    expect(imported.items).toEqual([
      { songTitle: 'Autumn Leaves', concertKey: 'gm', octaveOffset: 0, notes: null, lyricsLanguage: 'french', params: { whatKey: 'gm', lyricsLanguage: 'french', tempoBpm: '160' } },
      { songTitle: '', concertKey: null, octaveOffset: 0, notes: null, isSetBreak: true },
      { songTitle: 'Blue Bossa', concertKey: 'cm', octaveOffset: -1, notes: 'Slow intro', params: { whatKey: 'cm' } },
    ]);
    expect(imported.tempoOverrides).toEqual({ 'Autumn Leaves': 160 });
  });

  it('parses a real setlist file with group and keys', () => {
    const json = JSON.stringify({
      format: 'musicforge-setlist',
      version: 1,
      name: 'Piano House Party 15 Mar 2026',
      group: 'Eric and Nico',
      exportedAt: '2026-03-08T19:00:00Z',
      songs: [
        { title: 'Do You Know What It Means to Miss New Orleans', key: 'F' },
        { title: 'Angel Eyes', key: 'Am' },
        { title: 'Too Darn Hot', key: 'Cm' },
      ],
    });

    const imported = parseInterchangeSetlist(json);
    expect(imported.name).toBe('Piano House Party 15 Mar 2026');
    expect(imported.group).toBe('Eric and Nico');
    expect(imported.items).toHaveLength(3);
    expect(imported.items[0].songTitle).toBe('Do You Know What It Means to Miss New Orleans');
    expect(imported.items[0].concertKey).toBe('f');
    expect(imported.items[1].concertKey).toBe('am');
    expect(imported.items[2].concertKey).toBe('cm');
  });

  it('round-trips export then import preserving structure', () => {
    const setlist = makeSetlist({
      name: 'Test Gig',
      items: [
        { id: '1', songTitle: 'All The Things You Are', position: 0, octaveOffset: 0, notes: null, params: { whatKey: 'ab' } },
        { id: '2', songTitle: 'Blue Bossa', position: 1, octaveOffset: 0, notes: 'Fast', params: { whatKey: 'cm' } },
      ],
    });

    const exported = exportSetlist(setlist, 'My Band');
    const json = JSON.stringify(exported);
    const imported = parseInterchangeSetlist(json);

    expect(imported.name).toBe('Test Gig');
    expect(imported.group).toBe('My Band');
    expect(imported.items).toHaveLength(2);
    expect(imported.items[0].songTitle).toBe('All The Things You Are');
    // 'ab' is lowercased chart form, not API form. Before the tolerant read
    // (#240) it survived the round trip only because both converters missed
    // their tables and echoed it; now it resolves to the canonical 'af' and
    // exports as 'Ab'.
    const firstExported = exported.songs[0];
    expect('key' in firstExported ? firstExported.key : null).toBe('Ab');
    expect(imported.items[0].concertKey).toBe('af');
    expect(imported.items[1].songTitle).toBe('Blue Bossa');
    expect(imported.items[1].notes).toBe('Fast');
  });

  it('exports a Phase 2 dual-write item by reading from variant (octave + tempo + options)', () => {
    // Simulates a setlist that's been touched by the new writers — variant is
    // the source of truth, legacy fields are dual-written in lockstep.
    const setlist = makeSetlist({
      items: [
        {
          id: '1',
          songTitle: 'Autumn Leaves',
          position: 0,
          octaveOffset: 1,
          notes: null,
          concertKey: 'gm',
          params: { whatKey: 'gm', tempoBpm: '160', timeSignature: '4/4', useAlternateChords: true },
          rendition: {
            title: 'Autumn Leaves',
            concertKey: 'gm',
            octaveOffset: 1,
            tempoBpm: 160,
            timeSignature: '4/4',
            options: { useAlternateChords: true },
          },
        },
      ],
    });
    const exported = exportSetlist(setlist);
    expect(exported.songs[0]).toEqual({
      title: 'Autumn Leaves',
      key: 'Gm',
      octave: 1,
      tempoBPM: 160,
      timeSignature: '4/4',
      params: { useAlternateChords: true },
    });
  });

  it('keeps an explicit false option through export then import (#987)', () => {
    const setlist = makeSetlist({
      items: [
        {
          id: '1',
          songTitle: 'Autumn Leaves',
          position: 0,
          notes: null,
          rendition: {
            title: 'Autumn Leaves',
            concertKey: 'gm',
            octaveOffset: 0,
            options: { hideLyrics: false, noIntro: true },
          },
        },
      ],
    });
    const exported = exportSetlist(setlist);
    expect(exported.songs[0]).toMatchObject({ params: { hideLyrics: false, noIntro: true } });
    const imported = parseInterchangeSetlist(JSON.stringify(exported));
    expect(imported.items[0].params).toMatchObject({ hideLyrics: false, noIntro: true });
  });
});

// Bundle redesign (2026-10-03): version 3 is the setlist half of a bundle.
// Catalog songs are unchanged — both sides resolve them from the same catalog —
// while a Drive-held (`drv:`) song gains a `chartId`, the canonical
// `publisher/song-id` the recipient resolves through their own Drive.
describe('interchange v3 (bundle)', () => {
  const baseSetlist = makeSetlist();
  const itemWith = (fields: { songID: string; songTitle: string }) =>
    ({ id: fields.songID, position: 0, notes: null, ...fields });

  it('v3 export writes chartId for Drive-held items and nothing for catalog items', () => {
    const sl = { ...baseSetlist, items: [itemWith({ songID: 'drv:f1', songTitle: 'All of Me' }), itemWith({ songID: 'cat1', songTitle: 'Blue' })] };
    const out = exportSetlist(sl, undefined, undefined, undefined, new Map([['drv:f1', 'eric/all-of-me']]));
    expect(out.version).toBe(3);
    expect((out.songs[0] as { chartId?: string }).chartId).toBe('eric/all-of-me');
    expect(out.songs[1]).not.toHaveProperty('chartId');
  });

  it('stays version 1 with no chart ids, so a catalog-only setlist exports exactly as before', () => {
    const sl = { ...baseSetlist, items: [itemWith({ songID: 'cat1', songTitle: 'Blue' })] };
    expect(exportSetlist(sl).version).toBe(1);
    expect(exportSetlist(sl).songs[0]).not.toHaveProperty('chartId');
  });

  it('v3 parse carries chartId and v2 chart refs are dropped', () => {
    const v3 = parseInterchangeSetlist(JSON.stringify({ format: 'musicforge-setlist', version: 3, name: 'S', exportedAt: 'x', songs: [{ title: 'All of Me', songID: 'drv:zzz', chartId: 'eric/all-of-me' }] }));
    expect(v3.items[0].chartId).toBe('eric/all-of-me');
    const v2 = parseInterchangeSetlist(JSON.stringify({ format: 'musicforge-setlist', version: 2, name: 'S', exportedAt: 'x', songs: [{ title: 'X', chart: { file: 'charts/a.pdf', sha256: 'h', title: 'X', format: 'pdf-upload' } }] }));
    expect(v2.items[0]).not.toHaveProperty('chart');
  });

  it('a malformed chartId is dropped, not thrown', () => {
    const p = parseInterchangeSetlist(JSON.stringify({ format: 'musicforge-setlist', version: 3, name: 'S', exportedAt: 'x', songs: [{ title: 'X', chartId: '../etc' }] }));
    expect(p.items[0]).not.toHaveProperty('chartId');
    const q = parseInterchangeSetlist(JSON.stringify({ format: 'musicforge-setlist', version: 3, name: 'S', exportedAt: 'x', songs: [{ title: 'X', chartId: 42 }] }));
    expect(q.items[0]).not.toHaveProperty('chartId');
  });

  it('round-trips a chartId through the parser', () => {
    const sl = { ...baseSetlist, items: [itemWith({ songID: 'drv:f1', songTitle: 'All of Me' })] };
    const parsed = parseInterchangeSetlist(JSON.stringify(exportSetlist(sl, undefined, undefined, undefined, new Map([['drv:f1', 'eric/all-of-me']]))));
    expect(parsed.version).toBe(3);
    expect(parsed.items[0]).toMatchObject({ chartId: 'eric/all-of-me' });
    expect(parsed.items[0]).not.toHaveProperty('songID');
  });

  it('with a chart-id map (bundle mode) the exporter\'s drv: songIDs are omitted and catalog songIDs kept', () => {
    const sl = { ...baseSetlist, items: [
      itemWith({ songID: 'drv:f1', songTitle: 'All of Me' }),
      itemWith({ songID: 'drv:gone', songTitle: 'Gone' }),
      itemWith({ songID: 'cat1', songTitle: 'Blue' }),
    ] };
    const out = exportSetlist(sl, undefined, undefined, undefined, new Map([['drv:f1', 'eric/all-of-me']]));
    expect(out.songs[0]).not.toHaveProperty('songID');
    expect(out.songs[1]).not.toHaveProperty('songID');
    expect(out.songs[1]).not.toHaveProperty('chartId');
    expect((out.songs[2] as { songID?: string }).songID).toBe('cat1');
  });

  it('in bundle mode a missing-chart row (chartId, no songID) keeps its chartId; plain JSON never carries it', () => {
    const ghost = { id: 'g', songTitle: 'Ghost', chartId: 'eric/ghost', position: 0, notes: null };
    const sl = { ...baseSetlist, items: [ghost, itemWith({ songID: 'cat1', songTitle: 'Blue' })] };
    const bundled = exportSetlist(sl, undefined, undefined, undefined, new Map());
    expect(bundled.version).toBe(3);
    expect((bundled.songs[0] as { chartId?: string }).chartId).toBe('eric/ghost');
    expect(bundled.songs[1]).not.toHaveProperty('chartId');
    const plain = exportSetlist(sl);
    expect(plain.version).toBe(1);
    expect(plain.songs[0]).not.toHaveProperty('chartId');
  });

  it('an empty chart-id map strips drv: songIDs and stays version 1', () => {
    const sl = { ...baseSetlist, items: [itemWith({ songID: 'drv:gone', songTitle: 'Gone' }), itemWith({ songID: 'cat1', songTitle: 'Blue' })] };
    const out = exportSetlist(sl, undefined, undefined, undefined, new Map());
    expect(out.version).toBe(1);
    expect(out.songs[0]).not.toHaveProperty('songID');
    expect((out.songs[1] as { songID?: string }).songID).toBe('cat1');
  });

  it('still imports a version 1 file', () => {
    const v1 = JSON.stringify({
      format: 'musicforge-setlist', version: 1, name: 'Old Gig',
      songs: [{ title: 'Autumn Leaves', key: 'Gm' }],
    });
    expect(parseInterchangeSetlist(v1).items[0]).toMatchObject({ songTitle: 'Autumn Leaves', concertKey: 'gm' });
  });

  it('still refuses a version it does not know', () => {
    const v4 = JSON.stringify({ format: 'musicforge-setlist', version: 4, name: 'Future', songs: [] });
    expect(() => parseInterchangeSetlist(v4)).toThrow('Unsupported version: 4');
  });
});

// The JSON-only import path (SetlistManager) must not accept the setlist half
// of a bundle: its `drv:` ids belong to the exporter's Drive, so the importer
// would get a setlist of unreadable pointers with no bytes anywhere.
describe('jsonOnlyImportRefusal', () => {
  it('lets a version 1 file through', () => {
    const v1 = JSON.stringify({ format: 'musicforge-setlist', version: 1, name: 'Old Gig', songs: [] });
    expect(jsonOnlyImportRefusal(parseInterchangeSetlist(v1))).toBeNull();
  });

  it('refuses a version 2 file and names the .musicforge.zip to import instead', () => {
    const v2 = JSON.stringify({
      format: 'musicforge-setlist', version: 2, name: 'Gig',
      songs: [{ title: 'My Tune', songID: 'drv:file-a', chart: { file: 'charts/file-a.pdf', sha256: 'aa', title: 'My Tune', format: 'pdf-upload' } }],
    });
    const refusal = jsonOnlyImportRefusal(parseInterchangeSetlist(v2));
    expect(refusal).toBe(BUNDLE_JSON_ONLY_MESSAGE);
    expect(refusal).toContain('.musicforge.zip');
  });

  it('refuses a version 3 file too', () => {
    const v3 = JSON.stringify({ format: 'musicforge-setlist', version: 3, name: 'Gig', songs: [{ title: 'X', chartId: 'eric/x' }] });
    expect(jsonOnlyImportRefusal(parseInterchangeSetlist(v3))).toBe(BUNDLE_JSON_ONLY_MESSAGE);
  });

  it('reports the version the file declared, so the refusal is not guesswork', () => {
    const v2 = JSON.stringify({ format: 'musicforge-setlist', version: 2, name: 'Gig', songs: [] });
    expect(parseInterchangeSetlist(v2).version).toBe(2);
  });
});

// JSON.parse happily returns null, an array, a number or a string. Reaching
// for `.format` on those threw a raw TypeError, which the import surfaced as
// "Cannot read properties of null" instead of saying what was wrong.
describe('parseInterchangeSetlist on JSON that is not an object', () => {
  const cases: Array<[string, string]> = [
    ['null', 'null'],
    ['an array', '[{"title":"All of Me"}]'],
    ['a number', '42'],
    ['a string', '"musicforge-setlist"'],
    ['true', 'true'],
  ];
  for (const [label, json] of cases) {
    it('rejects ' + label + ' with the not-a-setlist message', () => {
      expect(() => parseInterchangeSetlist(json)).toThrow('Not a MusicForge setlist file');
    });
  }
});

// Params come from a stranger's file. A `__proto__` key reaching
// Object.assign is the classic prototype-pollution shape, and a nested object
// would land in Firestore as a shape nothing downstream expects.
describe('parseInterchangeSetlist params hygiene', () => {
  function withParams(params: unknown): string {
    return '{"format":"musicforge-setlist","version":1,"name":"Gig","songs":[{"title":"My Tune","params":'
      + JSON.stringify(params) + '}]}';
  }

  it('drops a __proto__ key instead of assigning it', () => {
    const json = '{"format":"musicforge-setlist","version":1,"name":"Gig","songs":'
      + '[{"title":"My Tune","params":{"__proto__":{"polluted":true},"clef":"treble"}}]}';
    const parsed = parseInterchangeSetlist(json);
    expect(parsed.items[0].params).toEqual({ clef: 'treble' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(parsed.items[0].params!)).toBe(Object.prototype);
  });

  it('drops constructor and prototype keys', () => {
    const parsed = parseInterchangeSetlist(withParams({ constructor: 'x', prototype: 'y', clef: 'bass' }));
    expect(parsed.items[0].params).toEqual({ clef: 'bass' });
  });

  it('keeps only string and boolean values, dropping a nested object', () => {
    const parsed = parseInterchangeSetlist(withParams({
      clef: 'treble', showChords: true, nested: { a: 1 }, list: ['a'], num: 7, nil: null,
    }));
    expect(parsed.items[0].params).toEqual({ clef: 'treble', showChords: true });
  });
});
