import { describe, it, expect } from 'vitest';
import {
  presetChipLabel,
  presetChipLabels,
  isPresetCurrent,
  applyPreset,
  currentPresetLabel,
  bestPresetIndex,
} from './presetsLogic';
import type { WrapperPreset } from '@/types/catalog';
import { buildRenditionPatch } from './chartOptionsLogic';
import { mergeRenderParams } from '@/utils/chartLayout';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';

const STANDARD: WrapperPreset = {
  key: 'c',
  octave: 0,
  subtitle: 'Standard Key',
  options: {},
  isStandard: true,
};

const ELLA: WrapperPreset = {
  key: 'ef',
  octave: -1,
  subtitle: 'Ella Fitzgerald Key',
  singers: ['Ella Fitzgerald'],
  options: { singerGender: 'female' },
};

const BILL: WrapperPreset = {
  key: 'g',
  octave: 0,
  subtitle: 'Bill Evans Voicing',
  options: { alternateChords: 'billevans' },
};

describe('presetChipLabel', () => {
  it('renders subtitle + key for octave 0', () => {
    expect(presetChipLabel(STANDARD)).toBe('Standard Key (C)');
  });

  it('renders down-octave arrow + count', () => {
    expect(presetChipLabel(ELLA)).toBe('Ella Fitzgerald Key (E♭ ↓1)');
  });

  it('renders up-octave arrow + count', () => {
    const p: WrapperPreset = { ...STANDARD, key: 'd', octave: 2, subtitle: 'Tenor Key' };
    expect(presetChipLabel(p)).toBe('Tenor Key (D ↑2)');
  });
});

describe('presetChipLabels', () => {
  // Prod shapes read 2026-11-12 from /api/v2/catalog.
  it('adds ", No Lyrics" to the hideLyrics twin of an identical label (Bernie\'s Tune)', () => {
    const presets: WrapperPreset[] = [
      { key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
      { key: 'dm', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
    ];
    expect(presetChipLabels(presets)).toEqual(['Standard Key, No Lyrics (Dm)', 'Standard Key (Dm)']);
  });

  it('only renames the colliding pair (Well You Needn\'t)', () => {
    const presets: WrapperPreset[] = [
      { key: 'c', octave: 0, subtitle: 'Judy Niemack Key', options: {}, isStandard: false },
      { key: 'f', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
      { key: 'f', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
    ];
    expect(presetChipLabels(presets)).toEqual([
      'Judy Niemack Key (C)',
      'Standard Key, No Lyrics (F)',
      'Standard Key (F)',
    ]);
  });

  it('keeps the octave arrow after the key when inserting', () => {
    const presets: WrapperPreset[] = [
      { key: 'd', octave: -1, subtitle: 'Tenor Key', options: { hideLyrics: true } },
      { key: 'd', octave: -1, subtitle: 'Tenor Key', options: {} },
    ];
    expect(presetChipLabels(presets)).toEqual(['Tenor Key, No Lyrics (D ↓1)', 'Tenor Key (D ↓1)']);
  });

  it('leaves unique labels unchanged even when the preset has hideLyrics (Spring Is Here)', () => {
    const presets: WrapperPreset[] = [
      { key: 'af', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
      {
        key: 'af',
        octave: 0,
        subtitle: 'Standard Key, Bill Evans Chords',
        options: { alternateChords: 'billevans', hideLyrics: true },
        isStandard: true,
      },
      { key: 'ef', octave: 0, subtitle: 'Ella Fitzgerald Key', options: {}, isStandard: false },
      {
        key: 'ef',
        octave: 0,
        subtitle: 'Ella Fitzgerald Key, Bill Evans Chords',
        options: { alternateChords: 'billevans' },
        isStandard: false,
      },
    ];
    expect(presetChipLabels(presets)).toEqual(presets.map(presetChipLabel));
    expect(presetChipLabels(presets)[1]).toBe('Standard Key, Bill Evans Chords (A♭)');
  });

  it('returns [] for an empty list', () => {
    expect(presetChipLabels([])).toEqual([]);
  });

  it('leaves colliding presets alone when hideLyrics does not differ', () => {
    const a: WrapperPreset = { key: 'c', octave: 0, subtitle: 'Standard Key', options: {} };
    const b: WrapperPreset = { key: 'c', octave: 0, subtitle: 'Standard Key', options: { x: 'y' } };
    expect(presetChipLabels([a, b])).toEqual(['Standard Key (C)', 'Standard Key (C)']);
    const c: WrapperPreset = { ...a, options: { hideLyrics: true } };
    const d: WrapperPreset = { ...b, options: { hideLyrics: true } };
    expect(presetChipLabels([c, d])).toEqual(['Standard Key (C)', 'Standard Key (C)']);
  });

  it('does not change presetChipLabel (the engraved subtitle never gains "No Lyrics")', () => {
    const p: WrapperPreset = { key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true } };
    expect(presetChipLabel(p)).toBe('Standard Key (Dm)');
  });
});

describe('isPresetCurrent', () => {
  it('matches when key, octave, and options all match', () => {
    expect(
      isPresetCurrent(STANDARD, {
        concertKey: 'c',
        octaveOffset: 0,
        enabledToggles: new Set(),
        choiceValues: {},
      }),
    ).toBe(true);
  });

  it('does not match when key differs', () => {
    expect(
      isPresetCurrent(STANDARD, {
        concertKey: 'g',
        octaveOffset: 0,
        enabledToggles: new Set(),
        choiceValues: {},
      }),
    ).toBe(false);
  });

  it('does not match when octave differs', () => {
    expect(
      isPresetCurrent(ELLA, {
        concertKey: 'ef',
        octaveOffset: 0,
        enabledToggles: new Set(),
        choiceValues: { singerGender: 'female' },
      }),
    ).toBe(false);
  });

  it('matches with required choice value present', () => {
    expect(
      isPresetCurrent(ELLA, {
        concertKey: 'ef',
        octaveOffset: -1,
        enabledToggles: new Set(),
        choiceValues: { singerGender: 'female' },
      }),
    ).toBe(true);
  });

  it('does not match when a required choice value differs', () => {
    expect(
      isPresetCurrent(ELLA, {
        concertKey: 'ef',
        octaveOffset: -1,
        enabledToggles: new Set(),
        choiceValues: { singerGender: 'male' },
      }),
    ).toBe(false);
  });

  it('ignores extra current options not in the preset', () => {
    // User has hideLyrics enabled on top of an Ella match — still matches.
    expect(
      isPresetCurrent(ELLA, {
        concertKey: 'ef',
        octaveOffset: -1,
        enabledToggles: new Set(['hideLyrics']),
        choiceValues: { singerGender: 'female', alternateChords: 'halleonard' },
      }),
    ).toBe(true);
  });

  it('matches case-insensitively on concert key', () => {
    expect(
      isPresetCurrent(STANDARD, {
        concertKey: 'C',
        octaveOffset: 0,
        enabledToggles: new Set(),
        choiceValues: {},
      }),
    ).toBe(true);
  });

  it('matches mode-insensitively — minor preset key vs bare pitch letter', () => {
    // Nature Boy 4/4: default_key "d" (no m), presets "am"/"em"/"gm". When
    // default_key lacks the m suffix, effectiveKey stays bare — the chip
    // must still highlight against the preset's mode-qualified key.
    const etta = { key: 'am', octave: -1, subtitle: 'Etta Jones Key' };
    const current = { octaveOffset: -1, enabledToggles: new Set<string>(), choiceValues: {} };
    expect(isPresetCurrent(etta, { ...current, concertKey: 'a' })).toBe(true);
    expect(isPresetCurrent(etta, { ...current, concertKey: 'e' })).toBe(false);
  });

  it('matches even when preset.options is empty (Standard case)', () => {
    // User has tweaked options unrelated to the preset's empty domain —
    // preset is still "current" because key + octave match.
    expect(
      isPresetCurrent(STANDARD, {
        concertKey: 'c',
        octaveOffset: 0,
        enabledToggles: new Set(['hideLyrics']),
        choiceValues: { alternateChords: 'billevans' },
      }),
    ).toBe(true);
  });

  it("ignores a preset's layout names, as applyPreset does (#987)", () => {
    // applyPreset skips them, so after a click the layout is whatever the player
    // picked; the chip must still read as current, under any layout.
    const compactWrapper: WrapperPreset = {
      key: 'g', octave: 0, subtitle: 'Compact Wrapper',
      options: { noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: false, alternateChords: 'billevans' },
    };
    const current = { concertKey: 'g', octaveOffset: 0, choiceValues: { alternateChords: 'billevans' } };
    expect(isPresetCurrent(compactWrapper, { ...current, enabledToggles: new Set<string>() })).toBe(true);
    expect(isPresetCurrent(compactWrapper, { ...current, enabledToggles: new Set(['noSectionBreaks']) })).toBe(true);
    // The names it does not skip still count.
    expect(isPresetCurrent(compactWrapper, { ...current, choiceValues: {}, enabledToggles: new Set<string>() })).toBe(false);
  });
});

describe('currentPresetLabel', () => {
  const PRESETS = [STANDARD, ELLA, BILL];

  it('returns the chip label of the matching non-standard preset', () => {
    expect(
      currentPresetLabel(PRESETS, {
        concertKey: 'ef',
        octaveOffset: -1,
        enabledToggles: new Set(),
        choiceValues: { singerGender: 'female' },
      }, {}),
    ).toBe('Ella Fitzgerald Key (E♭ ↓1)');
  });

  it('excludes the isStandard preset even when it matches', () => {
    expect(
      currentPresetLabel(PRESETS, {
        concertKey: 'c',
        octaveOffset: 0,
        enabledToggles: new Set(),
        choiceValues: {},
      }, {}),
    ).toBeUndefined();
  });

  it('returns undefined when nothing matches', () => {
    expect(
      currentPresetLabel(PRESETS, {
        concertKey: 'd',
        octaveOffset: 1,
        enabledToggles: new Set(),
        choiceValues: {},
      }, {}),
    ).toBeUndefined();
  });

  it('returns undefined when presets is undefined', () => {
    expect(
      currentPresetLabel(undefined, {
        concertKey: 'c',
        octaveOffset: 0,
        enabledToggles: new Set(),
        choiceValues: {},
      }, {}),
    ).toBeUndefined();
  });
});

describe('currentPresetLabel — Standard variants on one row', () => {
  // Prod shapes read 2026-11-12 from /api/v2/catalog.
  const SPRING_STD: WrapperPreset = {
    key: 'af',
    octave: 0,
    subtitle: 'Standard Key',
    options: {},
    isStandard: true,
  };
  const SPRING_STD_BILL: WrapperPreset = {
    key: 'af',
    octave: 0,
    subtitle: 'Standard Key, Bill Evans Chords',
    options: { alternateChords: 'billevans', hideLyrics: true },
    isStandard: true,
  };
  const SPRING_ELLA: WrapperPreset = {
    key: 'ef',
    octave: 0,
    subtitle: 'Ella Fitzgerald Key',
    options: {},
    isStandard: false,
  };
  const SPRING_ELLA_BILL: WrapperPreset = {
    key: 'ef',
    octave: 0,
    subtitle: 'Ella Fitzgerald Key, Bill Evans Chords',
    options: { alternateChords: 'billevans' },
    isStandard: false,
  };
  const SPRING = [SPRING_STD, SPRING_STD_BILL, SPRING_ELLA, SPRING_ELLA_BILL];

  const state = (
    concertKey: string,
    enabled: string[] = [],
    choices: Record<string, string> = {},
  ) => ({
    concertKey,
    octaveOffset: 0,
    enabledToggles: new Set(enabled),
    choiceValues: choices,
  });

  it('Spring Is Here at the Standard key, no options: blank subtitle (#228)', () => {
    expect(currentPresetLabel(SPRING, state('af'), {})).toBeUndefined();
  });

  it('Spring Is Here at the Standard key with Bill Evans chords and lyrics hidden: the Bill Evans Standard label', () => {
    expect(
      currentPresetLabel(SPRING, state('af', ['hideLyrics'], { alternateChords: 'billevans' }), {}),
    ).toBe(presetChipLabel(SPRING_STD_BILL));
  });

  it('Spring Is Here at the Ella key, no options: the plain Ella label', () => {
    expect(currentPresetLabel(SPRING, state('ef'), {})).toBe(presetChipLabel(SPRING_ELLA));
  });

  it('Spring Is Here at the Ella key with Bill Evans chords: the Ella Bill Evans label, not the plain one', () => {
    expect(currentPresetLabel(SPRING, state('ef', [], { alternateChords: 'billevans' }), {})).toBe(
      presetChipLabel(SPRING_ELLA_BILL),
    );
  });

  it("Bernie's Tune: two Standard presets with the same subtitle give a blank subtitle either way", () => {
    const BERNIE: WrapperPreset[] = [
      { key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
      { key: 'dm', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
    ];
    expect(currentPresetLabel(BERNIE, state('d'), {})).toBeUndefined();
    expect(currentPresetLabel(BERNIE, state('d', ['hideLyrics']), {})).toBeUndefined();
  });

  it('a song with one non-Standard preset and no Standard preset keeps the old pick', () => {
    expect(currentPresetLabel([SPRING_ELLA], state('ef'), {})).toBe(presetChipLabel(SPRING_ELLA));
  });

  it('a tie on specificity keeps list order', () => {
    // #1054: two presets that set different options no longer both match one
    // state (each needs the other's option at its default), so a tie is two
    // presets that set the same thing.
    const a: WrapperPreset = { key: 'c', octave: 0, subtitle: 'A', options: { x: true } };
    const b: WrapperPreset = { key: 'c', octave: 0, subtitle: 'B', options: { x: true } };
    expect(currentPresetLabel([a, b], state('c', ['x']), {})).toBe(presetChipLabel(a));
    expect(bestPresetIndex([a, b], state('c', ['x']), {}, false)).toBe(0);
  });

  it('#1054: x and y both on is neither the x preset nor the y preset', () => {
    const a: WrapperPreset = { key: 'c', octave: 0, subtitle: 'A', options: { x: true } };
    const b: WrapperPreset = { key: 'c', octave: 0, subtitle: 'B', options: { y: true } };
    expect(currentPresetLabel([a, b], state('c', ['x', 'y']), {})).toBeUndefined();
  });
});

describe('applyPreset', () => {
  it('sets concertKey and octave from the preset', () => {
    const result = applyPreset(ELLA, {
      enabledToggles: new Set(),
      choiceValues: {},
    });
    expect(result.concertKey).toBe('ef');
    expect(result.octaveOffset).toBe(-1);
  });

  it('merges choice options sparsely; preset wins on present keys', () => {
    const result = applyPreset(ELLA, {
      enabledToggles: new Set(),
      choiceValues: { singerGender: 'male', alternateChords: 'halleonard' },
    });
    expect(result.choiceValues.singerGender).toBe('female');
    expect(result.choiceValues.alternateChords).toBe('halleonard'); // untouched
  });

  it('leaves toggles untouched when preset has empty options', () => {
    const result = applyPreset(STANDARD, {
      enabledToggles: new Set(['hideLyrics']),
      choiceValues: { alternateChords: 'billevans' },
    });
    expect(result.enabledToggles.has('hideLyrics')).toBe(true);
    expect(result.choiceValues.alternateChords).toBe('billevans');
  });

  it('sets toggles via boolean options in preset', () => {
    const p: WrapperPreset = {
      key: 'c',
      octave: 0,
      subtitle: 'Instrumental Take',
      options: { hideLyrics: true },
    };
    const result = applyPreset(p, {
      enabledToggles: new Set(),
      choiceValues: {},
    });
    expect(result.enabledToggles.has('hideLyrics')).toBe(true);
  });

  it('clears toggles when preset explicitly sets them false', () => {
    const p: WrapperPreset = {
      key: 'c',
      octave: 0,
      subtitle: 'With Lyrics',
      options: { hideLyrics: false },
    };
    const result = applyPreset(p, {
      enabledToggles: new Set(['hideLyrics']),
      choiceValues: {},
    });
    expect(result.enabledToggles.has('hideLyrics')).toBe(false);
  });

  it('returns a fresh Set (does not mutate input)', () => {
    const input = new Set(['hideLyrics']);
    const result = applyPreset(BILL, {
      enabledToggles: input,
      choiceValues: {},
    });
    expect(result.enabledToggles).not.toBe(input);
    expect(input.has('hideLyrics')).toBe(true); // input untouched
  });

  describe('explicit Show or Hide (#987)', () => {
    const LAYOUT = ['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'];
    const NO_LYRICS: WrapperPreset = {
      key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true,
    };
    const WITH_LYRICS: WrapperPreset = {
      key: 'dm', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true,
    };
    const TWINS = [NO_LYRICS, WITH_LYRICS];
    const start = (enabled: string[] = [], off: string[] = []) => ({
      enabledToggles: new Set(enabled),
      explicitOff: new Set(off),
      choiceValues: {},
    });

    it('a No Lyrics preset enables hideLyrics and takes it out of explicitOff', () => {
      const result = applyPreset(NO_LYRICS, start([], ['hideLyrics']), TWINS);
      expect(result.enabledToggles.has('hideLyrics')).toBe(true);
      expect(result.explicitOff.has('hideLyrics')).toBe(false);
    });

    it('the twin with lyrics writes an explicit Show: hideLyrics in explicitOff, not enabled', () => {
      const result = applyPreset(WITH_LYRICS, start(['hideLyrics']), TWINS);
      expect(result.enabledToggles.has('hideLyrics')).toBe(false);
      expect(result.explicitOff.has('hideLyrics')).toBe(true);
    });

    it('the twin with lyrics writes an explicit Show from a clean start', () => {
      const result = applyPreset(WITH_LYRICS, start(), TWINS);
      expect(result.explicitOff.has('hideLyrics')).toBe(true);
    });

    it('a preset with no twin leaves hideLyrics in neither set if it was in neither', () => {
      const result = applyPreset(ELLA, start(), [STANDARD, ELLA]);
      expect(result.enabledToggles.has('hideLyrics')).toBe(false);
      expect(result.explicitOff.has('hideLyrics')).toBe(false);
    });

    it('a preset with no twin keeps hideLyrics where it was (explicit Show, explicit Hide)', () => {
      const show = applyPreset(ELLA, start([], ['hideLyrics']), [STANDARD, ELLA]);
      expect(show.explicitOff.has('hideLyrics')).toBe(true);
      expect(show.enabledToggles.has('hideLyrics')).toBe(false);
      const hide = applyPreset(ELLA, start(['hideLyrics']), [STANDARD, ELLA]);
      expect(hide.enabledToggles.has('hideLyrics')).toBe(true);
      expect(hide.explicitOff.has('hideLyrics')).toBe(false);
    });

    it('the twin rule is the label rule: a different label is not a twin', () => {
      const other: WrapperPreset = { ...WITH_LYRICS, subtitle: 'Another Key' };
      const result = applyPreset(other, start(), [NO_LYRICS, other]);
      expect(result.explicitOff.has('hideLyrics')).toBe(false);
    });

    it('an explicit hideLyrics false in the preset writes an explicit Show', () => {
      const p: WrapperPreset = { key: 'c', octave: 0, subtitle: 'With Lyrics', options: { hideLyrics: false } };
      const result = applyPreset(p, start(['hideLyrics']), [p]);
      expect(result.enabledToggles.has('hideLyrics')).toBe(false);
      expect(result.explicitOff.has('hideLyrics')).toBe(true);
    });

    it('works without a presets list and without a current explicitOff', () => {
      const result = applyPreset(ELLA, { enabledToggles: new Set(), choiceValues: {} });
      expect(result.explicitOff).toEqual(new Set());
    });

    it('never adds a layout name, whatever the start', () => {
      for (const p of [NO_LYRICS, WITH_LYRICS, ELLA, BILL, STANDARD]) {
        const result = applyPreset(p, start(), TWINS);
        for (const name of LAYOUT) {
          expect(result.enabledToggles.has(name)).toBe(false);
          expect(result.explicitOff.has(name)).toBe(false);
        }
      }
    });

    it('ignores a layout name in the preset options', () => {
      const p: WrapperPreset = {
        key: 'c', octave: 0, subtitle: 'Odd', options: { noManualBreaks: true, noSectionBreaks: false },
      };
      const result = applyPreset(p, start(['noSectionBreaks'], ['noManualBreaks']), [p]);
      expect([...result.enabledToggles]).toEqual(['noSectionBreaks']);
      expect([...result.explicitOff]).toEqual(['noManualBreaks']);
    });

    it('keeps an explicit Compact (two names enabled) and an explicit Spacious (three names off)', () => {
      const compact = applyPreset(NO_LYRICS, start(['noManualBreaks', 'noManualPageBreaks'], ['noSectionBreaks']), TWINS);
      expect([...compact.enabledToggles].sort()).toEqual(['hideLyrics', 'noManualBreaks', 'noManualPageBreaks']);
      expect([...compact.explicitOff]).toEqual(['noSectionBreaks']);
      const spacious = applyPreset(WITH_LYRICS, start([], LAYOUT), TWINS);
      expect([...spacious.explicitOff].sort()).toEqual(['hideLyrics', ...LAYOUT].sort());
      expect(spacious.enabledToggles.size).toBe(0);
    });

    it('does not mutate the explicitOff it was given', () => {
      const input = new Set(['hideLyrics']);
      const result = applyPreset(NO_LYRICS, { enabledToggles: new Set(), explicitOff: input, choiceValues: {} }, TWINS);
      expect(result.explicitOff).not.toBe(input);
      expect(input.has('hideLyrics')).toBe(true);
    });
  });
});

describe('a preset chip resets what its siblings set (#1054)', () => {
  // Spring Is Here, prod shapes (catalog 2026-11-12, issue #1054). The song's
  // chord choices are ['hlrb', 'billevans'], so the default is 'hlrb'.
  const STD: WrapperPreset = { key: 'af', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true };
  const STD_BILL: WrapperPreset = {
    key: 'af', octave: 0, subtitle: 'Standard Key, Bill Evans Chords',
    options: { hideLyrics: true, alternateChords: 'billevans' }, isStandard: true,
  };
  const ELLA: WrapperPreset = { key: 'ef', octave: 0, subtitle: 'Ella Fitzgerald Key', options: {}, isStandard: false };
  const ELLA_BILL: WrapperPreset = {
    key: 'ef', octave: 0, subtitle: 'Ella Fitzgerald Key, Bill Evans Chords',
    options: { alternateChords: 'billevans' }, isStandard: false,
  };
  const SPRING = [STD, STD_BILL, ELLA, ELLA_BILL];
  const DEFAULTS = { alternateChords: 'hlrb', lyricsLanguage: 'english' };
  // The Hide lyrics preference most tests run under: off (lyrics shown).
  const SHOW = false;
  const HIDE = true;

  const form = (enabled: string[] = [], off: string[] = [], choices: Record<string, string> = {}) => ({
    enabledToggles: new Set(enabled),
    explicitOff: new Set(off),
    choiceValues: { ...DEFAULTS, ...choices },
  });
  const state = (
    concertKey: string,
    enabled: string[] = [],
    choices: Record<string, string> = {},
  ) => ({
    concertKey,
    octaveOffset: 0,
    enabledToggles: new Set(enabled),
    choiceValues: { ...DEFAULTS, ...choices },
  });

  describe('applyPreset', () => {
    it('Spring Is Here: the plain Standard chip after the Bill Evans chip brings back the plain chart', () => {
      const afterBill = applyPreset(STD_BILL, form(), SPRING, DEFAULTS);
      expect(afterBill.choiceValues.alternateChords).toBe('billevans');
      expect(afterBill.enabledToggles.has('hideLyrics')).toBe(true);

      const plain = applyPreset(STD, afterBill, SPRING, DEFAULTS);
      expect(plain.concertKey).toBe('af');
      expect(plain.choiceValues.alternateChords).toBe('hlrb');
      // hideLyrics goes back to My default: in neither set.
      expect(plain.enabledToggles.has('hideLyrics')).toBe(false);
      expect(plain.explicitOff.has('hideLyrics')).toBe(false);
    });

    it('a sibling-set hideLyrics goes to My default from an explicit Show too', () => {
      const result = applyPreset(STD, form([], ['hideLyrics'], { alternateChords: 'billevans' }), SPRING, DEFAULTS);
      expect(result.explicitOff.has('hideLyrics')).toBe(false);
      expect(result.enabledToggles.has('hideLyrics')).toBe(false);
    });

    it('accepted cost: the plain Ella chip drops the Bill Evans chords', () => {
      const result = applyPreset(ELLA, form([], [], { alternateChords: 'billevans' }), SPRING, DEFAULTS);
      expect(result.concertKey).toBe('ef');
      expect(result.choiceValues.alternateChords).toBe('hlrb');
    });

    it('the Ella Bill Evans chip from the Standard Bill Evans state keeps the chords and puts lyrics back to My default', () => {
      const result = applyPreset(ELLA_BILL, form(['hideLyrics'], [], { alternateChords: 'billevans' }), SPRING, DEFAULTS);
      expect(result.choiceValues.alternateChords).toBe('billevans');
      expect(result.enabledToggles.has('hideLyrics')).toBe(false);
      expect(result.explicitOff.has('hideLyrics')).toBe(false);
    });

    it('an option no preset of the song mentions stays as the person set it', () => {
      const result = applyPreset(
        STD,
        form(['hideLyrics', 'noIntro'], ['noOutro'], { alternateChords: 'billevans', lyricsLanguage: 'french' }),
        SPRING,
        DEFAULTS,
      );
      expect(result.enabledToggles.has('noIntro')).toBe(true);
      expect(result.explicitOff.has('noOutro')).toBe(true);
      expect(result.choiceValues.lyricsLanguage).toBe('french');
      // ...while the sibling-set ones went back.
      expect(result.choiceValues.alternateChords).toBe('hlrb');
      expect(result.enabledToggles.has('hideLyrics')).toBe(false);
    });

    it('a sibling-set toggle other than hideLyrics is switched off', () => {
      const plain: WrapperPreset = { key: 'c', octave: 0, subtitle: 'Plain', options: {} };
      const short: WrapperPreset = { key: 'c', octave: 0, subtitle: 'Short', options: { noIntro: true } };
      const result = applyPreset(plain, { enabledToggles: new Set(['noIntro']), choiceValues: {} }, [plain, short]);
      expect(result.enabledToggles.has('noIntro')).toBe(false);
    });

    it('a sibling-set choice with no known default is removed', () => {
      const result = applyPreset(STD, { enabledToggles: new Set(), choiceValues: { alternateChords: 'billevans' } }, SPRING);
      expect('alternateChords' in result.choiceValues).toBe(false);
    });

    it('never touches a layout name, even when a sibling names one', () => {
      const plain: WrapperPreset = { key: 'c', octave: 0, subtitle: 'Plain', options: {} };
      const compact: WrapperPreset = {
        key: 'c', octave: 0, subtitle: 'Compact', options: { noManualBreaks: true, noSectionBreaks: false },
      };
      const result = applyPreset(
        plain,
        { enabledToggles: new Set(['noManualBreaks']), explicitOff: new Set(['noSectionBreaks']), choiceValues: {} },
        [plain, compact],
      );
      expect([...result.enabledToggles]).toEqual(['noManualBreaks']);
      expect([...result.explicitOff]).toEqual(['noSectionBreaks']);
    });

    it("Bernie's Tune: the twin rule still wins, the chip with lyrics is an explicit Show", () => {
      // Prod shapes (catalog 2026-11-12).
      const NO_LYRICS: WrapperPreset = { key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true };
      const WITH_LYRICS: WrapperPreset = { key: 'dm', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true };
      const result = applyPreset(WITH_LYRICS, form(['hideLyrics']), [NO_LYRICS, WITH_LYRICS], DEFAULTS);
      expect(result.enabledToggles.has('hideLyrics')).toBe(false);
      expect(result.explicitOff.has('hideLyrics')).toBe(true);
    });

    it("Well You Needn't: the Judy Niemack chip puts a hand Hide back to My default (a sibling sets hideLyrics, no twin)", () => {
      // Prod shapes (catalog 2026-11-12).
      const JUDY: WrapperPreset = { key: 'c', octave: 0, subtitle: 'Judy Niemack Key', options: {}, isStandard: false };
      const NO_LYRICS: WrapperPreset = { key: 'f', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true };
      const WITH_LYRICS: WrapperPreset = { key: 'f', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true };
      const result = applyPreset(JUDY, form(['hideLyrics']), [JUDY, NO_LYRICS, WITH_LYRICS], DEFAULTS);
      expect(result.enabledToggles.has('hideLyrics')).toBe(false);
      expect(result.explicitOff.has('hideLyrics')).toBe(false);
    });
  });

  describe('isPresetCurrent and bestPresetIndex', () => {
    it('Spring Is Here at the Bill Evans state: only the Bill Evans chip is current', () => {
      const s = state('af', ['hideLyrics'], { alternateChords: 'billevans' });
      expect(isPresetCurrent(STD, s, SPRING, DEFAULTS)).toBe(false);
      expect(isPresetCurrent(STD_BILL, s, SPRING, DEFAULTS)).toBe(true);
      expect(bestPresetIndex(SPRING, s, DEFAULTS, SHOW)).toBe(1);
    });

    it('Spring Is Here at the plain state: only the plain chip is current', () => {
      const s = state('af');
      expect(isPresetCurrent(STD, s, SPRING, DEFAULTS)).toBe(true);
      expect(isPresetCurrent(STD_BILL, s, SPRING, DEFAULTS)).toBe(false);
      expect(bestPresetIndex(SPRING, s, DEFAULTS, SHOW)).toBe(0);
    });

    it('a choice missing from the state counts as its default', () => {
      const s = { concertKey: 'af', octaveOffset: 0, enabledToggles: new Set<string>(), choiceValues: {} };
      expect(isPresetCurrent(STD, s, SPRING, DEFAULTS)).toBe(true);
    });

    it('a missing choice lights the chip as its default would', () => {
      const s = { concertKey: 'af', octaveOffset: 0, enabledToggles: new Set<string>(), choiceValues: {} };
      expect(bestPresetIndex(SPRING, s, DEFAULTS, SHOW)).toBe(0);
    });

    it('Bill Evans chords with lyrics shown match no chip', () => {
      expect(bestPresetIndex(SPRING, state('af', [], { alternateChords: 'billevans' }), DEFAULTS, SHOW)).toBe(-1);
    });

    it('an option no preset mentions does not stop a chip lighting', () => {
      const s = state('af', ['noIntro'], { lyricsLanguage: 'french' });
      expect(bestPresetIndex(SPRING, s, DEFAULTS, SHOW)).toBe(0);
    });

    it('layout names do not stop a chip lighting', () => {
      const s = { ...state('af', ['noManualBreaks', 'noManualPageBreaks']), explicitOff: new Set(['noSectionBreaks']) };
      expect(bestPresetIndex(SPRING, s, DEFAULTS, SHOW)).toBe(0);
    });

    it('reviewer scenario: lyrics hidden by hand under a Show preference, the plain chip does not light (a tap would show them)', () => {
      expect(bestPresetIndex(SPRING, state('af', ['hideLyrics']), DEFAULTS, SHOW)).toBe(-1);
      expect(bestPresetIndex(SPRING, state('ef', ['hideLyrics'], { alternateChords: 'billevans' }), DEFAULTS, SHOW)).toBe(-1);
    });

    it('lyrics hidden by hand under a Hide preference: the plain chip lights (a tap goes to My default, still hidden)', () => {
      expect(bestPresetIndex(SPRING, state('af', ['hideLyrics']), DEFAULTS, HIDE)).toBe(0);
    });

    it('an explicit Show lights the plain chip under a Show preference, not under a Hide one', () => {
      const explicitShow = { ...state('af'), explicitOff: new Set(['hideLyrics']) };
      expect(bestPresetIndex(SPRING, explicitShow, DEFAULTS, SHOW)).toBe(0);
      expect(bestPresetIndex(SPRING, explicitShow, DEFAULTS, HIDE)).toBe(-1);
    });

    it('Spring Is Here at A♭, Bill Evans chords, My default under a Hide preference: the Bill Evans chip lights', () => {
      expect(bestPresetIndex(SPRING, state('af', [], { alternateChords: 'billevans' }), DEFAULTS, HIDE)).toBe(1);
    });

    it("Bernie's Tune: one chip lights, and on My default it follows the preference", () => {
      const NO_LYRICS: WrapperPreset = { key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true };
      const WITH_LYRICS: WrapperPreset = { key: 'dm', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true };
      const BERNIE = [NO_LYRICS, WITH_LYRICS];
      expect(bestPresetIndex(BERNIE, state('d', ['hideLyrics']), DEFAULTS, SHOW)).toBe(0);
      expect(bestPresetIndex(BERNIE, { ...state('d'), explicitOff: new Set(['hideLyrics']) }, DEFAULTS, SHOW)).toBe(1);
      // A fresh open (My default): the chip whose chart is on screen lights.
      expect(bestPresetIndex(BERNIE, state('d'), DEFAULTS, SHOW)).toBe(1);
      expect(bestPresetIndex(BERNIE, state('d'), DEFAULTS, HIDE)).toBe(0);
    });

    it("Well You Needn't at F, My default under a Show preference: the with-lyrics chip lights", () => {
      const WYN_F: WrapperPreset[] = [
        { key: 'c', octave: 0, subtitle: 'Judy Niemack Key', options: {}, isStandard: false },
        { key: 'f', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
        { key: 'f', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
      ];
      expect(bestPresetIndex(WYN_F, state('f'), DEFAULTS, SHOW)).toBe(2);
    });

    it('a layout name in a preset does not make it more specific', () => {
      const a: WrapperPreset = { key: 'c', octave: 0, subtitle: 'A', options: { x: true, noManualBreaks: true } };
      const b: WrapperPreset = { key: 'c', octave: 0, subtitle: 'B', options: { x: true } };
      // Equal once layout is left out, so list order decides either way round.
      expect(bestPresetIndex([a, b], state('c', ['x']), DEFAULTS, SHOW)).toBe(0);
      expect(bestPresetIndex([b, a], state('c', ['x']), DEFAULTS, SHOW)).toBe(0);
    });

    it('without the presets list, isPresetCurrent keeps the old sparse match', () => {
      expect(isPresetCurrent(STD, state('af', ['hideLyrics'], { alternateChords: 'billevans' }))).toBe(true);
    });

    it('returns -1 for no presets', () => {
      expect(bestPresetIndex(undefined, state('af'), DEFAULTS, SHOW)).toBe(-1);
      expect(bestPresetIndex([], state('af'), DEFAULTS, SHOW)).toBe(-1);
    });
  });

  describe('currentPresetLabel', () => {
    it('Spring Is Here: blank after the plain chip, the Bill Evans label after the Bill Evans chip', () => {
      const afterBill = applyPreset(STD_BILL, form(), SPRING, DEFAULTS);
      expect(currentPresetLabel(SPRING, { ...afterBill, concertKey: 'af' }, DEFAULTS)).toBe(
        'Standard Key, Bill Evans Chords (A♭)',
      );
      const plain = applyPreset(STD, afterBill, SPRING, DEFAULTS);
      expect(currentPresetLabel(SPRING, { ...plain, concertKey: 'af' }, DEFAULTS)).toBeUndefined();
    });

    it('Spring Is Here at the Ella key: plain label at the default chords, the Bill Evans one with them', () => {
      expect(currentPresetLabel(SPRING, state('ef'), DEFAULTS)).toBe('Ella Fitzgerald Key (E♭)');
      expect(currentPresetLabel(SPRING, state('ef', [], { alternateChords: 'billevans' }), DEFAULTS)).toBe(
        'Ella Fitzgerald Key, Bill Evans Chords (E♭)',
      );
    });

    it("Well You Needn't: lyrics hidden by hand on the Judy Niemack key keep its label", () => {
      const WYN: WrapperPreset[] = [
        { key: 'c', octave: 0, subtitle: 'Judy Niemack Key', options: {}, isStandard: false },
        { key: 'f', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
        { key: 'f', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
      ];
      expect(currentPresetLabel(WYN, state('c', ['hideLyrics']), DEFAULTS)).toBe('Judy Niemack Key (C)');
      expect(currentPresetLabel(WYN, state('f', ['hideLyrics']), DEFAULTS)).toBeUndefined();
    });
  });

  // Prod shapes (catalog 2026-11-12).
  const BERNIE: WrapperPreset[] = [
    { key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
    { key: 'dm', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
  ];
  const WYN: WrapperPreset[] = [
    { key: 'c', octave: 0, subtitle: 'Judy Niemack Key', options: {}, isStandard: false },
    { key: 'f', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
    { key: 'f', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
  ];

  describe('a lit chip leaves the drawn chart unchanged (property, fix round 2)', () => {
    type Full = {
      concertKey: string;
      octaveOffset: number;
      enabledToggles: Set<string>;
      explicitOff: Set<string>;
      choiceValues: Record<string, string>;
    };
    // The Lyrics row's three stored states; each runs under both preferences.
    const LYRIC_STATES: Record<string, { enabled: string[]; off: string[] }> = {
      'My default': { enabled: [], off: [] },
      'explicit Show': { enabled: [], off: ['hideLyrics'] },
      'explicit Hide': { enabled: ['hideLyrics'], off: [] },
    };
    const PREFERENCES: Record<string, boolean> = { 'preference Show': SHOW, 'preference Hide': HIDE };
    const LAYOUT = ['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'];
    const SONGS: Record<string, WrapperPreset[]> = {
      'Spring Is Here': SPRING,
      "Bernie's Tune": BERNIE,
      "Well You Needn't": WYN,
    };
    // Options no preset of these songs mentions, and a layout choice, so the
    // properties cover "they stay as the person set them" and "layout aside".
    const EXTRAS: Record<string, { enabled: string[]; off: string[] }> = {
      none: { enabled: [], off: [] },
      'noIntro on': { enabled: ['noIntro'], off: [] },
      'explicit Compact': { enabled: ['noManualBreaks', 'noManualPageBreaks'], off: ['noSectionBreaks'] },
    };
    const pitch = (k: string) => (k.length > 1 && k.endsWith('m') ? k.slice(0, -1) : k);
    // What gets drawn, through the real request path: the patch the modal
    // sends (`buildRenditionPatch`), merged over the personal params the Hide
    // lyrics setting gives (`personalRenderParamsFrom`, `mergeRenderParams`).
    // Layout names are left out (a preset never touches them), and a `false`
    // option draws as off. Unmentioned toggles such as noIntro are kept.
    const drawing = (s: Full, hidePref: boolean) => {
      const patch = buildRenditionPatch(
        { ...s, concertKey: pitch(s.concertKey), choiceValues: { ...DEFAULTS, ...s.choiceValues } },
        { isMinor: false, choiceDefaults: DEFAULTS },
      );
      const merged = mergeRenderParams(personalRenderParamsFrom({ hideLyrics: hidePref }), patch.options);
      const hidden = merged.hideLyrics === true;
      const drawn = Object.entries(merged)
        .filter(([name, value]) => name !== 'hideLyrics' && !LAYOUT.includes(name) && value !== false)
        .sort(([a], [b]) => a.localeCompare(b));
      return JSON.stringify([patch.concertKey, patch.octaveOffset, hidden, drawn, patch.lyricsLanguage ?? null]);
    };
    const tap = (p: WrapperPreset, s: Full, presets: WrapperPreset[]): Full => {
      const next = applyPreset(p, s, presets, DEFAULTS);
      return { ...next, concertKey: pitch(next.concertKey) };
    };
    // Counted here, not borrowed: options a tap applies (layout names are not).
    const specificityOf = (p: WrapperPreset) =>
      Object.keys(p.options ?? {}).filter((name) => !LAYOUT.includes(name)).length;
    const layoutOf = (s: Full) =>
      JSON.stringify([LAYOUT.filter((n) => s.enabledToggles.has(n)), LAYOUT.filter((n) => s.explicitOff.has(n))]);

    for (const [song, presets] of Object.entries(SONGS)) {
      const starts: Full[] = [];
      const keys = [...new Set(presets.map((p) => pitch(p.key)))];
      for (const key of keys) {
        for (const lyrics of Object.values(LYRIC_STATES)) {
          for (const extra of Object.values(EXTRAS)) {
            for (const chords of ['hlrb', 'billevans']) {
              starts.push({
                concertKey: key,
                octaveOffset: 0,
                enabledToggles: new Set([...lyrics.enabled, ...extra.enabled]),
                explicitOff: new Set([...lyrics.off, ...extra.off]),
                choiceValues: { ...DEFAULTS, alternateChords: chords },
              });
            }
          }
        }
      }

      it(`${song}: any tap keeps noIntro and the layout as the person set them`, () => {
        for (const s of starts) {
          for (const p of presets) {
            const after = tap(p, s, presets);
            expect(after.enabledToggles.has('noIntro')).toBe(s.enabledToggles.has('noIntro'));
            expect(layoutOf(after)).toBe(layoutOf(s));
          }
        }
      });

      for (const [prefName, pref] of Object.entries(PREFERENCES)) {
        it(`${song}, ${prefName}: a lit chip's tap leaves the drawn chart unchanged`, () => {
          for (const s of starts) {
            const lit = bestPresetIndex(presets, s, DEFAULTS, pref);
            if (lit >= 0) expect(drawing(tap(presets[lit], s, presets), pref)).toBe(drawing(s, pref));
          }
        });

        it(`${song}, ${prefName}: after any chip tap, some chip lights`, () => {
          for (const s of starts) {
            presets.forEach((p) => {
              const after = tap(p, s, presets);
              const lit = bestPresetIndex(presets, after, DEFAULTS, pref);
              expect(lit).toBeGreaterThanOrEqual(0);
              expect(drawing(tap(presets[lit], after, presets), pref)).toBe(drawing(after, pref));
            });
          }
        });

        it(`${song}, ${prefName}: when some chip's tap leaves the drawn chart unchanged, the most specific of them lights (list order on ties)`, () => {
          for (const s of starts) {
            let expected = -1;
            presets.forEach((p, i) => {
              if (drawing(tap(p, s, presets), pref) !== drawing(s, pref)) return;
              if (expected < 0 || specificityOf(p) > specificityOf(presets[expected])) expected = i;
            });
            expect(bestPresetIndex(presets, s, DEFAULTS, pref)).toBe(expected);
          }
        });
      }

      it(`${song}: a fresh open on My default lights a chip under either preference when its key has one`, () => {
        for (const pref of [SHOW, HIDE]) {
          for (const key of keys) {
            const fresh: Full = {
              concertKey: key, octaveOffset: 0, enabledToggles: new Set(), explicitOff: new Set(), choiceValues: { ...DEFAULTS },
            };
            expect(bestPresetIndex(presets, fresh, DEFAULTS, pref)).toBeGreaterThanOrEqual(0);
          }
        }
      });
    }
  });

  describe('the lit chip and the subtitle can differ (fix round 1)', () => {
    // The chip means "a tap gives you this"; the subtitle names the key and
    // chords. Lyrics set by hand split them.
    it('Spring Is Here at the Ella key, Bill Evans chords, lyrics hidden by hand: no chip lit, the Ella Bill Evans subtitle', () => {
      const s = state('ef', ['hideLyrics'], { alternateChords: 'billevans' });
      expect(bestPresetIndex(SPRING, s, DEFAULTS, SHOW)).toBe(-1);
      expect(currentPresetLabel(SPRING, s, DEFAULTS)).toBe('Ella Fitzgerald Key, Bill Evans Chords (E♭)');
    });

    it("Well You Needn't at the Judy Niemack key, lyrics hidden by hand: no chip lit, the Judy Niemack subtitle", () => {
      const s = state('c', ['hideLyrics']);
      expect(bestPresetIndex(WYN, s, DEFAULTS, SHOW)).toBe(-1);
      expect(currentPresetLabel(WYN, s, DEFAULTS)).toBe('Judy Niemack Key (C)');
    });

    it('Spring Is Here at A♭, lyrics on My default: the plain chip lights and the subtitle is blank (#228)', () => {
      const s = state('af');
      expect(bestPresetIndex(SPRING, s, DEFAULTS, SHOW)).toBe(0);
      expect(currentPresetLabel(SPRING, s, DEFAULTS)).toBeUndefined();
    });
  });
});
