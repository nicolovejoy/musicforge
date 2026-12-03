import { describe, it, expect } from 'vitest';
import { buildMetadata, patchMetadataWithCatalogTempo } from './buildMetadata';
import type { PdfMetadata } from '@/types/app';
import type { SongSummary } from '@/types/catalog';

function catalogEntry(overrides: Partial<SongSummary> = {}): SongSummary {
  return {
    title: 'Test Song',
    low_note_midi: 48,
    high_note_midi: 79,
    available_params: ['treble8'],
    tempo_bpm: 140,
    tempo_style: 'Swing',
    time_signature: '4/4',
    ...overrides,
  } as SongSummary;
}

const baseResult = { cached: true, generation_time_ms: 42 };

// ============================================================================
// buildMetadata
// ============================================================================

describe('buildMetadata', () => {
  it('marks a PDF engraved on this device as viewer-owned; a server PDF carries no mark at all', () => {
    expect(buildMetadata('Blues', 'c', 'treble', { ...baseResult, engravedHere: true }).engravedHere).toBe(true);
    expect(buildMetadata('Blues', 'c', 'treble', { ...baseResult, engravedHere: false })).not.toHaveProperty('engravedHere');
    expect(buildMetadata('Blues', 'c', 'treble', baseResult)).not.toHaveProperty('engravedHere');
  });

  it('assembles basic fields', () => {
    const m = buildMetadata('Blues', 'c', 'treble', baseResult);
    expect(m.songTitle).toBe('Blues');
    expect(m.key).toBe('c');
    expect(m.clef).toBe('treble');
    expect(m.cached).toBe(true);
    expect(m.generationTimeMs).toBe(42);
  });

  it('includes crop when present', () => {
    const crop = { top: 10, bottom: 90, left: 5, right: 95 };
    const m = buildMetadata('Song', 'g', 'treble', { ...baseResult, crop });
    expect(m.crop).toEqual(crop);
  });

  it('sets songRange from catalog entry midi notes', () => {
    const m = buildMetadata('Song', 'c', 'treble', baseResult, catalogEntry());
    expect(m.songRange).toEqual({ low: 48, high: 79 });
  });

  it('sets songRange to null when catalog entry lacks midi notes', () => {
    const m = buildMetadata('Song', 'c', 'treble', baseResult, catalogEntry({ low_note_midi: undefined, high_note_midi: undefined }));
    expect(m.songRange).toBeNull();
  });

  it('sets songRange to null when no catalog entry', () => {
    const m = buildMetadata('Song', 'c', 'treble', baseResult, null);
    expect(m.songRange).toBeNull();
  });

  it('includes tempo fields from catalog entry', () => {
    const m = buildMetadata('Song', 'c', 'treble', baseResult, catalogEntry());
    expect(m.tempoBpm).toBe(140);
    expect(m.tempoStyle).toBe('Swing');
    expect(m.timeSignature).toBe('4/4');
  });

  it('sets tempo fields to null when no catalog entry', () => {
    const m = buildMetadata('Song', 'c', 'treble', baseResult);
    expect(m.tempoBpm).toBeNull();
    expect(m.tempoStyle).toBeNull();
    expect(m.timeSignature).toBeNull();
  });

  // #328: the Listen button reads the reference recording off metadata.
  it('threads tempo_source from the catalog entry (and null when absent)', () => {
    const withSource = buildMetadata('Song', 'c', 'treble', baseResult, { ...catalogEntry(), tempo_source: 'Frank Sinatra 1956' });
    expect(withSource.tempoSource).toBe('Frank Sinatra 1956');
    expect(buildMetadata('Song', 'c', 'treble', baseResult, catalogEntry()).tempoSource).toBeNull();
    expect(buildMetadata('Song', 'c', 'treble', baseResult).tempoSource).toBeNull();
  });

  it('includes availableParams from catalog entry', () => {
    const m = buildMetadata('Song', 'c', 'treble', baseResult, catalogEntry({ available_params: ['treble8', 'boldChords'] }));
    expect(m.availableParams).toEqual(['treble8', 'boldChords']);
  });

  it('defaults availableParams to empty array', () => {
    const m = buildMetadata('Song', 'c', 'treble', baseResult, catalogEntry({ available_params: undefined }));
    expect(m.availableParams).toEqual([]);
  });

  it('uses provided clef', () => {
    const m = buildMetadata('Song', 'c', 'bass', baseResult);
    expect(m.clef).toBe('bass');
  });

  it('includes defaultKey from catalog entry', () => {
    const m = buildMetadata('Little Girl Blue', 'd', 'treble', baseResult, catalogEntry({ default_key: 'ef' }));
    expect(m.defaultKey).toBe('ef');
    expect(m.key).toBe('d'); // current viewing key is different from default
  });

  it('defaults defaultKey to viewing key when no catalog entry', () => {
    const m = buildMetadata('Song', 'g', 'treble', baseResult);
    expect(m.defaultKey).toBe('g');
  });

  it('defaults defaultKey to viewing key when catalog has no default_key', () => {
    const m = buildMetadata('Song', 'bf', 'treble', baseResult, catalogEntry({ default_key: undefined }));
    expect(m.defaultKey).toBe('bf');
  });

  // Regression: the real prod /api/v2/catalog payload for "Young at Heart"
  // (2026-07-29) — the Rosemary Clooney singer preset never showed as a
  // Chart Options chip. buildMetadata itself was always correct; the bug
  // was call sites (SongListItem, SetlistViewer) that hand-rolled a metadata
  // object instead of calling buildMetadata and dropped `presets`.
  it('passes presets through from catalog entry', () => {
    const presets = [
      { key: 'bf', octave: 0, subtitle: 'Standard Key', singers: [], isStandard: true, isAlternate: false, options: {} },
      { key: 'f', octave: 0, subtitle: 'Rosemary Clooney Key', singers: ['Rosemary Clooney'], isStandard: false, isAlternate: false, options: {} },
    ];
    const m = buildMetadata('Young at Heart', 'bf', 'treble', baseResult, catalogEntry({ presets }));
    expect(m.presets).toEqual(presets);
  });

  it('leaves presets undefined when no catalog entry', () => {
    const m = buildMetadata('Song', 'c', 'treble', baseResult);
    expect(m.presets).toBeUndefined();
  });
});

// ============================================================================
// patchMetadataWithCatalogTempo
// ============================================================================

describe('patchMetadataWithCatalogTempo', () => {
  const baseMeta: PdfMetadata = {
    songTitle: 'Blues in C',
    key: 'c',
    defaultKey: 'c',
    clef: 'treble',
    cached: true,
    generationTimeMs: 50,
    tempoBpm: null,
    tempoStyle: null,
    timeSignature: null,
  };

  it('patches tempo when metadata has no tempo and catalog has it', () => {
    const catalog = [catalogEntry({ title: 'Blues in C', tempo_bpm: 120, tempo_style: 'Swing', time_signature: '4/4' })];
    const result = patchMetadataWithCatalogTempo(baseMeta, catalog);
    expect(result).not.toBeNull();
    expect(result!.tempoBpm).toBe(120);
    expect(result!.tempoStyle).toBe('Swing');
    expect(result!.timeSignature).toBe('4/4');
  });

  it('returns null when metadata already has tempo', () => {
    const metaWithTempo = { ...baseMeta, tempoBpm: 140 };
    const catalog = [catalogEntry({ title: 'Blues in C', tempo_bpm: 120 })];
    expect(patchMetadataWithCatalogTempo(metaWithTempo, catalog)).toBeNull();
  });

  it('returns null when catalog does not have the song', () => {
    const catalog = [catalogEntry({ title: 'Other Song', tempo_bpm: 120 })];
    expect(patchMetadataWithCatalogTempo(baseMeta, catalog)).toBeNull();
  });

  it('returns null when catalog song has no tempo', () => {
    const catalog = [catalogEntry({ title: 'Blues in C', tempo_bpm: undefined })];
    expect(patchMetadataWithCatalogTempo(baseMeta, catalog)).toBeNull();
  });

  it('preserves all other metadata fields', () => {
    const catalog = [catalogEntry({ title: 'Blues in C', tempo_bpm: 100 })];
    const result = patchMetadataWithCatalogTempo(baseMeta, catalog)!;
    expect(result.songTitle).toBe('Blues in C');
    expect(result.key).toBe('c');
    expect(result.clef).toBe('treble');
    expect(result.cached).toBe(true);
  });
});
