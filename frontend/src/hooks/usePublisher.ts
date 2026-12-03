// Bundle redesign, Task 11: the signed-in account's claimed publisher, loaded
// once per user. Settings claims through it; the setlist Export reads it.
// `error` is set when the read failed, so callers never mistake "could not
// load" for "has not claimed one".
import { useCallback, useEffect, useState } from 'react';
import { db } from '@/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { claimPublisher, getMyPublisher, PUBLISHER_LOAD_FAILED_MESSAGE, type Publisher } from '@/services/publishers';

export interface UsePublisher {
  publisher: Publisher | null;
  loading: boolean;
  /** Set when the publisher could not be read; publisher is then unknown, not absent. */
  error: string | null;
  claim: (slug: string, displayName: string) => Promise<void>;
}

interface State {
  uid: string | null;
  publisher: Publisher | null;
  loaded: boolean;
  error: string | null;
}

export function usePublisher(): UsePublisher {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  // Keyed by uid so a sign-in switch never shows the previous account's slug.
  const [state, setState] = useState<State>({ uid: null, publisher: null, loaded: false, error: null });

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    getMyPublisher(db, uid)
      .then((publisher) => { if (!cancelled) setState({ uid, publisher, loaded: true, error: null }); })
      .catch((error) => {
        console.error('Failed to load publisher name:', error);
        if (!cancelled) setState({ uid, publisher: null, loaded: true, error: PUBLISHER_LOAD_FAILED_MESSAGE });
      });
    return () => { cancelled = true; };
  }, [uid]);

  const claim = useCallback(async (slug: string, displayName: string) => {
    if (!uid) throw new Error('Sign in to claim a publisher name.');
    // One slug per account: rules cannot query, so the client checks.
    const existing = await getMyPublisher(db, uid);
    if (existing) {
      setState({ uid, publisher: existing, loaded: true, error: null });
      throw new Error(`You already publish as "${existing.slug}".`);
    }
    await claimPublisher(db, uid, slug, displayName);
    setState({ uid, publisher: displayName ? { slug, displayName } : { slug }, loaded: true, error: null });
  }, [uid]);

  const current = state.uid === uid && state.loaded;
  return {
    publisher: uid && current ? state.publisher : null,
    loading: !!uid && !current,
    error: uid && current ? state.error : null,
    claim,
  };
}
