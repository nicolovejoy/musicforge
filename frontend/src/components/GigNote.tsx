/**
 * GigNote (#290) — the BAND note on one song in one setlist.
 *
 * Deliberately the same editor as the private note (#288): typing IS saving,
 * on a ~1s debounce, flushed whenever the editor closes or the page is hidden,
 * with a single-level Undo back to what the editor opened holding. Nico's call
 * was one editor behaviour across every note surface, so the scheduling module
 * (`songNoteAutosaveLogic`) is shared outright rather than reimplemented.
 *
 * What is NOT shared is the storage, and the difference is the whole feature:
 * a private note is a document under `users/{uid}`, a gig note is the `notes`
 * field on a setlist item. The setlist owner edits it; everyone the setlist
 * is shared with can read it. Permission arrives through `canEdit`, while this
 * component keeps the editor and read-only presentation in one place.
 *
 * THE HAZARD, same as #288 and worth restating because the surface is
 * different: both viewers reuse ONE of these across a setlist page-through
 * (the PDF viewer is unkeyed and the reducer preserves `state.viewer`), so an
 * open editor whose debounce fires after a song swap would write the previous
 * song's text onto the next one. Every guard below is addressed by the write
 * TARGET captured at schedule time, never by "the item on screen now".
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSetlists } from '@/contexts/SetlistContext';
import {
  MAX_GIG_NOTE_LENGTH,
  gigNoteTargetKey,
  gigNoteWriteValue,
  parseGigNoteInput,
  type GigNoteTarget,
} from '@/services/gigNotesLogic';
import {
  clearGigNoteFailure,
  holdGigNoteFailure,
  pruneGigNoteFailure,
  resolveGigNoteFailure,
} from '@/services/gigNoteFailures';
import { createAutosaveScheduler, isEditorDirty } from './songNoteAutosaveLogic';

interface GigNoteProps {
  target: GigNoteTarget;
  /** The stored note, already resolved (trimmed) out of the live setlist item. */
  note: string;
  /**
   * True only for the authenticated setlist owner. Display still happens for
   * readers when a note exists, but every editing affordance is withheld.
   */
  canEdit: boolean;
  /**
   * The setlist has not answered yet. Withholds every affordance, including
   * `startEditing`: the store cannot tell "no note" from "not looked yet", and
   * typing into a box seeded from the wrong answer is the silent-overwrite
   * class this whole editor family is built against.
   */
  loading?: boolean;
  /** 'inline' = a block under a header or in a setlist row; 'panel' = a popover. */
  variant?: 'inline' | 'panel';
  /** Panel variant: the user asked to close the editor (Escape). Not a save signal. */
  onDismiss?: () => void;
  /** Panel variant: open the editor immediately (the popover IS the edit affordance). */
  startEditing?: boolean;
  /**
   * Reports whether this note's editor is open.
   *
   * Added for the floating note badge (#288 v3): the badge goes back to its
   * closed mark whenever the note's text changes, and an autosave commits ~1s
   * after every typing pause — so without this the badge redraws over the
   * chart repeatedly while someone is mid-sentence in the inline editor a few
   * hundred pixels below it. The PDF viewer gets the same signal for free from
   * its own `showNotePanel`; the inline variant keeps `editing` internal, so it
   * has to say so.
   */
  onEditingChange?: (editing: boolean) => void;
}

export function GigNote({
  target,
  note,
  canEdit,
  loading = false,
  variant = 'inline',
  onDismiss,
  startEditing = false,
  onEditingChange,
}: GigNoteProps) {
  const { updateItemNotes } = useSetlists();

  const targetKey = gigNoteTargetKey(target.setlistId, target.itemId) ?? '';

  const [editing, setEditing] = useState(startEditing && canEdit);
  /**
   * Text this item's store REFUSED on an earlier mount, if any.
   *
   * The page-through case was already covered by the render-phase reset below,
   * but the PDF viewer's note popover UNMOUNTS this component every time it
   * closes — so a rejection was recoverable only until the reader dismissed the
   * panel, after which the icon's warning tint (N3) would be lit over an editor
   * showing the stored note with no Retry. Asked WITHOUT a stored value: `note`
   * is '' until the setlist answers, and comparing a real baseline against that
   * '' would void every hold at exactly this moment. The prune effect below
   * voids the genuinely superseded ones once the setlist has spoken.
   */
  const [heldAtMount] = useState(() => resolveGigNoteFailure(targetKey));
  const [draft, setDraft] = useState(heldAtMount ?? note);
  const [failed, setFailed] = useState(heldAtMount !== undefined);
  /** What Undo restores: the note as it read when this editor opened. */
  const [snapshot, setSnapshot] = useState(note);
  /**
   * What we believe is stored for this editor session — the seed, then each
   * value a write settles successfully. `draft !== persisted` is what "dirty"
   * means under autosave, where typed text is usually already saved and only
   * the unconfirmed tail is worth protecting from a re-seed.
   */
  const [persisted, setPersisted] = useState(note);

  /** The target on screen RIGHT NOW, for settlements that land later. */
  const currentTargetRef = useRef(targetKey);
  const editingRef = useRef(editing);
  const mountedRef = useRef(true);
  const commitIdRef = useRef(0);
  // Each target visit has its own token, captured by in-flight writes. Only
  // permission-loss drafts may survive a successful save of different text;
  // an ordinary held failure may belong to an OLDER write.
  const canceledDraftRef = useRef<{ targetKey: string; text?: string }>({ targetKey });

  /**
   * Issue a write NOW against an explicitly passed target — never the current
   * props, which by settlement time may be a different setlist item.
   *
   * A settlement proves two things before touching state, and a failure of
   * either is DROPPED rather than surfaced (the user has moved on, and a
   * message about a song they are no longer looking at is worse than none):
   *
   *   target  paging to the next setlist song while a write is in flight —
   *           otherwise the retry affordance appears on item B holding item A's
   *           text, and the retry writes A's text over B's.
   *   id      a stale settlement racing a newer one — an older rejection
   *           landing after a newer success would restore the older draft over
   *           text that saved fine.
   */
  const write = (text: string, key: GigNoteTarget, keyId: string) => {
    if (!canEdit) return;
    const committedId = ++commitIdRef.current;
    const canceledDraft = canceledDraftRef.current;
    const isCurrent = () =>
      mountedRef.current &&
      currentTargetRef.current === keyId &&
      commitIdRef.current === committedId;

    // Parsed against what we believe is stored, so a value that only differs by
    // whitespace never becomes a Firestore write. That matters more here than
    // for a private note: this write rewrites the setlist's ENTIRE items array,
    // so a pointless one is a pointless clobber of every other member's
    // concurrent edit.
    const result = parseGigNoteInput(text, persisted);
    const value = gigNoteWriteValue(result);

    /** What the store will actually hold once this settles — NOT the raw draft. */
    const written = value === undefined ? persisted : (value ?? '');

    if (value === undefined) {
      /**
       * Nothing to write. Deferred to a microtask rather than settled inline,
       * because this branch can run SYNCHRONOUSLY from the layout-effect
       * cleanup that flushes on a target change — and cleanups all run before
       * the layout effect that advances `currentTargetRef`, so an inline
       * `isCurrent()` would still be comparing against the OLD target and land
       * `setPersisted` on the instance already showing the new one. A microtask
       * runs after the whole commit, by which time the ref has caught up and
       * the guard means what it says.
       */
      Promise.resolve().then(() => {
        if (!isCurrent()) return;
        setFailed(false);
        clearGigNoteFailure(keyId);
        setPersisted(written);
      });
      return;
    }

    updateItemNotes(key.setlistId, key.itemId, value).then(
      () => {
        // Permission may have disappeared while this write was in flight.
        // Keep a newer canceled draft, now against the successfully saved text.
        const held = resolveGigNoteFailure(keyId);
        const hasNewerDraft = held !== undefined && held === canceledDraft.text && held !== text;
        if (hasNewerDraft) holdGigNoteFailure(keyId, held, written);
        else clearGigNoteFailure(keyId);
        if (!isCurrent()) return;
        setFailed(hasNewerDraft);
        // The value the STORE now holds, not the raw draft. Persisting the raw
        // text left `persisted` untrimmed, so the next keystroke compared a
        // trimmed candidate against an untrimmed baseline and scheduled a write
        // that rewrote the whole items array to no effect.
        setPersisted(written);
      },
      (err: unknown) => {
        console.error('gig note write failed:', err);
        // Held ALWAYS, surfaced only when it is still this item on screen. The
        // text is the reader's either way, and the render-phase reset would
        // otherwise be the thing that destroys it — see gigNoteFailures.ts.
        // Against the value we believed was stored when this write went out.
        // If a bandmate writes since, the incoming note stops matching and the
        // hold is void — theirs is the newer world, and Retry must not put this
        // text over it.
        const held = resolveGigNoteFailure(keyId);
        const refused = held !== undefined && held === canceledDraft.text ? held : text;
        holdGigNoteFailure(keyId, refused, persisted);
        if (!isCurrent()) return;
        setFailed(true);
        // Only put the text back when no editor is holding it: with the editor
        // open the draft already IS this text, or something newer the user has
        // typed since, which must not be reverted.
        if (!editingRef.current) setDraft(refused);
      }
    );
  };

  /**
   * Built once and seeded with whatever the setlist already says. Its handler
   * is re-set every render rather than captured at construction, so a write
   * that fires a second later still runs against current state — which is also
   * what keeps `write`'s read of `persisted` current without a ref.
   */
  const [scheduler] = useState(() =>
    createAutosaveScheduler<GigNoteTarget>({
      seed: note,
      keyId: (key) => gigNoteTargetKey(key.setlistId, key.itemId) ?? '',
    })
  );

  useLayoutEffect(() => {
    if (canceledDraftRef.current.targetKey !== targetKey) {
      canceledDraftRef.current = { targetKey };
    }
    scheduler.setHandler(({ text, key }) =>
      write(text, key, gigNoteTargetKey(key.setlistId, key.itemId) ?? '')
    );
    currentTargetRef.current = targetKey;
    editingRef.current = editing;
  });

  // Report the editor's open/closed state outward. Its own effect keyed on the
  // boolean, so a listener is told once per transition rather than on every
  // keystroke-driven render — and `onEditingChange` is read through a ref-free
  // dependency because callers pass a stable setter.
  useEffect(() => {
    onEditingChange?.(editing);
  }, [editing, onEditingChange]);

  useLayoutEffect(() => {
    scheduler.seed(persisted);
  }, [scheduler, persisted]);

  /**
   * A target swap FLUSHES the pending write to the item it was typed under.
   * Written as a cleanup keyed on `targetKey` so it runs BEFORE the new item's
   * effects, and as a layout effect so no keystroke on the new item can be
   * scheduled first. The write carries its own target; its settlement will be
   * dropped by design, because the reader is looking at another song.
   */
  useLayoutEffect(() => {
    return () => {
      scheduler.flush();
    };
  }, [scheduler, targetKey]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scheduler.flush();
    };
  }, [scheduler]);

  /**
   * Backgrounding and tab-close, the two exits a debounce loses to. Both
   * events, because `visibilitychange → hidden` covers backgrounding and tab
   * switching while `pagehide` covers a close, a navigation away or a bfcache
   * eviction, where visibilitychange is not guaranteed to arrive first.
   */
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') scheduler.flush();
    };
    const onPageHide = () => scheduler.flush();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [scheduler]);

  /**
   * Which setlist item the open draft belongs to. Render-phase adjustment
   * rather than an effect (React's "adjusting state when a prop changes"): an
   * effect would render one frame of the previous song's draft against the new
   * song before correcting it, which is precisely the state this guard exists
   * to make unreachable. The pending write is flushed by the layout effect
   * above; this half only resets the UI.
   */
  const [renderedTarget, setRenderedTarget] = useState(targetKey);
  if (renderedTarget !== targetKey) {
    setRenderedTarget(targetKey);
    setEditing(false);
    // Text this item's store REFUSED outlives the component's state (see
    // gigNoteFailures.ts) — so paging back to a song whose note would not save
    // restores what was typed, with the retry affordance, instead of the reset
    // silently destroying the only copy of it.
    const heldForTarget = resolveGigNoteFailure(targetKey, note);
    setFailed(heldForTarget !== undefined);
    setDraft(heldForTarget ?? note);
    setSnapshot(note);
    setPersisted(note);
  }

  /**
   * Ownership can transfer while an editor is open. Cancel the queued write
   * and hold unsaved text locally, so a reader never sends a write or loses
   * their draft. The hold survives closing the panel and is recoverable when
   * ownership returns. Already-issued writes settle through the guards above.
   */
  useLayoutEffect(() => {
    if (!canEdit) {
      scheduler.cancel();
      if (editing) {
        if (draft !== persisted) {
          canceledDraftRef.current.text = draft;
          holdGigNoteFailure(targetKey, draft, persisted);
          setFailed(true); // eslint-disable-line react-hooks/set-state-in-effect -- retain the canceled draft
        }
        setEditing(false);
      }
    }
  }, [canEdit, editing, draft, persisted, targetKey, scheduler]);

  /** See `isEditorDirty`: the open draft holds text the store has not confirmed. */
  const dirty = isEditorDirty(editing, draft, persisted);

  /**
   * Leaving `loading` is its own re-seed point. While loading the setlist
   * answers '' for every item and the editor is not rendered — but a panel
   * opened with `startEditing` still has `editing === true` in state, so the
   * moment loading clears its textarea would mount holding whatever `draft`
   * was captured against an empty setlist. Writing that '' is the overwrite
   * this guard exists to prevent.
   *
   * Two drafts survive untouched, and for the same reason — each is the only
   * copy of something the user typed: `failed` (the store REFUSED this text)
   * and `dirty` (an unconfirmed edit; a resubscribe flips loading true and
   * back, and re-seeding on either edge would eat it).
   */
  const [renderedLoading, setRenderedLoading] = useState(loading);
  if (renderedLoading !== loading) {
    setRenderedLoading(loading);
    if (!failed && !dirty) {
      setDraft(note);
      setSnapshot(note);
      setPersisted(note);
    }
  }

  /**
   * A bandmate wrote while our text sat refused. Their note is the newer world,
   * so the hold is void — otherwise the retry affordance masks their note for
   * the whole session and Retry writes our refused text over it.
   *
   * `resolveGigNoteFailure` already reports a superseded hold as absent, so
   * this only has to clear the local `failed` flag and let the re-seed effect
   * below do its ordinary job.
   */
  useEffect(() => {
    // NOT while the setlist is still silent. `note` is '' for every item while
    // loading, and '' compared against a real baseline reads as "a bandmate
    // wrote since" — which would delete a perfectly good hold on every cold
    // start, taking the refused text with it. Found while wiring N3, where the
    // same '' would also have put out the warning mark.
    if (loading) return;
    pruneGigNoteFailure(targetKey, note);
    if (failed && resolveGigNoteFailure(targetKey, note) === undefined) {
      setFailed(false); // eslint-disable-line react-hooks/set-state-in-effect -- the world moved on
    }
  }, [targetKey, note, failed, loading]);

  // Re-seed when the stored note changes underneath us — a bandmate typing on
  // their own device is the ordinary case here, unlike the private note. Never
  // while editing (it would eat what is being typed) and never while `failed`
  // (the draft is the only copy of text the store refused).
  useEffect(() => {
    if (!editing && !failed) {
      /* eslint-disable react-hooks/set-state-in-effect -- sync to a new value */
      setDraft(note);
      setSnapshot(note);
      setPersisted(note);
      /* eslint-enable react-hooks/set-state-in-effect */
    }
  }, [note, editing, failed]);

  /** A keystroke: queue a debounced write against THIS setlist item. */
  const onEdit = (text: string) => {
    setDraft(text);
    canceledDraftRef.current.text = undefined;
    // The reader's newer text supersedes anything held from an earlier
    // rejection for this item — retrying the old text over it would be the
    // loss. Ported from the retired iOS app's `AutosaveQueue.schedule`.
    clearGigNoteFailure(targetKey);
    scheduler.schedule(text, target);
  };

  /** Single-level Undo: back to what the editor opened with, written like any edit. */
  const undo = () => onEdit(snapshot);

  /** Every editor-close path saves what is pending; none of them abandon it. */
  const closeEditor = () => {
    scheduler.flush();
    setEditing(false);
  };

  const open = () => {
    setDraft(note);
    setSnapshot(note);
    setPersisted(note);
    setEditing(true);
    setFailed(false);
  };

  const retry = () => {
    if (!canEdit) return;
    write(draft, target, targetKey);
    setEditing(true);
  };

  if (loading) {
    return (
      <div role="status" aria-busy="true" className="text-sm text-ink-dim print:hidden">
        Loading the setlist note…
      </div>
    );
  }

  // `canEdit` is re-checked here, not only in the effect above: the effect
  // closes the editor, but this branch guarantees a reader never sees a
  // textarea, even for the one commit before it runs.
  if (editing && canEdit) {
    return (
      <div className="print:hidden">
        <textarea
          autoFocus
          rows={variant === 'panel' ? 5 : 3}
          maxLength={MAX_GIG_NOTE_LENGTH}
          placeholder="What the band is doing with this one — form, solos, cues…"
          aria-label="Setlist note for this song in this setlist"
          className="w-full bg-surface-raised border border-line-strong rounded px-2 py-1.5 text-sm text-ink-strong placeholder-ink-faint resize-y"
          value={draft}
          onChange={(e) => onEdit(e.target.value)}
          onKeyDown={(e) => {
            // Enter inserts a newline — a gig note is multi-line by design.
            // Escape closes; it does not abandon, because under autosave most
            // of what is on screen is already stored. Undo is the way back.
            // stopPropagation keeps it from also closing the viewer.
            if (e.key === 'Escape') {
              e.stopPropagation();
              closeEditor();
              onDismiss?.();
            }
          }}
          onBlur={() => {
            if (variant === 'panel') scheduler.flush();
            else closeEditor();
          }}
        />
        <div className="flex items-center justify-between gap-2 mt-1 min-h-[1.25rem]">
          {failed ? (
            <button
              type="button"
              aria-label="Retry saving the setlist note"
              className="text-xs text-danger hover:underline cursor-pointer"
              onMouseDown={(e) => e.preventDefault()}
              onClick={retry}
            >
              Not saved — tap to retry
            </button>
          ) : (
            <span className="text-xs text-ink-faint">Saves as you type · everyone this setlist is shared with sees it</span>
          )}
          {draft !== snapshot && (
            <button
              type="button"
              aria-label="Undo changes to the setlist note"
              className="text-xs text-ink-muted hover:text-ink-strong hover:underline cursor-pointer shrink-0"
              // Without this the mousedown blurs the textarea, the inline
              // editor closes on that blur, and the click lands on a button
              // that no longer exists.
              onMouseDown={(e) => e.preventDefault()}
              onClick={undo}
            >
              Undo
            </button>
          )}
        </div>
      </div>
    );
  }

  if (failed && canEdit) {
    return (
      <button
        type="button"
        aria-label="Retry saving the setlist note"
        className="w-full text-left text-sm text-danger hover:underline cursor-pointer print:hidden"
        // NOT `open` — that re-seeds from the store, and the point of this
        // branch is that the draft holds text the store does not have.
        onClick={retry}
      >
        Setlist note not saved — tap to retry
      </button>
    );
  }

  // Reader: an existing note remains visible without an edit affordance.
  // Rendering nothing when there is no note avoids an empty control that the
  // reader cannot use.
  if (!canEdit) {
    if (!note && !failed) return null;
    return (
      <div className="print:hidden">
        {note && <div className="text-sm text-ink-muted whitespace-pre-wrap">{note}</div>}
        {failed && (
          <div role="status" className="text-xs text-danger mt-1">
            Your unsaved edit was not saved — you no longer own this setlist.
          </div>
        )}
      </div>
    );
  }

  if (note) {
    return (
      <button
        type="button"
        aria-label="Edit the setlist note for this song"
        className="w-full text-left text-sm text-ink-muted whitespace-pre-wrap hover:text-ink-strong transition-colors cursor-pointer print:hidden"
        onClick={open}
      >
        {note}
      </button>
    );
  }

  return (
    <button
      type="button"
      aria-label="Add a setlist note for this song"
      className="text-sm text-ink-dim hover:text-ink-strong hover:underline transition-colors cursor-pointer print:hidden"
      onClick={open}
    >
      Add a setlist note
    </button>
  );
}
