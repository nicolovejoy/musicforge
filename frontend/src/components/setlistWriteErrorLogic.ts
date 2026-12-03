/**
 * Maps a Firestore write failure on a setlist to the copy the user sees.
 * Pure so it can be tested without Firebase.
 *
 * `describeSetlistWriteError` gives a sentence for `permission-denied` only:
 * since #560 (wave 2a) renaming or deleting a setlist is its owner's alone,
 * so everyone it is shared with sees this instead of a silent no-op.
 * Create and add (#548) are cause-neutral: the modal only offers a direct add
 * to the owner and a create needs no band, so their denials come from the
 * merge-day write fence, an abort back to rules that require a groupId, or a
 * future rules-side validation — not from ownership, and only rarely from a
 * lapsed sign-in. The copy names the way out, not a cause.
 *
 * `describeSetlistWriteFailure` (#548) is for surfaces that must say
 * something on every failure (the Add to Setlist modal, the Setlists page's
 * create): the permission-denied sentence when there is one, else a retry
 * sentence. Never null.
 */
export type SetlistWriteAction = 'delete' | 'rename' | 'create' | 'add' | 'update';

const COPY: Record<SetlistWriteAction, string> = {
  delete: "Only the setlist's owner can delete it.",
  rename: "Only the setlist's owner can rename it.",
  create: "Couldn't create the setlist right now. Reload the page and try again.",
  add: "Couldn't add the song right now. Reload the page and try again.",
  // Mid-sentence in the viewer toast (#886): no capital, no full stop.
  update: "reload the page and try again",
};

export function describeSetlistWriteError(err: unknown, action: SetlistWriteAction): string | null {
  const code = typeof err === 'object' && err !== null && 'code' in err
    ? (err as { code?: unknown }).code
    : undefined;
  return code === 'permission-denied' ? COPY[action] : null;
}

/** `copy` = Copy to add. It has no permission-denied sentence of its own: a
 *  denied copy is either the source being unshared or a lapsed sign-in, and
 *  the error cannot tell which. */
export type SetlistFailureAction = 'create' | 'add' | 'copy' | 'update';

const FALLBACK: Record<SetlistFailureAction, string> = {
  create: "Couldn't create the setlist. Check your connection and try again.",
  add: "Couldn't add the song to the setlist. Check your connection and try again.",
  copy: "Couldn't copy the setlist. Check your connection and try again.",
  // Used mid-sentence by the viewer toast (#886): no capital, no full stop.
  update: "check your connection and try again",
};

export function describeSetlistWriteFailure(err: unknown, action: SetlistFailureAction): string {
  const specific = action === 'copy' ? null : describeSetlistWriteError(err, action);
  return specific ?? FALLBACK[action];
}
