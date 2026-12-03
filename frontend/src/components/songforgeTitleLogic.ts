/**
 * #984: the SongForge title field. The chart text is the one source of the
 * title; the field above the editor reads the `Title:` line and writes it.
 * Nothing here stores a title of its own.
 *
 * "A Title: line" means what `parseHeaderFields` (lib/chartParser.ts) reads:
 * the label in any letter case, anywhere in the text, with optional leading
 * whitespace and optional spaces around the colon. A line with the label and
 * nothing after it is a Title: line with no title: the parser skips it, and
 * when several lines carry a title the parser takes the last one.
 */

const TITLE_LINE = /^(\s*title\s*:)(.*)$/i;

interface TitleLine { index: number; label: string; value: string }

function titleLines(content: string): TitleLine[] {
  const found: TitleLine[] = [];
  content.split('\n').forEach((raw, index) => {
    const match = raw.replace(/\r$/, '').match(TITLE_LINE);
    if (match) found.push({ index, label: match[1], value: match[2].trim() });
  });
  return found;
}

/** The line the parser reads the title from: the last one with a value. With
 *  no such line, the first empty `Title:` line is the one to fill. */
function targetLine(content: string): TitleLine | undefined {
  const lines = titleLines(content);
  return lines.filter((l) => l.value).pop() ?? lines[0];
}

/** True when the text has a `Title:` line, with or without a title on it. */
export function hasTitleLine(content: string): boolean {
  return titleLines(content).length > 0;
}

/** The chart's title as the parser reads it; '' when there is none. */
export function readTitle(content: string): string {
  return targetLine(content)?.value ?? '';
}

/** One line, no surrounding space: what a title is once it is in the text. */
function cleanTitle(title: string): string {
  return title.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * The text with its title set to `title`. The `Title:` line is rewritten in
 * place, keeping its label and its line ending; an empty title leaves the
 * bare label. A text with no `Title:` line gets one as its first line, unless
 * the title is empty, which changes nothing.
 */
export function writeTitle(content: string, title: string): string {
  const clean = cleanTitle(title);
  const target = targetLine(content);
  if (!target) {
    if (!clean) return content;
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    return `Title: ${clean}${eol}${content}`;
  }
  const lines = content.split('\n');
  const cr = lines[target.index].endsWith('\r') ? '\r' : '';
  lines[target.index] = `${target.label}${clean ? ` ${clean}` : ''}${cr}`;
  return lines.join('\n');
}

/**
 * What the field shows. `typed` is the field's own text while the person is
 * typing in it (null otherwise): it is shown only while it still names the
 * title in the text, so a space typed between two words is not swallowed.
 * Once the `Title:` line is edited in the text, the text wins.
 */
export function titleFieldValue(typed: string | null, content: string): string {
  const title = readTitle(content);
  return typed !== null && cleanTitle(typed) === title ? typed : title;
}
