/**
 * #891: Firebase Auth holds the name Google reports today; `users/{uid}`
 * holds the name others see ("Shared by", Groove Sync), written once at
 * profile creation. Returns the trimmed Auth name to write into the profile,
 * or null when nothing should be written (no usable Auth name, or the two
 * already agree ignoring surrounding whitespace). An empty Auth name never
 * overwrites a stored one.
 */
export function profileNameToMirror(
  authName: string | null | undefined,
  profileName: string | null | undefined,
): string | null {
  const next = authName?.trim();
  if (!next) return null;
  return next === profileName?.trim() ? null : next;
}
