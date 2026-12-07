import { describe, it, expect } from 'vitest';
import {
  songGroupKey, groupSongs, groupOf, isOwnVersion, writtenForReader, versionKind, versionStamp,
  rankVersions, preferredVersion, pinnedVersionIn, versionLine, searchVersionText, versionsLabel,
  type VersionContext,
} from './songVersionsLogic';
import { INSTRUMENTS, type Instrument, type SongSummary } from '@/types/catalog';

const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null });
const pdfC = row({ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z' });
const pdfBb = row({ ...pdfC, song_id: 'drv:b', pdf_file_id: 'b', written_for: 'Bb', added_at: '2026-11-30T11:00:00.000Z' });
const own = row({ title: 'Autumn leaves', song_id: 'drv:c', format: 'barstock', chart_content: 'Title: Autumn leaves\nKey: Gm\n| Gm |', default_key: 'gm', owner_id: 'u1', added_at: '2026-11-29T09:00:00.000Z' });
// A score the reader wrote and exported in a bundle: the export gave it a chart id under the reader's publisher name.
const ownExported = row({ ...own, song_id: 'drv:e', chart_id: 'nico/autumn-leaves-2', added_at: '2026-11-28T09:00:00.000Z' });
// Eric's chart, held as a copy in the reader's Drive (an imported release): its chart id is his.
const ericCopy = row({ title: 'Autumn Leaves', song_id: 'drv:l', format: 'lilypond', ly_file_id: 'l', chart_id: 'neonscribe/autumn-leaves', default_key: 'g', owner_id: 'u1', added_at: '2026-12-01T09:00:00.000Z' });
// The reader's own upload, minted under the reader's publisher name.
const pdfMine = row({ ...pdfC, song_id: 'drv:m', pdf_file_id: 'm', chart_id: 'nico/autumn-leaves' });
// A PDF that came in another publisher's bundle.
const pdfOther = row({ ...pdfC, song_id: 'drv:p', pdf_file_id: 'p', chart_id: 'pat/autumn-leaves' });
const blue = row({ title: 'Blue Bossa', song_id: 'bb-1', format: 'standard', default_key: 'cm' });

const me = { uid: 'u1', publisher: 'nico' };
const byId = (id: string) => INSTRUMENTS.find((i) => i.id === id) as Instrument;
const piano = { transposition: 'C', clef: 'treble' } as const;
const trumpet = { transposition: 'Bb', clef: 'treble' } as const;
const bass = { transposition: 'C', clef: 'bass' } as const;

describe('songGroupKey', () => {
  it('puts punctuation, article and apostrophe variants of a title in one key', () => {
    expect(songGroupKey('St. Louis Blues')).toBe(songGroupKey('St Louis Blues'));
    expect(songGroupKey('The Sheik of Araby')).toBe(songGroupKey('Sheik of Araby'));
    expect(songGroupKey("After You've Gone")).toBe(songGroupKey('After Youve Gone'));
  });
  it('falls back to the trimmed, lower-cased title when the loose key is empty', () => {
    expect(songGroupKey('?!')).toBe('?!');
    expect(songGroupKey('  ?! ')).toBe('?!');
  });
});

describe('groupSongs', () => {
  it('groups by title, groups in order of first appearance', () => {
    const groups = groupSongs([eric, own, pdfC, blue]);
    expect(groups).toHaveLength(2);
    expect(groups[0].key).toBe(songGroupKey('Autumn Leaves'));
    expect(groups[0].versions).toEqual([eric, own, pdfC]);
    expect(groups[1].versions).toEqual([blue]);
    expect(groupSongs([blue, eric]).map((g) => g.versions[0])).toEqual([blue, eric]);
  });
  it('a Drive row with the same chart_id as a hosted row replaces it, at its place', () => {
    const hosted = row({ title: 'Wave', song_id: 'h1', chart_id: 'eric/wave' });
    const drive = row({ title: 'Wave', song_id: 'drv:l', format: 'lilypond', ly_file_id: 'l', chart_id: 'eric/wave' });
    const groups = groupSongs([hosted, drive]);
    expect(groups).toHaveLength(1);
    expect(groups[0].versions).toEqual([drive]);
  });
  it('keeps two hosted rows with different song ids as two versions', () => {
    const groups = groupSongs([row({ title: 'Wave', song_id: 'h1' }), row({ title: 'Wave', song_id: 'h2' })]);
    expect(groups).toHaveLength(1);
    expect(groups[0].versions).toHaveLength(2);
  });
  it('the same row twice is one version', () => {
    expect(groupSongs([eric, eric])[0].versions).toEqual([eric]);
  });
  it('the later row stands at the earlier row\'s place', () => {
    const first = row({ title: 'Wave', song_id: 'h1', chart_id: 'c/wave' });
    const middle = row({ title: 'Wave', song_id: 'h2' });
    const later = row({ title: 'Wave', song_id: 'drv:x', chart_id: 'c/wave' });
    expect(groupSongs([first, middle, later])[0].versions).toEqual([later, middle]);
  });
});

describe('groupOf', () => {
  it('finds the group over all rows', () => {
    expect(groupOf([eric, own, pdfC, blue], pdfC).versions).toEqual([eric, own, pdfC]);
  });
  it('is a group of one when the entry is not in the rows', () => {
    const group = groupOf([blue], pdfC);
    expect(group.versions).toEqual([pdfC]);
    expect(group.key).toBe(songGroupKey('Autumn Leaves'));
  });
});

describe('isOwnVersion', () => {
  const unknown = { uid: 'u1', publisher: null };
  it('a hosted row is own when the uid owns it', () => {
    expect(isOwnVersion(eric, me)).toBe(false);
    expect(isOwnVersion(row({ ...eric, owner_id: 'u1' }), me)).toBe(true);
    expect(isOwnVersion(row({ ...eric, owner_id: 'u1' }), { uid: null, publisher: 'nico' })).toBe(false);
  });
  it('an uploaded PDF is own: no chart id, the reader\'s publisher, or the publisher name not known', () => {
    expect(isOwnVersion(pdfC, { uid: null, publisher: null })).toBe(true);
    expect(isOwnVersion(pdfMine, me)).toBe(true);
    expect(isOwnVersion(pdfMine, unknown)).toBe(true);
  });
  it('a score the reader wrote is own: no chart id, or the reader\'s publisher', () => {
    expect(isOwnVersion(own, me)).toBe(true);
    expect(isOwnVersion(own, unknown)).toBe(true);
    expect(isOwnVersion(ownExported, me)).toBe(true);
  });
  it('a Drive copy of another publisher\'s chart is the catalog\'s, the publisher name known or not', () => {
    expect(isOwnVersion(ericCopy, me)).toBe(false);
    expect(isOwnVersion(ericCopy, unknown)).toBe(false);
    expect(isOwnVersion(row({ ...ericCopy, owner_id: 'u1' }), me)).toBe(false);
  });
  it('a PDF from another publisher\'s bundle is the catalog\'s once the publisher name is known', () => {
    expect(isOwnVersion(pdfOther, me)).toBe(false);
    expect(isOwnVersion(pdfOther, unknown)).toBe(true);
  });
  it('the publisher name not known: a score with a chart id reads as the catalog\'s, even the reader\'s own', () => {
    expect(isOwnVersion(ownExported, unknown)).toBe(false);
  });
});

describe('versionKind and versionStamp', () => {
  it('an uploaded PDF is a pdf, anything else a score', () => {
    expect(versionKind(pdfC)).toBe('pdf');
    expect(versionKind(eric)).toBe('score');
    expect(versionKind(own)).toBe('score');
  });
  it('the stamp is added_at, else first_published_at, else null', () => {
    expect(versionStamp(pdfC)).toBe('2026-11-30T10:00:00.000Z');
    expect(versionStamp(eric)).toBe('2025-01-01T00:00:00.000Z');
    expect(versionStamp(blue)).toBeNull();
  });
});

describe('writtenForReader', () => {
  it('matches an uploaded PDF\'s written_for to the reader\'s default', () => {
    expect(writtenForReader(pdfC, piano)).toBe(true);
    expect(writtenForReader(row({ ...pdfC, written_for: undefined }), piano)).toBe(true);
    expect(writtenForReader(pdfBb, trumpet)).toBe(true);
    expect(writtenForReader(pdfC, bass)).toBe(false);
    expect(writtenForReader(pdfBb, piano)).toBe(false);
    expect(writtenForReader(pdfC, null)).toBe(true);
  });
  it('is never true for a score', () => {
    for (const instrument of [piano, trumpet, bass, null]) expect(writtenForReader(eric, instrument)).toBe(false);
  });
});

describe('rankVersions and preferredVersion', () => {
  const group = { key: songGroupKey('Autumn Leaves'), versions: [eric, own, pdfC, pdfBb] };
  const ctx = (instrument: VersionContext['instrument'], pinnedSongId?: string | null): VersionContext => ({ instrument, uid: 'u1', publisher: 'nico', pinnedSongId });

  it('ranks by the reader\'s written-for, then score, then own, then newest', () => {
    expect(rankVersions(group, ctx(piano))).toEqual([pdfC, own, eric, pdfBb]);
    expect(rankVersions(group, ctx(trumpet))).toEqual([pdfBb, own, eric, pdfC]);
    expect(rankVersions(group, ctx(bass))).toEqual([own, eric, pdfBb, pdfC]);
  });
  it('puts the pinned version first, and ignores a pin that is not in the group', () => {
    expect(rankVersions(group, ctx(piano, eric.song_id))).toEqual([eric, pdfC, own, pdfBb]);
    expect(rankVersions(group, ctx(piano, 'drv:zz'))).toEqual([pdfC, own, eric, pdfBb]);
  });
  it('a pin written under the plain entry id still pins that song of a PDF with many songs (ruled 2026-12-07)', () => {
    const entry = row({ ...pdfBb, song_id: 'drv:b#p7-12.e2', pdf_pages: { first: 7, last: 12 }, collection_id: 'b', collection_entry_id: 'e2' });
    const g = { key: group.key, versions: [eric, own, pdfC, entry] };
    expect(rankVersions(g, ctx(piano, 'drv:b#p7-12'))[0]).toBe(entry);
    expect(rankVersions(g, ctx(piano, 'drv:b#p7-12.e2'))[0]).toBe(entry);
    expect(pinnedVersionIn(g.versions, 'drv:b#p7-12')).toBe(entry);
    // A pin on an entry that is gone, or on other pages, is no pin.
    expect(rankVersions(g, ctx(piano, 'drv:b#p7-12.e9'))[0]).toBe(pdfC);
    expect(pinnedVersionIn(g.versions, 'drv:b#p7-12.e9')).toBeUndefined();
    expect(pinnedVersionIn(g.versions, 'drv:b#p1-2')).toBeUndefined();
    expect(pinnedVersionIn(g.versions, null)).toBeUndefined();
    expect(pinnedVersionIn(g.versions, eric.song_id)).toBe(eric);
  });
  it('does not reorder the group it was given', () => {
    rankVersions(group, ctx(piano));
    expect(group.versions).toEqual([eric, own, pdfC, pdfBb]);
  });
  it('preferredVersion is the first of the ranking', () => {
    expect(preferredVersion(group, ctx(piano))).toBe(pdfC);
    expect(preferredVersion(group, ctx(trumpet))).toBe(pdfBb);
    expect(preferredVersion(group, ctx(bass))).toBe(own);
    expect(preferredVersion(group, ctx(piano, eric.song_id))).toBe(eric);
  });
  it('a later stamp comes before an earlier one, and any stamp before none; ties keep list order', () => {
    const older = row({ title: 'X', song_id: 'h1', added_at: '2026-01-01T00:00:00.000Z' });
    const newer = row({ title: 'X', song_id: 'h2', added_at: '2026-02-01T00:00:00.000Z' });
    const none1 = row({ title: 'X', song_id: 'h3' });
    const none2 = row({ title: 'X', song_id: 'h4' });
    const g = { key: 'x', versions: [none1, older, none2, newer] };
    expect(rankVersions(g, { instrument: piano, uid: null, publisher: null })).toEqual([newer, older, none1, none2]);
  });
});

describe('a Drive copy of a publisher\'s chart ranks and reads as the catalog\'s (ruling 2026-12-01)', () => {
  const ctx = (publisher: string | null): VersionContext => ({ instrument: piano, uid: 'u1', publisher });
  it('the reader\'s own score ranks ahead of a newer Drive copy of Eric\'s, as ahead of the hosted catalog\'s', () => {
    const group = { key: songGroupKey('Autumn Leaves'), versions: [ericCopy, own] };
    expect(rankVersions(group, ctx('nico'))).toEqual([own, ericCopy]);
    expect(rankVersions(group, ctx(null))).toEqual([own, ericCopy]);
    expect(rankVersions({ key: group.key, versions: [ericCopy, ownExported] }, ctx('nico'))).toEqual([ownExported, ericCopy]);
  });
  it('the chooser and search say Catalog for the Drive copy and Yours for the reader\'s own', () => {
    expect(versionLine(ericCopy, byId('piano'), me)).toBe('Score · G Major · Catalog');
    expect(versionLine(ericCopy, byId('piano'), { uid: 'u1', publisher: null })).toBe('Score · G Major · Catalog');
    expect(versionLine(own, byId('piano'), me)).toBe('Score · G Minor · Yours');
    expect(versionLine(ownExported, byId('piano'), me)).toBe('Score · G Minor · Yours');
    expect(versionLine(pdfMine, byId('piano'), me)).toBe('PDF · G Minor · Yours');
    expect(searchVersionText(ericCopy, me)).toBe('Score · G · Catalog');
    expect(searchVersionText(own, me)).toBe('Score · Gm · Yours');
  });
});

describe('versionLine', () => {
  it('names the kind, the key, the part and whose', () => {
    expect(versionLine(eric, byId('piano'), me)).toBe('Score · G Minor · Catalog');
    expect(versionLine(row({ ...pdfC, default_key: '' }), byId('piano'), me)).toBe('PDF · Yours');
  });
  it('a score is in the reader\'s pitch; a PDF names the key on its page for every reader (ruled 2026-12-05)', () => {
    expect(versionLine(eric, byId('trumpet'), me)).toBe('Score · A Minor · Catalog');
    // pdfBb is stored concert G minor, written for B♭: its page says A minor.
    expect(versionLine(pdfBb, byId('piano'), me)).toBe('PDF · A Minor · B♭ part · Yours');
    expect(versionLine(pdfBb, byId('trumpet'), me)).toBe('PDF · A Minor · B♭ part · Yours');
    expect(versionLine(pdfC, byId('trumpet'), me)).toBe('PDF · G Minor · Yours');
  });
});

describe('versionLine of one song of a PDF with many songs', () => {
  const entry = row({ ...pdfBb, song_id: 'drv:b#p7-12', pdf_pages: { first: 7, last: 12 }, collection_id: 'b' });
  it('ends with the pages, after the key and whose word', () => {
    expect(versionLine(entry, byId('piano'), me)).toBe('PDF · A Minor · B♭ part · Yours · pp. 7–12');
    expect(versionLine(row({ ...entry, pdf_pages: { first: 7, last: 7 } }), byId('piano'), me)).toBe('PDF · A Minor · B♭ part · Yours · p. 7');
  });
  it('leaves a plain PDF row\'s line as it was', () => {
    expect(versionLine(pdfBb, byId('piano'), me)).toBe('PDF · A Minor · B♭ part · Yours');
  });
});

describe('searchVersionText', () => {
  it('names the kind, the key text and whose', () => {
    expect(searchVersionText(pdfBb, me)).toBe('PDF · Am · B♭ part · Yours');
    expect(searchVersionText(eric, me)).toBe('Score · Gm · Catalog');
  });
  it('ends with the pages for one song of a PDF with many songs, so two songs of one title read apart', () => {
    const entry = row({ ...pdfBb, song_id: 'drv:b#p7-12', pdf_pages: { first: 7, last: 12 }, collection_id: 'b' });
    expect(searchVersionText(entry, me)).toBe('PDF · Am · B♭ part · Yours · pp. 7–12');
    expect(searchVersionText(row({ ...entry, song_id: 'drv:b#p3-3', pdf_pages: { first: 3, last: 3 } }), me))
      .toBe('PDF · Am · B♭ part · Yours · p. 3');
  });
});

describe('versionsLabel', () => {
  it('counts versions', () => {
    expect(versionsLabel(1)).toBe('1 version');
    expect(versionsLabel(3)).toBe('3 versions');
  });
});
