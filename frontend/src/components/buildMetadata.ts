// Pure logic extracted from App.tsx buildMetadata for testability

import type { PdfMetadata } from '@/types/app';
import type { CropBounds } from '@/types/pdf';
import { normalizeAvailableOptions, type SongSummary } from '@/types/catalog';

interface GenerateResult {
  cached: boolean;
  generation_time_ms: number;
  crop?: CropBounds;
  /** renderChart's mark for a PDF engraved on this device (a viewer-owned blob URL). */
  engravedHere?: boolean;
}

/** Assemble PdfMetadata from a generate result + optional catalog entry */
export function buildMetadata(
  songTitle: string,
  key: string,
  clef: string,
  result: GenerateResult,
  catalogEntry?: SongSummary | null,
): PdfMetadata {
  return {
    songTitle: catalogEntry?.title ?? songTitle,
    songID: catalogEntry?.song_id,
    key,
    defaultKey: catalogEntry?.default_key ?? key,
    clef,
    cached: result.cached,
    generationTimeMs: result.generation_time_ms,
    crop: result.crop,
    songRange: catalogEntry?.low_note_midi && catalogEntry?.high_note_midi
      ? { low: catalogEntry.low_note_midi, high: catalogEntry.high_note_midi }
      : null,
    availableParams: catalogEntry?.available_params || [],
    availableOptions: normalizeAvailableOptions(catalogEntry?.available_options),
    presets: catalogEntry?.presets,
    hasLyrics: catalogEntry?.has_lyrics ?? true,
    format: catalogEntry?.format,
    tempoBpm: catalogEntry?.tempo_bpm ?? null,
    tempoStyle: catalogEntry?.tempo_style ?? null,
    tempoSource: catalogEntry?.tempo_source ?? null,
    timeSignature: catalogEntry?.time_signature ?? null,
    ...(result.engravedHere ? { engravedHere: true } : {}),
  };
}

/** Patch metadata with catalog tempo when catalog loads after song is already open */
export function patchMetadataWithCatalogTempo(
  metadata: PdfMetadata,
  catalog: SongSummary[],
): PdfMetadata | null {
  if (metadata.tempoBpm != null) return null; // already has tempo
  const entry = catalog.find(s => s.title === metadata.songTitle);
  if (entry?.tempo_bpm == null) return null; // catalog doesn't have tempo either
  return {
    ...metadata,
    tempoBpm: entry.tempo_bpm ?? null,
    tempoStyle: entry.tempo_style ?? null,
    tempoSource: entry.tempo_source ?? null,
    timeSignature: entry.time_signature ?? null,
  };
}
