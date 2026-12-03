import { describe, it, expect } from 'vitest';
import { parseHeaderFields } from '@/lib/chartParser';
import { hasTitleLine, readTitle, titleFieldValue, writeTitle } from './songforgeTitleLogic';

const TEMPLATE = 'Title:\nAuthor: Pat Example\nKey: C\nTempo: 120\nTime: 4/4\n\n[1]\n| C | Am | F | G |\n';
// #984: A tester's draft after he typed over the whole first line.
const TYPED_OVER = 'Pat test\n\nAuthor: Pat Example\nKey: C\n';

describe('readTitle', () => {
  it('reads the value of the Title: line', () => {
    expect(readTitle('Title: Blue Moon\nKey: C\n')).toBe('Blue Moon');
  });

  it('keeps a colon inside the title', () => {
    expect(readTitle('Title: Day One: The Return\nKey: C\n')).toBe('Day One: The Return');
  });

  it('is empty for a chart with no Title: line', () => {
    expect(readTitle(TYPED_OVER)).toBe('');
  });

  it('is empty for a Title: line with nothing after it', () => {
    expect(readTitle(TEMPLATE)).toBe('');
    expect(readTitle('Title:   \nKey: C\n')).toBe('');
  });

  it('reads a Title: line that is not the first line', () => {
    expect(readTitle('Author: Pat\nKey: C\nTitle: Late Title\n\n[1]\n| C |\n')).toBe('Late Title');
  });

  it('reads CRLF text without the carriage return', () => {
    expect(readTitle('Title: Windows Tune\r\nKey: C\r\n')).toBe('Windows Tune');
  });

  it('agrees with the parser on every shape it accepts', () => {
    const texts = [
      TEMPLATE, TYPED_OVER,
      'title: lower\n', 'TITLE : Spaced Label\n', '  Title: Indented\n',
      'Title: First\nKey: C\nTitle: Second\n', 'Title: Kept\nTitle:\n',
      'Title: Day One: The Return\r\nKey: C\r\n', '',
    ];
    for (const text of texts) expect(readTitle(text)).toBe(parseHeaderFields(text).title);
  });
});

describe('hasTitleLine', () => {
  it('is true for a Title: line with or without a value, on any line', () => {
    expect(hasTitleLine(TEMPLATE)).toBe(true);
    expect(hasTitleLine('Key: C\ntitle : x\n')).toBe(true);
    expect(hasTitleLine('Title:\r\nKey: C\r\n')).toBe(true);
  });

  it('is false when no line carries the label', () => {
    expect(hasTitleLine(TYPED_OVER)).toBe(false);
    expect(hasTitleLine('')).toBe(false);
    expect(hasTitleLine('Subtitle: nope\nMy Title: nope\n')).toBe(false);
  });
});

describe('writeTitle', () => {
  it('fills the empty Title: line of the template', () => {
    expect(writeTitle(TEMPLATE, 'Pat test')).toBe(TEMPLATE.replace('Title:', 'Title: Pat test'));
  });

  it('replaces an existing title and nothing else', () => {
    expect(writeTitle('Title: Old\nKey: C\n\n[1]\n| C |\n', 'New')).toBe('Title: New\nKey: C\n\n[1]\n| C |\n');
  });

  it('writes a title with a colon in it, and reads it back', () => {
    const out = writeTitle(TEMPLATE, 'Day One: The Return');
    expect(out.split('\n')[0]).toBe('Title: Day One: The Return');
    expect(readTitle(out)).toBe('Day One: The Return');
  });

  it('adds a Title: line as the first line when the chart has none', () => {
    expect(writeTitle(TYPED_OVER, 'Pat test')).toBe(`Title: Pat test\n${TYPED_OVER}`);
    expect(writeTitle('', 'Solo')).toBe('Title: Solo\n');
  });

  it('rewrites a Title: line that is not the first line, in place', () => {
    const text = 'Author: Pat\nKey: C\nTitle: Late Title\n\n[1]\n| C |\n';
    expect(writeTitle(text, 'Moved? No')).toBe('Author: Pat\nKey: C\nTitle: Moved? No\n\n[1]\n| C |\n');
  });

  it('keeps CRLF line endings when rewriting', () => {
    expect(writeTitle('Title: Old\r\nKey: C\r\n', 'New')).toBe('Title: New\r\nKey: C\r\n');
  });

  it('adds the line with CRLF when the text uses CRLF', () => {
    expect(writeTitle('Pat test\r\nKey: C\r\n', 'Named')).toBe('Title: Named\r\nPat test\r\nKey: C\r\n');
  });

  it('an empty title leaves the label and removes the value', () => {
    expect(writeTitle('Title: Old\nKey: C\n', '')).toBe('Title:\nKey: C\n');
    expect(writeTitle('Title: Old\r\nKey: C\r\n', '   ')).toBe('Title:\r\nKey: C\r\n');
    expect(readTitle(writeTitle('Title: Old\nKey: C\n', ''))).toBe('');
  });

  it('an empty title adds no line to a chart that has none', () => {
    expect(writeTitle(TYPED_OVER, '')).toBe(TYPED_OVER);
    expect(writeTitle(TYPED_OVER, '  ')).toBe(TYPED_OVER);
  });

  it('trims the title and keeps it on one line', () => {
    expect(writeTitle(TEMPLATE, '  Padded  ').split('\n')[0]).toBe('Title: Padded');
    expect(writeTitle(TEMPLATE, 'Two\nLines').split('\n')[0]).toBe('Title: Two Lines');
  });

  it('keeps the label as the person wrote it', () => {
    expect(writeTitle('  TITLE : Old\nKey: C\n', 'New')).toBe('  TITLE : New\nKey: C\n');
  });

  it('writes the line the parser reads when there are several', () => {
    // The parser takes the last Title: line that has a value.
    const two = 'Title: First\nKey: C\nTitle: Second\n';
    expect(writeTitle(two, 'New')).toBe('Title: First\nKey: C\nTitle: New\n');
    const emptyLast = 'Title: Kept\nKey: C\nTitle:\n';
    expect(writeTitle(emptyLast, 'New')).toBe('Title: New\nKey: C\nTitle:\n');
  });

  it('what is written is what is read, for any title', () => {
    for (const text of [TEMPLATE, TYPED_OVER, 'Title: Old\r\nKey: C\r\n', 'Key: C\nTitle: Late\n']) {
      for (const title of ['A', 'Day One: The Return', 'Título: ñ', '#1 Hit', '| Pipes |']) {
        expect(parseHeaderFields(writeTitle(text, title)).title).toBe(title);
      }
    }
  });
});

describe('titleFieldValue', () => {
  it('shows the title of the text when nothing is being typed', () => {
    expect(titleFieldValue(null, 'Title: Blue Moon\n')).toBe('Blue Moon');
  });

  it('keeps the spaces being typed while they still name the same title', () => {
    expect(titleFieldValue('Pat ', 'Title: Pat\n')).toBe('Pat ');
    expect(titleFieldValue(' ', 'Title:\n')).toBe(' ');
  });

  it('follows the text once the Title: line is edited there', () => {
    expect(titleFieldValue('Pat ', 'Title: Patrick\n')).toBe('Patrick');
  });
});
