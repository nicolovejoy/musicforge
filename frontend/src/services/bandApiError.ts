/**
 * Pure error type for band-endpoint failures (#429). Deliberately has no
 * imports: `groupLookupLogic.ts` needs `BandApiError` for its retry rule and
 * must stay Firebase-free, and `bandApi.ts` itself must not touch Firebase at
 * module-load time (see bandApi.ts's header comment) — so this type lives on
 * its own rather than in either of those modules, where a transitive import
 * would drag `../firebase` in behind it.
 */

export const ALREADY_MEMBER_ERROR = 'Already a member of this band';

export class BandApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; this.name = 'BandApiError'; }
}
