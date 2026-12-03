// Pure helpers extracted from SongwriterView.tsx for testability

/** Format a date as relative time (e.g. "5m ago", "3d ago") */
export function formatRelativeDate(date: Date, now: number = Date.now()): string {
  const diffMs = now - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Extract the first bar line from chart content (for draft previews) */
export function firstBarPreview(content: string): string {
  const line = content.split('\n').find((l) => l.includes('|') && !l.match(/^\s*(title|key|tempo|time)\s*:/i));
  return line?.trim() || '';
}

/** Split text into N evenly spaced segments by character position */
export function splitEvenly(text: string, n: number): string[] {
  if (n <= 1) return [text];
  const segLen = Math.ceil(text.length / n);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    parts.push(text.slice(i * segLen, (i + 1) * segLen));
  }
  return parts;
}

/** Split text into N segments on word boundaries, distributing words evenly.
 *  Falls back to character split when fewer words than n. */
export function splitEvenlyByWords(text: string, n: number): string[] {
  if (n <= 1) return [text];
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < n) return splitEvenly(text, n);

  const parts: string[] = [];
  const wordsPerPart = words.length / n;
  let start = 0;
  for (let i = 0; i < n; i++) {
    const end = Math.round(wordsPerPart * (i + 1));
    parts.push(words.slice(start, end).join(' '));
    start = end;
  }
  return parts;
}
