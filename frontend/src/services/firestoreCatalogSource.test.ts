import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Firestore } from 'firebase/firestore';

type Recorded = { target: unknown; options: unknown; next: (snap: unknown) => void; error: (e: unknown) => void; unsub: ReturnType<typeof vi.fn> };
const recorded: Recorded[] = [];

vi.mock('firebase/firestore', () => ({
  collection: (...args: unknown[]) => ({ kind: 'collection', args }),
  query: (...args: unknown[]) => ({ kind: 'query', args }),
  where: (...args: unknown[]) => ({ kind: 'where', args }),
  doc: (...args: unknown[]) => ({ kind: 'doc', args }),
  onSnapshot: (target: unknown, options: unknown, next: (snap: unknown) => void, error: (e: unknown) => void) => {
    const unsub = vi.fn();
    recorded.push({ target, options, next, error, unsub });
    return unsub;
  },
}));

vi.mock('@/hooks/catalogRowLogic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/catalogRowLogic')>();
  return { ...actual, snapshotToCatalogRows: vi.fn(actual.snapshotToCatalogRows) };
});

import { snapshotToCatalogRows } from '@/hooks/catalogRowLogic';
import { subscribeFirestoreCatalog, type FirestoreCatalogHandlers } from './firestoreCatalogSource';

const db = { kind: 'db' } as unknown as Firestore;

function handlers(): FirestoreCatalogHandlers {
  return { onRows: vi.fn(), onRowsError: vi.fn(), onMeta: vi.fn(), onMetaError: vi.fn() };
}

type Doc = Record<string, unknown>;
function rowsSnap(docs: Doc[], opts: { fromCache?: boolean; changes?: number } = {}) {
  return {
    metadata: { fromCache: opts.fromCache ?? false },
    docs: docs.map((d) => ({ data: () => d })),
    docChanges: () => new Array(opts.changes ?? 0).fill({}),
  };
}
function metaSnap(data: Doc | null, fromCache: boolean) {
  return { exists: () => data !== null, data: () => data, metadata: { fromCache } };
}

const [ROWS, META] = [0, 1];

beforeEach(() => {
  recorded.length = 0;
});

describe('subscribeFirestoreCatalog', () => {
  it('opens two listeners, both with metadata changes', () => {
    subscribeFirestoreCatalog(db, handlers());
    expect(recorded).toHaveLength(2);
    expect(recorded[ROWS].options).toEqual({ includeMetadataChanges: true });
    expect(recorded[META].options).toEqual({ includeMetadataChanges: true });
    // The audience filter the backend route uses (app.py get_catalog) and useCatalog's listener.
    expect(recorded[ROWS].target).toEqual({
      kind: 'query',
      args: [
        { kind: 'collection', args: [db, 'publishedSongs'] },
        { kind: 'where', args: ['audiences', 'array-contains', 'public'] },
      ],
    });
    expect(recorded[META].target).toEqual({ kind: 'doc', args: [db, 'catalogMeta', 'current'] });
  });

  it('the first snapshot is mapped and sorted, even with no doc changes reported', () => {
    const h = handlers();
    subscribeFirestoreCatalog(db, h);
    recorded[ROWS].next(rowsSnap([{ title: 'Body and Soul' }, { title: 'All of Me' }], { fromCache: true, changes: 0 }));
    expect(h.onRows).toHaveBeenCalledTimes(1);
    const arg = (h.onRows as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(arg.fromCache).toBe(true);
    expect(arg.rows.map((r: { title: string }) => r.title)).toEqual(['All of Me', 'Body and Soul']);
  });

  it('an empty first snapshot gives an empty list, not null', () => {
    const h = handlers();
    subscribeFirestoreCatalog(db, h);
    recorded[ROWS].next(rowsSnap([], { fromCache: false, changes: 0 }));
    expect(h.onRows).toHaveBeenCalledWith({ fromCache: false, rows: [] });
  });

  it('a later metadata-only snapshot gives rows null', () => {
    const h = handlers();
    subscribeFirestoreCatalog(db, h);
    recorded[ROWS].next(rowsSnap([{ title: 'All of Me' }], { fromCache: true, changes: 1 }));
    recorded[ROWS].next(rowsSnap([{ title: 'All of Me' }], { fromCache: false, changes: 0 }));
    expect(h.onRows).toHaveBeenLastCalledWith({ fromCache: false, rows: null });
  });

  it('a later snapshot with a changed doc is mapped again', () => {
    const h = handlers();
    subscribeFirestoreCatalog(db, h);
    recorded[ROWS].next(rowsSnap([{ title: 'All of Me' }], { changes: 1 }));
    recorded[ROWS].next(rowsSnap([{ title: 'All of Me' }, { title: 'Autumn Leaves' }], { changes: 1 }));
    const arg = (h.onRows as ReturnType<typeof vi.fn>).mock.calls[1][0];
    expect(arg.rows.map((r: { title: string }) => r.title)).toEqual(['All of Me', 'Autumn Leaves']);
  });

  it('equal sort keys keep the stream (document id) order, in either direction', () => {
    // "The Song" and "Song" share a route sort key; the route leaves such ties in
    // Firestore stream order, so the subscriber must not reorder before the stable sort.
    const first = { title: 'The Song', chartId: 'a' };
    const second = { title: 'Song', chartId: 'b' };
    const h = handlers();
    subscribeFirestoreCatalog(db, h);
    recorded[ROWS].next(rowsSnap([first, second]));
    recorded[ROWS].next(rowsSnap([second, first], { changes: 1 }));
    const calls = (h.onRows as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0][0].rows.map((r: { chart_id: string }) => r.chart_id)).toEqual(['a', 'b']);
    expect(calls[1][0].rows.map((r: { chart_id: string }) => r.chart_id)).toEqual(['b', 'a']);
  });

  it('the meta doc is read through catalogMetaFromDoc', () => {
    const h = handlers();
    subscribeFirestoreCatalog(db, h);
    const providers = { lilypond: { includeVersion: 'abc123' } };
    const registry = {
      options: [{ name: 'lyrics', type: 'toggle' }],
      choices: [{ option: 'lyrics', name: 'Lyrics' }],
    };
    recorded[META].next(metaSnap({ providers, chartOptionsRegistry: registry }, false));
    expect(h.onMeta).toHaveBeenLastCalledWith({ exists: true, fromCache: false, meta: { providers, registry } });
    recorded[META].next(metaSnap(null, true));
    expect(h.onMeta).toHaveBeenLastCalledWith({ exists: false, fromCache: true, meta: null });
  });

  it('errors go to their own handlers', () => {
    const h = handlers();
    subscribeFirestoreCatalog(db, h);
    const err = { code: 'permission-denied' };
    recorded[ROWS].error(err);
    expect(h.onRowsError).toHaveBeenCalledTimes(1);
    expect(h.onRowsError).toHaveBeenCalledWith(err);
    expect(h.onMetaError).not.toHaveBeenCalled();
    recorded[META].error(err);
    expect(h.onMetaError).toHaveBeenCalledTimes(1);
    expect(h.onMetaError).toHaveBeenCalledWith(err);
    expect(h.onRowsError).toHaveBeenCalledTimes(1);
  });

  it('a snapshot whose mapping throws goes to onRowsError, and a later good snapshot still maps', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const boom = new Error('unmappable doc');
    vi.mocked(snapshotToCatalogRows).mockImplementationOnce(() => { throw boom; });
    const h = handlers();
    subscribeFirestoreCatalog(db, h);
    recorded[ROWS].next(rowsSnap([{ title: 'All of Me' }]));
    expect(h.onRowsError).toHaveBeenCalledTimes(1);
    expect(h.onRowsError).toHaveBeenCalledWith(boom);
    expect(h.onRows).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[catalog] a publishedSongs snapshot could not be mapped', boom);

    recorded[ROWS].next(rowsSnap([{ title: 'Autumn Leaves' }], { changes: 1 }));
    expect(h.onRows).toHaveBeenCalledTimes(1);
    const arg = (h.onRows as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(arg.rows.map((r: { title: string }) => r.title)).toEqual(['Autumn Leaves']);
    expect(h.onRowsError).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('the returned function closes both listeners', () => {
    const close = subscribeFirestoreCatalog(db, handlers());
    expect(recorded[ROWS].unsub).not.toHaveBeenCalled();
    close();
    expect(recorded[ROWS].unsub).toHaveBeenCalledTimes(1);
    expect(recorded[META].unsub).toHaveBeenCalledTimes(1);
  });
});
