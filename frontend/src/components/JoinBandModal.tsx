import { useState, useEffect } from 'react';
import { useGroups } from '@/contexts/GroupsContext';
import { getGroupByCode, ALREADY_MEMBER_ERROR } from '@/services/groupService';
import { GROUP_LOOKUP_FAILED_MESSAGE, isGroupLookupFailure } from '@/services/groupLookupLogic';
import { trackBandJoined } from '@/services/telemetry';
import { sendTelemetry } from '@/services/usageBeacon';
import type { Group } from '@/types/group';

interface JoinBandModalProps {
  code: string;
  /** Join as soon as the band is found, with no confirm: the person already
   *  read "you'll join the band automatically" on the signed-out landing. A
   *  failed join falls back to the confirm, which shows the error. */
  autoJoin?: boolean;
  onClose: () => void;
  onJoined: () => void;
}

export function JoinBandModal({ code, autoJoin = false, onClose, onJoined }: JoinBandModalProps) {
  const { groups, joinGroup } = useGroups();
  const [band, setBand] = useState<Group | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  // Already a member (e.g. re-scanning a leader's QR at the next session) —
  // no-op, proceed straight to the same success screen (#252).
  const [alreadyMember, setAlreadyMember] = useState(false);
  // The lookup never answered, even after its retry. Distinct from `band ===
  // null`, which means the server answered and there is no such band: one is
  // worth another tap, the other never will be.
  const [lookupFailed, setLookupFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function lookupBand() {
      try {
        const found = await getGroupByCode(code);
        if (cancelled) return;
        setBand(found);
        if (found && groups.some((g) => g.id === found.id)) {
          setAlreadyMember(true);
        } else if (found && autoJoin) {
          // Not awaited: the lookup is over, and `finally` below must drop the
          // lookup spinner now so the "Joining" line shows.
          void handleJoin();
        }
      } catch (err) {
        if (cancelled) return;
        setLookupFailed(true);
        setError(isGroupLookupFailure(err) ? err.message : GROUP_LOOKUP_FAILED_MESSAGE);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    lookupBand();
    return () => {
      cancelled = true;
    };
    // groups intentionally omitted — this check only needs to run once
    // against whatever membership list was loaded when the modal opened.
    // retryCount is the Retry button's handle on this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, retryCount]);

  const handleRetryLookup = () => {
    setLoading(true);
    setLookupFailed(false);
    setError(null);
    setRetryCount((n) => n + 1);
  };

  // A declaration, not a const: the lookup effect above calls it.
  async function handleJoin() {
    setJoining(true);
    setError(null);
    try {
      await joinGroup(code);
      // Join funnel: an actual new membership, the bottom of the funnel.
      // The already-member paths deliberately don't fire — nothing joined.
      trackBandJoined(code);
      sendTelemetry('band_join', { bandCode: code });
      setJoined(true);
      // Auto-close after success
      setTimeout(() => {
        onJoined();
      }, 1500);
    } catch (err) {
      if (err instanceof Error && err.message === ALREADY_MEMBER_ERROR) {
        // Lost the race against the upfront membership check above — still
        // a no-op success from the user's perspective.
        setJoined(true);
        setTimeout(() => onJoined(), 1500);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to join band');
      setJoining(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-panel-raised rounded-none max-w-sm w-full p-6 shadow-2xl">
        {loading ? (
          <div className="flex flex-col items-center py-8">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent"></div>
            <p className="mt-4 text-ink-muted">Looking up band...</p>
          </div>
        ) : joined ? (
          <div className="flex flex-col items-center py-8">
            <div className="text-live text-5xl mb-4">&#10003;</div>
            <p className="text-xl font-semibold">Joined {band?.name}</p>
          </div>
        ) : autoJoin && joining && band ? (
          <div className="flex flex-col items-center py-8">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent"></div>
            <p className="mt-4 text-ink-muted">Joining {band.name}...</p>
          </div>
        ) : alreadyMember ? (
          <div className="flex flex-col items-center py-8">
            <div className="text-live text-5xl mb-4">&#10003;</div>
            <p className="text-xl font-semibold mb-2">Already in {band?.name}</p>
            <button
              onClick={onJoined}
              className="mt-4 px-6 py-3 bg-accent-press text-on-accent hover:bg-accent-strong rounded-none transition-colors"
            >
              Continue
            </button>
          </div>
        ) : lookupFailed ? (
          <div className="flex flex-col items-center py-8">
            <div className="text-danger text-5xl mb-4">&#9888;</div>
            <h2 className="text-xl font-semibold mb-2">Couldn't load that band</h2>
            <p className="text-ink-muted text-center mb-6">
              {error ?? GROUP_LOOKUP_FAILED_MESSAGE}
            </p>
            <div className="flex gap-3 w-full">
              <button
                onClick={onClose}
                className="flex-1 px-4 py-3 bg-surface-raised text-ink-strong hover:bg-surface-active rounded-none transition-colors"
              >
                Close
              </button>
              <button
                onClick={handleRetryLookup}
                className="flex-1 px-4 py-3 bg-accent-press text-on-accent hover:bg-accent-strong rounded-none transition-colors"
              >
                Retry
              </button>
            </div>
          </div>
        ) : band ? (
          <div className="flex flex-col items-center">
            <div className="text-accent text-5xl mb-4">&#128101;</div>
            <h2 className="text-xl font-semibold mb-2">Join {band.name}?</h2>
            <p className="text-ink-muted text-center mb-6">
              You'll see setlists shared by this band.
            </p>

            {error && (
              <p className="text-danger text-sm mb-4 text-center">{error}</p>
            )}

            <div className="flex gap-3 w-full">
              <button
                onClick={onClose}
                disabled={joining}
                className="flex-1 px-4 py-3 bg-surface-raised text-ink-strong hover:bg-surface-active rounded-none transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleJoin}
                disabled={joining}
                className="flex-1 px-4 py-3 bg-accent-press text-on-accent hover:bg-accent-strong rounded-none transition-colors disabled:opacity-50"
              >
                {joining ? 'Joining...' : 'Join Band'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center py-8">
            <div className="text-danger text-5xl mb-4">&#9888;</div>
            <h2 className="text-xl font-semibold mb-2">Band not found</h2>
            <p className="text-ink-muted text-center mb-6">
              The invite link may be invalid or expired.
            </p>
            <button
              onClick={onClose}
              className="px-6 py-3 bg-surface-raised text-ink-strong hover:bg-surface-active rounded-none transition-colors"
            >
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
