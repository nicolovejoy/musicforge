/**
 * Resolve lyrics language using priority chain:
 * explicit (history/Groove Sync) > setlist item > user preference > undefined (backend default)
 */
export function resolveLyricsLanguage(options: {
  explicit?: string;
  setlistItem?: string;
  userPref?: string;
}): string | undefined {
  return options.explicit ?? options.setlistItem ?? options.userPref ?? undefined;
}
