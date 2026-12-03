// #721: read one BarStock header line for the Drive summary, so a Drive chart
// opens with the tempo and time signature its own text declares. The line
// shape is the same `label : value` as chartParser's HEADER_PATTERN; this
// module keeps its own regex so the parser stays untouched.

export type HeaderReadField = 'tempo' | 'time';

function fieldPattern(field: string): RegExp {
  return new RegExp(`^\\s*${field}\\s*:\\s*(.+)$`, 'i');
}

/** The trimmed value of the last `<field>:` line, or null when there is none. */
export function readHeaderField(content: string, field: HeaderReadField): string | null {
  const re = fieldPattern(field);
  let found: string | null = null;
  for (const line of content.split('\n')) {
    const m = line.replace(/\r$/, '').match(re);
    if (m) found = m[1].trim();
  }
  return found;
}
