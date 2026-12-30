import { describe, it, expect } from 'vitest';
import type { GrooveSyncSession } from '@/services/grooveSyncService';
import {
  offerKey, undismissedOffers, withDismissed, dismissOfferLabel, sessionControlRows, sessionControlState, sessionPill,
} from './grooveSyncSessionControlLogic';

const session = (over: Partial<GrooveSyncSession> = {}): GrooveSyncSession => ({
  groupId: 'g1', leaderId: 'eric', leaderName: 'Eric', startedAt: new Date(1000), lastActivityAt: new Date(1000),
  currentSong: null, participants: {}, songStartedAt: null, docId: 'eric', leadId: 'lead-a', ...over,
});

describe('offer dismissal', () => {
  it('keys an offer by band, leader and the Share that made it', () => {
    expect(offerKey(session())).toBe('g1:eric:lead-a');
    expect(offerKey(session({ leadId: 'lead-b' }))).not.toBe(offerKey(session()));
  });

  it('falls back to the start time for a session with no lead id', () => {
    const old = session({ leadId: undefined });
    expect(offerKey(old)).toBe('g1:eric:1000');
    expect(offerKey(session({ leadId: undefined, startedAt: new Date(2000) }))).not.toBe(offerKey(old));
  });

  it('hides a dismissed offer and nothing else', () => {
    const a = session();
    const b = session({ leaderId: 'ana', leaderName: 'Ana', docId: 'ana', leadId: 'lead-x' });
    const dismissed = withDismissed(new Set(), [a]);
    expect(undismissedOffers([a, b], dismissed)).toEqual([b]);
  });

  it('offers again when the same leader starts a new session', () => {
    const dismissed = withDismissed(new Set(), [session()]);
    const again = session({ leadId: 'lead-b', startedAt: new Date(5000) });
    expect(undismissedOffers([again], dismissed)).toEqual([again]);
  });

  it('keeps earlier dismissals and does not change the set it was given', () => {
    const first = withDismissed(new Set(), [session()]);
    const second = withDismissed(first, [session({ leaderId: 'ana', leadId: 'lead-x' })]);
    expect(first.size).toBe(1);
    expect(second.size).toBe(2);
  });

  it('names the dismiss for one leader and for several', () => {
    expect(dismissOfferLabel([session()])).toBe('Dismiss the offer to follow Eric');
    expect(dismissOfferLabel([session({ leaderName: '' })])).toBe('Dismiss the offer to follow Someone');
    expect(dismissOfferLabel([session(), session({ leaderId: 'ana' })])).toBe('Dismiss the offers to follow');
  });
});

describe('sessionControlRows', () => {
  const none = { leading: null, following: null, joinable: [] as GrooveSyncSession[] };

  it('is empty with no session and no offer', () => {
    expect(sessionControlRows('nav', none)).toEqual([]);
    expect(sessionControlState(none)).toBeNull();
  });

  it('gives a leader Stop Sharing on both surfaces, naming the band when known', () => {
    const input = { ...none, leading: { groupName: 'The Band' } };
    expect(sessionControlRows('nav', input)).toEqual([{ kind: 'stop', label: 'Stop Sharing with The Band' }]);
    expect(sessionControlRows('viewer', input)).toEqual([{ kind: 'stop', label: 'Stop Sharing with The Band' }]);
    expect(sessionControlRows('nav', { ...none, leading: { groupName: null } })[0].label).toBe('Stop Sharing');
    expect(sessionControlState(input)).toBe('leading');
  });

  it('gives a follower Return and Leave in the nav, and Leave alone in a viewer, whose toolbar has Return', () => {
    const input = { ...none, following: { viewUp: false } };
    expect(sessionControlRows('nav', input).map(r => r.kind)).toEqual(['return', 'leave']);
    expect(sessionControlRows('viewer', input).map(r => r.kind)).toEqual(['leave']);
    expect(sessionControlState(input)).toBe('following');
  });

  it('drops Return while the follower view is up', () => {
    expect(sessionControlRows('nav', { ...none, following: { viewUp: true } }).map(r => r.kind)).toEqual(['leave']);
  });

  it('lists every leader that can be followed, dismissed or not, while not following', () => {
    const a = session();
    const b = session({ leaderId: 'ana', leaderName: 'Ana', leadId: 'lead-x' });
    const rows = sessionControlRows('viewer', { ...none, joinable: [a, b] });
    expect(rows).toEqual([
      { kind: 'follow', label: 'Follow Eric', session: a },
      { kind: 'follow', label: 'Follow Ana', session: b },
    ]);
    expect(sessionControlState({ ...none, joinable: [a] })).toBe('offer');
  });

  it('offers no Follow while following', () => {
    const a = session();
    expect(sessionControlRows('nav', { ...none, following: { viewUp: false }, joinable: [a] }).map(r => r.kind)).toEqual(['return', 'leave']);
  });

  it('offers a leader no Follow for another band\'s session, on either surface', () => {
    const other = session({ groupId: 'g2', leaderId: 'ana', leaderName: 'Ana', docId: 'ana', leadId: 'lead-x' });
    const input = { leading: { groupName: 'The Band' }, following: null, joinable: [other] };
    expect(sessionControlRows('nav', input)).toEqual([{ kind: 'stop', label: 'Stop Sharing with The Band' }]);
    expect(sessionControlRows('viewer', input)).toEqual([{ kind: 'stop', label: 'Stop Sharing with The Band' }]);
    expect(sessionControlState(input)).toBe('leading');
  });

  it('reads Leading, with Stop first, for a leader who is also following', () => {
    const input = { leading: { groupName: null }, following: { viewUp: false }, joinable: [session()] };
    expect(sessionControlRows('nav', input).map(r => r.kind)).toEqual(['stop', 'return', 'leave']);
    expect(sessionControlRows('viewer', input).map(r => r.kind)).toEqual(['stop', 'leave']);
    expect(sessionControlState(input)).toBe('leading');
  });
});

describe('sessionPill', () => {
  const follow = (leaderName: string) => ({ kind: 'follow' as const, label: `Follow ${leaderName}`, session: session({ leaderName }) });

  it('is quiet and keeps the control\'s name while leading or following', () => {
    expect(sessionPill('leading', [{ kind: 'stop', label: 'Stop Sharing' }])).toEqual({ text: 'Leading', name: 'Groove Sync session', prominent: false });
    expect(sessionPill('following', [{ kind: 'leave', label: 'Leave session' }])).toEqual({ text: 'Following', name: 'Groove Sync session', prominent: false });
  });

  it('is prominent for an offer and names the one leader, in its text and its accessible name', () => {
    expect(sessionPill('offer', [follow('Eric')])).toEqual({ text: 'Follow Eric', name: 'Follow Eric', prominent: true });
  });

  it('reads Follow for two or more leaders, with a name that says what it offers', () => {
    expect(sessionPill('offer', [follow('Eric'), follow('Ana')])).toEqual({ text: 'Follow', name: 'Follow a leader', prominent: true });
  });
});
