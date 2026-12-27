/**
 * SongNote (#288) — the per-user private annotation surface, shared by both
 * viewers so the two stay in step (the shared-UX rule for the PDF and barstock
 * viewers).
 *
 * **Typing IS saving.** There is no Save action: edits are written on a ~1s
 * debounce, flushed immediately whenever the editor closes (blur, Escape,
 * unmount, a song swap) or the page is hidden, with a single-level Undo back to
 * the value the editor opened holding. The retired iOS app shipped the same semantics the same
 * day; Nico's call was that a manual save "seems a little bit unusual" now.
 *
 * Thin by design: what a keystroke means in time lives in
 * `songNoteAutosaveLogic` (debounce, schedule-time identity capture, seed-write
 * suppression, the derived dirty rule), all interpretation of what was typed in
 * `parseAnnotationInput`, and all keying and storage in the SongAnnotations
 * context. This component owns the draft, whether the editor is open, the
 * open-snapshot Undo restores to, and whether the last write failed.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSongAnnotations } from '@/contexts/SongAnnotationsContext';
import {
  MAX_ANNOTATION_LENGTH,
  annotationDocId,
  type SongRef,
} from '@/services/songAnnotationsLogic';
import {
  clearSongNoteFailure,
  holdSongNoteFailure,
  pruneSongNoteFailure,
  resolveSongNoteFailure,
} from '@/services/songNoteFailures';
import { createAutosaveScheduler, isEditorDirty } from './songNoteAutosaveLogic';

interface SongNoteProps {
  song: SongRef;
  /** 'inline' = always-visible block under a chart header; 'panel' = inside a popover. */
  variant?: 'inline' | 'panel';
  /**
   * Panel variant: the user asked to close the editor (Escape). NOT a
   * save signal — saving no longer ends an editing session, so the popover
   * stays open while typing and closes only when it is dismissed.
   */
  onDismiss?: () => void;
  /** Panel variant: open the editor immediately (the popover IS the edit affordance). */
  startEditing?: boolean;
}

/** What a scheduled write needs to land correctly, captured when it is scheduled. */
interface WriteTarget {
  ref: SongRef;
  docId: string;
}

export function SongNote({ song, variant = 'inline', onDismiss, startEditing = false }: SongNoteProps) {
  const { getNote, setNote, loading, unavailable, stale } = useSongAnnotations();
  const note = getNote(song);
  const [editing, setEditing] = useState(startEditing);
  /**
   * Text this song's store REFUSED on an earlier mount, if any.
   *
   * This component is unmounted every time the PDF viewer's note popover closes
   * and reused across a setlist page-through, so without consulting the holder
   * at mount a rejection was recoverable only until the reader closed the panel
   * — after which the icon's warning tint (N3) would be lit over an editor
   * showing the stored note with no Retry, which is the icon lying in the other
   * direction. Asked WITHOUT a stored value on purpose: `note` is '' until the
   * collection answers, and comparing a real baseline against that '' would
   * void every hold at exactly this moment. The prune effect below voids the
   * genuinely superseded ones once the store has spoken.
   */
  const [heldAtMount] = useState(() => resolveSongNoteFailure(annotationDocId(song)));
  const [draft, setDraft] = useState(heldAtMount ?? note);
  const [failed, setFailed] = useState(heldAtMount !== undefined);
  /**
   * The value the editor opened holding. Undo restores exactly this, and it is
   * the only thing Undo knows — single-level by design, as in the retired iOS app.
   */
  const [snapshot, setSnapshot] = useState(note);
  /**
   * The value we believe the store holds for this editor session: the seed,
   * then each value a write settles successfully. `draft !== persisted` is what
   * "dirty" means now — see `isEditorDirty`, which is where the old
   * hand-maintained flag went. Under commit-on-blur "the user typed" and "there
   * is unsaved text" were one statement; under autosave typed text is usually
   * already saved, and only the unconfirmed tail is worth protecting.
   */
  const [persisted, setPersisted] = useState(note);

  const songKey = annotationDocId(song);

  /**
   * Which song is on screen RIGHT NOW, for settlements that land later. A write
   * is async and this component outlives the song it was started on (both
   * viewers reuse one instance across a setlist page-through), so a settlement
   * has to prove it still belongs before it touches state — see `write`.
   *
   * `useLayoutEffect`, not `useEffect`: layout effects flush inside the same
   * task as the commit that scheduled them, so a promise microtask cannot slip
   * between the render that switched songs and these refs catching up. A
   * passive effect can be deferred to a later task, which would leave exactly
   * the window these guards exist to close.
   */
  const currentSongKeyRef = useRef(songKey);
  /** Whether an editor is open, for the failure branch (see `write`). */
  const editingRef = useRef(editing);
  /** False once unmounted: a settlement may not touch a tree that is gone. */
  const mountedRef = useRef(true);
  /** Monotonic id of the most recently started write. */
  const commitIdRef = useRef(0);

  /**
   * Issue a write NOW against an explicitly passed identity — never the current
   * props, which by settlement time may be a different song.
   *
   * The settlement's identity has two parts, and neither branch may touch state
   * without proving it is still the current one:
   *
   *   song    paging to the next setlist song while a write is in flight — the
   *           failure branch would otherwise raise the retry affordance on song
   *           B holding song A's text, hide B's real note, and write A's text
   *           over B's on the retry.
   *   id      a stale settlement racing a newer one — an older rejection
   *           landing after a newer success would restore the older draft over
   *           text that saved fine, and the retry would then write it.
   *
   * A settlement that fails either check is DROPPED, not surfaced: the user has
   * moved on, and a message about a song they are no longer looking at is worse
   * than none. The console line stays unconditional — dropping the UI signal is
   * not a reason to drop the diagnostic.
   */
  const write = (text: string, ref: SongRef, docId: string) => {
    const committedId = ++commitIdRef.current;
    const isCurrent = () =>
      mountedRef.current &&
      currentSongKeyRef.current === docId &&
      commitIdRef.current === committedId;

    setNote(ref, text).then(
      () => {
        // Cleared unconditionally: the write landed, so nothing is held for this
        // song any more — whether or not the reader is still looking at it. A
        // hold left behind would keep the warning tint (N3) lit on chrome that
        // is not this component and cannot know better.
        clearSongNoteFailure(docId);
        if (!isCurrent()) return;
        setFailed(false);
        // The store now holds this. Anything typed since stays dirty.
        setPersisted(text);
      },
      (err: unknown) => {
        console.error('song annotation write failed:', err);
        // Held ALWAYS, surfaced only while it is still this song on screen. The
        // text is the reader's either way, and both the render-phase reset and
        // the panel unmounting would otherwise destroy the only copy of it —
        // see songNoteFailures.ts. Against the value we believed was stored
        // when the write went out, so a write from another device since voids
        // the hold rather than masking it.
        holdSongNoteFailure(docId, text, persisted);
        if (!isCurrent()) return;
        setFailed(true);
        // Only put the text back if there is no editor holding it: with the
        // editor open the draft already IS this text (or something newer the
        // user has typed since, which must not be reverted).
        if (!editingRef.current) setDraft(text);
      }
    );
  };

  /**
   * Built once and seeded with whatever the store already says. Its handler is
   * re-set every render rather than captured at construction, so a write that
   * fires a second later still runs against current state — and re-set from a
   * layout effect, not during render, because handing a ref into a function
   * during render is exactly what `react-hooks/refs` forbids.
   */
  const [scheduler] = useState(() =>
    createAutosaveScheduler<WriteTarget>({ seed: note, keyId: (key) => key.docId })
  );

  useLayoutEffect(() => {
    scheduler.setHandler(({ text, key }) => write(text, key.ref, key.docId));
    currentSongKeyRef.current = songKey;
    editingRef.current = editing;
  });

  /**
   * The scheduler's idea of "already stored" follows `persisted`. Keeping it in
   * a layout effect rather than at each call site is what makes the render-phase
   * adjustments below legal — they set state, never mutate the scheduler.
   */
  useLayoutEffect(() => {
    scheduler.seed(persisted);
  }, [scheduler, persisted]);

  /**
   * A song swap FLUSHES the pending write to the song it was typed under —
   * as the retired iOS app's `songChanged(to:)` did. Under commit-on-blur the old code
   * abandoned the draft here, which was right then: an uncommitted draft was
   * never a note the user had asked to save. Under autosave the same text is
   * mid-save, so dropping it would discard a second of typing that the user has
   * every reason to believe is already stored.
   *
   * Written as a cleanup keyed on `songKey` so it runs BEFORE the new song's
   * effects, and as a layout effect so no keystroke on the new song can be
   * scheduled first. The write carries its own identity, so ordering against
   * `currentSongKeyRef` does not matter — but the settlement will be dropped,
   * by design: the user is looking at another song.
   */
  useLayoutEffect(() => {
    return () => {
      scheduler.flush();
    };
  }, [scheduler, songKey]);

  /**
   * Unmount — the PDF popover closing — is an editor-close signal like any
   * other, so the pending write goes out. In practice the layout-effect cleanup
   * above has already flushed by the time this runs (React tears down layout
   * effects before passive ones), which is why this `flush` is usually a no-op;
   * it is kept so the guarantee does not depend on that ordering.
   *
   * The settlement, however, has nowhere to go: `mounted` is false before any
   * microtask can run, so a rejection here is dropped from the UI (it still
   * reaches the console). The typed text is NOT discarded — the write was
   * issued — and the toolbar's note icon, which reads the store, is the
   * surviving signal that it did not land. See
   * docs/archive.md §4.
   */
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scheduler.flush();
    };
  }, [scheduler]);

  /**
   * The analog of the retired iOS app's scenePhase flush: a locked phone must not eat a
   * sentence. Two events, because they cover different exits — `visibilitychange
   * → hidden` is backgrounding and tab switching, `pagehide` is a close, a
   * navigation away, or a bfcache eviction, where `visibilitychange` is not
   * guaranteed to arrive first. Flushing twice is free (the second finds
   * nothing pending); missing one loses the tail of a sentence.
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
   * Which song the open draft belongs to. Both viewers reuse ONE SongNote
   * across a setlist page-through — the PDF viewer is unkeyed at App.tsx and
   * the reducer preserves `state.viewer` across a song change — so without this
   * the component keeps an open editor whose next keystroke would write the
   * previous song's draft onto the new song. Identity is the document ID rather
   * than the title, because that is what the write actually lands on.
   *
   * Done as a render-phase adjustment rather than an effect (React's "adjusting
   * state when a prop changes"): an effect would render one frame of the
   * previous song's draft against the new song before correcting it, which is
   * the state this guard exists to make unreachable. The pending write is
   * flushed by the layout effect above — this half only resets the UI.
   */
  const [renderedSongKey, setRenderedSongKey] = useState(songKey);
  if (renderedSongKey !== songKey) {
    setRenderedSongKey(songKey);
    setEditing(false);
    // Text this song's store REFUSED outlives this component's state (see
    // songNoteFailures.ts) — so paging back to a song whose note would not save
    // restores what was typed, with the retry affordance, instead of the reset
    // silently destroying the only copy of it. The band tier learned this in
    // #290 review 8; the hole was identical here.
    const heldForSong = resolveSongNoteFailure(songKey, note);
    setFailed(heldForSong !== undefined);
    setDraft(heldForSong ?? note);
    setSnapshot(note);
    setPersisted(note);
  }

  /**
   * `blocked` = the store cannot answer for this song at all — no snapshot yet,
   * or the subscription died before one arrived. Both are "we do not know", and
   * both must withhold every editing affordance; only the wording differs.
   *
   * `stale` is deliberately NOT blocking. There the notes are real, just
   * last-known-good, so blanking the surface would be a false statement about
   * content we are holding — and it would tear down an editor mid-sentence.
   */
  const blocked = loading || unavailable;

  /** See `isEditorDirty`: the open draft holds text the store has not confirmed. */
  const dirty = isEditorDirty(editing, draft, persisted);

  /**
   * Leaving `blocked` is its own re-seed point. While blocked the store answers
   * '' for every song, and the editor is not rendered at all (see the branches
   * below) — but a panel opened with `startEditing` still has `editing === true`
   * in state, so the moment the block clears its textarea mounts holding
   * whatever `draft` was captured while the store was empty. Writing that '' is
   * the overwrite this whole follow-up exists to prevent, and under autosave it
   * would not even need a blur. Re-seed on the transition instead of leaving it
   * to the effect below, which cannot fire on it: by then `editing` is true and
   * the effect deliberately refuses to touch a live draft.
   *
   * Render-phase adjustment, like the song-change guard above, for the same
   * reason — an effect would render one frame of the stale draft first.
   *
   * Two drafts survive untouched, and for the same reason — they are the only
   * copy of something the user typed:
   *
   *   `failed`  the store REFUSED this text. Overwriting it with the stored
   *             note would drop the very content the retry affordance protects.
   *   `dirty`   the draft holds an unconfirmed edit. A resubscribe flips
   *             blocked true and back (the editor unmounts and remounts), and
   *             re-seeding on either edge would eat it.
   *
   * An untouched draft still re-seeds — it equals `persisted` by definition —
   * which is what makes the `startEditing` popover safe. Crucially the re-seed
   * goes through `setPersisted`, never `scheduler.schedule`: seeding an editor
   * is not an edit, and queueing it would flush stale text over a newer remote
   * note (the hazard the retired iOS app hit).
   */
  const [renderedBlocked, setRenderedBlocked] = useState(blocked);
  if (renderedBlocked !== blocked) {
    setRenderedBlocked(blocked);
    if (!failed && !dirty) {
      setDraft(note);
      setSnapshot(note);
      setPersisted(note);
    }
  }

  /**
   * Another device wrote while our text sat refused. Theirs is the newer world,
   * so the hold is void — otherwise the retry affordance masks their note for
   * the whole session, Retry writes our refused text over it, and the warning
   * tint (N3) stays lit on a song that has nothing wrong with it.
   *
   * `resolveSongNoteFailure` already reports a superseded hold as absent, so
   * this only has to delete it and drop the local flag; the re-seed effect below
   * then does its ordinary job.
   */
  useEffect(() => {
    // NOT while the store cannot answer. `getNote` reports '' for every song
    // while loading (and after a dead subscription), and '' compared against a
    // real baseline reads as "someone wrote since" — which would delete a
    // perfectly good hold on every cold start, taking the text with it.
    if (blocked) return;
    pruneSongNoteFailure(songKey, note);
    if (failed && resolveSongNoteFailure(songKey, note) === undefined) {
      setFailed(false); // eslint-disable-line react-hooks/set-state-in-effect -- the world moved on
    }
  }, [songKey, note, failed, blocked]);

  // Re-seed when the stored note changes underneath us — never while editing,
  // which would eat what is being typed, and never while `failed`, where the
  // draft is the ONLY copy of text the store refused to take.
  useEffect(() => {
    if (!editing && !failed) {
      /* eslint-disable react-hooks/set-state-in-effect -- sync to a new value */
      setDraft(note);
      setSnapshot(note);
      setPersisted(note);
      /* eslint-enable react-hooks/set-state-in-effect */
    }
  }, [note, editing, failed]);

  /** A keystroke: queue a debounced write against THIS song. */
  const onEdit = (text: string) => {
    setDraft(text);
    // The reader's newer text supersedes anything held from an earlier rejection
    // for this song — retrying the old text over it would be the loss. Mirrors
    // the retired iOS app's `AutosaveQueue.schedule`, and the band tier here.
    clearSongNoteFailure(songKey);
    scheduler.schedule(text, { ref: song, docId: songKey });
  };

  /** Single-level Undo: back to what the editor opened with, written like any edit. */
  const undo = () => {
    onEdit(snapshot);
  };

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
    write(draft, song, songKey);
    setEditing(true);
  };

  /**
   * While the store cannot answer, it cannot distinguish "no note" from "not
   * looked yet", so every affordance that could seed an editor is withheld —
   * including the panel's `startEditing`, which is why these sit ahead of the
   * editing branch. Deliberately inert: no button, no textarea, nothing to type
   * into, so there is no path from either state to a write.
   *
   * They are separate branches because they say different things. Loading gets
   * neutral wording and the muted tier — on a warm start this frame is
   * invisible, and on a cold one nothing is wrong yet. The dead-subscription
   * case has to say so: no snapshot is coming, and a user who sees "Loading…"
   * forever with no explanation will assume their note is gone.
   */
  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="text-sm text-ink-dim print:hidden"
      >
        Loading your note…
      </div>
    );
  }

  if (unavailable) {
    return (
      <div role="status" className="text-sm text-ink-muted print:hidden">
        Couldn't load your notes
      </div>
    );
  }

  if (editing) {
    return (
      <div className="print:hidden">
        <textarea
          autoFocus
          rows={variant === 'panel' ? 5 : 3}
          maxLength={MAX_ANNOTATION_LENGTH}
          placeholder="Your private note — capo, form, who sings it…"
          aria-label="My note about this song"
          className="w-full bg-surface-raised border border-line-strong rounded px-2 py-1.5 text-sm text-ink-strong placeholder-ink-faint resize-y"
          value={draft}
          onChange={(e) => onEdit(e.target.value)}
          onKeyDown={(e) => {
            // Enter inserts a newline — a note is multi-line by design, unlike
            // the single-line tempo/time-sig fields next to it. Escape closes
            // the editor; it no longer abandons, because under autosave most of
            // what is on screen is already stored and discarding only the last
            // second of it is incoherent. Undo is the way back.
            // stopPropagation keeps it from also closing the viewer.
            if (e.key === 'Escape') {
              e.stopPropagation();
              closeEditor();
              onDismiss?.();
            }
          }}
          // Blur is an editor-close signal: flush what is pending. The panel
          // variant stays in its editor — the popover IS the editor, and
          // clicking inside it must not swap it for a read-only view.
          onBlur={() => {
            if (variant === 'panel') scheduler.flush();
            else closeEditor();
          }}
        />
        <div className="flex items-center justify-between gap-2 mt-1 min-h-[1.25rem]">
          {failed ? (
            <button
              type="button"
              aria-label="Retry saving my note about this song"
              className="text-xs text-danger hover:underline cursor-pointer"
              onMouseDown={(e) => e.preventDefault()}
              onClick={retry}
            >
              Not saved — tap to retry
            </button>
          ) : (
            <span className="text-xs text-ink-faint">Saves as you type · private to you</span>
          )}
          {draft !== snapshot && (
            <button
              type="button"
              aria-label="Undo changes to my note"
              className="text-xs text-ink-muted hover:text-ink-strong hover:underline cursor-pointer shrink-0"
              // Without this the mousedown blurs the textarea, the inline
              // editor closes on that blur, and the click lands on a button
              // that no longer exists — the same ordering bug the PDF
              // viewer's note toolbar button hit.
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

  if (failed) {
    return (
      <button
        type="button"
        aria-label="Retry saving my note about this song"
        className="w-full text-left text-sm text-danger hover:underline cursor-pointer print:hidden"
        // NOT `open` — that re-seeds the draft from the store, and the whole
        // point of this branch is that the draft holds text the store does not
        // have. Reopening must show what the user typed, not overwrite it with
        // the value the failed write was trying to replace.
        onClick={retry}
      >
        Note not saved — tap to retry
      </button>
    );
  }

  /**
   * Loaded once, then the listener died. The note on screen is REAL — blanking
   * it the way `unavailable` does would be a false statement about content we
   * are holding. Read-only rather than editable, though: the copy shown is
   * last-known-good, so an edit started from it could be built on a value
   * another device has already changed, and committing that is the overwrite
   * class this whole follow-up is about.
   *
   * Below `editing` and `failed` on purpose. An editor open when the listener
   * died keeps its session (the user's in-progress text outranks a refresh
   * problem), and unsaved text behind the retry affordance stays retryable.
   */
  if (stale) {
    return (
      <div className="print:hidden">
        {note ? (
          <div className="text-sm text-ink-muted whitespace-pre-wrap">{note}</div>
        ) : null}
        <div role="status" className="text-xs text-ink-dim">
          Couldn't refresh your notes
        </div>
      </div>
    );
  }

  if (note) {
    return (
      <button
        type="button"
        aria-label="Edit my note about this song"
        // print:hidden like its siblings: this is a PRIVATE note, and the
        // barstock viewer mounts it inside the chart's print subtree, so
        // without this a browser Cmd+P puts it on the printed chart.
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
      aria-label="Add my note about this song"
      className="text-sm text-ink-dim hover:text-ink-strong hover:underline transition-colors cursor-pointer print:hidden"
      onClick={open}
    >
      Add my note
    </button>
  );
}
