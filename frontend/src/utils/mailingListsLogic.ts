/**
 * Which email lists a MusicForge account is subscribed to (#398).
 *
 * A registry: one array is the single point of extension (add an entry here and nothing
 * else changes on the client — Settings reads its lists from this file), and
 * a pure resolve function merges sparse stored overrides over the defaults.
 * The consent gate's email choice writes the same `mailingLists` key.
 *
 * One list, Product updates, and it defaults OFF — email is opt-in, ruled
 * 2026-11-16 (#580; it was opt-out, ruled 2026-09-04). An account that has
 * not said yes receives nothing. `bandAnnouncements` was removed 2026-09-07 (#433): it
 * was never requested and nothing ever sent to it. Profiles that already
 * carry `mailingLists.bandAnnouncements` keep the key — it is simply never
 * read again (ruled 2026-09-07, no migration).
 *
 * A Python mirror of this registry is planned for PR 2 of the #398 plan
 * (tools/sync_resend_audiences.py, not written yet). Deliberately a mirror
 * rather than shared code across the JS/Python boundary — same precedent as
 * _lilypond_cache_stale_reason mirroring a JS cache key.
 */

export type MailingListId = 'productUpdates';

/** Sparse per-user overrides as stored on the profile (`mailingLists`). */
export type MailingListPrefs = Partial<Record<MailingListId, boolean>>;

export interface MailingListSpec {
  id: MailingListId;
  label: string;
  description: string;
  default: boolean;
}

export const MAILING_LISTS: readonly MailingListSpec[] = [
  {
    id: 'productUpdates',
    label: 'Occasional product updates from Nico, by email',
    description: '',
    default: false,
  },
];

export type MailingListSubscriptions = Record<MailingListId, boolean>;

/** Merge stored overrides over the defaults. Anything that is not a boolean
 *  (missing, or a stray value from another client) falls back to the
 *  default, which is off: only a stored boolean says otherwise. */
export function resolveMailingListSubscriptions(prefs?: MailingListPrefs | null): MailingListSubscriptions {
  const out = {} as MailingListSubscriptions;
  for (const list of MAILING_LISTS) {
    const stored = prefs?.[list.id];
    out[list.id] = typeof stored === 'boolean' ? stored : list.default;
  }
  return out;
}
