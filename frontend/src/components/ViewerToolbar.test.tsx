// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createRef, useState } from 'react';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { PiHeadphonesFill } from 'react-icons/pi';
import { ViewerToolbar, type ViewerToolbarProps } from './ViewerToolbar';
import { ViewerSharePanel } from './ViewerSharePanel';
import type { SharePanelAnchor } from '@/utils/viewerToolbarLogic';
import {
  VIEWER_MENU_SURFACE,
  VIEWER_PILL_BORDER,
  VIEWER_PILL_SURFACE,
  type ViewerChromeLayout,
  type ViewerToolbarItem,
} from '@/utils/viewerToolbarLogic';

const layoutOf = (inline: ViewerToolbarItem[], overflow: ViewerToolbarItem[] = [], count = false): ViewerChromeLayout => ({
  inline: new Set(inline),
  overflow,
  count,
});

function baseProps(over: Partial<ViewerToolbarProps> = {}): ViewerToolbarProps {
  return {
    testIdPrefix: 'barstock',
    visible: true,
    onInteract: vi.fn(),
    layer: 'z-30',
    layout: layoutOf(['metronome', 'print']),
    count: null,
    songNav: null,
    keyChip: null,
    returnToSession: null,
    share: null,
    metronome: { onPress: vi.fn(), sessionActive: false, iconTone: 'text-ink-strong' },
    print: { onPress: vi.fn(), disabled: false, busy: false },
    addToSetlist: null,
    menu: { open: false, onToggle: vi.fn(), onClose: vi.fn(), triggerRef: createRef(), panelRef: createRef() },
    menuItems: {},
    tail: { fullscreen: null, download: null, editDetails: null, editSongs: null, removeBook: null, feedback: null, delete: null },
    onClose: vi.fn(),
    ...over,
  };
}

/** The menu's open state lives with the caller; this harness holds it. */
function Harness(props: ViewerToolbarProps & { onMenuClose?: () => void }) {
  const [open, setOpen] = useState(props.menu.open);
  return (
    <ViewerToolbar
      {...props}
      menu={{
        ...props.menu,
        open,
        onToggle: () => setOpen(o => !o),
        onClose: () => {
          props.onMenuClose?.();
          setOpen(false);
        },
      }}
    />
  );
}

const pill = () => screen.getByTestId('barstock-toolbar-pill');
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'More options' }));

describe('ViewerToolbar', () => {
  it('is one toolbar element, with Close outside the pill', () => {
    render(<Harness {...baseProps()} />);
    expect(document.querySelectorAll('[data-viewer-toolbar]')).toHaveLength(1);
    expect(screen.getByTestId('barstock-toolbar').hasAttribute('data-viewer-toolbar')).toBe(true);
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.hasAttribute('data-viewer-close')).toBe(true);
    expect(close.className).toContain('bg-accent-press');
    expect(pill().contains(close)).toBe(false);
  });

  it('draws the pill in PR 1 ink, with no blur', () => {
    render(<Harness {...baseProps()} />);
    const cls = pill().className;
    expect(cls).toContain('viewer-pill-ink');
    expect(cls).toContain(VIEWER_PILL_SURFACE);
    expect(cls).toContain(VIEWER_PILL_BORDER);
    expect(cls).not.toContain('backdrop-blur');
  });

  it('a pointerdown or a click in the pill extends the linger; neither on Close does', () => {
    const onInteract = vi.fn();
    const onClose = vi.fn();
    render(<Harness {...baseProps({ onInteract, onClose })} />);
    const close = screen.getByRole('button', { name: 'Close' });
    fireEvent.pointerDown(close);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onInteract).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Metronome' }));
    expect(onInteract).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(onInteract).toHaveBeenCalledTimes(2);
  });

  it('a folded control keeps its name and its handler', () => {
    const onPress = vi.fn();
    const print = { onPress, disabled: false, busy: false };
    const { unmount } = render(<Harness {...baseProps({ print, layout: layoutOf(['metronome', 'print']) })} />);
    fireEvent.click(within(pill()).getByRole('button', { name: 'Print' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    unmount();

    const onMenuClose = vi.fn();
    render(<Harness {...baseProps({ print, layout: layoutOf(['metronome'], ['print']) })} onMenuClose={onMenuClose} />);
    expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(onPress).toHaveBeenCalledTimes(2);
    expect(onMenuClose).toHaveBeenCalledTimes(1);
  });

  describe('in a setlist', () => {
    const inSetlist = (count: boolean, songNav = { onPrev: vi.fn(), onNext: vi.fn() }) =>
      baseProps({
        count: { n: 3, of: 12 },
        songNav,
        layout: layoutOf(['metronome', 'print'], [], count),
        menu: { ...baseProps().menu, header: <div>Auto-converted</div> },
      });

    it('reads "Song 3 of 12" at every width, shows "3/12" only when the layout draws the count', () => {
      const { unmount } = render(<Harness {...inSetlist(true)} />);
      expect(screen.getByText('Song 3 of 12').className).toContain('sr-only');
      expect(screen.getByText('3/12').getAttribute('aria-hidden')).toBe('true');
      expect(screen.getByTestId('barstock-toolbar-count')).toBe(screen.getByText('3/12'));
      unmount();
      render(<Harness {...inSetlist(false)} />);
      expect(screen.getByText('Song 3 of 12').className).toContain('sr-only');
      expect(screen.queryByText('3/12')).toBeNull();
      expect(screen.queryByTestId('barstock-toolbar-count')).toBeNull();
    });

    it('draws the count on the pill\'s own surface, in the pill\'s ember ink, whatever the ground', () => {
      render(<Harness {...inSetlist(true)} />);
      const cls = screen.getByTestId('barstock-toolbar-count').className;
      expect(cls).toContain('viewer-pill-ink');
      expect(cls).toContain(VIEWER_PILL_SURFACE);
      expect(cls).toContain(VIEWER_PILL_BORDER);
      expect(cls).toContain('rounded-full');
      expect(cls).not.toContain('backdrop-blur');
      // No ground-chosen ink any more.
      expect(cls).not.toMatch(/viewer-floating-ink/);
      expect(cls).not.toContain('viewer-floating-halo');
      // The key chip's type: 19px bold, so it is large text (3:1) on the tint.
      expect(cls).toContain('font-bold');
      expect(cls).toContain('text-[19px]');
      // The pill's height: a 56px box, 4px padding and a 2px border each side.
      expect(cls).toContain('box-content');
      expect(cls).toContain('h-14');
      expect(cls).toContain('py-1');
    });

    it('⋯ leads with Previous song then Next song; each acts and closes the menu', () => {
      const songNav = { onPrev: vi.fn(), onNext: vi.fn() };
      const onMenuClose = vi.fn();
      const props = inSetlist(true, songNav);
      render(<Harness {...props} onMenuClose={onMenuClose} />);
      openMenu();
      const panel = props.menu.panelRef as React.RefObject<HTMLDivElement>;
      const rows = within(panel.current!).getAllByRole('button');
      expect(rows.map(r => r.getAttribute('aria-label')).slice(0, 2)).toEqual(['Previous song', 'Next song']);
      expect(panel.current!.firstElementChild!.textContent).toBe('Auto-converted');
      fireEvent.click(screen.getByRole('button', { name: 'Previous song' }));
      expect(songNav.onPrev).toHaveBeenCalledTimes(1);
      expect(onMenuClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: 'Next song' })).toBeNull();
      openMenu();
      fireEvent.click(screen.getByRole('button', { name: 'Next song' }));
      expect(songNav.onNext).toHaveBeenCalledTimes(1);
      expect(onMenuClose).toHaveBeenCalledTimes(2);
    });
  });

  it('outside a setlist there is no count and no song paging', () => {
    render(<Harness {...baseProps()} />);
    openMenu();
    expect(screen.queryByText(/Song \d+ of/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Previous song' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next song' })).toBeNull();
  });

  it('puts menu.header first in a near-opaque panel', () => {
    const panelRef = createRef<HTMLDivElement>();
    const header = <div data-testid="hdr">Auto-converted</div>;
    render(<Harness {...baseProps({ menu: { ...baseProps().menu, panelRef, header } })} />);
    openMenu();
    expect(panelRef.current!.firstElementChild).toBe(screen.getByTestId('hdr'));
    expect(panelRef.current!.className).toContain(VIEWER_MENU_SURFACE);
  });

  it('names Delete from tail.delete.label, and leaves no orphan divider without feedback', () => {
    const onDelete = vi.fn();
    const panelRef = createRef<HTMLDivElement>();
    const tail = { fullscreen: null, download: null, editDetails: null, editSongs: null, removeBook: null, feedback: null, delete: { label: 'Delete song' as const, onDelete } };
    render(<Harness {...baseProps({ tail, layout: layoutOf(['metronome', 'print'], ['listen']), menu: { ...baseProps().menu, panelRef }, menuItems: { listen: { label: 'Listen', icon: PiHeadphonesFill, onPress: vi.fn() } } })} />);
    openMenu();
    expect(screen.queryByRole('button', { name: 'Send feedback' })).toBeNull();
    // Listen, divider, Delete song.
    expect(panelRef.current!.querySelectorAll('[data-menu-divider]')).toHaveLength(1);
    expect(panelRef.current!.lastElementChild).toBe(screen.getByRole('button', { name: 'Delete song' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete song' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('with only feedback and Delete in the tail, one divider parts them, and Send feedback acts', () => {
    const panelRef = createRef<HTMLDivElement>();
    const feedback = vi.fn();
    const tail = { fullscreen: null, download: null, editDetails: null, editSongs: null, removeBook: null, feedback, delete: { label: 'Delete chart' as const, onDelete: vi.fn() } };
    render(<Harness {...baseProps({ tail, menu: { ...baseProps().menu, panelRef } })} />);
    openMenu();
    expect(panelRef.current!.querySelectorAll('[data-menu-divider]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(feedback).toHaveBeenCalledTimes(1);
  });

  it('Edit songs lists directly after Edit details; pressing it closes the menu, then acts', () => {
    const calls: string[] = [];
    const onPress = vi.fn(() => { calls.push('press'); });
    const panelRef = createRef<HTMLDivElement>();
    const tail = {
      fullscreen: null, download: null,
      editDetails: { label: 'Edit details', icon: PiHeadphonesFill, onPress: vi.fn() },
      editSongs: { label: 'Edit songs', icon: PiHeadphonesFill, onPress },
      removeBook: null,
      feedback: vi.fn(), delete: null,
    };
    render(<Harness {...baseProps({ tail, menu: { ...baseProps().menu, panelRef } })} onMenuClose={() => { calls.push('close'); }} />);
    openMenu();
    const names = within(panelRef.current!).getAllByRole('button').map(r => r.getAttribute('aria-label'));
    expect(names).toEqual(['Edit details', 'Edit songs', 'Send feedback']);
    fireEvent.click(screen.getByRole('button', { name: 'Edit songs' }));
    expect(calls).toEqual(['close', 'press']);
    expect(screen.queryByRole('button', { name: 'Edit songs' })).toBeNull();
  });

  it('with tail.editSongs null there is no Edit songs row', () => {
    render(<Harness {...baseProps({ tail: { fullscreen: null, download: null, editDetails: null, editSongs: null, removeBook: null, feedback: vi.fn(), delete: null } })} />);
    openMenu();
    expect(screen.queryByRole('button', { name: 'Edit songs' })).toBeNull();
  });

  it('a menu-only render row gets the row class and a close callback', () => {
    const onOpen = vi.fn();
    const onMenuClose = vi.fn();
    const bandNote = (rowClass: string, closeMenu: () => void) => (
      <button className={rowClass} onClick={() => { closeMenu(); onOpen(); }}>Band note</button>
    );
    render(<Harness {...baseProps({ layout: layoutOf(['metronome', 'print'], ['bandNote']), menuItems: { bandNote } })} onMenuClose={onMenuClose} />);
    openMenu();
    const row = screen.getByRole('button', { name: 'Band note' });
    expect(row.className).toContain('w-full');
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onMenuClose).toHaveBeenCalledTimes(1);
  });

  it('names exactly one element "Chart Options" when the key chip is set', () => {
    const keyChip = { chip: { letter: 'B', accidental: 'flat' as const, minor: false, label: 'B♭' }, tooltip: 'Change key', onOpen: vi.fn() };
    render(<Harness {...baseProps({ keyChip })} />);
    openMenu();
    expect(screen.getAllByRole('button', { name: 'Chart Options' })).toHaveLength(1);
  });

  const sharePanel = (anchor: SharePanelAnchor) => (
    <ViewerSharePanel anchor={anchor} isLeading={false} leadingGroupName={null} followers={[]} groups={[{ id: 'g1', name: 'Band' }]} onShare={vi.fn()} onStop={vi.fn()} />
  );

  it('hangs the share panel off ⋯ when Share has folded into it', () => {
    const share = {
      open: true, onToggle: vi.fn(), onOpenFromMenu: vi.fn(), isLeading: false, leadingGroupName: null,
      panel: sharePanel,
    };
    const { unmount } = render(<Harness {...baseProps({ share, layout: layoutOf(['share', 'metronome', 'print']) })} />);
    const trigger = within(pill()).getByRole('button', { name: 'Share with band' });
    expect(trigger.closest('[data-share-menu]')!.querySelector('[data-share-panel]')).not.toBeNull();
    expect(document.querySelector('[data-overflow-menu] [data-share-panel]')).toBeNull();
    unmount();
    render(<Harness {...baseProps({ share, layout: layoutOf(['metronome', 'print'], ['share']) })} />);
    expect(within(pill()).queryByRole('button', { name: 'Share with band' })).toBeNull();
    expect(document.querySelector('[data-overflow-menu] [data-share-panel]')).not.toBeNull();
  });

  // Share is the pill's first button: on a phone a right-anchored panel would
  // hang off the screen's left edge, so there it opens from Share's left edge.
  // ⋯ is the pill's right end, so off ⋯ the panel keeps its right anchor.
  it('opens the share panel from Share\'s left edge below 640px when Share is in the pill, and off ⋯ from the right', () => {
    const share = {
      open: true, onToggle: vi.fn(), onOpenFromMenu: vi.fn(), isLeading: false, leadingGroupName: null,
      panel: sharePanel,
    };
    const { unmount } = render(<Harness {...baseProps({ share, layout: layoutOf(['share', 'metronome', 'print']) })} />);
    const inPill = document.querySelector('[data-share-panel]')!.className.split(/\s+/);
    expect(inPill).toEqual(expect.arrayContaining(['absolute', 'top-full', 'left-0', 'sm:left-auto', 'sm:right-0']));
    expect(inPill).not.toContain('right-0');
    unmount();
    render(<Harness {...baseProps({ share, layout: layoutOf(['metronome', 'print'], ['share']) })} />);
    const offMenu = document.querySelector('[data-overflow-menu] [data-share-panel]')!.className.split(/\s+/);
    expect(offMenu).toEqual(expect.arrayContaining(['absolute', 'top-full', 'right-0']));
    expect(offMenu.filter((c) => /left/.test(c))).toEqual([]);
  });

  it('hangs no share panel off ⋯ when the layout has Share in neither the pill nor ⋯', () => {
    const share = {
      open: true, onToggle: vi.fn(), onOpenFromMenu: vi.fn(), isLeading: false, leadingGroupName: null,
      panel: sharePanel,
    };
    render(<Harness {...baseProps({ share, layout: layoutOf(['metronome', 'print']) })} />);
    expect(document.querySelector('[data-share-panel]')).toBeNull();
  });
});

describe('ViewerSharePanel', () => {
  it('lists the groups and shares to the one tapped', () => {
    const onShare = vi.fn();
    render(<ViewerSharePanel anchor="menu" isLeading={false} leadingGroupName={null} followers={[]} groups={[{ id: 'g1', name: 'Nico Solo' }]} onShare={onShare} onStop={vi.fn()} />);
    expect(screen.queryByText('Share with Band')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Nico Solo' }));
    expect(onShare).toHaveBeenCalledWith('g1');
  });

  it('while leading, names the band and the followers, and stops', () => {
    const onStop = vi.fn();
    const { container } = render(<ViewerSharePanel anchor="menu" isLeading leadingGroupName="Nico Solo" followers={['Bill', 'Dee']} groups={[]} onShare={vi.fn()} onStop={onStop} />);
    const root = container.firstElementChild!;
    expect(root.hasAttribute('data-share-panel')).toBe(true);
    expect(root.hasAttribute('data-share-menu')).toBe(true);
    expect(root.className).toContain(`viewer-floating-ink ${VIEWER_MENU_SURFACE}`);
    expect(screen.queryByText('Sharing with Nico Solo')).not.toBeNull();
    expect(screen.queryByText('2 following')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop Sharing' }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});

describe('ViewerToolbar: the tempo beside the Metronome icon', () => {
  const live = (over: Partial<ViewerToolbarProps['metronome']> = {}) => ({
    onPress: vi.fn(), sessionActive: true, iconTone: 'text-ink-strong', bpm: 132, onOpenOptions: vi.fn(), ...over,
  });

  it('with a session live, the pill shows the tempo; it opens the panel and the icon still plays and pauses', () => {
    const metronome = live();
    render(<Harness {...baseProps({ metronome })} />);
    const tempo = within(pill()).getByRole('button', { name: 'Metronome options' });
    expect(tempo.textContent).toBe('132');
    expect(tempo.className).toContain('text-ink-strong');
    expect(tempo.className).toContain('font-bold');
    expect(tempo.className).toContain('tabular-nums');
    // The icon comes first, the number right after it.
    const names = within(pill()).getAllByRole('button').map(b => b.getAttribute('aria-label'));
    expect(names.indexOf('Metronome options')).toBe(names.indexOf('Metronome') + 1);

    fireEvent.click(tempo);
    expect(metronome.onOpenOptions).toHaveBeenCalledTimes(1);
    expect(metronome.onPress).not.toHaveBeenCalled();

    fireEvent.click(within(pill()).getByRole('button', { name: 'Metronome' }));
    expect(metronome.onPress).toHaveBeenCalledTimes(1);
    expect(metronome.onOpenOptions).toHaveBeenCalledTimes(1);
  });

  it('with no session there is no tempo button anywhere', () => {
    render(<Harness {...baseProps({ metronome: live({ sessionActive: false }) })} />);
    openMenu();
    expect(screen.queryByRole('button', { name: 'Metronome options' })).toBeNull();
  });

  it('a live session with no tempo or no opener draws no tempo button', () => {
    const { unmount } = render(<Harness {...baseProps({ metronome: live({ bpm: undefined }) })} />);
    expect(screen.queryByRole('button', { name: 'Metronome options' })).toBeNull();
    unmount();
    render(<Harness {...baseProps({ metronome: live({ onOpenOptions: undefined }) })} />);
    expect(screen.queryByRole('button', { name: 'Metronome options' })).toBeNull();
  });

  it('with Metronome folded into ⋯ the pill has no tempo; the menu has Metronome, then Metronome options, which opens the panel', () => {
    const metronome = live();
    const panelRef = createRef<HTMLDivElement>();
    const onMenuClose = vi.fn();
    render(
      <Harness
        {...baseProps({ metronome, layout: layoutOf(['print'], ['metronome']), menu: { ...baseProps().menu, panelRef } })}
        onMenuClose={onMenuClose}
      />,
    );
    expect(within(pill()).queryByRole('button', { name: 'Metronome options' })).toBeNull();
    openMenu();
    const names = within(panelRef.current!).getAllByRole('button').map(b => b.getAttribute('aria-label'));
    expect(names).toEqual(['Metronome', 'Metronome options']);
    fireEvent.click(within(panelRef.current!).getByRole('button', { name: 'Metronome options' }));
    expect(metronome.onOpenOptions).toHaveBeenCalledTimes(1);
    expect(metronome.onPress).not.toHaveBeenCalled();
    expect(onMenuClose).toHaveBeenCalledTimes(1);
  });

  it('with no session the folded Metronome row stands alone', () => {
    const panelRef = createRef<HTMLDivElement>();
    render(<Harness {...baseProps({ metronome: live({ sessionActive: false }), layout: layoutOf(['print'], ['metronome']), menu: { ...baseProps().menu, panelRef } })} />);
    openMenu();
    expect(within(panelRef.current!).getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(['Metronome']);
  });
});
