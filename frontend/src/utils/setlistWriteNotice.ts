/**
 * The one-line toast a setlist-opened chart shows after a rendition change
 * (#886): saved, failed, kept read-only, or held by the book. Pure copy; the
 * hook owns the state and the timer.
 */
export interface SetlistWriteNotice {
  outcome: 'saved' | 'offline' | 'failed' | 'read-only' | 'book-held';
  songTitle: string;
  setlistName?: string;
  ownerName?: string | null;
  reason?: string;
  at: number;
}

export function setlistWriteNoticeText(
  n: SetlistWriteNotice,
  me: string | null,
): { text: string; tone: 'ink' | 'danger' } {
  const setlist = n.setlistName || 'this setlist';
  switch (n.outcome) {
    case 'saved':
      return { text: `Updated ${n.songTitle} in ${setlist}.`, tone: 'ink' };
    case 'offline':
      return { text: `Saved on this device; it reaches ${setlist} when you're back online.`, tone: 'ink' };
    case 'failed': {
      const reason = (n.reason ?? '').replace(/\.+$/, '');
      return {
        text: reason
          ? `Couldn't update ${n.songTitle} in ${setlist}: ${reason}.`
          : `Couldn't update ${n.songTitle} in ${setlist}.`,
        tone: 'danger',
      };
    }
    case 'read-only':
      return {
        text: `Signed in as ${me || 'you'}. ${setlist} belongs to ${n.ownerName || 'someone else'}, so this change is kept for this view only.`,
        tone: 'ink',
      };
    case 'book-held':
      return { text: `${setlist} follows a book, so the key is kept as your own preference.`, tone: 'ink' };
  }
}
