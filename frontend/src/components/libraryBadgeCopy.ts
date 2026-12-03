// Reader-facing text of the device library's updates badge.

/** The button's accessible name. */
export const LIBRARY_BADGE_LABEL = 'Show the updated charts';

/** The button's accessible name: the visible text, then the action, so a screen reader hears the counts and voice control matches the words on screen. */
export function libraryBadgeLabel(text: string): string {
  return `${text}. ${LIBRARY_BADGE_LABEL}`;
}

/** What the badge says after an update fetched charts: how many are new and how many changed. Null when there is nothing to name. */
export function libraryBadgeText(newCount: number, changedCount: number): string | null {
  if (newCount === 0 && changedCount === 0) return null;
  const chart = (n: number) => (n === 1 ? 'chart' : 'charts');
  if (changedCount === 0) return `${newCount} new ${chart(newCount)}`;
  if (newCount === 0) return `${changedCount} changed ${chart(changedCount)}`;
  return `${newCount} new, ${changedCount} changed charts`;
}
