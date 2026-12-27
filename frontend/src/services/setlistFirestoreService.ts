import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  onSnapshot,
  serverTimestamp,
  query,
  orderBy,
  where,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { Setlist, SetlistData, SetlistItem, AddSetlistItemInput } from '@/types/setlist';
import { decodeFromSetlistItem, type ChartRendition } from '@/types/chartRendition';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import type { WrittenRowPointer } from '@/types/chartRef';
import { rowPointer } from '@/utils/chartRowPointer';
import type { CollectionEntry } from '@/storage/driveTypes';
import { repointWholePdfLines, rewriteLinesForMoves, type ChartIdMatch, type EntryMove } from '@/utils/contentsLineRewriteLogic';
import { dropBookLines } from '@/utils/removeBookLogic';
import { followBookLines } from '@/utils/bookLinesFollowLogic';
import { applyReorder } from './setlistReorderLogic';
import {
  buildShareKeys,
  createSetlistMerger,
  type SetlistSubscriptionSlice,
} from './setlistSubscriptionLogic';
import { withGroupShare, withUserShare } from './setlistSharesLogic';
import { myCompositionsNewGroupId, unsharedMyCompositionsId } from './myCompositionsLogic';
import {
  appendItem,
  appendItemUniqueByTitle,
  newCompositionRendition,
  patchItemRendition,
  removeItemById,
  setItemNotes,
  type ItemsMutation,
  type RenditionPatch,
} from './setlistItemsLogic';

export type { RenditionPatch };

const COLLECTION = 'setlists';

/** Build a canonical SetlistItem from a rendition. Rendition-only write — no
 *  legacy top-level mirrors (R-3c cutover; the retired iOS app read rendition first).
 *  The pointer fields arrive as a WrittenRowPointer, which only `rowPointer`
 *  (utils/chartRowPointer.ts) builds: every writer of rows goes through it. */
function buildItem(args: {
  pointer: WrittenRowPointer;
  position: number;
  rendition: ChartRendition;
  notes?: string | null;
  isSetBreak?: boolean;
}): SetlistItem {
  const { pointer, position, rendition, notes, isSetBreak } = args;
  return {
    id: crypto.randomUUID(),
    songTitle: pointer.songTitle,
    ...(pointer.songID ? { songID: pointer.songID } : {}),
    ...(pointer.chartId ? { chartId: pointer.chartId } : {}),
    ...(pointer.pdfSha256 ? { pdfSha256: pointer.pdfSha256 } : {}),
    ...(pointer.pdfKey ? { pdfKey: pointer.pdfKey } : {}),
    ...(pointer.pdfPages ? { pdfPages: pointer.pdfPages } : {}),
    position,
    notes: notes ?? null,
    rendition,
    ...(isSetBreak ? { isSetBreak: true } : {}),
  };
}

function toSetlist(id: string, data: SetlistData): Setlist {
  return {
    id,
    name: data.name,
    ownerId: data.ownerId,
    groupId: data.groupId,
    // Documents written before #560 have no `shares` field at all.
    shares: data.shares ?? [],
    createdAt: data.createdAt?.toDate?.() || new Date(),
    updatedAt: data.updatedAt?.toDate?.() || new Date(),
    items: data.items || [],
    ...(data.sourceBook ? { sourceBook: data.sourceBook } : {}),
    ...(data.copiedFrom
      ? {
          copiedFrom: {
            id: data.copiedFrom.id,
            updatedAt: data.copiedFrom.updatedAt?.toDate?.() || new Date(),
          },
        }
      : {}),
  };
}

/**
 * Subscribe to the setlists a reader can see (#560): the ones they OWN, the
 * ones reaching them through a GROUP, and the ones shared with them DIRECTLY.
 * Three listeners, merged and deduped by `setlistSubscriptionLogic` — that file
 * documents why the two share queries cannot be folded into one (the rules
 * engine refuses a mixed `array-contains-any` key list).
 *
 * The callback does not fire until all three slices have arrived — see
 * `createSetlistMerger` for why a partial first emission is a bug, not a
 * progressive render.
 *
 * Review item 2: each listener carries an ERROR callback. `onSnapshot`'s error
 * callback is terminal (the listener will never call its success callback
 * again), so a failure marks that slice delivered-empty in the merger — same
 * treatment as a group listener the caller never opened for having no
 * groups — and is reported to `onError`, if given, so a caller can log it.
 * Without this, one failing listener would leave the merge at `null` forever
 * and the outer callback would never fire again.
 *
 * @param callback - Called with the merged, deduped, sorted list
 * @param uid - The reader. Empty/undefined means signed out: no setlists.
 * @param groupIds - The reader's groups. No groups = no group listener at all.
 * @param onError - Called when a listener errors, with which slice failed.
 */
export function subscribeToSetlists(
  callback: (setlists: Setlist[]) => void,
  uid: string,
  groupIds?: string[],
  onError?: (err: unknown, slice: SetlistSubscriptionSlice) => void
): Unsubscribe {
  if (!uid) {
    callback([]);
    return () => {}; // No-op unsubscribe
  }

  const merger = createSetlistMerger();
  const emit = () => {
    const merged = merger.merged();
    if (merged !== null) callback(merged);
  };
  const toSetlists = (snapshot: { docs: Array<{ id: string; data: () => unknown }> }) =>
    snapshot.docs.map((d) => toSetlist(d.id, d.data() as SetlistData));
  const fail = (slice: SetlistSubscriptionSlice) => (err: unknown) => {
    merger.markFailed(slice);
    emit();
    onError?.(err, slice);
  };

  // Q1 — mine.
  const unsubOwned = onSnapshot(
    query(collection(db, COLLECTION), where('ownerId', '==', uid), orderBy('updatedAt', 'desc')),
    (snapshot) => {
      merger.setOwned(toSetlists(snapshot));
      emit();
    },
    fail('owned')
  );

  // Q2a — reaching me through a group. `in` takes at most 30 values.
  const groups = (groupIds ?? []).slice(0, 30);
  let unsubGroupShared: Unsubscribe = () => {};
  if (groups.length === 0) {
    // No groups: the listener is skipped, but its slice must still count as
    // delivered or the merge would never emit.
    merger.setGroupShared([]);
  } else {
    unsubGroupShared = onSnapshot(
      query(
        collection(db, COLLECTION),
        where('groupId', 'in', groups),
        orderBy('updatedAt', 'desc')
      ),
      (snapshot) => {
        merger.setGroupShared(toSetlists(snapshot));
        emit();
      },
      fail('group')
    );
  }

  // Q2b — shared with ME. The USER key only: `firestore.rules` cannot evaluate
  // a read under an `array-contains-any` whose key list mixes group and user
  // shares (see setlistSubscriptionLogic).
  const unsubUserShared = onSnapshot(
    query(
      collection(db, COLLECTION),
      where('shares', 'array-contains-any', buildShareKeys(uid)),
      orderBy('updatedAt', 'desc')
    ),
    (snapshot) => {
      merger.setUserShared(toSetlists(snapshot));
      emit();
    },
    fail('user')
  );

  return () => {
    unsubOwned();
    unsubGroupShared();
    unsubUserShared();
  };
}

export function subscribeToSetlist(
  id: string,
  callback: (setlist: Setlist | null) => void
): Unsubscribe {
  const docRef = doc(db, COLLECTION, id);

  return onSnapshot(docRef, (docSnap) => {
    if (!docSnap.exists()) {
      callback(null);
      return;
    }
    callback(toSetlist(docSnap.id, docSnap.data() as SetlistData));
  });
}

export async function getSetlist(id: string): Promise<Setlist | null> {
  const docRef = doc(db, COLLECTION, id);
  const docSnap = await getDoc(docRef);

  if (!docSnap.exists()) {
    return null;
  }

  return toSetlist(docSnap.id, docSnap.data() as SetlistData);
}

/**
 * @param extra - Additional fields folded into the SAME `setDoc` as the rest
 *   of creation: `copiedFrom` and the copied `items` (#560's Copy path), so a
 *   copy is one write and can never land half-built.
 */
export async function createSetlist(
  name: string,
  ownerId: string,
  groupId?: string,
  extra?: Pick<SetlistData, 'copiedFrom'> & { items?: SetlistItem[] }
): Promise<string> {
  const docRef = doc(collection(db, COLLECTION));
  const data: Record<string, unknown> = {
    name,
    ownerId,
    items: extra?.items ?? [],
    // #560: every new setlist carries `shares`, even when empty, so the
    // array-contains-any listener never has to reason about a missing field.
    // `firestore.rules` caps `shares` at 5 entries on create and rejects a group
    // share for a group the creator is not in; at most one group share is
    // written here, so neither limit can be hit from this path.
    shares: groupId ? [{ kind: 'group', id: groupId }] : [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...(extra?.copiedFrom ? { copiedFrom: extra.copiedFrom } : {}),
  };

  if (groupId) {
    // Mirror of the first group share, kept for the migration window only.
    data.groupId = groupId;
  }

  await setDoc(docRef, data);
  return docRef.id;
}

/**
 * Hand a setlist to someone else (#560). Ownership moves; items and the book
 * binding stay exactly as they were. The previous owner is not left locked
 * out: this write ALSO appends a `{kind:'user', id: fromUid}` share for them,
 * in the SAME `updateDoc` as the ownership change, so they keep read access
 * to what they used to own outright (a copy or a re-transfer back is still
 * theirs to make). Existing grants are preserved and the previous-owner
 * share is deduplicated. Legacy group shares are materialized first to keep
 * the groupId mirror valid. A transaction protects the read/replace of shares.
 *
 * `toUid` must name an account with a `users/<uid>` profile doc — the caller
 * is expected to pick the target from a member list (2b's Transfer control),
 * never free text, so this is never handed an id nobody has signed in as.
 */
export async function transferSetlist(id: string, toUid: string, fromUid: string): Promise<void> {
  const docRef = doc(db, COLLECTION, id);
  const { runTransaction } = await import('firebase/firestore');
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists()) throw new Error('Setlist not found');
    const data = snap.data() as SetlistData;
    // Before migration the group grant lives only in groupId. Once shares is
    // written, rules require that grant at index 0, matching the scalar mirror.
    const shares = data.shares ?? (data.groupId ? [{ kind: 'group' as const, id: data.groupId }] : []);
    const nextShares = withUserShare(shares, fromUid);
    tx.update(docRef, {
      ownerId: toUid,
      shares: nextShares,
      updatedAt: serverTimestamp(),
    });
  });
}

/**
 * Attach or detach a group share (#560, for 2b's Share control).
 *
 * Rules invariant (see `setlistSharesLogic.withGroupShare`): `groupId` mirrors
 * `shares[0]` — when a group is shared, it is `shares[0]`; when the share is
 * cleared, no group share may remain anywhere in `shares`. Both fields are
 * written in the SAME `updateDoc` so a reader can never observe one without
 * the other. `groupId` uses `deleteField()` rather than `null` on detach —
 * `firestore.rules` reads it with `.get('groupId', null)`, and a null-valued
 * field vs. an absent one both satisfy that, but absent matches how
 * `createSetlist` already omits it for an unshared setlist.
 */
export async function shareSetlistWithGroup(id: string, groupId: string | null): Promise<void> {
  const docRef = doc(db, COLLECTION, id);
  const snap = await getDoc(docRef);
  if (!snap.exists()) throw new Error('Setlist not found');
  const data = snap.data() as SetlistData;
  const nextShares = withGroupShare(data.shares ?? [], groupId);

  await updateDoc(docRef, {
    groupId: groupId ?? deleteField(),
    shares: nextShares,
    updatedAt: serverTimestamp(),
  });
}

export async function updateSetlist(
  id: string,
  data: Partial<Pick<Setlist, 'name' | 'items'>>
): Promise<void> {
  const docRef = doc(db, COLLECTION, id);
  await updateDoc(docRef, {
    ...data,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteSetlist(id: string): Promise<void> {
  const docRef = doc(db, COLLECTION, id);
  await deleteDoc(docRef);
}

/**
 * THE setlist-items write chokepoint (#294).
 *
 * Every writer used to read the document, build a whole new `items` array from
 * that snapshot, and write it back. Anything that landed on the server in
 * between was silently erased — and since #290 that includes band gig notes,
 * which autosave on a ~1s duty cycle. #292 fixed the drag-reorder this way;
 * this generalises it, so `addItem` / `removeItem` / `updateItem` /
 * `upsertMyCompositions` cannot clobber a note either.
 *
 * The caller supplies INTENT, not an array: a mutation applied to the copy read
 * INSIDE the transaction. Every field of every row the mutation doesn't touch is
 * therefore the server's. A mutation returning `null` means "nothing to do" and
 * no write happens at all (see `ItemsMutation`).
 *
 * `refuseBookBound` is explicit at every call site because the answer differs by
 * intent, and getting it wrong is a product bug either way:
 *  - MEMBERSHIP and ORDER belong to the book — add, remove and reorder refuse,
 *    and the next projection would revert them anyway. The UI already withholds
 *    those affordances, but a UI-only gate is not a gate (the #42 shape), and
 *    `firestore.rules` cannot express this one because it gates on group
 *    membership and the writer IS a legitimate member.
 *  - A per-aspect OVERRIDE is the reader's Overlay (docs/edition-overlay-model.md)
 *    and survives a book revision by design, so `updateItem` must NOT refuse:
 *    transposing a song inside a book-bound setlist is the camp use case.
 *
 * OFFLINE FALLBACK, POSITIVELY GATED. Firestore transactions require
 * connectivity — they cannot be queued — so an OFFLINE-SHAPED failure falls back
 * to the ordinary read-modify-write the offline cache DOES queue. Everything
 * else is rethrown, for the reason spelled out on `OFFLINE_SHAPED_CODES`:
 * `aborted` is what `runTransaction` rejects with after exhausting its retries
 * under WRITE CONTENTION, so gating the fallback negatively reinstates the
 * clobber at exactly the moment the transaction was proving its worth.
 */
export async function mutateItems(
  setlistId: string,
  mutate: ItemsMutation,
  options: { refuseBookBound: boolean }
): Promise<void> {
  const docRef = doc(db, COLLECTION, setlistId);

  // OUTSIDE the try on purpose: a chunk-load failure is not a connectivity
  // answer about Firestore, and letting it reach the catch would degrade a
  // bundling problem into the whole-array clobber this function exists to stop.
  const { runTransaction } = await import('firebase/firestore');

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists()) throw new Error('Setlist not found');
      const data = snap.data() as SetlistData;
      if (options.refuseBookBound && data.sourceBook) throw new BookBoundSetlistError();
      const next = mutate(data.items || []);
      if (next === null) return;
      tx.update(docRef, { items: next, updatedAt: serverTimestamp() });
    });
  } catch (err) {
    // Only a failure that means "the server was unreachable" earns the
    // fallback. A refusal, a contention loss (`aborted`), a rules denial
    // (`permission-denied`) and a missing document are all ANSWERS — rethrown,
    // so the caller sees the real error and #289 captures it rather than the
    // fallback's.
    if (!isOfflineShapedError(err)) throw err;

    const setlist = await getSetlist(setlistId);
    if (!setlist) throw new Error('Setlist not found');
    if (options.refuseBookBound && setlist.sourceBook) throw new BookBoundSetlistError();
    const next = mutate(setlist.items);
    if (next === null) return;
    await updateSetlist(setlistId, { items: next });
  }
}

export async function addItem(
  setlistId: string,
  input: AddSetlistItemInput
): Promise<void> {
  // Leak 4: Add to Setlist hands the viewer's whole rendition. The legacy
  // decode stays for callers that still pass flat fields (search overlay).
  const rendition: ChartRendition = input.rendition
    ? { ...input.rendition, title: input.songTitle, concertKey: normalizeKeyToApi(input.rendition.concertKey) }
    : decodeFromSetlistItem({
        songTitle: input.songTitle,
        octaveOffset: input.octaveOffset,
        concertKey: input.concertKey ?? undefined,
        params: input.params,
      });

  const newItem = buildItem({
    pointer: rowPointer(input),
    // Rewritten from the FRESH array's length inside the transaction. Reading it
    // from a pre-transaction snapshot is how two concurrent adds used to land on
    // the same `position`.
    position: 0,
    rendition,
    notes: input.notes ?? null,
  });

  await mutateItems(setlistId, appendItem(newItem), { refuseBookBound: true });
}

export async function removeItem(
  setlistId: string,
  itemId: string
): Promise<void> {
  await mutateItems(setlistId, removeItemById(itemId), { refuseBookBound: true });
}

/**
 * Reorder a setlist (#292).
 *
 * Only the ORDER of `items` is taken from the caller — see `applyReorder` for
 * how concurrent adds and deletes resolve.
 */
export async function reorderItems(
  setlistId: string,
  items: SetlistItem[]
): Promise<void> {
  const orderedIds = items.map((item) => item.id);
  await mutateItems(
    setlistId,
    (fresh) => applyReorder(fresh, orderedIds),
    { refuseBookBound: true }
  );
}

/**
 * Patch one setlist item's rendition — key, octave, tempo, options (#294).
 *
 * Book-bound setlists are deliberately NOT refused: this is the reader's
 * Overlay, which survives a book revision by design.
 */
export async function updateItem(
  setlistId: string,
  itemId: string,
  patch: RenditionPatch
): Promise<void> {
  await mutateItems(setlistId, patchItemRendition(itemId, patch), { refuseBookBound: false });
}

/**
 * Move the lines of one setlist that name a song of a PDF with many songs onto
 * the song's new pages (chart import's contents editor). A pointer repair is
 * neither membership nor order, so a setlist with a `sourceBook` is rewritten
 * too. The lines come from the transaction's own read.
 */
export async function rewriteCollectionLines(
  setlistId: string,
  collectionId: string,
  before: readonly CollectionEntry[],
  moves: readonly EntryMove[]
): Promise<void> {
  await mutateItems(setlistId, rewriteLinesForMoves(collectionId, before, moves), { refuseBookBound: false });
}

/**
 * Point the lines of one setlist that open a one-chart PDF whole at one song of
 * it, after the PDF was split into songs. Same terms as `rewriteCollectionLines`:
 * a setlist with a `sourceBook` is repointed, and the lines come from the
 * transaction's own read.
 */
export async function repointCollectionLines(
  setlistId: string,
  fileId: string,
  entry: CollectionEntry,
  /**
   * The whole PDF's chart id before the split: a line that names it is repointed too, unless its Drive id names
   * another file the person holds under that chart id.
   */
  byChart?: ChartIdMatch
): Promise<void> {
  await mutateItems(setlistId, repointWholePdfLines(fileId, entry, byChart), { refuseBookBound: false });
}

/**
 * Delete the lines of one setlist that open a song of a PDF with many songs, after the PDF was removed whole from its
 * viewer. `entries` are the PDF's songs as they were before the remove; the lines come from the transaction's own
 * read. A removed line is membership, so a setlist with a `sourceBook` refuses, as `removeItem` does.
 */
export async function removeCollectionLines(
  setlistId: string,
  collectionId: string,
  entries: readonly CollectionEntry[]
): Promise<void> {
  await mutateItems(setlistId, dropBookLines(collectionId, entries), { refuseBookBound: true });
}

/**
 * Point the lines of one setlist that open a song of a removed PDF with many songs at the song of the same title in
 * its newer file (the import list's "Remove the older one", then Import). `oldEntries` are the removed PDF's songs as
 * they were before the remove; `newSha256` is the new file's hash, which a followed line takes (or drops when there
 * is none). Same terms as `rewriteCollectionLines`: a setlist with a `sourceBook` is repointed, and the lines come
 * from the transaction's own read.
 */
export async function followCollectionLines(
  setlistId: string,
  oldCollectionId: string,
  oldEntries: readonly CollectionEntry[],
  newCollectionId: string,
  newEntries: readonly CollectionEntry[],
  newSha256?: string | null
): Promise<void> {
  await mutateItems(
    setlistId,
    followBookLines(oldCollectionId, oldEntries, newCollectionId, newEntries, newSha256),
    { refuseBookBound: false },
  );
}

/** Thrown when a gig-note write is refused because the setlist follows a book. */
export class BookBoundSetlistError extends Error {
  constructor() {
    super("This setlist follows a book, so its notes can't be edited here");
    this.name = 'BookBoundSetlistError';
  }
}

/**
 * Firestore error codes that mean "this transaction could not run because the
 * server was not reachable" — the ONLY reason to fall back to a queued
 * read-modify-write.
 *
 * A POSITIVE list, and that is the whole point. Gating the fallback negatively
 * (fall back on anything that is not a refusal) sent `aborted` down it — and
 * `aborted` is precisely what `runTransaction` rejects with after exhausting
 * its retries under WRITE CONTENTION. So the clobber the transaction exists to
 * prevent came back at the exact moment contention proved it was needed.
 * `permission-denied` went the same way, wasting a doomed round trip and
 * handing the caller the fallback's error instead of the real one, which is
 * also what #289's capture would have recorded.
 *
 * Anything not on this list is rethrown, which puts it in the editor's existing
 * held-failure + Retry path — where a genuine contention loss belongs.
 */
const OFFLINE_SHAPED_CODES = new Set([
  'unavailable',       // no connection, or the backend is unreachable
  'deadline-exceeded', // the request never got an answer in time
  'cancelled',         // the SDK gave up on the round trip
]);

/** Whether a failed transaction should be retried through the offline path. */
export function isOfflineShapedError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && OFFLINE_SHAPED_CODES.has(code);
}

/**
 * Set one item's band gig note (#290), touching ONLY that item's `notes`.
 *
 * A gig note AUTOSAVES on a ~1s duty cycle, which is what first made the
 * whole-array read-modify-write a routine clobber between two band members: the
 * loser's edit simply disappeared, with no error anywhere. It goes through
 * `mutateItems` like every other item write now. Book-bound setlists accept
 * notes (#329): they are an Overlay aspect, carried forward by songID on
 * re-projection.
 *
 * `setItemNotes` THROWS rather than skipping when the item is missing: the editor
 * holds the typed text as the only copy of it, so a silent no-op would discard a
 * sentence. The rejection lands in the editor's held-failure + Retry path.
 */
export async function updateItemNotes(
  setlistId: string,
  itemId: string,
  notes: string | null
): Promise<void> {
  // #329: notes are an Overlay aspect like rendition patches — book-bound
  // setlists accept them; re-projection carries them forward by songID.
  await mutateItems(setlistId, setItemNotes(itemId, notes), { refuseBookBound: false });
}

export async function importSetlist(
  name: string,
  ownerId: string,
  items: Array<{
    songTitle: string;
    songID?: string | null;
    concertKey?: string | null;
    octaveOffset?: number;
    notes?: string | null;
    isSetBreak?: boolean;
    params?: Record<string, string | boolean>;
    chartId?: string;
  }>,
  groupId?: string
): Promise<string> {
  const newId = await createSetlist(name, ownerId, groupId);

  const setlistItems: SetlistItem[] = items.map((item, index) => {
    const rendition = decodeFromSetlistItem({
      songTitle: item.songTitle,
      octaveOffset: item.octaveOffset,
      concertKey: item.concertKey ?? undefined,
      params: item.params,
    });
    return buildItem({
      // Named fields only: an imported item never carries a file hash or a
      // PDF key (chart import Phase 3, Part B), whatever extra fields it arrives with.
      pointer: rowPointer({ songTitle: item.songTitle, songID: item.songID, chartId: item.chartId }),
      position: index,
      rendition,
      notes: item.notes ?? null,
      isSetBreak: item.isSetBreak,
    });
  });

  if (setlistItems.length > 0) {
    await updateSetlist(newId, { items: setlistItems });
  }

  return newId;
}

const MY_COMPOSITIONS_NAME = 'My Compositions';

/** Upsert the "My Compositions" setlist after publishing a song.
 *  Creates the setlist if it doesn't exist, adds the song if not already present.
 *
 *  `concertKey` is the composition's authored `Key:` header (chart form — 'Fm',
 *  'Bb'); it is normalized to storage form on the way in. It has NO default on
 *  purpose: the row used to be written with a hardcoded empty key (#319), and a
 *  defaulted parameter would let a future call site reintroduce that silently.
 *  Pass '' only when the chart genuinely declares no key.
 *
 *  `mayShareWithBand` (#1099) is false for an email-and-password account whose
 *  address is unconfirmed: the rules refuse it a new setlist in a band, so the
 *  song goes into the account's unshared "My Compositions" (made if missing)
 *  and the publish is unaffected. It has no default for the same reason as
 *  `concertKey`. */
export async function upsertMyCompositions(
  songTitle: string,
  ownerId: string,
  groupId: string | undefined,
  concertKey: string,
  mayShareWithBand: boolean
): Promise<void> {
  if (!groupId) return; // Can't create setlists without a group

  // Find existing "My Compositions" setlist for this user in this group
  const q = query(
    collection(db, COLLECTION),
    where('ownerId', '==', ownerId),
    where('groupId', '==', groupId),
    where('name', '==', MY_COMPOSITIONS_NAME)
  );
  const { getDocs } = await import('firebase/firestore');
  const snapshot = await getDocs(q);

  let setlistId: string | null = snapshot.empty ? null : snapshot.docs[0].id;
  if (!setlistId && !mayShareWithBand) {
    // #1099: no list in the band yet, and the account may not make one there.
    // Reuse the account's unshared one, so repeat publishes land together.
    const mine = await getDocs(query(
      collection(db, COLLECTION),
      where('ownerId', '==', ownerId),
      where('name', '==', MY_COMPOSITIONS_NAME)
    ));
    setlistId = unsharedMyCompositionsId(
      mine.docs.map((d) => ({ id: d.id, groupId: (d.data() as SetlistData).groupId })),
    );
  }
  if (!setlistId) {
    setlistId = await createSetlist(
      MY_COMPOSITIONS_NAME,
      ownerId,
      myCompositionsNewGroupId(groupId, mayShareWithBand),
    );
  }

  const newItem = buildItem({
    pointer: rowPointer({ songTitle }),
    // Rewritten from the fresh array inside the transaction.
    position: 0,
    rendition: newCompositionRendition(songTitle, concertKey),
    notes: null,
  });

  // The already-present check moved INSIDE the transaction (#294): it used to
  // run against a snapshot read before the write, so two publishes in flight at
  // once — or one publish racing a manual add — could both see an absent title
  // and write two rows. `appendItemUniqueByTitle` returning null skips the write
  // entirely rather than bumping `updatedAt` for nothing.
  await mutateItems(setlistId, appendItemUniqueByTitle(newItem), { refuseBookBound: true });
}

/**
 * Copy a setlist into the caller's own hands (#560).
 *
 * The copy is NOT the source's twin: the caller owns it, it is shared with
 * nobody, and it carries no `groupId`. That is the whole point — Copy is how a
 * reader of a read-only shared setlist gets one they can edit. `copiedFrom`
 * records the source and the source's `updatedAt` at copy time so a later
 * surface can say how far behind the copy has drifted.
 */
export async function copySetlist(
  sourceId: string,
  newName: string,
  ownerId: string
): Promise<string> {
  const source = await getSetlist(sourceId);
  if (!source) throw new Error('Source setlist not found');

  // Copy items with new IDs; build from rendition so the clone lands canonical.
  const newItems = source.items.map((item, index) => {
    const rendition = item.rendition ?? decodeFromSetlistItem({
      songTitle: item.songTitle,
      octaveOffset: item.octaveOffset,
      concertKey: item.concertKey ?? undefined,
      lyricsLanguage: item.lyricsLanguage,
      params: item.params,
    });
    return buildItem({
      // Both pointers travel: songID carries the copy's own file or catalog id
      // (#566 re-review 3), chartId carries which chart it is. Dropping
      // chartId turned a missing-chart row into a title-only row, which could
      // open a different chart with the same title.
      pointer: rowPointer(item),
      position: index,
      rendition,
      notes: item.notes,
      isSetBreak: item.isSetBreak,
    });
  });

  // Owner = self, shares = [], no groupId. `copiedFrom` and the items go in
  // the creating `setDoc` (review item 11) — one write, never a half-built copy.
  const newId = await createSetlist(newName, ownerId, undefined, {
    copiedFrom: { id: sourceId, updatedAt: Timestamp.fromDate(source.updatedAt) },
    items: newItems,
  });

  return newId;
}
