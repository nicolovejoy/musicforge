// Render on device, Task 3.2: Library updates (in the Settings → Library and
// storage sheet), shown only on the render switch, signed in, with Google
// Drive connected (useLibraryOfferGate); with no Drive, or while a grant
// restores, there is no block. It is the one place Eric's release is fetched:
// nothing asks GitHub on load. "Check now" asks GitHub for his latest release
// each time it is pressed, then says the library is up to date or shows the
// import offer (LibraryOfferFlow). A block inside the Library and storage
// sheet.
import { useCallback, useId, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRenderSwitch } from '@/contexts/RenderSwitchContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useLibraryOfferGate } from '@/hooks/useLibraryOfferGate';
import { checkLatestRelease } from '@/services/releaseCheck';
import type { SongSummary } from '@/types/catalog';
import { libraryUpdatesShown } from '@/utils/libraryOfferGateLogic';
import { offerStands, updateOffer, type LatestRelease } from '@/utils/releaseCheckLogic';
import { LibraryOfferFlow } from '../LibraryOfferFlow';
import { LIBRARY_UPDATES_COPY as COPY } from './libraryUpdatesCopy';

type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'up-to-date' }
  | { kind: 'failed' }
  | { kind: 'offer'; release: LatestRelease; at: number };

export function LibraryUpdatesSection({ shelf, shelfReady, onBusyChange }: {
  shelf: readonly SongSummary[];
  shelfReady: boolean;
  /** True while a download or import runs: the sheet around this block holds itself open on it. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const headingId = useId();
  const { user } = useAuth();
  const gate = useLibraryOfferGate();
  const { profile } = useUserProfile();
  const switchOn = useRenderSwitch();
  const [state, setState] = useState<CheckState>({ kind: 'idle' });
  // Check now remounts the offer, so it cannot be tapped over a run.
  const [busy, setBusy] = useState(false);
  const flowBusy = useCallback((next: boolean) => {
    setBusy(next);
    onBusyChange?.(next);
  }, [onBusyChange]);
  // The `at` of the offer whose import is running here, or finished with its outcome on screen
  // (cleared when the flow returns to ready after a failure): its flow stays up through the profile recording the release.
  const [startedAt, setStartedAt] = useState<number | null>(null);

  // Off the switch, signed out or with no Drive connected: no block.
  if (!libraryUpdatesShown({ switchOn, signedIn: !!user, gate })) return null;

  // An offer is read against the profile every render, not only when it was made:
  // an import finished elsewhere (the setlist picker, another device) takes it away.
  const offerShown = state.kind === 'offer' && offerStands(state.release, profile?.lastImportedRelease ?? null, startedAt === state.at);
  const upToDate = state.kind === 'up-to-date' || (state.kind === 'offer' && !offerShown);

  const checkNow = async () => {
    setState({ kind: 'checking' });
    try {
      const latest = await checkLatestRelease();
      const offer = updateOffer(latest, profile?.lastImportedRelease ?? null);
      // `at` remounts the offer on every check, so a new check starts at its first step.
      setState(offer.kind === 'none' ? { kind: 'up-to-date' } : { kind: 'offer', release: offer.release, at: Date.now() });
    } catch (err) {
      console.warn('Release check failed:', err);
      setState({ kind: 'failed' });
    }
  };

  return (
    <section aria-labelledby={headingId} className="p-4 bg-surface rounded-none border-2 border-line space-y-2">
      <h3 id={headingId} className="text-ink-hover">{COPY.heading}</h3>
      <button
        type="button"
        disabled={state.kind === 'checking' || busy}
        onClick={() => { void checkNow(); }}
        className="w-full py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none border border-line font-medium transition-colors disabled:opacity-50"
      >
        {state.kind === 'checking' ? COPY.checking : COPY.checkNow}
      </button>
      {upToDate && <p role="status" className="text-sm text-ink-strong">{COPY.upToDate}</p>}
      {state.kind === 'failed' && <p role="alert" className="text-sm text-danger">{COPY.checkFailed}</p>}
      {state.kind === 'offer' && offerShown && (
        <LibraryOfferFlow key={state.at} release={state.release} shelf={shelf} shelfReady={shelfReady} onImportStart={() => setStartedAt(state.at)} onReady={() => setStartedAt(null)} onBusyChange={flowBusy} />
      )}
    </section>
  );
}
