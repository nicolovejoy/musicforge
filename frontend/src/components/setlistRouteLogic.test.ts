import { describe, expect, it } from 'vitest';
import { setlistReadFailureOutcome } from './setlistRouteLogic';

// The read behind /setlist/:id when there is no route state (a reload of a
// direct link, a link from Browse or after a Copy). Offline, Firestore's getDoc
// answers from the device's cache, and when the cache does not hold the
// setlist it rejects with `unavailable` ("the client is offline"). That is not
// "no such setlist", so the route must not send the person away.
describe('setlistReadFailureOutcome', () => {
  it('stays on the route when Firestore says the client is offline', () => {
    const err = { code: 'unavailable', message: 'Failed to get document because the client is offline.' };
    expect(setlistReadFailureOutcome(err, true)).toBe('offline');
  });

  it('stays on the route for any failure while the browser says it is offline', () => {
    expect(setlistReadFailureOutcome(new Error('boom'), false)).toBe('offline');
    expect(setlistReadFailureOutcome({ code: 'permission-denied' }, false)).toBe('offline');
  });

  it('leaves for a refusal or any other failure while online, as before', () => {
    expect(setlistReadFailureOutcome({ code: 'permission-denied' }, true)).toBe('leave');
    expect(setlistReadFailureOutcome(new Error('boom'), true)).toBe('leave');
    expect(setlistReadFailureOutcome(null, true)).toBe('leave');
    expect(setlistReadFailureOutcome('unavailable', true)).toBe('leave');
  });

  it('treats an unknown browser state as online', () => {
    expect(setlistReadFailureOutcome({ code: 'permission-denied' }, undefined)).toBe('leave');
    expect(setlistReadFailureOutcome({ code: 'unavailable' }, undefined)).toBe('offline');
  });
});
