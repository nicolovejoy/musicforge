/**
 * The viewer's note badge: a quiet mark that opens a card on a tap and never
 * opens by itself (ruled 2026-12-18).
 */
import { describe, it, expect } from 'vitest';
import contract from '../../../tests/fixtures/gig-notes-contract.json';
import { VIEWER_BELOW_PILL_TOP_CLASS } from '@/components/joinBadgeLogic';
import {
  VIEWER_NOTE_BADGE_PLACE,
  VIEWER_PILL_BORDER,
  VIEWER_PILL_GEOMETRY,
  VIEWER_TOOLBAR_PLACE,
} from '@/utils/viewerToolbarLogic';
import {
  BADGE_CARD_TOP_CLASS,
  BADGE_CLOSE_LABEL,
  BADGE_EVENTS,
  BADGE_STAGES,
  EMPTY_BADGE_CONTENT,
  INITIAL_BADGE_STATE,
  badgeContent,
  badgeIdentity,
  badgeMarkLabel,
  badgeSections,
  badgeSummary,
  badgeTierLabel,
  isBadgeContentEmpty,
  reduceBadge,
  showsNoteCard,
  type SongNoteBadgeState,
} from './songNoteBadgeLogic';

describe('opening', () => {
  it('a song opens with the mark alone', () => {
    expect(INITIAL_BADGE_STATE).toEqual({ stage: 'mark' });
    expect(showsNoteCard(INITIAL_BADGE_STATE)).toBe(false);
  });
});

describe('the mark and the card', () => {
  it('a tap on the mark opens the card and a second tap closes it', () => {
    const open = reduceBadge(INITIAL_BADGE_STATE, 'markTapped');
    expect(open.stage).toBe('open');
    expect(showsNoteCard(open)).toBe(true);
    expect(reduceBadge(open, 'markTapped').stage).toBe('mark');
  });

  it('Close and a press outside both close an open card', () => {
    const open = reduceBadge(INITIAL_BADGE_STATE, 'markTapped');
    expect(reduceBadge(open, 'closeTapped').stage).toBe('mark');
    expect(reduceBadge(open, 'pressedOutside').stage).toBe('mark');
  });

  it('nothing but a tap on the mark opens the card', () => {
    for (const event of BADGE_EVENTS) {
      if (event === 'markTapped') continue;
      expect(reduceBadge(INITIAL_BADGE_STATE, event).stage).toBe('mark');
    }
  });

  it('Escape, Close and a press outside each close an open card', () => {
    const open = reduceBadge(INITIAL_BADGE_STATE, 'markTapped');
    expect(open.stage).toBe('open');
    for (const event of ['escapePressed', 'closeTapped', 'pressedOutside'] as const) {
      expect(reduceBadge(open, event).stage).toBe('mark');
    }
  });

  it('the Close button is named', () => {
    expect(BADGE_CLOSE_LABEL).toBe('Close the note');
  });

  it('the card starts 8 px below the pill, at every width', () => {
    const rem = (value: string) => Number(/([\d.]+)rem\)?$/.exec(value)![1]);
    const pillTop = rem(VIEWER_TOOLBAR_PLACE.top); // 1.5rem below the safe area
    const markTop = rem(VIEWER_NOTE_BADGE_PLACE.top); // 1rem below it
    // The pill's height: its 56 px button (`overflowTrigger`, the last button
    // with no gap after it), p-1 (4 px, in rem) and the border of
    // `VIEWER_PILL_BORDER` (2 px, not scaled) on each side.
    const button = VIEWER_PILL_GEOMETRY.overflowTrigger;
    expect(VIEWER_PILL_GEOMETRY.slot - button).toBe(6); // the gap, as documented
    const border = Number(/border-(\d+)/.exec(VIEWER_PILL_BORDER)![1]);
    const padding = 4;
    const pillBottomPx = (root: number) => pillTop * root + ((button + 2 * padding) * root) / 16 + 2 * border;
    const offset = Number(/^top-\[([\d.]+)rem\]$/.exec(BADGE_CARD_TOP_CLASS)![1]);
    // The card's top below the safe area is the mark's top plus the offset.
    expect(markTop + offset).toBe(6.25);
    expect(`top-[${markTop + offset}rem]`).toBe(VIEWER_BELOW_PILL_TOP_CLASS);
    expect((markTop + offset) * 16 - pillBottomPx(16)).toBe(8);
    expect((markTop + offset) * 20).toBeGreaterThan(pillBottomPx(20));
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
    // badge, so a note could inherit another song's open card.
    expect(mine('a', 'bc')).not.toBe(mine('ab', 'c'));
  });
});

describe('both tiers on the badge (#290)', () => {
  it('a band-only note still gives the badge something to show', () => {
    // The bug Nico hit once: a setlist note existed, the song opened from the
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
});

describe('identity across both tiers (#290)', () => {
  const both = (band: string, mine: string, item = 'setlist-1/item-1') =>
    badgeIdentity('id-1', item, badgeContent(band, mine));

  it('a changed setlist note is a new badge', () => {
    // A SHARED note can change while the song is open (a bandmate edits it);
    // the badge resets to the mark rather than keep a card open on old text.
    expect(
      both('skip the second chorus', 'capo 3'),
      'a band-note edit kept the old badge'
    ).not.toBe(both('take it out after the head', 'capo 3'));
  });

  it('a changed private note is a new badge with a setlist note present', () => {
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
    // with the same text the same badge.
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
    expect(badgeMarkLabel(badgeContent(null, 'capo 3'), true)).toMatch(/^Not saved\./);
  });

  it('the card names each tier in full, uppercased', () => {
    expect(badgeTierLabel('band')).toBe('SETLIST NOTE');
    expect(badgeTierLabel('mine')).toBe('MY NOTE');
  });

  it('the mark says how many notes are behind it', () => {
    expect(badgeMarkLabel(badgeContent(null, 'capo 3'))).toBe(
      'My note about this song. Tap to read it.'
    );
    expect(badgeMarkLabel(badgeContent('swing it', null))).toBe(
      'Setlist note about this song. Tap to read it.'
    );
    expect(badgeMarkLabel(badgeContent('swing it', 'capo 3'))).toBe(
      'Notes about this song. Tap to read them.'
    );
  });
});

describe('whole-machine sanity', () => {
  it('every stage is reachable and every event is total', () => {
    const seen = new Set<string>();
    const frontier: SongNoteBadgeState[] = [INITIAL_BADGE_STATE];
    while (frontier.length > 0) {
      const state = frontier.pop()!;
      if (seen.has(state.stage)) continue;
      seen.add(state.stage);
      for (const event of BADGE_EVENTS) {
        const next = reduceBadge(state, event);
        expect(BADGE_STAGES, `${state.stage} + ${event} left the machine`).toContain(next.stage);
        frontier.push(next);
      }
    }
    expect([...seen].sort()).toEqual([...BADGE_STAGES].sort());
  });
});
