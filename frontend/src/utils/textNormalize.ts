/**
 * Strip diacritical marks from a string for search and sort comparisons.
 * "Água" → "Agua", "café" → "cafe", "naïve" → "naive"
 */
export function stripDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Apostrophe look-alikes folded to the straight apostrophe U+0027 the
 * catalog stores (#251): curly quotes (iPad smart-quote substitution),
 * backtick, prime, the modifier-letter apostrophe, and acute accent. Keep
 * identical to QUOTE_FOLD_MAP in db.py/app.py and the fold table in
 * SortKeyUtils.swift — update all four together.
 */
const QUOTE_FOLD_RE = /[‘’‛`′ʼ´]/g;

export function foldQuotes(s: string): string {
  return s.replace(QUOTE_FOLD_RE, "'");
}

/**
 * Normalize a string for search comparison: fold quote look-alikes, strip
 * diacritics, lowercase. "Água de Beber" → "agua de beber"; "'Deed I Do"
 * matches whether the apostrophe was typed straight or curly (#251).
 */
export function normalizeForSearch(s: string): string {
  return stripDiacritics(foldQuotes(s)).toLowerCase();
}

/**
 * Strip a leading article ("The ", "An ", "A ") from a title for sort/group purposes.
 * Case-insensitive; full-word match only (so "Anna" is left alone).
 * Mirrors the iOS implementation in `SortKeyUtils.swift`.
 */
export function stripLeadingArticle(title: string): string {
  const lower = title.toLowerCase();
  for (const article of ['the ', 'an ', 'a ']) {
    if (lower.startsWith(article)) return title.slice(article.length);
  }
  return title;
}

/**
 * Strip a leading parenthesized prefix from a title for sort purposes.
 * "(Je Suis) Seul ce Soir" → "Seul ce Soir" (sorts under S).
 * Mirrors the iOS / backend behavior. Only strips a single leading paren
 * group; nested or unbalanced parens are left as-is.
 */
export function stripLeadingParenthetical(title: string): string {
  const trimmed = title.trimStart();
  if (!trimmed.startsWith('(')) return title;
  const close = trimmed.indexOf(')');
  if (close < 0) return title;
  return trimmed.slice(close + 1).trimStart();
}

/**
 * Get the alphabetical sort letter for a title.
 * Strips diacritics so "Água" sorts under "A", not after "Z".
 * Strips leading articles so "The Sun Rises Every Day" sorts under "S".
 * Returns uppercase A-Z, or null for non-letter starts (e.g. "500 Miles High").
 */
export function sortLetter(title: string): string | null {
  const first = stripDiacritics(stripLeadingArticle(stripLeadingParenthetical(title))).charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : null;
}
