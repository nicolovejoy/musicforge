/**
 * Refused note text, held per write target and OUTLIVING the editor that typed
 * it — for BOTH note tiers (#288 private, #290 band).
 *
 * This started as `gigNoteFailures.ts`, band-only, and the reason it is now
 * shared is decision N3: after a rejected write the editor can be closed, and
 * once it is, nothing on screen says the text never landed. The badge and the
 * toolbar icon show the STORED note, which is the one thing that is definitely
 * not what the reader typed. So the fact "there is text this song's store
 * refused" has to be readable from OUTSIDE the editor, by chrome that is not a
 * descendant of it and outlives it — which is exactly what a module-scoped
 * holder is, and exactly what component state can never be.
 *
 * The private tier had the same hole the band tier closed in #290 review 8, one
 * layer further along: `SongNote`'s `failed` flag and its draft live in
 * component state, and that component is REUSED across a setlist page-through
 * (the PDF viewer is unkeyed, the reducer preserves `state.viewer`) AND
 * unmounted whenever the note popover closes. Either event destroyed the only
 * copy of text the store had refused. Both tiers now hold here instead.
 *
 * TWO RULES, both inherited from the band tier because they are not band-
 * specific at all:
 *
 *   supersession  each hold records the stored value it was written AGAINST. A
 *                 reader whose store no longer matches that baseline is looking
 *                 at a different world — another device wrote since — so the
 *                 hold is void rather than masking the newer note all session
 *                 and then overwriting it on Retry. Ordinary for a shared band
 *                 note; rarer but real for a private note edited on two devices.
 *   newer typing  the reader's own newer text for the same target supersedes a
 *                 hold outright (the callers clear on every keystroke).
 *
 * Module scope rather than a React context: the holder has to outlive not just
 * the editor but the component instance, and every consumer reads it
 * synchronously during a render-phase target change — precisely when a context
 * value would still be a render behind. Chrome that must REPAINT when a hold
 * appears subscribes instead; see `subscribeNoteFailures` and
 * `useNoteFailureWarning`.
 *
 * Lifetime is the app session. A safety net, never storage.
 */

/**
 * Which tier a key belongs to. Namespaced so an annotation document ID can never
 * collide with a `setlistId/itemId`. Named apart from `gigNotesLogic`'s
 * presentation-order `NoteTier` deliberately: that one decides what is DRAWN and
 * in what order, this one only partitions a key space.
 */
export type NoteFailureTier = 'mine' | 'band';

export interface HeldNoteFailure {
  /** The text the store refused. The only copy of it. */
  text: string;
  /** What the store held when that write went out. */
  baseline: string;
}

/** The registry key for one tier's target. */
export function noteFailureKey(tier: NoteFailureTier, target: string): string {
  return `${tier}:${target}`;
}

/** One thing to ask about: a target, and what the store holds for it NOW. */
export interface NoteFailureQuery {
  key: string;
  /**
   * The stored value, for the supersession rule. `undefined` = "the caller
   * cannot say", which reads as never superseded — the same meaning
   * `AutosaveQueue.Pending.baseline`'s nil had in the retired iOS app.
   */
  stored?: string;
}

// MARK: - Pure logic
//
// Everything below this line that takes a map is pure and takes the map as an
// argument, so the rules can be tested (and pinned against the shared fixture)
// without touching module state. The mutable registry underneath is a thin
// wrapper over exactly these functions.

export type NoteFailureMap = ReadonlyMap<string, HeldNoteFailure>;

/**
 * The refused text for this target, or undefined when there is none — or when
 * the stored value has moved on from what the failure was written against.
 *
 * Pure: a superseded entry is reported as absent but not deleted, so this is
 * safe to call during render. `pruneNoteFailure` does the deleting.
 */
export function heldFailureText(
  held: NoteFailureMap,
  key: string,
  storedNow: string | undefined
): string | undefined {
  const entry = held.get(key);
  if (entry === undefined) return undefined;
  if (storedNow === undefined) return entry.text;
  return entry.baseline === storedNow ? entry.text : undefined;
}

/**
 * Whether ANY of these targets is holding refused text — the predicate the
 * warning treatment on the badge and the toolbar icons is gated on (N3).
 *
 * A union, deliberately: one icon stands for both notes, so either tier alone
 * is enough to warn. Silence about a held band note because the private one
 * saved fine would be exactly the reassuring lie this signal exists to remove.
 */
export function hasHeldFailure(held: NoteFailureMap, queries: readonly NoteFailureQuery[]): boolean {
  return queries.some((q) => heldFailureText(held, q.key, q.stored) !== undefined);
}

// MARK: - The registry

const held = new Map<string, HeldNoteFailure>();

/**
 * Bumped on every mutation. Chrome outside the editor cannot poll a Map, and a
 * held failure has to reach the icon in the frame it happens — so subscribers
 * read this counter through `useSyncExternalStore`. A version number rather
 * than the map itself because `getSnapshot` must return something stable
 * between mutations, and a Map is mutated in place.
 */
let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** React's external-store contract: subscribe, read `getNoteFailureVersion`. */
export function subscribeNoteFailures(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getNoteFailureVersion(): number {
  return version;
}

/**
 * Remember text the store refused for this target, against the stored value it
 * was written over.
 *
 * Called for EVERY rejection, including one that settles after the reader has
 * paged away — surfacing it in an editor is gated on being the current target,
 * but keeping it never is. That asymmetry is the point: the message is about a
 * song they are no longer looking at, the text is still theirs.
 */
export function holdNoteFailure(key: string, text: string, baseline: string): void {
  held.set(key, { text, baseline });
  changed();
}

/** See `heldFailureText`. Reads the registry; still safe during render. */
export function resolveNoteFailure(key: string, storedNow?: string): string | undefined {
  return heldFailureText(held, key, storedNow);
}

/** Whether any of these targets holds refused text. Reads the registry. */
export function hasNoteFailure(queries: readonly NoteFailureQuery[]): boolean {
  return hasHeldFailure(held, queries);
}

/** Delete a hold that `resolveNoteFailure` would now report as absent. */
export function pruneNoteFailure(key: string, storedNow: string): void {
  const entry = held.get(key);
  if (entry !== undefined && entry.baseline !== storedNow) {
    held.delete(key);
    changed();
  }
}

/**
 * Forget the failure — a write for this target has landed, or the reader's
 * newer text has superseded it.
 */
export function clearNoteFailure(key: string): void {
  if (held.delete(key)) changed();
}

/** Tests only: start from nothing. */
export function resetNoteFailures(): void {
  if (held.size > 0) {
    held.clear();
    changed();
  }
}
