import { describe, it, expect } from 'vitest';
import { BAND_CODE_COPY, BAND_CODE_DISPLAY_UPPERCASE, bandInviteText, bandJoinUrl, displayBandCode } from './bandCodeLogic';

// #420: a band code is stored and matched lowercase; the screen may show it
// uppercase. One constant decides; the link and the invite text never change.
describe('band code display (#420)', () => {
  it('shows codes uppercase, from one constant', () => {
    expect(BAND_CODE_DISPLAY_UPPERCASE).toBe(true);
    expect(displayBandCode('swing')).toBe('SWING');
    expect(displayBandCode('swing2')).toBe('SWING2');
    // A band created before #420 keeps its three-word slug, shown the same way.
    expect(displayBandCode('bebop-monk-cool')).toBe('BEBOP-MONK-COOL');
  });

  it('builds the join link with the lowercase code, whatever case it is given', () => {
    expect(bandJoinUrl('https://www.musicforge.org', 'swing')).toBe('https://www.musicforge.org/join/swing');
    expect(bandJoinUrl('https://www.musicforge.org', 'SWING ')).toBe('https://www.musicforge.org/join/swing');
  });

  it('puts the lowercase code in both the Code line and the link of the invite text', () => {
    const text = bandInviteText('Smoke Swing', 'SWING', 'https://www.musicforge.org');
    expect(text).toBe('Join my band "Smoke Swing" on MusicForge!\n\nCode: swing\n\nhttps://www.musicforge.org/join/swing');
    expect(text).not.toContain('SWING');
  });

  it('shows a short code as the join field example', () => {
    expect(BAND_CODE_COPY.joinPlaceholder).toBe('e.g., SWING');
  });
});
