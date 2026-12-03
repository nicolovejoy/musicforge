// @vitest-environment node
// Node, not jsdom: WebCrypto under jsdom fails on the laptop, and the hash is
// injected here anyway.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readUploadedPdfBlob, type UploadedPdfReadDeps } from './uploadedPdfSource';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { DriveError } from '@/storage/driveTypes';

const V = 'v'.repeat(64);
const W = 'w'.repeat(64);
const H = 'h'.repeat(64);

const driveBlob = new Blob(['%PDF drive']);
const keptBlob = new Blob(['%PDF kept']);

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(opts: { reject?: unknown; store?: boolean; mirror?: boolean } = {}) {
  const getPdfBlob = vi.fn(async () => {
    if (opts.reject !== undefined) throw opts.reject;
    return driveBlob;
  });
  const mirror = opts.mirror === false ? null : new InMemoryScoreMirror();
  const hash = vi.fn(async (b: Blob) => { void b; return H; });
  const recordSha256 = vi.fn();
  const deps: UploadedPdfReadDeps = {
    store: opts.store === false ? null : { getPdfBlob },
    mirror,
    recordSha256,
    hash,
    now: () => 42,
  };
  return { getPdfBlob, mirror, hash, recordSha256, deps };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('readUploadedPdfBlob: Drive first, the kept copy when Drive cannot be reached', () => {
  it('(1) Drive answers, the mirror is empty: Drive\'s blob, then kept under the row\'s version; no hash', async () => {
    const t = setup();
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toBe(driveBlob);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ fileId: 'f1', version: V, blob: driveBlob, lastUsedAt: 42 });
    expect(t.hash).not.toHaveBeenCalled();
    expect(t.recordSha256).not.toHaveBeenCalled();
  });

  it('(2) the mirror already holds the row\'s version: no write', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    const put = vi.spyOn(t.mirror!, 'putPdf');
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toBe(driveBlob);
    await flush();
    expect(put).not.toHaveBeenCalled();
  });

  it('(3) the mirror holds another version: overwritten with the row\'s', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: V, blob: driveBlob });
  });

  it('(4) a row with no version: hashed once, kept under the hash, and the hash recorded', async () => {
    const t = setup();
    await readUploadedPdfBlob({ fileId: 'f1' }, t.deps);
    await flush();
    expect(t.hash).toHaveBeenCalledTimes(1);
    expect(t.hash).toHaveBeenCalledWith(driveBlob);
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: H, blob: driveBlob });
    expect(t.recordSha256).toHaveBeenCalledWith('f1', H);
  });

  it('(5) Drive unreachable, the copy matches the row: the kept blob', async () => {
    const t = setup({ reject: new DriveError('network', 'x') });
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toBe(keptBlob);
  });

  it('(6) Drive unreachable, the copy is another version: Drive\'s error', async () => {
    const err = new DriveError('network', 'x');
    const t = setup({ reject: err });
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).rejects.toBe(err);
  });

  it('(7) Drive unreachable, a row with no version: any copy held serves', async () => {
    const t = setup({ reject: new DriveError('network', 'x') });
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    expect(await readUploadedPdfBlob({ fileId: 'f1' }, t.deps)).toBe(keptBlob);
  });

  it('(8) Drive says the file is gone: rejects, and the copy is dropped', async () => {
    const err = new DriveError('not_found', 'gone');
    const t = setup({ reject: err });
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).rejects.toBe(err);
    expect(await t.mirror!.getPdf('f1')).toBeUndefined();
  });

  it('(9) no store: a held copy serves; with none, today\'s text', async () => {
    const t = setup({ store: false });
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toBe(keptBlob);
    const empty = setup({ store: false });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, empty.deps))
      .rejects.toThrow('Connect your storage to open this chart.');
  });

  it('(10) no mirror: no hash when the row has a version; the backfill still runs when it has none', async () => {
    const withVersion = setup({ mirror: false });
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, withVersion.deps)).toBe(driveBlob);
    await flush();
    expect(withVersion.hash).not.toHaveBeenCalled();
    expect(withVersion.recordSha256).not.toHaveBeenCalled();

    const without = setup({ mirror: false });
    expect(await readUploadedPdfBlob({ fileId: 'f1' }, without.deps)).toBe(driveBlob);
    await flush();
    expect(without.recordSha256).toHaveBeenCalledWith('f1', H);
  });

  it('(11) a failed keep does not fail the read, and leaves no unhandled rejection', async () => {
    const t = setup();
    vi.spyOn(t.mirror!, 'putPdf').mockRejectedValue(new Error('quota'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toBe(driveBlob);
      await flush();
      await flush();
      expect(unhandled).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
      expect(String(warn.mock.calls[0][0])).toContain('f1');
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('(12) an abort rethrows without looking at the copy', async () => {
    const abort = new DOMException('stopped', 'AbortError');
    const t = setup({ reject: abort });
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    const get = vi.spyOn(t.mirror!, 'getPdf');
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).rejects.toBe(abort);
    expect(get).not.toHaveBeenCalled();
  });
});
