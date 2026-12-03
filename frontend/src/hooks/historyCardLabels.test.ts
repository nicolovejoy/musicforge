import { describe, it, expect } from 'vitest';
import { historyCardTags } from './historyCardLabels';
import type { HistoryEntry } from '@/types/history';
import type { ChartOptionsRegistry } from '@/types/catalog';

const TEST_REGISTRY: ChartOptionsRegistry = {
  options: [
    { name: 'hideLyrics', category: 'language', type: 'toggle', description: 'Hide lyrics' },
    { name: 'noIntro', category: 'structure', type: 'toggle', description: 'No intro' },
    { name: 'singerGender', category: 'gender', type: 'choice', description: 'Singer voice' },
    { name: 'alternateChords', category: 'chords', type: 'choice', description: 'Chord voicings' },
    { name: 'lyricsLanguage', category: 'language', type: 'choice', description: 'Lyrics language' },
  ],
  choices: [
    { option: 'singerGender', name: 'female', description: 'Female' },
    { option: 'singerGender', name: 'male', description: 'Male' },
    { option: 'alternateChords', name: 'billevans', description: 'Bill Evans' },
    { option: 'alternateChords', name: 'hlrb', description: 'Hal Leonard' },
    { option: 'lyricsLanguage', name: 'french', description: 'French' },
    { option: 'lyricsLanguage', name: 'english', description: 'English' },
  ],
};

function makeEntry(partial: Partial<HistoryEntry>): HistoryEntry {
  return {
    id: 'h1',
    songTitle: 'Test',
    concertKey: 'c',
    instrumentId: 'piano',
    octaveOffset: 0,
    timestamp: 0,
    chartRendition: { title: 'Test', concertKey: 'c', octaveOffset: 0 },
    ...partial,
  };
}

describe('historyCardTags', () => {
  it('returns no tags for a bare entry with no rendition extras', () => {
    expect(historyCardTags(makeEntry({}))).toEqual([]);
  });

  it('surfaces tempo override from rendition', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: { title: 'Test', concertKey: 'c', octaveOffset: 0, tempoBpm: 130 },
    }));
    expect(tags.map((t) => t.text)).toEqual(['130 bpm']);
  });

  it('surfaces time signature override', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: { title: 'Test', concertKey: 'c', octaveOffset: 0, timeSignature: '3/4' },
    }));
    expect(tags.map((t) => t.text)).toEqual(['3/4']);
  });

  it('humanizes camelCase toggle option names', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { hideLyrics: true, noIntro: true },
      },
    }));
    expect(tags.map((t) => t.text)).toEqual(['hide lyrics', 'no intro']);
  });

  it('describes well-known choice values with friendly labels (using registry)', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { alternateChords: 'billevans', singerGender: 'female' },
      },
    }), { registry: TEST_REGISTRY });
    expect(tags.map((t) => t.text)).toEqual(['Bill Evans chords', 'female voice']);
  });

  it('does not double "chords" when the choice description already says it', () => {
    const registry = {
      ...TEST_REGISTRY,
      choices: [
        ...TEST_REGISTRY.choices,
        { option: 'alternateChords', name: 'gilevans', description: 'Gil Evans Chords' },
      ],
    };
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { alternateChords: 'gilevans' },
      },
    }), { registry });
    expect(tags.map((t) => t.text)).toEqual(['Gil Evans Chords']);
  });

  it('skips chip when choice value equals the songs default (availableOptions[0])', () => {
    // Russian Lullaby: alternateChords defaults to hlrb (first in choices).
    // hlrb should NOT produce a chip; billevans should.
    const av = { toggles: [], choices: { alternateChords: ['hlrb', 'billevans', 'djangofakebook'] } };

    const isDefault = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { alternateChords: 'hlrb' },
      },
    }), { registry: TEST_REGISTRY, availableOptions: av });
    expect(isDefault).toEqual([]);

    const nonDefault = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { alternateChords: 'billevans' },
      },
    }), { registry: TEST_REGISTRY, availableOptions: av });
    expect(nonDefault.map((t) => t.text)).toEqual(['Bill Evans chords']);
  });

  it('skips tempo chip when rendition tempo equals catalog tempo', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: { title: 'Test', concertKey: 'c', octaveOffset: 0, tempoBpm: 120 },
    }), { catalogTempoBpm: 120 });
    expect(tags).toEqual([]);
  });

  it('falls back to humanized name + raw value for unknown choices', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { someNewOption: 'foo' },
      },
    }));
    expect(tags.map((t) => t.text)).toEqual(['some new option: foo']);
  });

  it('omits false toggles', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { hideLyrics: false, noIntro: true },
      },
    }));
    expect(tags.map((t) => t.text)).toEqual(['no intro']);
  });

  it('combines all rendition fields in expected order', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        lyricsLanguage: 'french',
        tempoBpm: 130,
        timeSignature: '3/4',
        options: { hideLyrics: true, alternateChords: 'billevans' },
      },
    }), { registry: TEST_REGISTRY });
    expect(tags.map((t) => t.text)).toEqual([
      'French', '130 bpm', '3/4', 'hide lyrics', 'Bill Evans chords',
    ]);
  });

  it('suppresses every chip while defaultsKnown is false, even for non-default values', () => {
    // Catalog still loading: don't guess "no default" from missing context —
    // show nothing rather than flashing chips that vanish once defaults arrive.
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        lyricsLanguage: 'french',
        tempoBpm: 130,
        timeSignature: '3/4',
        options: { hideLyrics: true, alternateChords: 'billevans' },
      },
    }), { registry: TEST_REGISTRY, defaultsKnown: false });
    expect(tags).toEqual([]);
  });

  it('shows non-default chips once defaultsKnown is true and defaults resolve', () => {
    const av = { toggles: [], choices: { alternateChords: ['hlrb', 'billevans'] } };
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { alternateChords: 'billevans' },
      },
    }), { registry: TEST_REGISTRY, availableOptions: av, defaultsKnown: true });
    expect(tags.map((t) => t.text)).toEqual(['Bill Evans chords']);
  });

  it('hides default-value chips once defaultsKnown is true and defaults resolve', () => {
    const av = { toggles: [], choices: { alternateChords: ['hlrb', 'billevans'] } };
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: { alternateChords: 'hlrb' },
      },
    }), { registry: TEST_REGISTRY, availableOptions: av, defaultsKnown: true });
    expect(tags).toEqual([]);
  });

  it('keeps showing chips for a song missing from an already-loaded catalog (defaults unknowable, not loading)', () => {
    // defaultsKnown: true (catalog HAS loaded) but no availableOptions/catalog
    // tempo/time-sig were resolved (song isn't in it) — this is the
    // pre-existing "can't tell if it's a default" case, distinct from the
    // loading window, and must keep showing chips.
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        tempoBpm: 130,
        options: { alternateChords: 'billevans' },
      },
    }), { registry: TEST_REGISTRY, defaultsKnown: true });
    expect(tags.map((t) => t.text)).toEqual(['130 bpm', 'Bill Evans chords']);
  });

  it('skips reserved keys that may have leaked into options', () => {
    const tags = historyCardTags(makeEntry({
      chartRendition: {
        title: 'Test', concertKey: 'c', octaveOffset: 0,
        options: {
          whatKey: 'd',
          whatClef: 'treble',
          lyricsLanguage: 'english',
          tempoBpm: '120',
          hideLyrics: true,
        },
      },
    }));
    expect(tags.map((t) => t.text)).toEqual(['hide lyrics']);
  });
});

describe('historyCardTags: a layout is one chip (#987)', () => {
  function tagsFor(options: Record<string, boolean | string>) {
    return historyCardTags(makeEntry({
      chartRendition: { title: 'Test', concertKey: 'c', octaveOffset: 0, options },
    }));
  }

  it('shows Compact as one toggle chip, not one per stored name', () => {
    const tags = tagsFor({ noManualBreaks: true, noManualPageBreaks: true });
    expect(tags.map((t) => [t.text, t.kind])).toEqual([['compact', 'toggle']]);
  });

  it('shows Extra compact as one chip when all three names are on', () => {
    const tags = tagsFor({ noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: true });
    expect(tags.map((t) => [t.text, t.kind])).toEqual([['extra compact', 'toggle']]);
  });

  it('shows no chip for Spacious (three false names)', () => {
    expect(tagsFor({ noManualBreaks: false, noManualPageBreaks: false, noSectionBreaks: false })).toEqual([]);
  });

  it('still yields exactly one chip for a stored combination that is not one of the three levels', () => {
    const tags = tagsFor({ noSectionBreaks: true });
    expect(tags.map((t) => t.text)).toEqual(['extra compact']);
  });

  it('puts the layout chip after the other option chips, whatever order the keys are stored in', () => {
    const tags = tagsFor({ noManualBreaks: true, noManualPageBreaks: true, hideLyrics: true, noIntro: true });
    expect(tags.map((t) => t.text)).toEqual(['hide lyrics', 'no intro', 'compact']);
  });
});

describe('historyCardTags: explicit chip kind (#585 final review)', () => {
  it('sets kind at every emit site and option on choices', () => {
    const tags = historyCardTags(
      makeEntry({
        chartRendition: {
          title: 'Test',
          concertKey: 'c',
          octaveOffset: 0,
          lyricsLanguage: 'french',
          tempoBpm: 130,
          timeSignature: '3/4',
          options: { hideLyrics: true, alternateChords: 'billevans' },
        },
      }),
      { registry: TEST_REGISTRY },
    );
    expect(tags.map((t) => [t.kind, t.option])).toEqual([
      ['language', undefined],
      ['tempo', undefined],
      ['timeSignature', undefined],
      ['toggle', undefined],
      ['choice', 'alternateChords'],
    ]);
  });
});
