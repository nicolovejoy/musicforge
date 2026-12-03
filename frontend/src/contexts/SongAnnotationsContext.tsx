/**
 * Per-user song annotations (#288) — the CONSUMER half of the store.
 *
 * Viewers ask `getNote(ref)` and get a string; nothing downstream needs to know
 * how a note is keyed or stored.
 *
 * This file must stay free of Firestore. `@/services/songAnnotations` imports
 * `@/firebase`, which calls `initializeApp` at module load — so a single import
 * edge from here would make every spec that renders a viewer initialize
 * Firebase, and throw `auth/invalid-api-key` wherever there is no .env, which
 * is CI. That is not an assertion failure; the whole test FILE fails to load.
 * The provider therefore lives in SongAnnotationsProvider.tsx and only main.tsx
 * imports it. songAnnotationsModuleGraph.test.ts holds this line.
 *
 * Design note: docs/archive.md.
 */
import { createContext, useContext } from 'react';
import type { SongAnnotation, SongRef } from '@/services/songAnnotationsLogic';

export interface SongAnnotationsContextType {
  /** docId → annotation for the signed-in user. Empty when signed out or still loading. */
  annotations: Record<string, SongAnnotation>;
  /**
   * True from the first render of a signed-in session until that user's first
   * snapshot lands — i.e. exactly while `getNote` cannot tell "no note" from
   * "not looked yet". False when signed out: there is nothing to load, and a
   * spinner that never resolves is worse than the empty state it replaces.
   * Consumers MUST gate any editing affordance on it (see SongNote).
   */
  loading: boolean;
  /**
   * The subscription died before this user's first snapshot — a rules denial or
   * a bad token. `getNote` answers '' for every song and that answer is
   * unknowable, not authoritative, so this is neither a longer `loading` (no
   * snapshot is coming) nor "loaded and empty". Consumers must gate editing
   * affordances on it exactly as they do on `loading`, and say so.
   */
  unavailable: boolean;
  /**
   * The subscription died AFTER a snapshot had landed. Everything in
   * `annotations` is real, just last-known-good — so the notes stay readable
   * and only refreshing is broken. Consumers should say the data may be out of
   * date rather than blanking a surface that has correct content on it.
   */
  stale: boolean;
  /** The user's note for this song, '' when there is none. */
  getNote: (ref: SongRef) => string;
  /** Write (or, for empty text, delete) the note. No-op when the text is unchanged. */
  setNote: (ref: SongRef, text: string) => Promise<void>;
}

/**
 * Default value is a working no-op store rather than `null`. The provider is
 * mounted once at the app root, so the only consumers that miss it are unit
 * tests rendering a viewer bare — and a viewer that renders "Add my note"
 * instead of throwing is the right failure there. Real writes always go through
 * the provider; nothing downstream can silently lose a note in production.
 */
export const SongAnnotationsContext = createContext<SongAnnotationsContextType>({
  annotations: {},
  loading: false,
  unavailable: false,
  stale: false,
  getNote: () => '',
  setNote: async () => {},
});

export function useSongAnnotations(): SongAnnotationsContextType {
  return useContext(SongAnnotationsContext);
}
