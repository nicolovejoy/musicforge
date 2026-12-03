// B14 review round: which of loading / error / empty / list GroupsSection
// renders. Pulled out to a pure function so the decision table is testable
// without rendering anything.
//
// The bug this guards against: `groups.length === 0` cannot answer "does
// this user have bands" on its own (#334) — it's also what an unresolved
// load and a total load failure both look like. `loaded` is the only signal
// that a load actually succeeded, so the empty state is gated on it, not on
// group count alone.

// #818 ruling 3: the one line the Bands sheet shows over a list it keeps on
// screen while the context refetches it.
export const GROUPS_SECTION_COPY = {
  updating: 'Updating…',
} as const;

export type GroupsSectionState = {
  loading: boolean;
  /** True once a groups snapshot has actually resolved for this user (see
   *  GroupsContext's `loaded`). False on a total load failure. */
  loaded: boolean;
  /** `groups.length > 0` — passed as a bool rather than the array so this
   *  stays a pure decision over primitives. */
  hasGroups: boolean;
};

export type GroupsSectionView = 'loading' | 'error' | 'empty' | 'list';

export function groupsSectionView({ loading, loaded, hasGroups }: GroupsSectionState): GroupsSectionView {
  if (loading) return 'loading';
  if (hasGroups) return 'list';
  return loaded ? 'empty' : 'error';
}
