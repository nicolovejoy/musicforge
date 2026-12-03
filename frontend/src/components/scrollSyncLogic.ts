/** Map a textarea cursor position to the source line number (1-based). */
export function cursorPositionToLineNumber(content: string, cursorPos: number): number {
  const textBeforeCursor = content.slice(0, cursorPos);
  return textBeforeCursor.split('\n').length;
}

/** Map a source line number to the chart line number (sequential bars-line count).
 *  Skips header lines (Title:, Key:, etc.), section markers ([...]), comments (#),
 *  and blank lines. Counts only bars lines and their following lyric lines as a unit.
 *  Returns the chart line number (1-based), or 0 if the cursor is in a non-chart area.
 */
export function sourceLineToChartLine(content: string, sourceLine: number): number {
  const lines = content.split('\n');
  let chartLine = 0;
  for (let i = 0; i < Math.min(sourceLine, lines.length); i++) {
    const line = lines[i].trim();
    // Skip headers, section markers, comments, blank lines
    if (!line) continue;
    if (/^\s*(title|author|key|tempo|time)\s*:/i.test(line)) continue;
    if (/^\[.*\]$/.test(line)) continue;
    if (line.startsWith('#')) continue;
    // A bars line (contains |) increments the chart line counter
    if (line.includes('|')) {
      chartLine++;
    }
    // Lyric lines (non-bar content lines) don't increment — they're part of the previous bar
  }
  return chartLine;
}
