// Which face the library offer has in Settings -> Library updates, from the
// Drive connection's state, for whoever is signed in. With no Drive there is no
// face: nothing asks a person to connect Drive for Eric's release (device
// library Phase 3, Task 1).
import { describe, it, expect } from 'vitest';
import { libraryOfferGate, libraryUpdatesShown, type OfferDriveState } from './libraryOfferGateLogic';

const drive = (over: Partial<OfferDriveState> = {}): OfferDriveState => ({
  signedIn: true, connected: false, status: 'disconnected', remembered: false, hasConnectedBefore: false, ...over,
});

describe('libraryOfferGate', () => {
  it('Drive connected: import', () => {
    expect(libraryOfferGate(drive({ connected: true, status: 'connected', remembered: true }))).toBe('import');
  });

  it('signed out: none, whatever the connection says', () => {
    expect(libraryOfferGate(drive({ signedIn: false }))).toBe('none');
    expect(libraryOfferGate(drive({ signedIn: false, remembered: null }))).toBe('none');
    expect(libraryOfferGate(drive({ signedIn: false, connected: true, status: 'connected', remembered: true }))).toBe('none');
  });

  it('any signed-in account with no grant: none (Drive connect lives in the Storage block alone)', () => {
    expect(libraryOfferGate(drive())).toBe('none');
  });

  it('waits while a grant restore is unsettled (page load, or back from consent)', () => {
    // Before the provider's restore starts, and while it runs.
    expect(libraryOfferGate(drive({ remembered: null, status: 'disconnected' }))).toBe('wait');
    expect(libraryOfferGate(drive({ remembered: null, status: 'connecting' }))).toBe('wait');
    expect(libraryOfferGate(drive({ remembered: true, status: 'connecting' }))).toBe('wait');
  });

  it('a connect in flight with no grant known: none until Drive is connected', () => {
    expect(libraryOfferGate(drive({ remembered: false, status: 'connecting' }))).toBe('none');
  });

  it('a failed connect or an unknown-grant probe failure: none', () => {
    expect(libraryOfferGate(drive({ remembered: false, status: 'error' }))).toBe('none');
    expect(libraryOfferGate(drive({ remembered: null, status: 'error', hasConnectedBefore: false }))).toBe('none');
  });

  it('a remembered grant whose refresh failed: none (the reconnect stripe owns that message)', () => {
    expect(libraryOfferGate(drive({ remembered: true, status: 'error' }))).toBe('none');
    expect(libraryOfferGate(drive({ remembered: null, status: 'error', hasConnectedBefore: true }))).toBe('none');
  });

  it('a build with no Drive OAuth: none', () => {
    expect(libraryOfferGate(drive({ status: 'unconfigured' }))).toBe('none');
  });
});

// Settings -> Library and storage: the sheet's summary and LibraryUpdatesSection
// ask the same question, so it is one function.
describe('libraryUpdatesShown', () => {
  const on = { switchOn: true, signedIn: true };

  it('shows on the switch, signed in, with Drive connected (the import face)', () => {
    expect(libraryUpdatesShown({ ...on, gate: 'import' })).toBe(true);
  });

  it('shows nothing while the grant restores or when the offer has no face', () => {
    expect(libraryUpdatesShown({ ...on, gate: 'wait' })).toBe(false);
    expect(libraryUpdatesShown({ ...on, gate: 'none' })).toBe(false);
  });

  it('shows nothing for a signed-in account on the switch with no Drive, whatever the connection is doing', () => {
    const noDrive = { signedIn: true, connected: false, hasConnectedBefore: false } as const;
    for (const status of ['disconnected', 'connecting', 'error'] as const) {
      const gate = libraryOfferGate({ ...noDrive, status, remembered: false });
      expect(libraryUpdatesShown({ ...on, gate })).toBe(false);
    }
  });

  it('shows nothing off the switch or signed out', () => {
    expect(libraryUpdatesShown({ switchOn: false, signedIn: true, gate: 'import' })).toBe(false);
    expect(libraryUpdatesShown({ switchOn: true, signedIn: false, gate: 'import' })).toBe(false);
  });
});
