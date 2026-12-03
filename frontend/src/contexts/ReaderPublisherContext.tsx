/**
 * The reader's publisher name — the CONSUMER half. The versions chooser, search
 * and the stand-in read it to tell the reader's own charts ("Yours") from a
 * Drive copy of a publisher's chart ("Catalog"; isOwnVersion, ruled 2026-12-01).
 *
 * This file must stay free of Firestore: consumers' specs mock AuthContext but
 * not `@/firebase`, which initializes Firebase at import and fails on CI. The
 * read lives in ReaderPublisherProvider.tsx, which only main.tsx imports (same
 * split as RenderSwitchContext / RenderSwitchProvider).
 */
import { createContext, useContext } from 'react';

/** The signed-in account's claimed publisher slug; null outside a provider, signed out, with none claimed, before the read lands, or after it failed. */
export const ReaderPublisherContext = createContext<string | null>(null);

export function useReaderPublisher(): string | null {
  return useContext(ReaderPublisherContext);
}
