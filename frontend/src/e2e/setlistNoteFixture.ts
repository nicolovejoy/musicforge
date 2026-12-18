import type { Setlist, SetlistItem } from '@/types/setlist';

/**
 * #742: hermetic setlists for the paged BarStock viewer's Setlist note e2e
 * (e2e/barstock-paged-setlist-note.spec.ts). Reached through the REAL route
 * (`/setlist/:id` → SetlistDetail → SetlistViewer → App's openBarstock), so
 * the spec drives the same row tap, setlist nav and `useGigNote` the product
 * does; only the Firestore document behind `useSetlist` is replaced.
 *
 * Unlike the row-layout fixture this one is MUTABLE: the editor writes
 * through `updateItemNotes`, and "close the panel, reopen it, the text is
 * there" is only true if the write landed somewhere `useSetlist` reads back.
 * A tiny external store, subscribed through `useSyncExternalStore`, is that
 * somewhere. Everything is behind `IS_E2E` at the call sites (compile-time
 * false in real builds, see seam.ts) and built lazily here, so the prod
 * bundle neither runs nor keeps it.
 */

/** Owned by the e2e user: the Setlist note is editable. */
export const E2E_SETLIST_NOTE_ID = 'e2e-setlist-note';
/** Owned by someone else and shared read-only: a reader. */
export const E2E_SETLIST_NOTE_SHARED_ID = 'e2e-setlist-note-shared';

/** Owned by someone else: one row naming a Drive PDF the reader does not hold (chart import Phase 3, Part B). */
export const E2E_SETLIST_STAND_IN_ID = 'e2e-setlist-stand-in';

/** Owned by the e2e user: the middle row is kept in B♭ minor, the widest key chip, for the viewer toolbar's width pins (e2e/viewer-toolbar-widths.spec.ts). */
export const E2E_SETLIST_WIDE_KEY_ID = 'e2e-setlist-wide-key';

export const E2E_NOTE_BARSTOCK_TITLE = 'Every Morning';
/** A BarStock neighbour on each side, so Next/Previous song stay in the paged viewer. */
export const E2E_NOTE_NEIGHBOUR_TITLE = 'All of Me Changes';
/** The owner's reader-side fixture carries this note on its BarStock row. */
export const E2E_NOTE_FROM_OWNER = 'from the owner: skip the second chorus';

function item(id: string, songTitle: string, position: number, notes: string | null, concertKey = 'c'): SetlistItem {
  return { id, songTitle, position, notes, rendition: { title: songTitle, concertKey, octaveOffset: 0 } };
}

const NAMES: Record<string, string> = {
  [E2E_SETLIST_NOTE_ID]: 'Note Smoke',
  [E2E_SETLIST_NOTE_SHARED_ID]: 'Shared Note Smoke',
  [E2E_SETLIST_WIDE_KEY_ID]: 'Wide Key Smoke',
};

function build(id: string, ownerId: string, barstockNotes: string | null, barstockKey = 'c'): Setlist {
  return {
    id,
    name: NAMES[id],
    ownerId,
    shares: ownerId === 'e2e-test-user' ? [] : [{ kind: 'user', id: 'e2e-test-user' }],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    items: [
      item('neighbour-before', E2E_NOTE_NEIGHBOUR_TITLE, 0, null),
      item('barstock-row', E2E_NOTE_BARSTOCK_TITLE, 1, barstockNotes, barstockKey),
      item('neighbour-after', E2E_NOTE_NEIGHBOUR_TITLE, 2, null),
    ],
  };
}

/** The row names someone else's Drive file; the reader's own PDF of Mock Wave stands in. */
function buildStandIn(): Setlist {
  return {
    id: E2E_SETLIST_STAND_IN_ID,
    name: 'Stand-in Smoke',
    ownerId: 'someone-else',
    shares: [{ kind: 'user', id: 'e2e-test-user' }],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    items: [{
      id: 'stand-in-row',
      songTitle: 'Mock Wave',
      songID: 'drv:someone-else',
      // The owner's PDF is in G minor: a PDF row's rendition stores no key, the row stores the PDF's own.
      pdfKey: 'gm',
      position: 0,
      notes: null,
      rendition: { title: 'Mock Wave', concertKey: '', octaveOffset: 0 },
    }],
  };
}

type Listener = () => void;

let store: Map<string, Setlist> | null = null;
const listeners = new Set<Listener>();

function ensure(): Map<string, Setlist> {
  store ??= new Map([
    [E2E_SETLIST_NOTE_ID, build(E2E_SETLIST_NOTE_ID, 'e2e-test-user', null)],
    [E2E_SETLIST_NOTE_SHARED_ID, build(E2E_SETLIST_NOTE_SHARED_ID, 'someone-else', E2E_NOTE_FROM_OWNER)],
    [E2E_SETLIST_STAND_IN_ID, buildStandIn()],
    [E2E_SETLIST_WIDE_KEY_ID, build(E2E_SETLIST_WIDE_KEY_ID, 'e2e-test-user', null, 'bfm')],
  ]);
  return store;
}

export function isE2eNoteSetlist(id: string | null | undefined): id is string {
  return id === E2E_SETLIST_NOTE_ID || id === E2E_SETLIST_NOTE_SHARED_ID || id === E2E_SETLIST_STAND_IN_ID || id === E2E_SETLIST_WIDE_KEY_ID;
}

/** The current document, or null for any other id. Stable between writes. */
export function e2eNoteSetlist(id: string | null | undefined): Setlist | null {
  return isE2eNoteSetlist(id) ? ensure().get(id) ?? null : null;
}

export function subscribeE2eNoteSetlists(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What `updateItemNotes` does under the seam: a new document, then notify. */
export function e2eUpdateItemNotes(setlistId: string, itemId: string, notes: string | null): void {
  const current = e2eNoteSetlist(setlistId);
  if (!current) return;
  ensure().set(setlistId, {
    ...current,
    updatedAt: new Date(),
    items: current.items.map((i) => (i.id === itemId ? { ...i, notes } : i)),
  });
  listeners.forEach((l) => l());
}
