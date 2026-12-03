// Bundle import orchestration (bundle redesign, 2026-10-03;
// docs/superpowers/specs/2026-10-03-bundle-redesign.md, "Identity on the
// recipient's side"). No React: the chart store and the setlist writer are
// injected, so the whole flow runs against InMemoryChartStore in tests.
//
// unpack → verify hashes → plan against what the recipient holds (one
// listing, kept current through the import) → with a mirror, fill it first
// (the Include set, then every score under its final key: ids for added
// charts are issued in advance) → write the charts, a few at a time
// (IMPORT_WRITE_CONCURRENCY; the Drive client backs off when Drive
// throttles) → create every setlist with its items pointing at the
// recipient's own copies.

import { chartTitleKey, DuplicateTitleError, type ChartStore } from '@/storage/chartStore';
import { mirrorKeyOf, type MirroredInclude, type MirroredScore, type ScoreMirror } from '@/storage/scoreMirror';
import { noteMirrorWrites } from '@/storage/mirrorWrites';
import { BundleFormatError, normalizeTitle, planBundleImport, resolveImportedItems, verifyBundleHashes, verifyBundleIncludeHashes } from './bundle';
import type { StoredChart, StoredFormat } from '@/storage/driveTypes';
import { holdingOfStoredChart, type Holding } from './chartHolding';
import { notTheReleaseMessage, olderReleaseMessage } from './bundleCopy';
import { unpackBundle } from './bundleZip';
import type { BundleManifest, BundleRelease } from './bundleManifest';
import type { ImportedSetlistItem } from './setlistInterchange';
import { IMPORT_WRITE_CONCURRENCY, runPool } from './runPool';

/** Drive writes (adds and revises) an import keeps in flight at once; defined in runPool.ts so the storage layer can share it. */
export { IMPORT_WRITE_CONCURRENCY };

/** Scores written to the device mirror per transaction ahead of Drive (one progress tick each). */
export const DEVICE_FILL_CHUNK = 50;

/**
 * Which part of an import a progress tick counts: `device` the scores written
 * to the on-device mirror ahead of Drive, `drive` the plan's steps.
 */
export type ImportPhase = 'device' | 'drive';

export interface BundleImportResult {
  added: number;
  revised: number;
  skipped: number;
  /** Ids of the setlists created, in manifest order. */
  setlistIds: string[];
  /** A release import's setlists not created because the recipient already owns one by that name (the bundle's names, in manifest order). */
  setlistsKept: string[];
  /** Canonical chart ids a setlist names that the recipient still does not hold (neither in the zip nor already). */
  missing: string[];
  /** The manifest's release, when the bundle is a release build (the zip is the truth for what was imported). */
  release?: BundleRelease;
  /** The Include set version now in the device mirror (declared by the bundle and read back); absent otherwise. */
  includeVersion?: string;
}

/**
 * The bundle-only fields a mirrored score carries: baseOctave and, for a
 * LilyPond score, the Include set it engraves against; release for both.
 */
export function bundleFieldsOf(
  chart: { format: StoredFormat; baseOctave?: number } | undefined,
  { releaseOrdinal, includeVersion }: { releaseOrdinal?: number; includeVersion?: string },
): Pick<MirroredScore, 'baseOctave' | 'release' | 'includeVersion'> {
  return {
    ...(chart?.baseOctave !== undefined ? { baseOctave: chart.baseOctave } : {}),
    ...(releaseOrdinal !== undefined ? { release: releaseOrdinal } : {}),
    ...(chart?.format === 'lilypond' && includeVersion ? { includeVersion } : {}),
  };
}

/**
 * The bundle's Include set as the mirror stores it: whole or not at all. Null
 * when the bundle declares no includeVersion, lists no files, or lacks a
 * listed file's bytes.
 */
export function includeSetOf(manifest: BundleManifest, includes: Record<string, Uint8Array>): MirroredInclude | null {
  const includeVersion = manifest.lilypond?.includeVersion;
  const listed = manifest.lilypond?.includes ?? [];
  if (!includeVersion || listed.length === 0 || listed.some((i) => !(i.path in includes))) return null;
  const files: Record<string, string> = {};
  for (const i of listed) files[i.path.slice('includes/'.length)] = new TextDecoder().decode(includes[i.path]);
  return { includeVersion, ...(manifest.release ? { release: manifest.release.ordinal } : {}), files };
}

export interface BundleImportDeps {
  store: Pick<ChartStore, 'listCharts' | 'saveImportedChart' | 'updateImportedChart' | 'reserveIds'>;
  importSetlist: (name: string, items: ImportedSetlistItem[]) => Promise<string>;
  /** The shelf's hosted holdings (holdingOf over the catalog); a chart hosted under the same id is not written to Drive. */
  hosted?: readonly Holding[];
  /** The on-device score mirror; every added or revised chart (and the bundle's Include set) is also written here, before Drive. Absent: today's import. */
  mirror?: ScoreMirror;
  /** The render-on-device switch: a chart the catalog hosts is also written to Drive (Drive wins for the same id). */
  writeHosted?: boolean;
  /** The release the caller offered (its tag): any other zip, a user export included, is refused before any write. */
  expectedReleaseTag?: string;
  /** The release ordinal this device already holds; a bundle with an older `release.ordinal` is refused (#681). */
  heldRelease?: number | null;
  /**
   * The names of the setlists the recipient owns. On a release import (the
   * manifest carries `release`) a bundle setlist with one of these names
   * (case and edge whitespace ignored) is kept, not created again; a user
   * bundle always creates its setlists.
   */
  ownedSetlistNames?: readonly string[];
  /**
   * With a mirror, `device` ticks first: (0, n) then after each chunk of the n
   * scores mirrored ahead of Drive, each chunk read back before it counts. The
   * device phase reaches (n, n) only when every score and the bundle's Include
   * set (when it declares one) are in the mirror: from then on a hosted row of
   * the library engraves from the mirror while Drive fills. With no Include set
   * stored there is no device phase; a chunk that does not read back ends it
   * short. Then `drive`: once after each plan step (skip and hosted steps
   * included) with the steps done and the plan's step count.
   */
  onProgress?: (done: number, total: number, phase: ImportPhase) => void;
}

/**
 * The importer's mirror write. Its keys are noted for the stamp pass: the sync
 * after an import finds these scores current, so it never reports them (#916).
 */
async function putMirrored(mirror: ScoreMirror, scores: readonly MirroredScore[]): Promise<void> {
  await mirror.putScores(scores);
  noteMirrorWrites(mirror, scores.map((s) => s.key));
}

export async function importBundleFile(zip: Uint8Array, deps: BundleImportDeps): Promise<BundleImportResult> {
  const { manifest, setlists, charts, includes } = unpackBundle(zip);

  // A listed chart the zip lacks is tolerated (its items resolve to the
  // recipient's own copy if they hold one, else land as missing rows); bytes that do not hash to the manifest's claim
  // are not — nothing is written from a bundle that lies about its contents.
  const check = await verifyBundleHashes(manifest, charts);
  if (check.mismatched.length > 0) {
    throw new BundleFormatError(`That bundle is damaged: ${check.mismatched.join(', ')} does not match its manifest.`);
  }
  const includeCheck = await verifyBundleIncludeHashes(manifest, includes);
  if (includeCheck.mismatched.length > 0) {
    throw new BundleFormatError(`That bundle is damaged: ${includeCheck.mismatched.join(', ')} does not match its manifest.`);
  }

  if (deps.expectedReleaseTag !== undefined && manifest.release?.tag !== deps.expectedReleaseTag) {
    throw new BundleFormatError(notTheReleaseMessage(deps.expectedReleaseTag));
  }
  const ordinal = manifest.release?.ordinal;
  if (typeof ordinal === 'number' && typeof deps.heldRelease === 'number' && ordinal < deps.heldRelease) {
    throw new BundleFormatError(olderReleaseMessage(ordinal, deps.heldRelease));
  }

  const listed = await deps.store.listCharts();
  // The one listing, kept current as steps write: every save and update checks
  // titles against it instead of listing the folder again.
  const known: StoredChart[] = [...listed];
  // Titles claimed so far, in the duplicate-title rule's form. A save claims
  // its title before its first await, so two steps in flight at once can never
  // both pass the check.
  const titlesTaken = new Set(known.map((c) => chartTitleKey(c.title)));
  const updatedAtOf = new Map(listed.map((c) => [c.id, c.updatedAt]));
  const held: (Holding & { fileId: string })[] = listed
    .map(holdingOfStoredChart)
    .filter((h): h is Holding & { fileId: string } => typeof h.fileId === 'string');
  const plan = planBundleImport(manifest, [...held, ...(deps.hosted ?? [])], new Set(Object.keys(charts)), { writeHosted: deps.writeHosted });

  // Seeded from what the recipient already holds, so a setlist item naming a
  // chart this zip does not carry still resolves to their own copy. A pristine
  // copy (one with a version) wins over an edited one; the plan's steps below
  // then override for every chart the zip does carry.
  const driveIdByChartId = new Map<string, string>();
  for (const h of [...held.filter((x) => x.version), ...held.filter((x) => !x.version)]) {
    if (h.chartId && !driveIdByChartId.has(h.chartId)) driveIdByChartId.set(h.chartId, h.fileId);
  }
  // Chart ids that resolve to something the recipient holds: Drive copies and
  // hosted holdings now (a hosted id has no Drive entry above; its items keep
  // chartId, and the zip need not carry the chart), plus every step below.
  const heldChartIds = new Set<string>(driveIdByChartId.keys());
  for (const h of deps.hosted ?? []) {
    if (h.store === 'hosted' && h.chartId) heldChartIds.add(h.chartId);
  }
  const releaseOrdinal = manifest.release?.ordinal;
  const includeVersion = manifest.lilypond?.includeVersion;
  const mirror = deps.mirror;
  // The bundle-only fields a mirrored score carries: baseOctave and, for a
  // LilyPond score, the Include set it engraves against; release for both.
  const bundleFields = (chart: { format: StoredFormat; baseOctave?: number } | undefined) =>
    bundleFieldsOf(chart, { releaseOrdinal, includeVersion });
  // The mirror is an extra write: it never fails an import that Drive accepted.
  // An uploaded PDF is not a score: it is mirrored on first open, never here.
  type ScoreStep = { chartId: string; path: string; format: StoredFormat; sha256: string };
  const scoreOf = (step: ScoreStep, fileId: string, updatedAt: string): MirroredScore => ({
    key: mirrorKeyOf({ id: fileId }),
    chartId: step.chartId,
    fileId,
    form: step.format === 'lilypond' ? 'lilypond' : 'barstock',
    version: step.sha256,
    updatedAt,
    text: new TextDecoder().decode(charts[step.path]),
    ...bundleFields(manifest.charts.find((c) => c.path === step.path)),
  });
  const mirrorStep = async (step: ScoreStep, fileId: string, updatedAt: string) => {
    if (!mirror || step.format === 'pdf-upload') return;
    try {
      await putMirrored(mirror, [scoreOf(step, fileId, updatedAt)]);
    } catch (err) {
      console.warn('Could not mirror an imported chart:', err);
    }
  };
  // Same bytes already in Drive: no text refetch. The bundle's fields refresh
  // on the mirrored copy of that Drive file; with no mirrored copy yet (the
  // first switch-on, while the mirror's Drive fill has not reached it) the
  // score is written from the bundle's bytes, which hash to the same version.
  const refreshSkipped = async (chartId: string, fileId: string) => {
    const chart = manifest.charts.find((c) => c.id === chartId);
    if (!mirror || !chart || chart.format === 'pdf-upload') return;
    try {
      const prior = await mirror.getScore(mirrorKeyOf({ id: fileId }));
      if (prior) {
        await putMirrored(mirror, [{ ...prior, ...bundleFields(chart) }]);
      } else if (charts[chart.path]) {
        await mirrorStep(
          { chartId, path: chart.path, format: chart.format, sha256: chart.sha256 },
          fileId,
          updatedAtOf.get(fileId) ?? '',
        );
      }
    } catch (err) {
      console.warn('Could not refresh a mirrored chart:', err);
    }
  };
  // The Include set is stored only whole: every listed file present (and hashed above).
  // True when the mirror can engrave the bundle's LilyPond scores: it declares
  // no Include set, or the set reads back after the write (a mirror with no
  // IndexedDB swallows the write).
  const mirrorIncludes = async (): Promise<boolean> => {
    if (!mirror || !includeVersion) return true;
    const set = includeSetOf(manifest, includes);
    if (!set) return false;
    try {
      await mirror.putInclude(set);
      return (await mirror.getInclude(includeVersion)) !== undefined;
    } catch (err) {
      console.warn('Could not mirror the bundle Include set:', err);
      return false;
    }
  };
  type Step = (typeof plan.steps)[number];
  type AddStep = Extract<Step, { kind: 'add' }>;

  // The Include set first: with it and the scores below in the mirror, the
  // library engraves on the device while Drive fills behind.
  const includeReady = await mirrorIncludes();
  const mirroredIncludeVersion = mirror && includeVersion && includeReady ? includeVersion : undefined;

  // Every added chart takes an id issued in advance (one request): its mirror
  // key is known before its Drive file exists, and a retried create of it can
  // never make a second file.
  const addSteps = plan.steps.filter((s): s is AddStep => s.kind === 'add');
  const reserved = addSteps.length > 0 ? await deps.store.reserveIds(addSteps.length) : [];
  const idOfAdd = new Map<AddStep, string>();
  addSteps.forEach((s, i) => { if (reserved[i]) idOfAdd.set(s, reserved[i]); });

  // Mirror before Drive: every added and revised score goes to the mirror under
  // its final key now. An add is marked pending (the sync keeps it while its
  // Drive file is not yet listed); a revise carries updatedAt '' until its
  // write lands, so a sync meanwhile, or after a failure, refetches Drive's text.
  // Skipped charts refresh here too. Pending keys still held when a step fails
  // (or never starts) are deleted, so the mirror never claims a file Drive lacks.
  const pendingKeys = new Set<string>();
  if (mirror) {
    const pendingSince = new Date().toISOString();
    const early: MirroredScore[] = [];
    for (const step of plan.steps) {
      if ((step.kind !== 'add' && step.kind !== 'revise') || step.format === 'pdf-upload') continue;
      const fileId = step.kind === 'add' ? idOfAdd.get(step) : step.driveId;
      if (!fileId) continue;
      early.push(step.kind === 'add' ? { ...scoreOf(step, fileId, ''), pendingSince } : scoreOf(step, fileId, ''));
    }
    // In chunks, each read back by its last key before it counts (a mirror
    // with no IndexedDB swallows writes). The first chunk that fails or does
    // not read back ends the fill: the scores after it reach the mirror as
    // their Drive writes land, as before #909.
    const tick = includeReady && early.length > 0 ? deps.onProgress : undefined;
    tick?.(0, early.length, 'device');
    for (let at = 0; at < early.length; at += DEVICE_FILL_CHUNK) {
      const chunk = early.slice(at, at + DEVICE_FILL_CHUNK);
      try {
        await putMirrored(mirror, chunk);
        for (const s of chunk) if (s.pendingSince) pendingKeys.add(s.key);
        if (!(await mirror.getScore(chunk[chunk.length - 1].key))) break;
      } catch (err) {
        console.warn('Could not mirror the imported charts ahead of Drive:', err);
        break;
      }
      tick?.(at + chunk.length, early.length, 'device');
    }
    await Promise.all(plan.steps.map((s) => (s.kind === 'skip' ? refreshSkipped(s.chartId, s.driveId) : undefined)));
  }
  const dropPending = async (keys: readonly string[]) => {
    if (!mirror || keys.length === 0) return;
    for (const k of keys) pendingKeys.delete(k);
    try {
      await mirror.deleteScores(keys);
    } catch (err) {
      console.warn('Could not drop a pending mirrored chart:', err);
    }
  };

  let added = 0;
  let revised = 0;
  let skipped = 0;
  // One async function per step. Only `revise` and `add` write to Drive;
  // `hosted` and `skip` touch at most the local mirror and finish at once. The
  // pool keeps at most IMPORT_WRITE_CONCURRENCY steps in flight.
  const runStep = async (step: Step): Promise<void> => {
    if (step.kind === 'hosted') {
      heldChartIds.add(step.chartId);
      skipped++;
    } else if (step.kind === 'skip') {
      heldChartIds.add(step.chartId);
      driveIdByChartId.set(step.chartId, step.driveId);
      // Its mirrored copy was refreshed ahead of the writes, above.
      skipped++;
    } else if (step.kind === 'revise') {
      // The recipient's title stays (they may have renamed their copy).
      const saved = await deps.store.updateImportedChart(step.driveId, {
        bytes: charts[step.path], identity: { chartId: step.chartId, sha256: step.sha256 },
      }, { listed: known });
      const at = known.findIndex((c) => c.id === saved.id);
      if (at >= 0) known[at] = saved; else known.push(saved);
      await mirrorStep(step, saved.id, saved.updatedAt);
      driveIdByChartId.set(step.chartId, step.driveId);
      heldChartIds.add(step.chartId);
      revised++;
    } else {
      const id = idOfAdd.get(step);
      const pendingKey = id !== undefined ? mirrorKeyOf({ id }) : undefined;
      let saved: StoredChart;
      try {
        const titleKey = chartTitleKey(step.title);
        if (titlesTaken.has(titleKey)) throw new DuplicateTitleError(step.title);
        titlesTaken.add(titleKey);
        saved = await deps.store.saveImportedChart({
          title: step.title, format: step.format, bytes: charts[step.path], identity: { chartId: step.chartId, sha256: step.sha256 },
          ...(id !== undefined ? { id } : {}),
        }, { listed: known });
      } catch (err) {
        if (pendingKey && pendingKeys.has(pendingKey)) await dropPending([pendingKey]);
        throw err;
      }
      if (pendingKey) pendingKeys.delete(pendingKey);
      known.push(saved);
      driveIdByChartId.set(step.chartId, saved.id);
      await mirrorStep(step, saved.id, saved.updatedAt);
      heldChartIds.add(step.chartId);
      added++;
    }
  };
  try {
    const onDrive = deps.onProgress;
    await runPool(plan.steps, IMPORT_WRITE_CONCURRENCY, runStep, onDrive && ((done, total) => onDrive(done, total, 'drive')));
  } catch (err) {
    // The adds that never started after the first failure hold pending entries too.
    await dropPending([...pendingKeys]);
    throw err;
  }

  // A user bundle's setlists are always created, never deduped against
  // existing ones. A release import (Eric's library, imported again at every
  // release) keeps a setlist the recipient already owns by the same name.
  const owned = manifest.release ? new Set((deps.ownedSetlistNames ?? []).map(normalizeTitle)) : new Set<string>();
  const setlistIds: string[] = [];
  const setlistsKept: string[] = [];
  const missing: string[] = [];
  for (const entry of manifest.setlists) {
    const setlist = setlists[entry.path];
    if (owned.has(normalizeTitle(setlist.name))) {
      setlistsKept.push(setlist.name);
      continue;
    }
    const items = resolveImportedItems(setlist.items, driveIdByChartId);
    for (const item of items) {
      if (item.chartId && !heldChartIds.has(item.chartId) && !missing.includes(item.chartId)) missing.push(item.chartId);
    }
    setlistIds.push(await deps.importSetlist(setlist.name, items));
  }

  return { added, revised, skipped, setlistIds, setlistsKept, missing, ...(manifest.release ? { release: manifest.release } : {}), ...(mirroredIncludeVersion ? { includeVersion: mirroredIncludeVersion } : {}) };
}

/**
 * The summary shown in the manager's banner when there is nothing to open, or
 * when a setlist names charts the bundle did not carry (those rows say "Get
 * this chart from …" in the setlist; the banner says so before anything opens).
 */
export function bundleImportSummary(r: Pick<BundleImportResult, 'added' | 'revised' | 'skipped'> & { missing?: readonly string[] }): string {
  const n = r.added + r.revised + r.skipped;
  const base = `Imported ${n} ${n === 1 ? 'chart' : 'charts'} (${r.revised} updated, ${r.skipped} already there).`;
  const missing = r.missing ?? [];
  return missing.length === 0 ? base : `${base} ${missingChartsSentence(missing)}`;
}

/** The charts a created setlist names that the bundle did not carry (non-empty list). */
export function missingChartsSentence(missing: readonly string[]): string {
  const m = missing.length;
  return `${m} ${m === 1 ? 'chart' : 'charts'} in the setlist ${m === 1 ? 'is' : 'are'} not in the bundle: ${missing.join(', ')}.`;
}
