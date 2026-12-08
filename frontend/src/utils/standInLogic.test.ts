import { describe, it, expect } from 'vitest';
import { samePdfBytes, standInFor, standInKeyChangeText, standInLine, standInRowLine, standInRowOpenKey, type StandIn } from './standInLogic';
import { groupSongs, preferredVersion, type SongGroup } from './songVersionsLogic';
import type { SongSummary } from '@/types/catalog';

const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const eric = row({ title: 'Wave', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null });
const pdfAm = row({ title: 'Wave', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'am', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z', chart_sha256: 'sha-a' });
const pdfHash = row({ title: 'Wave (copy)', song_id: 'drv:h', format: 'pdf-upload', pdf_file_id: 'h', default_key: 'bf', owner_id: 'u1', added_at: '2026-11-30T09:00:00.000Z', chart_sha256: 'sha-h' });
const bareBarstock = row({ title: 'Wave', song_id: 'drv:z', format: 'barstock', default_key: 'gm', owner_id: 'u1', added_at: '2026-11-30T12:00:00.000Z' });
const stLouis = row({ title: 'St. Louis Blues', song_id: 'sl-1', format: 'standard', default_key: 'c' });

const ctx = {
  pick: (group: SongGroup) => preferredVersion(group, { instrument: { transposition: 'C', clef: 'treble' }, uid: 'u1', publisher: 'nico', pinnedSongId: eric.song_id }),
  uid: 'u1',
  publisher: 'nico',
};

describe('standInFor', () => {
  it('a hash match beats a same-titled own PDF', () => {
    const s = standInFor({ title: 'Wave', sha256: 'sha-h' }, [pdfAm, pdfHash], ctx);
    expect(s?.entry).toBe(pdfHash);
    expect(s?.via).toBe('hash');
    expect(s?.whose).toBe('own');
    expect(s?.keys).toBeUndefined();
  });
  it('of several hash matches, the one with the wanted title first', () => {
    const twin = row({ ...pdfHash, title: 'Wave', song_id: 'drv:t', pdf_file_id: 't' });
    expect(standInFor({ title: 'Wave', sha256: 'sha-h' }, [pdfHash, twin], ctx)?.entry).toBe(twin);
    expect(standInFor({ title: 'Other', sha256: 'sha-h' }, [pdfHash, twin], ctx)?.entry).toBe(pdfHash);
  });
  it('a hash that matches nothing falls to the song', () => {
    const s = standInFor({ title: 'Wave', sha256: 'nope' }, [eric, pdfAm], ctx);
    expect(s?.via).toBe('song');
  });
  it('a song match picks by ctx.pick (pinned Eric over own PDF)', () => {
    const s = standInFor({ title: 'Wave' }, [pdfAm, eric], ctx);
    expect(s?.entry).toBe(eric);
    expect(s?.via).toBe('song');
    expect(s?.whose).toBe('catalog');
  });
  it('finds St. Louis Blues for St Louis Blues', () => {
    expect(standInFor({ title: 'St Louis Blues' }, [stLouis], ctx)?.entry).toBe(stLouis);
  });
  it('skips a row that is not a holding (BarStock with no text)', () => {
    expect(standInFor({ title: 'Wave' }, [bareBarstock], ctx)).toBeNull();
    expect(standInFor({ title: 'Wave' }, [bareBarstock, pdfAm], ctx)?.entry).toBe(pdfAm);
  });
  it('nothing gives null', () => {
    expect(standInFor({ title: 'Wave' }, [stLouis], ctx)).toBeNull();
    expect(standInFor({ title: 'Wave' }, [], ctx)).toBeNull();
  });
  it('a PDF stand-in in am wanted in gm carries both keys; the same key or an empty one carries none', () => {
    expect(standInFor({ title: 'Wave', theirKey: 'gm' }, [pdfAm], ctx)?.keys).toEqual({ own: 'am', theirs: 'gm' });
    expect(standInFor({ title: 'Wave', theirKey: 'Am' }, [pdfAm], ctx)?.keys).toBeUndefined();
    expect(standInFor({ title: 'Wave', theirKey: '' }, [pdfAm], ctx)?.keys).toBeUndefined();
    expect(standInFor({ title: 'Wave', theirKey: null }, [pdfAm], ctx)?.keys).toBeUndefined();
    expect(standInFor({ title: 'Wave' }, [pdfAm], ctx)?.keys).toBeUndefined();
  });
  it('twins of one chart (a hosted row and its Drive copy, one chart id) are one candidate, as Browse groups them', () => {
    const hosted = row({ title: 'Wave', song_id: 'h-wave', chart_id: 'eric/wave', format: 'standard', default_key: 'gm', owner_id: null });
    const driveCopy = row({ title: 'Wave', song_id: 'drv:w', chart_id: 'eric/wave', format: 'lilypond', ly_file_id: 'w', default_key: 'gm', owner_id: 'u1' });
    const seen: SongGroup[] = [];
    const s = standInFor({ title: 'Wave' }, [hosted, driveCopy], { pick: (g) => { seen.push(g); return g.versions[0]; }, uid: 'u1', publisher: 'nico' });
    expect(seen).toHaveLength(1);
    expect(seen[0].versions).toEqual([driveCopy]);
    expect(seen[0]).toEqual(groupSongs([hosted, driveCopy])[0]);
    expect(s?.entry).toBe(driveCopy);
  });
  it('a Drive copy of a publisher\'s chart stands in as the catalog\'s; the reader\'s own score as theirs (ruling 2026-12-01)', () => {
    const ericCopy = row({ title: 'Wave', song_id: 'drv:w', chart_id: 'neonscribe/wave', format: 'lilypond', ly_file_id: 'w', default_key: 'gm', owner_id: 'u1' });
    const ownScore = row({ ...bareBarstock, song_id: 'drv:o', chart_content: '| Gm |' });
    const ownExported = row({ ...ownScore, song_id: 'drv:x', chart_id: 'nico/wave' });
    const first = (publisher: string | null) => ({ pick: (g: SongGroup) => g.versions[0], uid: 'u1', publisher });
    for (const publisher of ['nico', null]) {
      const s = standInFor({ title: 'Wave' }, [ericCopy], first(publisher)) as StandIn;
      expect(s.whose).toBe('catalog');
      expect(standInLine(s, 'Wave')).toBe("The catalog's chart of Wave");
      expect(standInRowLine(s, 'gm')).toBe("The catalog's chart");
      expect(standInFor({ title: 'Wave' }, [ownScore], first(publisher))?.whose).toBe('own');
      expect(standInFor({ title: 'Wave' }, [pdfAm], first(publisher))?.whose).toBe('own');
    }
    expect(standInFor({ title: 'Wave' }, [ownExported], first('nico'))?.whose).toBe('own');
    expect(standInLine(standInFor({ title: 'Wave' }, [ownScore], first('nico')) as StandIn, 'Wave')).toBe('Your own chart of Wave');
  });
  it('a PDF the reader got in another publisher\'s bundle stands in as the catalog\'s; by its bytes it is still an exact match', () => {
    const billPdf = row({ ...pdfAm, song_id: 'drv:b', pdf_file_id: 'b', chart_id: 'bill/wave' });
    expect(standInFor({ title: 'Wave' }, [billPdf], ctx)?.whose).toBe('catalog');
    const exact = standInFor({ title: 'Wave', sha256: 'sha-a' }, [billPdf], ctx) as StandIn;
    expect(exact.via).toBe('hash');
    expect(standInLine(exact, 'Wave')).toBeNull();
  });
  it('a score stand-in never has keys', () => {
    expect(standInFor({ title: 'Wave', theirKey: 'cm' }, [eric], ctx)?.keys).toBeUndefined();
  });
});

describe('a PDF with many songs: the same bytes, then the same page range', () => {
  const entry = (song_id: string, title: string, first: number, last: number, file: string) => row({
    title, song_id, format: 'pdf-upload', pdf_file_id: file, default_key: '', owner_id: 'u1', chart_sha256: 'h',
    pdf_pages: { first, last }, collection_id: file,
  });
  const allOfMe = entry('drv:abc#p1-6', 'All of Me', 1, 6, 'abc');
  const wave = entry('drv:abc#p7-12', 'Wave', 7, 12, 'abc');
  const othersWave = entry('drv:xyz#p7-12', 'Wave', 7, 12, 'xyz');
  const plainH = row({ title: 'Scan', song_id: 'drv:plain', format: 'pdf-upload', pdf_file_id: 'plain', default_key: '', owner_id: 'u1', chart_sha256: 'h' });

  it('a row with a page range matches a p7-12 row of those bytes, never p1-6', () => {
    for (const shelf of [[allOfMe, wave, othersWave], [allOfMe, othersWave], [othersWave, allOfMe, wave]]) {
      const s = standInFor({ title: 'Wave', sha256: 'h', pages: '7-12' }, shelf, ctx);
      expect(s?.via).toBe('hash');
      expect(s?.entry.pdf_pages).toEqual({ first: 7, last: 12 });
    }
    expect(standInFor({ title: 'All of Me', sha256: 'h', pages: '7-12' }, [allOfMe, wave], ctx)?.entry).toBe(wave);
  });
  it('a range none of those bytes has is no hash match', () => {
    expect(standInFor({ title: 'Nope', sha256: 'h', pages: '13-14' }, [allOfMe, wave, plainH], ctx)).toBeNull();
  });
  it('a row with no page range matches no entry by hash and falls to the song step', () => {
    const s = standInFor({ title: 'All of Me', sha256: 'h' }, [allOfMe, wave], ctx);
    expect(s?.via).toBe('song');
    expect(s?.entry).toBe(allOfMe);
  });
  it('a plain PDF with those bytes is matched only when the row has no page range', () => {
    expect(standInFor({ title: 'Wave', sha256: 'h' }, [wave, plainH], ctx)).toMatchObject({ entry: plainH, via: 'hash' });
    expect(standInFor({ title: 'Scan', sha256: 'h', pages: '7-12' }, [plainH, wave], ctx)).toMatchObject({ entry: wave, via: 'hash' });
    expect(standInFor({ title: 'Scan', sha256: 'h', pages: '1-6' }, [plainH], ctx)?.via).toBe('song');
  });
  it('samePdfBytes: the wanted title first, else the first in shelf order; undefined with no match', () => {
    expect(samePdfBytes({ sha256: 'h', title: 'Wave', pages: '7-12' }, [othersWave, wave])).toBe(othersWave);
    expect(samePdfBytes({ sha256: 'h', title: 'Wave', pages: '7-12' }, [allOfMe, wave])).toBe(wave);
    expect(samePdfBytes({ sha256: 'h', title: 'Other' }, [allOfMe, plainH])).toBe(plainH);
    expect(samePdfBytes({ sha256: 'h', title: 'Wave', pages: null }, [wave])).toBeUndefined();
    expect(samePdfBytes({ sha256: 'nope', title: 'Wave', pages: '7-12' }, [wave])).toBeUndefined();
  });
});

describe('lines', () => {
  const own = (keys?: StandIn['keys']): StandIn => ({ entry: pdfAm, via: 'song', whose: 'own', ...(keys ? { keys } : {}) });
  const catalog: StandIn = { entry: eric, via: 'song', whose: 'catalog' };
  const hash: StandIn = { entry: pdfAm, via: 'hash', whose: 'own' };
  const keys = { own: 'am', theirs: 'gm' };

  it('the follower line', () => {
    expect(standInLine(own(), 'Wave')).toBe('Your own chart of Wave');
    expect(standInLine(own(keys), 'Wave')).toBe("Your own chart of Wave: yours in Am, the leader's in Gm");
    expect(standInLine(catalog, 'Wave')).toBe("The catalog's chart of Wave");
    expect(standInLine(hash, 'Wave')).toBeNull();
  });
  it('the setlist row line compares the chart key with the row key itself', () => {
    const s = standInFor({ title: 'Wave' }, [pdfAm], ctx) as StandIn;
    expect(s.keys).toBeUndefined();
    expect(standInRowLine(s, 'gm')).toBe('Your own chart, in Am; the setlist has Gm');
    expect(standInRowLine(s, 'Gm')).toBe('Your own chart, in Am; the setlist has Gm');
    expect(standInRowLine(s, 'am')).toBe('Your own chart');
    expect(standInRowLine(s, null)).toBe('Your own chart');
    expect(standInRowLine(s, '')).toBe('Your own chart');
  });
  it('the setlist row line: a score stand-in never names keys; catalog and hash', () => {
    const score = { entry: row({ ...eric, song_id: 'drv:s', default_key: 'cm' }), via: 'song', whose: 'own' } as StandIn;
    expect(standInRowLine(score, 'gm')).toBe('Your own chart');
    expect(standInRowLine(catalog, 'gm')).toBe("The catalog's chart");
    expect(standInRowLine(hash, 'gm')).toBeNull();
  });
  it('a PDF row with no key of its own compares the chart key with the PDF\'s key the row stored', () => {
    const s = standInFor({ title: 'Wave' }, [pdfAm], ctx) as StandIn;
    expect(standInRowLine(s, null, 'gm')).toBe('Your own chart, in Am; the setlist has Gm');
    expect(standInRowLine(s, '', 'gm')).toBe('Your own chart, in Am; the setlist has Gm');
    expect(standInRowLine(s, null, 'am')).toBe('Your own chart');
    expect(standInRowLine(s, null, null)).toBe('Your own chart');
    // The row's own key, when it has one, is the one compared.
    expect(standInRowLine(s, 'am', 'gm')).toBe('Your own chart');
    // A score never names keys, and the catalog's line names none.
    const score = { entry: row({ ...eric, song_id: 'drv:s', default_key: 'cm' }), via: 'song', whose: 'own' } as StandIn;
    expect(standInRowLine(score, null, 'gm')).toBe('Your own chart');
    expect(standInRowLine(catalog, null, 'gm')).toBe("The catalog's chart");
  });
  it('a B♭ PDF standing in names the key on its page and its part; keys are still compared in concert (ruled 2026-12-05)', () => {
    // Stored concert G minor, written for B♭: its page says A minor.
    const pdfBb = row({ ...pdfAm, song_id: 'drv:bb', pdf_file_id: 'bb', default_key: 'gm', written_for: 'Bb' });
    const s = standInFor({ title: 'Wave', theirKey: 'fm' }, [pdfBb], ctx) as StandIn;
    expect(s.keys).toEqual({ own: 'gm', theirs: 'fm' });
    // The other key is marked concert, so the two are not read on one base.
    expect(standInLine(s, 'Wave')).toBe("Your own chart of Wave: yours in Am (B♭ part), the leader's in concert Fm");
    // The same concert key as the leader's: no keys, though the page says A minor.
    expect(standInFor({ title: 'Wave', theirKey: 'gm' }, [pdfBb], ctx)?.keys).toBeUndefined();
    const r = standInFor({ title: 'Wave' }, [pdfBb], ctx) as StandIn;
    expect(standInRowLine(r, null, 'fm')).toBe('Your own chart, in Am (B♭ part); the setlist has concert Fm');
    expect(standInRowLine(r, 'fm', null)).toBe('Your own chart, in Am (B♭ part); the setlist has concert Fm');
    expect(standInRowLine(r, null, 'gm')).toBe('Your own chart');
  });
  it('an E♭ part marks the other key concert too; a concert or bass clef PDF leaves it bare', () => {
    const pdfEb = row({ ...pdfAm, song_id: 'drv:eb', pdf_file_id: 'eb', default_key: 'gm', written_for: 'Eb' });
    const eb = standInFor({ title: 'Wave', theirKey: 'fm' }, [pdfEb], ctx) as StandIn;
    expect(standInLine(eb, 'Wave')).toBe("Your own chart of Wave: yours in Em (E♭ part), the leader's in concert Fm");
    const pdfBass = row({ ...pdfAm, song_id: 'drv:bs', pdf_file_id: 'bs', default_key: 'gm', written_for: 'bass' });
    const bass = standInFor({ title: 'Wave', theirKey: 'fm' }, [pdfBass], ctx) as StandIn;
    expect(standInLine(bass, 'Wave')).toBe("Your own chart of Wave: yours in Gm (Bass clef), the leader's in Fm");
    expect(standInRowLine(bass, null, 'fm')).toBe('Your own chart, in Gm (Bass clef); the setlist has Fm');
    const concert = standInFor({ title: 'Wave' }, [pdfAm], ctx) as StandIn;
    expect(standInRowLine(concert, null, 'gm')).toBe('Your own chart, in Am; the setlist has Gm');
  });
});

describe('standInKeyChangeText: the key-change toast over a transposing PDF', () => {
  const standIn = (entry: SongSummary, via: StandIn['via'] = 'song'): StandIn => ({ entry, via, whose: 'own' });
  const pdf = (writtenFor: string) => row({ ...pdfAm, song_id: `drv:${writtenFor}`, pdf_file_id: writtenFor, default_key: 'gm', written_for: writtenFor });

  it('a B♭ or E♭ PDF reads the leader\'s key as concert', () => {
    expect(standInKeyChangeText(standIn(pdf('Bb')), 'fm')).toBe('Key: concert Fm');
    expect(standInKeyChangeText(standIn(pdf('Eb')), 'ef')).toBe('Key: concert E♭');
  });
  it('a concert PDF, a bass clef PDF and a score keep the bare key (null)', () => {
    expect(standInKeyChangeText(standIn(pdf('C')), 'fm')).toBeNull();
    expect(standInKeyChangeText(standIn(pdf('bass')), 'fm')).toBeNull();
    expect(standInKeyChangeText(standIn(eric), 'fm')).toBeNull();
    // A score never takes the mark, whatever its row says it was written for.
    expect(standInKeyChangeText(standIn(row({ ...bareBarstock, chart_content: '| Gm |', written_for: 'Bb' })), 'fm')).toBeNull();
  });
  it('an exact match (the same bytes, a B♭ PDF too) and no stand-in keep the bare key (null)', () => {
    expect(standInKeyChangeText(standIn(pdf('Bb'), 'hash'), 'fm')).toBeNull();
    expect(standInKeyChangeText(null, 'fm')).toBeNull();
  });
});

describe('standInRowOpenKey: the key a setlist row opens in', () => {
  const pdfRow = { pdfKey: 'gm' };
  const scoreCatalog: StandIn = { entry: eric, via: 'song', whose: 'catalog' };
  const ownBarstock: StandIn = { entry: row({ ...bareBarstock, chart_content: '| C |', default_key: 'cm' }), via: 'song', whose: 'own' };
  const ownDriveLy: StandIn = { entry: row({ title: 'Wave', song_id: 'drv:ly', format: 'lilypond', ly_file_id: 'ly', default_key: 'c', owner_id: 'u1' }), via: 'song', whose: 'own' };
  const ownPdf: StandIn = { entry: pdfAm, via: 'song', whose: 'own' };
  const hashPdf: StandIn = { entry: pdfHash, via: 'hash', whose: 'own' };
  it('a score standing in for a PDF row opens in the PDF\'s key, the catalog\'s or the reader\'s own', () => {
    expect(standInRowOpenKey(null, pdfRow, scoreCatalog)).toBe('gm');
    expect(standInRowOpenKey(null, pdfRow, ownBarstock)).toBe('gm');
    expect(standInRowOpenKey(null, pdfRow, ownDriveLy)).toBe('gm');
  });
  it('a PDF standing in opens as itself: the row key is unchanged', () => {
    expect(standInRowOpenKey(null, pdfRow, ownPdf)).toBeNull();
    expect(standInRowOpenKey(null, pdfRow, hashPdf)).toBeNull();
  });
  it('an exact match (no stand-in) and a row with no PDF key keep the row key', () => {
    expect(standInRowOpenKey(null, pdfRow, undefined)).toBeNull();
    expect(standInRowOpenKey(null, {}, scoreCatalog)).toBeNull();
    expect(standInRowOpenKey('d', {}, scoreCatalog)).toBe('d');
  });
  it('the row\'s own key (stored, or the reader\'s preference on a book) wins', () => {
    expect(standInRowOpenKey('d', pdfRow, scoreCatalog)).toBe('d');
  });
});
