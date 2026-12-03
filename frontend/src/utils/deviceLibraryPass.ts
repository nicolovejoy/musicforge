// One pass of the device library (Phase 2, docs/superpowers/plans/2026-11-14-device-library-phase-2-the-device-loop.md):
// make the mirror's `rel:` heads equal the hosted rows. The Include set first
// (nothing below runs without it on the device), then a restamp of the Cores that
// are current by hash, then the Cores that are new or changed, then the drops. It
// takes the mirror and the two fetchers, and logs nothing: the loop that runs it
// owns the clock, the console and the sign-out signal.
//
// It never draws from a copy that is not current: a Core is written only when its
// bytes hash to the name the catalog gave it, and a failure of storage rejects
// rather than reading as "nothing held" (which would refetch the whole library on
// every load).

import type { CoreForm } from '@/lib/coreForm';
import type { MirroredScore, ScoreMirror } from '@/storage/scoreMirror';
import { releaseKeyOf } from '@/storage/scoreMirror';
import { sha256Hex } from './bundleHash';
import { DEVICE_FILL_CHUNK } from './bundleImport';
import { includeSetFromZip, planFormPass, planLibraryPass, type FormPassResult, type LibraryPassResult, type LibraryRow } from './deviceLibraryLogic';
import { runPool } from './runPool';

/** Cores fetched at once within a slice. */
export const LIBRARY_FETCH_CONCURRENCY = 6;

export interface LibraryPassDeps {
  mirror: ScoreMirror;
  /** The file's bytes, or null when the bucket does not have it (403 or 404). Throws on anything else. */
  fetchCore: (sha256: string) => Promise<Uint8Array | null>;
  fetchIncludeZip: (includeVersion: string) => Promise<Uint8Array | null>;
  signal?: AbortSignal;
}

/** The pass stopped because the caller's signal aborted (a sign-out): not a failure. */
export class LibraryPassAborted extends Error {
  constructor() {
    super('The device library pass was aborted.');
    this.name = 'LibraryPassAborted';
  }
}

export async function runLibraryPass(rows: readonly LibraryRow[], includeVersion: string, deps: LibraryPassDeps): Promise<LibraryPassResult> {
  const { mirror, signal } = deps;
  // Checked before every step that reads the network or writes the mirror, so a
  // sign-out writes nothing further.
  const checkAborted = () => { if (signal?.aborted) throw new LibraryPassAborted(); };

  checkAborted();
  const heads = await (mirror.strict ?? mirror).listHeads();
  const plan = planLibraryPass(rows, heads, includeVersion);

  let includeFetched = false;
  if (!(await mirror.getInclude(includeVersion))) {
    checkAborted();
    const zip = await deps.fetchIncludeZip(includeVersion);
    if (!zip) throw new Error('the Include set is not in the bucket yet');
    checkAborted();
    await mirror.putInclude(await includeSetFromZip(zip, includeVersion));
    if (!(await mirror.getInclude(includeVersion))) throw new Error('the Include set did not reach the device');
    includeFetched = true;
  }

  let restamped = 0;
  for (let at = 0; at < plan.restamp.length; at += DEVICE_FILL_CHUNK) {
    checkAborted();
    restamped += await mirror.mergeScoreFields(
      plan.restamp.slice(at, at + DEVICE_FILL_CHUNK).map(({ key, version }) => ({ key, version, fields: { includeVersion } })),
    );
  }

  let fetched = 0;
  let replaced = 0;
  let missing = 0;
  // Fatal: bytes that hash to their name but are not UTF-8 throw (and count as missing), never stored with replacement characters.
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let at = 0; at < plan.fetch.length; at += DEVICE_FILL_CHUNK) {
    checkAborted();
    const slice = plan.fetch.slice(at, at + DEVICE_FILL_CHUNK);
    const good: { score: MirroredScore; replaces: boolean }[] = [];
    await runPool(slice, LIBRARY_FETCH_CONCURRENCY, async (item) => {
      try {
        const bytes = await deps.fetchCore(item.sha256);
        // The bytes, not the decoded text: a download that is not the file its name says is never written.
        if (!bytes || (await sha256Hex(bytes)) !== item.sha256) { missing++; return; }
        good.push({
          replaces: item.replaces,
          score: {
            key: releaseKeyOf(item.chartId), chartId: item.chartId, fileId: '', form: 'lilypond',
            version: item.sha256, updatedAt: '', text: decoder.decode(bytes), includeVersion,
          },
        });
      } catch {
        missing++;
      }
    });
    checkAborted();
    if (good.length === 0) continue;
    await mirror.putScores(good.map((g) => g.score));
    const last = good[good.length - 1].score;
    if ((await mirror.getScore(last.key))?.version !== last.version) throw new Error('the scores did not reach the device');
    fetched += good.length;
    replaced += good.filter((g) => g.replaces).length;
  }

  checkAborted();
  if (plan.drop.length > 0) await mirror.deleteScores(plan.drop);

  return { fetched, replaced, missing, restamped, dropped: plan.drop.length, includeFetched, firstFill: plan.firstFill };
}

export interface FormPassDeps {
  mirror: ScoreMirror;
  /** A form, or null when the bucket has none or the bytes are not a form. Throws on anything else. */
  fetchForm: (sha256: string) => Promise<CoreForm | null>;
  signal?: AbortSignal;
  /** True when the loop's inputs moved on: the pass stops before its next chunk. */
  superseded?: () => boolean;
}

/**
 * Make the mirror's held forms equal the rows' Core hashes. Never rejects: any
 * throw ends the pass with `stopped` and the counts so far. A form is written
 * only when it names the Core it was asked for.
 */
export async function runFormPass(rows: readonly LibraryRow[], deps: FormPassDeps): Promise<FormPassResult> {
  const { mirror, signal } = deps;
  const result: FormPassResult = { fetched: 0, missing: 0, dropped: 0, stopped: false };
  // The loop never runs on an empty list; this guards the pure plan's "drop everything".
  if (rows.length === 0) return result;
  try {
    const plan = planFormPass(rows, await mirror.listFormKeys());
    if (plan.drop.length > 0) {
      await mirror.deleteForms(plan.drop);
      result.dropped = plan.drop.length;
    }
    for (let at = 0; at < plan.fetch.length; at += DEVICE_FILL_CHUNK) {
      if (signal?.aborted || deps.superseded?.()) { result.stopped = true; break; }
      const good: CoreForm[] = [];
      await runPool(plan.fetch.slice(at, at + DEVICE_FILL_CHUNK), LIBRARY_FETCH_CONCURRENCY, async (sha256) => {
        try {
          const form = await deps.fetchForm(sha256);
          if (form && form.coreSha256 === sha256) good.push(form);
          else result.missing++;
        } catch {
          result.missing++;
        }
      });
      if (signal?.aborted) { result.stopped = true; break; }
      if (good.length === 0) continue;
      await mirror.putForms(good);
      // The store is not holding: no more fetches into it.
      if (!(await mirror.getForm(good[good.length - 1].coreSha256))) { result.stopped = true; break; }
      result.fetched += good.length;
    }
  } catch {
    result.stopped = true;
  }
  return result;
}
