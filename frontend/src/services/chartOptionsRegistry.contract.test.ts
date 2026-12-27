import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { FALLBACK } from './chartOptionsRegistry';

/**
 * Chart-option parameter contract — web half.
 *
 * Pins web's bundled fallback registry against
 * tests/fixtures/chart-param-contracts.json, the same file read by
 * test_chart_param_contracts.py (backend) and ChartParamContractTests.swift
 * (retired iOS app). Drift on any one surface turns the others red.
 *
 * The failure being prevented: the UI offers an option the backend will not
 * accept for a song, and the song fails to open with HTTP 400 "Invalid params
 * for this song" — which is how "Água de Beber (Water to Drink)" broke on the old iOS app
 * (it does not declare alternateChords).
 */

const FIXTURE = path.join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'chart-param-contracts.json');

type ParamSpec = { type: 'bool' | 'string'; scope: string; alwaysAllowed: boolean };
type Fixture = {
  params: Record<string, ParamSpec>;
  alwaysAllowed: string[];
  registryFallback: {
    options: { name: string; category: string; type: string; description: string; label?: string }[];
    choices: { option: string; name: string; description: string; label?: string }[];
  };
};

const fx: Fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));

describe('chart param contract (web)', () => {
  it('fallback options match the shared fixture exactly', () => {
    // Byte-for-byte, including order: the retired iOS app carried the same list, and a silent
    // divergence would have meant the two apps offered different chart options offline.
    expect(FALLBACK.options).toEqual(fx.registryFallback.options);
  });

  it('fallback choices match the shared fixture exactly', () => {
    expect(FALLBACK.choices).toEqual(fx.registryFallback.choices);
  });

  it('every offered option is a param the backend accepts', () => {
    for (const opt of FALLBACK.options) {
      expect(Object.keys(fx.params), `option "${opt.name}" is unknown to the backend`).toContain(
        opt.name
      );
    }
  });

  it('offered option types agree with the backend (toggle→bool, choice→string)', () => {
    for (const opt of FALLBACK.options) {
      const expected = opt.type === 'toggle' ? 'bool' : 'string';
      expect(fx.params[opt.name].type, `option "${opt.name}" has the wrong JSON type`).toBe(
        expected
      );
    }
  });

  it('every choice belongs to an offered choice-typed option', () => {
    const choiceOptions = new Set(
      FALLBACK.options.filter((o) => o.type === 'choice').map((o) => o.name)
    );
    for (const ch of FALLBACK.choices) {
      expect(choiceOptions, `choice "${ch.option}.${ch.name}" has no parent option`).toContain(
        ch.option
      );
    }
  });

  it('flags which offered options require per-song gating', () => {
    // Anything not always-allowed must be intersected with the song's
    // available_params before it goes on a generate request.
    const always = new Set(fx.alwaysAllowed);
    const gated = FALLBACK.options
      .map((o) => o.name)
      .filter((n) => !always.has(n))
      .sort();
    expect(gated).toEqual([
      'alternateChords',
      'lyricsLanguage',
      'noIntro',
      'petulaLyrics',
      'singerGender',
      'withPianoAndBass',
    ]);
  });
});
