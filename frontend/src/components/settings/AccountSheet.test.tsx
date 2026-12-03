// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
function render(ui: ReactNode) { return rtlRender(<MemoryRouter>{ui}</MemoryRouter>); }
import { AccountSheet } from './AccountSheet';
import { __resetDialogStack } from '@/utils/dialogStack';

const signOut = vi.fn();
const resetAllSongPreferences = vi.fn().mockResolvedValue(undefined);
const setMailingListItem = vi.fn();
// Mutable so one test can exercise the no-displayName account.
let mockUser: { email?: string | null; displayName?: string | null } | null = {
  email: 'owner@example.com',
  displayName: 'Nico',
};
// #1097: left empty, the context is the `{ user, signOut }` shape; the
// email-confirmation cases add the confirmation fields.
let mockAuthExtra: Record<string, unknown> = {};
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, signOut, ...mockAuthExtra }),
}));
let mockProfile: Record<string, unknown> | null = null;
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: mockProfile, resetAllSongPreferences, mailingLists: undefined, setMailingListItem }),
}));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({ status: 'disconnected', store: null, version: 0, error: null, restore: vi.fn(async () => false), connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn() }),
}));

// Bundle redesign Task 11: the Publisher name row reads the hook, which reaches
// ../firebase; mock it so the CI env (no Firebase config) stays green.
const pub = vi.hoisted(() => ({
  state: { publisher: null as { slug: string; displayName?: string } | null, loading: false, error: null as string | null },
  claim: vi.fn<(slug: string, name: string) => Promise<void>>(async () => {}),
}));
vi.mock('@/hooks/usePublisher', () => ({
  usePublisher: () => ({ ...pub.state, claim: pub.claim }),
}));

const CATALOG = [{ title: 'Stella by Starlight', song_id: 'sng_stella', default_key: 'f', format: 'standard' }] as unknown as import('@/types/catalog').SongSummary[];
const LABEL_RE = /Reset all charts to default keys, octaves and settings/;

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

describe('AccountSheet', () => {
  beforeEach(() => {
    signOut.mockClear();
    resetAllSongPreferences.mockClear();
    mockUser = { email: 'owner@example.com', displayName: 'Nico' };
    mockAuthExtra = {};
    mockProfile = null;
    pub.state = { publisher: null, loading: false, error: null };
    pub.claim.mockReset();
    pub.claim.mockResolvedValue(undefined);
  });

  it('is titled "Account" and shows the identity once', () => {
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    expect(screen.getByText('Account')).toBeTruthy();
    expect(screen.getAllByText('owner@example.com').length).toBe(1);
  });

  it('falls back to the email as the primary line when there is no display name', () => {
    mockUser = { email: 'owner@example.com', displayName: null };
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    expect(screen.queryByText('Unknown')).toBeNull();
    // The email is the identity line, shown once — no empty second line.
    expect(screen.getAllByText('owner@example.com').length).toBe(1);
  });

  // #628: Hide My Email gives only a relay address; it is not "your email".
  it('leads an Apple relay account with the name and "Signed in with Apple", never the relay', () => {
    mockUser = { email: 'x7q2abc9de@privaterelay.appleid.com', displayName: 'Eric' };
    const { container } = render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    expect(screen.getByText('Eric')).toBeTruthy();
    expect(screen.getByText('Signed in with Apple')).toBeTruthy();
    expect(container.textContent).not.toContain('privaterelay');
  });

  it('names a relay account with no display name "Apple user"', () => {
    mockUser = { email: 'x7q2abc9de@privaterelay.appleid.com', displayName: null };
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    expect(screen.getByText('Apple user')).toBeTruthy();
    expect(screen.queryByText(/privaterelay/)).toBeNull();
  });

  it('hosts the mailing-list toggle with no section heading', () => {
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    expect(screen.queryByText('Email lists')).toBeNull();
    expect(screen.getAllByRole('switch').length).toBeGreaterThan(0);
  });

  it('signs out', () => {
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('reset is disabled with nothing to reset', () => {
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    const button = screen.getByRole('button', { name: LABEL_RE });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(screen.queryByTestId('reset-charts-confirm-backdrop')).toBeNull();
  });

  it('shows the count and list, resets only after confirming in the dialog, and closes the dialog on success', async () => {
    mockProfile = { preferredKeys: { sng_stella: 'g' }, metronomeSettings: { 'Stella by Starlight': { bpm: 140 } } };
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    const button = screen.getByRole('button', { name: LABEL_RE });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(button.textContent).toContain('1');
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: /Reset 1 chart/ });
    expect(dialog.textContent).toContain('Stella by Starlight');
    expect(dialog.textContent).toContain('key, metronome');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: /Reset 1 chart/ })).toBeNull();
    expect(resetAllSongPreferences).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(resetAllSongPreferences).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Reset 1 chart/ })).toBeNull());
  });

  it('keeps Tab contained inside the reset confirm dialog', () => {
    mockProfile = { preferredKeys: { sng_stella: 'g' } };
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    fireEvent.click(screen.getByRole('button', { name: LABEL_RE }));
    // Cancel, then Reset — Tab from the last must wrap to the first.
    const resetButton = screen.getByRole('button', { name: 'Reset' });
    resetButton.focus();
    fireEvent.keyDown(resetButton, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('keeps the dialog open with an error and a re-enabled Reset when the write fails (#462)', async () => {
    resetAllSongPreferences.mockRejectedValueOnce(new Error('network'));
    mockProfile = { preferredKeys: { sng_stella: 'g' } };
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    fireEvent.click(screen.getByRole('button', { name: LABEL_RE }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('dialog', { name: /Reset 1 chart/ })).toBeTruthy();
    const resetButton = screen.getByRole('button', { name: 'Reset' });
    expect((resetButton as HTMLButtonElement).disabled).toBe(false);
    expect(resetButton.textContent).toBe('Reset');
  });

  it('BarStock defaults alone enable the reset and get their own line', () => {
    mockProfile = { barstockDefaults: { textScale: 1.2 } };
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    const button = screen.getByRole('button', { name: LABEL_RE });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: /No charts have saved changes/ });
    expect(dialog.textContent).toContain('No charts have saved changes. This also clears your BarStock defaults.');
    expect(dialog.textContent).toContain('BarStock default settings');
  });

  it('counts and lists an octave-only entry written by iOS, and the dialog has real dialog semantics (#462)', () => {
    mockProfile = { preferredOctaveOffsets: { sng_stella: 1 } };
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    const button = screen.getByRole('button', { name: LABEL_RE });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(button.textContent).toContain('1');
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: /Reset 1 chart/ }).textContent).toContain('octave');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', bubbles: true });
    expect(screen.queryByRole('dialog', { name: /Reset 1 chart/ })).toBeNull();
    expect(screen.getByText('Account')).toBeTruthy();
  });

  it('badges 1, not 0, when only BarStock defaults are set', () => {
    mockProfile = { barstockDefaults: { textScale: 1.2 } };
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    const button = screen.getByRole('button', { name: /Reset all charts to default keys, octaves and settings/ });
    expect(button.textContent).toContain('1');
    expect(screen.queryByText(/this affects/)).toBeNull();
  });

  it('shows a loading placeholder instead of a wrong count or list on an empty catalog', () => {
    mockProfile = { preferredKeys: { sng_stella: 'g' } };
    render(<AccountSheet onClose={() => {}} catalog={[]} />);
    const button = screen.getByRole('button', { name: /Reset all charts to default keys, octaves and settings/ });
    expect(button.textContent).toContain('…');
    expect(screen.queryByText(/this affects/)).toBeNull();
    expect(screen.getByText('Loading catalog…')).toBeTruthy();
    expect((screen.getByRole('button', { name: LABEL_RE }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows no loading placeholder on an empty catalog when there is nothing to reset', () => {
    mockProfile = null;
    render(<AccountSheet onClose={() => {}} catalog={[]} />);
    expect(screen.queryByText('Loading catalog…')).toBeNull();
    expect((screen.getByRole('button', { name: LABEL_RE }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('has no Drive section: Google Drive lives in Library and storage', () => {
    // A signed-in account gets StorageSection wherever it is mounted, so it would render here.
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    expect(screen.queryByText('Storage')).toBeNull();
    expect(screen.queryByRole('button', { name: /Google Drive/ })).toBeNull();
  });

  it('puts Publisher name between the mailing lists and Reset charts, with Sign Out last', () => {
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    const lists = screen.getAllByRole('switch')[0];
    const publisher = screen.getByText('Publisher name');
    const reset = screen.getByRole('button', { name: LABEL_RE });
    const signOutButton = screen.getByRole('button', { name: 'Sign Out' });
    const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(lists, publisher)).toBe(true);
    expect(follows(publisher, reset)).toBe(true);
    expect(follows(reset, signOutButton)).toBe(true);
  });

  it('shows no Publisher name without a signed-in user', () => {
    mockUser = null;
    render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
    expect(screen.queryByText('Publisher name')).toBeNull();
  });

  describe('email confirmation (#1097)', () => {
    const LINE = 'Confirm your email to share setlists and get email updates.';
    const MAIL_WAITS = 'Email updates start once your address is confirmed.';
    const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    function unconfirmed() {
      mockUser = { email: 'owner@example.com', displayName: null };
      mockAuthExtra = {
        needsEmailConfirmation: true,
        confirmationSentThisLoad: false,
        resendVerification: vi.fn(() => Promise.resolve()),
      };
    }

    // The account has no creation time and no send this load: it was never
    // known to be sent a link, so the button offers the first send.
    it('an unconfirmed account sees the line at the top of the sheet, with the send button', () => {
      unconfirmed();
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      const line = screen.getByText(LINE);
      expect(screen.getByRole('button', { name: 'Send the link' })).toBeTruthy();
      // Above the identity box and everything after it.
      expect(follows(line, screen.getByText('owner@example.com'))).toBe(true);
    });

    it('sends through the auth context', async () => {
      unconfirmed();
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      fireEvent.click(screen.getByRole('button', { name: 'Send the link' }));
      expect(mockAuthExtra.resendVerification).toHaveBeenCalledTimes(1);
      expect(await screen.findByText('Sent. Check Spam too.')).toBeTruthy();
    });

    it('an unconfirmed account sees that email updates wait, under the email-updates toggle', () => {
      unconfirmed();
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      const toggle = screen.getAllByRole('switch')[0];
      const waits = screen.getByText(MAIL_WAITS);
      expect(follows(toggle, waits)).toBe(true);
      expect(follows(waits, screen.getByText('Publisher name'))).toBe(true);
    });

    it('a confirmed account sees neither', () => {
      unconfirmed();
      mockAuthExtra = { ...mockAuthExtra, needsEmailConfirmation: false };
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      expect(screen.queryByText(LINE)).toBeNull();
      expect(screen.queryByText(MAIL_WAITS)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Resend the link' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Send the link' })).toBeNull();
    });

    it('a `{ user }`-only context sees neither', () => {
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      expect(screen.queryByText(LINE)).toBeNull();
      expect(screen.queryByText(MAIL_WAITS)).toBeNull();
    });
  });

  // Moved from SettingsPage.test.tsx (bundle redesign T11): the row now sits in this sheet.
  describe('Publisher name (bundle redesign T11)', () => {
    it('explains the slug and offers an input + Claim button when none is claimed', () => {
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      expect(screen.getByText('Publisher name')).toBeTruthy();
      expect(screen.getByText('Your charts travel in bundles as publisher/song. Lowercase letters, digits and hyphens.')).toBeTruthy();
      expect(screen.getByRole('textbox', { name: 'Publisher name' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Claim' })).toBeTruthy();
    });

    it('shows the claimed slug, with no input', () => {
      pub.state = { publisher: { slug: 'nico', displayName: 'Nico' }, loading: false, error: null };
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      expect(screen.getByText('nico')).toBeTruthy();
      expect(screen.queryByRole('textbox', { name: 'Publisher name' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();
    });

    it('shows neither while the claim is still loading', () => {
      pub.state = { publisher: null, loading: true, error: null };
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      expect(screen.queryByRole('textbox', { name: 'Publisher name' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();
    });

    it('says the name could not be loaded, instead of offering a claim, when the read failed', () => {
      pub.state = { publisher: null, loading: false, error: "Couldn't load your publisher name." };
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      expect(screen.getByRole('alert').textContent).toBe("Couldn't load your publisher name.");
      expect(screen.queryByRole('textbox', { name: 'Publisher name' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();
    });

    it('keeps Claim disabled until the slug is valid', () => {
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      const input = screen.getByRole('textbox', { name: 'Publisher name' });
      const claim = screen.getByRole('button', { name: 'Claim' }) as HTMLButtonElement;
      expect(claim.disabled).toBe(true);
      fireEvent.change(input, { target: { value: 'Nico Lovejoy' } });
      expect(claim.disabled).toBe(true);
      fireEvent.change(input, { target: { value: 'nico-lovejoy' } });
      expect(claim.disabled).toBe(false);
    });

    it('claims the typed slug with the account display name', async () => {
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      fireEvent.change(screen.getByRole('textbox', { name: 'Publisher name' }), { target: { value: 'nico' } });
      fireEvent.click(screen.getByRole('button', { name: 'Claim' }));
      await waitFor(() => expect(pub.claim).toHaveBeenCalledWith('nico', 'Nico'));
    });

    it('shows the error when the name is taken', async () => {
      pub.claim.mockRejectedValueOnce(new Error('That publisher name is already taken.'));
      render(<AccountSheet onClose={() => {}} catalog={CATALOG} />);
      fireEvent.change(screen.getByRole('textbox', { name: 'Publisher name' }), { target: { value: 'eric' } });
      fireEvent.click(screen.getByRole('button', { name: 'Claim' }));
      expect(await screen.findByText('That publisher name is already taken.')).toBeTruthy();
    });
  });
});
