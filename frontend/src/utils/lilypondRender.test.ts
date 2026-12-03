import { describe, it, expect } from 'vitest';
import { catalogBaseOctave, extractRefrainKey, lilypondRenderInput, renderInstrumentFor } from './lilypondRender';
import type { Instrument, SongSummary } from '@/types/catalog';

const piano: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };
const alto: Instrument = { id: 'alto-sax', label: 'Alto Sax', transposition: 'Eb', clef: 'treble' };
const bass: Instrument = { id: 'bass', label: 'Bass', transposition: 'C', clef: 'bass' };

describe('extractRefrainKey (mirrors render_lilypond.extract_refrain_key)', () => {
  it('reads the Core file\'s own key', () => {
    expect(extractRefrainKey('refrainKey = bf\n')).toBe('bf');
    expect(extractRefrainKey('x = 1\nrefrainKey=ef')).toBe('ef');
  });

  it('falls back to c when the file names none, or a key the backend would not accept', () => {
    expect(extractRefrainKey('melody = { c4 }')).toBe('c');
    expect(extractRefrainKey('refrainKey = ees')).toBe('c');
    expect(extractRefrainKey('refrainKey = abcdefghij')).toBe('c');
    expect(extractRefrainKey('')).toBe('c');
  });
});

describe('renderInstrumentFor', () => {
  it('maps a concert-pitch player to Standard Key and passes Bb/Eb through', () => {
    expect(renderInstrumentFor(piano)).toBe('Standard Key');
    expect(renderInstrumentFor(alto)).toBe('Eb');
  });
});

describe('lilypondRenderInput', () => {
  it('carries the player clef and a bare request when nothing else is set', () => {
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: 0 }, bass)).toEqual({
      lySource: 'core', concertKey: 'g', clef: 'bass', octaveOffset: 0, instrument: 'Standard Key',
    });
  });

  it('passes an explicit whatClef rendition param through and adds none of its own', () => {
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: 0, params: { whatClef: 'alto' } }, piano).params)
      .toEqual({ whatClef: 'alto' });
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: 0 }, piano)).not.toHaveProperty('params');
  });

  it('carries availableParams through, not into params', () => {
    const input = lilypondRenderInput(
      'core', { concertKey: 'g', octaveOffset: 0, params: { alternateChords: 'bebop' } }, piano, 0, ['alternateChords'],
    );
    expect(input.availableParams).toEqual(['alternateChords']);
    expect(input.params).toEqual({ alternateChords: 'bebop' });
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: 0 }, piano)).not.toHaveProperty('availableParams');
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: 0 }, piano, 0, null)).not.toHaveProperty('availableParams');
  });
});

// #684: Eric's static wrapper carries a per-song base octave (`whatKey = c'`)
// that a Core alone cannot. The catalog already serves it as `whatkey_octave`
// with the song's chart id, so a Drive-held copy finds it by the same id.
describe('catalogBaseOctave', () => {
  const hosted = (chartId: string, whatkeyOctave: unknown, songId = '2024-01-01T00:00:00.000000Z') =>
    ({ title: chartId, default_key: 'c', format: 'standard', song_id: songId, chart_id: chartId, whatkey_octave: whatkeyOctave }) as SongSummary;
  const drive = (chartId: string) =>
    ({ title: chartId, default_key: 'c', format: 'lilypond', song_id: 'drv:f1', ly_file_id: 'f1', chart_id: chartId }) as SongSummary;

  const catalog = [
    hosted('neonscribe/let-s-get-lost', 1),
    hosted('neonscribe/fever', -1),
    hosted('neonscribe/all-of-me', 0),
    drive('neonscribe/let-s-get-lost'),
  ];

  it('reads the catalog song with the same chart id', () => {
    expect(catalogBaseOctave('neonscribe/let-s-get-lost', catalog)).toBe(1);
    expect(catalogBaseOctave('neonscribe/fever', catalog)).toBe(-1);
    expect(catalogBaseOctave('neonscribe/all-of-me', catalog)).toBe(0);
  });

  it('is 0 with no chart id or no catalog match (today\'s behaviour)', () => {
    expect(catalogBaseOctave(undefined, catalog)).toBe(0);
    expect(catalogBaseOctave(null, catalog)).toBe(0);
    expect(catalogBaseOctave('', catalog)).toBe(0);
    expect(catalogBaseOctave('nico/my-own-chart', catalog)).toBe(0);
    expect(catalogBaseOctave('neonscribe/fever', [])).toBe(0);
  });

  it('never reads a Drive holding as the catalog song', () => {
    const onlyDrive = [{ ...drive('neonscribe/x'), whatkey_octave: 1 } as SongSummary];
    expect(catalogBaseOctave('neonscribe/x', onlyDrive)).toBe(0);
  });

  it('finds the octave through the merged row when Drive won (the Drive row carries its hosted twin)', () => {
    const merged = [{ ...drive('neonscribe/fever'), whatkey_octave: -1, hosted_twin: { song_id: 'S', title: 'Fever' } } as SongSummary];
    expect(catalogBaseOctave('neonscribe/fever', merged)).toBe(-1);
  });

  it('is 0 for a value the render route would refuse', () => {
    for (const bad of [3, -3, 1.5, '1', null, undefined, true]) {
      expect(catalogBaseOctave('neonscribe/x', [hosted('neonscribe/x', bad)])).toBe(0);
    }
  });
});

describe('lilypondRenderInput base octave (#684)', () => {
  it('carries a nonzero base octave as its own field, leaving the user\'s octave alone', () => {
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: -1 }, piano, 1)).toEqual({
      lySource: 'core', concertKey: 'g', clef: 'treble', octaveOffset: -1, instrument: 'Standard Key', baseOctave: 1,
    });
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: 0 }, piano, -1).baseOctave).toBe(-1);
  });

  it('omits it at 0 or when not given, so the request is today\'s', () => {
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: 0 }, piano, 0)).not.toHaveProperty('baseOctave');
    expect(lilypondRenderInput('core', { concertKey: 'g', octaveOffset: 0 }, piano)).not.toHaveProperty('baseOctave');
  });
});
