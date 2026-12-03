// Setlist interchange format (.musicforge.json)
// Export/import setlists as human-readable JSON files.

import type { Setlist, SetlistItem } from '@/types/setlist';
import { resolveItemKey, resolveItemLyricsLanguage, resolveItemExtraParams, resolveItemTempoBpm, resolveItemTimeSignature, resolveItemOctaveOffset } from '@/types/setlist';
import type { SongMetronomeSettings } from '@/types/userProfile';
import type { SongSummary } from '@/types/catalog';
import { resolveCatalogEntry } from './catalogResolve';
import { apiKeyToAscii, asciiKeyToApi } from './keyConvert';
import { resolveEntry } from '@/services/perSongPrefsLogic';
import { isCanonicalChartId } from './bundleManifest';
import { isDriveSongId } from '@/types/chartRef';

// --- Interchange format types ---

interface InterchangeSongObject {
  /**
   * Version 3 (bundle redesign, 2026-10-03): the canonical `publisher/song-id`
   * of the Drive-held chart this item plays. The recipient resolves it through
   * their own Drive; the exporter's `drv:` id travels too but means nothing on
   * the far side. Catalog songs never carry one — both sides resolve them from
   * the same catalog by `songID`.
   */
  chartId?: string;
  title: string;
  /** Stable catalog song id (#88) — best-effort; absent on items that predate
   *  the songID rollout or reference unstamped charts. Consumers should join
   *  on it when present and fall back to title. */
  songID?: string;
  key?: string;
  octave?: number;
  notes?: string;
  language?: string;
  params?: Record<string, string | boolean>;
  tempoBPM?: number;
  tempoIndication?: string;
  timeSignature?: string;
}

interface InterchangeBreak {
  break: true;
}

type InterchangeEntry = InterchangeSongObject | InterchangeBreak;

interface InterchangeSetlist {
  format: string;
  version: number;
  name: string;
  group?: string;
  exportedAt: string;
  songs: InterchangeEntry[];
}

// --- Export ---

function itemToEntry(
  item: SetlistItem,
  metronomeSettings?: Record<string, SongMetronomeSettings>,
  catalog?: readonly SongSummary[],
  chartIds?: ReadonlyMap<string, string>,
): InterchangeEntry {
  if (item.isSetBreak) {
    return { break: true };
  }

  const entry: InterchangeSongObject = { title: item.songTitle };
  // In bundle mode (a chart-id map was given) a `drv:` songID is a file id in
  // the EXPORTER's Drive: it means nothing to the recipient and is not theirs
  // to see, so it stays home. Catalog songIDs always travel.
  const isExporterDriveId = chartIds !== undefined && isDriveSongId(item.songID);
  if (item.songID && !isExporterDriveId) entry.songID = item.songID;
  // A held chart's id comes from the map. In bundle mode a missing-chart row
  // (an earlier import: chartId, no songID) passes its own id on, so the next
  // recipient's row still says which chart it is. Plain JSON never carries one.
  const chartId = item.songID
    ? chartIds?.get(item.songID)
    : chartIds !== undefined && item.chartId && isCanonicalChartId(item.chartId) ? item.chartId : undefined;
  if (chartId) entry.chartId = chartId;
  const key = resolveItemKey(item);
  if (key) entry.key = apiKeyToAscii(key);
  const octave = resolveItemOctaveOffset(item);
  if (octave) entry.octave = octave;
  if (item.notes) entry.notes = item.notes;
  const language = resolveItemLyricsLanguage(item);
  if (language) entry.language = language;
  const extraParams = resolveItemExtraParams(item);
  if (extraParams) entry.params = extraParams;

  // Effective tempo: item override (performance context) → per-song metronome
  // settings → catalog default. Consumers (split-recording) read this as the
  // target BPM for the song, so export it even when nothing was overridden.
  const itemBpm = resolveItemTempoBpm(item);
  if (itemBpm) {
    entry.tempoBPM = itemBpm;
  } else {
    // #223 Phase 1: songID-first with title fallback, same resolution as the
    // per-song-prefs store (metronomeSettings is written under that keying).
    const songSettings = resolveEntry(metronomeSettings, { songID: item.songID, title: item.songTitle });
    if (songSettings?.bpm) {
      entry.tempoBPM = songSettings.bpm;
    } else if (catalog) {
      const catalogBpm = resolveCatalogEntry(catalog, item)?.tempo_bpm;
      if (catalogBpm) entry.tempoBPM = catalogBpm;
    }
  }
  const itemTimeSig = resolveItemTimeSignature(item);
  if (itemTimeSig) entry.timeSignature = itemTimeSig;

  return entry;
}

/**
 * `chartIds`, a map from `drv:` songID to canonical `publisher/song-id`, turns
 * this into a version 3 export: the setlist half of a bundle, whose Drive-held
 * items name their chart by canonical id. Without it the output is
 * byte-for-byte the v1 file it has always been, so a catalog-only setlist
 * keeps exporting as a plain `.musicforge.json`. With it, every `drv:` songID
 * is omitted (the exporter's own file ids); an empty map gives a v1 file with
 * those ids stripped.
 */
export function exportSetlist(
  setlist: Setlist,
  groupName?: string,
  metronomeSettings?: Record<string, SongMetronomeSettings>,
  catalog?: readonly SongSummary[],
  chartIds?: ReadonlyMap<string, string>,
): InterchangeSetlist {
  const songs = setlist.items.map(item => itemToEntry(item, metronomeSettings, catalog, chartIds));
  const hasChartIds = songs.some(song => isSongObject(song) && song.chartId !== undefined);
  return {
    format: 'musicforge-setlist',
    version: hasChartIds ? 3 : 1,
    name: setlist.name,
    ...(groupName ? { group: groupName } : {}),
    exportedAt: new Date().toISOString(),
    songs,
  };
}

// --- Import ---

export interface ImportedSetlistItem {
  songTitle: string;
  /** Stable catalog song id (#88), when the file carried one. */
  songID?: string | null;
  concertKey: string | null;
  octaveOffset: number;
  notes: string | null;
  isSetBreak?: boolean;
  lyricsLanguage?: string;
  params?: Record<string, string | boolean>;
  /**
   * Version 3: the canonical `publisher/song-id` of the Drive-held chart. Kept
   * on an item the recipient cannot resolve, so the row can say which chart
   * is missing.
   */
  chartId?: string;
}

export interface ImportedSetlist {
  /** The `version` the file declared: 1 for a plain JSON setlist; 2 (#577 design, never shipped) or 3 for the setlist half of a bundle. */
  version: number;
  name: string;
  group?: string;
  items: ImportedSetlistItem[];
  tempoOverrides: Record<string, number>;
}

/** What the plain-JSON import tells someone who unzipped a bundle and picked the JSON out of it. */
export const BUNDLE_JSON_ONLY_MESSAGE =
  'This is the setlist half of a MusicForge bundle. Import the .musicforge.zip file instead — the charts travel inside it.';

/**
 * Whether the plain-JSON import path may take this file. A version 2 or 3 file
 * is half a bundle: its `drv:` ids are file ids in the EXPORTER's Drive, which the
 * importer cannot read, and the bytes only exist inside the zip. Importing it
 * on its own would write a setlist of dead pointers, so the JSON path refuses
 * it and says where the charts are. Version 1 is unaffected.
 *
 * Returns the message to show, or null when the file is fine to import.
 */
export function jsonOnlyImportRefusal(parsed: Pick<ImportedSetlist, 'version'>): string | null {
  return parsed.version >= 2 ? BUNDLE_JSON_ONLY_MESSAGE : null;
}

function isBreak(entry: unknown): entry is InterchangeBreak {
  return typeof entry === 'object' && entry !== null && 'break' in entry;
}

function isSongObject(entry: unknown): entry is InterchangeSongObject {
  return typeof entry === 'object' && entry !== null && 'title' in entry;
}

/** A chartId from an untrusted file. A malformed one is ignored, not thrown on:
 *  the rest of the setlist is still worth importing, and the item lands as missing. */
function isValidChartId(chartId: unknown): chartId is string {
  return typeof chartId === 'string' && isCanonicalChartId(chartId);
}

/** Parse "Title - Key" or "Title" string shorthand (backward compat with v1 exports) */
function parseStringEntry(s: string): ImportedSetlistItem {
  const dashIndex = s.lastIndexOf(' - ');
  if (dashIndex >= 0) {
    const title = s.slice(0, dashIndex);
    const key = s.slice(dashIndex + 3);
    return { songTitle: title, concertKey: asciiKeyToApi(key), octaveOffset: 0, notes: null };
  }
  return { songTitle: s, concertKey: null, octaveOffset: 0, notes: null };
}

/** Keys that must never be copied from a stranger's file: `Object.assign` uses
 *  [[Set]], so a `__proto__` key in the JSON re-parents the params object. */
const UNSAFE_PARAM_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Copy params key by key instead of `Object.assign`-ing an object a stranger
 * fed us. A param is a rendition aspect — a key, a clef, a boolean toggle —
 * so anything that is not a string or a boolean is dropped rather than
 * carried into a setlist item and on into Firestore.
 */
function copyParams(into: Record<string, string | boolean>, from: Record<string, unknown>): void {
  for (const key of Object.keys(from)) {
    if (UNSAFE_PARAM_KEYS.has(key)) continue;
    const value = from[key];
    if (typeof value === 'string' || typeof value === 'boolean') into[key] = value;
  }
}

function parseSongObject(entry: InterchangeSongObject, tempoOverrides: Record<string, number>): ImportedSetlistItem {
  const key = entry.key ? asciiKeyToApi(entry.key) : null;
  const item: ImportedSetlistItem = {
    songTitle: entry.title,
    ...(entry.songID ? { songID: entry.songID } : {}),
    ...(isValidChartId(entry.chartId) ? { chartId: entry.chartId } : {}),
    concertKey: key,
    octaveOffset: entry.octave ?? 0,
    notes: entry.notes ?? null,
  };
  // Build params from key, language, and extra params
  const params: Record<string, string | boolean> = {};
  if (key) params.whatKey = key;
  if (entry.language) {
    params.lyricsLanguage = entry.language;
    item.lyricsLanguage = entry.language; // backward compat
  }
  // Merge extra params (booleans, instrument, clef, etc.)
  if (entry.params) {
    // Handle legacy string[] format (just boolean param names)
    if (Array.isArray(entry.params)) {
      for (const p of entry.params) {
        params[p] = true;
      }
    } else {
      copyParams(params, entry.params);
    }
  }
  // Store tempo in item params (performance context) and tempoOverrides (backward compat)
  if (entry.tempoBPM) {
    params.tempoBpm = String(entry.tempoBPM);
    tempoOverrides[entry.title] = entry.tempoBPM;
  }
  if (entry.timeSignature) params.timeSignature = entry.timeSignature;
  if (Object.keys(params).length > 0) item.params = params;
  return item;
}

/** Parse a .musicforge.json string into a setlist ready for creation. */
export function parseInterchangeSetlist(json: string): ImportedSetlist {
  const data: unknown = JSON.parse(json);

  // `null`, an array, a number and a string are all valid JSON. Reading
  // `.format` off them threw a raw TypeError (or, for null, "Cannot read
  // properties of null") straight into the import's error banner.
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('Not a MusicForge setlist file');
  }
  const file = data as Record<string, unknown> & { version: number; name: string; songs: unknown[] };

  if (file.format !== 'musicforge-setlist') {
    throw new Error('Not a MusicForge setlist file');
  }
  // v1 = setlist only. v2 = the #577 bundle design (its `chart` entries are
  // dropped). v3 = items name Drive-held charts by canonical `chartId`
  // (bundle redesign, 2026-10-03). A v1 file still imports.
  if (![1, 2, 3].includes(file.version)) {
    throw new Error(`Unsupported version: ${file.version}`);
  }
  if (!file.name || !Array.isArray(file.songs)) {
    throw new Error('Invalid setlist file: missing name or songs');
  }

  const tempoOverrides: Record<string, number> = {};
  const items: ImportedSetlistItem[] = file.songs.map((entry: unknown) => {
    if (isBreak(entry)) {
      return { songTitle: '', concertKey: null, octaveOffset: 0, notes: null, isSetBreak: true };
    }
    // String shorthand (backward compat with pre-always-objects exports)
    if (typeof entry === 'string') {
      return parseStringEntry(entry);
    }
    if (isSongObject(entry)) {
      return parseSongObject(entry, tempoOverrides);
    }
    throw new Error(`Invalid song entry: ${JSON.stringify(entry)}`);
  });

  return {
    version: file.version,
    name: file.name,
    ...(typeof file.group === 'string' && file.group ? { group: file.group } : {}),
    items,
    tempoOverrides,
  };
}

// --- Download ---

/** The `.musicforge.json` file name for a setlist (unchanged since v1). */
export function setlistJsonFileName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
  return `${slug}.musicforge.json`;
}

/** The text of a `.musicforge.json` export (unchanged since v1). */
export function setlistExportJson(
  setlist: Setlist,
  groupName?: string,
  metronomeSettings?: Record<string, SongMetronomeSettings>,
  catalog?: readonly SongSummary[],
  chartIds?: ReadonlyMap<string, string>,
): string {
  return JSON.stringify(exportSetlist(setlist, groupName, metronomeSettings, catalog, chartIds), null, 2);
}

/** Hand the browser a file to save, through a throwaway object URL. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/** Trigger a browser download of the setlist as .musicforge.json */
export function downloadSetlist(
  setlist: Setlist,
  groupName?: string,
  metronomeSettings?: Record<string, SongMetronomeSettings>,
  catalog?: readonly SongSummary[],
): void {
  const json = setlistExportJson(setlist, groupName, metronomeSettings, catalog);
  downloadBlob(new Blob([json], { type: 'application/json' }), setlistJsonFileName(setlist.name));
}
