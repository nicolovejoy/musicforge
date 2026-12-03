/**
 * Setlist item mutations — pure logic (#294).
 *
 * #292 fixed the drag-reorder: it re-reads the document inside a transaction and
 * applies the caller's INTENT to the fresh array, rather than writing the array
 * the caller last saw. Every other item writer in `setlistFirestoreService` still
 * had the old shape — `getSetlist` → build a whole new `items` array → write it —
 * so anything that landed on the server between the read and the write was
 * silently erased. Since #290 that includes band gig notes, which autosave on a
 * ~1s duty cycle, and `updateItem` (key / octave / tempo from the viewer) runs on
 * exactly the surface where a bandmate is typing one.
 *
 * These are single taps, so the window is narrower than a drag — but "narrower"
 * is not "closed", and a lost sentence carries no error on either side.
 *
 * So a write is now expressed as a MUTATION over the fresh array: what the
 * caller means (append this row, drop this id, patch this item's rendition)
 * rather than what the caller's copy of the list looked like. Every field of
 * every untouched row comes from the server, which is what makes a
 * meanwhile-written note survive.
 *
 * Kept pure and separate so the intent of each write is testable without a
 * Firestore transaction; `mutateItems` in setlistFirestoreService.ts is the
 * single place that runs one.
 */

import type { SetlistItem } from '@/types/setlist';
import { decodeFromSetlistItem, type ChartRendition } from '@/types/chartRendition';
import { normalizeKeyToApi } from '@/utils/keyConvert';

/**
 * A write's intent, applied to the array read inside the transaction.
 *
 * Returning `null` means "nothing to do" and SKIPS the write entirely — the
 * addressed item is already gone, or the row being added is already there. That
 * is deliberately not an error: these races resolve to the state the caller
 * wanted, and throwing would surface an alert for a no-op. It also avoids
 * bumping `updatedAt` (which reorders every setlist list in the app) for a write
 * that changes nothing.
 */
export type ItemsMutation = (fresh: SetlistItem[]) => SetlistItem[] | null;

/** `position` is always the array index — the invariant every writer maintains. */
export function reindex(items: SetlistItem[]): SetlistItem[] {
  return items.map((item, index) => ({ ...item, position: index }));
}

/** Append a row. Its `position` comes from the FRESH length, not the caller's. */
export function appendItem(item: SetlistItem): ItemsMutation {
  return (fresh) => reindex([...fresh, item]);
}

/**
 * Append a row unless a song with the same title is already present.
 *
 * The presence check runs against the fresh array on purpose: "My Compositions"
 * is upserted right after a publish, and a second publish (or the same publish
 * from two tabs) must not produce two rows.
 */
export function appendItemUniqueByTitle(item: SetlistItem): ItemsMutation {
  return (fresh) => {
    if (fresh.some((existing) => existing.songTitle === item.songTitle)) return null;
    return reindex([...fresh, item]);
  };
}

/**
 * The rendition a freshly published composition enters "My Compositions" with (#319).
 *
 * The key comes from the chart's own `Key:` header — the author typed it minutes
 * ago on the same screen, and it is the same value the publish sends to the
 * catalog — so the row records it, exactly as every other add path records the
 * key it was added at (`AddToSetlistModal` passes the open viewer's key).
 *
 * This used to be a hardcoded `''`, which is the standing empty-concertKey
 * defect: `resolveItemKey` treats '' as "no key at all", so the row carried
 * nothing, every reader silently fell back to the catalog default, and a
 * `.musicforge.json` export dropped the key outright.
 *
 * Normalized here because storage is canonical API form (#240) while the chart
 * header is chart form — 'Fm' → 'fm', 'Bb' → 'bf'. `normalizeKeyToApi` is
 * idempotent, so a caller that already holds API form is unaffected, and an
 * empty header stays empty rather than becoming an invented key.
 */
export function newCompositionRendition(songTitle: string, concertKey: string): ChartRendition {
  return {
    title: songTitle,
    concertKey: normalizeKeyToApi(concertKey),
    // Concert pitch. Never nil-as-auto — see `feedback_setlist_octave_semantic.md`.
    octaveOffset: 0,
  };
}

/** Drop one row by id. Already gone on the server → nothing to write. */
export function removeItemById(itemId: string): ItemsMutation {
  return (fresh) => {
    if (!fresh.some((item) => item.id === itemId)) return null;
    return reindex(fresh.filter((item) => item.id !== itemId));
  };
}

/** Personal barstock presentation prefs (text size, spacing, barlines) that
 *  share `rendition.options` with the chart options on a setlist item. Nothing
 *  writes or reads them any more (the scroll viewer that did went with #728;
 *  the last reader, `resolveItemBarstockPrefs`, with #738 item 5). They stay
 *  named here on purpose: stored rows still carry them, and this is the list
 *  `writeItemOptions` keeps when Chart Options replaces the options, so a
 *  Chart Options save never strips a stored field (ruling 6: stop reading,
 *  never delete stored data). `renditionCodec` drops them from the wire. */
export const BARSTOCK_PRESENTATION_OPTION_KEYS = ['barstockTextScale', 'barstockSpacing', 'barstockShowBarlines'] as const;
const PRESENTATION_KEYS = new Set<string>(BARSTOCK_PRESENTATION_OPTION_KEYS);

/** Options write rule (rendition propagation review, leak 3). A patch whose
 *  keys are all presentation keys MERGES, so saving text size never touches
 *  the chart options. Any other patch — including `{}` — REPLACES the chart
 *  options and keeps only the item's presentation keys, so a toggle switched
 *  off in Chart Options is saved off. */
function writeItemOptions(
  base: Record<string, boolean | string> | undefined,
  patch: Record<string, boolean | string>,
): Record<string, boolean | string> {
  const keys = Object.keys(patch);
  if (keys.length > 0 && keys.every((k) => PRESENTATION_KEYS.has(k))) return { ...base, ...patch };
  const kept: Record<string, boolean | string> = {};
  for (const [k, v] of Object.entries(base ?? {})) {
    if (PRESENTATION_KEYS.has(k)) kept[k] = v;
  }
  return { ...kept, ...patch };
}

/** ChartRendition patch with an explicit "clear the override" spelling:
 *  `tempoBpm: null` removes the field (undefined still means "don't touch"). */
export type RenditionPatch = Omit<Partial<ChartRendition>, 'tempoBpm'> & {
  tempoBpm?: number | null;
};

/** Apply a ChartRendition patch to a SetlistItem.
 *  Rendition-only write. If an un-migrated item is encountered (no `rendition`
 *  field), seeds it from legacy fields via the tolerant decoder. */
export function applyRenditionPatch(item: SetlistItem, patch: RenditionPatch): SetlistItem {
  const baseRendition: ChartRendition = item.rendition ?? decodeFromSetlistItem({
    songTitle: item.songTitle,
    octaveOffset: item.octaveOffset,
    concertKey: item.concertKey ?? undefined,
    lyricsLanguage: item.lyricsLanguage,
    params: item.params,
  });
  const nextRendition: ChartRendition = { ...baseRendition };
  // #240 write-site normalization: this is the setlist-item persistence
  // chokepoint, so it normalizes whatever it's handed to canonical API form
  // regardless of caller — PERSIST_SETLIST_RENDITION (encodeSetlistItemPatch
  // passes the key through raw), Add to Setlist, SetlistViewer's tempo edit.
  // normalizeKeyToApi is idempotent.
  if (patch.concertKey !== undefined) nextRendition.concertKey = normalizeKeyToApi(patch.concertKey);
  if (patch.octaveOffset !== undefined) nextRendition.octaveOffset = patch.octaveOffset;
  if (patch.tempoBpm !== undefined) {
    if (patch.tempoBpm === null) delete nextRendition.tempoBpm;
    else nextRendition.tempoBpm = patch.tempoBpm;
  }
  if (patch.timeSignature !== undefined) nextRendition.timeSignature = patch.timeSignature;
  if (patch.lyricsLanguage !== undefined) nextRendition.lyricsLanguage = patch.lyricsLanguage;
  if (patch.options !== undefined) {
    nextRendition.options = writeItemOptions(baseRendition.options, patch.options);
  }

  // Drop legacy top-level mirrors on next write — the migration script handles
  // already-stored items; this drop covers everything that flows through writes.
  const {
    concertKey: _concertKey,
    octaveOffset: _octaveOffset,
    lyricsLanguage: _lyricsLanguage,
    params: _params,
    ...rest
  } = item;
  void _concertKey; void _octaveOffset; void _lyricsLanguage; void _params;
  return { ...rest, rendition: nextRendition };
}

/**
 * Patch one item's rendition, leaving every other row exactly as the server has
 * it. The patch is applied to the FRESH row, so a key change no longer carries a
 * stale copy of a bandmate's note along with it.
 *
 * A book-bound setlist is NOT refused for this one — see `mutateItems`.
 */
export function patchItemRendition(itemId: string, patch: RenditionPatch): ItemsMutation {
  return (fresh) => {
    if (!fresh.some((item) => item.id === itemId)) return null;
    return fresh.map((item) => (item.id === itemId ? applyRenditionPatch(item, patch) : item));
  };
}

/**
 * Set (or clear) one item's band gig note (#290).
 *
 * Unlike its neighbours this THROWS when the item is missing rather than
 * skipping: the note editor autosaves and holds the typed text as the only copy
 * of it, so a silent no-op would discard a sentence with no signal at all.
 */
export function setItemNotes(itemId: string, notes: string | null): ItemsMutation {
  return (fresh) => {
    if (!fresh.some((item) => item.id === itemId)) {
      throw new Error('Setlist item not found');
    }
    return fresh.map((item) => (item.id === itemId ? { ...item, notes } : item));
  };
}
