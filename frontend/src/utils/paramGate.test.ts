import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { filterParamsForSong, allowedParamsForSong, ALWAYS_ALLOWED_PARAMS } from './paramGate';

/**
 * Param-gating contract — web half of #277's fix.
 *
 * Driven by tests/fixtures/chart-param-contracts.json, the same fixture
 * consumed by chartOptionsRegistry.contract.test.ts (web), the backend
 * pytest suite, and (once) the iOS XCTest suite. The 6 per-song params below are
 * pinned there under "flags which offered options require per-song gating" —
 * this file is the enforcement side, that one is the vocabulary side.
 */

const FIXTURE = path.join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'chart-param-contracts.json');

type Fixture = { alwaysAllowed: string[] };
const fx: Fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));

const GATED_PARAMS = [
  'alternateChords',
  'lyricsLanguage',
  'noIntro',
  'petulaLyrics',
  'singerGender',
  'withPianoAndBass',
];

describe('filterParamsForSong', () => {
  it('fixture alwaysAllowed matches ALWAYS_ALLOWED_PARAMS', () => {
    expect([...ALWAYS_ALLOWED_PARAMS].sort()).toEqual([...fx.alwaysAllowed].sort());
  });

  it('strips a per-song param the song does not declare', () => {
    for (const name of GATED_PARAMS) {
      const result = filterParamsForSong({ [name]: 'x' }, []);
      expect(result, `"${name}" should be stripped when undeclared`).toEqual({});
    }
  });

  it('keeps a per-song param the song declares', () => {
    for (const name of GATED_PARAMS) {
      const result = filterParamsForSong({ [name]: 'x' }, [name]);
      expect(result, `"${name}" should survive when declared`).toEqual({ [name]: 'x' });
    }
  });

  it('always keeps ALWAYS_ALLOWED_PARAMS regardless of availableParams', () => {
    for (const name of ALWAYS_ALLOWED_PARAMS) {
      const result = filterParamsForSong({ [name]: 'x' }, []);
      expect(result, `"${name}" is always-allowed`).toEqual({ [name]: 'x' });
    }
  });

  it('unions ALWAYS_ALLOWED_PARAMS even if a stale availableParams source omits them', () => {
    // Defensive floor: the backend already unions ALWAYS_ALLOWED_PARAMS into
    // available_params, but a partial/cached catalog row shouldn't be able
    // to strip a universally-safe param.
    const result = filterParamsForSong(
      { hideLyrics: true, alternateChords: 'billevans' },
      ['lyricsLanguage'],
    );
    expect(result).toEqual({ hideLyrics: true });
  });

  it('fails open when availableParams is undefined', () => {
    const params = { alternateChords: 'billevans', hideLyrics: true };
    expect(filterParamsForSong(params, undefined)).toEqual(params);
  });

  it('fails open when availableParams is null', () => {
    const params = { alternateChords: 'billevans' };
    expect(filterParamsForSong(params, null)).toEqual(params);
  });

  it('passes undefined params through unchanged', () => {
    expect(filterParamsForSong(undefined, [])).toBeUndefined();
  });

  it('drops nothing when availableParams already declares everything requested', () => {
    const params = { lyricsLanguage: 'portuguese', hideLyrics: true };
    expect(filterParamsForSong(params, ['lyricsLanguage'])).toEqual(params);
  });

  it('Água de Beber regression: a stored alternateChords is dropped when the song only declares lyricsLanguage', () => {
    // Reproduces the exact bug shape from docs/archive.md: the
    // stored rendition carries an orphaned alternateChords choice, the song
    // (post-Eric-edit) now only declares lyricsLanguage.
    const storedParams = { alternateChords: 'billevans', lyricsLanguage: 'portuguese' };
    const songAvailableParams = ['lyricsLanguage'];
    const result = filterParamsForSong(storedParams, songAvailableParams);
    expect(result).toEqual({ lyricsLanguage: 'portuguese' });
    expect(result).not.toHaveProperty('alternateChords');
  });
});

/**
 * allowedParamsForSong — the union that fixes the 94-song regression the
 * retired iOS twin found: available_params alone is the RAW legacy list, but the
 * backend's generate-time validation (app.py:1291-1298, the Stage-4
 * Customizer merge) also unions in available_options.toggles and the keys
 * of available_options.choices. Gating on available_params alone strips a
 * legitimately-accepted, user-chosen option on those songs (e.g. All of Me,
 * which declares alternateChords ONLY through available_options.choices).
 */
describe('allowedParamsForSong', () => {
  it('All of Me shape: a param present only in available_options.choices survives the gate', () => {
    // available_params does NOT list alternateChords — only choices does.
    const song = {
      available_params: ['lyricsLanguage'],
      available_options: { toggles: [], choices: { alternateChords: ['halleonard', 'billevans'] } },
    };
    const allowed = allowedParamsForSong(song);
    const result = filterParamsForSong({ alternateChords: 'billevans' }, allowed);
    expect(result).toEqual({ alternateChords: 'billevans' });
  });

  it('a param present only in available_options.toggles survives the gate', () => {
    const song = {
      available_params: [],
      available_options: { toggles: ['noIntro'], choices: {} },
    };
    const allowed = allowedParamsForSong(song);
    const result = filterParamsForSong({ noIntro: true }, allowed);
    expect(result).toEqual({ noIntro: true });
  });

  it('strips a param present in neither available_params nor available_options', () => {
    const song = {
      available_params: ['lyricsLanguage'],
      available_options: { toggles: ['noIntro'], choices: {} },
    };
    const allowed = allowedParamsForSong(song);
    const result = filterParamsForSong({ alternateChords: 'billevans' }, allowed);
    expect(result).toEqual({});
  });

  it('unions available_params, toggles, and choices keys together', () => {
    const song = {
      available_params: ['lyricsLanguage'],
      available_options: { toggles: ['noIntro'], choices: { alternateChords: ['halleonard'] } },
    };
    expect(new Set(allowedParamsForSong(song))).toEqual(
      new Set(['lyricsLanguage', 'noIntro', 'alternateChords', ...ALWAYS_ALLOWED_PARAMS]),
    );
  });

  it('always includes ALWAYS_ALLOWED_PARAMS in the result', () => {
    const song = { available_params: [], available_options: null };
    const allowed = allowedParamsForSong(song);
    for (const p of ALWAYS_ALLOWED_PARAMS) {
      expect(allowed).toContain(p);
    }
  });

  it('fails open (returns null) when the song is null/undefined', () => {
    expect(allowedParamsForSong(null)).toBeNull();
    expect(allowedParamsForSong(undefined)).toBeNull();
  });

  it('fails open (returns null) when neither field is present', () => {
    expect(allowedParamsForSong({})).toBeNull();
    expect(allowedParamsForSong({ available_params: undefined, available_options: undefined })).toBeNull();
  });

  it('does not fail open when available_params is an empty array (declared, zero per-song params)', () => {
    const allowed = allowedParamsForSong({ available_params: [], available_options: null });
    expect(allowed).not.toBeNull();
    expect(filterParamsForSong({ alternateChords: 'billevans' }, allowed)).toEqual({});
  });

  it('tolerates a song with available_options but missing toggles/choices keys', () => {
    // Backend comment: a Customizer block may omit one of toggles/choices.
    const song = { available_params: ['lyricsLanguage'], available_options: { toggles: ['noIntro'] } as never };
    expect(() => allowedParamsForSong(song)).not.toThrow();
    expect(allowedParamsForSong(song)).toContain('noIntro');
  });
});
