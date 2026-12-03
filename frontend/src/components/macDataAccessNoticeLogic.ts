/**
 * #537: the macOS "Data Access Blocked" note.
 *
 * On macOS 27 the installed Chrome app's first launch raises a system
 * notification, "MusicForge tried to access your data from other apps and was
 * blocked". It is about the browser's own files, not anything MusicForge
 * reads, so the app says so once: a dismissible banner in the installed app on
 * a Mac, and the same words on How it works.
 *
 * The seen flag is per machine (localStorage), not per account: the prompt
 * belongs to the Mac, so a second account on the same Mac has nothing new to
 * learn, and a new Mac does.
 */

export const MAC_DATA_ACCESS_NOTICE_SEEN_KEY = 'mf.macDataAccessNoticeSeen';

export const MAC_DATA_ACCESS_COPY = {
  title: 'A macOS prompt you may see once',
  body:
    'macOS may say that MusicForge tried to access data from other apps and was blocked. '
    + "That is expected: the installed app runs on your browser's own files, not your documents. "
    + 'Allowing it under System Settings → Privacy & Security → Files & Folders is the right choice, '
    + 'and MusicForge works either way.',
  dismiss: 'Dismiss',
  howItWorksHeading: 'Installing on a Mac',
  howItWorksLead: 'If you install MusicForge as an app on a Mac, its first launch may raise one system prompt.',
} as const;

export function shouldShowMacDataAccessNotice({ standalone, macDesktop, seen }: {
  standalone: boolean;
  macDesktop: boolean;
  seen: boolean;
}): boolean {
  return standalone && macDesktop && !seen;
}

/**
 * Held back while a viewer or What's New is up, and on the two other
 * full-screen surfaces a banner in the page flow would sit under or print
 * with: the Groove Sync follower view and the setlist print route.
 */
export function macDataAccessNoticeHeldBack({ viewerOpen, followerViewOpen, whatsNewOpen, pathname }: {
  viewerOpen: boolean;
  followerViewOpen: boolean;
  whatsNewOpen: boolean;
  pathname: string;
}): boolean {
  return viewerOpen || followerViewOpen || whatsNewOpen || pathname.endsWith('/print');
}

/** `window.localStorage`, or undefined where touching it throws (blocked site data). */
export function browserLocalStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * True when the flag is set. Also true when storage is missing or throws:
 * a Dismiss that cannot be remembered would bring the banner back every
 * launch, so an unreadable flag shows nothing.
 */
export function readMacDataAccessNoticeSeen(storage: Storage | undefined): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(MAC_DATA_ACCESS_NOTICE_SEEN_KEY) !== null;
  } catch {
    return true;
  }
}

export function markMacDataAccessNoticeSeen(storage: Storage | undefined): void {
  try {
    storage?.setItem(MAC_DATA_ACCESS_NOTICE_SEEN_KEY, new Date().toISOString());
  } catch {
    // The banner still closes on local state; the next launch reads the
    // same throwing storage and shows nothing.
  }
}
