import { describe, expect, it } from 'vitest';
import { RETURN_TO_SESSION_COPY, returnButtonLabel, showReturnToSession } from './grooveSyncReturnLogic';

describe('returnButtonLabel (#825)', () => {
  it("names the leader whose session it returns to", () => {
    expect(returnButtonLabel('Nico')).toBe("Return to Nico's session");
  });

  it('falls back to a plain "Return to session" with no name', () => {
    expect(returnButtonLabel(undefined)).toBe('Return to session');
    expect(returnButtonLabel('')).toBe('Return to session');
  });
});

describe('showReturnToSession (#825)', () => {
  it('shows only while following with the follower view minimized', () => {
    expect(showReturnToSession(true, false)).toBe(true);
    expect(showReturnToSession(true, true)).toBe(false);
    expect(showReturnToSession(false, false)).toBe(false);
    expect(showReturnToSession(undefined, undefined)).toBe(false);
  });
});

describe('RETURN_TO_SESSION_COPY (#825)', () => {
  it('keeps the nav pill word and the ⋯ menu row text', () => {
    expect(RETURN_TO_SESSION_COPY.navText).toBe('Return');
    expect(RETURN_TO_SESSION_COPY.menuText).toBe('Return to session');
  });
});
