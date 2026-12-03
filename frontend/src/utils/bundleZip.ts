// The zip half of a bundle (bundle redesign, 2026-10-03). Thin, synchronous on
// the way in and pure, so the layout is testable without a browser: `fflate`'s
// zipSync/unzipSync work on Uint8Array in either environment.
//
// Layout (docs/superpowers/specs/2026-10-03-bundle-redesign.md, "The zip"):
//   manifest.json                              the bundle manifest (bundleManifest.ts)
//   setlists/<slug>.json                       zero or more interchange setlists
//   charts/<publisher>/<song-id>.<ly|barstock|pdf>
//   includes/Include/<name>                    format 3: LilyPond's Include tree, only the files the manifest lists

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { BundleFormatError, verifyBundleHashes } from './bundle';
import {
  MANIFEST_PATH, isSafeManifestChartPath, isSafeSetlistPath, parseBundleManifest, slugify, type BundleManifest,
} from './bundleManifest';
import { parseInterchangeSetlist, type ImportedSetlist } from './setlistInterchange';

// The error type lives with the pure logic (bundle.ts) so every half can
// throw it; it is re-exported here because this is where callers meet it.
export { BundleFormatError };

/**
 * Write a bundle, after proving the manifest describes exactly what goes in.
 *
 * `setlists` maps each setlist's zip path to its interchange JSON; `charts`
 * maps each chart's zip path to its bytes. Every path must be in the grammar
 * and listed by the manifest, every listed setlist must be supplied, and every
 * chart's bytes must hash to the manifest's sha256 — the manifest and the
 * bytes come from two different steps (Drive metadata on one side, a download
 * on the other), so they can drift, and a recipient can only re-check a claim.
 */
export async function packBundle(input: {
  manifest: BundleManifest;
  setlists: Record<string, string>;
  charts: Record<string, Uint8Array>;
}): Promise<Uint8Array> {
  const { manifest, setlists, charts } = input;
  const listedCharts = new Set(manifest.charts.map((c) => c.path));
  const listedSetlists = new Set(manifest.setlists.map((s) => s.path));

  for (const path of Object.keys(charts)) {
    if (!isSafeManifestChartPath(path)) throw new BundleFormatError(`A bundle cannot carry a chart at ${path}.`);
    if (!listedCharts.has(path)) throw new BundleFormatError(`The chart ${path} is not in the bundle manifest.`);
  }
  for (const path of Object.keys(setlists)) {
    if (!isSafeSetlistPath(path)) throw new BundleFormatError(`A bundle cannot carry a setlist at ${path}.`);
    if (!listedSetlists.has(path)) throw new BundleFormatError(`The setlist ${path} is not in the bundle manifest.`);
  }
  for (const path of listedSetlists) {
    if (!Object.prototype.hasOwnProperty.call(setlists, path)) {
      throw new BundleFormatError(`The setlist ${path} is in the manifest but was not supplied.`);
    }
  }

  const check = await verifyBundleHashes(manifest, charts);
  if (!check.ok) {
    const bad = [...check.mismatched, ...check.missing].join(', ');
    throw new BundleFormatError(`Those charts did not match the manifest they were packed with: ${bad}`);
  }

  const entries: Record<string, Uint8Array> = { [MANIFEST_PATH]: strToU8(JSON.stringify(manifest, null, 2)) };
  for (const [path, json] of Object.entries(setlists)) entries[path] = strToU8(json);
  for (const [path, bytes] of Object.entries(charts)) entries[path] = bytes;
  // PDFs and text both compress, and a bundle travels by email: default level.
  return zipSync(entries);
}

/** Every dimension of an untrusted zip, bounded. */
export interface BundleLimits {
  /** The .musicforge.zip as it arrives, before any inflation. */
  maxZipBytes: number;
  /** Entries in the archive, counted as the central directory is walked. */
  maxEntries: number;
  /** One inflated entry. */
  maxEntryBytes: number;
  /** Every inflated entry together. */
  maxTotalBytes: number;
}

const MB = 1024 * 1024;

/**
 * Generous but finite, sized for the thing a bundle actually is: a few
 * setlists' worth of charts (a page or two each, a few hundred KB) plus small
 * JSON, handed over by email or Drive.
 *
 * - 128 MB compressed is past anything an email or a hand-off carries.
 * - 2048 entries: a publisher's whole library (842 Cores plus the 106-file
 *   Include tree and a few setlists) with room to grow.
 * - 32 MB per chart covers a badly scanned multi-page PDF.
 * - 256 MB inflated is roughly what a browser tab can hold without dying,
 *   and it is the cap that actually stops a zip bomb: 2048 × 32 MB would be
 *   64 GB if only the per-entry cap applied.
 */
export const BUNDLE_LIMITS: BundleLimits = {
  maxZipBytes: 128 * MB,
  maxEntries: 2048,
  maxEntryBytes: 32 * MB,
  maxTotalBytes: 256 * MB,
};

const TOO_LARGE = 'That bundle is too large to import.';

/** An unpacked, layout-checked bundle. Chart hashes are NOT verified here — call `verifyBundleHashes`. */
export interface UnpackedBundle {
  manifest: BundleManifest;
  /** Parsed setlists keyed by zip path; exactly the manifest's setlists. */
  setlists: Record<string, ImportedSetlist>;
  /** Chart bytes keyed by zip path; only paths the manifest lists and the zip carries. */
  charts: Record<string, Uint8Array>;
  /** LilyPond Include files keyed by zip path; only paths the manifest lists and the zip carries. */
  includes: Record<string, Uint8Array>;
}

/** Finder's re-zip debris: the `__MACOSX/` tree and AppleDouble `._name` files. */
function isJunk(path: string): boolean {
  if (path.startsWith('__MACOSX/')) return true;
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base.startsWith('._') || base === '.DS_Store';
}

/**
 * A bundle someone unzipped and re-zipped arrives wrapped in one folder
 * (`Friday/manifest.json`, `Friday/charts/…`). When the manifest is not at the
 * root and every entry shares one top-level folder, strip it.
 */
function stripSingleTopFolder(entries: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const paths = Object.keys(entries);
  if (paths.length === 0 || paths.includes(MANIFEST_PATH)) return entries;
  const first = paths[0].split('/')[0];
  const prefix = `${first}/`;
  if (!paths.every((p) => p.startsWith(prefix))) return entries;
  // Null prototype: a stripped `x/__proto__` must be an ordinary key, not a
  // prototype assignment.
  const out: Record<string, Uint8Array> = Object.create(null);
  for (const p of paths) out[p.slice(prefix.length)] = entries[p];
  return out;
}

export function unpackBundle(zip: Uint8Array, limits: BundleLimits = BUNDLE_LIMITS): UnpackedBundle {
  if (zip.length > limits.maxZipBytes) throw new BundleFormatError(TOO_LARGE);

  let raw: Record<string, Uint8Array>;
  let count = 0;
  let declaredTotal = 0;
  try {
    // fflate calls the filter with each entry's header before inflating it and
    // then allocates exactly `originalSize` bytes, so refusing here refuses
    // before the memory is spent. The header is the archive's own claim, which
    // is why the inflated bytes are re-checked below. Junk and directory
    // entries still count against the entry cap but are never inflated.
    raw = unzipSync(zip, {
      filter: (file) => {
        if (++count > limits.maxEntries) throw new BundleFormatError('That bundle has too many files in it.');
        if (isJunk(file.name) || file.name.endsWith('/')) return false;
        if (file.originalSize > limits.maxEntryBytes) throw new BundleFormatError(TOO_LARGE);
        declaredTotal += file.originalSize;
        if (declaredTotal > limits.maxTotalBytes) throw new BundleFormatError(TOO_LARGE);
        return true;
      },
    });
  } catch (err) {
    if (err instanceof BundleFormatError) throw err;
    throw new BundleFormatError('That file is not a MusicForge bundle.');
  }

  let actualTotal = 0;
  for (const bytes of Object.values(raw)) {
    if (bytes.length > limits.maxEntryBytes) throw new BundleFormatError(TOO_LARGE);
    actualTotal += bytes.length;
    if (actualTotal > limits.maxTotalBytes) throw new BundleFormatError(TOO_LARGE);
  }

  const entries = stripSingleTopFolder(raw);
  const has = (p: string) => Object.prototype.hasOwnProperty.call(entries, p);
  if (!has(MANIFEST_PATH)) throw new BundleFormatError(`That zip has no ${MANIFEST_PATH}.`);
  const manifest = parseBundleManifest(strFromU8(entries[MANIFEST_PATH]));

  // Only what the manifest lists comes back out. Anything else — an unlisted
  // file, a nested path, an `includes/` file the manifest does not list — is dropped rather than handed
  // to a caller that will save it. A listed chart the zip lacks is simply
  // absent; its setlist items import as missing rows.
  const charts: Record<string, Uint8Array> = {};
  for (const c of manifest.charts) if (has(c.path)) charts[c.path] = entries[c.path];

  const includes: Record<string, Uint8Array> = {};
  for (const i of manifest.lilypond?.includes ?? []) if (has(i.path)) includes[i.path] = entries[i.path];

  const setlists: Record<string, ImportedSetlist> = {};
  for (const s of manifest.setlists) {
    if (!has(s.path)) throw new BundleFormatError(`That bundle lists ${s.path} but does not carry it.`);
    try {
      setlists[s.path] = parseInterchangeSetlist(strFromU8(entries[s.path]));
    } catch {
      throw new BundleFormatError(`The setlist ${s.path} in that bundle could not be read.`);
    }
  }
  return { manifest, setlists, charts, includes };
}

/** `Friday Night Set` → `friday-night-set.musicforge.zip`. */
export function bundleFileName(name: string): string {
  return `${slugify(name)}.musicforge.zip`;
}
