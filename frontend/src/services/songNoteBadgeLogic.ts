/**
 * The viewer's note badge, as a state machine.
 *
 * A song with a note shows a quiet mark over the chart. A tap on the mark
 * opens a card with the whole note; the card closes on its Close button,
 * Escape, a second tap on the mark, or a press anywhere else. The note never
 * opens by itself: not on load, not on a song change, not when its text
 * changes (ruled 2026-12-18).
 *
 * The badge is READ-ONLY. Editing stays in the note panel.
 */

import { NOTE_TIER_ORDER, type NoteTier } from './gigNotesLogic';

// MARK: - Constants

/**
 * Ceiling on the card's text height, in px. Past this the note scrolls inside
 * the card rather than growing into a panel over the music.
 */
export const BADGE_EXPANDED_MAX_HEIGHT = 220;

/** The card's width: about 300 px, never wider than the screen allows. */
export const BADGE_CARD_WIDTH = 'min(300px, calc(100vw - 2rem))';

/**
 * The card's top below the mark's top, as a Tailwind literal (the class must
 * appear whole in the source): the card opens 8 px below the toolbar pill's
 * bottom line at every width, whether the toolbar shows or not. The toolbar
 * row grows leftward with Share and Return to session and is laid out in the
 * chart region, so at no width can it be assumed to stay clear of a card hung
 * from the mark. The pill is 24 to 92 px below the safe area and the mark
 * starts at 16 px, so 100 - 16 = 84 px = 5.25rem (rem, as the pill's own sizes
 * are). `songNoteBadgeLogic.test.ts` recomputes 5.25 from the pill's and the
 * mark's places and fails if they drift.
 */
export const BADGE_CARD_TOP_CLASS = 'top-[5.25rem]';

/** The accessible name of the card's Close button. */
export const BADGE_CLOSE_LABEL = 'Close the note';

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

/** `mark`: the quiet mark alone. `open`: the mark with the card under it. */
export type SongNoteBadgeStage = 'mark' | 'open';

export const BADGE_STAGES: readonly SongNoteBadgeStage[] = ['mark', 'open'];

/** Everything the badge can be told. */
export type SongNoteBadgeEvent = 'markTapped' | 'closeTapped' | 'pressedOutside' | 'escapePressed';

export const BADGE_EVENTS: readonly SongNoteBadgeEvent[] = [
  'markTapped',
  'closeTapped',
  'pressedOutside',
  'escapePressed',
];

export interface SongNoteBadgeState {
  stage: SongNoteBadgeStage;
}

/** A song opens with the mark alone. */
export const INITIAL_BADGE_STATE: SongNoteBadgeState = { stage: 'mark' };

// MARK: - Transitions

/** The mark toggles the card; Close, Escape and a press outside close it. */
export function reduceBadge(
  state: SongNoteBadgeState,
  event: SongNoteBadgeEvent
): SongNoteBadgeState {
  if (event === 'markTapped') {
    return { stage: state.stage === 'mark' ? 'open' : 'mark' };
  }
  return { stage: 'mark' };
}

// MARK: - Presentation

export function showsNoteCard(state: SongNoteBadgeState): boolean {
  return state.stage === 'open';
}

// MARK: - Identity

/**
 * A unit separator: a note is free text that could otherwise be crafted to
 * collide with a doc ID, so naive concatenation would make ("a", "bc") and
 * ("ab", "c") the same badge.
 */
const UNIT_SEPARATOR = '';

/**
 * What the badge's state is scoped to: the badge resets to the mark when the
 * song is reopened or either note's content changes, so a card never stays
 * open on text that has since changed.
 *
 * BOTH tiers are in it: a band note is shared, so it can change while the
 * reader is looking at the song.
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

// MARK: - Spoken forms

/**
 * Spoken form of one tier. Always names the tier, even for a lone private note:
 * a screen reader has no stacking order to read attribution from.
 */
export function badgeTierPhrase(tier: NoteTier): string {
  return tier === 'band' ? 'Setlist note' : 'My note';
}

/** The whole note, for the card's `aria-label`. */
export function badgeSummary(content: SongNoteBadgeContent, warned = false): string {
  const notes = badgeSections(content)
    .map((s) => `${badgeTierPhrase(s.tier)}: ${s.text}`)
    .join('. ');
  // Leading, not trailing: a long note would bury it, and this is the part that
  // changes what the reader should do next.
  return warned ? `Not saved. ${notes}` : notes;
}

/** The mark's `aria-label`. */
export function badgeMarkLabel(content: SongNoteBadgeContent, warned = false): string {
  const sections = badgeSections(content);
  const base =
    sections.length > 1
      ? 'Notes about this song. Tap to read them.'
      : `${badgeTierPhrase(sections[0]?.tier ?? 'mine')} about this song. Tap to read it.`;
  return warned ? `Not saved. ${base}` : base;
}

/** The label drawn on a block: the spoken phrase, uppercased ("SETLIST NOTE",
 *  "MY NOTE"), so the card reads as it is announced. */
export function badgeTierLabel(tier: NoteTier): string {
  return badgeTierPhrase(tier).toUpperCase();
}
