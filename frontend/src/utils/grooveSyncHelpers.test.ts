import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  computeFollowerPage,
  clampFollowerPage,
  isWaitingForNextPage,
  formatDuration,
  detectChanges,
  isParticipantStale,
  isLeaderStale,
  leaderLivenessAt,
  buildSharePayload,
  buildFollowerSongKey,
  sessionContentEqual,
  playheadEqual,
  sharedSongEqual,
  findBarstockChartSong,
  findCatalogSongByTitle,
  resolveFollowerChartSource,
  derivedChartAsBarstockSong,
  page2PillStateClasses,
  isUserHeldSong,
  sharedSongIdentity,
  isSameSharedSong,
  chartWireFields,
  leaderShareIdentity,
  followerRenderParams,
  concertKeyLabel,
  keyChangeNoticeText,
  followedPlayhead,
} from './grooveSyncHelpers';
import { mergeRenderParams } from './chartLayout';
import { EMBER_OUTLINE_FOCUS } from '@/components/ui/choiceClasses';
import type { DerivedChart } from '@/utils/derivedChart';
import type { GrooveSyncSession, Playhead, SharedSong } from '@/services/grooveSyncService';
import { makeSession as makeTestSession } from '@/test/grooveSyncSession';

vi.mock('@/firebase', () => ({ db: {}, auth: {} }));
import type { SongSummary } from '@/types/catalog';
import type { HoldingKind } from '@/types/songFormat';

describe('computeFollowerPage', () => {
  it('returns leader page when page2Mode is off', () => {
    expect(computeFollowerPage(2, 5, false)).toBe(2);
  });

  it('leader page 0 of 3, portrait -> follower sees page 1', () => {
    expect(computeFollowerPage(0, 3, true, 1)).toBe(1);
  });

  it('leader page 1 of 3, portrait -> follower sees page 2', () => {
    expect(computeFollowerPage(1, 3, true, 1)).toBe(2);
  });

  it('leader on last page (2 of 3), portrait -> capped at page 2', () => {
    expect(computeFollowerPage(2, 3, true, 1)).toBe(2);
  });

  it('single-page chart -> stays on page 0', () => {
    expect(computeFollowerPage(0, 1, true, 1)).toBe(0);
  });

  it('landscape (visiblePages=2), leader page 0 of 4 -> follower sees page 2', () => {
    expect(computeFollowerPage(0, 4, true, 2)).toBe(2);
  });

  it('landscape (visiblePages=2), leader page 2 of 4 -> capped at page 3', () => {
    expect(computeFollowerPage(2, 4, true, 2)).toBe(3);
  });

  it('page2Mode off -> same page as leader regardless of visiblePages', () => {
    expect(computeFollowerPage(1, 4, false, 2)).toBe(1);
  });
});

// #683 ruling 4: the leader's page indexes the leader's copy; the follower's
// own copy may be shorter.
describe('clampFollowerPage (#683)', () => {
  it('leaves a page within the follower\'s own page count unchanged', () => {
    expect(clampFollowerPage(0, 3)).toBe(0);
    expect(clampFollowerPage(2, 3)).toBe(2);
  });

  it('clamps a page past the end to the follower\'s last page', () => {
    expect(clampFollowerPage(3, 3)).toBe(2);
    expect(clampFollowerPage(5, 3)).toBe(2);
    expect(clampFollowerPage(5, 1)).toBe(0);
  });

  it('leaves the page unchanged while the follower\'s own document has not loaded (0 pages)', () => {
    expect(clampFollowerPage(5, 0)).toBe(5);
    expect(clampFollowerPage(5, -1)).toBe(5);
  });

  it('is never negative', () => {
    expect(clampFollowerPage(-1, 3)).toBe(0);
    expect(clampFollowerPage(-1, 0)).toBe(0);
  });
});

describe('isWaitingForNextPage', () => {
  it('returns false when page2Mode is off', () => {
    expect(isWaitingForNextPage(2, 3, false)).toBe(false);
  });

  it('returns false when pageCount is 0', () => {
    expect(isWaitingForNextPage(0, 0, true)).toBe(false);
  });

  it('returns true when leader is on last page in portrait page2Mode', () => {
    expect(isWaitingForNextPage(2, 3, true, 1)).toBe(true);
  });

  it('returns false when leader is not on last page', () => {
    expect(isWaitingForNextPage(0, 3, true, 1)).toBe(false);
  });

  it('returns true for single-page chart in page2Mode', () => {
    expect(isWaitingForNextPage(0, 1, true, 1)).toBe(true);
  });

  it('landscape: leader page 2 of 4, visiblePages=2 -> waiting (2+2=4=pageCount)', () => {
    expect(isWaitingForNextPage(2, 4, true, 2)).toBe(true);
  });

  it('landscape: leader page 0 of 4, visiblePages=2 -> not waiting', () => {
    expect(isWaitingForNextPage(0, 4, true, 2)).toBe(false);
  });
});

describe('page2PillStateClasses (#622 follow-up)', () => {
  it('selected state is the ember outline, not a filled ember background', () => {
    const on = page2PillStateClasses(true);
    expect(on).toContain('outline-accent-strong');
    expect(on).not.toContain('bg-accent-strong');
    expect(on).not.toContain('text-on-accent');
  });

  it('unselected state has no outline', () => {
    const off = page2PillStateClasses(false);
    expect(off).not.toContain('outline-accent-strong');
  });

  it('both states keep the same translucent pill base', () => {
    for (const classes of [page2PillStateClasses(true), page2PillStateClasses(false)]) {
      expect(classes).toContain('bg-black/60');
      expect(classes).toContain('text-ink-strong');
    }
  });

  // Round-1 fix: the pill composes ui/choiceClasses's own EMBER_OUTLINE_FOCUS
  // fragment rather than re-typing the outline, so its keyboard focus
  // indicator (the focus-visible:outline/ring block) can never fall out of
  // sync with every other ember-outline control — asserted by composition
  // against the shared export, not by literal strings.
  it('selected pill carries every EMBER_OUTLINE_FOCUS token, including focus-visible', () => {
    const selectedTokens = page2PillStateClasses(true).split(' ');
    for (const token of EMBER_OUTLINE_FOCUS.split(' ')) {
      expect(selectedTokens).toContain(token);
    }
  });

  it('unselected pill carries none of the EMBER_OUTLINE_FOCUS tokens', () => {
    const unselectedTokens = page2PillStateClasses(false).split(' ');
    for (const token of EMBER_OUTLINE_FOCUS.split(' ')) {
      expect(unselectedTokens).not.toContain(token);
    }
  });
});

describe('formatDuration', () => {
  it('formats 0 seconds', () => {
    expect(formatDuration(0)).toBe('0s');
  });

  it('formats seconds only', () => {
    expect(formatDuration(45)).toBe('45s');
  });

  it('formats minutes and seconds', () => {
    expect(formatDuration(90)).toBe('1m 30s');
  });

  it('formats large values', () => {
    expect(formatDuration(3600)).toBe('60m 0s');
  });

  it('floors fractional seconds', () => {
    expect(formatDuration(45.7)).toBe('45s');
  });

  it('handles negative values as 0', () => {
    expect(formatDuration(-5)).toBe('0s');
  });
});

describe('concertKeyLabel / keyChangeNoticeText', () => {
  const song = (concertKey: string, source: SharedSong['source'] = 'standard'): SharedSong =>
    ({ title: 'T', concertKey, source, octaveOffset: 0, currentPage: 0 }) as SharedSong;

  it('shows flats and sharps as symbols, not upper-cased letters', () => {
    expect(concertKeyLabel(song('ef'))).toBe('Concert: E♭');
    expect(concertKeyLabel(song('cs'))).toBe('Concert: C♯');
    expect(concertKeyLabel(song('bf'))).toBe('Concert: B♭');
    expect(concertKeyLabel(song('g'))).toBe('Concert: G');
  });

  it('accepts the catalog spelling too', () => {
    expect(concertKeyLabel(song('Eb'))).toBe('Concert: E♭');
    expect(concertKeyLabel(song('F#'))).toBe('Concert: F♯');
  });

  it('keeps the minor suffix', () => {
    expect(concertKeyLabel(song('bfm'))).toBe('Concert: B♭m');
    expect(concertKeyLabel(song('am'))).toBe('Concert: Am');
    expect(concertKeyLabel(song('Ebm'))).toBe('Concert: E♭m');
  });

  it('has no label for an uploaded PDF or no song', () => {
    expect(concertKeyLabel(song('ef', 'pdf'))).toBeNull();
    expect(concertKeyLabel(null)).toBeNull();
  });

  it('formats the key-change notice the same way', () => {
    expect(keyChangeNoticeText('ef')).toBe('Key: E♭');
    expect(keyChangeNoticeText('cs')).toBe('Key: C♯');
    expect(keyChangeNoticeText('bfm')).toBe('Key: B♭m');
    expect(keyChangeNoticeText('g')).toBe('Key: G');
  });
});

describe('detectChanges', () => {
  const baseSong: SharedSong = {
    title: 'Blue Bossa',
    concertKey: 'c',
    source: 'standard',
    octaveOffset: 0,
  };

  it('detects key change', () => {
    const next = { ...baseSong, concertKey: 'ef' };
    const result = detectChanges(baseSong, next);
    expect(result.keyChanged).toBe('ef');
    expect(result.songChanged).toBeUndefined();
    expect(result.octaveChanged).toBeUndefined();
  });

  it('detects octave change', () => {
    const next = { ...baseSong, octaveOffset: 1 };
    const result = detectChanges(baseSong, next);
    expect(result.octaveChanged).toBe(1);
    expect(result.keyChanged).toBeUndefined();
  });

  it('detects song change', () => {
    const next = { ...baseSong, title: 'Autumn Leaves' };
    const result = detectChanges(baseSong, next);
    expect(result.songChanged).toBe('Autumn Leaves');
  });

  it('returns empty when nothing changed', () => {
    const result = detectChanges(baseSong, { ...baseSong });
    expect(result.keyChanged).toBeUndefined();
    expect(result.octaveChanged).toBeUndefined();
    expect(result.songChanged).toBeUndefined();
  });

  it('handles null prev gracefully', () => {
    const result = detectChanges(null, baseSong);
    expect(result).toEqual({});
  });

  it('handles null next gracefully', () => {
    const result = detectChanges(baseSong, null);
    expect(result).toEqual({});
  });

  it('handles undefined prev gracefully', () => {
    const result = detectChanges(undefined, baseSong);
    expect(result).toEqual({});
  });

  it('handles both null gracefully', () => {
    const result = detectChanges(null, null);
    expect(result).toEqual({});
  });

  it('detects multiple changes at once', () => {
    const next: SharedSong = {
      title: 'Autumn Leaves',
      concertKey: 'g',
      source: 'standard',
      octaveOffset: -1,
    };
    const result = detectChanges(baseSong, next);
    expect(result.songChanged).toBe('Autumn Leaves');
    expect(result.keyChanged).toBe('g');
    expect(result.octaveChanged).toBe(-1);
  });

  it('treats missing octaveOffset as 0', () => {
    const prev: SharedSong = { title: 'Test', concertKey: 'c', source: 'standard' };
    const next: SharedSong = { title: 'Test', concertKey: 'c', source: 'standard', octaveOffset: 0 };
    const result = detectChanges(prev, next);
    expect(result.octaveChanged).toBeUndefined();
  });

  it('detects octave going from positive to zero', () => {
    const prev = { ...baseSong, octaveOffset: 1 };
    const next = { ...baseSong, octaveOffset: 0 };
    const result = detectChanges(prev, next);
    expect(result.octaveChanged).toBe(0);
  });

  it('detects octave going from negative to positive', () => {
    const prev = { ...baseSong, octaveOffset: -1 };
    const next = { ...baseSong, octaveOffset: 1 };
    const result = detectChanges(prev, next);
    expect(result.octaveChanged).toBe(1);
  });

  it('does not report lyricsLanguage changes (by design — no notification for this)', () => {
    const prev = { ...baseSong, lyricsLanguage: 'english' };
    const next = { ...baseSong, lyricsLanguage: 'french' };
    const result = detectChanges(prev, next);
    expect(result.keyChanged).toBeUndefined();
    expect(result.octaveChanged).toBeUndefined();
    expect(result.songChanged).toBeUndefined();
  });

  it('does not report params changes (by design — no notification for this)', () => {
    const prev = { ...baseSong, params: { whatClef: 'treble' } };
    const next = { ...baseSong, params: { whatClef: 'alto' } };
    const result = detectChanges(prev, next);
    expect(result.keyChanged).toBeUndefined();
    expect(result.octaveChanged).toBeUndefined();
    expect(result.songChanged).toBeUndefined();
  });

  // #683: a song is its identity (chart id + title + user-held), not its title.
  it('same title, different chartId is a song change', () => {
    const prev: SharedSong = { ...baseSong, chartId: 'neonscribe/blue-bossa' };
    const next: SharedSong = { ...baseSong, chartId: 'nico/blue-bossa' };
    expect(detectChanges(prev, next).songChanged).toBe('Blue Bossa');
  });

  it('same title, one user-held and one not, is a song change', () => {
    const next: SharedSong = { ...baseSong, userHeld: true };
    expect(detectChanges(baseSong, next).songChanged).toBe('Blue Bossa');
  });

  it('same identity with a key change is a key change, not a song change', () => {
    const prev: SharedSong = { ...baseSong, chartId: 'neonscribe/blue-bossa', version: 'v1' };
    const next: SharedSong = { ...prev, concertKey: 'ef', version: 'v2' };
    const result = detectChanges(prev, next);
    expect(result.songChanged).toBeUndefined();
    expect(result.keyChanged).toBe('ef');
  });

  it("reports no key change when the next song is a PDF, whatever the keys (a PDF has no key)", () => {
    const pdf: SharedSong = { title: 'Set Notes', concertKey: 'g', source: 'pdf' };
    expect(detectChanges(baseSong, pdf).keyChanged).toBeUndefined();
    expect(detectChanges(baseSong, pdf).songChanged).toBe('Set Notes');
    expect(detectChanges(pdf, { ...pdf, concertKey: 'ef' }).keyChanged).toBeUndefined();
  });

  it('reports the key when moving from a PDF to a song that has one', () => {
    const pdf: SharedSong = { title: 'Set Notes', concertKey: 'c', source: 'pdf' };
    expect(detectChanges(pdf, { ...baseSong, concertKey: 'ef' }).keyChanged).toBe('ef');
  });
});

describe('isUserHeldSong (#683)', () => {
  it('is true for a song marked user-held', () => {
    expect(isUserHeldSong({ title: 'X', concertKey: 'c', source: 'barstock', userHeld: true })).toBe(true);
  });

  it("is true for a 'pdf' source without the mark (we host no PDFs)", () => {
    expect(isUserHeldSong({ title: 'X', concertKey: 'c', source: 'pdf' })).toBe(true);
  });

  it('is false for a hosted song, with or without a chart id', () => {
    expect(isUserHeldSong({ title: 'X', concertKey: 'c', source: 'standard' })).toBe(false);
    expect(isUserHeldSong({ title: 'X', concertKey: 'c', source: 'barstock', chartId: 'neonscribe/x' })).toBe(false);
  });

  it('is false for no song', () => {
    expect(isUserHeldSong(null)).toBe(false);
    expect(isUserHeldSong(undefined)).toBe(false);
  });
});

describe('sharedSongIdentity / isSameSharedSong (#683)', () => {
  const song: SharedSong = {
    title: 'All of Me',
    concertKey: 'c',
    source: 'standard',
    chartId: 'neonscribe/all-of-me',
  };

  it('same chartId and title is the same song, whatever the rendition and page', () => {
    const edited: SharedSong = { ...song, concertKey: 'ef', octaveOffset: 1, currentPage: 2, version: 'v2' };
    expect(isSameSharedSong(song, edited)).toBe(true);
    expect(sharedSongIdentity(edited)).toBe(sharedSongIdentity(song));
  });

  it('same title, different chartId is a different song', () => {
    expect(isSameSharedSong(song, { ...song, chartId: 'nico/all-of-me' })).toBe(false);
  });

  it('same title, one with a chartId and one without, is a different song', () => {
    expect(isSameSharedSong(song, { ...song, chartId: undefined })).toBe(false);
  });

  it('same chartId, different title is a different song (two catalog rows from one Core)', () => {
    expect(isSameSharedSong(song, { ...song, title: 'All of Me (Vocal)' })).toBe(false);
  });

  it('same title, one user-held and one not, is a different song', () => {
    expect(isSameSharedSong(song, { ...song, userHeld: true })).toBe(false);
    expect(isSameSharedSong(
      { title: 'Set Notes', concertKey: 'c', source: 'standard' },
      { title: 'Set Notes', concertKey: 'c', source: 'pdf' },
    )).toBe(false);
  });

  it('a pdf source and a userHeld mark are the same user-held identity', () => {
    expect(isSameSharedSong(
      { title: 'Set Notes', concertKey: 'c', source: 'pdf' },
      { title: 'Set Notes', concertKey: 'c', source: 'pdf', userHeld: true },
    )).toBe(true);
  });

  it('null on either side is never the same song', () => {
    expect(isSameSharedSong(null, song)).toBe(false);
    expect(isSameSharedSong(song, undefined)).toBe(false);
    expect(isSameSharedSong(null, null)).toBe(false);
    expect(sharedSongIdentity(null)).toBeNull();
    expect(sharedSongIdentity(undefined)).toBeNull();
  });

  describe('an uploaded PDF with no chart id adds the hash of its bytes', () => {
    const pdf = (version: string, extra: Partial<SharedSong> = {}): SharedSong => ({
      title: 'Wave',
      concertKey: 'c',
      source: 'pdf',
      version,
      ...extra,
    });

    it('two same-titled PDFs with different hashes are two songs, and the change is reported', () => {
      expect(isSameSharedSong(pdf('a'), pdf('b'))).toBe(false);
      expect(detectChanges(pdf('a'), pdf('b')).songChanged).toBe('Wave');
    });

    it('the same hash twice is the same song', () => {
      expect(isSameSharedSong(pdf('a'), pdf('a', { currentPage: 1 }))).toBe(true);
      expect(detectChanges(pdf('a'), pdf('a')).songChanged).toBeUndefined();
    });

    it('a PDF with a chart id keeps its identity across versions', () => {
      expect(isSameSharedSong(pdf('a', { chartId: 'nico/wave' }), pdf('b', { chartId: 'nico/wave' }))).toBe(true);
      expect(sharedSongIdentity(pdf('a', { chartId: 'nico/wave' }))).toBe('nico/wave\u0000Wave\u0000held');
    });

    it('a PDF with no version keeps the identity it had before', () => {
      expect(sharedSongIdentity({ title: 'Wave', concertKey: 'c', source: 'pdf' })).toBe('\u0000Wave\u0000held');
    });

    it('the follower load key differs between the two PDFs', () => {
      expect(buildFollowerSongKey(pdf('a'))).not.toBe(buildFollowerSongKey(pdf('b')));
      expect(buildFollowerSongKey(pdf('a'))).toBe(buildFollowerSongKey(pdf('a')));
    });
  });

  it('a hosted share keeps its identity string exactly, version or not', () => {
    expect(sharedSongIdentity(song)).toBe('neonscribe/all-of-me\u0000All of Me\u0000');
    expect(sharedSongIdentity({ ...song, version: 'v2' })).toBe('neonscribe/all-of-me\u0000All of Me\u0000');
    expect(sharedSongIdentity({ title: 'Wave', concertKey: 'c', source: 'standard', userHeld: true, version: 'x' }))
      .toBe('\u0000Wave\u0000held');
  });

  it('a title cannot forge another identity through the separator', () => {
    // Title-only "a" vs chart id "a" with an empty title: the NUL
    // separators keep the parts apart.
    expect(isSameSharedSong(
      { title: 'a', concertKey: 'c', source: 'standard' },
      { title: '', concertKey: 'c', source: 'standard', chartId: 'a' },
    )).toBe(false);
  });
});

describe('chartWireFields (#683)', () => {
  it.each<[HoldingKind, string | null | undefined, string | null | undefined, ReturnType<typeof chartWireFields>]>([
    ['hosted:lilypond', 'neonscribe/all-of-me', 'abc', { chartId: 'neonscribe/all-of-me', version: 'abc' }],
    ['hosted:barstock', 'neonscribe/blue-bossa', undefined, { chartId: 'neonscribe/blue-bossa' }],
    ['hosted:lilypond', undefined, undefined, {}],
    ['hosted:barstock', '', '', {}],
    ['drive:lilypond', 'nico/tune', 'v1', { chartId: 'nico/tune', version: 'v1', userHeld: true }],
    ['drive:barstock', 'nico/tune', 'v1', { chartId: 'nico/tune', version: 'v1', userHeld: true }],
    ['drive:pdf', 'nico/notes', 'v1', { chartId: 'nico/notes', version: 'v1', userHeld: true }],
    ['drive:barstock', 'nico/tune', null, { chartId: 'nico/tune', userHeld: true }],
    ['drive:barstock', undefined, undefined, { userHeld: true }],
    ['drive:pdf', '', '', { userHeld: true }],
    ['drive:lilypond', null, null, { userHeld: true }],
    // A version says which copy of a chart id; with no id it names nothing...
    ['drive:barstock', undefined, 'v1', { userHeld: true }],
    ['drive:lilypond', undefined, 'v1', { userHeld: true }],
    ['hosted:lilypond', '', 'v1', {}],
    // ...except for an uploaded PDF, whose hash of its bytes travels alone (chart import Phase 1, Decision 10).
    ['drive:pdf', undefined, 'v1', { version: 'v1', userHeld: true }],
    ['drive:pdf', '', 'v1', { version: 'v1', userHeld: true }],
    ['drive:pdf', 'nico/x', 'v1', { chartId: 'nico/x', version: 'v1', userHeld: true }],
  ])('%s, chartId %j, version %j', (kind, chartId, version, expected) => {
    // toStrictEqual: an absent field must be absent, not present as undefined
    // (serializeSharedSong writes every key it finds).
    expect(chartWireFields(kind, chartId, version)).toStrictEqual(expected);
  });

  it('only Drive kinds are user-held', () => {
    const kinds: HoldingKind[] = ['hosted:lilypond', 'hosted:barstock', 'drive:lilypond', 'drive:barstock', 'drive:pdf'];
    for (const kind of kinds) {
      expect(chartWireFields(kind, 'p/x', 'v').userHeld === true).toBe(kind.startsWith('drive:'));
    }
  });
});

describe('leaderShareIdentity (render on device, Task 2.10)', () => {
  const twin = { song_id: 'id-aom', title: 'All of Me', chart_sha256: 'sha-hosted' };
  it('a Drive-won row with a hosted twin goes out as the twin\'s hosted share: its title, the chart id, the twin\'s sha as version, no userHeld', () => {
    expect(leaderShareIdentity({
      kind: 'drive:lilypond', title: 'All of Me (my copy)', chartId: 'neonscribe/all-of-me', version: 'sha-drive', hostedTwin: twin,
    })).toStrictEqual({ title: 'All of Me', wire: { chartId: 'neonscribe/all-of-me', version: 'sha-hosted' } });
    // A twin with no sha goes out with no version, as a hosted row with none does.
    expect(leaderShareIdentity({
      kind: 'drive:lilypond', title: 'All of Me', chartId: 'neonscribe/all-of-me', version: 'sha-drive', hostedTwin: { song_id: 'id-aom', title: 'All of Me' },
    })).toStrictEqual({ title: 'All of Me', wire: { chartId: 'neonscribe/all-of-me' } });
  });
  it('a Drive row with no twin stays userHeld under its own title', () => {
    expect(leaderShareIdentity({ kind: 'drive:lilypond', title: 'Core Tune', chartId: 'nico/core-tune', version: 'v1' }))
      .toStrictEqual({ title: 'Core Tune', wire: { chartId: 'nico/core-tune', version: 'v1', userHeld: true } });
  });
  it('off the switch (no row carries a twin) every kind is chartWireFields under its own title, as today', () => {
    const kinds: HoldingKind[] = ['hosted:lilypond', 'hosted:barstock', 'drive:lilypond', 'drive:barstock', 'drive:pdf'];
    for (const kind of kinds) {
      for (const [chartId, version] of [['p/x', 'v'], [undefined, undefined], ['p/x', undefined]] as const) {
        expect(leaderShareIdentity({ kind, title: 'T', chartId, version }))
          .toStrictEqual({ title: 'T', wire: chartWireFields(kind, chartId, version) });
      }
    }
  });
});

describe('isParticipantStale', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns false for fresh heartbeat (30s ago)', () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const lastHeartbeat = new Date(now - 30_000);
    expect(isParticipantStale(lastHeartbeat)).toBe(false);
  });

  it('returns true for stale heartbeat (3min ago)', () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const lastHeartbeat = new Date(now - 3 * 60_000);
    expect(isParticipantStale(lastHeartbeat)).toBe(true);
  });

  it('returns false when exactly at threshold (2min)', () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const lastHeartbeat = new Date(now - 2 * 60_000);
    expect(isParticipantStale(lastHeartbeat)).toBe(false);
  });

  it('uses custom threshold', () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const lastHeartbeat = new Date(now - 10_000);
    expect(isParticipantStale(lastHeartbeat, 5_000)).toBe(true);
    expect(isParticipantStale(lastHeartbeat, 15_000)).toBe(false);
  });

  it('accepts injectable now (no clock mocking needed)', () => {
    const now = Date.parse('2026-07-12T20:00:00Z');
    const lastHeartbeat = new Date(now - 3 * 60_000);
    expect(isParticipantStale(lastHeartbeat, 2 * 60_000, now)).toBe(true);
    expect(isParticipantStale(lastHeartbeat, 4 * 60_000, now)).toBe(false);
  });
});

describe('buildSharePayload', () => {
  it('includes octaveOffset in payload (prevents iOS bug 6a regression)', () => {
    const payload = buildSharePayload({
      title: 'Blue Bossa',
      concertKey: 'c',
      octaveOffset: 1,
    });
    expect(payload.octaveOffset).toBe(1);
  });

  it('defaults octaveOffset to 0 when not provided', () => {
    const payload = buildSharePayload({
      title: 'Blue Bossa',
      concertKey: 'c',
    });
    expect(payload.octaveOffset).toBe(0);
  });

  it('includes negative octave offset', () => {
    const payload = buildSharePayload({
      title: 'Stella',
      concertKey: 'bf',
      octaveOffset: -1,
    });
    expect(payload.octaveOffset).toBe(-1);
  });

  it('defaults source to standard', () => {
    const payload = buildSharePayload({ title: 'Test', concertKey: 'c' });
    expect(payload.source).toBe('standard');
  });

  it("accepts the 'pdf' source (an uploaded PDF, #683)", () => {
    const payload = buildSharePayload({ title: 'Test', concertKey: 'c', source: 'pdf' });
    expect(payload.source).toBe('pdf');
  });

  it('includes lyricsLanguage when provided', () => {
    const payload = buildSharePayload({
      title: 'Agua de Beber',
      concertKey: 'a',
      lyricsLanguage: 'portuguese',
    });
    expect(payload.lyricsLanguage).toBe('portuguese');
  });

  it('omits lyricsLanguage when null', () => {
    const payload = buildSharePayload({
      title: 'Test',
      concertKey: 'c',
      lyricsLanguage: null,
    });
    expect(payload.lyricsLanguage).toBeUndefined();
  });

  it('includes params when provided', () => {
    const payload = buildSharePayload({
      title: 'Test',
      concertKey: 'c',
      params: { useAlternateChords: true, whatClef: 'alto' },
    });
    expect(payload.params).toEqual({ useAlternateChords: true, whatClef: 'alto' });
  });

  it('omits params when null', () => {
    const payload = buildSharePayload({
      title: 'Test',
      concertKey: 'c',
      params: null,
    });
    expect(payload.params).toBeUndefined();
  });

  it('includes page info for follower sync', () => {
    const payload = buildSharePayload({
      title: 'Test',
      concertKey: 'c',
      currentPage: 2,
      pageCount: 5,
      visiblePages: 2,
    });
    expect(payload.currentPage).toBe(2);
    expect(payload.pageCount).toBe(5);
    expect(payload.visiblePages).toBe(2);
  });

  it('defaults currentPage to 0', () => {
    const payload = buildSharePayload({ title: 'Test', concertKey: 'c' });
    expect(payload.currentPage).toBe(0);
  });

  it('builds full payload with all fields', () => {
    const payload = buildSharePayload({
      title: 'Autumn Leaves',
      concertKey: 'g',
      source: 'custom',
      octaveOffset: -1,
      currentPage: 1,
      pageCount: 3,
      visiblePages: 2,
      lyricsLanguage: 'french',
      params: { useAlternateChords: true },
    });
    expect(payload).toEqual({
      title: 'Autumn Leaves',
      concertKey: 'g',
      source: 'custom',
      octaveOffset: -1,
      currentPage: 1,
      pageCount: 3,
      visiblePages: 2,
      lyricsLanguage: 'french',
      params: { useAlternateChords: true },
    });
  });
});

describe('leaderLivenessAt', () => {
  const activity = new Date('2026-07-12T12:00:00Z');

  it('returns lastActivityAt when heartbeat is missing (old-app leader)', () => {
    expect(leaderLivenessAt(activity)).toBe(activity);
    expect(leaderLivenessAt(activity, null)).toBe(activity);
  });

  it('returns the heartbeat when it is fresher than activity', () => {
    const heartbeat = new Date('2026-07-12T12:05:00Z');
    expect(leaderLivenessAt(activity, heartbeat)).toBe(heartbeat);
  });

  it('returns activity when it is fresher than the heartbeat', () => {
    const heartbeat = new Date('2026-07-12T11:55:00Z');
    expect(leaderLivenessAt(activity, heartbeat)).toBe(activity);
  });
});

describe('isLeaderStale', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns false when leader was active recently', () => {
    const now = new Date();
    expect(isLeaderStale(now)).toBe(false);
  });

  it('returns true when leader has been inactive for > 2 minutes', () => {
    const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);
    expect(isLeaderStale(threeMinutesAgo)).toBe(true);
  });

  it('returns false at exactly 2 minutes (boundary)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-30T12:02:00Z'));
    const twoMinutesAgo = new Date('2026-03-30T12:00:00Z');
    expect(isLeaderStale(twoMinutesAgo)).toBe(false);
    vi.useRealTimers();
  });

  it('respects custom threshold', () => {
    const oneMinuteAgo = new Date(Date.now() - 60_000);
    expect(isLeaderStale(oneMinuteAgo, null, 30_000)).toBe(true);
    expect(isLeaderStale(oneMinuteAgo, null, 120_000)).toBe(false);
  });

  // #229: a song parked >2 min on one page must not read as "Leader offline"
  // while the leader's own 60s heartbeat is still arriving.
  it('fresh leader heartbeat keeps a parked song alive (max wins)', () => {
    const now = Date.parse('2026-07-12T20:00:00Z');
    const activity = new Date(now - 5 * 60_000); // last page turn 5 min ago
    const heartbeat = new Date(now - 30_000);    // heartbeat 30s ago
    expect(isLeaderStale(activity, heartbeat, undefined, now)).toBe(false);
  });

  it('fresh activity wins when the heartbeat is older', () => {
    const now = Date.parse('2026-07-12T20:00:00Z');
    const activity = new Date(now - 30_000);
    const heartbeat = new Date(now - 8 * 60_000);
    expect(isLeaderStale(activity, heartbeat, undefined, now)).toBe(false);
  });

  it('stale when both signals are past the threshold', () => {
    const now = Date.parse('2026-07-12T20:00:00Z');
    const activity = new Date(now - 5 * 60_000);
    const heartbeat = new Date(now - 3 * 60_000);
    expect(isLeaderStale(activity, heartbeat, undefined, now)).toBe(true);
  });

  it('missing leader participant entry falls back to lastActivityAt', () => {
    const now = Date.parse('2026-07-12T20:00:00Z');
    expect(isLeaderStale(new Date(now - 60_000), undefined, undefined, now)).toBe(false);
    expect(isLeaderStale(new Date(now - 5 * 60_000), undefined, undefined, now)).toBe(true);
  });
});

describe('buildFollowerSongKey', () => {
  const song: SharedSong = {
    title: 'Blue Bossa',
    concertKey: 'c',
    source: 'standard',
    octaveOffset: 0,
    currentPage: 0,
    pageCount: 2,
    lyricsLanguage: 'french',
    params: { useAlternateChords: true },
  };

  it('returns null for missing song', () => {
    expect(buildFollowerSongKey(null)).toBeNull();
    expect(buildFollowerSongKey(undefined)).toBeNull();
  });

  it('same content with different object identity produces the same key', () => {
    expect(buildFollowerSongKey({ ...song, params: { ...song.params } }))
      .toBe(buildFollowerSongKey(song));
  });

  it('page turn does not change the key', () => {
    expect(buildFollowerSongKey({ ...song, currentPage: 1, visiblePages: 2 }))
      .toBe(buildFollowerSongKey(song));
  });

  it('key, octave, language, params, and title changes produce different keys', () => {
    const base = buildFollowerSongKey(song);
    expect(buildFollowerSongKey({ ...song, concertKey: 'ef' })).not.toBe(base);
    expect(buildFollowerSongKey({ ...song, octaveOffset: 1 })).not.toBe(base);
    expect(buildFollowerSongKey({ ...song, lyricsLanguage: 'portuguese' })).not.toBe(base);
    expect(buildFollowerSongKey({ ...song, params: { noIntro: true } })).not.toBe(base);
    expect(buildFollowerSongKey({ ...song, title: 'Autumn Leaves' })).not.toBe(base);
  });

  it('treats missing octave as 0 and missing language/params as empty', () => {
    const minimal: SharedSong = { title: 'Blue Bossa', concertKey: 'c', source: 'standard' };
    // The song identity (#683: no chart id, title, not user-held) leads the key.
    expect(buildFollowerSongKey(minimal)).toBe('\u0000Blue Bossa\u0000-c-0--');
  });

  it('tempo and time signature do not change the key (they do not change the engraving)', () => {
    expect(buildFollowerSongKey({ ...song, tempoBpm: 150, timeSignature: '6/8' }))
      .toBe(buildFollowerSongKey(song));
  });

  it('a chartId change alone changes the key (#683)', () => {
    const withId = { ...song, chartId: 'neonscribe/blue-bossa' };
    expect(buildFollowerSongKey(withId)).not.toBe(buildFollowerSongKey(song));
    expect(buildFollowerSongKey({ ...withId, chartId: 'nico/blue-bossa' }))
      .not.toBe(buildFollowerSongKey(withId));
  });

  it('a user-held change alone changes the key (#683)', () => {
    expect(buildFollowerSongKey({ ...song, userHeld: true })).not.toBe(buildFollowerSongKey(song));
  });

  it('a version change alone does not change the key (same chart, same request)', () => {
    const withId = { ...song, chartId: 'neonscribe/blue-bossa', version: 'v1' };
    expect(buildFollowerSongKey({ ...withId, version: 'v2' })).toBe(buildFollowerSongKey(withId));
  });

  it('two songs that differ only in layout have different keys; no layout keeps the old key (#987)', () => {
    const base = buildFollowerSongKey(song);
    const compact = buildFollowerSongKey({ ...song, layout: 'compact' });
    expect(compact).not.toBe(base);
    expect(buildFollowerSongKey({ ...song, layout: 'extraCompact' })).not.toBe(compact);
    expect(buildFollowerSongKey({ ...song, layout: 'spacious' })).not.toBe(base);
    const minimal: SharedSong = { title: 'Blue Bossa', concertKey: 'c', source: 'standard' };
    expect(buildFollowerSongKey(minimal)).toBe('\u0000Blue Bossa\u0000-c-0--');
  });
});

describe('followerRenderParams (#987)', () => {
  const extraCompactPersonal = { noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: true };
  const lushLife: SharedSong = { title: 'Lush Life', concertKey: 'df', source: 'standard', octaveOffset: 0 };

  it("a leader's Spacious binds all three names false, so the follower's own Extra compact is dropped", () => {
    const params = followerRenderParams({ ...lushLife, layout: 'spacious', params: undefined });
    expect(params).toEqual({ noManualBreaks: false, noManualPageBreaks: false, noSectionBreaks: false });
    const merged = mergeRenderParams(extraCompactPersonal, params);
    for (const name of ['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks']) {
      expect(merged).not.toHaveProperty(name);
    }
  });

  it("the leader's layout replaces layout names the share's params carry", () => {
    expect(followerRenderParams({
      ...lushLife, layout: 'compact', params: { noSectionBreaks: true, alternateChords: 'dfb' },
    })).toEqual({ alternateChords: 'dfb', noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: false });
  });

  it('a song with no layout (an older leader, or BarStock) returns the params unchanged (Review Focus 3)', () => {
    expect(followerRenderParams({ ...lushLife, params: { alternateChords: 'dfb' } })).toEqual({ alternateChords: 'dfb' });
    expect(followerRenderParams(lushLife)).toBeUndefined();
    expect(followerRenderParams({ ...lushLife, lyricsLanguage: 'french' })).toEqual({ lyricsLanguage: 'french' });
    // The follower's own preference then applies.
    expect(mergeRenderParams(extraCompactPersonal, followerRenderParams(lushLife))).toEqual(extraCompactPersonal);
  });

  it('lyrics stay personal: a share with no hideLyrics keeps the follower preference', () => {
    expect(mergeRenderParams({ hideLyrics: true }, followerRenderParams({ ...lushLife, layout: 'compact' })))
      .toMatchObject({ hideLyrics: true });
  });

  it('a hideLyrics the share does carry binds, true or false', () => {
    expect(mergeRenderParams({ hideLyrics: true }, followerRenderParams({ ...lushLife, params: { hideLyrics: false } })))
      .not.toHaveProperty('hideLyrics');
    expect(mergeRenderParams({}, followerRenderParams({ ...lushLife, params: { hideLyrics: true } })))
      .toEqual({ hideLyrics: true });
  });
});

describe('sessionContentEqual', () => {
  const t0 = new Date('2026-07-12T20:00:00Z');
  const t1 = new Date('2026-07-12T20:01:00Z');

  function makeSession(overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession {
    return makeTestSession({
      startedAt: t0,
      lastActivityAt: t0,
      currentSong: {
        title: 'Blue Bossa',
        concertKey: 'c',
        source: 'standard',
        octaveOffset: 0,
        currentPage: 0,
        pageCount: 2,
        params: { useAlternateChords: true },
      },
      participants: {
        leader1: { name: 'Eric', joinedAt: t0, lastHeartbeatAt: t0 },
        user1: { name: 'Nico', joinedAt: t0, lastHeartbeatAt: t0 },
      },
      songStartedAt: t0,
      docId: 'leader1',
      ...overrides,
    });
  }

  it('null handling: null equals null, null differs from a session', () => {
    expect(sessionContentEqual(null, null)).toBe(true);
    expect(sessionContentEqual(null, makeSession())).toBe(false);
    expect(sessionContentEqual(makeSession(), null)).toBe(false);
  });

  it('ignores lastActivityAt (heartbeat-only write)', () => {
    expect(sessionContentEqual(makeSession(), makeSession({ lastActivityAt: t1 }))).toBe(true);
  });

  it('ignores participant lastHeartbeatAt (heartbeat-only write)', () => {
    const b = makeSession({
      lastActivityAt: t1,
      participants: {
        leader1: { name: 'Eric', joinedAt: t0, lastHeartbeatAt: t1 },
        user1: { name: 'Nico', joinedAt: t0, lastHeartbeatAt: t1 },
      },
    });
    expect(sessionContentEqual(makeSession(), b)).toBe(true);
  });

  it('detects page change', () => {
    const b = makeSession();
    b.currentSong = { ...b.currentSong!, currentPage: 1 };
    expect(sessionContentEqual(makeSession(), b)).toBe(false);
  });

  it('detects song change', () => {
    const b = makeSession();
    b.currentSong = { ...b.currentSong!, title: 'Autumn Leaves' };
    expect(sessionContentEqual(makeSession(), b)).toBe(false);
  });

  it('detects key, octave, and params changes', () => {
    const keyed = makeSession();
    keyed.currentSong = { ...keyed.currentSong!, concertKey: 'ef' };
    expect(sessionContentEqual(makeSession(), keyed)).toBe(false);

    const octaved = makeSession();
    octaved.currentSong = { ...octaved.currentSong!, octaveOffset: 1 };
    expect(sessionContentEqual(makeSession(), octaved)).toBe(false);

    const paramed = makeSession();
    paramed.currentSong = { ...paramed.currentSong!, params: { useAlternateChords: false } };
    expect(sessionContentEqual(makeSession(), paramed)).toBe(false);
  });

  it('detects a tempo-only or time-signature-only change (the delivery gate must not swallow it)', () => {
    const tempo = makeSession();
    tempo.currentSong = { ...tempo.currentSong!, tempoBpm: 150 };
    expect(sessionContentEqual(makeSession(), tempo)).toBe(false);

    const ts = makeSession();
    ts.currentSong = { ...ts.currentSong!, timeSignature: '6/8' };
    expect(sessionContentEqual(makeSession(), ts)).toBe(false);
  });

  it('detects a layout-only change: the delivery gate passes a share that differs only in layout (#987)', () => {
    const compact = makeSession();
    compact.currentSong = { ...compact.currentSong!, layout: 'compact' };
    expect(sessionContentEqual(makeSession(), compact)).toBe(false);

    const extra = makeSession();
    extra.currentSong = { ...extra.currentSong!, layout: 'extraCompact' };
    expect(sessionContentEqual(compact, extra)).toBe(false);

    const sameAgain = makeSession();
    sameAgain.currentSong = { ...sameAgain.currentSong!, layout: 'compact' };
    expect(sessionContentEqual(compact, sameAgain)).toBe(true);
  });

  it('detects currentSong appearing or disappearing', () => {
    expect(sessionContentEqual(makeSession(), makeSession({ currentSong: null }))).toBe(false);
    expect(sessionContentEqual(makeSession({ currentSong: null }), makeSession())).toBe(false);
    expect(sessionContentEqual(makeSession({ currentSong: null }), makeSession({ currentSong: null }))).toBe(true);
  });

  it('detects participant join and leave', () => {
    const joined = makeSession({
      participants: {
        leader1: { name: 'Eric', joinedAt: t0, lastHeartbeatAt: t0 },
        user1: { name: 'Nico', joinedAt: t0, lastHeartbeatAt: t0 },
        user2: { name: 'Ana', joinedAt: t1, lastHeartbeatAt: t1 },
      },
    });
    expect(sessionContentEqual(makeSession(), joined)).toBe(false);

    const left = makeSession({
      participants: {
        leader1: { name: 'Eric', joinedAt: t0, lastHeartbeatAt: t0 },
      },
    });
    expect(sessionContentEqual(makeSession(), left)).toBe(false);
  });

  it('detects leader change and songStartedAt change', () => {
    expect(sessionContentEqual(makeSession(), makeSession({ leaderId: 'other' }))).toBe(false);
    expect(sessionContentEqual(makeSession(), makeSession({ songStartedAt: t1 }))).toBe(false);
  });

  it('detects a new lead id (#1081): a Share on another device of the account', () => {
    expect(sessionContentEqual(makeSession({ leadId: 'a' }), makeSession({ leadId: 'b' }))).toBe(false);
    expect(sessionContentEqual(makeSession({ leadId: 'a' }), makeSession())).toBe(false);
    expect(sessionContentEqual(makeSession({ leadId: 'a' }), makeSession({ leadId: 'a' }))).toBe(true);
  });

  // #683: the chart reference is session content — a leader moving between
  // two charts that share a title, or a version change, must be delivered.
  it('detects a chartId-only, version-only or userHeld-only change', () => {
    const referenced = makeSession();
    referenced.currentSong = { ...referenced.currentSong!, chartId: 'neonscribe/blue-bossa', version: 'v1' };

    const otherId = makeSession();
    otherId.currentSong = { ...referenced.currentSong!, chartId: 'nico/blue-bossa' };
    expect(sessionContentEqual(referenced, otherId)).toBe(false);

    const otherVersion = makeSession();
    otherVersion.currentSong = { ...referenced.currentSong!, version: 'v2' };
    expect(sessionContentEqual(referenced, otherVersion)).toBe(false);

    const held = makeSession();
    held.currentSong = { ...referenced.currentSong!, userHeld: true };
    expect(sessionContentEqual(referenced, held)).toBe(false);

    const same = makeSession();
    same.currentSong = { ...referenced.currentSong! };
    expect(sessionContentEqual(referenced, same)).toBe(true);
  });

  it('treats an absent chartId the same as an undefined one', () => {
    const a = makeSession();
    a.currentSong = { ...a.currentSong!, chartId: undefined };
    expect(sessionContentEqual(a, makeSession())).toBe(true);
  });

  it('treats octaveOffset 0 and undefined as equal', () => {
    const a = makeSession();
    a.currentSong = { title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0 };
    const b = makeSession();
    b.currentSong = { title: 'Blue Bossa', concertKey: 'c', source: 'standard' };
    expect(sessionContentEqual(a, b)).toBe(true);
  });

  // #186 A4: a playhead-only write must be delivered (not swallowed by the gate).
  const ph = (over: Partial<Playhead> = {}): Playhead => ({
    bpm: 120,
    beatsPerMeasure: 4,
    playing: true,
    originMeasure: 0,
    originAt: t0,
    ...over,
  });

  it('delivers a playhead appearing on an otherwise-identical session', () => {
    expect(sessionContentEqual(makeSession(), makeSession({ playhead: ph() }))).toBe(false);
  });

  it('delivers a playhead-only change (start/stop/jump/tempo)', () => {
    expect(sessionContentEqual(makeSession({ playhead: ph({ playing: false }) }), makeSession({ playhead: ph({ playing: true }) }))).toBe(false);
    expect(sessionContentEqual(makeSession({ playhead: ph({ originMeasure: 0 }) }), makeSession({ playhead: ph({ originMeasure: 8 }) }))).toBe(false);
    expect(sessionContentEqual(makeSession({ playhead: ph({ bpm: 120 }) }), makeSession({ playhead: ph({ bpm: 140 }) }))).toBe(false);
    expect(sessionContentEqual(makeSession({ playhead: ph({ originAt: t0 }) }), makeSession({ playhead: ph({ originAt: t1 }) }))).toBe(false);
  });

  it('treats absent, null, and undefined playhead as equal', () => {
    expect(sessionContentEqual(makeSession(), makeSession({ playhead: null }))).toBe(true);
    expect(sessionContentEqual(makeSession({ playhead: null }), makeSession({ playhead: undefined }))).toBe(true);
    expect(sessionContentEqual(makeSession({ playhead: ph() }), makeSession({ playhead: ph() }))).toBe(true);
  });
});

describe('playheadEqual (#186 A4)', () => {
  const t0 = new Date('2026-07-19T20:00:00Z');
  const base: Playhead = { bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 2, originAt: t0 };

  it('null / undefined are all equal to each other', () => {
    expect(playheadEqual(null, null)).toBe(true);
    expect(playheadEqual(undefined, null)).toBe(true);
    expect(playheadEqual(undefined, undefined)).toBe(true);
  });

  it('a playhead differs from absent', () => {
    expect(playheadEqual(base, null)).toBe(false);
    expect(playheadEqual(null, base)).toBe(false);
  });

  it('equal when all derivable fields match (fresh Date, same instant)', () => {
    expect(playheadEqual(base, { ...base, originAt: new Date(t0.getTime()) })).toBe(true);
  });

  it('differs on any field including originAt instant', () => {
    expect(playheadEqual(base, { ...base, bpm: 121 })).toBe(false);
    expect(playheadEqual(base, { ...base, beatsPerMeasure: 3 })).toBe(false);
    expect(playheadEqual(base, { ...base, playing: false })).toBe(false);
    expect(playheadEqual(base, { ...base, originMeasure: 3 })).toBe(false);
    expect(playheadEqual(base, { ...base, originAt: new Date(t0.getTime() + 1) })).toBe(false);
  });
});

describe('findBarstockChartSong (#186 A3)', () => {
  function makeBarstock(overrides: Partial<SongSummary> = {}): SongSummary {
    return {
      title: "'Deed I Do",
      default_key: 'c',
      format: 'barstock',
      chart_content: 'title: Deed I Do\nkey: C\n',
      ...overrides,
    } as SongSummary;
  }

  it('resolves by exact title match', () => {
    const song = makeBarstock();
    const result = findBarstockChartSong([song], "'Deed I Do");
    expect(result).toBe(song);
  });

  it('falls back to a normalized match when the apostrophe encoding differs (#251)', () => {
    const song = makeBarstock({ title: "'Deed I Do" }); // straight apostrophe, catalog form
    const result = findBarstockChartSong([song], '’Deed I Do'); // curly apostrophe, e.g. from another device
    expect(result).toBe(song);
  });

  it('returns null when no song matches the title', () => {
    expect(findBarstockChartSong([makeBarstock()], 'Autumn Leaves')).toBeNull();
  });

  it('returns null when the matched song is not barstock format', () => {
    const song = makeBarstock({ format: undefined, chart_content: undefined });
    expect(findBarstockChartSong([song], "'Deed I Do")).toBeNull();
  });

  it('returns null when the matched barstock song has no chart content', () => {
    const song = makeBarstock({ chart_content: '' });
    expect(findBarstockChartSong([song], "'Deed I Do")).toBeNull();
  });

  it('returns null against an empty catalog', () => {
    expect(findBarstockChartSong([], "'Deed I Do")).toBeNull();
  });
});

describe('follower chart resolution (#272)', () => {
  function song(overrides: Partial<SongSummary> = {}): SongSummary {
    return {
      title: 'Sunny',
      default_key: 'a',
      format: 'standard',
      song_id: '2026-06-01T22:16:31.034642Z',
      ...overrides,
    } as SongSummary;
  }

  function derived(overrides: Partial<DerivedChart> = {}): DerivedChart {
    return {
      docId: '2026-06-01T22:16:31.034642Z-derived',
      title: 'Sunny',
      chartContent: 'title: Sunny\nkey: Am\n| Am | Am |',
      defaultKey: 'am',
      composer: 'Bobby Hebb',
      tempoBpm: 120,
      timeSignature: '4/4',
      sourceSongId: '2026-06-01T22:16:31.034642Z',
      warnings: [],
      ...overrides,
    };
  }

  it('resolves the catalog row by title with the same normalized fallback (#251)', () => {
    const row = song({ title: "'Deed I Do" });
    expect(findCatalogSongByTitle([row], '’Deed I Do')).toBe(row);
    expect(findCatalogSongByTitle([row], null)).toBeNull();
  });

  // #1087: a leader on a LilyPond chart's chords view broadcasts barstock under
  // its title. Until the follower reads the same form file (Phase 3), it opens
  // the PDF, never the older derivedCharts doc, which is another chart.
  it('sends a LilyPond row to the PDF, with or without a songID, never to derivedCharts', () => {
    expect(resolveFollowerChartSource('barstock', song())).toEqual({ kind: 'pdf' });
    expect(resolveFollowerChartSource('barstock', song({ song_id: null }))).toEqual({ kind: 'pdf' });
    expect(resolveFollowerChartSource('barstock', song({ format: 'custom' }))).toEqual({ kind: 'pdf' });
  });

  it('keeps the authored-barstock native path (#186 A3) untouched', () => {
    const row = song({ format: 'barstock', chart_content: '| C |' });
    expect(resolveFollowerChartSource('barstock', row)).toEqual({ kind: 'native', song: row });
  });

  it('falls back to the PDF for a non-barstock broadcast, an unresolved title, or an empty chart', () => {
    expect(resolveFollowerChartSource('standard', song())).toEqual({ kind: 'pdf' });
    expect(resolveFollowerChartSource('barstock', null)).toEqual({ kind: 'pdf' });
    expect(
      resolveFollowerChartSource('barstock', song({ format: 'barstock', chart_content: '' }))
    ).toEqual({ kind: 'pdf' });
  });

  it('presents a fetched derived chart as a barstock row the native renderer accepts', () => {
    const result = derivedChartAsBarstockSong(song(), derived());
    expect(result.format).toBe('barstock');
    expect(result.chart_content).toContain('| Am | Am |');
    expect(result.default_key).toBe('am');
    expect(result.title).toBe('Sunny');
    // Catalog metadata wins where it has a value — the derived doc copied it
    // from the same song, and the catalog is the fresher of the two.
    expect(derivedChartAsBarstockSong(song({ tempo_bpm: 96 }), derived()).tempo_bpm).toBe(96);
    expect(derivedChartAsBarstockSong(song(), derived()).tempo_bpm).toBe(120);
  });
});

describe('songSeq in equality and identity (#1073)', () => {
  const t0 = new Date('2026-11-24T20:00:00Z');
  const song = (extra: Partial<SharedSong> = {}): SharedSong => ({
    title: 'Blue Bossa',
    concertKey: 'c',
    source: 'standard',
    octaveOffset: 0,
    currentPage: 0,
    pageCount: 2,
    ...extra,
  });
  const playhead = (extra: Partial<Playhead> = {}): Playhead => ({
    bpm: 120,
    beatsPerMeasure: 4,
    playing: true,
    originMeasure: 0,
    originAt: t0,
    ...extra,
  });
  const session = (overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession => ({
    groupId: 'group1',
    leaderId: 'leader1',
    leaderName: 'Eric',
    startedAt: t0,
    lastActivityAt: t0,
    currentSong: song(),
    participants: { leader1: { name: 'Eric', joinedAt: t0, lastHeartbeatAt: t0 } },
    songStartedAt: t0,
    playhead: playhead(),
    docId: 'leader1',
    ...overrides,
  });

  it("sharedSongEqual tells songs apart by the chords view's formVersion, and absent equals absent", () => {
    const A = 'a'.repeat(64);
    const B = 'b'.repeat(64);
    expect(sharedSongEqual(song({ view: 'chords', formVersion: A }), song({ view: 'chords', formVersion: B }))).toBe(false);
    expect(sharedSongEqual(song({ view: 'chords', formVersion: A }), song({ view: 'chords' }))).toBe(false);
    expect(sharedSongEqual(song({ view: 'chords', formVersion: A }), song({ view: 'chords', formVersion: A }))).toBe(true);
    expect(sharedSongEqual(song({ view: 'chords' }), song({ view: 'chords' }))).toBe(true);
  });

  it('sharedSongEqual tells songs apart by songSeq, and absent equals absent', () => {
    expect(sharedSongEqual(song({ songSeq: 1 }), song({ songSeq: 2 }))).toBe(false);
    expect(sharedSongEqual(song({ songSeq: 1 }), song())).toBe(false);
    expect(sharedSongEqual(song({ songSeq: 2 }), song({ songSeq: 2 }))).toBe(true);
    expect(sharedSongEqual(song(), song())).toBe(true);
  });

  it('sharedSongEqual tells a chords view from the chart itself, and absent equals absent (#1087)', () => {
    expect(sharedSongEqual(song({ view: 'chords' }), song())).toBe(false);
    expect(sharedSongEqual(song(), song({ view: 'chords' }))).toBe(false);
    expect(sharedSongEqual(song({ view: 'chords' }), song({ view: 'chords' }))).toBe(true);
  });

  it('sessionContentEqual: sessions equal but for currentSong.songSeq are not equal', () => {
    const a = session({ currentSong: song({ songSeq: 1 }) });
    const b = session({ currentSong: song({ songSeq: 2 }) });
    expect(sessionContentEqual(a, b)).toBe(false);
    expect(sessionContentEqual(a, session({ currentSong: song({ songSeq: 1 }) }))).toBe(true);
  });

  it('sessionContentEqual: sessions equal but for playhead.songSeq are not equal', () => {
    const a = session({ playhead: playhead({ songSeq: 1 }) });
    const b = session({ playhead: playhead({ songSeq: 2 }) });
    expect(sessionContentEqual(a, b)).toBe(false);
    expect(sessionContentEqual(a, session({ playhead: playhead({ songSeq: 1 }) }))).toBe(true);
  });

  it('playheadEqual compares songSeq', () => {
    expect(playheadEqual(playhead({ songSeq: 1 }), playhead({ songSeq: 2 }))).toBe(false);
    expect(playheadEqual(playhead({ songSeq: 1 }), playhead())).toBe(false);
    expect(playheadEqual(playhead({ songSeq: 1 }), playhead({ songSeq: 1 }))).toBe(true);
  });

  it('buildFollowerSongKey is the same with and without songSeq', () => {
    expect(buildFollowerSongKey(song({ songSeq: 5 }))).toBe(buildFollowerSongKey(song()));
  });

  it('isSameSharedSong is true across different songSeq', () => {
    expect(isSameSharedSong(song({ songSeq: 1 }), song({ songSeq: 2 }))).toBe(true);
  });

  describe('followedPlayhead', () => {
    it('both counters absent (a leader on an older build): the playhead', () => {
      const s = session();
      expect(followedPlayhead(s)).toBe(s.playhead);
    });

    it('equal counters: the playhead', () => {
      const s = session({ currentSong: song({ songSeq: 2 }), playhead: playhead({ songSeq: 2 }) });
      expect(followedPlayhead(s)).toBe(s.playhead);
    });

    it('different counters: none', () => {
      expect(followedPlayhead(session({ currentSong: song({ songSeq: 2 }), playhead: playhead({ songSeq: 1 }) }))).toBeNull();
    });

    it('the song has a counter and the playhead none: none', () => {
      expect(followedPlayhead(session({ currentSong: song({ songSeq: 2 }), playhead: playhead() }))).toBeNull();
    });

    it('the playhead has a counter and the song none: none', () => {
      expect(followedPlayhead(session({ currentSong: song(), playhead: playhead({ songSeq: 2 }) }))).toBeNull();
    });

    it('no song: none', () => {
      expect(followedPlayhead(session({ currentSong: null }))).toBeNull();
    });

    it('no playhead: none', () => {
      expect(followedPlayhead(session({ playhead: null }))).toBeNull();
      expect(followedPlayhead(session({ playhead: undefined }))).toBeNull();
    });

    it('no session: none', () => {
      expect(followedPlayhead(null)).toBeNull();
      expect(followedPlayhead(undefined)).toBeNull();
    });
  });
});

describe('sharedSongIdentity: one song of a PDF with many songs', () => {
  const entry = (pages: string | undefined, extra: Partial<SharedSong> = {}): SharedSong => ({
    title: 'Wave', concertKey: 'c', source: 'pdf', version: 'h', userHeld: true, ...(pages ? { pages } : {}), ...extra,
  });

  it('two songs of one PDF with the same title and no chart id are two songs', () => {
    expect(isSameSharedSong(entry('1-6'), entry('7-12'))).toBe(false);
    expect(isSameSharedSong(entry('7-12'), entry('7-12', { currentPage: 3 }))).toBe(true);
  });

  it('with chart ids they also differ by pages', () => {
    expect(isSameSharedSong(entry('1-6', { chartId: 'nico/wave' }), entry('7-12', { chartId: 'nico/wave' }))).toBe(false);
  });

  it('the page range is appended after the identity a share without pages has, which is unchanged', () => {
    expect(sharedSongIdentity(entry(undefined))).toBe('\u0000Wave\u0000held\u0000h');
    expect(sharedSongIdentity(entry('7-12'))).toBe('\u0000Wave\u0000held\u0000h\u0000p7-12');
    expect(sharedSongIdentity(entry(undefined, { chartId: 'nico/wave' }))).toBe('nico/wave\u0000Wave\u0000held');
    expect(sharedSongIdentity(entry('7-12', { chartId: 'nico/wave' }))).toBe('nico/wave\u0000Wave\u0000held\u0000p7-12');
  });
});

describe('sharedSongEqual: the page range of one song of a PDF with many songs', () => {
  const entry = (extra: Partial<SharedSong> = {}): SharedSong => ({ title: 'Wave', concertKey: 'c', source: 'pdf', version: 'h', ...extra });
  it('tells shares apart by pages, and absent equals absent', () => {
    expect(sharedSongEqual(entry({ pages: '1-6' }), entry({ pages: '7-12' }))).toBe(false);
    expect(sharedSongEqual(entry({ pages: '7-12' }), entry())).toBe(false);
    expect(sharedSongEqual(entry({ pages: '7-12' }), entry({ pages: '7-12' }))).toBe(true);
    expect(sharedSongEqual(entry(), entry())).toBe(true);
  });
});
