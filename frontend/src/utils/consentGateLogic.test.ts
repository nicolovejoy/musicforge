import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import terms from '@/content/terms.json';
import {
  HEARD_CHOICES,
  TERMS_VERSION,
  buildHeardAbout,
  consentNeed,
  initialEmailOptIn,
} from './consentGateLogic';

// Bump both together, and consentVersion in terms.json, when the meaning of
// the terms changes. PINNED_HASH catches an edit nobody remembered to version.
const PINNED_VERSION = '1';
const PINNED_HASH = '747d9448e065';

describe('consentNeed', () => {
  it('is none with no profile (onboarding owns the screen)', () => {
    expect(consentNeed(null, false)).toBe('none');
  });

  it('is first when no valid version is stored', () => {
    expect(consentNeed({}, false)).toBe('first');
    expect(consentNeed({ acceptedTermsVersion: null }, false)).toBe('first');
    expect(consentNeed({ acceptedTermsVersion: 7 }, false)).toBe('first');
  });

  it('is renew when an older version is stored', () => {
    expect(consentNeed({ acceptedTermsVersion: 'old' }, false)).toBe('renew');
  });

  it('is renew when a version below the build is stored', () => {
    const below = String(Number(TERMS_VERSION) - 1);
    expect(consentNeed({ acceptedTermsVersion: below }, false)).toBe('renew');
  });

  it('is none when the current version is stored', () => {
    expect(consentNeed({ acceptedTermsVersion: TERMS_VERSION }, false)).toBe('none');
  });

  it('is none when a version above the build is stored (an older cached build)', () => {
    const above = String(Number(TERMS_VERSION) + 1);
    expect(consentNeed({ acceptedTermsVersion: above }, false)).toBe('none');
  });

  it('is none once passed this session', () => {
    expect(consentNeed({}, true)).toBe('none');
    expect(consentNeed({ acceptedTermsVersion: 'old' }, true)).toBe('none');
  });
});

describe('buildHeardAbout', () => {
  it('is null without a valid choice', () => {
    expect(buildHeardAbout(null, 'x')).toBeNull();
    expect(buildHeardAbout('nope', '')).toBeNull();
  });

  it('trims the detail', () => {
    expect(buildHeardAbout('friend', '  Pat  ')).toEqual({ choice: 'friend', detail: 'Pat' });
  });

  it('caps the detail at 200 characters', () => {
    expect(buildHeardAbout('friend', 'a'.repeat(300))?.detail.length).toBe(200);
  });

  it('drops the detail for a choice with no detail box', () => {
    expect(buildHeardAbout('sam-camp', 'ignored')).toEqual({ choice: 'sam-camp', detail: '' });
  });
});

describe('initialEmailOptIn', () => {
  it('is on only for a stored literal true', () => {
    expect(initialEmailOptIn(undefined)).toBe(false);
    expect(initialEmailOptIn({})).toBe(false);
    expect(initialEmailOptIn({ productUpdates: false })).toBe(false);
    expect(initialEmailOptIn({ productUpdates: 'true' })).toBe(false);
    expect(initialEmailOptIn({ productUpdates: true })).toBe(true);
  });
});

describe('HEARD_CHOICES', () => {
  it('has the fixed ids in the fixed order', () => {
    expect(HEARD_CHOICES.map((c) => c.id)).toEqual(['friend', 'sam-camp', 'website', 'web-search']);
  });

  it('names no person in a label', () => {
    for (const c of HEARD_CHOICES) expect(c.label).not.toMatch(/eric|nico/i);
  });
});

describe('terms pin', () => {
  it('ties the terms text to consentVersion', () => {
    const hash = createHash('sha256')
      .update(JSON.stringify([terms.sections, terms.privacySections]))
      .digest('hex')
      .slice(0, 12);
    expect(
      hash,
      'The terms text changed. If the meaning changed, bump consentVersion in terms.json (everyone is asked to agree again). Then update both constants here.',
    ).toBe(PINNED_HASH);
    expect(terms.consentVersion).toBe(PINNED_VERSION);
  });
});
