/**
 * Autosave scheduling for SongNote (#288) — pure, framework-free.
 *
 * Typing IS saving: there is no Save button on either platform. The two things
 * that makes hard are both about TIME, which is why they live here rather than
 * inside a component:
 *
 *   identity  a write is scheduled by a keystroke and fires ~a second later,
 *             by which point the surrounding viewer may be showing a different
 *             song (both viewers reuse ONE SongNote across a setlist
 *             page-through). The write must land on the song the keystroke
 *             happened under, so the caller hands its identity in at SCHEDULE
 *             time and it is carried through untouched. Nothing here ever asks
 *             "what song is showing now" — it cannot, and that is the point.
 *
 *   seeding   opening an editor puts the stored note into a textarea. That is
 *             not an edit and must never queue a write: if a newer snapshot
 *             lands from another device during the debounce window, a queued
 *             seed-write would flush the OLD text over it. `seed()` moves the
 *             suppressed value without arming anything, and `schedule()` skips
 *             a value equal to the last one handed over.
 *
 * The suppression is against the LAST value handed over, not the original seed:
 * Undo restores exactly the open-snapshot, and by then the store holds the
 * edited text, so that write must go through.
 */

/**
 * How long typing must pause before a write goes out. Matches the iOS leg —
 * long enough that a normal sentence is one write, short enough that closing
 * the laptop a second after typing has already saved.
 */
export const AUTOSAVE_DELAY_MS = 1000;

export interface PendingWrite<K> {
  text: string;
  /** Whatever the caller needs to address the write — captured at schedule time. */
  key: K;
}

export interface AutosaveScheduler<K> {
  /**
   * What to do when a write comes due. Settable rather than fixed at
   * construction so a React caller can keep it current WITHOUT handing a ref
   * into this module during render (which `react-hooks/refs` rejects, rightly:
   * a ref read during render is a bug waiting to happen). Callers re-set it
   * from a layout effect, which always runs before a timer can fire.
   */
  setHandler(handler: (pending: PendingWrite<K>) => void): void;
  /**
   * Declare a value as already-stored: the editor was seeded with it, or a
   * snapshot re-seeded it. Never arms a write, and never disarms one either —
   * see the suppression rule in `schedule`.
   */
  seed(text: string): void;
  /**
   * Queue a write of `text` against `key`, debounced. Returns false when the
   * value is already on its way (nothing to save).
   */
  schedule(text: string, key: K): boolean;
  /** Fire any pending write NOW. Returns what was fired, or null. */
  flush(): PendingWrite<K> | null;
  /** Disarm a pending write when its permission has been revoked. */
  cancel(): void;
}

export function createAutosaveScheduler<K>(opts: {
  onFire?: (pending: PendingWrite<K>) => void;
  /**
   * Identity of a schedule key, for the "one pending write, one key" invariant.
   * Required rather than defaulted to `Object.is`: callers build a fresh key
   * object per keystroke, so reference equality would fire the previous write
   * on every character.
   */
  keyId: (key: K) => string;
  /** The value the editor opened holding. */
  seed?: string;
  delayMs?: number;
}): AutosaveScheduler<K> {
  const delayMs = opts.delayMs ?? AUTOSAVE_DELAY_MS;
  const keyId = opts.keyId;
  let handler = opts.onFire;
  let lastValue = opts.seed ?? '';
  let pending: PendingWrite<K> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const fire = () => {
    clear();
    const p = pending;
    pending = null;
    if (p) handler?.(p);
    return p;
  };

  return {
    setHandler(next) {
      handler = next;
    },
    seed(text) {
      lastValue = text;
    },
    schedule(text, key) {
      // ONE pending write, ONE key. A caller that switches songs is expected to
      // flush first (SongNote does, in a layout effect), so this is a
      // belt-and-braces path — but "silently replace" would mean the first
      // song's edit vanishes, which is the same class of hole as the
      // suppression bug below. Send it before accepting the new key's text.
      const keyChanged = pending !== null && keyId(pending.key) !== keyId(key);
      if (keyChanged) fire();

      /**
       * Suppress against the value ALREADY ON ITS WAY, falling back to the last
       * value handed over when nothing is queued.
       *
       * Comparing only against `lastValue` was a data-loss bug, because an ack
       * moves `lastValue` BACKWARDS while a newer write is still queued:
       *
       *   type "a"            → pending {a}
       *   debounce fires      → write("a") in flight, pending empty
       *   type "b"            → pending {ab}
       *   write("a") acks     → seed("a"), so lastValue = "a"
       *   delete the "b"      → schedule("a") === lastValue → suppressed!
       *   debounce fires      → write("ab")
       *
       * The store ends up holding "ab" while the editor shows "a", and it does
       * not self-correct: the draft is protected while dirty, and the re-seed
       * after close brings the deleted character back. Comparing against the
       * pending text makes that last schedule a real one, which supersedes the
       * stale queued write.
       */
      const suppressAgainst = keyChanged ? undefined : (pending ? pending.text : lastValue);
      if (text === suppressAgainst) return false;

      lastValue = text;
      pending = { text, key };
      clear();
      timer = setTimeout(fire, delayMs);
      return true;
    },
    flush() {
      return fire();
    },
    cancel() {
      clear();
      pending = null;
    },
  };
}

/**
 * Whether the open editor holds text the store has not confirmed.
 *
 * This replaces the hand-maintained `dirty` flag that autosave made
 * meaningless — under commit-on-blur "the user typed something" and "there is
 * unsaved text" were the same statement; now typed text is usually already
 * saved, and only the un-confirmed tail is worth protecting from a re-seed.
 *
 * Derived on purpose. The reviewer's ask was a test pinning `!editing ⇒
 * !dirty`; expressing it as a term of the definition makes the invariant
 * unbreakable rather than merely tested, and removes the three reset sites
 * where forgetting one was the failure mode.
 *
 * `persisted` is the last value known to be in the store for this editor
 * session: the seed, then each value a write settles successfully. Compared
 * raw, not trimmed — a difference that would trim away is still a difference
 * worth refusing to overwrite.
 */
export function isEditorDirty(editing: boolean, draft: string, persisted: string): boolean {
  return editing && draft !== persisted;
}
