/**
 * The reader's publisher name — the STORE half. Reads the account's claimed
 * publisher once per signed-in uid (getMyPublisher) and hands its slug to
 * `useReaderPublisher()`. Signed out, before the read lands, or after it
 * failed, the slug is null, which isOwnVersion reads as "not known".
 *
 * A name claimed in Settings during the session shows here after a reload:
 * until then the reader's charts minted under it read as with no name (a PDF
 * as theirs, a score with a chart id as the catalog's).
 *
 * Reaches Firestore, so ONLY main.tsx imports this file; consumers take the
 * hook from ReaderPublisherContext.tsx.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { db } from '@/firebase';
import { useAuth } from './AuthContext';
import { ReaderPublisherContext } from './ReaderPublisherContext';
import { getMyPublisher } from '@/services/publishers';
import { IS_E2E } from '@/e2e/seam';

export function ReaderPublisherProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  // Keyed by uid so the next account on a device never reads the last one's name.
  const [held, setHeld] = useState<{ uid: string; slug: string | null } | null>(null);

  useEffect(() => {
    if (IS_E2E || !uid) return; // e2e: no Firestore (compile-stripped in real builds)
    let cancelled = false;
    getMyPublisher(db, uid)
      .then((publisher) => { if (!cancelled) setHeld({ uid, slug: publisher?.slug ?? null }); })
      .catch((error) => { console.warn('Could not read the publisher name:', error); });
    return () => { cancelled = true; };
  }, [uid]);

  const slug = uid && held?.uid === uid ? held.slug : null;
  return <ReaderPublisherContext.Provider value={slug}>{children}</ReaderPublisherContext.Provider>;
}
