import { describe, it, expect } from 'vitest';
import { groupsSectionView, type GroupsSectionState } from './groupsSectionLogic';

// Table test over every reachable combination of the three inputs.
// loading always wins; among the remaining states, hasGroups wins over
// loaded (a stale list from a previous successful load must render even
// while the latest refresh has failed totally — see B14 review item 1).
const cases: Array<[GroupsSectionState, ReturnType<typeof groupsSectionView>]> = [
  [{ loading: true, loaded: false, hasGroups: false }, 'loading'],
  [{ loading: true, loaded: true, hasGroups: true }, 'loading'],
  [{ loading: false, loaded: false, hasGroups: false }, 'error'],
  [{ loading: false, loaded: true, hasGroups: false }, 'empty'],
  [{ loading: false, loaded: true, hasGroups: true }, 'list'],
  // Total failure on a refresh that keeps a stale list from before: still
  // 'list', not the false empty state and not blocked by the error view.
  [{ loading: false, loaded: false, hasGroups: true }, 'list'],
];

describe('groupsSectionView', () => {
  it.each(cases)('%j -> %s', (state, expected) => {
    expect(groupsSectionView(state)).toBe(expected);
  });
});
