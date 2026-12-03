import { describe, it, expect } from 'vitest';
import {
  buildRenditionPatch,
  layoutChoiceOf,
  lyricsChoiceOf,
  withLayoutChoice,
  withLyricsChoice,
  type ChartOptionsFormState,
} from './chartOptionsLogic';
import type { WrapperPreset } from '@/types/catalog';
import { MIN_BPM, MAX_BPM } from './metronomeReducer';

function form(overrides: Partial<ChartOptionsFormState> = {}): ChartOptionsFormState {
  return {
    concertKey: 'c',
    octaveOffset: 0,
    enabledToggles: new Set(),
    choiceValues: {},
    ...overrides,
  };
}

describe('buildRenditionPatch', () => {
  it('builds a plain patch from defaults', () => {
    const patch = buildRenditionPatch(form(), { isMinor: false, choiceDefaults: {} });
    expect(patch.concertKey).toBe('c');
    expect(patch.octaveOffset).toBe(0);
    expect(patch.options).toEqual({});
    expect(patch).not.toHaveProperty('lyricsLanguage');
  });

  it('re-adds the minor mode marker for a minor song (#275)', () => {
    const patch = buildRenditionPatch(form({ concertKey: 'ef' }), { isMinor: true, choiceDefaults: {} });
    expect(patch.concertKey).toBe('efm');
  });

  it('lands enabled toggles in options as true', () => {
    const patch = buildRenditionPatch(
      form({ enabledToggles: new Set(['hideLyrics', 'noIntro']) }),
      { isMinor: false, choiceDefaults: {} },
    );
    expect(patch.options).toEqual({ hideLyrics: true, noIntro: true });
  });

  it('writes an explicit off as false, and an enabled name wins over the same name in explicitOff (#987)', () => {
    const patch = buildRenditionPatch(
      form({
        enabledToggles: new Set(['noManualBreaks']),
        explicitOff: new Set(['hideLyrics', 'noManualBreaks']),
      }),
      { isMinor: false, choiceDefaults: {} },
    );
    expect(patch.options).toEqual({ noManualBreaks: true, hideLyrics: false });
  });

  it('an empty or absent explicitOff adds nothing (#987)', () => {
    expect(buildRenditionPatch(form({ explicitOff: new Set() }), { isMinor: false, choiceDefaults: {} }).options).toEqual({});
    expect(buildRenditionPatch(form(), { isMinor: false, choiceDefaults: {} }).options).toEqual({});
  });

  it('lands choice values in options', () => {
    const patch = buildRenditionPatch(
      form({ choiceValues: { alternateChords: 'billevans' } }),
      { isMinor: false, choiceDefaults: {} },
    );
    expect(patch.options).toEqual({ alternateChords: 'billevans' });
  });

  it('lifts lyricsLanguage to its own rendition field, never into options', () => {
    const patch = buildRenditionPatch(
      form({ choiceValues: { lyricsLanguage: 'portuguese', singerGender: 'female' } }),
      { isMinor: false, choiceDefaults: {} },
    );
    expect(patch.lyricsLanguage).toBe('portuguese');
    expect(patch.options).toEqual({ singerGender: 'female' });
  });

  it('omits lyricsLanguage when empty', () => {
    const patch = buildRenditionPatch(
      form({ choiceValues: { lyricsLanguage: '' } }),
      { isMinor: false, choiceDefaults: {} },
    );
    expect(patch).not.toHaveProperty('lyricsLanguage');
  });

  describe('singerPreset (#265)', () => {
    const PRESETS: WrapperPreset[] = [
      { key: 'c', octave: 0, subtitle: 'Standard Key', isStandard: true },
      {
        key: 'ef',
        octave: -1,
        subtitle: 'Ella Fitzgerald Key',
        singers: ['Ella Fitzgerald'],
        options: { alternateChords: 'billevans' },
      },
    ];

    it('engraves the matched preset label when state matches a singer preset', () => {
      const patch = buildRenditionPatch(
        form({
          concertKey: 'ef',
          octaveOffset: -1,
          choiceValues: { alternateChords: 'billevans' },
        }),
        { isMinor: false, choiceDefaults: {}, presets: PRESETS },
      );
      expect(patch.options).toMatchObject({ singerPreset: 'Ella Fitzgerald Key (E♭ ↓1)' });
    });

    it('engraves a Standard variant whose subtitle differs from the base Standard subtitle', () => {
      const presets: WrapperPreset[] = [
        { key: 'af', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
        {
          key: 'af',
          octave: 0,
          subtitle: 'Standard Key, Bill Evans Chords',
          options: { alternateChords: 'billevans', hideLyrics: true },
          isStandard: true,
        },
      ];
      const patch = buildRenditionPatch(
        form({
          concertKey: 'af',
          enabledToggles: new Set(['hideLyrics']),
          choiceValues: { alternateChords: 'billevans' },
        }),
        { isMinor: false, choiceDefaults: {}, presets },
      );
      expect(patch.options).toMatchObject({
        singerPreset: 'Standard Key, Bill Evans Chords (A♭)',
      });
    });

    it('never engraves the isStandard preset', () => {
      const patch = buildRenditionPatch(form(), { isMinor: false, choiceDefaults: {}, presets: PRESETS });
      expect(patch.options).not.toHaveProperty('singerPreset');
    });

    it('#1054: reads a choice at its default as the default, so the plain Ella label is engraved', () => {
      // Spring Is Here prod shapes; the modal seeds every choice, so the form
      // carries alternateChords at its default 'hlrb'.
      const spring: WrapperPreset[] = [
        { key: 'af', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
        {
          key: 'af', octave: 0, subtitle: 'Standard Key, Bill Evans Chords',
          options: { hideLyrics: true, alternateChords: 'billevans' }, isStandard: true,
        },
        { key: 'ef', octave: 0, subtitle: 'Ella Fitzgerald Key', options: {}, isStandard: false },
        {
          key: 'ef', octave: 0, subtitle: 'Ella Fitzgerald Key, Bill Evans Chords',
          options: { alternateChords: 'billevans' }, isStandard: false,
        },
      ];
      const choiceDefaults = { alternateChords: 'hlrb' };
      const at = (alternateChords: string) =>
        buildRenditionPatch(
          form({ concertKey: 'ef', choiceValues: { alternateChords } }),
          { isMinor: false, presets: spring, choiceDefaults },
        ).options as Record<string, unknown>;
      expect(at('hlrb').singerPreset).toBe('Ella Fitzgerald Key (E♭)');
      expect(at('billevans').singerPreset).toBe('Ella Fitzgerald Key, Bill Evans Chords (E♭)');
    });

    it('drops a stale hydrated singerPreset when the state no longer matches', () => {
      // A setlist item saved while the Ella preset matched, reopened after the
      // user moved the key away — the hydrated label must not be carried over.
      const patch = buildRenditionPatch(
        form({
          concertKey: 'g',
          choiceValues: { singerPreset: 'Ella Fitzgerald Key (E♭ ↓1)' },
        }),
        { isMinor: false, choiceDefaults: {}, presets: PRESETS },
      );
      expect(patch.options).not.toHaveProperty('singerPreset');
    });
  });
});

describe('buildRenditionPatch — tempo (features plan 2026-09-25)', () => {
  it('carries tempoBpm when the tempo row has committed a value', () => {
    const patch = buildRenditionPatch(form({ tempoBpm: 140 }), { isMinor: false, choiceDefaults: {} });
    expect(patch.tempoBpm).toBe(140);
  });

  it('omits tempoBpm when the tempo row has not committed (undefined)', () => {
    const patch = buildRenditionPatch(form(), { isMinor: false, choiceDefaults: {} });
    expect(patch).not.toHaveProperty('tempoBpm');
  });

  it('clamps and rounds to the metronome range', () => {
    expect(buildRenditionPatch(form({ tempoBpm: 999 }), { isMinor: false, choiceDefaults: {} }).tempoBpm).toBe(MAX_BPM);
    expect(buildRenditionPatch(form({ tempoBpm: 5 }), { isMinor: false, choiceDefaults: {} }).tempoBpm).toBe(MIN_BPM);
    expect(buildRenditionPatch(form({ tempoBpm: 132.6 }), { isMinor: false, choiceDefaults: {} }).tempoBpm).toBe(133);
  });

  it('keeps tempo out of the options map', () => {
    const patch = buildRenditionPatch(
      form({ tempoBpm: 140, enabledToggles: new Set(['hideLyrics']) }),
      { isMinor: false, choiceDefaults: {} },
    );
    expect(patch.options).toEqual({ hideLyrics: true });
  });
});

describe('layout and lyrics choices (#987)', () => {
  const empty = { enabledToggles: new Set<string>(), explicitOff: new Set<string>() };
  const sorted = (s: Set<string>) => [...s].sort();

  it('layout Spacious puts all three names in explicitOff and none in enabledToggles', () => {
    const out = withLayoutChoice(empty, 'spacious');
    expect(sorted(out.enabledToggles)).toEqual([]);
    expect(sorted(out.explicitOff)).toEqual(['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks']);
    expect(layoutChoiceOf(out)).toBe('spacious');
  });

  it('layout Compact enables two names and writes noSectionBreaks off', () => {
    const out = withLayoutChoice(empty, 'compact');
    expect(sorted(out.enabledToggles)).toEqual(['noManualBreaks', 'noManualPageBreaks']);
    expect(sorted(out.explicitOff)).toEqual(['noSectionBreaks']);
    expect(layoutChoiceOf(out)).toBe('compact');
  });

  it('layout Extra compact enables all three and writes none off', () => {
    const out = withLayoutChoice(empty, 'extraCompact');
    expect(sorted(out.enabledToggles)).toEqual(['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks']);
    expect(sorted(out.explicitOff)).toEqual([]);
    expect(layoutChoiceOf(out)).toBe('extraCompact');
  });

  it('layout default removes the three names from both sets and keeps other names', () => {
    const start = withLayoutChoice(
      { enabledToggles: new Set(['noIntro']), explicitOff: new Set(['hideLyrics']) },
      'compact',
    );
    const out = withLayoutChoice(start, 'default');
    expect(sorted(out.enabledToggles)).toEqual(['noIntro']);
    expect(sorted(out.explicitOff)).toEqual(['hideLyrics']);
    expect(layoutChoiceOf(out)).toBe('default');
  });

  it('a layout change moves a name between the sets and does not mutate the input', () => {
    const start = withLayoutChoice(empty, 'extraCompact');
    const before = sorted(start.enabledToggles);
    const out = withLayoutChoice(start, 'compact');
    expect(sorted(out.enabledToggles)).toEqual(['noManualBreaks', 'noManualPageBreaks']);
    expect(sorted(out.explicitOff)).toEqual(['noSectionBreaks']);
    expect(sorted(start.enabledToggles)).toEqual(before);
  });

  it('layoutChoiceOf is default only when none of the three names is in either set', () => {
    expect(layoutChoiceOf(empty)).toBe('default');
    expect(layoutChoiceOf({ enabledToggles: new Set(['hideLyrics']), explicitOff: new Set(['noIntro']) })).toBe('default');
  });

  it('layoutChoiceOf reads a phase 2 Compact (two true names, no noSectionBreaks) as an explicit Compact', () => {
    expect(
      layoutChoiceOf({
        enabledToggles: new Set(['noManualBreaks', 'noManualPageBreaks']),
        explicitOff: new Set(),
      }),
    ).toBe('compact');
  });

  it('layoutChoiceOf reads a lone false name as an explicit Spacious', () => {
    expect(layoutChoiceOf({ enabledToggles: new Set(), explicitOff: new Set(['noSectionBreaks']) })).toBe('spacious');
  });

  it('lyrics show, hide and default invert through lyricsChoiceOf', () => {
    const show = withLyricsChoice(empty, 'show');
    expect(sorted(show.enabledToggles)).toEqual([]);
    expect(sorted(show.explicitOff)).toEqual(['hideLyrics']);
    expect(lyricsChoiceOf(show)).toBe('show');

    const hide = withLyricsChoice(show, 'hide');
    expect(sorted(hide.enabledToggles)).toEqual(['hideLyrics']);
    expect(sorted(hide.explicitOff)).toEqual([]);
    expect(lyricsChoiceOf(hide)).toBe('hide');

    const def = withLyricsChoice(hide, 'default');
    expect(sorted(def.enabledToggles)).toEqual([]);
    expect(sorted(def.explicitOff)).toEqual([]);
    expect(lyricsChoiceOf(def)).toBe('default');
  });

  it('lyricsChoiceOf lets an enabled name win over an explicit off', () => {
    expect(
      lyricsChoiceOf({ enabledToggles: new Set(['hideLyrics']), explicitOff: new Set(['hideLyrics']) }),
    ).toBe('hide');
  });

  it('a layout choice and a lyrics choice leave each other alone', () => {
    const out = withLyricsChoice(withLayoutChoice(empty, 'compact'), 'hide');
    expect(layoutChoiceOf(out)).toBe('compact');
    expect(lyricsChoiceOf(out)).toBe('hide');
  });

  describe('a No Lyrics preset is stamped only by an explicit Hide on the chart (Review Focus 5)', () => {
    const INSTRUMENTAL: WrapperPreset = {
      key: 'c', octave: 0, subtitle: 'Instrumental', options: { hideLyrics: true },
    };
    const PLAIN: WrapperPreset = { key: 'c', octave: 0, subtitle: 'Plain Key', options: {} };
    const presets = [INSTRUMENTAL, PLAIN];
    const stamp = (f: Partial<ChartOptionsFormState>) =>
      (buildRenditionPatch(form(f), { isMinor: false, choiceDefaults: {}, presets }).options as Record<string, unknown>).singerPreset;

    it('hideLyrics in neither set never stamps the No Lyrics preset', () => {
      expect(stamp({})).toBe('Plain Key (C)');
      expect(stamp({ explicitOff: new Set() })).toBe('Plain Key (C)');
    });

    it('an explicit Show never stamps it', () => {
      expect(stamp({ explicitOff: new Set(['hideLyrics']) })).toBe('Plain Key (C)');
    });

    it('an explicit Hide does', () => {
      expect(stamp({ enabledToggles: new Set(['hideLyrics']) })).toBe('Instrumental (C)');
    });

    it('with a twin at the same key and octave, hideLyrics in neither set stamps no preset naming No Lyrics', () => {
      const twins: WrapperPreset[] = [
        { key: 'c', octave: 0, subtitle: 'Ella Key', options: { hideLyrics: true } },
        { key: 'c', octave: 0, subtitle: 'Ella Key', options: {} },
      ];
      const options = buildRenditionPatch(form(), { isMinor: false, choiceDefaults: {}, presets: twins }).options as Record<string, unknown>;
      expect(String(options.singerPreset ?? '')).not.toMatch(/No Lyrics/);
    });
  });
});
