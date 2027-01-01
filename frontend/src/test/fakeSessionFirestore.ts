// An in-memory Firestore for the Groove Sync session subcollection (#1073):
// it applies writes, so a test can read what the doc holds after them, not
// only which calls were made. Use it in place of the SDK:
//   vi.mock('firebase/firestore', async () => (await import('@/test/fakeSessionFirestore')).firestoreModule);
// next to vi.mock('../firebase', () => ({ db: {} })), and fakeFirestore.reset()
// in beforeEach.
//
// Like Firestore for one client: writes are applied in the order they are
// made, synchronously, and a listener hears of them on a microtask, with the
// docs as they are when it is delivered. A set or update that rejects is
// rolled back as Firestore rolls back a write it applied locally: it is
// applied and its snapshot delivered, then the doc goes back to what it was
// (gone, if it was not there) and that is delivered, and only then does the
// promise reject. An update rejected not-found was never applied, and shows
// nothing. A Date in written data is stored as a timestamp, as Firestore does.
// A held set or update (holdNext) stays in flight until the test settles it,
// and is applied only then; a held delete is applied at once, as Firestore
// applies it locally, and only its promise waits.
//
// More lenient than the SDK in two places: it stores `undefined` values
// (Firestore rejects them unless ignoreUndefinedProperties is set), and it
// drops a deleteField() inside a setDoc map (Firestore rejects that).
//
// A minimal local cache (#1081), as the app's persistent cache behaves after
// a reload: cacheFirst(docs) makes the next listener on each collection hear
// those docs first, marked fromCache, and the docs as they are after. While
// setOffline(true), a new listener hears only its cached docs (if any), every
// snapshot is marked fromCache, and getDocFromServer rejects 'unavailable';
// setOffline(false) delivers the docs as they are to every listener.
//
// A held listener (holdNextListener): the next listener on that collection
// hears nothing until the test lets it answer or fails it. It takes no cached
// docs (they stay for the next listener there); let answer while offline, it
// hears nothing until the network is back. Failed, it is gone as a listener Firestore ended, and its error
// callback is called with the code.

type Data = Record<string, unknown>;
interface Ref { path: string }
interface Timestamp { toDate: () => Date }
interface Snapshot { docs: { id: string; data: () => Data }[]; metadata: { fromCache: boolean; hasPendingWrites: boolean } }

export interface FakeWrite { op: 'set' | 'update' | 'delete'; path: string; data?: Record<string, unknown>; failed?: true }

const SERVER_TS = Object.freeze({ fakeSentinel: 'SERVER_TS' });
const DELETE_FIELD = Object.freeze({ fakeSentinel: 'DELETE_FIELD' });

const docs = new Map<string, Data>();
const writes: FakeWrite[] = [];
interface Listener { path: string; next: (snap: Snapshot) => void; held?: true }
const listeners = new Set<Listener>();
/** A held listener: answered or failed by the test. */
export interface HeldListener { answer(): void; fail(code: string): void }
/** By collection path: each is taken by the next listener there. */
const listenHolds = new Map<string, ((settle: HeldListener) => void)[]>();
const rejects = { set: 0, update: 0, delete: 0 };
/** Cached docs by collection path, heard once by the next listener there. */
const cached = new Map<string, Map<string, Data>>();
const network = { offline: false };

/** A held write: settled by the test. */
export interface HeldWrite { resolve(): void; reject(code: string): void }
interface Hold { take: (settle: HeldWrite) => void }
const holds: { set: Hold[]; update: Hold[]; delete: Hold[] } = { set: [], update: [], delete: [] };

function isTimestamp(value: unknown): value is Timestamp {
  return typeof value === 'object' && value !== null && typeof (value as { toDate?: unknown }).toDate === 'function';
}

function isMap(value: unknown): value is Data {
  return Object.prototype.toString.call(value) === '[object Object]' && !isTimestamp(value);
}

function mapValues(data: Data, fn: (value: unknown) => unknown): Data {
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, fn(value)]));
}

/** The data as sent, sentinels shown by name. */
function shown(value: unknown): unknown {
  if (value === SERVER_TS) return 'SERVER_TS';
  if (value === DELETE_FIELD) return 'DELETE_FIELD';
  if (Array.isArray(value)) return value.map(shown);
  if (isMap(value)) return mapValues(value, shown);
  return value;
}

/** A value as stored: timestamps resolved to the write's time. */
function stored(value: unknown, now: Date): unknown {
  if (value === SERVER_TS) return { toDate: () => new Date(now) };
  if (value instanceof Date) {
    const at = new Date(value);
    return { toDate: () => new Date(at) };
  }
  if (Array.isArray(value)) return value.map((v) => stored(v, now));
  if (isMap(value)) {
    const out: Data = {};
    for (const [key, v] of Object.entries(value)) if (v !== DELETE_FIELD) out[key] = stored(v, now);
    return out;
  }
  return value;
}

/** A copy for a reader: plain maps and arrays copied, timestamps kept as they are. */
function copied(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copied);
  if (isMap(value)) return mapValues(value, copied);
  return value;
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));

function snapshotOf(collectionPath: string, from: Map<string, Data> = docs, fromCache = network.offline): Snapshot {
  const children = [...from.entries()].filter(([path]) => parentOf(path) === collectionPath);
  return {
    docs: children.map(([path, data]) => ({ id: path.slice(collectionPath.length + 1), data: () => copied(data) as Data })),
    metadata: { fromCache, hasPendingWrites: false },
  };
}

function deliverLater(listener: Listener) {
  if (listener.held) return;
  void Promise.resolve().then(() => {
    if (listeners.has(listener) && !listener.held) listener.next(snapshotOf(listener.path));
  });
}

function changed(docPath: string) {
  const parent = parentOf(docPath);
  for (const listener of listeners) if (listener.path === parent) deliverLater(listener);
}

function failureError(code: string): Error {
  return Object.assign(new Error(`fake Firestore: ${code}`), { code });
}

function failure(code: string): Promise<never> {
  return Promise.reject(failureError(code));
}

/** A write Firestore applied locally, then rejected: `apply` runs (it says
 *  whether it applied) and its snapshot is delivered, the doc goes back to
 *  what it was and that is delivered, then the promise rejects. */
async function rolledBack(path: string, apply: () => boolean, code: string): Promise<never> {
  const prior = docs.get(path);
  if (apply()) {
    // Queued after the applied write's delivery, so listeners see it first.
    await Promise.resolve();
    if (prior) docs.set(path, prior);
    else docs.delete(path);
    changed(path);
  }
  throw failureError(code);
}

function takeReject(op: 'set' | 'update' | 'delete'): boolean {
  if (rejects[op] === 0) return false;
  rejects[op] -= 1;
  return true;
}

/** The write as made, recorded now; `apply` runs on resolve and says whether
 *  it applied. Rejected, it is rolled back (rolledBack), unless not-found. */
function heldWrite(op: 'set' | 'update', write: FakeWrite, apply: () => boolean): Promise<void> | null {
  const hold = holds[op].shift();
  if (!hold) return null;
  writes.push(write);
  return new Promise<void>((resolve, reject) => {
    const fail = (code: string) => {
      write.failed = true;
      if (code === 'not-found') reject(failureError(code));
      else rolledBack(write.path, apply, code).catch(reject);
    };
    hold.take({
      resolve: () => {
        if (apply()) resolve();
        else {
          write.failed = true;
          reject(failureError('not-found'));
        }
      },
      reject: fail,
    });
  });
}

function applySet(path: string, data: Data): boolean {
  docs.set(path, stored(data, new Date()) as Data);
  changed(path);
  return true;
}

function applyUpdate(path: string, data: Data): boolean {
  const existing = docs.get(path);
  if (!existing) return false;
  const next = copied(existing) as Data;
  const now = new Date();
  for (const [key, value] of Object.entries(data)) {
    const segments = key.split('.');
    let target = next;
    for (const segment of segments.slice(0, -1)) {
      if (!isMap(target[segment])) target[segment] = {};
      target = target[segment] as Data;
    }
    const last = segments[segments.length - 1];
    if (value === DELETE_FIELD) delete target[last];
    else target[last] = stored(value, now);
  }
  docs.set(path, next);
  changed(path);
  return true;
}

function applyDelete(path: string) {
  docs.delete(path);
  changed(path);
}

export const fakeFirestore: {
  /** Stored docs by path; timestamps are stored as { toDate } objects. */
  docs: Map<string, Record<string, unknown>>;
  /** Every write in the order it was made, with the data as sent (sentinels shown as 'SERVER_TS' and 'DELETE_FIELD'). */
  writes: FakeWrite[];
  /** The next write of this kind rejects (code 'unavailable'). A set or update
   *  is rolled back: shown, then the doc as it was, then the rejection. A
   *  delete is not applied. */
  rejectNext(op: 'set' | 'update' | 'delete'): void;
  /** The next write of this kind stays in flight: recorded in `writes` when made,
   *  applied (and its snapshot delivered) on `resolve`, rolled back on `reject`
   *  (as rejectNext; with 'not-found', not applied at all).
   *  An update resolved after its doc is gone rejects with 'not-found'.
   *  A delete is applied (and delivered) when made; `resolve` only settles its
   *  promise, and `reject` puts the doc back, unless a later write made it. */
  holdNext(op: 'set' | 'update' | 'delete'): HeldWrite;
  /** The next listener on this collection hears nothing until `answer` (then
   *  the docs as they are, and each change after) or `fail` (its error
   *  callback gets the code, and it hears nothing more). */
  holdNextListener(collectionPath: string): HeldListener;
  /** Delete a doc as another client would, and deliver the snapshot. */
  removeDoc(path: string): void;
  /** The local cache after a reload: the next listener on each collection
   *  hears these docs (by path) first, marked fromCache. Data as for setDoc. */
  cacheFirst(cachedDocs: Record<string, Record<string, unknown>>): void;
  /** No server: see the header. */
  setOffline(offline: boolean): void;
  reset(): void;
} = {
  docs,
  writes,
  cacheFirst(cachedDocs) {
    const now = new Date();
    for (const [path, data] of Object.entries(cachedDocs)) {
      const parent = parentOf(path);
      if (!cached.has(parent)) cached.set(parent, new Map());
      cached.get(parent)!.set(path, stored(data, now) as Data);
    }
  },
  setOffline(offline) {
    network.offline = offline;
    if (!offline) for (const listener of listeners) deliverLater(listener);
  },
  rejectNext(op) {
    rejects[op] += 1;
  },
  holdNext(op) {
    let settle: HeldWrite | null = null;
    holds[op].push({ take: (s) => { settle = s; } });
    const made = (): HeldWrite => {
      if (!settle) throw new Error(`fake Firestore: the held ${op} has not been made`);
      return settle;
    };
    return {
      resolve: () => made().resolve(),
      reject: (code) => made().reject(code),
    };
  },
  holdNextListener(collectionPath) {
    let settle: HeldListener | null = null;
    if (!listenHolds.has(collectionPath)) listenHolds.set(collectionPath, []);
    listenHolds.get(collectionPath)!.push((s) => { settle = s; });
    const made = (): HeldListener => {
      if (!settle) throw new Error(`fake Firestore: no listener on ${collectionPath} has taken the hold`);
      return settle;
    };
    return {
      answer: () => made().answer(),
      fail: (code) => made().fail(code),
    };
  },
  removeDoc(path) {
    applyDelete(path);
  },
  reset() {
    docs.clear();
    writes.length = 0;
    listeners.clear();
    listenHolds.clear();
    cached.clear();
    network.offline = false;
    rejects.set = 0;
    rejects.update = 0;
    rejects.delete = 0;
    holds.set.length = 0;
    holds.update.length = 0;
    holds.delete.length = 0;
  },
};

interface FakeTransaction {
  get(ref: Ref): Promise<{ exists: () => boolean; data: () => Data | undefined }>;
  update(ref: Ref, data: Data): FakeTransaction;
  delete(ref: Ref): FakeTransaction;
}

export const firestoreModule = {
  doc: (_db: unknown, ...segments: string[]): Ref => ({ path: segments.join('/') }),
  collection: (_db: unknown, ...segments: string[]): Ref => ({ path: segments.join('/') }),
  serverTimestamp: () => SERVER_TS,
  deleteField: () => DELETE_FIELD,

  /** The error callback, if given, is called only for a held listener the test fails. */
  onSnapshot(ref: Ref, next: (snap: Snapshot) => void, error?: (err: Error) => void): () => void {
    const listener: Listener = { path: ref.path, next };
    listeners.add(listener);
    const hold = listenHolds.get(ref.path)?.shift();
    if (hold) {
      listener.held = true;
      hold({
        answer: () => {
          if (!listener.held) return;
          delete listener.held;
          if (!network.offline) deliverLater(listener);
        },
        fail: (code) => {
          if (!listeners.delete(listener)) return;
          void Promise.resolve().then(() => error?.(failureError(code)));
        },
      });
      return () => { listeners.delete(listener); };
    }
    const fromCache = cached.get(ref.path);
    if (fromCache) {
      cached.delete(ref.path);
      const snap = snapshotOf(ref.path, fromCache, true);
      void Promise.resolve().then(() => {
        if (listeners.has(listener)) listener.next(snap);
      });
    }
    if (!network.offline) deliverLater(listener);
    return () => { listeners.delete(listener); };
  },

  /** The doc as the server holds it; rejects 'unavailable' while offline. */
  async getDocFromServer(ref: Ref): Promise<{ exists: () => boolean; data: () => Data | undefined }> {
    if (network.offline) throw failureError('unavailable');
    const data = docs.get(ref.path);
    return { exists: () => data !== undefined, data: () => (data ? (copied(data) as Data) : undefined) };
  },

  setDoc(ref: Ref, data: Data): Promise<void> {
    const apply = () => applySet(ref.path, data);
    if (takeReject('set')) {
      writes.push({ op: 'set', path: ref.path, data: shown(data) as Data, failed: true });
      return rolledBack(ref.path, apply, 'unavailable');
    }
    const write: FakeWrite = { op: 'set', path: ref.path, data: shown(data) as Data };
    const held = heldWrite('set', write, apply);
    if (held) return held;
    writes.push(write);
    apply();
    return Promise.resolve();
  },

  updateDoc(ref: Ref, data: Data): Promise<void> {
    if (takeReject('update')) {
      writes.push({ op: 'update', path: ref.path, data: shown(data) as Data, failed: true });
      return rolledBack(ref.path, () => applyUpdate(ref.path, data), 'unavailable');
    }
    const write: FakeWrite = { op: 'update', path: ref.path, data: shown(data) as Data };
    const held = heldWrite('update', write, () => applyUpdate(ref.path, data));
    if (held) return held;
    if (!docs.has(ref.path)) {
      writes.push({ ...write, failed: true });
      return failure('not-found');
    }
    writes.push(write);
    applyUpdate(ref.path, data);
    return Promise.resolve();
  },

  deleteDoc(ref: Ref): Promise<void> {
    if (takeReject('delete')) {
      writes.push({ op: 'delete', path: ref.path, failed: true });
      return failure('unavailable');
    }
    const write: FakeWrite = { op: 'delete', path: ref.path };
    writes.push(write);
    const prior = docs.get(ref.path);
    applyDelete(ref.path);
    const hold = holds.delete.shift();
    if (!hold) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      hold.take({
        resolve,
        reject: (code) => {
          write.failed = true;
          if (prior && !docs.has(ref.path)) {
            docs.set(ref.path, prior);
            changed(ref.path);
          }
          // After the restored doc's delivery, as rolledBack.
          void Promise.resolve().then(() => reject(failureError(code)));
        },
      });
    });
  },

  /** get, update and delete; the writes apply, in order, when `fn` resolves. */
  async runTransaction<T>(_db: unknown, fn: (tx: FakeTransaction) => Promise<T>): Promise<T> {
    const pending: (() => void)[] = [];
    const tx: FakeTransaction = {
      async get(ref) {
        const data = docs.get(ref.path);
        return { exists: () => data !== undefined, data: () => (data ? (copied(data) as Data) : undefined) };
      },
      update(ref, data) {
        pending.push(() => {
          writes.push({ op: 'update', path: ref.path, data: shown(data) as Data });
          if (!applyUpdate(ref.path, data)) throw Object.assign(new Error('fake Firestore: not-found'), { code: 'not-found' });
        });
        return tx;
      },
      delete(ref) {
        pending.push(() => {
          writes.push({ op: 'delete', path: ref.path });
          applyDelete(ref.path);
        });
        return tx;
      },
    };
    const result = await fn(tx);
    for (const apply of pending) apply();
    return result;
  },
};
