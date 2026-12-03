import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  __resetChartOptionsRegistryCache,
  describeChoice,
  FALLBACK,
  getChartOptionsRegistry,
  getChoicesForOption,
  getOptionDef,
  optionLabel,
} from './chartOptionsRegistry';
import type { ChartOptionsRegistry } from '@/types/catalog';

describe('chartOptionsRegistry', () => {
  beforeEach(() => {
    __resetChartOptionsRegistryCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns parsed JSON when the endpoint succeeds', async () => {
    const stub: ChartOptionsRegistry = {
      options: [{ name: 'foo', category: 'chords', type: 'toggle', description: 'Foo' }],
      choices: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => stub }),
    );

    const result = await getChartOptionsRegistry();
    expect(result).toEqual(stub);
  });

  it('falls back to the static fixture when the endpoint returns non-OK', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) }),
    );

    const result = await getChartOptionsRegistry();
    // Fixture has at minimum hideLyrics and alternateChords — both load-bearing for the modal
    expect(getOptionDef(result, 'hideLyrics')).toBeDefined();
    expect(getOptionDef(result, 'alternateChords')).toBeDefined();
    expect(getChoicesForOption(result, 'alternateChords').length).toBeGreaterThan(0);
  });

  it('falls back to the static fixture when fetch throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));

    const result = await getChartOptionsRegistry();
    expect(getOptionDef(result, 'hideLyrics')).toBeDefined();
  });

  it('caches the result across calls (only one fetch)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ options: [], choices: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await getChartOptionsRegistry();
    await getChartOptionsRegistry();
    await getChartOptionsRegistry();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe('describeChoice', () => {
    const registry: ChartOptionsRegistry = {
      options: [],
      choices: [
        { option: 'alternateChords', name: 'billevans', description: 'Bill Evans' },
        { option: 'singerGender', name: 'male', description: 'Male', label: 'Male singer' },
      ],
    };

    it('returns the description when found', () => {
      expect(describeChoice(registry, 'alternateChords', 'billevans')).toBe('Bill Evans');
    });

    it('prefers label over description when present', () => {
      expect(describeChoice(registry, 'singerGender', 'male')).toBe('Male singer');
    });

    it('falls back to the raw name when not found', () => {
      expect(describeChoice(registry, 'alternateChords', 'mystery')).toBe('mystery');
    });
  });

  describe('optionLabel', () => {
    const registry: ChartOptionsRegistry = {
      options: [
        { name: 'alternateChords', category: 'chords', type: 'choice', description: 'Choose a different set of chords', label: 'Chords' },
        { name: 'noLabel', category: 'structure', type: 'toggle', description: 'Help text only' },
      ],
      choices: [],
    };

    it('prefers label over description', () => {
      expect(optionLabel(registry, 'alternateChords')).toBe('Chords');
    });

    it('falls back to description when no label', () => {
      expect(optionLabel(registry, 'noLabel')).toBe('Help text only');
    });

    it('falls back to the raw name when option is unknown', () => {
      expect(optionLabel(registry, 'mystery')).toBe('mystery');
    });
  });

  describe('#191: bundled FALLBACK never surfaces a bare chord-set code', () => {
    it('resolves the "hlrb" code to a full human-readable name', () => {
      expect(describeChoice(FALLBACK, 'alternateChords', 'hlrb')).toContain('Hal Leonard');
      expect(describeChoice(FALLBACK, 'alternateChords', 'hlrb')).not.toBe('hlrb');
    });

    it('resolves every offline alternateChords choice to something other than its own code', () => {
      const alt = getChoicesForOption(FALLBACK, 'alternateChords');
      expect(alt.length).toBeGreaterThan(1);
      for (const c of alt) {
        expect(describeChoice(FALLBACK, 'alternateChords', c.name)).not.toBe(c.name);
      }
    });
  });
});
