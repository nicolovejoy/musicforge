// Bundle export and import logic (bundle redesign, 2026-10-03;
// docs/superpowers/specs/2026-10-03-bundle-redesign.md).
//
// The model is "bytes live with the user, pointers live with us"
// (docs/decisions.md 2026-09-17). A bundle is how chart bytes travel: a zip of
// a manifest, setlists and charts, each chart named by its canonical
// `publisher/song-id` and versioned by the sha256 of its bytes. Nothing in
// here touches the network, Firestore, or our backend — every function is
// pure so the export and import components stay thin shells. The manifest
// grammar lives in bundleManifest.ts, the zip layout in bundleZip.ts.
//
// On import a chart is recognised by canonical id + hash, never by title or by
// the exporter's Drive file id: same id and hash already held → skip; same id,
// new hash → revise that copy; unknown id → add a new Drive file. Setlist items
// are then rewritten from canonical id to the recipient's own `drv:` id.

import type { StoredFormat } from '@/storage/driveTypes';
import type { ImportedSetlistItem } from './setlistInterchange';
import { BUNDLE_FORMAT, chartZipPath, setlistZipPath, type BundleManifest } from './bundleManifest';
import { sha256Hex } from './bundleHash';
import { driveSongId, isDriveSongId } from '@/types/chartRef';
import { formOfStoredFormat, type Holding } from './chartHolding';

/** A bundle that is not shaped like one. Thrown by the manifest, zip and logic sides alike. */
export class BundleFormatError extends Error {
  constructor(message: string) { super(message); this.name = 'BundleFormatError'; }
}

export type BundleImportStep =
  /** The catalog hosts this chart under the same id: nothing to write, the hosted copy is the one. */
  | { kind: 'hosted'; chartId: string }
  /** Same canonical id and same hash already held: nothing to write. */
  | { kind: 'skip'; chartId: string; driveId: string }
  /** Same canonical id, different hash: overwrite the held copy's bytes and hash. */
  | { kind: 'revise'; chartId: string; driveId: string; path: string; title: string; format: StoredFormat; sha256: string }
  /** Not held: save the bytes as a new Drive file. `title` is already de-duplicated. */
  | { kind: 'add'; chartId: string; path: string; title: string; format: StoredFormat; sha256: string };

export interface BundleImportPlan {
  /** In manifest order, one per chart the zip actually carries. */
  steps: BundleImportStep[];
}

/** Case- and edge-whitespace-insensitive comparison form of a title (charts and setlists alike). */
export function normalizeTitle(title: string): string {
  return title.trim().toLowerCase();
}

/** A sha256 hex in the one form compared everywhere: trimmed, lowercase. */
export function normalizeHash(hex: string): string {
  return hex.trim().toLowerCase();
}

/** `All of Me` → `All of Me (2)` → `All of Me (3)`, skipping every title already taken (case-insensitive). */
export function suffixedTitle(title: string, taken: ReadonlySet<string>): string {
  if (!taken.has(normalizeTitle(title))) return title;
  for (let n = 2; ; n++) {
    const candidate = `${title} (${n})`;
    if (!taken.has(normalizeTitle(candidate))) return candidate;
  }
}

/**
 * Ordered steps to turn a bundle's charts into charts the recipient holds.
 *
 * `present` is the set of chart paths the zip actually carries: a chart the
 * manifest names but the zip lacks is not planned, and any setlist item that
 * points at it imports as a missing row.
 *
 * A chart the catalog already hosts under the same id (a hosted holding) is
 * never written to Drive — the spec's one world: the catalog copy is the copy.
 * With `opts.writeHosted` (the render-on-device switch) that exception is off:
 * a hosted id falls through to the skip/revise/add rules below.
 *
 * Otherwise, among the Drive copies held with the same canonical id:
 * - one with the same format and the same hash → skip;
 * - else one with the same format and a hash (an untouched import) → revise it
 *   in place, keeping its title (the recipient may have renamed it);
 * - else → add. That covers an unknown id, a held copy in another format, and
 *   a diverged copy — one the recipient edited, which drops its hash (see
 *   `saveBarstockChart`) and must never be skipped over or revised away.
 * An added chart takes the manifest's title, suffixed if the recipient already
 * has a Drive chart by that name, so no `DuplicateTitleError` reaches the user.
 * A hosted (catalog) chart with the same title does not suffix it.
 */
export function planBundleImport(
  manifest: BundleManifest,
  held: readonly Holding[],
  present: ReadonlySet<string>,
  opts: { writeHosted?: boolean } = {},
): BundleImportPlan {
  // On the render-on-device switch a hosted chart is also written to the user's
  // Drive (Drive wins for the same id), so no id is claimed as hosted.
  const hostedIds = opts.writeHosted ? new Set<string>() : new Set(held.filter((h) => h.store === 'hosted' && h.chartId).map((h) => h.chartId as string));
  // Only Drive holdings are candidates: each has the file id a step writes to.
  const mine = held.filter((h): h is Holding & { fileId: string } => h.store === 'drive' && typeof h.fileId === 'string');
  const byChartId = new Map<string, (Holding & { fileId: string })[]>();
  for (const h of mine) {
    if (!h.chartId) continue;
    const list = byChartId.get(h.chartId);
    if (list) list.push(h); else byChartId.set(h.chartId, [h]);
  }
  // An imported chart goes through the title-only rule (DuplicateTitleError), so
  // a title the user's Drive already holds is taken, and a bundle carrying two
  // PDFs of one title arrives as "Wave" and "Wave (2)" (uploaded PDFs may share
  // a title; imported ones do not). `taken` lists every title that could clash.
  // A catalog title does not: suffixing every import that shares a name with a
  // catalog chart would give most of them " (2)".
  const taken = new Set(mine.map((h) => normalizeTitle(h.title)));

  const steps: BundleImportStep[] = [];
  for (const chart of manifest.charts) {
    if (!present.has(chart.path)) continue;
    if (hostedIds.has(chart.id)) {
      steps.push({ kind: 'hosted', chartId: chart.id });
      continue;
    }
    const sha256 = normalizeHash(chart.sha256);
    const form = formOfStoredFormat(chart.format);
    const pristine = (byChartId.get(chart.id) ?? []).filter((h) => h.form === form && h.version);
    const same = pristine.find((h) => normalizeHash(h.version!) === sha256);
    if (same) {
      steps.push({ kind: 'skip', chartId: chart.id, driveId: same.fileId });
      continue;
    }
    if (pristine.length > 0) {
      const copy = pristine[0];
      steps.push({ kind: 'revise', chartId: chart.id, driveId: copy.fileId, path: chart.path, title: copy.title, format: chart.format, sha256 });
      continue;
    }
    const title = suffixedTitle(chart.title, taken);
    taken.add(normalizeTitle(title));
    steps.push({ kind: 'add', chartId: chart.id, path: chart.path, title, format: chart.format, sha256 });
  }
  return { steps };
}

/**
 * Rewrite each item that names a chart by canonical id to the recipient's own
 * copy (`drv:<their file id>`). Any `drv:` songID that does not resolve is
 * dropped — it is a file id in the EXPORTER's Drive, meaningless here — and
 * `chartId`, when present, is kept so the row can say which chart is missing.
 * A catalog songID (not `drv:`) is never touched.
 */
export function resolveImportedItems(
  items: readonly ImportedSetlistItem[],
  driveIdByChartId: ReadonlyMap<string, string>,
): ImportedSetlistItem[] {
  return items.map((item) => {
    const driveId = item.chartId ? driveIdByChartId.get(item.chartId) : undefined;
    if (driveId) return { ...item, songID: driveSongId(driveId) };
    if (isDriveSongId(item.songID)) {
      const { songID: _songID, ...rest } = item;
      void _songID;
      return rest;
    }
    return { ...item };
  });
}

/**
 * The manifest for an export, plus the zip path of each setlist in the order
 * given (de-duplicated slugs). Every chart must already carry its canonical id
 * and the hash of the bytes that will be packed; `packBundle` re-checks the hash.
 */
export function buildBundleManifest(input: {
  charts: readonly { title: string; format: StoredFormat; chartId: string; sha256: string }[];
  setlists: readonly { title: string }[];
  exportedBy?: BundleManifest['exportedBy'];
  now: string;
}): { manifest: BundleManifest; setlistPaths: string[] } {
  const seen = new Set<string>();
  const charts = input.charts.map((c) => {
    if (seen.has(c.chartId)) throw new BundleFormatError(`Two charts share the id ${c.chartId}`);
    seen.add(c.chartId);
    return { id: c.chartId, title: c.title, format: c.format, path: chartZipPath(c.chartId, c.format), sha256: normalizeHash(c.sha256) };
  });
  const taken = new Set<string>();
  const setlistPaths = input.setlists.map((s) => setlistZipPath(s.title, taken));
  const manifest: BundleManifest = {
    format: BUNDLE_FORMAT,
    exportedAt: input.now,
    ...(input.exportedBy ? { exportedBy: { ...input.exportedBy } } : {}),
    charts,
    setlists: input.setlists.map((s, i) => ({ path: setlistPaths[i], title: s.title })),
  };
  return { manifest, setlistPaths };
}

/** The result of checking a manifest's claimed hashes against the bytes that travelled. */
export interface BundleHashCheck {
  ok: boolean;
  /** Chart paths whose bytes are present but do not hash to the claimed sha256. */
  mismatched: string[];
  /** Chart paths the manifest names that the files do not carry. */
  missing: string[];
}

/**
 * Recompute every chart's SHA-256 over the bytes that actually travelled and
 * compare it to the manifest's claim. Without this the sha256 is just an
 * assertion by whoever built the zip, and a skip decision would key on a hash
 * nothing verified. Extra files not named by the manifest are not an error.
 */
export async function verifyBundleHashes(
  manifest: BundleManifest,
  files: Readonly<Record<string, Uint8Array>>,
): Promise<BundleHashCheck> {
  const mismatched: string[] = [];
  const missing: string[] = [];
  for (const chart of manifest.charts) {
    const bytes = Object.prototype.hasOwnProperty.call(files, chart.path) ? files[chart.path] : undefined;
    if (!bytes) { missing.push(chart.path); continue; }
    if (await sha256Hex(bytes) !== normalizeHash(chart.sha256)) mismatched.push(chart.path);
  }
  return { ok: mismatched.length === 0 && missing.length === 0, mismatched, missing };
}

/**
 * The same check for the LilyPond Include files a format 3 manifest lists:
 * bytes present but not hashing to the claim are `mismatched`; a listed file the
 * zip lacks is `missing` (tolerated, like an absent chart).
 */
export async function verifyBundleIncludeHashes(
  manifest: BundleManifest,
  includes: Readonly<Record<string, Uint8Array>>,
): Promise<{ mismatched: string[]; missing: string[] }> {
  const mismatched: string[] = [];
  const missing: string[] = [];
  for (const inc of manifest.lilypond?.includes ?? []) {
    const bytes = Object.prototype.hasOwnProperty.call(includes, inc.path) ? includes[inc.path] : undefined;
    if (!bytes) { missing.push(inc.path); continue; }
    if (await sha256Hex(bytes) !== normalizeHash(inc.sha256)) mismatched.push(inc.path);
  }
  return { mismatched, missing };
}
