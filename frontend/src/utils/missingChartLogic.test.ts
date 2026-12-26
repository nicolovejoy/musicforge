import { describe, it, expect } from 'vitest';
import { followerMissingLine, isOwnMissingChart, missingRowLine } from './missingChartLogic';

describe('isOwnMissingChart', () => {
  it.each([
    ['the reader is the publisher', 'nico', 'nico', true],
    ['another publisher', 'eric', 'nico', false],
    ['the reader has no publisher name, or it is not known', 'nico', null, false],
  ])('%s', (_name, publisher, reader, expected) => {
    expect(isOwnMissingChart(publisher, reader)).toBe(expected);
  });
});

describe('missingRowLine', () => {
  it('another reader is told who to get the chart from', () => {
    expect(missingRowLine('nico', { readerPublisher: 'eric', canRemoveLine: false })).toEqual({ text: 'Get this chart from nico', own: false });
    expect(missingRowLine('nico', { readerPublisher: null, canRemoveLine: true })).toEqual({ text: 'Get this chart from nico', own: false });
  });
  it('the publisher, on a setlist they can edit: the chart is gone, and both ways out; never their own name', () => {
    const line = missingRowLine('nico', { readerPublisher: 'nico', canRemoveLine: true });
    expect(line).toEqual({ text: 'You no longer have this chart. Remove this line, or import the chart again.', own: true });
    expect(line.text).not.toContain('nico');
  });
  it('the publisher, on a setlist they cannot edit: only the import', () => {
    expect(missingRowLine('nico', { readerPublisher: 'nico', canRemoveLine: false })).toEqual({ text: 'You no longer have this chart. Import it again to open this line.', own: true });
  });
});

describe('followerMissingLine', () => {
  it('names the publisher for anyone else, and never the follower to themselves', () => {
    expect(followerMissingLine('neonscribe', 'nico')).toBe('Get this chart from neonscribe');
    expect(followerMissingLine('neonscribe', null)).toBe('Get this chart from neonscribe');
    expect(followerMissingLine('nico', 'nico')).toBe('Import it again to follow along');
  });
});
