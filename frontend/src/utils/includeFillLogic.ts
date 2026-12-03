// The device fill from Eric's release (library onboarding, Task 6; fresh-device
// fill, 2026-11-07): an account whose profile holds a release fills this
// device's score mirror from the same release zip as soon as the Drive listing
// is in, before the Drive sync plans: the Include set, every listed file whose
// hash the zip carries (written from the zip's bytes under that file's mirror
// key), and the bundle-only fields. The sync then fetches only the rest.
// Nothing goes to Drive or the profile. The orchestration is injected so it
// runs against InMemoryScoreMirror in tests; useIncludeFill is the thin shell.

import type { GuardedScoreWrite, MirrorHead, MirroredScore, ScoreFieldMerge, ScoreMirror } from '@/storage/scoreMirror';
import { isReleaseKey, mirrorKeyOf } from '@/storage/scoreMirror';
import type { StoredChart } from '@/storage/driveTypes';
import { normalizeHash, verifyBundleIncludeHashes } from './bundle';
import { sha256Hex } from './bundleHash';
import { bundleFieldsOf, DEVICE_FILL_CHUNK, includeSetOf } from './bundleImport';
import type { ManifestChart } from './bundleManifest';
import { unpackBundle } from './bundleZip';

export interface FillMarker { ordinal: number; includeVersion: string }

export const fillMarkerKey = (uid: string) => `mf-include-fill-${uid}`;

/** The device's marker, or null when absent, malformed or storage is unavailable. */
export function readFillMarker(uid: string, storage: Pick<Storage, 'getItem'> | undefined = safeLocalStorage()): FillMarker | null {
  try {
    const raw = storage?.getItem(fillMarkerKey(uid));
    if (!raw) return null;
    const m = JSON.parse(raw) as Partial<FillMarker> | null;
    if (!m || typeof m.ordinal !== 'number' || !Number.isInteger(m.ordinal) || typeof m.includeVersion !== 'string' || !m.includeVersion) return null;
    return { ordinal: m.ordinal, includeVersion: m.includeVersion };
  } catch {
    return null;
  }
}

/** True when written; a blocked or full storage returns false and the fill simply retries next load. */
export function writeFillMarker(uid: string, marker: FillMarker, storage: Pick<Storage, 'setItem'> | undefined = safeLocalStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(fillMarkerKey(uid), JSON.stringify({ ordinal: marker.ordinal, includeVersion: marker.includeVersion }));
    return true;
  } catch {
    return false;
  }
}

function safeLocalStorage(): Storage | undefined {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; }
}

export interface FillInputs {
  renderSwitch: boolean;
  driveConnected: boolean;
  /** The release the profile holds. */
  held: { ordinal: number; tag: string } | null | undefined;
  /** The current store's Drive listing is in: the fill seeds from it, so it needs nothing more. */
  listed: boolean;
  /** The mirror's Drive sync has completed at least once: the stamp waits on it (it stamps what a sync fetched). */
  mirrorSynced: boolean;
  marker: FillMarker | null;
}

export type FillDecision =
  | { kind: 'none' }
  | { kind: 'fill'; held: { ordinal: number; tag: string } }
  /** The device holds this release already: only stamp LilyPond scores a later sync left without an includeVersion. */
  | { kind: 'stamp'; includeVersion: string };

export function decideFill(i: FillInputs): FillDecision {
  if (!i.renderSwitch || !i.driveConnected || !i.held) return { kind: 'none' };
  if (i.marker && i.marker.ordinal === i.held.ordinal) {
    return i.mirrorSynced ? { kind: 'stamp', includeVersion: i.marker.includeVersion } : { kind: 'none' };
  }
  if (i.marker && i.marker.ordinal > i.held.ordinal) return { kind: 'none' };
  return i.listed ? { kind: 'fill', held: i.held } : { kind: 'none' };
}

/** After a later sync on a filled device: a LilyPond score with no includeVersion takes the marker's. */
export function scoreAfterStamp(score: MirroredScore, includeVersion: string): MirroredScore | null {
  return score.form === 'lilypond' && !score.includeVersion ? { ...score, includeVersion } : null;
}

/** The merge that turns `score` into `next`: only the bundle fields, guarded by the version read. */
function mergeOf(score: MirroredScore, next: MirroredScore): ScoreFieldMerge {
  const { baseOctave, release, includeVersion } = next;
  return {
    key: score.key,
    version: score.version,
    fields: {
      ...(baseOctave !== undefined ? { baseOctave } : {}),
      ...(release !== undefined ? { release } : {}),
      ...(includeVersion !== undefined ? { includeVersion } : {}),
    },
  };
}

/** What the stamp reads and merges through: the mirror, or its strict methods. */
type StampSource = Pick<ScoreMirror, 'listHeads' | 'getScore' | 'mergeScoreFields'>;

/**
 * Atomic, version-guarded merges in chunks (a score a sync rewrote meanwhile is
 * skipped). Resolves with how many were applied.
 */
async function mergeInChunks(mirror: StampSource, merges: readonly ScoreFieldMerge[], live: () => void = () => {}): Promise<number> {
  let applied = 0;
  for (let at = 0; at < merges.length; at += DEVICE_FILL_CHUNK) {
    live();
    applied += await mirror.mergeScoreFields(merges.slice(at, at + DEVICE_FILL_CHUNK));
  }
  return applied;
}

/** The stamp's merges over the scores under `keys`, one read each. */
async function stampMergesOf(mirror: StampSource, includeVersion: string, keys: Iterable<string>): Promise<ScoreFieldMerge[]> {
  const merges: ScoreFieldMerge[] = [];
  for (const key of keys) {
    const score = await mirror.getScore(key);
    const next = score && scoreAfterStamp(score, includeVersion);
    if (score && next) merges.push(mergeOf(score, next));
  }
  return merges;
}

/**
 * The fill's stamp: the merges over every mirrored score but the keys in
 * `skip` and the release scores (`rel:`): the device library pass stamps
 * those, so they are not read here. (The stamp pass of a later load reads
 * less: `fullStampKeys`.)
 */
async function stampMerges(mirror: StampSource, includeVersion: string, skip: ReadonlySet<string>): Promise<ScoreFieldMerge[]> {
  const keys = (await mirror.listHeads()).map((h) => h.key).filter((key) => !skip.has(key) && !isReleaseKey(key));
  return stampMergesOf(mirror, includeVersion, keys);
}

/**
 * The keys a full stamp pass reads (#959): every head but the release scores
 * and the heads that carry an includeVersion. "Carries one", never "carries
 * the current one": the stamp never restamps, so such a score would be read
 * and left alone. A head cannot tell the form, so a BarStock score is read.
 *
 * A score a sync rewrites to new bytes after this listing loses its
 * includeVersion and is not read by this pass; the sync logs its key when it
 * ends (useCatalog), after this pass was planned, so the next `keys` pass
 * reads and stamps it.
 */
export function fullStampKeys(heads: readonly MirrorHead[]): string[] {
  return heads.filter((h) => !isReleaseKey(h.key) && !h.includeVersion).map((h) => h.key);
}

/**
 * Stamp the mirror's unstamped LilyPond scores. Without `keys` it is a full
 * pass: one listing, then one read per score `fullStampKeys` names. With `keys` it reads only those scores
 * (each once; none at all for an empty list). Resolves with the merges
 * applied: a score whose version moved between the read and the merge is not
 * counted, and is no failure.
 *
 * It goes through the mirror's strict methods where it has them, so a storage
 * failure rejects: the IndexedDB mirror's plain reads answer a failure as
 * "nothing there", which would pass for a clean pass with nothing to stamp.
 * (The fill keeps the plain methods; it reads its own writes back.)
 */
export async function stampMirror(mirror: ScoreMirror, includeVersion: string, keys?: readonly string[]): Promise<number> {
  const source: StampSource = mirror.strict ?? mirror;
  const merges = keys
    ? await stampMergesOf(source, includeVersion, new Set(keys))
    : await stampMergesOf(source, includeVersion, fullStampKeys(await source.listHeads()));
  return merges.length > 0 ? mergeInChunks(source, merges) : 0;
}

/** What useCatalog hands the stamp for the current mirror. */
export interface MirrorSyncs {
  /** Mirror syncs completed. */
  count: number;
  /**
   * The key of every score those syncs fetched, plus every key a bundle import
   * wrote into the mirror, in order, append-only (a key written again appears again).
   */
  fetchedKeys: readonly string[];
}

/**
 * The sync signal after one more `syncMirror` result for `mirror`. A sync of
 * another mirror starts a new count and log. `completed` is false for a sync
 * whose listing was replaced or whose uid left while it ran: it does not
 * count, but what it fetched is in the mirror and no later sync will fetch it
 * again, so its keys still join the log (the caller passes only syncs of the
 * mirror still in use). A sync that fetched nothing keeps the same
 * `fetchedKeys` array.
 */
export function nextMirrorSyncs<M>(
  prev: MirrorSyncs & { mirror: M | null },
  mirror: M,
  fetchedKeys: readonly string[],
  completed: boolean,
): MirrorSyncs & { mirror: M | null } {
  const base = prev.mirror === mirror ? prev : { count: 0, fetchedKeys: [] as readonly string[] };
  return {
    mirror,
    count: base.count + (completed ? 1 : 0),
    fetchedKeys: fetchedKeys.length > 0 ? [...base.fetchedKeys, ...fetchedKeys] : base.fetchedKeys,
  };
}

/** How far the stamp has got for one mirror in this page load. */
export interface StampProgress {
  /** The mirror has had its full pass. */
  fullDone: boolean;
  /** How many entries of the sync log (useCatalog's `fetchedKeys`) a pass has covered. */
  taken: number;
}

export const NOTHING_STAMPED: StampProgress = { fullDone: false, taken: 0 };

export type StampPlan =
  | { kind: 'none' }
  /** Every mirrored score: it covers scores a sync fetched before the fill marker existed. */
  | { kind: 'full'; next: StampProgress }
  | { kind: 'keys'; keys: string[]; next: StampProgress };

/**
 * The next stamp pass over a mirror, given the keys its syncs have fetched so
 * far (append-only). The first pass is full; each later one takes only the
 * keys logged since the last pass, and a log with nothing new needs no pass
 * (so no mirror read). `next` is committed once the pass has succeeded.
 */
export function planStampPass(progress: StampProgress, fetchedKeys: readonly string[]): StampPlan {
  const next = { fullDone: true, taken: fetchedKeys.length };
  if (!progress.fullDone || fetchedKeys.length < progress.taken) return { kind: 'full', next };
  const keys = [...new Set(fetchedKeys.slice(progress.taken))];
  return keys.length > 0 ? { kind: 'keys', keys, next } : { kind: 'none' };
}

export interface FillDeps {
  mirror: ScoreMirror;
  download: (tag: string) => Promise<Uint8Array>;
  /** Aborted on a sign-out or uid change: nothing further is written once it is. */
  signal?: AbortSignal;
}

/** The fill's own abort: the caller stays silent on it (the user signed out or switched). */
export class FillAbortedError extends Error {
  constructor() { super('the sign-in changed'); this.name = 'FillAbortedError'; }
}

/** How long the Drive sync waits for the fill before it plans anyway; the fill carries on behind it. */
export const SEED_WAIT_MS = 15_000;

/** Resolves when `p` settles (either way) or after `ms`, whichever comes first. Never rejects. */
export function settledWithin(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => { clearTimeout(timer); resolve(); };
    p.then(done, done);
  });
}

/** What a listing hands the fill: the mirror the sync will write and the listed charts. */
export interface SeedListing {
  mirror: ScoreMirror;
  listed: readonly StoredChart[];
  /** The listing's uid signal (useCatalog's mirrorSyncAbort). */
  signal?: AbortSignal;
}

/**
 * Offered every listing by useCatalog. Null: no fill now, the sync starts at
 * once. A promise (never rejecting): the fill running for this listing, which
 * the sync waits on for at most SEED_WAIT_MS.
 */
export type MirrorSeed = (listing: SeedListing) => Promise<void> | null;

/**
 * Fill the mirror from the held release, keyed by the Drive listing. Throws on
 * any failure (the caller logs it, and the sync fetches whatever is missing).
 *
 * A listed text chart whose Drive hash equals the zip chart's for the same
 * chart id, with bytes that hash to it, is written from the zip under its
 * mirror key with Drive's updatedAt, unless the device already holds that
 * version and updatedAt; then it only takes the bundle fields. Every other
 * mirrored LilyPond score lacking an includeVersion takes the set's.
 */
export async function seedMirrorFromRelease(
  held: { ordinal: number; tag: string },
  listed: readonly StoredChart[],
  deps: FillDeps,
): Promise<{ marker: FillMarker; scores: number }> {
  const { mirror, signal } = deps;
  const live = () => { if (signal?.aborted) throw new FillAbortedError(); };
  live();
  const zip = await deps.download(held.tag);
  live();
  const { manifest, charts, includes } = unpackBundle(zip);
  if (manifest.release?.tag !== held.tag || manifest.release.ordinal !== held.ordinal) {
    throw new Error(`the downloaded zip is not ${held.tag}`);
  }
  const includeCheck = await verifyBundleIncludeHashes(manifest, includes);
  if (includeCheck.mismatched.length > 0) throw new Error(`${includeCheck.mismatched.join(', ')} does not match the manifest`);
  const set = includeSetOf(manifest, includes);
  if (!set) throw new Error('the release carries no complete Include set');
  live();
  await mirror.putInclude(set);
  if (!(await mirror.getInclude(set.includeVersion))) throw new Error('the Include set did not reach the device');
  const { includeVersion } = set;

  const byId = new Map<string, ManifestChart>();
  for (const c of manifest.charts) if (c.format !== 'pdf-upload') byId.set(c.id, c);
  const headByKey = new Map((await mirror.listHeads()).map((h) => [h.key, h]));
  const writes: GuardedScoreWrite[] = [];
  const merges: ScoreFieldMerge[] = [];
  const seen = new Set<string>();
  for (const l of listed) {
    if ((l.format !== 'lilypond' && l.format !== 'barstock') || !l.sha256 || !l.chartId) continue;
    const chart = byId.get(l.chartId);
    const bytes = chart ? charts[chart.path] : undefined;
    if (!chart || !bytes || normalizeHash(chart.sha256) !== normalizeHash(l.sha256)) continue;
    // The zip's claim is checked against its bytes: a score written here is never refetched.
    if (await sha256Hex(bytes) !== normalizeHash(l.sha256)) continue;
    const key = mirrorKeyOf(l);
    seen.add(key);
    const fields = bundleFieldsOf(chart, { releaseOrdinal: held.ordinal, includeVersion });
    const head = headByKey.get(key);
    const stored = head && head.version === l.sha256 && head.updatedAt === l.updatedAt ? await mirror.getScore(key) : undefined;
    if (!stored || stored.version !== l.sha256 || stored.updatedAt !== l.updatedAt) {
      // The write lands only if the key is still as read here (a sync may store or drop it first).
      const seenAs = stored ?? head;
      writes.push({
        score: {
          key, chartId: l.chartId, fileId: l.id, form: l.format, version: l.sha256, updatedAt: l.updatedAt,
          text: new TextDecoder().decode(bytes), ...fields,
        },
        prior: seenAs ? { version: seenAs.version, updatedAt: seenAs.updatedAt } : null,
      });
    } else if (changes(stored, fields)) {
      merges.push({ key, version: stored.version, fields });
    }
  }

  // In chunks, each read back by its last attempted key (a mirror with no
  // IndexedDB swallows writes). A score left alone as stale is no error.
  let written = 0;
  for (let at = 0; at < writes.length; at += DEVICE_FILL_CHUNK) {
    live();
    const chunk = writes.slice(at, at + DEVICE_FILL_CHUNK);
    const stale = new Set(await mirror.putScoresIfUnchanged(chunk));
    const attempted = chunk.filter((w) => !stale.has(w.score.key));
    for (const key of stale) seen.delete(key); // the stamp below judges what the sync left
    written += attempted.length;
    // The last attempted key must read back as written (an older copy left by a failed transaction does not count).
    const last = attempted[attempted.length - 1]?.score;
    const back = last && await mirror.getScore(last.key);
    if (last && (!back || back.version !== last.version || back.updatedAt !== last.updatedAt)) {
      throw new Error('the scores did not reach the device');
    }
  }

  // Every other mirrored LilyPond score lacking an includeVersion takes the set's.
  live();
  merges.push(...await stampMerges(mirror, includeVersion, seen));
  await mergeInChunks(mirror, merges, live);
  return { marker: { ordinal: held.ordinal, includeVersion }, scores: written + merges.length };
}

function changes(score: MirroredScore, fields: Partial<MirroredScore>): boolean {
  return (Object.keys(fields) as (keyof MirroredScore)[]).some((k) => score[k] !== fields[k]);
}
