/**
 * The viewer's floating note badge, as a state machine (#288/#290, badge v3).
 *
 * A port of iOS's `SongNoteBadgeState` (MusicForge/Models/SongNoteBadgeState.swift).
 * The reasoning below is that file's, restated rather than cross-referenced,
 * because a web reader debugging this should not have to open a Swift file to
 * find out why a rule exists.
 *
 * The problem the badge solves is the same on both platforms: a song's note is
 * behind a control that goes away exactly while you are reading the music. On
 * iOS the PDF toolbar auto-hides; on web the PDF viewer's toolbar auto-hides
 * too (`showNav`, PDFViewer.tsx) and the barstock viewer's inline note block
 * lives inside the scrolling chart (BarstockViewer.tsx:1038 is the scroll
 * container, the note sits inside it), so it scrolls off the moment you are
 * past the first system. Either way the note is invisible when it matters.
 *
 * v1 was an always-on one-line chip. v2 added the auto-collapse pill plus an x
 * that dismissed the badge for the rest of the viewing — the first device smoke
 * showed that to be the wrong model: once x'd there was no way back short of
 * leaving the song, which read as inconsistent next to the caret's reversible
 * collapse. v3 drops the dismissed state entirely. Every control is reversible:
 * a twiddle toggles between the clamped and full-height note, a zip-left
 * control shrinks either to the pill, and the pill tap brings the note back.
 *
 * The one rule that is easy to get wrong, and the reason this is a reducer and
 * not a pile of booleans: the auto-collapse timer runs ONLY from the initial
 * untouched state. The view has no reliable way to un-schedule a pending
 * timeout in every case, so it lets the timer fire and lets this decide — once
 * `hasInteracted` latches true, an elapsed tick means nothing. A badge that
 * collapses out from under someone who just expanded it is exactly the "hidden
 * mid-sentence" complaint the web note editor already earned once (#288,
 * `59bb702`).
 *
 * The badge is READ-ONLY. Editing lives on the toolbar button (PDF) or the
 * inline block (barstock), one place each, so there is no way to open an editor
 * from a control that is also a show/hide toggle.
 *
 * `badgeAutoCollapseMs` is pinned in tests/fixtures/gig-notes-contract.json and
 * asserted by BOTH suites: a reader who learns the badge's rhythm at the stand
 * on the iPad must not find a different one on the laptop.
 */

import { NOTE_TIER_ORDER, NOTE_TIER_LABELS, type NoteTier } from './gigNotesLogic';

// MARK: - Constants

/**
 * One glance at the note, then the badge follows the toolbar (2s auto-hide)
 * out of the way. Shortened from eight seconds after the first web smoke
 * (2026-08-24, Nico: a feel thing — the badge outliving the chrome read as
 * lingering). One timing, deliberately not a setting — a preference row for
 * this would cost more attention than the badge does.
 *
 * Milliseconds here, seconds on iOS (`autoCollapseDelay: TimeInterval = 3`);
 * the fixture carries the millisecond form and both suites assert against it.
 */
export const BADGE_AUTO_COLLAPSE_MS = 3000;

/** Lines shown before the note is truncated in `clamped`. */
export const BADGE_CLAMPED_LINE_LIMIT = 2;

/**
 * Lines per block when BOTH tiers are stacked. The clamp is a budget for the
 * whole chip, not per block: two blocks at two lines each, plus their labels,
 * is a panel over the staff rather than a glance. The expanded stage is where a
 * long note is read.
 */
export const BADGE_STACKED_CLAMPED_LINE_LIMIT = 1;

/**
 * Ceiling on the expanded note's height, in px. Without it a long note becomes
 * a panel over the music, which is the failure the badge exists to avoid; past
 * this the note scrolls inside the badge instead of growing.
 */
export const BADGE_EXPANDED_MAX_HEIGHT = 220;

// MARK: - What the badge is showing

/** One tier's block inside the badge. */
export interface BadgeSection {
  tier: NoteTier;
  text: string;
  /**
   * Whether this block carries its tier label.
   *
   * The band's note ALWAYS does: unattributed shared text reads as the reader's
   * own, which is exactly the ambiguity the three-tier model exists to remove.
   * The private note carries one only when the band's is stacked above it —
   * alone it is what the badge has always been, and a "MINE" label over a lone
   * note is noise.
   */
  showsLabel: boolean;
}

export interface SongNoteBadgeContent {
  /**
   * The band's note for this song IN THIS SETLIST. Always empty outside a
   * setlist — a note about "this gig" has no meaning in Browse.
   */
  band: string;
  /** The reader's own private note, which follows the song everywhere. */
  mine: string;
}

/**
 * Trimmed on the way in. Both tiers are trimmed at their own resolvers already,
 * but a whitespace-only note reaching the badge would otherwise draw an empty
 * chip over the music — a badge with nothing in it is worse than no badge.
 */
export function badgeContent(
  band: string | null | undefined,
  mine: string | null | undefined
): SongNoteBadgeContent {
  return { band: (band ?? '').trim(), mine: (mine ?? '').trim() };
}

export const EMPTY_BADGE_CONTENT: SongNoteBadgeContent = { band: '', mine: '' };

/** The tiers that have something to say, in the contract order (band first). */
export function badgeSections(content: SongNoteBadgeContent): BadgeSection[] {
  const hasBand = content.band !== '';
  const sections: BadgeSection[] = [];
  for (const tier of NOTE_TIER_ORDER) {
    if (tier === 'band') {
      if (hasBand) sections.push({ tier: 'band', text: content.band, showsLabel: true });
    } else if (content.mine !== '') {
      sections.push({ tier: 'mine', text: content.mine, showsLabel: hasBand });
    }
  }
  return sections;
}

/**
 * Nothing to show — the viewer draws no badge at all rather than an empty chip.
 */
export function isBadgeContentEmpty(content: SongNoteBadgeContent): boolean {
  return badgeSections(content).length === 0;
}

// MARK: - Stages and events

/** What the badge is currently showing. */
export type SongNoteBadgeStage =
  /** The note, clamped to a couple of lines. */
  | 'clamped'
  /** The whole note, scrollable. */
  | 'expanded'
  /**
   * Icon only — the resting state after the badge times out or is zipped away.
   * Tapping it brings the clamped note back.
   */
  | 'pill';

export const BADGE_STAGES: readonly SongNoteBadgeStage[] = ['clamped', 'expanded', 'pill'];

/** Everything the badge can be told. */
export type SongNoteBadgeEvent =
  /**
   * The twiddle (disclosure chevron), or the clamped note text, or the pill was
   * tapped: toggle between the two open sizes, or reopen from the pill.
   */
  | 'toggleTapped'
  /** The zip-left control was tapped: out of the way, down to the pill. */
  | 'zipTapped'
  /**
   * The auto-collapse delay elapsed. Advisory: `reduceBadge` decides whether it
   * still means anything.
   */
  | 'autoCollapseElapsed';

export const BADGE_EVENTS: readonly SongNoteBadgeEvent[] = [
  'toggleTapped',
  'zipTapped',
  'autoCollapseElapsed',
];

export interface SongNoteBadgeState {
  stage: SongNoteBadgeStage;
  /**
   * Latches true on the first tap of anything on the badge, and never resets
   * for this song-view. It exists solely to disarm the auto-collapse timer:
   * after the reader has touched the badge, its size is their choice, not the
   * clock's.
   */
  hasInteracted: boolean;
}

/** A song opens with its note visible and the clock running. */
export const INITIAL_BADGE_STATE: SongNoteBadgeState = { stage: 'clamped', hasInteracted: false };

// MARK: - Transitions

export function reduceBadge(
  state: SongNoteBadgeState,
  event: SongNoteBadgeEvent
): SongNoteBadgeState {
  if (event === 'autoCollapseElapsed') {
    // Only ever from the untouched opening state. Any tap has already disarmed
    // this permanently.
    if (state.stage !== 'clamped' || state.hasInteracted) return state;
    return { stage: 'pill', hasInteracted: state.hasInteracted };
  }

  if (event === 'zipTapped') {
    return { stage: 'pill', hasInteracted: true };
  }

  // toggleTapped. The twiddle is a strict disclosure control on the open
  // stages — getting out of the way entirely is the zip's job — and from the
  // pill it reopens to the clamp, the badge's resting reading state.
  return {
    stage: state.stage === 'clamped' ? 'expanded' : 'clamped',
    hasInteracted: true,
  };
}

// MARK: - Presentation

/**
 * Whether the view should start (or restart) the auto-collapse clock. Checked
 * when the badge appears; the reducer is the one that decides whether the
 * resulting tick counts, so a stale timer is harmless.
 */
export function shouldArmAutoCollapse(state: SongNoteBadgeState): boolean {
  return state.stage === 'clamped' && !state.hasInteracted;
}

/**
 * Clamped and expanded both render the note plus its two controls; the pill is
 * the icon alone (tapping it brings the note back).
 */
export function showsNoteText(state: SongNoteBadgeState): boolean {
  return state.stage === 'clamped' || state.stage === 'expanded';
}

export function showsTwiddle(state: SongNoteBadgeState): boolean {
  return showsNoteText(state);
}

export function showsZipControl(state: SongNoteBadgeState): boolean {
  return showsNoteText(state);
}

/**
 * The clamp for one block, given how many blocks share the chip. `null` =
 * unclamped (the expanded note wraps freely and scrolls).
 */
export function noteLineLimit(state: SongNoteBadgeState, sectionCount = 1): number | null {
  if (state.stage !== 'clamped') return null;
  return sectionCount > 1 ? BADGE_STACKED_CLAMPED_LINE_LIMIT : BADGE_CLAMPED_LINE_LIMIT;
}

/**
 * The expanded note scrolls inside a capped frame; the clamped one does not.
 * The view must NOT make the scrolling text the label of a button — on iOS a
 * Button label eats the drag and the note becomes unscrollable (the v2 bug),
 * and on web a click handler wrapping a scroll region has the same smell.
 */
export function scrollsNoteText(state: SongNoteBadgeState): boolean {
  return state.stage === 'expanded';
}

/**
 * Down = open ("this tap will contract"), right = closed ("this tap will
 * expand") — standard disclosure-twiddle orientation.
 */
export function twiddlePointsDown(state: SongNoteBadgeState): boolean {
  return state.stage === 'expanded';
}

// MARK: - Identity

/**
 * A unit separator, for the same reason iOS uses one: a note is free text that
 * could otherwise be crafted to collide with a doc ID, so naive concatenation
 * would make ("a", "bc") and ("ab", "c") the same badge.
 */
const UNIT_SEPARATOR = '';

/**
 * What the badge's state is scoped to: the state resets to the initial
 * (clamped, clock armed) value when the song is reopened or either note's
 * content changes — a note the reader just edited is worth showing again even
 * if they had zipped it to the pill.
 *
 * BOTH tiers are in it, and that is the point rather than an accident of
 * composition: a band note is shared, so it can change while the reader is
 * looking at the song — someone else edits it, and the badge they had zipped to
 * a pill has to come back with the new instruction on it. Leaving the band note
 * out would resurrect the badge only when the reader edited their own private
 * note, which is the one case where they already know what it says.
 *
 * `gigTargetKey` scopes it to the setlist ITEM: the same tune can sit in two
 * adjacent slots with two different band notes, and paging between them is a
 * new badge even though the song never changed.
 */
export function badgeIdentity(
  docId: string,
  gigTargetKey: string | null | undefined,
  content: SongNoteBadgeContent
): string {
  return [docId, gigTargetKey ?? '', content.band, content.mine].join(UNIT_SEPARATOR);
}

/**
 * What the auto-collapse clock is keyed to.
 *
 * Identity alone is not enough. Every debounced autosave while the editor is
 * open changes the note, so the clock would restart from the reader's last
 * typing pause and collapse the badge moments after the editor closed. Keying
 * it to "the editor is not open" restarts the three seconds when the badge is
 * something the reader can actually see again.
 */
export function badgeClockKey(identity: string, suppressed: boolean): string {
  return `${suppressed ? '1' : '0'}${UNIT_SEPARATOR}${identity}`;
}

// MARK: - Spoken forms

/**
 * Spoken form of one tier. Always names the tier, even for a lone private note:
 * a screen reader has no stacking order to read attribution from.
 */
export function badgeTierPhrase(tier: NoteTier): string {
  return tier === 'band' ? 'Setlist note' : 'My note';
}

/** The whole chip, for `aria-label`. */
export function badgeSummary(content: SongNoteBadgeContent, warned = false): string {
  const notes = badgeSections(content)
    .map((s) => `${badgeTierPhrase(s.tier)}: ${s.text}`)
    .join('. ');
  // Leading, not trailing: a long note would bury it, and this is the part that
  // changes what the reader should do next.
  return warned ? `Not saved. ${notes}` : notes;
}

/** The pill's `aria-label`. */
export function badgePillLabel(content: SongNoteBadgeContent, warned = false): string {
  const sections = badgeSections(content);
  const base =
    sections.length > 1
      ? 'Notes about this song. Tap to read them.'
      : `${badgeTierPhrase(sections[0]?.tier ?? 'mine')} about this song. Tap to read it.`;
  return warned ? `Not saved. ${base}` : base;
}

/** The label drawn on a block, uppercased. Text comes from `gigNotesLogic` so
 *  the badge and the editor cannot end up calling the same tier different
 *  things. */
export function badgeTierLabel(tier: NoteTier): string {
  return NOTE_TIER_LABELS[tier].toUpperCase();
}
