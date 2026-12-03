/**
 * Every transition of the viewer's note badge (#288/#290, badge v3), ported
 * one-for-one from iOS's SongNoteBadgeStateTests.swift — including the rule
 * that is invisible in a screenshot: the auto-collapse timer runs ONLY from the
 * initial untouched state.
 *
 * v3 has no dismissed state — the first iOS device smoke showed an irreversible
 * x next to a reversible caret reads as inconsistent. Every control is now
 * reversible: twiddle toggles clamped/expanded, zip goes to the pill, the pill
 * tap comes back.
 *
 * The test names match the Swift ones deliberately. When one platform's badge
 * is changed, `rg` on a name here finds the other platform's assertion for the
 * same rule.
 */
import { describe, it, expect } from 'vitest';
import contract from '../../../tests/fixtures/gig-notes-contract.json';
import {
  BADGE_AUTO_COLLAPSE_MS,
  BADGE_CLAMPED_LINE_LIMIT,
  BADGE_EVENTS,
  BADGE_STAGES,
  EMPTY_BADGE_CONTENT,
  INITIAL_BADGE_STATE,
  badgeContent,
  badgeIdentity,
  badgeClockKey,
  badgePillLabel,
  badgeSections,
  badgeSummary,
  isBadgeContentEmpty,
  noteLineLimit,
  reduceBadge,
  scrollsNoteText,
  shouldArmAutoCollapse,
  showsNoteText,
  showsTwiddle,
  showsZipControl,
  twiddlePointsDown,
  type SongNoteBadgeEvent,
  type SongNoteBadgeState,
} from './songNoteBadgeLogic';

function reduce(
  state: SongNoteBadgeState,
  ...events: SongNoteBadgeEvent[]
): SongNoteBadgeState {
  return events.reduce(reduceBadge, state);
}

/** Every state reachable by tapping something, i.e. every state whose
 *  `hasInteracted` is true. */
function touchedStates(): SongNoteBadgeState[] {
  return [
    reduce(INITIAL_BADGE_STATE, 'toggleTapped'), // expanded
    reduce(INITIAL_BADGE_STATE, 'toggleTapped', 'toggleTapped'), // clamped again
    reduce(INITIAL_BADGE_STATE, 'zipTapped'), // pill
    reduce(INITIAL_BADGE_STATE, 'zipTapped', 'toggleTapped'), // clamped from the pill
  ];
}

describe('opening', () => {
  it('a song opens clamped with the clock running', () => {
    const state = INITIAL_BADGE_STATE;
    expect(state.stage).toBe('clamped');
    expect(state.hasInteracted).toBe(false);
    expect(shouldArmAutoCollapse(state)).toBe(true);
    expect(showsNoteText(state)).toBe(true);
    expect(showsTwiddle(state)).toBe(true);
    expect(showsZipControl(state)).toBe(true);
    expect(noteLineLimit(state)).toBe(2);
  });

  it('the clamp is two lines and the delay is three seconds', () => {
    // Pinned rather than left to the view: both numbers are the product
    // decision, not incidental styling.
    expect(BADGE_CLAMPED_LINE_LIMIT).toBe(2);
    expect(BADGE_AUTO_COLLAPSE_MS).toBe(3000);
  });

  it('the auto-collapse delay matches the cross-platform contract', () => {
    // The iOS half asserts the same fixture key against
    // SongNoteBadgeState.autoCollapseDelay (seconds, so it divides by 1000).
    expect(BADGE_AUTO_COLLAPSE_MS).toBe(contract.badgeAutoCollapseMs);
  });
});

describe('auto-collapse', () => {
  it('untouched badge collapses to the pill when the delay elapses', () => {
    const state = reduce(INITIAL_BADGE_STATE, 'autoCollapseElapsed');
    expect(state.stage).toBe('pill');
    expect(showsNoteText(state)).toBe(false);
    // The pill carries no zip — it is already zipped.
    expect(showsZipControl(state)).toBe(false);
  });

  it('the pill does not re-arm the clock', () => {
    const state = reduce(INITIAL_BADGE_STATE, 'autoCollapseElapsed');
    expect(shouldArmAutoCollapse(state)).toBe(false);
  });

  it('the timer never fires again once anything has been tapped', () => {
    // THE load-bearing rule, and the mutation guard for this file: flip the
    // `hasInteracted` half of reduceBadge's autoCollapseElapsed guard and this
    // goes red. The view cannot reliably cancel a pending timeout in every
    // case, so it fires the tick regardless and this must swallow it —
    // otherwise a badge someone deliberately expanded shrinks under them
    // seconds later.
    const expandedThenTicked = reduce(
      INITIAL_BADGE_STATE,
      'toggleTapped',
      'autoCollapseElapsed'
    );
    expect(expandedThenTicked.stage).toBe('expanded');

    for (const touched of touchedStates()) {
      const after = reduce(touched, 'autoCollapseElapsed');
      expect(after, `a tick changed a touched badge in stage ${touched.stage}`).toEqual(touched);
      expect(shouldArmAutoCollapse(after)).toBe(false);
    }
  });

  it('a touched clamped badge ignores the tick and never rearms', () => {
    // In v3 this state is genuinely reachable (expanded → twiddle → clamped,
    // or pill → tap → clamped), so the `hasInteracted` latch is doing visible
    // work: a badge the reader deliberately re-clamped must not collapse under
    // them three seconds later.
    const touchedClamped = reduce(INITIAL_BADGE_STATE, 'toggleTapped', 'toggleTapped');
    expect(touchedClamped.stage).toBe('clamped');
    expect(touchedClamped.hasInteracted).toBe(true);
    expect(shouldArmAutoCollapse(touchedClamped)).toBe(false);
    expect(
      reduceBadge(touchedClamped, 'autoCollapseElapsed'),
      'a tick collapsed a badge the reader had already touched'
    ).toEqual(touchedClamped);
  });
});

describe('twiddle / note text', () => {
  it('twiddle from clamped shows the whole note and flips direction', () => {
    expect(twiddlePointsDown(INITIAL_BADGE_STATE)).toBe(false);

    const expanded = reduce(INITIAL_BADGE_STATE, 'toggleTapped');
    expect(expanded.stage).toBe('expanded');
    expect(noteLineLimit(expanded), 'the whole note is unclamped').toBeNull();
    expect(scrollsNoteText(expanded), 'a tall note scrolls rather than burying the page').toBe(true);
    expect(twiddlePointsDown(expanded)).toBe(true);
    expect(showsZipControl(expanded)).toBe(true);
  });

  it('twiddle from the whole note returns to clamped, not the pill', () => {
    // v2 sent the second toggle to the pill; v3's twiddle is a strict
    // disclosure control. Getting out of the way entirely is the zip's job.
    const clamped = reduce(INITIAL_BADGE_STATE, 'toggleTapped', 'toggleTapped');
    expect(clamped.stage).toBe('clamped');
    expect(clamped.hasInteracted).toBe(true);
  });

  it('the twiddle is an involution on the open states', () => {
    const fromClamped = reduce(INITIAL_BADGE_STATE, 'toggleTapped', 'toggleTapped');
    expect(fromClamped.stage).toBe('clamped');
    const fromExpanded = reduce(
      INITIAL_BADGE_STATE,
      'toggleTapped',
      'toggleTapped',
      'toggleTapped'
    );
    expect(fromExpanded.stage).toBe('expanded');
  });

  it('pill tap reopens the clamped note', () => {
    const pill = reduce(INITIAL_BADGE_STATE, 'autoCollapseElapsed');
    expect(pill.stage).toBe('pill');

    const reopened = reduce(pill, 'toggleTapped');
    expect(reopened.stage, 'a pill reopens to the clamp, the badge’s resting reading state').toBe(
      'clamped'
    );
    expect(reopened.hasInteracted).toBe(true);
  });
});

describe('zip (collapse to pill)', () => {
  it('zip from clamped goes to the pill', () => {
    const state = reduce(INITIAL_BADGE_STATE, 'zipTapped');
    expect(state.stage).toBe('pill');
    expect(showsNoteText(state)).toBe(false);
  });

  it('zip from the whole note goes to the pill', () => {
    const state = reduce(INITIAL_BADGE_STATE, 'toggleTapped', 'zipTapped');
    expect(state.stage).toBe('pill');
  });

  it('zip is always recoverable in place', () => {
    // The v2 regression this version exists to fix: x had no way back within
    // the same viewing. Zip → tap must always reopen the note.
    const reopened = reduce(INITIAL_BADGE_STATE, 'zipTapped', 'toggleTapped');
    expect(reopened.stage).toBe('clamped');
    expect(showsNoteText(reopened)).toBe(true);
  });

  it('zip on the pill is a no-op', () => {
    const pill = reduce(INITIAL_BADGE_STATE, 'zipTapped');
    expect(reduce(pill, 'zipTapped')).toEqual(pill);
  });
});

describe('identity (what resets the badge)', () => {
  const mine = (docId: string, note: string) => badgeIdentity(docId, null, badgeContent(null, note));

  it('identity is stable for the same song and note', () => {
    expect(mine('id-1', 'capo 3')).toBe(mine('id-1', 'capo 3'));
  });

  it('identity changes when the note content changes', () => {
    expect(mine('id-1', 'capo 3')).not.toBe(mine('id-1', 'capo 5'));
  });

  it('identity changes when the song changes', () => {
    expect(mine('id-1', 'capo 3')).not.toBe(mine('id-2', 'capo 3'));
  });

  it('identity cannot be forged by a note that looks like a doc ID', () => {
    // Naive concatenation would make ("a", "bc") and ("ab", "c") the same
    // badge, so a note could inherit another song's zipped-away state.
    expect(mine('a', 'bc')).not.toBe(mine('ab', 'c'));
  });
});

describe('the auto-collapse clock vs the open editor', () => {
  const identity = badgeIdentity('id-1', null, badgeContent(null, 'capo 3'));

  it('the clock restarts when the editor closes', () => {
    // Without this the clock is keyed to the note text alone, so every
    // debounced autosave while the editor is open restarts it from the
    // reader's last typing pause — and the badge collapses moments after the
    // editor closes, before anyone has looked at it.
    expect(badgeClockKey(identity, true)).not.toBe(badgeClockKey(identity, false));
  });

  it('the clock also restarts when the note changes', () => {
    expect(badgeClockKey(identity, false)).not.toBe(
      badgeClockKey(badgeIdentity('id-1', null, badgeContent(null, 'capo 5')), false)
    );
  });

  it('opening and closing the editor does not reset the badge', () => {
    // The reset is keyed to identity, the clock to identity + the editor.
    // Folding the editor into identity would make a no-op visit to the editor
    // yank a zipped badge back open.
    expect(badgeIdentity('id-1', null, badgeContent(null, 'capo 3'))).toBe(
      badgeIdentity('id-1', null, badgeContent(null, 'capo 3'))
    );
  });
});

describe('both tiers on the badge (#290)', () => {
  it('a band-only note still gives the badge something to show', () => {
    // The bug Nico hit on iOS: a setlist note existed, the song opened from the
    // setlist, and no badge appeared because the badge only ever asked about
    // the private note.
    const content = badgeContent('skip the second chorus', null);
    expect(isBadgeContentEmpty(content)).toBe(false);
    expect(badgeSections(content).map((s) => s.tier)).toEqual(['band']);
    expect(badgeSections(content)[0].text).toBe('skip the second chorus');
  });

  it('band sits above mine when both exist', () => {
    // Same order as the editor stack. A player glancing at the stand must never
    // have to work out which block is which.
    const content = badgeContent('Eric takes the bridge', 'capo 3');
    expect(badgeSections(content).map((s) => s.tier)).toEqual(['band', 'mine']);
    expect(badgeSections(content).map((s) => s.text)).toEqual([
      'Eric takes the bridge',
      'capo 3',
    ]);
  });

  it('the order comes from the shared stacking contract', () => {
    const content = badgeContent('band text', 'mine text');
    expect(badgeSections(content).map((s) => s.tier)).toEqual(contract.stacking.order);
  });

  it('the setlist note is always attributed and a lone private note is not', () => {
    // Unattributed shared text reads as your own — the one thing this badge
    // must not do. A lone private note keeps the pre-#290 look.
    expect(badgeSections(badgeContent('swing the head', null)).map((s) => s.showsLabel)).toEqual([
      true,
    ]);
    expect(badgeSections(badgeContent(null, 'capo 3')).map((s) => s.showsLabel)).toEqual([false]);
    expect(
      badgeSections(badgeContent('swing the head', 'capo 3')).map((s) => s.showsLabel),
      'stacked blocks are labelled as a pair or neither reads as anything'
    ).toEqual([true, true]);
  });

  it('nothing written anywhere means no badge', () => {
    expect(isBadgeContentEmpty(EMPTY_BADGE_CONTENT)).toBe(true);
    expect(
      isBadgeContentEmpty(badgeContent('   ', '\n\t ')),
      'a whitespace-only note would draw an empty chip over the music'
    ).toBe(true);
  });

  it('the clamp is a budget for the whole chip, not per block', () => {
    const state = INITIAL_BADGE_STATE;
    expect(noteLineLimit(state, 1)).toBe(2);
    expect(noteLineLimit(state, 2)).toBe(1);
    expect(
      noteLineLimit(state),
      'the single-block clamp is the one a lone private note already used'
    ).toBe(noteLineLimit(state, 1));

    const expanded = reduce(INITIAL_BADGE_STATE, 'toggleTapped');
    expect(noteLineLimit(expanded, 2), 'expanded is where a long note is read').toBeNull();
    expect(noteLineLimit(expanded, 1)).toBeNull();
  });
});

describe('identity across both tiers (#290)', () => {
  const both = (band: string, mine: string, item = 'setlist-1/item-1') =>
    badgeIdentity('id-1', item, badgeContent(band, mine));

  it('a changed setlist note resurrects a dismissed badge', () => {
    // The load-bearing case for a SHARED note: a bandmate edits it while the
    // song is open, and a badge the reader had zipped to a pill has to come
    // back carrying the new instruction. Nothing else can tell them.
    expect(
      both('skip the second chorus', 'capo 3'),
      'a band-note edit left the badge collapsed and stale'
    ).not.toBe(both('take it out after the head', 'capo 3'));
  });

  it('a changed private note still resurrects the badge with a setlist note present', () => {
    expect(both('skip the second chorus', 'capo 3')).not.toBe(
      both('skip the second chorus', 'capo 5')
    );
  });

  it('identity is stable when neither note moved', () => {
    expect(both('skip the second chorus', 'capo 3')).toBe(both('skip the second chorus', 'capo 3'));
  });

  it('the same song in two setlist slots is two badges', () => {
    // A tune can sit in two adjacent slots carrying two different setlist notes;
    // the song's doc ID does not change on that page-through.
    expect(both('skip the second chorus', 'capo 3', 'setlist-1/item-1')).not.toBe(
      both('skip the second chorus', 'capo 3', 'setlist-1/item-2')
    );
  });

  it('the two tiers cannot be confused for each other', () => {
    // Naive concatenation would make a band-only note and a private-only note
    // with the same text the same badge, so moving text between tiers would
    // leave a collapsed badge collapsed.
    expect(badgeIdentity('id-1', null, badgeContent('capo 3', ''))).not.toBe(
      badgeIdentity('id-1', null, badgeContent('', 'capo 3'))
    );
  });
});

describe('spoken forms', () => {
  it('always names the tier, even for a lone private note', () => {
    // A screen reader has no stacking order to read attribution from.
    expect(badgeSummary(badgeContent(null, 'capo 3'))).toBe('My note: capo 3');
    expect(badgeSummary(badgeContent('swing it', 'capo 3'))).toBe(
      'Setlist note: swing it. My note: capo 3'
    );
  });

  it('leads with the unsaved warning rather than burying it', () => {
    // Trailing, a long note would push it out of earshot — and this is the part
    // that changes what the reader should do next.
    expect(badgeSummary(badgeContent(null, 'capo 3'), true)).toBe('Not saved. My note: capo 3');
    expect(badgePillLabel(badgeContent(null, 'capo 3'), true)).toMatch(/^Not saved\./);
  });

  it('the pill says how many notes are behind it', () => {
    expect(badgePillLabel(badgeContent(null, 'capo 3'))).toBe(
      'My note about this song. Tap to read it.'
    );
    expect(badgePillLabel(badgeContent('swing it', null))).toBe(
      'Setlist note about this song. Tap to read it.'
    );
    expect(badgePillLabel(badgeContent('swing it', 'capo 3'))).toBe(
      'Notes about this song. Tap to read them.'
    );
  });
});

describe('whole-machine sanity', () => {
  function walk(visit: (state: SongNoteBadgeState) => void): Set<string> {
    const seen = new Set<string>();
    const visited = new Set<string>();
    const frontier: SongNoteBadgeState[] = [INITIAL_BADGE_STATE];

    while (frontier.length > 0) {
      const state = frontier.pop()!;
      const fingerprint = `${state.stage}|${state.hasInteracted}`;
      if (visited.has(fingerprint)) continue;
      visited.add(fingerprint);
      seen.add(state.stage);
      visit(state);
      for (const event of BADGE_EVENTS) frontier.push(reduceBadge(state, event));
    }
    return seen;
  }

  it('every stage is reachable and every event is total', () => {
    // No event may trap the badge in a state the view cannot render, and every
    // stage the type declares must be something a reader can get to.
    expect([...walk(() => {})].sort()).toEqual([...BADGE_STAGES].sort());
  });

  it('no event ever hides the badge entirely', () => {
    // v3's contract: there is no dismissed state. Whatever the reader taps,
    // something (note or pill) is always on screen to tap again.
    walk((state) => {
      expect(
        showsNoteText(state) || state.stage === 'pill',
        `reached a state with nothing on screen: ${JSON.stringify(state)}`
      ).toBe(true);
    });
  });
});
