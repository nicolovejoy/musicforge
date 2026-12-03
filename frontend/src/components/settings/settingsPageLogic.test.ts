import { describe, it, expect } from 'vitest';
import {
  identityLine,
  chartOptionsSummary,
  bandsSummary,
  ABOUT_SUMMARY,
  ACCOUNT_SUMMARY,
  librarySummary,
} from './settingsPageLogic';

describe('identityLine', () => {
  it('joins display name and email with a middot', () => {
    expect(identityLine({ displayName: 'Nico', email: 'owner@example.com' })).toBe('Nico · owner@example.com');
  });
  it('falls back to the email alone when there is no display name', () => {
    expect(identityLine({ displayName: null, email: 'owner@example.com' })).toBe('owner@example.com');
  });
  it('falls back to the display name alone when there is no email', () => {
    expect(identityLine({ displayName: 'Nico', email: null })).toBe('Nico');
  });
  it('is empty for a null user or an empty profile', () => {
    expect(identityLine(null)).toBe('');
    expect(identityLine({ displayName: '', email: '' })).toBe('');
  });
});

describe('chartOptionsSummary', () => {
  it('reports note names, chord style and listen service', () => {
    expect(chartOptionsSummary(false, false, 'youtube')).toBe(
      'Note names off · Chords every bar · YouTube',
    );
  });
  it('reads the Apple Music label', () => {
    expect(chartOptionsSummary(true, true, 'appleMusic')).toBe(
      'Note names on · Chords on change · Apple Music',
    );
  });
  it('has no toolbar segment and no Melody 8vb segment', () => {
    const text = chartOptionsSummary(true, true, 'youtube', 'Bb', true);
    expect(text).not.toMatch(/toolbar/i);
    expect(text).not.toContain('Melody');
  });
  // #197: the written-pitch segment follows the sheet's row order and exists
  // only for a transposing instrument.
  it('adds "Written pitch" for a transposing instrument with the setting on', () => {
    expect(chartOptionsSummary(false, false, 'youtube', 'Bb', true)).toBe(
      'Note names off · Chords every bar · Written pitch · YouTube',
    );
  });
  it('adds "Concert pitch" for a transposing instrument with the setting off', () => {
    expect(chartOptionsSummary(false, false, 'youtube', 'Eb', false)).toBe(
      'Note names off · Chords every bar · Concert pitch · YouTube',
    );
  });
  it('adds no pitch segment for a C instrument, on or off', () => {
    expect(chartOptionsSummary(false, false, 'youtube', 'C', true)).not.toMatch(/pitch/);
    expect(chartOptionsSummary(false, false, 'youtube', 'C', false)).not.toMatch(/pitch/);
  });

  // #987: the layout and hide-lyrics preferences add a segment each, only when
  // set, before the Listen label. Neither set leaves today's text unchanged.
  it('is unchanged when the layout is Spacious and lyrics are shown', () => {
    expect(chartOptionsSummary(false, false, 'youtube', 'C', true, { chartLayout: 'spacious', hideLyrics: false })).toBe(
      chartOptionsSummary(false, false, 'youtube'),
    );
    expect(chartOptionsSummary(false, false, 'youtube', 'C', true, {})).toBe(
      'Note names off · Chords every bar · YouTube',
    );
  });
  it('adds "Compact layout" for Compact and "Extra compact layout" for Extra compact', () => {
    expect(chartOptionsSummary(false, false, 'youtube', 'C', true, { chartLayout: 'compact' })).toBe(
      'Note names off · Chords every bar · Compact layout · YouTube',
    );
    expect(chartOptionsSummary(false, false, 'youtube', 'C', true, { chartLayout: 'extraCompact' })).toBe(
      'Note names off · Chords every bar · Extra compact layout · YouTube',
    );
  });
  it('adds "Lyrics hidden" after the layout segment when set', () => {
    expect(chartOptionsSummary(false, false, 'youtube', 'Bb', true, { chartLayout: 'compact', hideLyrics: true })).toBe(
      'Note names off · Chords every bar · Written pitch · Compact layout · Lyrics hidden · YouTube',
    );
    expect(chartOptionsSummary(false, false, 'youtube', 'C', true, { hideLyrics: true })).toBe(
      'Note names off · Chords every bar · Lyrics hidden · YouTube',
    );
  });
});

describe('bandsSummary', () => {
  it('comma-joins band names', () => {
    expect(bandsSummary([{ name: 'Swing Band' }, { name: 'Country' }], true)).toBe('Swing Band, Country');
  });
  it('says no bands yet once the snapshot has resolved', () => {
    expect(bandsSummary([], true)).toBe('No bands yet');
  });
  it('stays quiet while the first snapshot is still loading (#334)', () => {
    expect(bandsSummary([], false)).toBe('');
  });
});

describe('ABOUT_SUMMARY', () => {
  it('names the four public pages the About row leads to', () => {
    expect(ABOUT_SUMMARY).toBe('Who makes it · How it works · Privacy · Terms');
  });
});

describe('ACCOUNT_SUMMARY', () => {
  it('is the fixed sub-line', () => {
    expect(ACCOUNT_SUMMARY).toBe('Publisher name · email updates · sign out');
  });
});

describe('librarySummary', () => {
  it('names Google Drive, library updates and offline charts when all three show', () => {
    expect(librarySummary({ drive: true, updates: true })).toBe('Google Drive · library updates · offline charts');
  });

  it('names only what the sheet will show, first word capitalised', () => {
    expect(librarySummary({ drive: true, updates: false })).toBe('Google Drive · offline charts');
    expect(librarySummary({ drive: false, updates: true })).toBe('Library updates · offline charts');
    expect(librarySummary({ drive: false, updates: false })).toBe('Offline charts');
  });
});
