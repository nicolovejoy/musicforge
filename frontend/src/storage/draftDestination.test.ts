import { describe, expect, it } from 'vitest';
import { resolveDraftDestination, type DraftDestinationInput } from './draftDestination';

const unknown: DraftDestinationInput = {
  signedIn: true, status: 'error', remembered: null,
  hasConnectedBefore: false, driveAvailable: false,
};

describe('draft destination at creation (#512)', () => {
  it('lets a never-connected user create when the backend is unreachable', () => {
    expect(resolveDraftDestination(unknown)).toEqual({ kind: 'create', destination: 'firestore' });
  });
  it('refuses to guess for a previously connected user during an outage', () => {
    expect(resolveDraftDestination({ ...unknown, hasConnectedBefore: true }))
      .toEqual({ kind: 'cannot-create', reason: 'drive-unavailable' });
  });
  it.each([false, true])('server absence overrides the local hint %s', (hasConnectedBefore) => {
    expect(resolveDraftDestination({ ...unknown, remembered: false, hasConnectedBefore }))
      .toEqual({ kind: 'create', destination: 'firestore' });
  });
  it.each([false, true])('server presence overrides the local hint %s', (hasConnectedBefore) => {
    expect(resolveDraftDestination({ ...unknown, remembered: true, hasConnectedBefore, driveAvailable: true }))
      .toEqual({ kind: 'create', destination: 'drive' });
  });
  it('never substitutes Firestore for a known grant without access', () => {
    expect(resolveDraftDestination({ ...unknown, remembered: true }))
      .toEqual({ kind: 'cannot-create', reason: 'drive-unavailable' });
  });
  it.each([null, false, true])('unconfigured builds keep normal drafts (grant %s)', (remembered) => {
    expect(resolveDraftDestination({ ...unknown, status: 'unconfigured', remembered, hasConnectedBefore: true }))
      .toEqual({ kind: 'create', destination: 'firestore' });
  });
  it('refuses every destination without an owner', () => {
    expect(resolveDraftDestination({ ...unknown, signedIn: false, status: 'unconfigured' }))
      .toEqual({ kind: 'cannot-create', reason: 'signed-out' });
  });
});
