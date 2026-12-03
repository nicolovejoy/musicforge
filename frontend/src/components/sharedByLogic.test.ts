import { describe, expect, it } from 'vitest';
import { readerName, sharedByLine } from './sharedByLogic';

describe('readerName (#1095)', () => {
  it('prefers the name the person gave at onboarding (the profile)', () => {
    expect(readerName({ profileName: 'Pat Example', authName: null, email: 'pat@example.com' })).toBe('Pat Example');
  });

  it('prefers the profile name over the sign-in provider name', () => {
    expect(readerName({ profileName: 'Nico', authName: 'Nicolas L', email: 'n@x.org' })).toBe('Nico');
  });

  it('falls back to the sign-in name, then the address, then "you"', () => {
    expect(readerName({ profileName: undefined, authName: 'Nico', email: 'n@x.org' })).toBe('Nico');
    expect(readerName({ profileName: '', authName: null, email: 'n@x.org' })).toBe('n@x.org');
    expect(readerName({ profileName: '  ', authName: undefined, email: undefined })).toBe('you');
  });
});

describe('sharedByLine (#1095)', () => {
  it('names the owner and the reader', () => {
    expect(sharedByLine('Nico Lovejoy', 'Walk Rig')).toBe(
      "Shared by Nico Lovejoy. You're signed in as Walk Rig, so this setlist is read-only here.",
    );
  });

  it('names an unknown owner as another MusicForge user', () => {
    expect(sharedByLine(null, 'Walk Rig')).toBe(
      "Shared by another MusicForge user. You're signed in as Walk Rig, so this setlist is read-only here.",
    );
  });
});
