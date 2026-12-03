/**
 * Per-user song annotations (#288) — the STORE half.
 *
 * Holds the signed-in user's whole `users/{uid}/songAnnotations` collection as
 * a docId → annotation map (one live subscription, mounted once) and exposes
 * songID-first resolution over it.
 *
 * Split out of SongAnnotationsContext.tsx deliberately: this file reaches
 * Firestore (and, through useAuth, Firebase Auth), so importing it initializes
 * Firebase at module load. ONLY main.tsx may import it — every other consumer
 * takes `useSongAnnotations` from the context module, which carries no such
 * edge. See the header there for what breaks otherwise.
 *
 * Design note: docs/archive.md.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { SongAnnotationsContext } from './SongAnnotationsContext';
import {
  subscribeToAnnotations,
  setAnnotation as setAnnotationService,
  clearAnnotation as clearAnnotationService,
} from '@/services/songAnnotations';
import {
  annotationDocIds,
  parseAnnotationInput,
  resolveAnnotationText,
  type SongAnnotation,
  type SongRef,
} from '@/services/songAnnotationsLogic';
import { subscribeWithRetry } from '@/utils/subscribeWithRetry';
import { IS_E2E } from '@/e2e/seam';

export function SongAnnotationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [annotations, setAnnotations] = useState<Record<string, SongAnnotation>>({});
  /** The uid whose first snapshot has landed. Null until one has. */
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  /** The uid whose subscription errored out. Null while healthy. */
  const [failedUid, setFailedUid] = useState<string | null>(null);

  /**
   * Both derived, not `useState` flags flipped inside the subscribe effect. An
   * effect runs AFTER the render that mounted it, so a state flag is false for
   * one frame at app start and for one frame after a sign-in — and a viewer
   * that mounts in that frame reads an empty store as "no note". Deriving them
   * from the auth user makes the window unrepresentable instead of merely
   * short.
   *
   * A failure is TWO states, not one, and which one depends on whether a
   * snapshot ever landed. An `onSnapshot` error terminates the listener, so
   * nothing more is coming either way — but:
   *
   *   never loaded  → `unavailable`. The store answers '' for every song and
   *                   that is unknowable, not authoritative. Withhold editing,
   *                   say so. (Treating it as loaded re-opens the overwrite
   *                   hole; treating it as loading leaves the UI inert and
   *                   silent forever.)
   *   loaded, then  → `stale`. Everything in `annotations` is REAL, just
   *   the listener    last-known-good. Blanking that surface would be a false
   *   died            statement about data we are holding and could show.
   *
   * IS_E2E never subscribes (the store is in-memory there), so none of the
   * three ever fire — otherwise every e2e run would sit behind a placeholder.
   */
  const live = !IS_E2E && !!user;
  const hasLoaded = live && loadedUid === user?.uid;
  const failed = live && failedUid === user?.uid;
  const loading = live && !hasLoaded && !failed;
  const unavailable = failed && !hasLoaded;
  const stale = failed && hasLoaded;

  useEffect(() => {
    if (!user) {
      // Reset ALL THREE: leaving loadedUid set would make a sign-out/sign-in by
      // the same account look loaded against a map that was just emptied — the
      // cold-start hole again, one auth round-trip later — and a stale failedUid
      // would strand the next session in the error state.
      //
      // The directive is load-bearing here and NOT on the subscribe branch
      // below, which sets the same three without complaint — react-hooks flags
      // this branch and not that one. Deleting it reds `npm run lint`, so
      // confirm with a lint run before "cleaning it up".
      /* eslint-disable react-hooks/set-state-in-effect -- reset on logout; there is no render-phase signal for "the user just left" */
      setAnnotations({});
      setLoadedUid(null);
      setFailedUid(null);
      /* eslint-enable react-hooks/set-state-in-effect */
      return;
    }
    if (IS_E2E) return; // e2e: in-memory only, no Firestore (compile-stripped in real builds)

    const uid = user.uid;
    // Drop the previous account's notes now rather than when the new snapshot
    // lands — nobody should read one user's private notes under another's
    // session — and clear loadedUid in the same breath. The two must move
    // together: an emptied map that still reads as loaded is the cold-start
    // hole exactly, and it would be reachable by any resubscribe that keeps
    // the same uid (a new User object for the same account). The invariant is
    // "annotations empty because we have not looked ⇒ loading".
    setAnnotations({});
    setLoadedUid(null);
    setFailedUid(null);
    // `subscribeWithRetry` is what keeps a dead listener from being a
    // PERMANENT dead listener. `onSnapshot`'s error callback terminates the
    // underlying stream; before this the only way out was the next auth
    // change (sign-out/sign-in), which for most sessions never happens — so
    // any transient error (e.g. a listener racing the auth credential
    // attaching right after sign-in, more likely on a cold second tab with no
    // warm cache) stranded the store in `unavailable`/`stale` for the rest of
    // the tab's life. That reads exactly like "the note never shows again"
    // even though the data was never actually gone. Backoff resubscribing
    // does NOT touch `annotations` — a recovered listener's next real
    // snapshot is what updates it, never the retry itself, so `stale` keeps
    // showing last-known-good the whole time it's waiting.
    const unsubscribe = subscribeWithRetry<Record<string, SongAnnotation>>(
      (onNext, onError) => subscribeToAnnotations(uid, onNext, onError),
      {
        onData: (byDocId) => {
          setAnnotations(byDocId);
          setLoadedUid(uid);
          // A snapshot is the definition of healthy. Clearing here is what lets a
          // recovered subscription leave the error state without a remount.
          setFailedUid(null);
        },
        onError: () => {
          // A resubscribe is already scheduled by subscribeWithRetry — this
          // only updates the UI-facing flag.
          setFailedUid(uid);
        },
      }
    );
    return unsubscribe;
  }, [user]);

  const getNote = useCallback(
    (ref: SongRef) => resolveAnnotationText(annotations, ref),
    [annotations]
  );

  const setNote = useCallback(
    async (ref: SongRef, text: string) => {
      if (!user) return;
      const current = resolveAnnotationText(annotations, ref);
      const parsed = parseAnnotationInput(text, current);
      if (parsed.kind === 'unchanged') return;

      if (IS_E2E) {
        // e2e: keep it local so specs can exercise the UI without Firestore.
        // Mirrors the service's every-key semantics so a spec cannot pass on a
        // shape production does not have.
        const ids = annotationDocIds(ref);
        setAnnotations((prev) => {
          const next = { ...prev };
          for (const id of ids) {
            if (parsed.kind === 'clear') delete next[id];
            else next[id] = { text: parsed.value, songID: ref.songID ?? null, title: ref.title, updatedAt: new Date() };
          }
          return next;
        });
        return;
      }

      // Rejections propagate to the caller on purpose. A note is typed content;
      // losing it silently is worse than saying so, and SongNote turns this
      // into a visible "not saved" state rather than an unhandled rejection.
      if (parsed.kind === 'clear') {
        await clearAnnotationService(user.uid, ref);
      } else {
        await setAnnotationService(user.uid, ref, parsed.value);
      }
    },
    [user, annotations]
  );

  const value = useMemo(
    () => ({ annotations, loading, unavailable, stale, getNote, setNote }),
    [annotations, loading, unavailable, stale, getNote, setNote]
  );

  return <SongAnnotationsContext.Provider value={value}>{children}</SongAnnotationsContext.Provider>;
}
