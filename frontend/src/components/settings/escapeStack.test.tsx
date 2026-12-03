// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useRef } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { SettingsSheet } from './SettingsSheet';
import { GroupsSection } from '../GroupsSection';
import { LibraryStorageSheet } from './LibraryStorageSheet';
import { useDialogChrome } from '@/hooks/useDialogChrome';
import { __resetDialogStack } from '@/utils/dialogStack';
import type { Group } from '@/types/group';

/**
 * #417 — one Escape closes one dialog: the innermost.
 *
 * The Bands sheet mounts its sub-dialogs as DOM descendants of its own panel,
 * and every one of them shares the same `z-50` layer. Before the modal stack,
 * the sheet's `document` Escape listener fired for a key pressed inside a
 * sub-dialog too, so a single press closed both — and the #415 prod smoke
 * ("cancelling Create Band keeps the sheet open") only held for the Cancel
 * button, never for Escape.
 */

const group: Group = {
  id: 'g1',
  name: 'Friday Jazz Trio',
  code: 'bebop-monk-cool',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({
    groups: [group],
    loading: false,
    createGroup: vi.fn(),
    joinGroup: vi.fn(),
    leaveGroup: vi.fn(),
    disbandGroup: vi.fn(),
    evictMember: vi.fn(),
    transferOwnership: vi.fn(),
    getMembers: vi.fn(async () => []),
    getUnsharePreview: vi.fn(async () => ({ count: 0, setlists: [] })),
  }),
}));

// GroupsSection reads useAuth() (isBandOwner/leaveBlockedReason gating) —
// without this mock, AuthContext reaches ../firebase and throws
// auth/invalid-api-key under vitest with no real config.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map<string, string>()),
}));

// The Library and storage sheet mounts StorageSection (a live Drive connection
// here, so its Disconnect confirm can open), LibraryUpdatesSection and
// OfflineChartsSection; the first two read these contexts.
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({
    status: 'connected', store: { listCharts: async () => [] }, error: null, remembered: true, hasConnectedBefore: true,
    restore: vi.fn(async () => false), connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
  }),
}));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: null, setLastImportedRelease: vi.fn() }),
}));

vi.mock('@/contexts/SetlistContext', () => ({ useSetlists: () => ({ importSetlist: vi.fn() }) }));

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

/** A stand-in for any dialog opened from inside the sheet (the QR modal, say). */
function InnerDialog({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogChrome(panelRef, onClose);
  return (
    <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Inner">
      <button>Done</button>
    </div>
  );
}

/** Escape as a browser delivers it: from the focused element, bubbling. */
const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', bubbles: true });

describe('Escape unwinds the dialog stack one dialog at a time', () => {
  it('closes a dialog opened inside the sheet, and leaves the sheet open', () => {
    const closeSheet = vi.fn();
    const closeInner = vi.fn();

    const { rerender } = render(
      <SettingsSheet title="Bands" onClose={closeSheet}>
        <InnerDialog onClose={closeInner} />
      </SettingsSheet>
    );

    pressEscape();
    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeSheet).not.toHaveBeenCalled();

    // The owner unmounts the inner dialog in response; the sheet is top again.
    rerender(<SettingsSheet title="Bands" onClose={closeSheet}><p>body</p></SettingsSheet>);
    pressEscape();
    expect(closeSheet).toHaveBeenCalledTimes(1);
    expect(closeInner).toHaveBeenCalledTimes(1);
  });

  it('keeps the Bands sheet open when Escape cancels Create Band (#415 smoke)', () => {
    const closeSheet = vi.fn();
    render(
      <SettingsSheet title="Bands" onClose={closeSheet}>
        <GroupsSection showHeading={false} />
      </SettingsSheet>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create Band' }));
    expect(screen.getByRole('heading', { name: 'Create Band' })).toBeTruthy();

    pressEscape();
    expect(screen.queryByRole('heading', { name: 'Create Band' })).toBeNull();
    expect(closeSheet).not.toHaveBeenCalled();
    // The sheet itself is still mounted and still the labelled dialog.
    expect(screen.getByRole('dialog').getAttribute('aria-labelledby')).toBe(
      screen.getByRole('heading', { name: 'Bands' }).id
    );
  });

  it('keeps Escape away from the viewers\' window-level keyboard routers', () => {
    // PDFViewer.tsx:525 and BarstockViewer.tsx:654 listen on `window` in the
    // bubble phase; a FeedbackModal opened from the viewer's ⋯ menu must not
    // close the chart underneath it as well as itself.
    const viewerRouter = vi.fn();
    window.addEventListener('keydown', viewerRouter);

    const closeSheet = vi.fn();
    render(<SettingsSheet title="Bands" onClose={closeSheet}><button>Sign out</button></SettingsSheet>);

    pressEscape();
    expect(closeSheet).toHaveBeenCalledTimes(1);
    expect(viewerRouter).not.toHaveBeenCalled();

    window.removeEventListener('keydown', viewerRouter);
  });

  it('keeps the Library and storage sheet open when Escape cancels Disconnect Google Drive', () => {
    const closeSheet = vi.fn();
    render(
      <LibraryStorageSheet onClose={closeSheet} catalog={[]} shelfReady={false} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(screen.getByRole('heading', { name: 'Disconnect Google Drive?' })).toBeTruthy();

    pressEscape();
    expect(screen.queryByRole('heading', { name: 'Disconnect Google Drive?' })).toBeNull();
    expect(closeSheet).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Library and storage' })).toBeTruthy();

    pressEscape();
    expect(closeSheet).toHaveBeenCalledTimes(1);
  });
});
