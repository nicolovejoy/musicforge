// @vitest-environment node
// Node, not jsdom: WebCrypto under jsdom fails on the laptop, and the hash is
// injected here anyway.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { readUploadedPdfBlob, saveUploadedPdf, UploadedPdfNotKeptError, type UploadedPdfReadDeps } from './uploadedPdfSource';
import copy from '@/content/offlinePdfs.json';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { DriveError } from '@/storage/driveTypes';

const V = 'v'.repeat(64);
const W = 'w'.repeat(64);
const H = 'h'.repeat(64);

const driveBlob = new Blob(['%PDF drive']);
const keptBlob = new Blob(['%PDF kept']);

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(opts: { reject?: unknown; store?: boolean; mirror?: boolean; online?: boolean } = {}) {
  const getPdfBlob = vi.fn(async () => {
    if (opts.reject !== undefined) throw opts.reject;
    return driveBlob;
  });
  const mirror = opts.mirror === false ? null : new InMemoryScoreMirror();
  const hash = vi.fn(async (b: Blob) => { void b; return H; });
  const recordSha256 = vi.fn();
  const isOnline = vi.fn(() => opts.online ?? true);
  const deps: UploadedPdfReadDeps = {
    store: opts.store === false ? null : { getPdfBlob },
    mirror,
    recordSha256,
    hash,
    now: () => 42,
    isOnline,
  };
  return { getPdfBlob, mirror, hash, recordSha256, isOnline, deps };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('readUploadedPdfBlob: Drive first, the kept copy when Drive cannot be reached', () => {
  it('(1) Drive answers, the mirror is empty: Drive\'s blob, then kept under the row\'s version; no hash', async () => {
    const t = setup();
    expect((await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).blob).toBe(driveBlob);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ fileId: 'f1', version: V, blob: driveBlob, lastUsedAt: 42 });
    expect(t.hash).not.toHaveBeenCalled();
    expect(t.recordSha256).not.toHaveBeenCalled();
  });

  it('(2) the mirror already holds the row\'s version: no write', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    const put = vi.spyOn(t.mirror!, 'putPdf');
    expect((await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).blob).toBe(driveBlob);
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
    expect((await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).blob).toBe(keptBlob);
  });

  it('(7) Drive unreachable, a row with no version: any copy held serves', async () => {
    const t = setup({ reject: new DriveError('network', 'x') });
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    expect((await readUploadedPdfBlob({ fileId: 'f1' }, t.deps)).blob).toBe(keptBlob);
  });

  it('(8) Drive says the file is gone: rejects, and the copy is dropped', async () => {
    const err = new DriveError('not_found', 'gone');
    const t = setup({ reject: err });
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).rejects.toBe(err);
    expect(await t.mirror!.getPdf('f1')).toBeUndefined();
  });

  it('(9) no store: a held copy serves; with none (online), the connect sentence', async () => {
    const t = setup({ store: false });
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    expect((await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).blob).toBe(keptBlob);
    const empty = setup({ store: false });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, empty.deps))
      .rejects.toThrow('Connect your storage to open this chart.');
  });

  it('(10) no mirror: no hash when the row has a version; the backfill still runs when it has none', async () => {
    const withVersion = setup({ mirror: false });
    expect((await readUploadedPdfBlob({ fileId: 'f1', version: V }, withVersion.deps)).blob).toBe(driveBlob);
    await flush();
    expect(withVersion.hash).not.toHaveBeenCalled();
    expect(withVersion.recordSha256).not.toHaveBeenCalled();

    const without = setup({ mirror: false });
    expect((await readUploadedPdfBlob({ fileId: 'f1' }, without.deps)).blob).toBe(driveBlob);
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
      expect((await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).blob).toBe(driveBlob);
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

describe('readUploadedPdfBlob: last saved, and the words when nothing can be read', () => {
  it('Drive down and a copy of the row\'s version: lastSaved false', async () => {
    const t = setup({ reject: new DriveError('network', 'x') });
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toEqual({ blob: keptBlob, lastSaved: false });
  });

  it('Drive down and a copy of another version: the copy, lastSaved true', async () => {
    const t = setup({ reject: new DriveError('unknown', 'x') });
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toEqual({ blob: keptBlob, lastSaved: true });
  });

  it('no store and a copy of another version: the copy, lastSaved true', async () => {
    const t = setup({ store: false });
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toEqual({ blob: keptBlob, lastSaved: true });
  });

  it('no store, no copy, offline: rejects with UploadedPdfNotKeptError and the viewer.notSaved text', async () => {
    const t = setup({ store: false, online: false });
    const read = readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await expect(read).rejects.toBeInstanceOf(UploadedPdfNotKeptError);
    await expect(read).rejects.toThrow(copy.viewer.notSaved);
  });

  it('no store, no copy, online: rejects with UploadedPdfNotKeptError and "Connect your storage to open this chart."', async () => {
    const t = setup({ store: false, online: true });
    const read = readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await expect(read).rejects.toBeInstanceOf(UploadedPdfNotKeptError);
    await expect(read).rejects.toThrow('Connect your storage to open this chart.');
  });

  it('no store, no mirror: still answers, with the connect sentence when online', async () => {
    const t = setup({ store: false, mirror: false });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps))
      .rejects.toThrow('Connect your storage to open this chart.');
  });

  // Render on device off (no mirror): nothing new is said to this account.
  it('no store, no mirror, offline: the connect sentence, never the not-saved text', async () => {
    const t = setup({ store: false, mirror: false, online: false });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps))
      .rejects.toThrow('Connect your storage to open this chart.');
  });

  it('a store, no mirror, a network failure: Drive\'s own error, not the not-saved text', async () => {
    const err = new DriveError('network', 'offline');
    const t = setup({ reject: err, mirror: false, online: false });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).rejects.toBe(err);
  });

  it('a store that rejects with nothing, no copy: the connect sentence, never undefined', async () => {
    const t = setup();
    const deps: UploadedPdfReadDeps = { ...t.deps, store: { getPdfBlob: () => Promise.reject(undefined) } };
    const caught = await readUploadedPdfBlob({ fileId: 'f1', version: V }, deps).then(() => 'resolved', (e: unknown) => e);
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('Connect your storage to open this chart.');
  });

  it('isOnline is not called when Drive answers or a kept copy serves', async () => {
    const drive = setup();
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, drive.deps);
    expect(drive.isOnline).not.toHaveBeenCalled();

    const kept = setup({ reject: new DriveError('network', 'x') });
    await kept.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, kept.deps);
    expect(kept.isOnline).not.toHaveBeenCalled();

    const noStore = setup({ store: false });
    await noStore.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, noStore.deps);
    expect(noStore.isOnline).not.toHaveBeenCalled();
  });

  it('a network failure, no copy: the same error and text, with Drive\'s error as cause', async () => {
    const err = new DriveError('network', 'offline');
    const t = setup({ reject: err });
    const read = readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await expect(read).rejects.toBeInstanceOf(UploadedPdfNotKeptError);
    await expect(read).rejects.toThrow(copy.viewer.notSaved);
    await expect(read).rejects.toMatchObject({ cause: err });
    expect(t.isOnline).toHaveBeenCalledTimes(1);
  });

  it('a 403 from Drive, no copy: rejects with Drive\'s own error', async () => {
    const err = new DriveError('unauthorized', 'forbidden', 403);
    const t = setup({ reject: err });
    await expect(readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).rejects.toBe(err);
  });

  it('Drive answers: lastSaved false even when an older copy is held', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    expect(await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps)).toEqual({ blob: driveBlob, lastSaved: false });
  });
});

describe('saveUploadedPdf: one PDF kept on the device, marked saved offline', () => {
  const saveDeps = (t: ReturnType<typeof setup>) => ({ store: t.deps.store, mirror: t.mirror, hash: t.hash, now: () => 99 });
  // The failure paths warn; keep the output pristine.
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });

  it('a held copy of the row\'s version is pinned with no Drive read', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', saveDeps(t))).toBe('saved');
    expect(t.getPdfBlob).not.toHaveBeenCalled();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: V, blob: keptBlob, pinnedAt: 99, title: 'Autumn Leaves' });
  });

  it('no copy: one Drive read and a saved record with title, bytes and pinnedAt', async () => {
    const t = setup();
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', saveDeps(t))).toBe('saved');
    expect(t.getPdfBlob).toHaveBeenCalledTimes(1);
    expect(await t.mirror!.getPdf('f1')).toEqual({
      fileId: 'f1', version: V, blob: driveBlob, lastUsedAt: 99, pinnedAt: 99, title: 'Autumn Leaves', bytes: driveBlob.size,
    });
    expect(t.hash).not.toHaveBeenCalled();
  });

  it('a held copy of an older version is replaced by Drive\'s bytes', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', saveDeps(t))).toBe('saved');
    expect(t.getPdfBlob).toHaveBeenCalledTimes(1);
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: V, blob: driveBlob, pinnedAt: 99, title: 'Autumn Leaves' });
  });

  it('a row with no version and a saved copy: no Drive read', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1, pinnedAt: 5, title: 'Old' });
    expect(await saveUploadedPdf({ fileId: 'f1' }, 'Autumn Leaves', saveDeps(t))).toBe('saved');
    expect(t.getPdfBlob).not.toHaveBeenCalled();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: W, blob: keptBlob, pinnedAt: 5, title: 'Autumn Leaves' });
  });

  it('a row with no version and an unsaved copy: Drive is read and the version is the blob\'s hash', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    expect(await saveUploadedPdf({ fileId: 'f1' }, 'Autumn Leaves', saveDeps(t))).toBe('saved');
    expect(t.getPdfBlob).toHaveBeenCalledTimes(1);
    expect(t.hash).toHaveBeenCalledWith(driveBlob);
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: H, blob: driveBlob, pinnedAt: 99 });
  });

  it('Drive fails: \'failed\', nothing written', async () => {
    const t = setup({ reject: new DriveError('network', 'x') });
    const save = vi.spyOn(t.mirror!, 'savePdf');
    const pin = vi.spyOn(t.mirror!, 'pinPdf');
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', saveDeps(t))).toBe('failed');
    expect(save).not.toHaveBeenCalled();
    expect(pin).not.toHaveBeenCalled();
    expect(await t.mirror!.getPdf('f1')).toBeUndefined();
  });

  it('no store: \'failed\'', async () => {
    const t = setup({ store: false });
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', saveDeps(t))).toBe('failed');
    expect(await t.mirror!.getPdf('f1')).toBeUndefined();
  });

  it('the mirror answers \'quota\': \'quota\'', async () => {
    const t = setup();
    const full = { ...saveDeps(t), mirror: { getPdf: t.mirror!.getPdf.bind(t.mirror), pinPdf: t.mirror!.pinPdf.bind(t.mirror), savePdf: async () => 'quota' as const } };
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', full)).toBe('quota');
  });

  it('no mirror: \'failed\', and Drive is not read', async () => {
    const t = setup({ mirror: false });
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', { store: t.deps.store, mirror: null })).toBe('failed');
    expect(t.getPdfBlob).not.toHaveBeenCalled();
  });

  it('the pin rejects on a full store: \'quota\'', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    vi.spyOn(t.mirror!, 'pinPdf').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', saveDeps(t))).toBe('quota');
  });

  it('the copy is gone by the time it is pinned: Drive is read', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    vi.spyOn(t.mirror!, 'pinPdf').mockResolvedValue(false);
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'Autumn Leaves', saveDeps(t))).toBe('saved');
    expect(t.getPdfBlob).toHaveBeenCalledTimes(1);
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ blob: driveBlob, pinnedAt: 99, title: 'Autumn Leaves' });
  });

  it('a rejecting getPdf, hash or pin never makes it reject', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = setup();
    vi.spyOn(a.mirror!, 'getPdf').mockRejectedValue(new Error('broken'));
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'T', saveDeps(a))).toBe('failed');
    const b = setup();
    b.hash.mockRejectedValue(new Error('no crypto'));
    expect(await saveUploadedPdf({ fileId: 'f1' }, 'T', saveDeps(b))).toBe('failed');
    const c = setup();
    await c.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1 });
    vi.spyOn(c.mirror!, 'pinPdf').mockRejectedValue(new Error('broken'));
    expect(await saveUploadedPdf({ fileId: 'f1', version: V }, 'T', saveDeps(c))).toBe('failed');
    expect(warn).toHaveBeenCalled();
  });
});

describe('readUploadedPdfBlob: a read that replaces a copy keeps its saved mark', () => {
  it('a good read of new bytes over a saved copy keeps pinnedAt and title', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1, pinnedAt: 5, title: 'Autumn Leaves' });
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toEqual({
      fileId: 'f1', version: V, blob: driveBlob, lastUsedAt: 42, pinnedAt: 5, title: 'Autumn Leaves', bytes: driveBlob.size,
    });
  });

  it('a copy saved while the hash is pending is still saved after the read', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    t.hash.mockImplementation(async () => {
      await t.mirror!.pinPdf('f1', 'Autumn Leaves', 7);
      return H;
    });
    await readUploadedPdfBlob({ fileId: 'f1' }, t.deps);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toEqual({
      fileId: 'f1', version: H, blob: driveBlob, lastUsedAt: 42, pinnedAt: 7, title: 'Autumn Leaves', bytes: driveBlob.size,
    });
  });

  it('a copy of the new version saved while the hash is pending is not rewritten', async () => {
    const t = setup();
    t.hash.mockImplementation(async () => {
      await t.mirror!.savePdf({ fileId: 'f1', version: H, blob: keptBlob, lastUsedAt: 1, pinnedAt: 7, title: 'Autumn Leaves' });
      return H;
    });
    await readUploadedPdfBlob({ fileId: 'f1' }, t.deps);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: H, blob: keptBlob, pinnedAt: 7 });
  });

  it('a read of the held copy that answers nothing (a swallowed failure) still leaves a saved copy saved', async () => {
    const t = setup();
    await t.mirror!.savePdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1, pinnedAt: 5, title: 'Autumn Leaves' });
    vi.spyOn(t.mirror!, 'getPdf').mockResolvedValue(undefined);
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await flush();
    vi.mocked(t.mirror!.getPdf).mockRestore();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: V, blob: driveBlob, pinnedAt: 5, title: 'Autumn Leaves' });
  });

  it('over an unsaved copy leaves it unsaved', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1 });
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await flush();
    const held = await t.mirror!.getPdf('f1');
    expect(held).toMatchObject({ version: V, blob: driveBlob, bytes: driveBlob.size });
    expect(held).not.toHaveProperty('pinnedAt');
    expect(held).not.toHaveProperty('title');
  });
});

describe('readUploadedPdfBlob: a PDF kept on open carries the row\'s title', () => {
  it('nothing held: kept under the given title', async () => {
    const t = setup();
    await readUploadedPdfBlob({ fileId: 'f1', version: V, title: 'Gig Book' }, t.deps);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: V, blob: driveBlob, title: 'Gig Book' });
  });

  it('a held copy of another version with a title: the held title stays', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: W, blob: keptBlob, lastUsedAt: 1, title: 'Saved Name' });
    await readUploadedPdfBlob({ fileId: 'f1', version: V, title: 'Row Name' }, t.deps);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toMatchObject({ version: V, blob: driveBlob, title: 'Saved Name' });
  });

  it('the same version held with no title: the title is written, the bytes and the mark stay', async () => {
    const t = setup();
    await t.mirror!.savePdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1, pinnedAt: 5, bytes: keptBlob.size });
    await readUploadedPdfBlob({ fileId: 'f1', version: V, title: 'Gig Book' }, t.deps);
    await flush();
    expect(await t.mirror!.getPdf('f1')).toEqual({
      fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1, pinnedAt: 5, bytes: keptBlob.size, title: 'Gig Book',
    });
  });

  it('the same version held with a title: no write', async () => {
    const t = setup();
    await t.mirror!.putPdf({ fileId: 'f1', version: V, blob: keptBlob, lastUsedAt: 1, title: 'Saved Name' });
    const put = vi.spyOn(t.mirror!, 'putPdf');
    await readUploadedPdfBlob({ fileId: 'f1', version: V, title: 'Row Name' }, t.deps);
    await flush();
    expect(put).not.toHaveBeenCalled();
  });

  it('no title given: a new copy has none, and the same version is not rewritten', async () => {
    const t = setup();
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await flush();
    expect(await t.mirror!.getPdf('f1')).not.toHaveProperty('title');
    const put = vi.spyOn(t.mirror!, 'putPdf');
    await readUploadedPdfBlob({ fileId: 'f1', version: V }, t.deps);
    await flush();
    expect(put).not.toHaveBeenCalled();
  });
});
