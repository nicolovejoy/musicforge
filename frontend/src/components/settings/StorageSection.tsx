// Slice 1 of docs/user-held-data.md: the user's charts live in their Google Drive.
import { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useStorage } from '@/contexts/StorageContext';
import { disconnectConfirmBody } from '@/storage/disconnectConfirmLogic';
import { Modal } from '../Modal';
import { storageSectionFlags } from './storageSectionLogic';

// Chrome comes from the shared Modal (#465), which wires useDialogChrome.
function DisconnectConfirmDialog({ count, onCancel, onConfirm, busy, error }: {
  count: number | null; onCancel: () => void; onConfirm: () => void; busy: boolean; error: string | null;
}) {
  const titleId = useId();
  return (
    <Modal onClose={onCancel} titleId={titleId}
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl">
      <div className="p-4 border-b border-line">
        <h3 id={titleId} className="text-lg font-bold text-ink-strong">Disconnect Google Drive?</h3>
      </div>
      <div className="p-4">
        <p className="text-sm text-ink-muted">{disconnectConfirmBody(count)}</p>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
      <div className="p-4 border-t border-line flex gap-2">
        <button onClick={onCancel} className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium transition-colors">Cancel</button>
        <button disabled={busy} onClick={onConfirm} className="flex-1 py-2 bg-accent-tint hover:bg-accent-tint/80 border-2 border-line text-ink-strong rounded-none font-medium transition-colors">Disconnect</button>
      </div>
    </Modal>
  );
}

export function StorageSection() {
  const { user } = useAuth();
  const storage = useStorage();
  const { status, store, connect, disconnect, restore, error, remembered, hasConnectedBefore } = storage;
  const restoredOnMount = useRef(false);
  useEffect(() => {
    // StorageProvider restores on account load. Opening Library and storage while a usable
    // connection is already present must not flash Connecting or tear down the
    // Drive store with a second probe.
    if (restoredOnMount.current || status === 'connected' || status === 'connecting' || status === 'unconfigured') return;
    restoredOnMount.current = true;
    void restore();
  }, [restore, status]);
  const [confirming, setConfirming] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [chartCount, setChartCount] = useState<number | null>(null);

  // Every signed-in account gets the section: Connect with no grant,
  // Disconnect with one. The rule is storageSectionFlags, shared with the
  // Settings page's Library and storage summary.
  const { connected, showDisconnect, showReconnect, shown } = storageSectionFlags({
    signedIn: !!user, status, remembered, hasConnectedBefore,
  });
  if (!shown) return null;

  if (status === 'unconfigured' && !showDisconnect) {
    return (
      <div className="p-4 bg-surface rounded-none border-2 border-line">
        <p className="text-ink-strong font-medium">Storage</p>
        <p className="text-ink-muted text-sm">Google Drive is not configured on this build</p>
      </div>
    );
  }

  const connecting = status === 'connecting';

  const openConfirm = () => {
    setDisconnectError(null);
    setChartCount(null);
    setConfirming(true);
    void store?.listCharts().then((charts) => setChartCount(charts.length)).catch(() => {});
  };

  const confirmDisconnect = () => {
    if (disconnecting) return;
    setDisconnecting(true);
    setDisconnectError(null);
    void disconnect().then(() => setConfirming(false)).catch(() => setDisconnectError('Could not disconnect Google Drive. Try again.')).finally(() => setDisconnecting(false));
  };

  return (
    <div className="p-4 bg-surface rounded-none border-2 border-line space-y-3">
      <p className="text-ink-strong font-medium">Storage</p>
      {connected ? (
        <>
          <p className="text-ink-strong">Google Drive connected</p>
          <p className="text-ink-muted text-sm">Your charts are saved to a MusicForge folder in your Google Drive.</p>
          <button onClick={openConfirm}
            className="w-full py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none border border-line font-medium transition-colors">
            Disconnect
          </button>
        </>
      ) : showDisconnect ? (
        <>
          <p className="text-ink-muted text-sm">Google Drive is currently unavailable. Your existing Drive connection can be disconnected below.</p>
          <button onClick={openConfirm}
            className="w-full py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none border border-line font-medium transition-colors">
            Disconnect
          </button>
          {showReconnect && (
            <button onClick={() => { void connect().catch(() => {}); }} disabled={connecting}
              className="w-full py-2 bg-accent-tint hover:bg-accent-tint/80 text-ink-strong rounded-none border-2 border-line font-medium transition-colors disabled:opacity-50">
              {connecting ? 'Connecting…' : 'Reconnect Google Drive'}
            </button>
          )}
        </>
      ) : (
        <>
          <p className="text-ink-muted text-sm">Your charts will be saved to a MusicForge folder in your Google Drive.</p>
          <button onClick={() => { void connect().catch(() => {}); }} disabled={connecting}
            className="w-full py-2 bg-accent-tint hover:bg-accent-tint/80 text-ink-strong rounded-none border-2 border-line font-medium transition-colors disabled:opacity-50">
            {connecting ? 'Connecting…' : 'Connect Google Drive'}
          </button>
        </>
      )}
      {error && !confirming && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {confirming && (
        <DisconnectConfirmDialog busy={disconnecting} error={disconnectError} count={chartCount} onCancel={() => setConfirming(false)} onConfirm={confirmDisconnect} />
      )}
    </div>
  );
}
