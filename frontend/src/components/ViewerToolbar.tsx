import { Fragment, type ReactNode, type Ref } from 'react';
import type { IconType } from 'react-icons';
import { GiLadybug } from 'react-icons/gi';
import {
  PiBroadcastFill,
  PiCaretLeftBold,
  PiCaretRightBold,
  PiCaretUpBold,
  PiCornersInBold,
  PiCornersOutBold,
  PiDotsThreeVerticalBold,
  PiExportBold,
  PiListPlusBold,
  PiMetronomeFill,
  PiPrinterFill,
  PiTrashFill,
  PiXBold,
} from 'react-icons/pi';
import { KeyChipButton } from './KeyChipButton';
import { METRONOME_CONTROL_COPY } from './metronomeControlLogic';
import { ReturnToSessionButton } from './ReturnToSessionButton';
import { Tooltip } from './Tooltip';
import type { KeyChipParts } from '@/utils/keyChipLogic';
import {
  KEY_CHIP_BUTTON,
  TOOLBAR_BUTTON,
  TOOLBAR_ICON,
  VIEWER_MENU_SURFACE,
  VIEWER_PILL_BORDER,
  VIEWER_PILL_SURFACE,
  VIEWER_TOOLBAR_PLACE,
  menuRows,
  type SharePanelAnchor,
  type ViewerChromeLayout,
  type ViewerToolbarItem,
  type ViewerToolbarLayer,
} from '@/utils/viewerToolbarLogic';

/** A ⋯ row that is an icon, a label and an action. The label is the row's
 *  text and its accessible name. `busy` disables the row while it works. */
export interface ViewerMenuAction {
  label: string;
  icon: IconType;
  onPress: () => void;
  busy?: boolean;
}

/** A ⋯ row the viewer draws itself (the setlist note's row carries its own
 *  state). It gets the menu's row class and a callback that closes the menu. */
export type ViewerMenuRender = (rowClass: string, closeMenu: () => void) => ReactNode;

/** The menu-only rows each viewer owns. */
export type ViewerMenuItems = { bandNote?: ViewerMenuRender }
  & Partial<Record<'listen' | 'shareLink' | 'chordChart' | 'sheetMusic' | 'versions', ViewerMenuAction>>;

export interface ViewerToolbarProps {
  /** `${prefix}-toolbar`, `${prefix}-toolbar-pill`, `${prefix}-toolbar-count`. */
  testIdPrefix: 'pdf' | 'barstock';
  visible: boolean;
  /** Any touch in the pill (pointerdown and click); never Close, never the count. */
  onInteract: () => void;
  layer: ViewerToolbarLayer;
  layout: ViewerChromeLayout;
  /** The song's position in the setlist the chart was opened from. Null
   *  outside a setlist, paging the catalog included. */
  count: { n: number; of: number } | null;
  /** Previous song / Next song, ⋯ rows; set whenever `count` is (a setlist),
   *  null otherwise. */
  songNav: { onPrev: () => void; onNext: () => void } | null;
  keyChip: { chip: KeyChipParts; tooltip: string; onOpen: () => void } | null;
  returnToSession: { leaderName: string | undefined; onReturn: () => void } | null;
  /** `panel` (a ViewerSharePanel) shows while `open`, off whichever trigger is
   *  on screen; it is told which (`anchor`) so it opens on the right side. */
  share: {
    open: boolean;
    onToggle: () => void;
    onOpenFromMenu: () => void;
    isLeading: boolean;
    leadingGroupName: string | null;
    panel: (anchor: SharePanelAnchor) => ReactNode;
  } | null;
  /** `bpm` and `onOpenOptions` together draw the tempo beside the icon while
   *  a session is live: the number opens the metronome panel, the icon still
   *  plays and pauses (`onPress`). */
  metronome: { onPress: () => void; sessionActive: boolean; iconTone: string; bpm?: number; onOpenOptions?: () => void };
  print: { onPress: () => void; disabled: boolean; busy: boolean };
  addToSetlist: { onOpen: () => void; expanded: boolean } | null;
  menu: {
    open: boolean;
    onToggle: () => void;
    onClose: () => void;
    triggerRef: Ref<HTMLButtonElement>;
    panelRef: Ref<HTMLDivElement>;
    header?: ReactNode;
  };
  menuItems: ViewerMenuItems;
  /** #179: the Groove Sync session rows (Stop Sharing, Leave session, Follow), first in ⋯. */
  sessionRows?: readonly (ViewerMenuAction & { tone?: string })[];
  tail: {
    fullscreen: { active: boolean; onToggle: () => void } | null;
    download: ViewerMenuAction | null;
    editDetails: ViewerMenuAction | null;
    editSongs: ViewerMenuAction | null;
    /** The PDF viewer's "Remove this PDF and its songs"; the row asks before it calls back. */
    removeBook: ViewerMenuAction | null;
    feedback: (() => void) | null;
    delete: { label: 'Delete chart' | 'Delete song'; onDelete: () => void } | null;
  };
  /** The viewer's whole Close handler (it calls closeTapAction itself). */
  onClose: () => void;
  /** Portaled surfaces (AddToSetlistModal, SetlistNotePanel), rendered inside the pill. */
  children?: ReactNode;
}

const MENU_ROW = 'w-full flex items-center gap-3 px-3 py-2.5 text-ink-strong hover:bg-black/20 transition-colors text-left';
/** A row in another ink (live, danger) swaps the row's own, so the two never compete. */
const menuRowClass = (tone?: string) => (tone ? MENU_ROW.replace('text-ink-strong', tone) : MENU_ROW);

/** One control, drawn by the row renderer or the menu renderer from the same
 *  fields, so folding it into ⋯ cannot rename or re-wire it. */
interface Control {
  /** The accessible name, in the row and in ⋯. */
  label: string;
  /** The row's tooltip and the ⋯ row's text. */
  text: string;
  Icon: IconType;
  iconTone?: string;
  onPress: () => void;
  /** Share opens its panel from ⋯ through its own handler. */
  onMenuPress?: () => void;
  disabled?: boolean;
  busy?: boolean;
  popup?: 'menu' | 'dialog';
  /** Row only: the open state of what it opens. */
  expanded?: boolean;
  rowTone?: string;
  menuTone?: string;
}

function PillButton({ c }: { c: Control }) {
  return (
    <Tooltip label={c.text}>
      <button
        onClick={c.onPress}
        disabled={c.disabled}
        aria-busy={c.busy || undefined}
        className={`${TOOLBAR_BUTTON} ${c.rowTone ?? ''} disabled:opacity-50`}
        aria-label={c.label}
        aria-haspopup={c.popup}
        aria-expanded={c.expanded}
      >
        <c.Icon className={`${TOOLBAR_ICON} ${c.iconTone ?? ''}`} />
      </button>
    </Tooltip>
  );
}

function MenuButton({ c, closeMenu }: { c: Control; closeMenu: () => void }) {
  return (
    <button
      onClick={() => {
        closeMenu();
        (c.onMenuPress ?? c.onPress)();
      }}
      disabled={c.disabled}
      aria-busy={c.busy || undefined}
      className={`${menuRowClass(c.menuTone)} disabled:opacity-50`}
      aria-label={c.label}
      aria-haspopup={c.popup}
    >
      <c.Icon className={c.iconTone} />
      <span className="text-sm">{c.text}</span>
    </button>
  );
}

/** The tempo number beside the Metronome icon, in the key chip's type. Its
 *  accessible name is the floating control's caret's (the same action); the
 *  caret sits outside the pill. */
function TempoButton({ bpm, onOpen }: { bpm: number; onOpen: () => void }) {
  return (
    <Tooltip label={METRONOME_CONTROL_COPY.options}>
      <button
        onClick={onOpen}
        className={`${KEY_CHIP_BUTTON} text-ink-strong font-bold text-[19px] leading-none tabular-nums`}
        aria-label={METRONOME_CONTROL_COPY.options}
      >
        {bpm}
      </button>
    </Tooltip>
  );
}

const actionControl = (a: ViewerMenuAction): Control => ({
  label: a.label, text: a.label, Icon: a.icon, onPress: a.onPress, disabled: a.busy, busy: a.busy,
});

/**
 * The chart viewers' floating toolbar: the position count, the pill and Close,
 * top right over the chart. Which controls sit in the pill and which fold
 * into ⋯ is `layout`'s (viewerChromeLayout); the ⋯ rows' order is
 * `menuRows`'. Ember ink on white at 72%, no blur (viewer-pill-ink, ruled
 * 2026-12-08 round 2): nothing blurred sits in the installed app's top strip
 * (#1142). The drop-downs carry viewer-floating-ink themselves, so their ink
 * stays dark.
 */
export function ViewerToolbar(props: ViewerToolbarProps) {
  const { testIdPrefix, layout, count, songNav, keyChip, returnToSession, share, metronome, print, addToSetlist, menu, menuItems, sessionRows = [], tail } = props;
  // Taken apart up front: the refs lint treats every read of an object that
  // holds a ref as a ref read during render.
  const { open: menuOpen, onToggle: toggleMenu, onClose: closeMenu, triggerRef, panelRef, header: menuHeader } = menu;

  const shareText = share?.isLeading && share.leadingGroupName ? `Sharing with ${share.leadingGroupName}` : 'Share with band';
  const controls: Partial<Record<'share' | 'metronome' | 'print' | 'addToSetlist', Control>> = {
    share: share ? {
      label: share.isLeading ? 'Sharing' : 'Share with band',
      text: shareText,
      Icon: share.isLeading ? PiBroadcastFill : PiExportBold,
      onPress: share.onToggle,
      onMenuPress: share.onOpenFromMenu,
      popup: 'menu',
      expanded: share.open,
      rowTone: share.isLeading ? 'text-live' : 'text-ink-strong',
      menuTone: share.isLeading ? 'text-live' : undefined,
    } : undefined,
    metronome: {
      label: 'Metronome', text: 'Metronome', Icon: PiMetronomeFill, iconTone: metronome.iconTone,
      onPress: metronome.onPress, rowTone: metronome.sessionActive ? 'bg-surface-active' : undefined,
    },
    print: {
      label: 'Print', text: 'Print', Icon: PiPrinterFill, iconTone: 'text-ink-strong',
      onPress: print.onPress, disabled: print.disabled, busy: print.busy,
    },
    addToSetlist: addToSetlist ? {
      label: 'Add to Setlist', text: 'Add to Setlist', Icon: PiListPlusBold, iconTone: 'text-ink-strong',
      onPress: addToSetlist.onOpen, popup: 'dialog', expanded: addToSetlist.expanded,
    } : undefined,
  };

  // The tempo shows while a session is live, in the pill beside the icon or,
  // when Metronome folds into ⋯, as a row after it.
  const tempoOpen = metronome.sessionActive && metronome.bpm != null ? metronome.onOpenOptions : undefined;

  const has = (item: ViewerToolbarItem): boolean =>
    item === 'returnToSession' ? returnToSession != null
      : item === 'share' || item === 'metronome' || item === 'print' || item === 'addToSetlist' ? controls[item] != null
        : menuItems[item] != null;
  const inPill = (item: ViewerToolbarItem) => layout.inline.has(item) && has(item);
  const shareInPill = inPill('share');

  const renderMenuItem = (item: ViewerToolbarItem): ReactNode => {
    if (item === 'returnToSession') {
      return returnToSession && (
        <ReturnToSessionButton
          variant="menu"
          className={MENU_ROW}
          leaderName={returnToSession.leaderName}
          onReturn={() => {
            closeMenu();
            returnToSession.onReturn();
          }}
        />
      );
    }
    if (item === 'share' || item === 'metronome' || item === 'print' || item === 'addToSetlist') {
      const c = controls[item];
      return c && (
        <>
          <MenuButton c={c} closeMenu={closeMenu} />
          {item === 'metronome' && tempoOpen && (
            <MenuButton
              closeMenu={closeMenu}
              c={{ label: METRONOME_CONTROL_COPY.options, text: METRONOME_CONTROL_COPY.options, Icon: PiCaretUpBold, onPress: tempoOpen }}
            />
          )}
        </>
      );
    }
    if (item === 'bandNote') return menuItems.bandNote?.(MENU_ROW, closeMenu);
    const action = menuItems[item];
    return action && <MenuButton c={actionControl(action)} closeMenu={closeMenu} />;
  };

  const fullscreen = tail.fullscreen != null && !!document.fullscreenEnabled;
  const rows = menuRows({
    overflow: layout.overflow.filter(has),
    inSetlist: songNav != null,
    fullscreen,
    download: tail.download != null,
    editDetails: tail.editDetails != null,
    editSongs: tail.editSongs != null,
    removeBook: tail.removeBook != null,
    feedback: tail.feedback != null,
    delete: tail.delete != null,
  });
  const renderRow = (row: (typeof rows)[number], i: number): ReactNode => {
    switch (row) {
      case 'divider': return <div key={`divider-${i}`} data-menu-divider className="border-t border-line" />;
      case 'prevSong':
        return songNav && <MenuButton key={row} closeMenu={closeMenu} c={{ label: 'Previous song', text: 'Previous song', Icon: PiCaretLeftBold, onPress: songNav.onPrev }} />;
      case 'nextSong':
        return songNav && <MenuButton key={row} closeMenu={closeMenu} c={{ label: 'Next song', text: 'Next song', Icon: PiCaretRightBold, onPress: songNav.onNext }} />;
      case 'fullscreen': {
        const f = tail.fullscreen;
        if (!f) return null;
        const text = f.active ? 'Exit Fullscreen' : 'Fullscreen';
        return <MenuButton key={row} closeMenu={closeMenu} c={{ label: text, text, Icon: f.active ? PiCornersInBold : PiCornersOutBold, onPress: f.onToggle }} />;
      }
      case 'download':
        return tail.download && <MenuButton key={row} closeMenu={closeMenu} c={actionControl(tail.download)} />;
      case 'editDetails':
        return tail.editDetails && <MenuButton key={row} closeMenu={closeMenu} c={actionControl(tail.editDetails)} />;
      case 'editSongs':
        return tail.editSongs && <MenuButton key={row} closeMenu={closeMenu} c={actionControl(tail.editSongs)} />;
      case 'removeBook':
        return tail.removeBook && <MenuButton key={row} closeMenu={closeMenu} c={{ ...actionControl(tail.removeBook), menuTone: 'text-danger' }} />;
      case 'feedback':
        return tail.feedback && <MenuButton key={row} closeMenu={closeMenu} c={{ label: 'Send feedback', text: 'Send feedback', Icon: GiLadybug, onPress: tail.feedback }} />;
      case 'delete':
        return tail.delete && (
          <MenuButton key={row} closeMenu={closeMenu} c={{ label: tail.delete.label, text: tail.delete.label, Icon: PiTrashFill, onPress: tail.delete.onDelete, menuTone: 'text-danger' }} />
        );
      default:
        return <Fragment key={row}>{renderMenuItem(row)}</Fragment>;
    }
  };

  const sharePanel = (anchor: SharePanelAnchor) => (share?.open ? share.panel(anchor) : null);

  return (
    <div
      data-testid={`${testIdPrefix}-toolbar`}
      data-viewer-toolbar
      className={`absolute flex items-center gap-2.5 transition-opacity duration-300 print:hidden ${props.layer} ${
        props.visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
      style={VIEWER_TOOLBAR_PLACE}
    >
      {/* The setlist position, drawn only where the layout has room for it;
          the hidden line reads at every width. It is the pill's own surface,
          border and ember ink, at the pill's height (a 56px box, p-1, a 2px
          border), so the two read as a pair and its ink never depends on the
          ground under it: at 820×1180 the sheet's top edge runs through it.
          The key chip's type (19px bold) makes it large text, which ember on
          white at 72% clears over the studio ground too (3:1). */}
      {count && layout.count && (
        <span
          data-testid={`${testIdPrefix}-toolbar-count`}
          aria-hidden="true"
          className={`box-content h-14 py-1 px-3 flex items-center rounded-full viewer-pill-ink ${VIEWER_PILL_SURFACE} ${VIEWER_PILL_BORDER} text-ink-strong font-bold text-[19px] leading-none tabular-nums pointer-events-none select-none`}
        >
          {`${count.n}/${count.of}`}
        </span>
      )}
      {count && <span className="sr-only">{`Song ${count.n} of ${count.of}`}</span>}

      {/* Any touch inside the pill (menus inside it included) extends the
          linger; Close, deliberately, does not. */}
      <div
        data-testid={`${testIdPrefix}-toolbar-pill`}
        className={`flex items-center gap-1.5 viewer-pill-ink ${VIEWER_PILL_SURFACE} rounded-full p-1 ${VIEWER_PILL_BORDER}`}
        onPointerDown={props.onInteract}
        onClick={props.onInteract}
      >
        {/* #825: Return to a minimized Groove Sync session, before Share. */}
        {returnToSession && inPill('returnToSession') && (
          <ReturnToSessionButton variant="toolbar" leaderName={returnToSession.leaderName} onReturn={returnToSession.onReturn} />
        )}

        {/* #309: click-latched; tagged data-share-menu so an outside tap closes it. */}
        {controls.share && shareInPill && (
          <div className="relative" data-share-menu>
            <PillButton c={controls.share} />
            {sharePanel('share')}
          </div>
        )}

        {/* The key chip: the one opener of Chart Options, never folded. */}
        {keyChip && <KeyChipButton chip={keyChip.chip} tooltip={keyChip.tooltip} onClick={keyChip.onOpen} />}

        {controls.metronome && inPill('metronome') && <PillButton c={controls.metronome} />}
        {inPill('metronome') && tempoOpen && metronome.bpm != null && <TempoButton bpm={metronome.bpm} onOpen={tempoOpen} />}
        {controls.print && inPill('print') && <PillButton c={controls.print} />}
        {controls.addToSetlist && inPill('addToSetlist') && <PillButton c={controls.addToSetlist} />}

        {props.children}

        {/* ⋯, always present. Click-latched, see the viewer's data-overflow-menu
            effect. z-[60] on the panel orders it only inside the toolbar's own
            stacking context (the wrapper's `layer`), over the rest of the
            toolbar. Against the viewer's other chrome the whole toolbar
            stacks at `layer`: in BarStock (z-30) the metronome's floating
            control (fixed z-50) paints over the panel where they meet; at
            z-[70] (the PDF viewer's layer) the panel is above it. Near-opaque
            (VIEWER_MENU_SURFACE, ruled 2026-10-30), so no blur. */}
        <div className="relative" data-overflow-menu>
          <Tooltip label="More options">
            <button
              ref={triggerRef}
              onClick={toggleMenu}
              className={TOOLBAR_BUTTON}
              aria-label="More options"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <PiDotsThreeVerticalBold className={`text-ink-strong ${TOOLBAR_ICON}`} />
            </button>
          </Tooltip>
          {layout.overflow.includes('share') && sharePanel('menu')}
          {menuOpen && (
            <div
              ref={panelRef}
              className={`absolute top-full right-0 mt-1 z-[60] viewer-floating-ink ${VIEWER_MENU_SURFACE} border-2 border-line-strong rounded-none shadow-xl min-w-[220px] max-h-[75vh] overflow-y-auto`}
            >
              {menuHeader}
              {sessionRows.map((a, i) => (
                <MenuButton key={`session-${i}`} closeMenu={closeMenu} c={{ ...actionControl(a), menuTone: a.tone }} />
              ))}
              {sessionRows.length > 0 && rows.length > 0 && <div data-menu-divider className="border-t border-line" />}
              {rows.map(renderRow)}
            </div>
          )}
        </div>
      </div>

      <Tooltip label="Close">
        <button
          data-viewer-close
          onClick={props.onClose}
          className="w-14 h-14 flex items-center justify-center bg-accent-press hover:bg-accent-strong rounded-full text-on-accent shadow-lg transition-colors"
          aria-label="Close"
        >
          <PiXBold className={TOOLBAR_ICON} />
        </button>
      </Tooltip>
    </div>
  );
}
