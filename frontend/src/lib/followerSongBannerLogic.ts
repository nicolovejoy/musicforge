/**
 * Web follower: the transient "song changed" banner window (Eric, 08-22
 * two-iPad smoke, unfiled note carried in the pre-freeze roadmap).
 *
 * The follower's "Current song info" box (GrooveSyncFollower.tsx, ~line 931)
 * is the only place a follower can see what song it is on — but it is gated
 * on `showControls`, which only tracks recent mouse/touch activity. When the
 * leader changes songs, nothing about that gesture touches the follower's own
 * screen, so `showControls` stays false and the box never appears. A follower
 * who has not touched their device in the last few seconds has no way to know
 * the song changed at all.
 *
 * The fix opens a SECOND, independent gate: for a few seconds after the
 * followed song's identity changes, the box shows regardless of
 * `showControls`. The component computes
 * `showControls || recentSongChange`.
 *
 * This module is the pure decision logic only. The component owns the timer:
 * a single effect keyed on the song identity (a stable primitive string, not
 * the `currentSong` object — that object is rebuilt with a new identity on
 * every Firestore snapshot per the `followedSongIdentity` comment a few lines
 * below in GrooveSyncFollower.tsx) that arms/re-arms a `setTimeout` and clears
 * it on cleanup, so React itself gives "reset, not stacked" and "cleaned up on
 * unmount" for free.
 */

/** Milliseconds the banner stays forced-visible after a song-identity change. */
export const SONG_CHANGE_BANNER_MS = 4000;

/**
 * A followed song's identity, or `null` when no song is currently followed
 * (mirrors `currentSong` being null/undefined in the component). While a song
 * IS followed, its identity is never the empty string — the component derives
 * it from title + concert key, both of which are always present on a real
 * broadcast.
 */
export type FollowedSongIdentity = string | null;

/**
 * Whether a transition from `previous` to `next` should (re)arm the banner
 * window.
 *
 * - No song now (`next === null`): nothing to announce, never fires. Covers
 *   both "still no song" and "the song went away."
 * - Unchanged identity: a re-render carrying the same song must not re-arm
 *   the clock — every Firestore heartbeat would otherwise keep the banner
 *   alive forever.
 * - `previous === null` and `next` is a real song: covers BOTH "the very
 *   first snapshot has a song" (joining a session that's already playing
 *   something — the late-arriving follower explicitly wants this) and a
 *   song starting after none was playing. Either way it's new information
 *   the follower hasn't been shown.
 * - Anything else (previous and next both real songs, and different): an
 *   ordinary song change — fires.
 */
export function shouldTriggerSongChangeBanner(
  previous: FollowedSongIdentity,
  next: FollowedSongIdentity
): boolean {
  if (next === null) return false;
  return previous !== next;
}

/**
 * Whether the banner window opened at `triggeredAtMs` is still open at
 * `nowMs`. `triggeredAtMs === null` means no window has ever been armed for
 * the current identity (or it was explicitly cleared) — never active.
 *
 * Strictly-less-than at the boundary: a check made exactly `windowMs` after
 * the trigger has no music-reading value left to protect.
 */
export function isSongChangeBannerActive(
  triggeredAtMs: number | null,
  nowMs: number,
  windowMs: number = SONG_CHANGE_BANNER_MS
): boolean {
  if (triggeredAtMs === null) return false;
  return nowMs - triggeredAtMs < windowMs;
}
