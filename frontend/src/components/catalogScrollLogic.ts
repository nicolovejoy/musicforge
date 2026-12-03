/** The catalog list's A–Z jump (#1019). The list scrolls with the page (`#root`)
 *  on narrow Home and in the right pane on wide Home, so the jump takes a scroll
 *  root. With no element root (the fallback) it uses `scrollIntoView`. */

import type { SongSummary } from '@/types/catalog';
import { sortLetter } from '@/utils/textNormalize';
import { groupSongs } from '@/utils/songVersionsLogic';

/** Where the catalog list scrolls: the page (`#root`, narrow Home) or an element (wide Home's pane). 'window' is the no-root fallback. */
export type CatalogScrollRoot = 'window' | 'element';

export function catalogScrollRootKind(root: HTMLElement | null | undefined): CatalogScrollRoot {
  return root ? 'element' : 'window';
}

/** Index, among the songs SongList draws (`[data-song-index]`, one card per
 *  `groupSongs` group), of the first whose first version's sortLetter is
 *  `letter`; -1 if none. A song's other versions are not counted: the index
 *  does not drift past them. */
export function letterJumpIndex(songs: readonly SongSummary[], letter: string): number {
  return groupSongs(songs).findIndex((group) => sortLetter(group.versions[0].title) === letter);
}

export type LetterJump =
  | { kind: 'none' }
  | { kind: 'intoView' } // row.scrollIntoView({ behavior: 'smooth', block: 'start' }), today's call
  | { kind: 'scrollRoot'; top: number }; // root.scrollTo({ top, behavior: 'smooth' })

export function letterJumpPlan(input: {
  root: CatalogScrollRoot;
  /** The row's getBoundingClientRect().top, or null when there is no row. */
  rowTop: number | null;
  /** The root's getBoundingClientRect().top and scrollTop; 0 and 0 for the page (`#root`). */
  rootTop: number;
  rootScrollTop: number;
  /** Height pinned over the root's top (narrow Home's sticky controls: their sticky `top` plus their height); 0 by default. */
  pinnedOffset?: number;
}): LetterJump {
  if (input.rowTop === null) return { kind: 'none' };
  if (input.root === 'window') return { kind: 'intoView' };
  return { kind: 'scrollRoot', top: Math.max(0, input.rootScrollTop + input.rowTop - input.rootTop - (input.pinnedOffset ?? 0)) };
}
