import { describe, expect, it } from 'vitest';
import {
  importAcceptAttr,
  isMusicXmlFile,
  opensImportList,
  scoreBarstockForSave,
  scoreDraftKey,
  scoreLines,
  scoreTitleOfFileName,
} from './musicXmlImportLogic';
import type { ImportedScore } from './musicXmlToBarstock';

const file = (name: string) => new File(['x'], name);

function score(over: Partial<ImportedScore> = {}): ImportedScore {
  return {
    title: 'Test Tune',
    composer: 'A. Writer',
    key: 'Bb',
    tempoBpm: 120,
    time: '4/4',
    part: null,
    barstock: ['Title: Test Tune', 'Author: A. Writer', 'Key: Bb', 'Tempo: 120', 'Time: 4/4', '', '# Swing', '', '| Bb | F7 |'].join('\n'),
    notes: [],
    ...over,
  };
}

describe('isMusicXmlFile and opensImportList', () => {
  it('takes .musicxml, .xml and .mxl in any case, and nothing else', () => {
    expect(['a.musicxml', 'b.XML', 'c.Mxl', 'd.MUSICXML'].map(isMusicXmlFile)).toEqual([true, true, true, true]);
    expect(['a.pdf', 'b.xml.pdf', 'mxl', 'c.mscz', 'd.txt'].map(isMusicXmlFile)).toEqual([false, false, false, false, false]);
  });

  it('opens the list for two or more files, or for any MusicXML file; one PDF goes to the upload dialog', () => {
    expect(opensImportList([file('a.pdf')])).toBe(false);
    expect(opensImportList([])).toBe(false);
    expect(opensImportList([file('a.mxl')])).toBe(true);
    expect(opensImportList([file('a.pdf'), file('b.pdf')])).toBe(true);
  });

  it('a score title from a file name drops the extension only', () => {
    expect(scoreTitleOfFileName('Some Tune - Bb.musicxml')).toBe('Some Tune - Bb');
    expect(scoreTitleOfFileName('tune.MXL')).toBe('tune');
  });
});

describe('scoreBarstockForSave', () => {
  it('leaves the text unchanged when nothing was edited', () => {
    const s = score();
    expect(scoreBarstockForSave(s, { title: 'Test Tune', composer: 'A. Writer', pageKey: scoreDraftKey(s) })).toBe(s.barstock);
  });

  it('rewrites Title, Author and Key in the header and nothing else', () => {
    const out = scoreBarstockForSave(score(), { title: '  New Name ', composer: 'B. Other', pageKey: 'g' });
    expect(out.split('\n')).toEqual([
      'Title: New Name', 'Author: B. Other', 'Key: G', 'Tempo: 120', 'Time: 4/4', '', '# Swing', '', '| Bb | F7 |',
    ]);
  });

  it('relabels the key without moving a chord, and writes a minor key in chart form', () => {
    const out = scoreBarstockForSave(score(), { title: 'Test Tune', composer: 'A. Writer', pageKey: 'fsm' });
    expect(out).toContain('Key: F#m');
    expect(out).toContain('| Bb | F7 |');
  });

  it('an emptied composer removes the Author line; a composer added to a score with none puts it after Title', () => {
    const none = scoreBarstockForSave(score(), { title: 'Test Tune', composer: ' ', pageKey: 'bf' });
    expect(none.split('\n').slice(0, 4)).toEqual(['Title: Test Tune', 'Key: Bb', 'Tempo: 120', 'Time: 4/4']);
    const bare = score({ composer: null, barstock: 'Title: T\nKey: C\nTime: 4/4\n\n| C |' });
    const added = scoreBarstockForSave(bare, { title: 'T', composer: 'Someone', pageKey: 'c' });
    expect(added).toBe('Title: T\nAuthor: Someone\nKey: C\nTime: 4/4\n\n| C |');
  });

  it('keeps the read spelling of a key the choices respell (F# read, shown as G flat)', () => {
    const s = score({ key: 'F#', barstock: 'Title: T\nKey: F#\nTime: 4/4\n\n| F# |' });
    expect(scoreDraftKey(s)).toBe('gf');
    expect(scoreBarstockForSave(s, { title: 'T', composer: '', pageKey: 'gf' })).toContain('Key: F#');
  });

  it('a title or composer typed with line breaks stays on one header line', () => {
    const out = scoreBarstockForSave(score(), { title: 'One\nTwo', composer: 'A\n B', pageKey: 'bf' });
    expect(out.split('\n').slice(0, 2)).toEqual(['Title: One Two', 'Author: A B']);
  });
});

describe('scoreLines', () => {
  it('says what the row becomes and that the melody goes, then one line per reading note', () => {
    const s = score({
      key: 'C',
      part: 'Bb',
      time: '4/4',
      notes: [
        { kind: 'transposedPart', part: 'Bb' },
        { kind: 'endingsUnclear', bar: 32 },
        { kind: 'nestedRepeat', bar: 9 },
        { kind: 'chordSimplified', bar: 4, chord: 'C7' },
        { kind: 'timeChange', bar: 12 },
        { kind: 'jumpNotRead', bar: 24 },
        { kind: 'pickupChord', bar: 1 },
        { kind: 'versesNotPlaced', bar: 17 },
        { kind: 'numeralChords' },
        { kind: 'chordTextNotRead', bar: 6, chord: 'C7alt?' },
        { kind: 'polychord', bar: 7 },
        { kind: 'chordNotShown', bar: 8, chord: 'Dm' },
        { kind: 'keyChange', bar: 9 },
        { kind: 'inversionNotRead', bar: 10, chord: 'Gsus4' },
      ],
    });
    expect(scoreLines(s)).toEqual([
      'Chord chart, changes key',
      'Melody is not kept',
      'Read from a part in B♭, stored in concert C',
      'The endings in this file were unclear: check bar 32',
      'A repeat inside a repeat at bar 9: check the bars from there',
      'Bar 4: a chord is written as C7',
      'The time changes at bar 12; the chart stays in 4/4',
      'Bar 24 has a jump mark; the chart plays straight through',
      'A chord on the pickup bar is in a comment line: check bar 1',
      'This file has more verses than passes: the words from bar 17 of a later verse are left out',
      'Chords written as numerals (I, V7, 1, 5) are not read: those bars are left without a chord',
      'Bar 6: a chord written as C7alt? could not be read and is left out',
      'Bar 7: a chord over another chord is written as the upper chord',
      'Bar 8: Dm falls on the same beat as another chord and is left out',
      "The key changes at bar 9; the chart's key stays C",
      'Bar 10: the inversion of Gsus4 could not be read; it is written in root position',
    ]);
  });

  it("shows a chord's text from the file as written, $ signs included, cut to 24 characters", () => {
    const s = score({
      notes: [
        { kind: 'chordTextNotRead', bar: 2, chord: 'C$&$1' },
        { kind: 'chordTextNotRead', bar: 3, chord: 'abcdefghijklmnopqrstuvwxyz' },
        { kind: 'chordNotShown', bar: 4, chord: "D$'" },
        { kind: 'chordSimplified', bar: 5, chord: 'E$`' },
      ],
    });
    expect(scoreLines(s).slice(2)).toEqual([
      'Bar 2: a chord written as C$&$1 could not be read and is left out',
      'Bar 3: a chord written as abcdefghijklmnopqrstuvwx… could not be read and is left out',
      "Bar 4: D$' falls on the same beat as another chord and is left out",
      'Bar 5: a chord is written as E$`',
    ]);
  });

  it('a concert score has the two lines only', () => {
    expect(scoreLines(score())).toEqual(['Chord chart, changes key', 'Melody is not kept']);
  });
});

describe('importAcceptAttr', () => {
  const IPAD_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
  const IPAD_CHROME = 'Mozilla/5.0 (iPad; CPU OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const MAC = IPAD_SAFARI;
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  it('names PDFs and the MusicXML extensions on a desktop', () => {
    for (const [ua, touch] of [[MAC, 0], [WINDOWS, 0], [WINDOWS, 10]] as const) {
      const accept = importAcceptAttr(ua, touch);
      expect(accept).toContain('application/pdf');
      for (const ext of ['.musicxml', '.xml', '.mxl']) expect(accept?.split(',')).toContain(ext);
    }
  });

  // iOS and iPadOS map `accept` to system file types and know none for
  // .musicxml or .mxl, so Files greys those out. No filter there: the
  // importer routes by extension and refuses what it cannot read.
  it('sets no filter on an iPhone or an iPad, in any browser', () => {
    expect(importAcceptAttr(IPAD_SAFARI, 5)).toBeUndefined();
    expect(importAcceptAttr(IPAD_CHROME, 5)).toBeUndefined();
    expect(importAcceptAttr(IPHONE, 5)).toBeUndefined();
  });
});
