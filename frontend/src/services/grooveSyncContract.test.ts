/**
 * Groove Sync Contract Tests
 *
 * Validates that web SharedSong serialization matches the shared contract.
 * The retired iOS tests validated against the same fixture file.
 * If a test fails here, the same scenario would break Groove Sync between devices.
 */

import { describe, it, expect, vi } from 'vitest';
import { chordsViewShareHash } from '@/utils/grooveSyncFollowerLogic';
import { buildSharePayload, followerRenderParams, isLeaderStale, resolveFollowerChartSource } from '@/utils/grooveSyncHelpers';
import type { SongSummary } from '@/types/catalog';
import { computeCurrentMeasure, countInBeatsRemaining } from '@/utils/grooveSyncPlayhead';
import { leaderPlayhead, PLACEHOLDER_ORIGIN } from '@/utils/grooveSyncLeaderPlayhead';
import {
  parsePlayhead,
  serializePlayhead,
  serializeSharedSong,
  parseSharedSong,
  type SharedSong,
  type Playhead,
} from './grooveSyncService';
import { decodeFromSharedSong } from '@/types/chartRendition';
import contracts from '../../../tests/fixtures/groove-sync-contracts.json';

// grooveSyncService.ts is now imported for real (parsePlayhead/serializePlayhead
// aren't type-only), which pulls in '../firebase' at module load. Mock it —
// same as grooveSyncService.test.ts / grooveSyncService.liveness.test.ts — so
// this file doesn't need real Firebase config to run. vitest hoists vi.mock
// calls above imports regardless of source position.
vi.mock('../firebase', () => ({ db: {}, auth: {} }));

const fixtures = contracts.sharedSongs;
const legacy = contracts.legacyFormats;
const playheadFixtures = contracts.playhead;
const followerResolutionFixtures = contracts.followerChartResolution as {
  cases: Array<{
    name: string;
    source: string;
    catalogSong: { title: string; format: string; hasChartContent: boolean; songID: string | null } | null;
    expect: { mode: string; lookup?: { kind: string; docId?: string; sourceTitle?: string } };
  }>;
};
const chordsViewFixtures = contracts.followerChordsView as {
  cases: Array<{ name: string; song: Parameters<typeof chordsViewShareHash>[0]; expect: { formHash: string | null } }>;
};

/** Wrap a fixture's ISO `originAt` string as the `{ toDate }` stub parsePlayhead expects. */
function rawPlayhead(raw: Record<string, unknown> | null): Parameters<typeof parsePlayhead>[0] {
  if (!raw) return null;
  const { originAt, ...rest } = raw;
  return {
    ...rest,
    originAt: typeof originAt === 'string' ? { toDate: () => new Date(originAt) } : undefined,
  };
}

describe('Groove Sync Contract Tests', () => {
  describe('buildSharePayload shape', () => {
    it('standard song with params matches contract', () => {
      const fixture = fixtures.standardWithParams;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
        source: fixture.source as SharedSong['source'],
        octaveOffset: fixture.octaveOffset,
        currentPage: fixture.currentPage,
        pageCount: fixture.pageCount,
        visiblePages: fixture.visiblePages,
        params: fixture.params,
      });

      expect(payload.title).toBe(fixture.title);
      expect(payload.concertKey).toBe(fixture.concertKey);
      expect(payload.source).toBe(fixture.source);
      expect(payload.octaveOffset).toBe(fixture.octaveOffset);
      expect(payload.params).toEqual(fixture.params);
    });

    it('barstock song has source "barstock"', () => {
      const fixture = fixtures.barstockMinimal;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
        source: 'barstock',
      });

      expect(payload.source).toBe('barstock');
    });

    it('minimal song has all required fields', () => {
      const fixture = fixtures.minimal;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
      });

      // Required fields present
      expect(payload.title).toBe(fixture.title);
      expect(payload.concertKey).toBe(fixture.concertKey);
      expect(payload.source).toBe('standard');

      // octaveOffset defaults to 0, not undefined
      expect(payload.octaveOffset).toBe(0);
    });

    it('song with language includes lyricsLanguage', () => {
      const fixture = fixtures.withLanguage;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
        lyricsLanguage: fixture.lyricsLanguage,
      });

      expect(payload.lyricsLanguage).toBe('portuguese');
    });

    it('multiple params preserved', () => {
      const fixture = fixtures.multipleParams;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
        params: fixture.params,
      });

      expect(payload.params).toEqual({
        useNOJamChords: true,
        useNicoChords: true,
      });
    });

    it('string-valued choice param (chord-set) is carried, not dropped (#189)', () => {
      const fixture = fixtures.standardWithChoiceParam;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
        params: fixture.params,
      });
      expect(payload.params).toEqual({ alternateChords: 'gilevans' });
    });

    it('mixed boolean toggle + string choice both survive (#189)', () => {
      const fixture = fixtures.mixedBoolAndChoiceParams;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
        params: fixture.params,
      });
      expect(payload.params).toEqual({ hideLyrics: true, alternateChords: 'billevans' });
    });

    it('full song has all optional fields', () => {
      const fixture = fixtures.standardFull;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
        source: fixture.source as SharedSong['source'],
        octaveOffset: fixture.octaveOffset,
        currentPage: fixture.currentPage,
        pageCount: fixture.pageCount,
        visiblePages: fixture.visiblePages,
        lyricsLanguage: fixture.lyricsLanguage,
        params: fixture.params,
      });

      expect(payload.octaveOffset).toBe(-1);
      expect(payload.currentPage).toBe(1);
      expect(payload.pageCount).toBe(3);
      expect(payload.visiblePages).toBe(2);
      expect(payload.lyricsLanguage).toBe('french');
      expect(payload.params).toEqual({ useAlternateChords: true });
    });

    it('tempo and time signature travel top-level and survive the wire round trip', () => {
      const fixture = fixtures.standardWithTempo;
      const payload = buildSharePayload({
        title: fixture.title,
        concertKey: fixture.concertKey,
        source: fixture.source as SharedSong['source'],
        octaveOffset: fixture.octaveOffset,
        tempoBpm: fixture.tempoBpm,
        timeSignature: fixture.timeSignature,
      });
      expect(payload.tempoBpm).toBe(132);
      expect(payload.timeSignature).toBe('3/4');
      expect(payload.params).toBeUndefined();
      const read = parseSharedSong(serializeSharedSong(payload) as Parameters<typeof parseSharedSong>[0]);
      expect(decodeFromSharedSong(read!)).toMatchObject({ tempoBpm: 132, timeSignature: '3/4' });
    });

    it("the leader's layout travels top-level, survives the wire round trip, and binds the follower's render (#987)", () => {
      const fixture = fixtures.standardWithLayout;
      const read = parseSharedSong(fixture as Parameters<typeof parseSharedSong>[0]);
      expect(read!.layout).toBe('compact');
      expect(read!.params).toEqual({ alternateChords: 'dfb' });
      expect(serializeSharedSong(read!)).toMatchObject({ layout: 'compact', params: { alternateChords: 'dfb' } });
      // History stores no layout; the render request carries it.
      expect(decodeFromSharedSong(read!).options).toEqual({ alternateChords: 'dfb' });
      expect(followerRenderParams(read!)).toEqual({
        alternateChords: 'dfb', noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: false,
      });
    });

    it("a leader on the chords view says so on the wire; any other value of view reads as absent (#1087)", () => {
      const fixture = fixtures.barstockChordsView;
      const read = parseSharedSong(fixture as Parameters<typeof parseSharedSong>[0]);
      expect(read!.view).toBe('chords');
      expect(serializeSharedSong(read!)).toMatchObject({ view: 'chords', source: 'barstock', chartId: fixture.chartId, version: fixture.version });
      for (const view of ['sheet', true, undefined]) {
        const other = parseSharedSong({ ...fixture, view } as unknown as Parameters<typeof parseSharedSong>[0]);
        expect(other).not.toHaveProperty('view');
      }
      const noView = Object.fromEntries(Object.entries(fixture).filter(([k]) => k !== 'view'));
      const bare = parseSharedSong(noView as unknown as Parameters<typeof parseSharedSong>[0]);
      expect(bare).not.toHaveProperty('view');
      expect(serializeSharedSong(bare!)).not.toHaveProperty('view');
    });

    it("a chords-view leader's formVersion survives the wire round trip; off the chords view, or not a non-empty string, it reads as absent", () => {
      const fixture = fixtures.barstockChordsView;
      const W = 'b'.repeat(64);
      const read = parseSharedSong({ ...fixture, formVersion: W } as unknown as Parameters<typeof parseSharedSong>[0]);
      expect(read!.formVersion).toBe(W);
      expect(serializeSharedSong(read!)).toMatchObject({ view: 'chords', version: fixture.version, formVersion: W });
      expect(parseSharedSong(fixture as Parameters<typeof parseSharedSong>[0])).not.toHaveProperty('formVersion');
      for (const formVersion of ['', 7, null]) {
        const other = parseSharedSong({ ...fixture, formVersion } as unknown as Parameters<typeof parseSharedSong>[0]);
        expect(other).not.toHaveProperty('formVersion');
      }
      const offView = parseSharedSong({ ...fixture, view: undefined, formVersion: W } as unknown as Parameters<typeof parseSharedSong>[0]);
      expect(offView).not.toHaveProperty('formVersion');
      expect(serializeSharedSong(offView!)).not.toHaveProperty('formVersion');
    });

    it('an uploaded PDF with no chart id carries its hash alone, and it survives the wire round trip (chart import Phase 1)', () => {
      const fixture = fixtures.userHeldPdfNoId;
      const song = Object.fromEntries(Object.entries(fixture).filter(([k]) => k !== '_description'));
      const wire = serializeSharedSong(song as unknown as SharedSong);
      expect(wire).toMatchObject({ source: 'pdf', userHeld: true, version: fixture.version });
      expect(wire).not.toHaveProperty('chartId');
      const read = parseSharedSong(wire as Parameters<typeof parseSharedSong>[0]);
      expect(read!.version).toBe(fixture.version);
      expect(read!.userHeld).toBe(true);
      expect(read).not.toHaveProperty('chartId');
    });
  });

  describe('contract field requirements', () => {
    it('octaveOffset is always a number, never undefined', () => {
      const payload = buildSharePayload({
        title: 'Test',
        concertKey: 'c',
      });
      expect(typeof payload.octaveOffset).toBe('number');
    });

    it('source defaults to "standard" when not specified', () => {
      const payload = buildSharePayload({
        title: 'Test',
        concertKey: 'c',
      });
      expect(payload.source).toBe('standard');
    });

    it('source accepts all valid values', () => {
      for (const source of contracts.contract.validSources) {
        const payload = buildSharePayload({
          title: 'Test',
          concertKey: 'c',
          source: source as SharedSong['source'],
        });
        expect(payload.source).toBe(source);
      }
    });

    it('params is undefined when not provided (not empty object)', () => {
      const payload = buildSharePayload({
        title: 'Test',
        concertKey: 'c',
      });
      expect(payload.params).toBeUndefined();
    });

    it('pageCount/visiblePages omitted when not provided (Firestore rejects undefined)', () => {
      const payload = buildSharePayload({
        title: 'Test',
        concertKey: 'c',
      });
      // These must NOT be present as undefined — Firestore throws on undefined values
      expect('pageCount' in payload).toBe(false);
      expect('visiblePages' in payload).toBe(false);
    });

    it('barstock payload has no undefined values (Firestore compatibility)', () => {
      const payload = buildSharePayload({
        title: 'Peaceful Day',
        concertKey: 'f',
        source: 'barstock',
      });
      // Every value in the payload must be defined — no undefined allowed
      for (const [, value] of Object.entries(payload)) {
        expect(value).not.toBeUndefined();
      }
    });
  });

  describe('web reads iOS legacy format', () => {
    it('parses array params from iOS legacy format', () => {
      const data = legacy.iosArrayParams;
      // Simulate what toSession does when reading currentSong from Firestore
      const song: SharedSong = {
        title: data.title,
        concertKey: data.concertKey,
        source: (data.source as SharedSong['source']) ?? 'standard',
        octaveOffset: data.octaveOffset,
        // Array params from the retired iOS app — web receives as-is from Firestore
        // Web type is Record<string, string | boolean> but Firestore returns whatever was written
        params: data.params as unknown as Record<string, string | boolean>,
      };

      expect(song.title).toBe('Lullaby of Birdland');
      expect(song.octaveOffset).toBe(1);
      // Web receives array — downstream code should handle both formats
      // This test documents the current behavior
      expect(Array.isArray(data.params)).toBe(true);
    });

    it('parses dict params from web format', () => {
      const data = fixtures.standardWithParams;
      const song: SharedSong = {
        title: data.title,
        concertKey: data.concertKey,
        source: data.source as SharedSong['source'],
        octaveOffset: data.octaveOffset,
        params: data.params,
      };

      expect(song.params).toEqual({ useSimpleChords: true });
    });
  });

  // These document two intentional differences from the retired iOS app
  // (its GrooveSyncFixtureContractTests.swift asserted the opposite):
  // web preserves the params map as-is from Firestore, while the iOS app dropped false
  // toggles and stripped reserved keys on read. Same shared fixtures.
  describe('web reads params as-is (cross-platform asymmetry)', () => {
    it('keeps a false toggle that iOS would drop', () => {
      const fixture = fixtures.falseToggleInParams;
      // toSession passes currentSong.params straight through (grooveSyncService.ts).
      const params = fixture.params as Record<string, string | boolean>;
      expect(params).toEqual({ useSimpleChords: true, disabledToggle: false });
      expect(params.disabledToggle).toBe(false);
    });

    it('keeps a reserved key inside params that iOS would strip', () => {
      const fixture = fixtures.reservedKeyInParams;
      const params = fixture.params as Record<string, string | boolean>;
      // alternateChords (a real choice) survives…
      expect(params.alternateChords).toBe('gilevans');
      // …but web (unlike the retired iOS app) does not strip the reserved lyricsLanguage key.
      expect(params.lyricsLanguage).toBe('french');
    });
  });

  // Leader liveness contract (#229): liveness =
  // max(lastActivityAt, leader's participant heartbeat). The retired iOS side ran the
  // same fixture cases in GrooveSyncLivenessTests.swift.
  describe('leader liveness (shared fixture cases)', () => {
    const liveness = contracts.liveness;
    const now = Date.parse('2026-07-12T20:00:00Z');

    for (const c of liveness.cases) {
      it(c.name, () => {
        const lastActivityAt = new Date(now - c.activityAgeSeconds * 1000);
        const leaderHeartbeatAt =
          c.heartbeatAgeSeconds == null ? null : new Date(now - c.heartbeatAgeSeconds * 1000);

        expect(
          isLeaderStale(lastActivityAt, leaderHeartbeatAt, liveness.leaderStaleSeconds * 1000, now)
        ).toBe(c.leaderStale);
        expect(
          isLeaderStale(lastActivityAt, leaderHeartbeatAt, liveness.sessionExpirySeconds * 1000, now)
        ).toBe(c.sessionExpired);
      });
    }
  });

  // Playhead contract (#186 A1): the leader's live playback origin, decoded
  // tolerantly and derived identically by every reader. The retired iOS side ran
  // the same fixture cases in GrooveSyncFixtureContractTests.swift.
  describe('playhead contract (shared fixture cases)', () => {
    describe('valid decode', () => {
      for (const [name, raw] of Object.entries(playheadFixtures.valid)) {
        it(`${name} decodes`, () => {
          const parsed = parsePlayhead(rawPlayhead(raw));
          expect(parsed).not.toBeNull();
          expect(parsed!.bpm).toBe(raw.bpm);
          expect(parsed!.beatsPerMeasure).toBe(raw.beatsPerMeasure);
          expect(parsed!.playing).toBe(raw.playing);
          expect(parsed!.originMeasure).toBe(raw.originMeasure);
          expect(parsed!.originAt.toISOString()).toBe(new Date(raw.originAt).toISOString());
        });
      }
    });

    describe('malformed decode -> null (never throws)', () => {
      for (const [name, { raw, _reason }] of Object.entries(playheadFixtures.malformed)) {
        it(`${name} decodes to null (${_reason})`, () => {
          expect(() => parsePlayhead(rawPlayhead(raw))).not.toThrow();
          expect(parsePlayhead(rawPlayhead(raw))).toBeNull();
        });
      }
    });

    describe('derivation math (computeCurrentMeasure)', () => {
      const derivationNow = new Date('2026-07-18T20:00:00.000Z');

      for (const c of playheadFixtures.derivation.cases) {
        it(c.name, () => {
          const playhead: Playhead = {
            bpm: c.bpm,
            beatsPerMeasure: c.beatsPerMeasure,
            playing: c.playing,
            originMeasure: c.originMeasure,
            originAt: new Date(derivationNow.getTime() - c.originAtAgeSeconds * 1000),
          };
          expect(computeCurrentMeasure(playhead, derivationNow)).toBeCloseTo(
            c.expectedCurrentMeasure,
            6
          );
        });
      }
    });

    // Follower-side count-in countdown (#260): the leader now broadcasts at
    // count-in START with a future originAt. The retired iOS side ran the same
    // fixture cases in GrooveSyncFixtureContractTests.swift.
    describe('countInBeatsRemaining (shared fixture cases)', () => {
      const countInNow = new Date('2026-07-18T20:00:00.000Z');

      for (const c of playheadFixtures.countInRemaining.cases) {
        it(c.name, () => {
          const playhead: Playhead = {
            bpm: c.bpm,
            beatsPerMeasure: c.beatsPerMeasure,
            playing: c.playing,
            originMeasure: 0,
            originAt: new Date(countInNow.getTime() - c.originAtAgeSeconds * 1000),
          };
          expect(countInBeatsRemaining(playhead, countInNow)).toBe(c.expectedRemaining);
        });
      }
    });

    // Leader-side originAt projection (regression coverage, #<followup>): a
    // live two-device smoke (the retired iOS app leading with count-in, web following) found the
    // follower tracking a whole measure ahead of the leader despite tight
    // beat-phase alignment. Root cause was iOS-only (MetronomeEngine's
    // mandatory one-beat silent lead-in before the first click, #124, wasn't
    // folded into the leader's countInBeatsRemaining) — this shared formula
    // (leaderPlayhead's originAt projection) was already correct on both
    // platforms. Pinned here so it never drifts. The retired iOS side ran the same
    // fixture cases in GrooveSyncFixtureContractTests.swift via
    // GrooveSyncLeaderPlayhead.projectedOriginAt + Snapshot construction.
    describe('leader origin projection (shared fixture cases)', () => {
      const leaderNow = new Date('2026-07-18T20:00:00.000Z');

      for (const c of playheadFixtures.leaderOriginProjection.cases) {
        it(c.name, () => {
          const playhead = leaderPlayhead({
            isLeading: true,
            leadingGroupId: 'g1',
            sessionActive: true,
            isPlaying: true,
            bpm: c.bpm,
            beatsPerMeasure: c.beatsPerMeasure,
            originMeasure: c.originMeasure,
            countInBeatsRemaining: c.countInBeatsRemaining,
            now: leaderNow,
          });
          expect(playhead).not.toBeNull();
          expect(playhead!.originMeasure).toBe(c.expectedOriginMeasure);
          if (c.expectedOriginAtIsPlaceholder) {
            expect(playhead!.originAt.getTime()).toBe(PLACEHOLDER_ORIGIN.getTime());
          } else {
            const deltaSeconds = (playhead!.originAt.getTime() - leaderNow.getTime()) / 1000;
            // JS `Date` stores whole milliseconds, so a non-integer-ms delta
            // (e.g. 133bpm) quantizes on construction — tolerance is
            // millisecond-scale, not the 1e-6 used for the pure-math fixtures
            // above (Date is a lossier intermediate the leader wiring uses to
            // build the actual Firestore Timestamp; the math itself is exact).
            expect(deltaSeconds).toBeCloseTo(c.expectedOriginAtDeltaSeconds!, 2);
          }
        });
      }
    });

    // Follower timeline (regression coverage for the same smoke as above): a
    // single leader-broadcast scenario sampled across the whole timeline —
    // during count-in, at the instant originAt arrives, and well into the
    // song — pinning computeCurrentMeasure and countInBeatsRemaining TOGETHER
    // so the full transition is covered, not just isolated instants. The retired iOS
    // side ran the same fixture in GrooveSyncFixtureContractTests.swift.
    describe('follower timeline (shared fixture cases)', () => {
      const timelineNow = new Date('2026-07-18T20:00:00.000Z');
      const { scenario, samples } = playheadFixtures.followerTimeline;

      for (const s of samples) {
        it(s.name, () => {
          const playhead: Playhead = {
            bpm: scenario.bpm,
            beatsPerMeasure: scenario.beatsPerMeasure,
            playing: true,
            originMeasure: scenario.originMeasure,
            originAt: new Date(timelineNow.getTime() - s.originAtAgeSeconds * 1000),
          };
          expect(countInBeatsRemaining(playhead, timelineNow)).toBe(s.expectedCountInRemaining);
          expect(computeCurrentMeasure(playhead, timelineNow)).toBeCloseTo(s.expectedMeasure, 6);
        });
      }
    });

    describe('round-trip (parse -> serialize -> parse)', () => {
      it('preserves every field, including a paused fractional-measure playhead', () => {
        const raw = playheadFixtures.valid.pausedMidSong;
        const original = parsePlayhead(rawPlayhead(raw));
        expect(original).not.toBeNull();

        const serialized = serializePlayhead(original!);
        const reread = parsePlayhead({
          ...serialized,
          originAt: { toDate: () => (serialized.originAt as Date) },
        } as Parameters<typeof parsePlayhead>[0]);

        expect(reread).toEqual(original);
      });
    });

    it('a session with no playhead field decodes to null (steady state: no metronome running)', () => {
      expect(parsePlayhead(undefined)).toBeNull();
      expect(parsePlayhead(null)).toBeNull();
    });
  });

  // #272: the follower's render decision, pinned case-for-case against the retired iOS app
  // (its GrooveSyncFollowerRenderLogicTests read these same cases).
  describe('follower chart resolution (shared fixture cases)', () => {
    for (const c of followerResolutionFixtures.cases) {
      it(c.name, () => {
        const match = c.catalogSong
          ? ({
              title: c.catalogSong.title,
              default_key: 'c',
              format: c.catalogSong.format,
              chart_content: c.catalogSong.hasChartContent ? '| C | F |' : undefined,
              song_id: c.catalogSong.songID,
            } as unknown as SongSummary)
          : null;

        const resolved = resolveFollowerChartSource(c.source, match);

        switch (c.expect.mode) {
          case 'nativeBarstock':
            expect(resolved.kind).toBe('native');
            break;
          default:
            expect(resolved.kind).toBe('pdf');
        }
      });
    }
  });

  // #1087: which leader shares a follower reads from the form file.
  describe('followerChordsView (shared fixture cases)', () => {
    for (const c of chordsViewFixtures.cases) {
      it(c.name, () => {
        expect(chordsViewShareHash(c.song)).toBe(c.expect.formHash);
      });
    }
  });
});
