// @vitest-environment happy-dom
//
// #340: the Barstock toolbar at phone and iPad widths. Which controls sit in
// the row is decided in viewerToolbarLogic from the window width; these pin
// that the viewer renders that decision and that a control folded into ⋯
// still does its job. Mock scaffold follows BarstockViewer.feedback.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { BarstockViewer } from './BarstockViewer';
import type { Setlist } from '@/types/setlist';
import { TOOLBAR_BUTTON, SETLIST_NAV_BUTTON, KEY_CHIP_BUTTON } from '@/utils/viewerToolbarLogic';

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
const inRow = (label: string) =>
  Array.from(toolbar().querySelectorAll('button')).find(
    b => b.getAttribute('aria-label') === label && !b.closest('[data-overflow-menu]'),
  );
const openMenu = () => {
  fireEvent.click(screen.getByLabelText('More options'));
  return within(screen.getByLabelText('More options').closest('[data-overflow-menu]') as HTMLElement);
};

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
    expect(inRow('Close (Esc)')).toBeTruthy();
    expect(inRow('Send feedback')).toBeUndefined();
    const menu = openMenu();
    expect(menu.getByLabelText('Print')).toBeTruthy();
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

// #737: the key chip (Chart Options) moved from beside the title into the
// controls row, as the same round button the PDF pill carries.
describe('the key chip is a round button in the controls row (#737)', () => {
  const chip = () => screen.getByRole('button', { name: 'Chart Options' });
  const controlsRow = () => toolbar().lastElementChild as HTMLElement;
  const rowLabels = () =>
    Array.from(controlsRow().querySelectorAll('button'))
      .filter(b => !b.closest('[data-overflow-menu] > div'))
      .map(b => b.getAttribute('aria-label'));

  it.each([390, 820, 1192, 1440])('at %ipx it sits in the controls row, never beside the title or in ⋯', (w) => {
    setWidth(w);
    renderChart({ setlistNav: { currentIndex: 0, totalSongs: 2, onPrevSong: vi.fn(), onNextSong: vi.fn() } });
    expect(screen.getAllByRole('button', { name: 'Chart Options' })).toHaveLength(1);
    expect(controlsRow().contains(chip())).toBe(true);
    expect(chip().closest('[data-overflow-menu]')).toBeNull();
    const titleGroup = screen.getByRole('heading', { name: 'All of Me' }).parentElement as HTMLElement;
    expect(titleGroup.contains(chip())).toBe(false);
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

  it('the phone row drops the n/N counter and the chip tightens below sm (#737 final review)', () => {
    setWidth(390);
    renderChart({ setlistNav: { currentIndex: 0, totalSongs: 3, onPrevSong: vi.fn(), onNextSong: vi.fn() } });
    const counter = screen.getByText('1/3');
    expect(counter.className).toContain('hidden');
    expect(counter.className).toContain('sm:inline');
    const label = chip().querySelector('span') as HTMLElement;
    expect(label.className).toContain('px-2');
    expect(label.className).toContain('sm:px-3');
    const titleGroup = screen.getByRole('heading', { name: 'All of Me' }).parentElement as HTMLElement;
    expect(titleGroup.className).toContain('gap-2');
    expect(titleGroup.className).toContain('sm:gap-3');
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
  it('every visible row button (metronome, print, add to setlist, close) is a TOOLBAR_BUTTON-sized target', () => {
    setWidth(1440);
    renderChart();
    const labels = ['Metronome', 'Print', 'Add to Setlist', 'Close (Esc)'];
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

  it('the Barstock toolbar controls row uses gap-2, not the old cramped gap-1', () => {
    setWidth(1440);
    renderChart();
    const controlsRow = toolbar().lastElementChild as HTMLElement;
    expect(controlsRow.className).toContain('gap-2');
    expect(controlsRow.className).not.toMatch(/(^|\s)gap-1(\s|$)/);
  });

  // The setlist-paging arrows join every other header button at the new
  // 56px `sm:` size, but stay compact below the `sm` breakpoint so a phone
  // with setlist paging doesn't push the key badge under ⋯.
  // jsdom/happy-dom doesn't evaluate the `sm:` media query, so this checks
  // the class string itself rather than a computed size.
  it('the setlist Previous/Next song buttons carry SETLIST_NAV_BUTTON (compact by default, TOOLBAR_BUTTON-sized from `sm` up)', () => {
    setWidth(1440);
    renderChart({
      setlistNav: { currentIndex: 0, totalSongs: 2, onPrevSong: vi.fn(), onNextSong: vi.fn() },
    });
    for (const label of ['Previous song', 'Next song']) {
      const button = inRow(label);
      expect(button, label).toBeTruthy();
      expect(button!.className, label).toBe(SETLIST_NAV_BUTTON);
      expect(button!.className, label).not.toBe(TOOLBAR_BUTTON);
      expect(button!.className, label).toContain('sm:w-14');
      expect(button!.className, label).toContain('sm:h-14');
    }
  });
});

// #825: a follower who Minimized the follower view and opened their own
// chart gets Return in the row, in the Groove Sync slot before Share.
describe('Return to a minimized session in the paged viewer (#825)', () => {
  const follow = (patch: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) => ({
    isFollowing: true, showFollowerView: false, leaderName: 'Nico', onReturnToFollower: vi.fn(), ...patch,
  });
  const rowLabels = () =>
    Array.from((toolbar().lastElementChild as HTMLElement).querySelectorAll('button'))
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

  // Every earlier case still fits with Return added: the row is decided by
  // barstockToolbarLayout, whose sweep with Return present is pinned in
  // viewerToolbarLogic.test.ts. Here: what each width renders.
  it.each([1440, 1192, 820])('at %ipx Return is in the row and the three row buttons stay inline', (w) => {
    setWidth(w);
    renderChart(follow());
    expect(inRow("Return to Nico's session")).toBeTruthy();
    for (const label of ['Metronome', 'Print', 'Add to Setlist']) expect(inRow(label), label).toBeTruthy();
  });

  it('phone (390) with setlist paging: Return folds into ⋯ as "Return to session", and that row returns', () => {
    setWidth(390);
    groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
    const props = follow({ setlistNav: { currentIndex: 0, totalSongs: 2, onPrevSong: vi.fn(), onNextSong: vi.fn() } });
    renderChart(props);
    expect(inRow("Return to Nico's session")).toBeUndefined();
    const menu = openMenu();
    fireEvent.click(menu.getByRole('button', { name: 'Return to session' }));
    expect(props.onReturnToFollower).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
  });
});
