/**
 * The ember outline + its keyboard-focus treatment, ruling 11. Exported
 * separately so any other selected/pressed control (e.g. the GrooveSync
 * follower's Page 2 pill, `utils/grooveSyncHelpers.ts`) can compose the same
 * outline onto its own shape classes instead of re-typing it — the two
 * cannot drift apart that way.
 */
export const EMBER_OUTLINE_FOCUS =
  'outline outline-2 outline-offset-[-2px] outline-accent-strong ' +
  'focus-visible:outline focus-visible:outline-2 ' +
  'focus-visible:outline-offset-[-2px] focus-visible:outline-accent-strong ' +
  'focus-visible:ring-2 focus-visible:ring-focus ' +
  'focus-visible:ring-offset-2 focus-visible:ring-offset-ground';

/** Ruling 11: option selection follows ui/Row, including its separate focus ring. */
export function choiceClasses(selected: boolean): string {
  return selected
    ? `border-line bg-transparent text-ink-strong font-semibold ${EMBER_OUTLINE_FOCUS}`
    : 'border-line bg-transparent text-ink hover:bg-surface';
}
