// @vitest-environment happy-dom
//
// #340: the Barstock toolbar at phone and iPad widths. Which controls sit in
// the pill is decided in viewerToolbarLogic (viewerChromeLayout) from the
// chart's width; these pin that the viewer renders that decision and that a
// control folded into ⋯ still does its job. Mock scaffold follows
// BarstockViewer.feedback.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { BarstockViewer } from './BarstockViewer';
import type { Setlist } from '@/types/setlist';
import { TOOLBAR_BUTTON, KEY_CHIP_BUTTON } from '@/utils/viewerToolbarLogic';

const originalWidth = window.innerWidth;
const setWidth = (w: number) => {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
};
afterEach(() => {
  cleanup();
  setWidth(originalWidth);
  groupsState.groups = [];
});

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    // #197: default on; with no instrument prop the viewer still draws concert.
    barstockWrittenPitch: true,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
  }),
}));

const setlistsState = vi.hoisted(() => ({
  setlists: [] as Setlist[],
  addItem: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: setlistsState.setlists,
    loading: false,
    addItem: setlistsState.addItem,
    createSetlist: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

// #825: the Return cases need a band, so Share with band is in the row.
const groupsState = vi.hoisted(() => ({ groups: [] as { id: string; name: string }[] }));
vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: groupsState.groups }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));

vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: false,
    leadingGroupId: null,
    leaderTakeoverName: null,
    shareSong: vi.fn(),
    stopSharing: vi.fn(),
    syncPage: vi.fn(),
    dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
    updatePlayhead: vi.fn(),
  }),
}));

const MAJOR_CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  return render(
    <BarstockViewer
      chartContent={MAJOR_CHART}
      songTitle="All of Me"
      defaultKey="C"
      tempoBpm={null}
      tempoStyle={null}
      timeSignature={null}
      composer={null}
      onClose={vi.fn()}
      {...props}
    />,
  );
}

const toolbar = () => screen.getByTestId('barstock-toolbar');
const pill = () => screen.getByTestId('barstock-toolbar-pill');
/** A button in the pill itself, not a row in ⋯. */
const inRow = (label: string) =>
  Array.from(pill().querySelectorAll('button')).find(
    b => b.getAttribute('aria-label') === label && !b.closest('[data-overflow-menu]'),
  );
const closeButton = () => toolbar().querySelector('[data-viewer-close]') as HTMLButtonElement | null;
const openMenu = () => {
  fireEvent.click(screen.getByLabelText('More options'));
  return within(screen.getByLabelText('More options').closest('[data-overflow-menu]') as HTMLElement);
};
/** A chart opened from a setlist: the nav carries the setlist's id. */
const nav = (over: { setlistId?: string } = {}) =>
  ({ setlistId: 's1', itemId: 'i1', currentIndex: 0, totalSongs: 3, onPrevSong: vi.fn(), onNextSong: vi.fn(), ...over });
/** Paging the catalog: the same nav with no setlist id. */
const catalogNav = () => ({ currentIndex: 411, totalSongs: 842, onPrevSong: vi.fn(), onNextSong: vi.fn() });

describe('Barstock toolbar row by width (#340)', () => {
  it('desktop width: Metronome, Print and Add to Setlist inline; Listen and feedback only in ⋯', () => {
    setWidth(1440);
    renderChart();
    expect(inRow('Metronome')).toBeTruthy();
    expect(inRow('Send feedback')).toBeUndefined();
    expect(inRow('Listen')).toBeUndefined();
    const menu = openMenu();
    expect(menu.getByLabelText('Listen')).toBeTruthy();
    expect(menu.getByLabelText('Send feedback')).toBeTruthy();
  });

  it('iPad portrait (820): the three row buttons are inline', () => {
    setWidth(820);
    renderChart();
    expect(inRow('Metronome')).toBeTruthy();
    expect(inRow('Add to Setlist')).toBeTruthy();
    expect(inRow('Print')).toBeTruthy();
  });

  it('phone (390): the rare actions fold into ⋯, and a folded row still works', () => {
    setWidth(390);
    renderChart();
    expect(inRow('Metronome')).toBeTruthy();
    expect(inRow('Print')).toBeTruthy();
    expect(inRow('Add to Setlist')).toBeUndefined();
    expect(inRow('Send feedback')).toBeUndefined();
    // Close sits beside the pill, never in it, at every width.
    expect(closeButton()?.getAttribute('aria-label')).toBe('Close');
    expect(pill().contains(closeButton())).toBe(false);
    const menu = openMenu();
    expect(menu.getByLabelText('Add to Setlist')).toBeTruthy();
    fireEvent.click(menu.getByLabelText('Send feedback'));
    expect(screen.getByRole('form', { name: 'Send feedback' })).toBeTruthy();
    // Choosing a row closes ⋯.
    expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
  });

  it('phone: a tap outside closes ⋯; Escape does too', () => {
    setWidth(390);
    renderChart();
    openMenu();
    const trigger = screen.getByLabelText('More options');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.pointerDown(document.body);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    openMenu();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});

// #737: the key chip (Chart Options) is the same round button the PDF pill
// carries, in the pill.
describe('the key chip is a round button in the pill (#737)', () => {
  const chip = () => screen.getByRole('button', { name: 'Chart Options' });
  const rowLabels = () =>
    Array.from(pill().querySelectorAll('button'))
      .filter(b => !b.closest('[data-overflow-menu] > div'))
      .map(b => b.getAttribute('aria-label'));

  it.each([390, 820, 1192, 1440])('at %ipx it sits in the pill, never in ⋯, and nothing else is named "Chart Options"', (w) => {
    setWidth(w);
    renderChart({ setlistNav: nav() });
    expect(screen.getAllByRole('button', { name: 'Chart Options' })).toHaveLength(1);
    expect(screen.getAllByLabelText('Chart Options')).toHaveLength(1);
    expect(pill().contains(chip())).toBe(true);
    expect(chip().closest('[data-overflow-menu]')).toBeNull();
  });

  it('is the PDF pill\'s round chip button, class for class', () => {
    setWidth(1440);
    renderChart();
    expect(chip().className).toBe(KEY_CHIP_BUTTON);
  });

  it('sits where the PDF pill has it, and the row runs Share, key chip, Metronome, Print, Add to Setlist, ⋯', () => {
    setWidth(1440);
    groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
    renderChart();
    const labels = rowLabels();
    const at = (l: string) => labels.findIndex(x => x !== null && x.startsWith(l));
    const order = ['Share with band', 'Chart Options', 'Metronome', 'Print', 'Add to Setlist', 'More options'].map(at);
    expect(order.every(i => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('carries the live key, the accidental drawn as a glyph, and no "(was X)"', () => {
    setWidth(1440);
    renderChart({ initialViewKey: 'Eb' });
    expect(chip().textContent).toBe('E');
    expect(chip().querySelector('svg')).not.toBeNull();
    expect(screen.queryByText(/\(was/)).toBeNull();
  });

  it('the chip tightens below sm (#737 final review)', () => {
    setWidth(390);
    renderChart({ setlistNav: nav() });
    const label = chip().querySelector('span') as HTMLElement;
    expect(label.className).toContain('px-2');
    expect(label.className).toContain('sm:px-3');
  });

  it('a chart with no key reads "Key"', () => {
    setWidth(1440);
    renderChart({ defaultKey: '', chartContent: 'Title: All of Me\n\n[A]\n| C | C |' });
    expect(chip().textContent).toBe('Key');
  });
});

// #638: PDF-sized (56px/28px) targets — the Barstock toolbar's buttons share
// the PDF pill's TOOLBAR_BUTTON class exactly, not a lookalike class string.
describe('Barstock toolbar buttons carry TOOLBAR_BUTTON (#638)', () => {
  it('every visible pill button (metronome, print, add to setlist) is a TOOLBAR_BUTTON-sized target', () => {
    setWidth(1440);
    renderChart();
    const labels = ['Metronome', 'Print', 'Add to Setlist'];
    for (const label of labels) {
      const button = inRow(label);
      expect(button, label).toBeTruthy();
      expect(button!.className, label).toContain(TOOLBAR_BUTTON);
    }
  });

  it('a stateful button (Metronome) keeps TOOLBAR_BUTTON and appends only its state class', () => {
    setWidth(1440);
    renderChart();
    const metronome = inRow('Metronome');
    expect(metronome!.className.startsWith(TOOLBAR_BUTTON)).toBe(true);
  });
});

// The shared pill has no top-left cluster: no visible title, no Previous song
// / Next song buttons. The title's one level-1 heading is the page's own;
// song paging is the first rows of ⋯.
describe('no title or song arrows in the chrome; paging is in ⋯', () => {
  it('the chrome draws no heading of its own (the page\'s title is the h1, BarstockViewer.paged.test.tsx)', () => {
    setWidth(1440);
    renderChart({ setlistNav: nav() });
    const outsidePage = Array.from(document.querySelectorAll('h1')).filter(h => !h.closest('.sb-head'));
    expect(outsidePage).toHaveLength(0);
  });

  it.each([390, 1440])('at %ipx Previous song and Next song are rows in ⋯ in a setlist and call the handlers', (w) => {
    setWidth(w);
    const n = nav();
    renderChart({ setlistNav: n });
    expect(screen.queryByRole('button', { name: 'Previous song' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next song' })).toBeNull();
    let menu = openMenu();
    const panelButtons = () => Array.from(
      (screen.getByLabelText('More options').closest('[data-overflow-menu]') as HTMLElement).querySelectorAll('button'),
    ).filter(b => b.getAttribute('aria-label') !== 'More options').map(b => b.getAttribute('aria-label'));
    expect(panelButtons().slice(0, 2)).toEqual(['Previous song', 'Next song']);
    fireEvent.click(menu.getByRole('button', { name: 'Previous song' }));
    expect(n.onPrevSong).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
    menu = openMenu();
    fireEvent.click(menu.getByRole('button', { name: 'Next song' }));
    expect(n.onNextSong).toHaveBeenCalledTimes(1);
  });

  it('outside a setlist there are no song rows', () => {
    setWidth(1440);
    renderChart();
    const menu = openMenu();
    expect(menu.queryByRole('button', { name: 'Previous song' })).toBeNull();
    expect(menu.queryByRole('button', { name: 'Next song' })).toBeNull();
  });

  it('the setlist count: "1/3" beside the pill from 640 px up, hidden from assistive tech; "Song 1 of 3" at every width', () => {
    setWidth(820);
    renderChart({ setlistNav: nav() });
    const count = screen.getByText('1/3');
    expect(count.getAttribute('aria-hidden')).toBe('true');
    expect(pill().contains(count)).toBe(false);
    expect(screen.getByText('Song 1 of 3')).toBeTruthy();
    cleanup();
    setWidth(390);
    renderChart({ setlistNav: nav() });
    expect(screen.queryByText('1/3')).toBeNull();
    expect(screen.getByText('Song 1 of 3')).toBeTruthy();
  });

  it('a setlist whose id is the empty string: the count and the two song rows show', () => {
    setWidth(820);
    renderChart({ setlistNav: nav({ setlistId: '' }) });
    expect(screen.getByTestId('barstock-toolbar-count').textContent).toBe('1/3');
    expect(screen.getByText('Song 1 of 3')).toBeTruthy();
    const menu = openMenu();
    expect(menu.getByRole('button', { name: 'Previous song' })).toBeTruthy();
    expect(menu.getByRole('button', { name: 'Next song' })).toBeTruthy();
  });

  it('paging the catalog (no setlistId): no count, no hidden line and no song rows in ⋯', () => {
    setWidth(820);
    renderChart({ setlistNav: catalogNav() });
    expect(screen.queryByTestId('barstock-toolbar-count')).toBeNull();
    expect(screen.queryByText(/^Song \d+ of \d+$/)).toBeNull();
    const menu = openMenu();
    expect(menu.queryByRole('button', { name: 'Previous song' })).toBeNull();
    expect(menu.queryByRole('button', { name: 'Next song' })).toBeNull();
  });
});

// #825: a follower who Minimized the follower view and opened their own
// chart gets Return in the row, in the Groove Sync slot before Share.
describe('Return to a minimized session in the paged viewer (#825)', () => {
  const follow = (patch: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) => ({
    isFollowing: true, showFollowerView: false, leaderName: 'Nico', onReturnToFollower: vi.fn(), ...patch,
  });
  const rowLabels = () =>
    Array.from(pill().querySelectorAll('button'))
      .filter(b => !b.closest('[data-overflow-menu]'))
      .map(b => b.getAttribute('aria-label'));

  it('following with the follower view minimized: Return sits right before Share with band, and a tap returns', () => {
    setWidth(1440);
    groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
    const props = follow();
    renderChart(props);
    const labels = rowLabels();
    const at = labels.indexOf("Return to Nico's session");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(labels[at + 1]).toBe('Share with band');
    fireEvent.click(screen.getByRole('button', { name: "Return to Nico's session" }));
    expect(props.onReturnToFollower).toHaveBeenCalledTimes(1);
  });

  it('no Return while the follower view is up, or when not following', () => {
    setWidth(1440);
    groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
    renderChart(follow({ showFollowerView: true }));
    expect(screen.queryByRole('button', { name: /Return to/ })).toBeNull();
    cleanup();
    renderChart(follow({ isFollowing: false }));
    expect(screen.queryByRole('button', { name: /Return to/ })).toBeNull();
  });

  it('is a TOOLBAR_BUTTON-sized circle carrying the live tint', () => {
    setWidth(1440);
    renderChart(follow());
    const button = screen.getByRole('button', { name: "Return to Nico's session" });
    for (const cls of ['w-14', 'h-14', 'rounded-full', 'bg-live-tint', 'border-live-line', 'text-live']) {
      expect(button.classList.contains(cls), cls).toBe(true);
    }
    expect(button.classList.contains('hover:bg-surface-active')).toBe(false);
  });

  // Every earlier case still fits with Return added: the pill is decided by
  // viewerChromeLayout, whose width sums are pinned in
  // viewerToolbarLogic.test.ts. Here: what each width renders.
  it.each([1440, 1192, 820])('at %ipx Return is in the row and the three row buttons stay inline', (w) => {
    setWidth(w);
    renderChart(follow());
    expect(inRow("Return to Nico's session")).toBeTruthy();
    for (const label of ['Metronome', 'Print', 'Add to Setlist']) expect(inRow(label), label).toBeTruthy();
  });

  it('phone (390) at a 20px root with setlist paging: Return folds into ⋯ as "Return to session", and that row returns', () => {
    setWidth(390);
    document.documentElement.style.fontSize = '20px';
    try {
      groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
      const props = follow({ setlistNav: nav() });
      renderChart(props);
      expect(inRow("Return to Nico's session")).toBeUndefined();
      const menu = openMenu();
      fireEvent.click(menu.getByRole('button', { name: 'Return to session' }));
      expect(props.onReturnToFollower).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
    } finally {
      document.documentElement.style.fontSize = '';
    }
  });
});
