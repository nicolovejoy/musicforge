/**
 * PerSongPrefs Firestore-side tests (Phase 1, #223/#240): the dual-write
 * transition itself — set()/clear() must touch every key in writeKeys(ref)
 * in one updateDoc call. Keying policy is covered in perSongPrefsLogic.test.ts;
 * this file proves the Firestore wiring honors it.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  deleteField: vi.fn(() => 'DELETE_FIELD'),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  FieldPath: class {
    segments: string[];
    constructor(...segments: string[]) {
      this.segments = segments;
    }
  },
}));

import { updateDoc } from 'firebase/firestore';
import { set, clear, resetAll, resetEverything, setChordNames, setPreferredKey, setPreferredVersion } from './perSongPrefs';

const SONG_ID = '2024-01-01T00:00:00.000000Z';
const TITLE = 'St. Thomas';

describe('perSongPrefs dual-write', () => {
  it('set() writes the same value to storageKey and compatKey in one updateDoc call', async () => {
    await set('uid1', 'preferredKey', { songID: SONG_ID, title: TITLE }, 'ef');

    expect(updateDoc).toHaveBeenCalledTimes(1);
    const [, ...fieldsAndValues] = vi.mocked(updateDoc).mock.calls[0];
    expect(fieldsAndValues).toEqual([
      { segments: ['preferredKeys', SONG_ID] },
      'ef',
      { segments: ['preferredKeys', TITLE] },
      'ef',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('set() writes only the title key for a songID-less song', async () => {
    await set('uid1', 'preferredKey', { title: 'My Tune' }, 'g');

    const [, ...fieldsAndValues] = vi.mocked(updateDoc).mock.calls.at(-1)!;
    expect(fieldsAndValues).toEqual([
      { segments: ['preferredKeys', 'My Tune'] },
      'g',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('clear() deletes both storageKey and compatKey', async () => {
    await clear('uid1', 'preferredKey', { songID: SONG_ID, title: TITLE });

    const [, ...fieldsAndValues] = vi.mocked(updateDoc).mock.calls.at(-1)!;
    expect(fieldsAndValues).toEqual([
      { segments: ['preferredKeys', SONG_ID] },
      'DELETE_FIELD',
      { segments: ['preferredKeys', TITLE] },
      'DELETE_FIELD',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('resetAll() deletes both keys for every song-keyed aspect', async () => {
    await resetAll('uid1', { songID: SONG_ID, title: TITLE });

    const [, ...fieldsAndValues] = vi.mocked(updateDoc).mock.calls.at(-1)!;
    // 5 song-keyed aspects x 2 keys x (path, value) + trailing updatedAt/ts.
    expect(fieldsAndValues).toHaveLength(5 * 2 * 2 + 2);
    const paths = fieldsAndValues.filter((_, i) => i % 2 === 0 && i < fieldsAndValues.length - 2);
    expect(paths).toEqual(
      expect.arrayContaining([
        { segments: ['preferredKeys', SONG_ID] },
        { segments: ['preferredKeys', TITLE] },
        { segments: ['metronomeSettings', SONG_ID] },
        { segments: ['metronomeSettings', TITLE] },
        { segments: ['preferredLyricsLanguages', SONG_ID] },
        { segments: ['preferredLyricsLanguages', TITLE] },
        { segments: ['barstockSongPrefs', SONG_ID] },
        { segments: ['barstockSongPrefs', TITLE] },
        { segments: ['barstockChordNames', SONG_ID] },
        { segments: ['barstockChordNames', TITLE] },
      ]),
    );
  });
});

describe('setChordNames (#1074)', () => {
  const lastWrite = () => {
    const [, ...fieldsAndValues] = vi.mocked(updateDoc).mock.calls.at(-1)!;
    return fieldsAndValues;
  };

  it('numerals stores \'numerals\' on the songID key and the title key', async () => {
    await setChordNames('uid1', { songID: SONG_ID, title: 'Sunny' }, 'numerals');
    expect(lastWrite()).toEqual([
      { segments: ['barstockChordNames', SONG_ID] },
      'numerals',
      { segments: ['barstockChordNames', 'Sunny'] },
      'numerals',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('letters clears both keys (sparse: letters is no entry)', async () => {
    await setChordNames('uid1', { songID: SONG_ID, title: 'Sunny' }, 'letters');
    expect(lastWrite()).toEqual([
      { segments: ['barstockChordNames', SONG_ID] },
      'DELETE_FIELD',
      { segments: ['barstockChordNames', 'Sunny'] },
      'DELETE_FIELD',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('a songID-less chart is keyed by its title alone', async () => {
    await setChordNames('uid1', { title: 'My Tune' }, 'numerals');
    expect(lastWrite()).toEqual([
      { segments: ['barstockChordNames', 'My Tune'] },
      'numerals',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('the reset of every chart clears the map too', async () => {
    await resetEverything('uid1');
    const [, fields] = vi.mocked(updateDoc).mock.calls.at(-1)!;
    expect(fields).toMatchObject({ barstockChordNames: 'DELETE_FIELD' });
  });
});

describe('setPreferredVersion (chart import Phase 3)', () => {
  const lastWrite = () => vi.mocked(updateDoc).mock.calls.at(-1)!.slice(1);

  it('pins a song id under the group key, with updatedAt and nothing else', async () => {
    await setPreferredVersion('uid1', 'autumn leaves', 'drv:a');
    expect(lastWrite()).toEqual([
      { segments: ['preferredVersions', 'autumn leaves'] },
      'drv:a',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('null clears the pin', async () => {
    await setPreferredVersion('uid1', 'autumn leaves', null);
    expect(lastWrite()).toEqual([
      { segments: ['preferredVersions', 'autumn leaves'] },
      'DELETE_FIELD',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('the reset of every chart clears the map too', async () => {
    await resetEverything('uid1');
    const [, fields] = vi.mocked(updateDoc).mock.calls.at(-1)!;
    expect(fields).toMatchObject({ preferredVersions: 'DELETE_FIELD' });
  });
});

/**
 * #275: the sparse-clear used to compare raw strings, so the barstock viewer's
 * chart form ('Am') never matched the catalog's API form ('am') and a barstock
 * song's entry could only accumulate. Both halves of the dual-write have to be
 * deleted, or the title fallback resurrects the stale one.
 */
describe('setPreferredKey (#275 form-insensitive sparse clear)', () => {
  const paths = () => {
    const [, ...fieldsAndValues] = vi.mocked(updateDoc).mock.calls.at(-1)!;
    return fieldsAndValues;
  };

  it('clears BOTH dual-write keys when a barstock chart is set back to its own key', async () => {
    // Sunny: catalog default 'am', the barstock picker emits chart form 'Am'.
    await setPreferredKey('uid1', { songID: SONG_ID, title: 'Sunny' }, 'Am', 'am');

    expect(paths()).toEqual([
      { segments: ['preferredKeys', SONG_ID] },
      'DELETE_FIELD',
      { segments: ['preferredKeys', 'Sunny'] },
      'DELETE_FIELD',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('clears when a mode-less pick lands on a minor song standard key', async () => {
    await setPreferredKey('uid1', { songID: SONG_ID, title: 'Sunny' }, 'a', 'am');

    expect(paths()).toEqual([
      { segments: ['preferredKeys', SONG_ID] },
      'DELETE_FIELD',
      { segments: ['preferredKeys', 'Sunny'] },
      'DELETE_FIELD',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('stores a real transpose as canonical API form carrying the song mode', async () => {
    await setPreferredKey('uid1', { songID: SONG_ID, title: 'Sunny' }, 'C', 'am');

    expect(paths()).toEqual([
      { segments: ['preferredKeys', SONG_ID] },
      'cm',
      { segments: ['preferredKeys', 'Sunny'] },
      'cm',
      'updatedAt',
      'SERVER_TS',
    ]);
  });

  it('leaves a major song alone', async () => {
    await setPreferredKey('uid1', { songID: SONG_ID, title: 'Lush Life' }, 'Bb', 'c');

    expect(paths()).toEqual([
      { segments: ['preferredKeys', SONG_ID] },
      'bf',
      { segments: ['preferredKeys', 'Lush Life'] },
      'bf',
      'updatedAt',
      'SERVER_TS',
    ]);
  });
});
