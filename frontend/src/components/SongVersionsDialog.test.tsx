// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { INSTRUMENTS, type Instrument, type SongSummary } from '@/types/catalog';
import { rankVersions, songGroupKey, type SongGroup } from '@/utils/songVersionsLogic';

const piano = INSTRUMENTS.find((i) => i.id === 'piano') as Instrument;

// The kept-PDFs context reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));

const hook = vi.hoisted(() => ({
  pinned: null as string | null,
  publisher: null as string | null,
  setPinned: vi.fn(),
}));
vi.mock('@/hooks/usePreferredVersion', () => ({
  usePreferredVersion: (instrument: Instrument | null) => ({
    uid: 'u1',
    publisher: hook.publisher,
    pinnedFor: () => hook.pinned,
    rank: (group: SongGroup) => rankVersions(group, { instrument, uid: 'u1', publisher: hook.publisher, pinnedSongId: hook.pinned }),
    setPinned: hook.setPinned,
  }),
}));

import { SongVersionsDialog } from './SongVersionsDialog';

const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null });
const pdfC = row({ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z' });
const pdfBb = row({ ...pdfC, song_id: 'drv:b', pdf_file_id: 'b', written_for: 'Bb', added_at: '2026-11-30T11:00:00.000Z' });
const own = row({ title: 'Autumn leaves', song_id: 'drv:c', format: 'barstock', chart_content: 'Title: Autumn leaves\nKey: Gm\n| Gm |', default_key: 'gm', owner_id: 'u1', added_at: '2026-11-29T09:00:00.000Z' });

const group: SongGroup = { key: songGroupKey('Autumn Leaves'), versions: [eric, own, pdfC, pdfBb] };

const PDF_C = 'PDF · G Minor · Yours';
const OWN = 'Score · G Minor · Yours';
const ERIC = 'Score · G Minor · Catalog';
// Stored concert G minor, written for B♭: the key on its page is A minor, for every reader (ruled 2026-12-05).
const PDF_BB = 'PDF · A Minor · B♭ part · Yours';

function renderDialog(props: Partial<React.ComponentProps<typeof SongVersionsDialog>> = {}) {
  const onOpen = vi.fn(); const onClose = vi.fn();
  const element = (p: typeof props) => <SongVersionsDialog group={group} instrument={piano} onOpen={onOpen} onClose={onClose} {...p} />;
  const { rerender } = render(element(props));
  return { onOpen, onClose, rerender: () => rerender(element(props)) };
}

const rows = () => screen.getAllByRole('listitem');

describe('SongVersionsDialog', () => {
  beforeEach(() => {
    hook.pinned = null;
    hook.publisher = null;
    hook.setPinned.mockReset();
    hook.setPinned.mockResolvedValue(undefined);
  });
  afterEach(() => { cleanup(); });

  it('lists the versions ranked, headed by the first one\'s title, and marks the first', () => {
    renderDialog();
    expect(screen.getByRole('heading', { name: 'Versions of Autumn Leaves' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Versions of Autumn Leaves' })).toBeTruthy();
    expect(screen.getByText('Tap a version to open it.')).toBeTruthy();
    const lines = rows().map((li) => within(li).getAllByRole('button')[0].textContent);
    expect(lines).toEqual([PDF_C, OWN, ERIC, PDF_BB]);
    expect(within(rows()[0]).getByText('Opens first')).toBeTruthy();
    expect(screen.getAllByText('Opens first')).toHaveLength(1);
  });

  it('a Drive copy of Eric\'s chart reads Catalog, below the reader\'s own exported score (ruling 2026-12-01)', () => {
    hook.publisher = 'nico';
    const ericCopy = row({ title: 'Autumn Leaves', song_id: 'drv:l', format: 'lilypond', ly_file_id: 'l', chart_id: 'neonscribe/autumn-leaves', default_key: 'g', owner_id: 'u1', added_at: '2026-12-01T09:00:00.000Z' });
    const exported = row({ ...own, song_id: 'drv:e', chart_id: 'nico/autumn-leaves' });
    render(<SongVersionsDialog group={{ key: group.key, versions: [ericCopy, exported] }} instrument={piano} onOpen={vi.fn()} onClose={vi.fn()} />);
    expect(rows().map((li) => within(li).getAllByRole('button')[0].textContent)).toEqual([OWN, 'Score · G Major · Catalog']);
  });

  it('opens the version tapped', () => {
    const { onOpen } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: ERIC }));
    expect(onOpen).toHaveBeenCalledWith(eric);
  });

  it('makes a version the default', () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: `Make default: ${ERIC}` }));
    expect(hook.setPinned).toHaveBeenCalledWith(group.key, eric.song_id);
  });

  it('shows the pinned version first with Your default and Clear default, and no Opens first', () => {
    hook.pinned = eric.song_id as string;
    renderDialog();
    const first = rows()[0];
    expect(within(first).getByRole('button', { name: ERIC })).toBeTruthy();
    expect(within(first).getByText('Your default')).toBeTruthy();
    expect(screen.queryByText('Opens first')).toBeNull();
    fireEvent.click(within(first).getByRole('button', { name: 'Clear default' }));
    expect(hook.setPinned).toHaveBeenCalledWith(group.key, null);
  });

  it('treats a pin that names no version here as no pin', () => {
    hook.pinned = 'drv:gone';
    renderDialog();
    expect(within(rows()[0]).getByText('Opens first')).toBeTruthy();
    expect(screen.queryByText('Your default')).toBeNull();
  });

  it('shows the open version as text with Open now and no open button', () => {
    renderDialog({ openSongId: 'drv:a' });
    expect(screen.queryByRole('button', { name: PDF_C })).toBeNull();
    const li = rows().find((r) => within(r).queryByText(PDF_C)) as HTMLElement;
    expect(within(li).getByText('Open now')).toBeTruthy();
    expect(screen.getByRole('button', { name: ERIC })).toBeTruthy();
  });

  it('offers no default button for a version with no song id', () => {
    const bare = row({ title: 'Autumn Leaves', format: 'standard', default_key: 'gm', chart_id: 'x/y' });
    renderDialog({ group: { key: group.key, versions: [bare] } });
    expect(screen.queryByRole('button', { name: /Make default/ })).toBeNull();
  });

  it('shows an alert when the default cannot be saved, and clears it on the next attempt', async () => {
    hook.setPinned.mockRejectedValueOnce(new Error('offline'));
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: `Make default: ${ERIC}` }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("Couldn't save your default. Check your connection and try again.");
    fireEvent.click(screen.getByRole('button', { name: `Make default: ${OWN}` }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('makes the open version the default, from the open row', () => {
    renderDialog({ openSongId: 'drv:c' });
    expect(screen.queryByRole('button', { name: OWN })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `Make default: ${OWN}` }));
    expect(hook.setPinned).toHaveBeenCalledWith(group.key, 'drv:c');
  });

  it('keeps focus inside the dialog after Make default replaces the button pressed', () => {
    const { rerender } = renderDialog();
    const button = screen.getByRole('button', { name: `Make default: ${ERIC}` });
    button.focus();
    fireEvent.click(button);
    hook.pinned = eric.song_id as string;
    rerender();
    expect(button.isConnected).toBe(false);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('keeps focus inside the dialog after Clear default replaces the button pressed', () => {
    hook.pinned = eric.song_id as string;
    const { rerender } = renderDialog();
    const button = screen.getByRole('button', { name: 'Clear default' });
    button.focus();
    fireEvent.click(button);
    hook.pinned = null;
    rerender();
    expect(button.isConnected).toBe(false);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('ignores a rejection from an older attempt once a newer one has started', async () => {
    let rejectA: (e: Error) => void = () => {};
    hook.setPinned.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectA = reject; }));
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: `Make default: ${ERIC}` }));
    fireEvent.click(screen.getByRole('button', { name: `Make default: ${OWN}` }));
    await waitFor(() => expect(hook.setPinned).toHaveBeenCalledTimes(2));
    rejectA(new Error('late'));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('closes from Close and from Escape', () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
