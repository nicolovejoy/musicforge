import { describe, it, expect } from 'vitest';
import { canMoveToDrive, driveWaitLine, noDriveGrantKnown, reconnectNeeded, showReconnectStripe, visibleDriveListError } from './driveReconnectLogic';

describe('reconnectNeeded (#481)', () => {
  it('is true only for an error after the device was connected', () => {
    expect(reconnectNeeded('error', true)).toBe(true);
    expect(reconnectNeeded('error', false)).toBe(false);
    expect(reconnectNeeded('connected', true)).toBe(false);
    expect(reconnectNeeded('disconnected', true)).toBe(false);
    expect(reconnectNeeded('connecting', true)).toBe(false);
  });
});

it('unknown grants show reconnect only with a historical hint', () => {
  expect(reconnectNeeded('error', null, false)).toBe(false);
  expect(reconnectNeeded('error', null, true)).toBe(true);
  expect(reconnectNeeded('error', false, true)).toBe(false);
});

describe('noDriveGrantKnown (#1096)', () => {
  it('is true for a failed probe with no sign the account ever had a grant', () => {
    // Offline, an account that never connected Drive: the token call fails as
    // a network error, so the status is error and the server never answered.
    expect(noDriveGrantKnown('error', null, false)).toBe(true);
  });
  it('is false once there is any sign of a grant, or the probe is not a failed one', () => {
    expect(noDriveGrantKnown('error', true, false)).toBe(false);
    expect(noDriveGrantKnown('error', null, true)).toBe(false);
    expect(noDriveGrantKnown('connecting', null, false)).toBe(false);
    expect(noDriveGrantKnown('connected', true, true)).toBe(false);
    expect(noDriveGrantKnown('disconnected', false, false)).toBe(false);
  });
  it('never overlaps with reconnectNeeded', () => {
    for (const remembered of [true, false, null] as const) {
      for (const hint of [true, false]) {
        expect(noDriveGrantKnown('error', remembered, hint) && reconnectNeeded('error', remembered, hint)).toBe(false);
      }
    }
  });
});

describe('driveWaitLine (#1096)', () => {
  const held = { isOwner: true, driveListed: false, reconnectNeeded: false, noDriveGrant: false };
  it('says it is waiting while an owner\'s Drive list is not in', () => {
    expect(driveWaitLine(held)).toBe('waiting');
  });
  it('says to reconnect when the held list needs a reconnect', () => {
    expect(driveWaitLine({ ...held, reconnectNeeded: true })).toBe('reconnect');
  });
  it('says nothing to an account with no Drive: there is no list to wait for', () => {
    expect(driveWaitLine({ ...held, noDriveGrant: true })).toBeNull();
  });
  it('says nothing once the list is in, or to a reader who is not the owner', () => {
    expect(driveWaitLine({ ...held, driveListed: true })).toBeNull();
    expect(driveWaitLine({ ...held, isOwner: false })).toBeNull();
  });
});

describe('showReconnectStripe', () => {
  it("shows on Home (the catalog's page since #1019) and SongForge only", () => {
    expect(showReconnectStripe('/')).toBe(true);
    // The catalog's address redirects to `/` and never renders a frame of its own.
    expect(showReconnectStripe('/browse')).toBe(false);
    expect(showReconnectStripe('/songforge')).toBe(true);
    expect(showReconnectStripe('/settings')).toBe(false);
    expect(showReconnectStripe('/setlists')).toBe(false);
    expect(showReconnectStripe('/history')).toBe(false);
  });
  it('never shows while the device is offline: Drive is connected, only the network is gone', () => {
    expect(showReconnectStripe('/', false)).toBe(false);
    expect(showReconnectStripe('/songforge', false)).toBe(false);
    expect(showReconnectStripe('/', true)).toBe(true);
  });
});

describe('visibleDriveListError (#491)', () => {
  it('suppresses the list-failure banner while reconnect is needed', () => {
    expect(visibleDriveListError('boom', true)).toBeNull();
  });
  it('shows the list-failure banner for a non-auth failure', () => {
    expect(visibleDriveListError('boom', false)).toBe('boom');
  });
  it('passes through null unchanged either way', () => {
    expect(visibleDriveListError(null, true)).toBeNull();
    expect(visibleDriveListError(null, false)).toBeNull();
  });
});

describe('canMoveToDrive', () => {
  it('offers the move on an unsaved Firestore draft while connected', () => {
    expect(canMoveToDrive({ source: 'firestore', catalogStatus: 'draft' }, 'connected')).toBe(true);
    expect(canMoveToDrive({ source: 'firestore', catalogStatus: undefined }, 'connected')).toBe(true);
  });
  it('refuses a Drive draft, a catalog-saved draft, or a disconnected store', () => {
    expect(canMoveToDrive({ source: 'drive', catalogStatus: 'draft' }, 'connected')).toBe(false);
    expect(canMoveToDrive({ source: 'firestore', catalogStatus: 'saved' }, 'connected')).toBe(false);
    expect(canMoveToDrive({ source: 'firestore', catalogStatus: 'draft' }, 'error')).toBe(false);
  });
});
