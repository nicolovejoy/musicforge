// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';

// MirrorContext reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));

import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from './MirrorContext';
import { KeptPdfsProvider, useKeptPdfs } from './KeptPdfsContext';
import type { KeptPdfs } from '@/hooks/useKeptPdfs';
import type { DriveListingSource } from '@/storage/keptListingLogic';

const pdf = (fileId: string) => ({ fileId, blob: new Blob(['%PDF']), lastUsedAt: 1 });

async function mirrorWith(...ids: string[]) {
  const mirror = new InMemoryScoreMirror();
  for (const id of ids) await mirror.putPdf(pdf(id));
  return mirror;
}

type Out = { current: KeptPdfs | null };

/** Hands every value the context gives to the test, after each commit. */
function Probe({ onValue }: { onValue: (value: KeptPdfs) => void }) {
  const value = useKeptPdfs();
  useEffect(() => { onValue(value); });
  return null;
}

const probeFor = (out: Out) => <Probe onValue={(value) => { out.current = value; }} />;

function mount(mirror: InMemoryScoreMirror | null, source: DriveListingSource, out: { current: KeptPdfs | null }) {
  const tree = (m: InMemoryScoreMirror | null, children: ReactNode) => (
    <MirrorProvider mirror={m}><KeptPdfsProvider source={source}>{children}</KeptPdfsProvider></MirrorProvider>
  );
  const view = render(tree(mirror, probeFor(out)));
  return { rerenderWith: (m: InMemoryScoreMirror | null) => view.rerender(tree(m, probeFor(out))) };
}

describe('KeptPdfsProvider', () => {
  it('shares the kept file ids and the listing source', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    mount(await mirrorWith('f1'), 'kept', out);
    await waitFor(() => expect(out.current?.kept?.has('f1')).toBe(true));
    expect(out.current?.source).toBe('kept');
    expect(out.current?.heads.map((h) => h.fileId)).toEqual(['f1']);
  });

  it('refresh reads again and returns what it read', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    const mirror = await mirrorWith('f1');
    mount(mirror, 'drive', out);
    await waitFor(() => expect(out.current?.kept?.has('f1')).toBe(true));
    await mirror.deletePdf('f1');
    let read: readonly unknown[] | undefined;
    await act(async () => { read = await out.current!.refresh(); });
    expect(read).toEqual([]);
    expect(out.current?.kept?.has('f1')).toBe(false);
  });

  it('with no mirror, heads is empty and refresh resolves empty', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    mount(null, 'drive', out);
    expect(out.current?.heads).toEqual([]);
    expect(out.current?.kept).toBeNull();
    let read: readonly unknown[] | undefined;
    await act(async () => { read = await out.current!.refresh(); });
    expect(read).toEqual([]);
  });

  it('outside a provider it is none and empty', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    render(probeFor(out));
    expect(out.current?.source).toBe('none');
    expect(out.current?.kept).toBeNull();
    expect(out.current?.heads).toEqual([]);
    await expect(out.current!.refresh()).resolves.toEqual([]);
  });

  it("swapping the mirror drops the first mirror's heads", async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    const first = await mirrorWith('f1');
    const second = await mirrorWith('g1');
    const { rerenderWith } = mount(first, 'kept', out);
    await waitFor(() => expect(out.current?.kept?.has('f1')).toBe(true));
    rerenderWith(second);
    expect(out.current?.kept).toBeNull();
    await waitFor(() => expect(out.current?.kept?.has('g1')).toBe(true));
    expect(out.current?.kept?.has('f1')).toBe(false);
  });

  it('drops a read that answers after the mirror changed', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    const first = await mirrorWith('f1');
    const second = await mirrorWith('g1');
    const { rerenderWith } = mount(first, 'kept', out);
    await waitFor(() => expect(out.current?.kept?.has('f1')).toBe(true));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const realList = first.listPdfHeads.bind(first);
    first.listPdfHeads = async () => { await gate; return realList(); };
    let pending: Promise<unknown> | undefined;
    act(() => { pending = out.current!.refresh(); });
    rerenderWith(second);
    await waitFor(() => expect(out.current?.kept?.has('g1')).toBe(true));
    await act(async () => { release(); await pending; });
    expect(out.current?.kept?.has('f1')).toBe(false);
    expect(out.current?.kept?.has('g1')).toBe(true);
  });

  it('is unread until the first read lands, and a refresh does not flip it back', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    const mirror = await mirrorWith('f1');
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const realList = mirror.listPdfHeads.bind(mirror);
    mirror.listPdfHeads = async () => { await gate; return realList(); };
    mount(mirror, 'kept', out);
    expect(out.current?.kept).toBeNull();
    await act(async () => { release(); await gate; });
    await waitFor(() => expect(out.current?.kept?.has('f1')).toBe(true));
    const slow = new Promise<void>(() => {});
    mirror.listPdfHeads = async () => { await slow; return []; };
    act(() => { void out.current!.refresh(); });
    expect(out.current?.kept?.has('f1')).toBe(true);
  });

  it('an older read that answers after a newer refresh does not win', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    const mirror = await mirrorWith('f1');
    const stale = await mirror.listPdfHeads();
    const realList = mirror.listPdfHeads.bind(mirror);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    // The mount's read is held, and answers with what the device held before f2 was kept.
    mirror.listPdfHeads = async () => { await gate; return stale; };
    mount(mirror, 'kept', out);
    expect(out.current?.kept).toBeNull();
    mirror.listPdfHeads = realList;
    await mirror.putPdf(pdf('f2'));
    let read: readonly { fileId: string }[] | undefined;
    await act(async () => { read = await out.current!.refresh(); });
    expect(read?.map((h) => h.fileId).sort()).toEqual(['f1', 'f2']);
    expect(out.current?.kept?.has('f2')).toBe(true);
    await act(async () => { release(); await gate; await new Promise((r) => setTimeout(r, 0)); });
    expect(out.current?.kept?.has('f2')).toBe(true);
    expect(out.current?.heads.map((h) => h.fileId).sort()).toEqual(['f1', 'f2']);
  });

  it('a refresh that answers after a newer one returns the newer list and does not win', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    const mirror = await mirrorWith('f1');
    mount(mirror, 'kept', out);
    await waitFor(() => expect(out.current?.kept?.has('f1')).toBe(true));
    const stale = await mirror.listPdfHeads();
    const realList = mirror.listPdfHeads.bind(mirror);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mirror.listPdfHeads = async () => { await gate; return stale; };
    let older: Promise<readonly { fileId: string }[]> | undefined;
    act(() => { older = out.current!.refresh(); });
    mirror.listPdfHeads = realList;
    await mirror.putPdf(pdf('f2'));
    await act(async () => { await out.current!.refresh(); });
    let olderRead: readonly { fileId: string }[] | undefined;
    await act(async () => { release(); olderRead = await older; });
    expect(olderRead?.map((h) => h.fileId).sort()).toEqual(['f1', 'f2']);
    expect(out.current?.kept?.has('f2')).toBe(true);
  });

  it('a refresh that reads the same list keeps the same heads and kept identities', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    const mirror = await mirrorWith('f1', 'f2');
    mount(mirror, 'drive', out);
    await waitFor(() => expect(out.current?.kept?.has('f2')).toBe(true));
    const { heads, kept } = out.current!;
    let read: readonly unknown[] | undefined;
    await act(async () => { read = await out.current!.refresh(); });
    expect(read).toBe(heads);
    expect(out.current!.heads).toBe(heads);
    expect(out.current!.kept).toBe(kept);
    // A changed list still lands.
    await mirror.deletePdf('f1');
    await act(async () => { await out.current!.refresh(); });
    expect(out.current!.heads).not.toBe(heads);
    expect(out.current!.kept?.has('f1')).toBe(false);
  });

  it('a read that rejects leaves it unread, and warns once', async () => {
    const out: { current: KeptPdfs | null } = { current: null };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mirror = await mirrorWith('f1');
      mirror.listPdfHeads = async () => { throw new Error('idb down'); };
      mount(mirror, 'kept', out);
      await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
      expect(out.current?.kept).toBeNull();
      expect(out.current?.heads).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});
