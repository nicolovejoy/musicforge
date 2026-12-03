import { useState, useCallback, useEffect } from 'react';
import type { HistoryEntry } from '@/types/history';
import { addHistoryEntry } from './historyLogic';
import {
  historyStorageKey,
  loadHistoryForUser,
  LEGACY_UNSCOPED_KEY,
  LEGACY_V1_KEY,
} from './historyStorageLogic';

// #320: history is namespaced per uid (`musicforge_history_v2_<uid>`) so users
// sharing a device never see or append to each other's log. The caller threads
// the uid in (App.tsx reads it from useAuth) rather than this hook calling
// useAuth() itself — several test harnesses use this hook without an
// AuthProvider, and importing AuthContext here would drag firebase into their
// module graph (the known CI `.env` trap).
//
// `uid === null` covers BOTH signed-out and auth-still-resolving: show no
// history, write nothing, run no migration. That makes the auth cold-start
// window safe by construction — nothing is read or clobbered before the uid
// is known.
export function useHistory(uid: string | null) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  const storageKey = uid ? historyStorageKey(uid) : null;

  // Load (and one-time-migrate) this user's history whenever the signed-in
  // uid changes.
  useEffect(() => {
    if (!storageKey) {
      // Signed out (or auth resolving): render no history. Storage untouched.
      setHistory([]); // eslint-disable-line react-hooks/set-state-in-effect -- reset on sign-out
      return;
    }
    try {
      localStorage.removeItem(LEGACY_V1_KEY); // pre-R-4 entries: wipe on sight
      const result = loadHistoryForUser(
        localStorage.getItem(storageKey),
        localStorage.getItem(LEGACY_UNSCOPED_KEY),
      );
      if (result.persist !== null) {
        localStorage.setItem(storageKey, result.persist);
      }
      if (result.removeLegacyUnscoped) {
        localStorage.removeItem(LEGACY_UNSCOPED_KEY);
      }
      setHistory(result.entries);
    } catch (e) {
      console.error('Failed to load history:', e);
    }
  }, [storageKey]);

  // Save history to localStorage (namespaced; no-op signed out)
  const saveHistory = useCallback(
    (entries: HistoryEntry[]) => {
      if (!storageKey) return;
      try {
        localStorage.setItem(storageKey, JSON.stringify(entries));
      } catch (e) {
        console.error('Failed to save history:', e);
      }
    },
    [storageKey],
  );

  // Add entry to history. Signed out: drop — a signed-out session must not
  // write history (there is no owner to assign it to).
  const addEntry = useCallback(
    (entry: Omit<HistoryEntry, 'timestamp' | 'id'>) => {
      if (!storageKey) return;
      setHistory(prev => {
        const updated = addHistoryEntry(prev, entry);
        saveHistory(updated);
        return updated;
      });
    },
    [storageKey, saveHistory],
  );

  // Clear the current user's history
  const clearHistory = useCallback(() => {
    setHistory([]);
    if (!storageKey) return;
    try {
      localStorage.removeItem(storageKey);
    } catch (e) {
      console.error('Failed to clear history:', e);
    }
  }, [storageKey]);

  return {
    history,
    addEntry,
    clearHistory,
  };
}
