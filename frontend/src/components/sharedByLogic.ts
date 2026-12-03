/**
 * #1095: the read-only line on a setlist someone else shared. It names the
 * reader by the name they gave (the profile's), the way it names the owner,
 * and only falls back to an address when there is no name.
 */
import copy from '@/content/setlistShared.json';

interface ReaderNameInput {
  /** `profile.displayName`: what the person typed at "Welcome to MusicForge". */
  profileName?: string | null;
  /** Firebase auth `displayName`: set by Google sign-in, absent for email and password. */
  authName?: string | null;
  email?: string | null;
}

const filled = (s: string | null | undefined): string | null => (s && s.trim() ? s.trim() : null);

export function readerName({ profileName, authName, email }: ReaderNameInput): string {
  return filled(profileName) ?? filled(authName) ?? filled(email) ?? copy.you;
}

export function sharedByLine(ownerName: string | null | undefined, reader: string): string {
  return copy.sharedByLine
    .replace('{owner}', () => ownerName ?? copy.anotherUser)
    .replace('{reader}', () => reader);
}
