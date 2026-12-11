/**
 * The chart viewer's floating toolbar: which buttons sit in the row and which
 * fold into the "More" (⋯) menu.
 *
 * The row is fixed (ruled 2026-11-02): there are no per-user placement
 * preferences and no zoom buttons. A fixed priority order decides, from the
 * window width alone, how many buttons fit; the rest go into ⋯. Some
 * controls live only in ⋯ (the setlist note, chord chart, sheet music,
 * Listen, Share link, feedback, delete).
 *
 * Pure: both viewers read their layout from this file.
 */

/**
 * One toolbar icon button. 56px squares with 28px glyphs: people on older
 * iPads were missing the individual icons, so the tap target is ~30% wider
 * than the old 44px/22px pair (2026-09-02, PDF viewer). Shared by the PDF
 * pill and the Barstock header row (#638) — the two viewers use the same UX
 * patterns by project convention. Buttons append their own state classes
 * (active tint, live colour) after this string.
 */
export const TOOLBAR_BUTTON = 'w-14 h-14 flex items-center justify-center hover:bg-surface-active rounded-full transition-colors';
export const TOOLBAR_ICON = 'text-[28px]';
/** The key chip's button (`KeyChipButton`, the Chart Options opener): the
 *  same 56px height as `TOOLBAR_BUTTON`, but at least 56px wide rather than
 *  square, so a minor key with an accidental fits. One string for both
 *  viewers (#737). */
export const KEY_CHIP_BUTTON = 'h-14 min-w-14 px-1 flex items-center justify-center hover:bg-surface-active rounded-full transition-colors';

/** The alpha (0-1) of the black wash behind chrome that floats over a chart
 *  (PDF toolbar pill, share menu, ⋯ panel, note panel; Barstock ⋯ and share
 *  panels — see `VIEWER_CHROME_BACKDROP` below, which is built from this
 *  number). Tailwind needs the literal class string, not a template using
 *  this value, so this constant exists purely so the contrast tests can
 *  read the real shipped alpha instead of a copy that can go stale. Kept
 *  here rather than only as a class literal because both the component and
 *  its tests need one source of truth for the number. */
export const VIEWER_CHROME_WASH_ALPHA = 0.25;

/**
 * Backdrop for chrome that floats over the chart (PDF toolbar pill, share
 * menu, ⋯ panel, note panel; Barstock ⋯ and share panels): translucent
 * enough that the music reads through it (docs/decisions.md 2026-09-18).
 * One constant so the opacity is a single number to tune, shared by both
 * viewers. The blurred variant is for surfaces that stand alone over the
 * chart; the flat variant is for the PDF share menu and ⋯ panel, which
 * deliberately carry no blur of their own because they nest inside the
 * already-blurred pill.
 *
 * The ink on top is chosen by the chart beneath, not by the wash:
 * `viewer-floating-ink` (dark, ruled 2026-09-25) over the white PDF sheet,
 * `viewer-floating-ink-light` over the Barstock studio ground. See theme.css.
 *
 * Tailwind needs the literal `bg-black/25` class string — it cannot be
 * built from a template at runtime — so the alpha here must be kept in
 * sync by hand with `VIEWER_CHROME_WASH_ALPHA` above (25 -> 0.25). A unit
 * test in `PDFViewer.chromeBackdrop.test.tsx` asserts the two agree.
 */
export const VIEWER_CHROME_BACKDROP = 'bg-black/25 backdrop-blur-sm';
export const VIEWER_CHROME_BACKDROP_FLAT = 'bg-black/25';

/**
 * The toolbar pill's own surface, ink and border: white at 72% with a 2px
 * ember border and ember ink, no blur. Used by the toolbar pill alone; ruled
 * 2026-12-08 (round 2). There is no `backdrop-blur` on purpose, so nothing
 * blurred sits in the installed app's top strip.
 *
 * Tailwind needs the literal class strings, so `VIEWER_PILL_SURFACE` repeats
 * `VIEWER_PILL_SURFACE_ALPHA` by hand (0.72 -> `[0.72]`); `viewerPillInk.test.ts`
 * asserts the two agree and that neither string blurs. The ink, and the
 * border's colour (`--mf-pill-border`, the ink at 55%, a token so the raw-colour
 * ratchet is not raised), come from the scope `.viewer-pill-ink` in theme.css.
 */
export const VIEWER_PILL_SURFACE_ALPHA = 0.72;
export const VIEWER_PILL_SURFACE = 'bg-white/[0.72]';
export const VIEWER_PILL_INK = '#8A3D1E';
export const VIEWER_PILL_BORDER = 'border-2 border-[var(--mf-pill-border)]';

/**
 * Surface for the drop-down menus hung off a viewer toolbar: the PDF and
 * Barstock ⋯ menus and the Groove Sync share menus. Near-opaque, with
 * medium-weight labels. Ruled 2026-10-30 (Nico): on the translucent wash the
 * menu's labels sat on top of the notation beneath and band names in the
 * share menu could not be read. This narrows the translucent-chrome rule
 * (docs/decisions.md 2026-09-18) to the toolbar pill, page pill, metronome
 * and note panel: a menu's options must be read, so the music does not show
 * through it. The dark `viewer-floating-ink` the menus inherit reads on this
 * white at 17:1 or better; a row's hover:bg-black/20 still leaves 11:1.
 */
export const VIEWER_MENU_SURFACE = 'bg-white/95 font-medium';

/** The Barstock setlist prev/next buttons: `TOOLBAR_BUTTON`-sized (56px) at
 *  the `sm` breakpoint and up, but compact below it — their old pre-#638
 *  size (`p-2` / `text-lg`) — because on a 390px phone with setlist paging
 *  present, two 56px arrows plus the fixed reserve (title, key badge, ⋯,
 *  Close) leave no room for the title and push the key badge under ⋯
 *  (measured: ~356px fixed minimum at a 16px root, ~445px at 20px, against
 *  a 390px viewport). `sm:` here is Tailwind's default 640px breakpoint,
 *  which is `PHONE_MAX_WIDTH + 1` — the same phone/regular split
 *  `barstockToolbarLayout` already uses. */
export const SETLIST_NAV_BUTTON = 'p-2 sm:w-14 sm:h-14 flex items-center justify-center hover:bg-surface-active rounded-full transition-colors';
export const SETLIST_NAV_ICON = 'text-lg sm:text-[28px]';

// ---------------------------------------------------------------------------
// #340: which controls sit in the row and which fold into ⋯, by width.
//
// At phone width the row ran off the left edge of the screen. One row, always (a
// second row would complicate the auto-hide geometry): the viewer's width
// decides how many controls fit, highest priority first, and the rest go
// into ⋯. Widths are the measured pixel sizes of the rendered controls
// (2026-09-24, Chromium) at a 16px root font, scaled by the actual root
// font size, so the decision stays a pure function of the window width and
// the rem size and needs no per-control DOM measurement.
// ---------------------------------------------------------------------------

/** Below this the viewers use their phone layout (Tailwind `sm`). */
export const PHONE_MAX_WIDTH = 639;

export interface RowCandidate<K extends string> {
  key: K;
  /** Pixels the control takes in the row, its trailing gap included. */
  width: number;
}

export interface RowFit<K extends string> {
  inline: ReadonlySet<K>;
  /** In the order the candidates were given (priority order). */
  overflow: readonly K[];
}

/**
 * Fit `candidates` (highest priority first) into `budget` pixels. When every
 * candidate fits and nothing else needs ⋯, all are inline and no ⋯ is
 * needed. Otherwise the ⋯ trigger's width comes off the budget first and
 * candidates go inline in priority order until one does not fit; that one
 * and everything after it overflow. Strict order, deliberately: a small
 * low-priority button never takes the row while a more important one sits
 * in the menu.
 */
export function fitToolbarRow<K extends string>(
  candidates: readonly RowCandidate<K>[],
  budget: number,
  overflowTriggerWidth: number,
  menuAlwaysPresent: boolean,
): RowFit<K> {
  const total = candidates.reduce((sum, c) => sum + c.width, 0);
  if (!menuAlwaysPresent && total <= budget) {
    return { inline: new Set(candidates.map(c => c.key)), overflow: [] };
  }
  let room = budget - overflowTriggerWidth;
  const inline = new Set<K>();
  const overflow: K[] = [];
  for (const c of candidates) {
    if (overflow.length === 0 && c.width <= room) {
      inline.add(c.key);
      room -= c.width;
    } else {
      overflow.push(c.key);
    }
  }
  return { inline, overflow };
}

// --- PDF viewer -------------------------------------------------------------

/** The PDF pill's movable controls. Chart Options (the key chip), ⋯ and
 *  Close are always in the row; Fullscreen, Send feedback and Share/Download
 *  are always in ⋯ (the rare actions). The note, chord chart, Versions and
 *  Listen are menu-only too. */
export type PdfToolbarItem =
  | 'returnToSession' | 'share' | 'metronome' | 'bandNote' | 'addToSetlist' | 'chordChart' | 'versions' | 'listen' | 'shareLink' | 'print';

/** Row priority, highest first. Share carries live state (leading a Groove
 *  Sync session), so it holds its place longest. The last three are menu-only.
 *  #825: Return to a minimized session leads, in the Groove Sync slot before
 *  Share — the one way back for a follower, so it never folds while Share
 *  is still in the row. */
export const PDF_ITEM_PRIORITY: readonly PdfToolbarItem[] = [
  'returnToSession', 'share', 'metronome', 'print', 'addToSetlist', 'listen', 'shareLink', 'bandNote', 'chordChart', 'versions',
];

/**
 * The pill's geometry in CSS px at a 16px root font size. Every one of these
 * boxes is sized in rem (`w-14`, `gap-1.5`, `p-1`, …), so a larger root font
 * (Chrome "Large", OS text scaling) grows them all by `remPx / 16` while the
 * window width does not — the layout scales them by that factor.
 */
export const PDF_ROW_GEOMETRY = {
  /** 56px button + the pill's 6px gap. */
  slot: 62,
  /** Measured 66px for a one-accidental chip; a minor key adds ~12. */
  chartOptions: 86,
  /** right-5 (20) + a 16px left gutter + Close (56) + its 10px gap + the
   *  pill's padding and border (12). */
  reserve: 20 + 16 + 56 + 10 + 12,
  /** The ⋯ trigger is the pill's last button: no trailing gap. */
  overflowTrigger: 56,
} as const;

/** The root font size the geometry constants were measured at. */
export const BASE_REM_PX = 16;
const remScale = (remPx: number | undefined) =>
  remPx && Number.isFinite(remPx) && remPx > 0 ? remPx / BASE_REM_PX : 1;

export interface PdfToolbarInput {
  viewportWidth: number;
  /** Which controls this chart has at all (a PDF upload has no key chip and
   *  no Share; the note needs a setlist item; …). */
  present: Record<'share' | 'addToSetlist' | 'chordChart' | 'bandNote' | 'listen' | 'chartOptions', boolean>
    /** #825: following with the follower view minimized. */
    & { returnToSession?: boolean }
    /** Share link (menu-only): the chart has an address a band mate can open
     *  (shareSongLinkLogic.hasShareableAddress). */
    & { shareLink?: boolean }
    /** Versions (menu-only, chart import Phase 3): the open chart's song has two or more versions. */
    & { versions?: boolean };
  /** The document's root font size in px (16 when unset). */
  remPx?: number;
}

export function pdfToolbarLayout({ viewportWidth, present, remPx }: PdfToolbarInput): RowFit<PdfToolbarItem> {
  const k = remScale(remPx);
  const g = PDF_ROW_GEOMETRY;
  const exists: Record<PdfToolbarItem, boolean> = {
    returnToSession: !!present.returnToSession,
    share: present.share,
    metronome: true,
    bandNote: present.bandNote,
    addToSetlist: present.addToSetlist,
    chordChart: present.chordChart,
    versions: !!present.versions,
    listen: present.listen,
    shareLink: !!present.shareLink,
    print: true,
  };
  const menuOnly = (key: PdfToolbarItem): boolean =>
    key === 'bandNote' || key === 'chordChart' || key === 'versions' || key === 'listen' || key === 'shareLink';
  const presentItems = PDF_ITEM_PRIORITY.filter(k => exists[k]);
  const candidates = presentItems
    .filter(k => !menuOnly(k))
    .map(item => ({ key: item, width: g.slot * k }));
  const budget = viewportWidth - (g.reserve + (present.chartOptions ? g.chartOptions : 0)) * k;
  const fit = fitToolbarRow(candidates, budget, g.overflowTrigger * k, true);
  const overflow = presentItems.filter(k => !fit.inline.has(k));
  return { inline: fit.inline, overflow };
}

// --- Barstock viewer --------------------------------------------------------

/** The Barstock toolbar's movable controls. The key chip (Chart Options, a
 *  round button in the controls row since #737), the title and Close always
 *  stay in the row. The setlist note (#742), Sheet music, Versions, Listen,
 *  feedback and Delete are menu-only. Zoom, the display group and auto-scroll went
 *  with the scroll viewer (#728): nothing scrolls, and the display settings
 *  live in Chart Options. */
export type BarstockToolbarItem =
  | 'returnToSession' | 'metronome' | 'bandNote' | 'addToSetlist' | 'share' | 'sheetMusic' | 'versions'
  | 'listen' | 'shareLink' | 'print' | 'feedback' | 'delete';

/** Same order as the PDF pill where the two share a control. #825: Return
 *  to a minimized session leads, as in the PDF pill. */
export const BARSTOCK_ITEM_PRIORITY: readonly BarstockToolbarItem[] = [
  'returnToSession', 'share', 'metronome', 'print', 'addToSetlist', 'listen', 'shareLink', 'bandNote', 'sheetMusic',
  'versions', 'feedback', 'delete',
];

/** The header's geometry in CSS px at a 16px root font size; scaled by
 *  `remPx / 16` like the PDF pill's (its paddings and type are rem too).
 *  #638: the row's buttons moved to the same 56px/28px targets as the PDF
 *  pill (`TOOLBAR_BUTTON`/`TOOLBAR_ICON`) — every button-shaped slot below
 *  grew from the old 34px icon button to that, including the setlist-paging
 *  arrows (ruled in scope on review despite living in the left-hand group).
 *  The auto-scroll bpm stepper (− bpm +) stayed at its compact size: a
 *  secondary control, out of scope for #638. */
export const BARSTOCK_ROW_GEOMETRY = {
  /** 56px round button + the row's `gap-2` (8px). */
  slot: 64,
  /** px-4 on both sides + Close, now a 56px `TOOLBAR_BUTTON`. */
  reserve: 32 + 56,
  /** Previous song + Next song. At `sm` and up (`SETLIST_NAV_BUTTON`) they
   *  are 56px `TOOLBAR_BUTTON`s (#638 review, ruled in scope despite living
   *  in the left-hand group): 56 + 56 = 112, plus the "N/M" index text
   *  (~24) and the cluster's own two 4px `gap-1` gaps (8) = 144, plus the
   *  left row's 12px gap to the title = 156. Below `sm` (phone) they stay
   *  compact — their pre-#638 size (`p-2`, ~34px each) — because two 56px
   *  arrows plus the row's fixed reserve leave no room for the title at
   *  390px and push the key badge under ⋯ (#638 fix round): 34 + 34 = 68,
   *  plus the index text (~24) and two `gap-1` (8) = 100, plus the 12px
   *  gap to the title = 112. #737 final review: with the key chip in the
   *  controls row that left the title nothing at 390 (and the chip covered
   *  Next song at a 20px root), so the phone row drops the n/N counter and
   *  its gap to the title is gap-2: 34 + 4 + 34 + 8 = 80. */
  setlistNav: 156,
  setlistNavPhone: 80,
  /** The key chip (Chart Options, #737): the PDF pill's round chip button,
   *  78px for the widest key (a minor key with an accidental, B♭m), plus the
   *  row's 8px gap. Reserved at every width — the chip never folds into ⋯.
   *  Below sm the chip's padding is px-2, 8px narrower (#737 final review).
   *  The Auto-converted tag is hidden at phone width. */
  chartOptions: 86,
  chartOptionsPhone: 78,
  derivedTag: 112,
  /** The title truncates; this is the least it is left with. */
  titleMin: 64,
} as const;

export interface BarstockToolbarInput {
  viewportWidth: number;
  /** Which controls this chart has at all. `bandNote` needs a setlist item
   *  and passes the #603 reader gate (#742). */
  present: Record<'share' | 'sheetMusic' | 'feedback' | 'delete' | 'bandNote', boolean>
    /** #825: following with the follower view minimized. */
    & { returnToSession?: boolean }
    /** Share link (menu-only), as in the PDF pill. */
    & { shareLink?: boolean }
    /** Versions (menu-only), as in the PDF pill. */
    & { versions?: boolean };
  setlistNav: boolean;
  derived: boolean;
  /** The document's root font size in px (16 when unset). */
  remPx?: number;
}

export function barstockToolbarLayout(input: BarstockToolbarInput): RowFit<BarstockToolbarItem> {
  const { viewportWidth, present } = input;
  const phone = viewportWidth <= PHONE_MAX_WIDTH;
  const k = remScale(input.remPx);
  const g = BARSTOCK_ROW_GEOMETRY;
  const exists: Record<BarstockToolbarItem, boolean> = {
    returnToSession: !!present.returnToSession,
    metronome: true,
    bandNote: present.bandNote,
    addToSetlist: true,
    share: present.share,
    sheetMusic: present.sheetMusic,
    versions: !!present.versions,
    listen: true,
    shareLink: !!present.shareLink,
    print: true,
    feedback: present.feedback,
    delete: present.delete,
  };
  const menuOnly = (key: BarstockToolbarItem): boolean =>
    key === 'bandNote' || key === 'sheetMusic' || key === 'versions' || key === 'listen' || key === 'shareLink'
    || key === 'feedback' || key === 'delete';
  const presentItems = BARSTOCK_ITEM_PRIORITY.filter(k => exists[k]);
  const candidates = presentItems.filter(k => !menuOnly(k)).map(item => ({ key: item, width: g.slot * k }));
  const left = (input.setlistNav ? (phone ? g.setlistNavPhone : g.setlistNav) : 0) + g.titleMin
    + (!phone && input.derived ? g.derivedTag : 0);
  const budget = viewportWidth - (g.reserve + (phone ? g.chartOptionsPhone : g.chartOptions) + left) * k;
  // ⋯ appears when something does not fit, or when a control's home IS the
  // menu: a menu item with nowhere to render opens nothing (#611).
  const fit = fitToolbarRow(candidates, budget, g.slot * k, presentItems.some(menuOnly));
  const overflow = presentItems.filter(k => !fit.inline.has(k));
  return { inline: fit.inline, overflow };
}

// --- Shared by both viewers -------------------------------------------------

/** The one pill both viewers draw (the PDF viewer's, adopted by BarStock).
 *  The first five are row-capable; the rest live only in ⋯. */
export type ViewerToolbarItem =
  | 'returnToSession' | 'share' | 'metronome' | 'print' | 'addToSetlist'
  | 'listen' | 'shareLink' | 'bandNote' | 'chordChart' | 'sheetMusic' | 'versions';

/** Row priority, highest first; the last six are menu-only. */
export const VIEWER_ITEM_PRIORITY: readonly ViewerToolbarItem[] = [
  'returnToSession', 'share', 'metronome', 'print', 'addToSetlist',
  'listen', 'shareLink', 'bandNote', 'chordChart', 'sheetMusic', 'versions',
];

const ROW_CAPABLE_VIEWER_ITEMS: readonly ViewerToolbarItem[] = VIEWER_ITEM_PRIORITY.slice(0, 5);

export const isMenuOnlyViewerItem = (item: ViewerToolbarItem): boolean =>
  !ROW_CAPABLE_VIEWER_ITEMS.includes(item);

/** The pill's geometry in CSS px at a 16px root font size: the PDF pill's
 *  numbers. `count` is the setlist position label's reserved width with its
 *  gap, taken off the budget only when the count is drawn. */
export const VIEWER_PILL_GEOMETRY = {
  slot: 62,
  chartOptions: 86,
  reserve: 20 + 16 + 56 + 10 + 12,
  overflowTrigger: 56,
  count: 56,
} as const;

/** The shared toolbar's place, as inline style: 24px below the safe area
 *  (ruled 2026-12-08, round 2), 20px or the safe area from the right. */
export const VIEWER_TOOLBAR_PLACE = {
  top: 'calc(env(safe-area-inset-top, 0px) + 1.5rem)',
  right: 'max(1.25rem, env(safe-area-inset-right, 0px))',
} as const;

export interface ViewerChromeInput {
  /** The width of the chart area the pill floats over (not the window: a
   *  docked chart is narrower). */
  chartWidth: number;
  /** The document's root font size in px (16 when unset). */
  remPx?: number;
  /** The key chip (Chart Options) is in the row. */
  keyChip: boolean;
  inSetlist: boolean;
  /** Which controls this chart has at all. `metronome` and `print` are
   *  always present, whatever this says. */
  present: Partial<Record<ViewerToolbarItem, boolean>>;
}

export interface ViewerChromeLayout {
  inline: ReadonlySet<ViewerToolbarItem>;
  /** Every present item not inline, in priority order (menu-only included). */
  overflow: readonly ViewerToolbarItem[];
  /** Draw the setlist position label. */
  count: boolean;
}

export function viewerChromeLayout({ chartWidth, remPx, keyChip, inSetlist, present }: ViewerChromeInput): ViewerChromeLayout {
  const k = remScale(remPx);
  const g = VIEWER_PILL_GEOMETRY;
  // A setlist costs no width at phone width: the label is not drawn there.
  const count = inSetlist && chartWidth > PHONE_MAX_WIDTH;
  const presentItems = VIEWER_ITEM_PRIORITY.filter(
    item => item === 'metronome' || item === 'print' || !!present[item],
  );
  const candidates = presentItems
    .filter(item => !isMenuOnlyViewerItem(item))
    .map(item => ({ key: item, width: g.slot * k }));
  const budget = chartWidth - (g.reserve + (keyChip ? g.chartOptions : 0) + (count ? g.count : 0)) * k;
  const fit = fitToolbarRow(candidates, budget, g.overflowTrigger * k, true);
  return { inline: fit.inline, overflow: presentItems.filter(item => !fit.inline.has(item)), count };
}

export type ViewerMenuRow =
  | ViewerToolbarItem
  | 'prevSong' | 'nextSong' | 'fullscreen' | 'download' | 'editDetails' | 'feedback' | 'delete' | 'divider';

/** The ⋯ menu's rows, top to bottom: song paging (in a setlist), the items
 *  that did not fit the row, the chart's own actions, Delete. One divider
 *  between adjacent non-empty groups, never at either end. */
export function menuRows(input: {
  overflow: readonly ViewerToolbarItem[];
  inSetlist: boolean;
  fullscreen: boolean;
  download: boolean;
  editDetails: boolean;
  feedback: boolean;
  delete: boolean;
}): ViewerMenuRow[] {
  const groups: ViewerMenuRow[][] = [
    input.inSetlist ? ['prevSong', 'nextSong'] : [],
    [...input.overflow],
    [
      ...(input.fullscreen ? (['fullscreen'] as const) : []),
      ...(input.download ? (['download'] as const) : []),
      ...(input.editDetails ? (['editDetails'] as const) : []),
      ...(input.feedback ? (['feedback'] as const) : []),
    ],
    input.delete ? ['delete'] : [],
  ];
  const rows: ViewerMenuRow[] = [];
  for (const group of groups.filter(g => g.length > 0)) {
    if (rows.length > 0) rows.push('divider');
    rows.push(...group);
  }
  return rows;
}

/** What a tap on Close does: an open metronome overlay is dismissed first,
 *  then an open Chart Options, and only then the viewer closes. */
export function closeTapAction(open: { metronomeOverlay: boolean; chartOptions: boolean }):
  'dismiss-metronome' | 'dismiss-chart-options' | 'close' {
  if (open.metronomeOverlay) return 'dismiss-metronome';
  if (open.chartOptions) return 'dismiss-chart-options';
  return 'close';
}
