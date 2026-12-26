import { describe, expect, it } from 'vitest';
import copy from '@/content/pdfDetails.json';
import {
  copyMarkOfFileName,
  guessFromFileName,
  guessFromProperties,
  looksUntitled,
  looseTitleKey,
  parseKeyWord,
  parseWrittenForWords,
  type GuessSource,
} from './importGuessLogic';

describe('parseWrittenForWords', () => {
  it.each([
    ['Bb', 'Bb'], ['B♭ part', 'Bb'], ['bb tenor', 'Bb'], ['Tenor Sax', 'Bb'], ['Trumpet', 'Bb'], ['B-flat', 'Bb'],
    ['Eb alto', 'Eb'], ['Alto Sax', 'Eb'], ['E♭ edition', 'Eb'],
    ['Bass', 'bass'], ['bass clef', 'bass'], ['Trombone', 'bass'],
    ['Concert', 'C'], ['C instruments', 'C'], ['piano', 'C'],
  ])('%s gives %s', (text, expected) => {
    expect(parseWrittenForWords(text)).toBe(expected);
  });

  it.each(['C', 'G', 'tenor madness', '', 'part'])('%j gives null', (text) => {
    expect(parseWrittenForWords(text)).toBeNull();
  });
});

describe('parseKeyWord', () => {
  it.each([
    ['G', 'g'], ['Gm', 'gm'], ['F#m', 'fsm'], ['Ab', 'af'], ['Bb', 'bf'], ['C#', 'df'],
    ['Eb major', 'ef'], ['D minor', 'dm'], ['Bbm', 'bfm'], ['A♭', 'af'],
  ])('%s gives %s', (text, expected) => {
    expect(parseKeyWord(text)).toBe(expected);
  });

  it.each(['g', 'H', 'Gmaj7', 'Am7'])('%s gives null', (text) => {
    expect(parseKeyWord(text)).toBeNull();
  });

  it.each(['Cb', 'Fb', 'E#', 'B#'])('%s, no key choice, gives null', (text) => {
    expect(parseKeyWord(text)).toBeNull();
  });
});

describe('guessFromFileName', () => {
  it.each([
    ['St Louis Blues - G.pdf', { title: 'St Louis Blues', key: 'g' }],
    ['after_youve_gone_Bb_tenor.pdf', { title: 'after youve gone', writtenFor: 'Bb' }],
    ['Avalon (Eb alto).pdf', { title: 'Avalon', writtenFor: 'Eb' }],
    ['Careless Love.pdf', { title: 'Careless Love' }],
    ['scan0042.pdf', { title: 'scan0042' }],
    ['Indiana - bass.pdf', { title: 'Indiana', writtenFor: 'bass' }],
    ['Limehouse Blues Ab.pdf', { title: 'Limehouse Blues', key: 'af' }],
    ['Body and Soul - Db - Bb tenor.pdf', { title: 'Body and Soul', key: 'df', writtenFor: 'Bb' }],
    ['Wave Bb.pdf', { title: 'Wave', writtenFor: 'Bb' }],
    ['Autumn Leaves - Gm.PDF', { title: 'Autumn Leaves', key: 'gm' }],
    ['Solar [Cm].pdf', { title: 'Solar', key: 'cm' }],
    ['Plan A.pdf', { title: 'Plan A' }],
    ['01 - Wave.pdf', { title: 'Wave' }],
    ['07 Wave.pdf', { title: 'Wave' }],
    ['Walking Bass.pdf', { title: 'Walking Bass' }],
    ['All of Me - concert.pdf', { title: 'All of Me', writtenFor: 'C' }],
    ['Stella (B♭ part).pdf', { title: 'Stella', writtenFor: 'Bb' }],
    ['Gm.pdf', { title: 'Gm' }],
    ['Careless_Love.pdf', { title: 'Careless Love' }],
    ['Wave (1).pdf', { title: 'Wave' }],
    // A bare minor key word peels only when three words or more are left.
    ['Here I Am.pdf', { title: 'Here I Am' }],
    ['Bless Em.pdf', { title: 'Bless Em' }],
    ['Autumn Leaves in the Rain Gm.pdf', { title: 'Autumn Leaves in the Rain', key: 'gm' }],
    ['Blue in Green Dm.pdf', { title: 'Blue in Green', key: 'dm' }],
    ['Solar Ebm.pdf', { title: 'Solar', key: 'efm' }],
    // The apostrophe rule reads lower-case endings only: "_D" is a separator, not "'d".
    ['Satin_Doll_D.pdf', { title: 'Satin Doll D' }],
    ['Don_T Blame Me.pdf', { title: 'Don T Blame Me' }],
    ["Don_t Blame Me.pdf", { title: "Don't Blame Me" }],
  ])('%s', (fileName, expected) => {
    expect(guessFromFileName(fileName)).toEqual(expected);
  });

  describe('a real collection', () => {
    it.each([
      ['Hot Cha.Concert.pdf', { title: 'Hot Cha', writtenFor: 'C' }],
      ['Waste No Tears.Bechet.nolaJambook.CONCERT.pdf', { title: 'Waste No Tears', writtenFor: 'C' }],
      ['Moulin A Cafe .(in Bb).Bechet.CONCERT.pdf', { title: 'Moulin A Cafe', key: 'bf', writtenFor: 'C' }],
      ['I_ll Be A Friend With Pleasure (inC) .concert.pdf', { title: "I'll Be A Friend With Pleasure", key: 'c', writtenFor: 'C' }],
      ['This Magic Moment - Concert Bb.pdf', { title: 'This Magic Moment', key: 'bf', writtenFor: 'C' }],
      ['Pierrine.concert A.pdf', { title: 'Pierrine', key: 'a', writtenFor: 'C' }],
      ['Remember.Mobley.Berlin (F Concert).pdf', { title: 'Remember', key: 'f', writtenFor: 'C' }],
      ['Blue Tango..Concert. pdf.pdf', { title: 'Blue Tango', writtenFor: 'C' }],
      ['Paraquedista.24concert.pdf', { title: 'Paraquedista', writtenFor: 'C' }],
      ['Idle Moments..concertwbass.pdf', { title: 'Idle Moments', writtenFor: 'C' }],
      ['Rosa.melody & guitar, .pdf', { title: 'Rosa' }],
      ['Georgia Cabin.ArntzenLyrics.concert(1).pdf', { title: 'Georgia Cabin', writtenFor: 'C' }],
      ['Django_s Dream (Reverie).Concert.pdf', { title: "Django's Dream", writtenFor: 'C' }],
      [
        'Episode 305 Tune of the Month On The Trail (C Instruments).pdf',
        { title: 'Episode 305 Tune of the Month On The Trail', writtenFor: 'C' },
      ],
      ['Concert for Cootie.pdf', { title: 'Concert for Cootie' }],
      ['St. Louis Blues.concert.pdf', { title: 'St. Louis Blues', writtenFor: 'C' }],
      ['Struttin_With_Some_Bar-B-Q .CONCERT.pdf', { title: 'Struttin With Some Bar-B-Q', writtenFor: 'C' }],
    ])('%s', (fileName, expected) => {
      expect(guessFromFileName(fileName)).toEqual(expected);
    });
  });
});

describe('copyMarkOfFileName', () => {
  it.each([
    ['Gig Book (1).pdf', '(1)'],
    ['Gig Book (2).pdf', '(2)'],
    ['Gig Book(12).PDF', '(12)'],
    ['Gig_Book_(1).pdf', '(1)'],
    ['Gig Book - Copy.pdf', '- Copy'],
    ['Gig Book - copy (2).pdf', '- copy (2)'],
    ['Gig Book copy (2).pdf', '(2)'],
    // The title keeps these words itself, so nothing is left out of it.
    ['Gig Book copy.pdf', null],
    ['Copy of Gig Book.pdf', null],
    // Not copy marks: a year, a volume, a number with no brackets, a mark that is not at the end, a name that is only one.
    ['Gig Book (2019).pdf', null],
    ['Gig Book (Vol 2).pdf', null],
    ['Gig Book (123).pdf', null],
    ['Gig Book 2.pdf', null],
    ['Gig Book (1) - Bb.pdf', null],
    ['(1).pdf', null],
    ['Gig Book.pdf', null],
  ])('%s', (fileName, mark) => {
    expect(copyMarkOfFileName(fileName)).toBe(mark);
  });

  it('the title guess is what it was for names with digits in brackets', () => {
    expect(guessFromFileName('Gig Book (1).pdf')).toEqual({ title: 'Gig Book' });
    expect(guessFromFileName('Gig Book (2019).pdf')).toEqual({ title: 'Gig Book' });
    expect(guessFromFileName('Gig Book (Vol 2).pdf')).toEqual({ title: 'Gig Book' });
    expect(guessFromFileName('Gig Book - Copy.pdf')).toEqual({ title: 'Gig Book' });
    expect(guessFromFileName('Gig Book copy.pdf')).toEqual({ title: 'Gig Book copy' });
  });
});

describe('guessFromProperties', () => {
  it('keeps a good title and author, trimmed', () => {
    expect(
      guessFromProperties({ title: ' Avalon ', author: 'Al Jolson, Vincent Rose' }, 'Avalon (Eb alto).pdf'),
    ).toEqual({ title: 'Avalon', composer: 'Al Jolson, Vincent Rose' });
  });

  it.each([
    'Untitled', 'untitled-1', 'Microsoft Word - careless love.docx', 'Careless Love.pdf', 'Document1', '1234', '  ',
    'Careless Love.ptb', 'Layout 1 (Page 1)', 'Layout 1', 'layout 12 (page 3)',
  ])('title %j is junk', (title) => {
    expect(guessFromProperties({ title }, 'Other.pdf')).not.toHaveProperty('title');
  });

  it('a title equal to the file name is junk', () => {
    expect(guessFromProperties({ title: 'careless love' }, 'Careless Love.pdf')).not.toHaveProperty('title');
  });

  it.each(['Administrator', 'owner', '', '1999'])('author %j is junk', (author) => {
    expect(guessFromProperties({ author }, 'Other.pdf')).not.toHaveProperty('composer');
  });
});

describe('looseTitleKey', () => {
  it('folds a full stop', () => {
    expect(looseTitleKey('St. Louis Blues')).toBe('st louis blues');
    expect(looseTitleKey('St Louis Blues')).toBe('st louis blues');
  });
  it('folds an apostrophe', () => {
    expect(looseTitleKey("After You've Gone")).toBe('after youve gone');
    expect(looseTitleKey('after youve gone')).toBe('after youve gone');
  });
  it('drops a leading article', () => {
    expect(looseTitleKey('The Sheik of Araby')).toBe('sheik of araby');
  });
  it('drops accents', () => {
    expect(looseTitleKey('Café Society')).toBe('cafe society');
  });
});

describe('looksUntitled', () => {
  it.each(['scan0042', 'IMG_1234', 'Document1', 'Untitled', 'page 3', 'scan (2)', '1234'])('%s is untitled', (t) => {
    expect(looksUntitled(t)).toBe(true);
  });
  it.each(['Wave', 'Scandal', 'Page One Rag'])('%s is a title', (t) => {
    expect(looksUntitled(t)).toBe(false);
  });
});

describe('copy', () => {
  it('has the six saving failure reasons', () => {
    expect(Object.keys(copy.import.saving.failure).sort()).toEqual(
      ['duplicate', 'network', 'other', 'quota', 'reconnect', 'stopped'],
    );
  });

  it('has no titleTaken note, and words the other-version note', () => {
    expect(copy.import.notes).not.toHaveProperty('titleTaken');
    expect(copy.import.notes.otherCopyHeld).toBe('You have another version of this song');
  });

  it('has a line for each of the seven guess sources', () => {
    const sources: GuessSource[] = ['properties', 'fileName', 'pageTop', 'pageCredit', 'pageChords', 'pageKeyLine', 'catalog'];
    expect(Object.keys(copy.import.sources).sort()).toEqual([...sources].sort());
  });

  it('has no edit.duplicate line: a title clash always names the labels (import.duplicateSameLabels)', () => {
    expect(copy.edit).not.toHaveProperty('duplicate');
    expect(copy.import.duplicateSameLabels).toContain('{title}');
  });

  it('has the same-file note', () => {
    expect(copy.import.notes.sameFile).toBe('Same file as {file}');
  });
});
