import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Instrument, SongSummary } from '@/types/catalog';
import { useSetlists } from '@/contexts/SetlistContext';
import { usePreferredVersion } from '@/hooks/usePreferredVersion';
import { groupSongs } from '@/utils/songVersionsLogic';
import {
  NEW_SETLIST_CANCEL,
  NEW_SETLIST_CREATE,
  NEW_SETLIST_CREATING,
  NEW_SETLIST_NAME_LABEL,
  NEW_SETLIST_NOT_CREATED,
} from '@/utils/browseSetlistCopy';
import { browseSetlistOffer, initialSetlistName, itemsFromBrowseRows } from './browseSetlistLogic';

interface BrowseNewSetlistProps {
  /** The list Browse hands to `SongList`, every version of a song its own row. */
  songs: SongSummary[];
  searchQuery: string;
  publicDomainOnly: boolean;
  /** For the preferred version of each song, as `SongList` picks it. */
  instrument: Instrument;
}

/**
 * Browse's "New setlist from these N songs" (#943), in the filter and sort row.
 * Shows only while the list is narrowed; the rule and the item shape are in
 * browseSetlistLogic.ts. The rows are one per song, `groupSongs(songs)`, each
 * the song's preferred version (`usePreferredVersion(instrument).pick`), which
 * is what `SongList` draws and a tap opens: N counts songs, and the setlist gets
 * one item per song, pointing at that version (chart import Phase 3).
 */
export function BrowseNewSetlist({ songs, searchQuery, publicDomainOnly, instrument }: BrowseNewSetlistProps) {
  const { pick } = usePreferredVersion(instrument);
  // Grouped once per list and pins: Home re-renders on unrelated ticks, and the offer is often not shown.
  const rows = useMemo(() => groupSongs(songs).map(pick), [songs, pick]);
  const offer = browseSetlistOffer({ searchQuery, publicDomainOnly, count: rows.length });
  // Unmounted while there is no offer, so an open form does not come back with
  // an old name when the list is narrowed again.
  if (!offer) return null;
  return <Offer label={offer.label} rows={rows} searchQuery={searchQuery} />;
}

function Offer({ label, rows, searchQuery }: { label: string; rows: SongSummary[]; searchQuery: string }) {
  const { createSetlistFromItems } = useSetlists();
  const navigate = useNavigate();
  const [name, setName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  // True once the form has been closed, so the button that comes back takes
  // the focus the form held instead of dropping it to the page.
  const [focusTrigger, setFocusTrigger] = useState(false);
  // A create can answer long after it was asked: Firestore's offline cache
  // holds a write pending until the server acknowledges it. Only the latest
  // create of a mounted form may act on its answer. Cancel, Escape and
  // unmount each move `attemptRef` on, so an abandoned create that lands
  // later neither navigates nor reports. Its setlist still exists.
  const attemptRef = useRef(0);
  useEffect(() => {
    const attempts = attemptRef;
    return () => { attempts.current += 1; };
  }, []);

  if (name === null) {
    return (
      <button
        type="button"
        autoFocus={focusTrigger}
        onClick={() => { setFailed(false); setName(initialSetlistName(searchQuery)); }}
        className="px-3 py-1.5 whitespace-nowrap rounded-none border border-line text-ink-muted hover:text-accent hover:bg-accent-tint hover:border-accent-line transition-colors"
      >
        {label}
      </button>
    );
  }

  const trimmed = name.trim();
  // Works while a create is pending too: it abandons that create.
  const close = () => {
    attemptRef.current += 1;
    setCreating(false);
    setFailed(false);
    setFocusTrigger(true);
    setName(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!trimmed || creating) return;
    const attempt = ++attemptRef.current;
    setCreating(true);
    setFailed(false);
    try {
      const id = await createSetlistFromItems(trimmed, itemsFromBrowseRows(rows));
      if (attemptRef.current !== attempt) return;
      // No setlist in route state: SetlistDetail trusts one it is handed and
      // skips the fetch, so the new setlist is fetched and cannot open empty.
      navigate(`/setlist/${id}`);
    } catch (err) {
      console.error('Failed to create setlist from Browse:', err);
      if (attemptRef.current !== attempt) return;
      setFailed(true);
      setCreating(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}
      aria-label={label}
      className="flex flex-wrap items-center gap-2"
    >
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label={NEW_SETLIST_NAME_LABEL}
        placeholder={NEW_SETLIST_NAME_LABEL}
        autoFocus
        className="w-48 px-3 py-1 bg-surface-raised border-2 border-line-strong rounded-none text-ink-strong focus:outline-none focus:border-accent-strong"
      />
      <button
        type="submit"
        disabled={!trimmed || creating}
        className="px-3 py-1.5 bg-accent-strong hover:bg-accent-press disabled:opacity-50 rounded-none text-on-accent"
      >
        {creating ? NEW_SETLIST_CREATING : NEW_SETLIST_CREATE}
      </button>
      <button
        type="button"
        onClick={close}
        className="px-3 py-1.5 bg-surface-raised hover:bg-surface-active rounded-none text-ink-strong"
      >
        {NEW_SETLIST_CANCEL}
      </button>
      {failed && <p role="alert" className="basis-full text-danger">{NEW_SETLIST_NOT_CREATED}</p>}
    </form>
  );
}
