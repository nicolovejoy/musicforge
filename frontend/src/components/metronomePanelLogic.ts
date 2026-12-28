/**
 * The metronome panel's layout rules (design:
 * docs/superpowers/specs/2026-12-27-metronome-redesign-design.md). Pure: the
 * component (`MetronomeOverlay` in Metronome.tsx) only wires these.
 */

/** How the panel is drawn. `sheet`: an opaque sheet at the bottom edge (a
 *  phone, a portrait tablet, the Groove Sync follower). `column`: the docked
 *  420 px column beside the chart. `modal`: SongForge's box over its scrim. */
export type MetronomePanelLayout = 'sheet' | 'column' | 'modal';

/** The layout follows from the two props the hosts already pass. The editor
 *  never docks, whatever it is handed; only the two chart viewers pass
 *  `docked`, on a landscape viewport at least 1000 px wide. */
export function metronomePanelLayout({
  variant,
  docked,
}: {
  variant: 'chart' | 'editor';
  docked: boolean;
}): MetronomePanelLayout {
  if (variant === 'editor') return 'modal';
  return docked ? 'column' : 'sheet';
}

/** How the time signature is chosen: a menu where room is short (the sheet),
 *  the twelve buttons elsewhere. The owner's unconfirmed call 3. */
export type TimeSignatureControl = 'menu' | 'buttons';

export function timeSignatureControl(layout: MetronomePanelLayout): TimeSignatureControl {
  return layout === 'sheet' ? 'menu' : 'buttons';
}

/** The controls shown before "Show more", in the order they are drawn. */
export const EVERYDAY_SECTIONS = ['tempo', 'tempoSlider', 'transport', 'volume', 'timeSignature'] as const;

/** The settings behind "Show more", in the order they are drawn.
 *  `previewOnOpen` shows only where the host asks for it. */
export const ADVANCED_SECTIONS = ['feel', 'sound', 'visual', 'countIn', 'beats', 'autoStart', 'previewOnOpen'] as const;

export type EverydaySection = (typeof EVERYDAY_SECTIONS)[number];
export type AdvancedSection = (typeof ADVANCED_SECTIONS)[number];

/** The owner's unconfirmed call 5: whether "Show more" is remembered on the
 *  device. Off, the panel always opens folded and nothing stored is read. */
export const SHOW_MORE_REMEMBERED = true;

/** The fold's key under the metronome's local settings (`metronome.showMore`). */
export const SHOW_MORE_SETTING = 'showMore';

/** Whether the panel opens with the advanced settings showing, from the value
 *  stored on the device. Only a stored `true` opens it: anything else (nothing
 *  stored, a damaged value) is the folded panel. */
export function initialShowMore(stored: unknown, remembered: boolean = SHOW_MORE_REMEMBERED): boolean {
  return remembered && stored === true;
}

/** The sheet is the viewport's width up to this, then centred. */
export const SHEET_MAX_WIDTH_PX = 560;

/** The sheet grows to this much of the viewport's height, then scrolls inside. */
export const SHEET_MAX_HEIGHT = '85dvh';
