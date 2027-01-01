import { describe, it, expect, beforeEach } from 'vitest';
import { fakeFirestore, firestoreModule as fs } from './fakeSessionFirestore';

const db = {};
const PATH = 'groups/g1/session';
const ref = fs.doc(db, 'groups', 'g1', 'session', 'u1');
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => fakeFirestore.reset());

describe('fakeSessionFirestore', () => {
  it('a set stores the resolved data and records it as sent', async () => {
    await fs.setDoc(ref, { a: 1, at: fs.serverTimestamp(), m: { x: 1 } });
    const stored = fakeFirestore.docs.get(`${PATH}/u1`)!;
    expect(stored.a).toBe(1);
    expect((stored.at as { toDate: () => Date }).toDate()).toBeInstanceOf(Date);
    expect(fakeFirestore.writes).toEqual([{ op: 'set', path: `${PATH}/u1`, data: { a: 1, at: 'SERVER_TS', m: { x: 1 } } }]);
  });

  it('a dotted update sets one nested field and leaves its siblings', async () => {
    await fs.setDoc(ref, { m: { x: 1, y: 2 } });
    await fs.updateDoc(ref, { 'm.x': 5, 'n.deep.z': 3 });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ m: { x: 5, y: 2 }, n: { deep: { z: 3 } } });
  });

  it('a plain key replaces the whole map', async () => {
    await fs.setDoc(ref, { m: { x: 1, y: 2 } });
    await fs.updateDoc(ref, { m: { x: 9 } });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ m: { x: 9 } });
  });

  it('the delete sentinel removes a key, dotted or plain', async () => {
    await fs.setDoc(ref, { m: { x: 1, y: 2 }, p: 1 });
    await fs.updateDoc(ref, { 'm.x': fs.deleteField(), p: fs.deleteField() });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ m: { y: 2 } });
    expect(fakeFirestore.writes[1].data).toEqual({ 'm.x': 'DELETE_FIELD', p: 'DELETE_FIELD' });
  });

  it('an update on a missing doc rejects with not-found and applies nothing', async () => {
    await expect(fs.updateDoc(ref, { a: 1 })).rejects.toMatchObject({ code: 'not-found' });
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
    expect(fakeFirestore.writes).toEqual([{ op: 'update', path: `${PATH}/u1`, data: { a: 1 }, failed: true }]);
  });

  it('rejectNext rejects the next write of that kind with unavailable, rolled back as Firestore does, then clears', async () => {
    const seen: Record<string, unknown>[][] = [];
    fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => { seen.push(snap.docs.map((d) => d.data())); });
    await tick();

    // A set: shown, delivered, gone again, delivered, and only then rejected.
    fakeFirestore.rejectNext('set');
    const setting = fs.setDoc(ref, { a: 1 });
    let seenAtReject: Record<string, unknown>[][] = [];
    await expect(setting.catch((err) => { seenAtReject = [...seen]; throw err; })).rejects.toMatchObject({ code: 'unavailable' });
    expect(seenAtReject).toEqual([[], [{ a: 1 }], []]);
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
    await fs.setDoc(ref, { a: 1 });
    await tick();

    // An update: shown, then back to the doc as it was.
    seen.length = 0;
    fakeFirestore.rejectNext('update');
    await expect(fs.updateDoc(ref, { a: 2 })).rejects.toMatchObject({ code: 'unavailable' });
    expect(seen).toEqual([[{ a: 2 }], [{ a: 1 }]]);
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 1 });
    await fs.updateDoc(ref, { a: 3 });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 3 });
    expect(fakeFirestore.writes.map((w) => [w.op, w.failed ?? false])).toEqual([
      ['set', true], ['set', false], ['update', true], ['update', false],
    ]);
  });

  it('a rejected set over an existing doc goes back to that doc', async () => {
    await fs.setDoc(ref, { a: 1 });
    fakeFirestore.rejectNext('set');
    await expect(fs.setDoc(ref, { b: 2 })).rejects.toMatchObject({ code: 'unavailable' });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 1 });
  });

  it('rejectNext delete rejects with unavailable and leaves the doc', async () => {
    await fs.setDoc(ref, { a: 1 });
    fakeFirestore.rejectNext('delete');
    await expect(fs.deleteDoc(ref)).rejects.toMatchObject({ code: 'unavailable' });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 1 });
    expect(fakeFirestore.writes[1]).toEqual({ op: 'delete', path: `${PATH}/u1`, failed: true });
  });

  it('a held set rejected: shown, delivered, rolled back, delivered, then rejected', async () => {
    const seen: number[] = [];
    fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => { seen.push(snap.docs.length); });
    await tick();

    const set = fakeFirestore.holdNext('set');
    let seenAtReject: number[] = [];
    const setting = fs.setDoc(ref, { a: 1 }).catch((err) => { seenAtReject = [...seen]; throw err; });
    await tick();
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
    set.reject('permission-denied');
    await expect(setting).rejects.toMatchObject({ code: 'permission-denied' });
    expect(seenAtReject).toEqual([0, 1, 0]);
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
    expect(fakeFirestore.writes).toEqual([{ op: 'set', path: `${PATH}/u1`, data: { a: 1 }, failed: true }]);
  });

  it('a held delete is applied at once with its snapshot; only its promise waits', async () => {
    await fs.setDoc(ref, { a: 1 });
    const seen: number[] = [];
    fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => { seen.push(snap.docs.length); });
    await tick();

    const del = fakeFirestore.holdNext('delete');
    let settled = false;
    const deleting = fs.deleteDoc(ref).then(() => { settled = true; });
    await tick();
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
    expect([settled, seen]).toEqual([false, [1, 0]]);
    expect(fakeFirestore.writes[1]).toEqual({ op: 'delete', path: `${PATH}/u1` });
    del.resolve();
    await deleting;
    expect(settled).toBe(true);
  });

  it('a held delete rejected puts the doc back, unless another write made it since, then rejects', async () => {
    await fs.setDoc(ref, { a: 1 });
    const del = fakeFirestore.holdNext('delete');
    const deleting = fs.deleteDoc(ref);
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
    del.reject('permission-denied');
    await expect(deleting).rejects.toMatchObject({ code: 'permission-denied' });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 1 });
    expect(fakeFirestore.writes[1]).toEqual({ op: 'delete', path: `${PATH}/u1`, failed: true });

    const again = fakeFirestore.holdNext('delete');
    const deletingAgain = fs.deleteDoc(ref);
    await fs.setDoc(ref, { b: 2 });
    again.reject('permission-denied');
    await expect(deletingAgain).rejects.toMatchObject({ code: 'permission-denied' });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ b: 2 });
  });

  it('a held write is recorded when made, applied with its snapshot on resolve, and rolled back on reject', async () => {
    const seen: number[] = [];
    fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => { seen.push(snap.docs.length); });
    await tick();

    const set = fakeFirestore.holdNext('set');
    let settled = false;
    const setting = fs.setDoc(ref, { a: 1 }).then(() => { settled = true; });
    await tick();
    expect(fakeFirestore.writes).toEqual([{ op: 'set', path: `${PATH}/u1`, data: { a: 1 } }]);
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
    expect([settled, seen]).toEqual([false, [0]]);
    set.resolve();
    await setting;
    await tick();
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 1 });
    expect(seen).toEqual([0, 1]);

    const docsSeen: Record<string, unknown>[][] = [];
    fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => { docsSeen.push(snap.docs.map((d) => d.data())); });
    await tick();
    docsSeen.length = 0;
    const update = fakeFirestore.holdNext('update');
    const updating = fs.updateDoc(ref, { a: 2 });
    update.reject('permission-denied');
    await expect(updating).rejects.toMatchObject({ code: 'permission-denied' });
    expect(docsSeen).toEqual([[{ a: 2 }], [{ a: 1 }]]);
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 1 });
    expect(fakeFirestore.writes[1]).toEqual({ op: 'update', path: `${PATH}/u1`, data: { a: 2 }, failed: true });

    // Rejected not-found: nothing was applied, so nothing shows.
    docsSeen.length = 0;
    const missing = fakeFirestore.holdNext('update');
    const missingUpdate = fs.updateDoc(ref, { a: 9 });
    missing.reject('not-found');
    await expect(missingUpdate).rejects.toMatchObject({ code: 'not-found' });
    await tick();
    expect(docsSeen).toEqual([]);
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 1 });

    // Resolved after the doc is gone: rejects not-found, as Firestore would.
    const late = fakeFirestore.holdNext('update');
    const lateUpdate = fs.updateDoc(ref, { a: 3 });
    fakeFirestore.removeDoc(`${PATH}/u1`);
    late.resolve();
    await expect(lateUpdate).rejects.toMatchObject({ code: 'not-found' });
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
    expect(fakeFirestore.writes[fakeFirestore.writes.length - 1].failed).toBe(true);
  });

  it('a listener gets the current children on subscribe, then each change, as copies', async () => {
    await fs.setDoc(fs.doc(db, 'groups', 'g1', 'session', 'other'), { n: 0 });
    const seen: Record<string, unknown>[][] = [];
    const unsubscribe = fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => {
      seen.push(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    await tick();
    expect(seen).toEqual([[{ id: 'other', n: 0 }]]);

    await fs.setDoc(ref, { n: 1, m: { x: 1 } });
    await tick();
    expect(seen[1]).toEqual([{ id: 'other', n: 0 }, { id: 'u1', n: 1, m: { x: 1 } }]);
    (seen[1][1].m as Record<string, unknown>).x = 99;
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ n: 1, m: { x: 1 } });

    await fs.updateDoc(ref, { n: 2 });
    await tick();
    fakeFirestore.removeDoc(`${PATH}/other`);
    await tick();
    await fs.deleteDoc(ref);
    await tick();
    expect(seen.slice(2)).toEqual([
      [{ id: 'other', n: 0 }, { id: 'u1', n: 2, m: { x: 1 } }],
      [{ id: 'u1', n: 2, m: { x: 1 } }],
      [],
    ]);
    expect(fakeFirestore.writes.map((w) => w.op)).toEqual(['set', 'set', 'update', 'delete']);

    unsubscribe();
    await fs.setDoc(ref, { n: 3 });
    await tick();
    expect(seen).toHaveLength(5);
  });

  it('a transaction reads, updates and deletes stored docs', async () => {
    await fs.setDoc(ref, { a: 1 });
    const read = await fs.runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      tx.update(ref, { a: 2 });
      return snap.exists() ? snap.data() : null;
    });
    expect(read).toEqual({ a: 1 });
    expect(fakeFirestore.docs.get(`${PATH}/u1`)).toEqual({ a: 2 });
    await fs.runTransaction(db, async (tx) => { tx.delete(ref); });
    expect(fakeFirestore.docs.has(`${PATH}/u1`)).toBe(false);
  });

  it('a held listener hears nothing until it is let answer, then the docs as they are and each change', async () => {
    await fs.setDoc(ref, { n: 1 });
    const held = fakeFirestore.holdNextListener(PATH);
    const seen: number[] = [];
    const errors: unknown[] = [];
    fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => { seen.push(snap.docs.length); }, (err) => { errors.push(err); });
    await fs.updateDoc(ref, { n: 2 });
    await tick();
    expect(seen).toEqual([]);

    held.answer();
    await tick();
    expect(seen).toEqual([1]);
    fakeFirestore.removeDoc(`${PATH}/u1`);
    await tick();
    expect(seen).toEqual([1, 0]);
    expect(errors).toEqual([]);

    // The hold was for one listener: the next one answers by itself.
    const next: number[] = [];
    fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => { next.push(snap.docs.length); });
    await tick();
    expect(next).toEqual([0]);
  });

  it('a held listener failed: its error callback gets the code, and it hears nothing more', async () => {
    const held = fakeFirestore.holdNextListener(PATH);
    const seen: number[] = [];
    const errors: unknown[] = [];
    fs.onSnapshot(fs.collection(db, 'groups', 'g1', 'session'), (snap) => { seen.push(snap.docs.length); }, (err) => { errors.push(err); });
    held.fail('unavailable');
    await tick();
    expect(errors).toMatchObject([{ code: 'unavailable' }]);
    await fs.setDoc(ref, { n: 1 });
    held.answer();
    await tick();
    expect(seen).toEqual([]);
    expect(errors).toHaveLength(1);
  });
});
