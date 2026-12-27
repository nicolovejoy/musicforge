import type { Setlist } from '@/types/setlist';

/**
 * Opt-in setlists for the signed-in e2e user. The e2e seam reads no Firestore, so the list is empty; a
 * spec seeds `localStorage['e2e-setlists']` (a JSON array of `{ id, name, owned?, groupId?, updatedAt? }`)
 * via addInitScript to see rows. `owned` defaults to true; `owned: false` gives the setlist another owner,
 * so it lands under "Shared with me". `groupId` shares it read-only with that group; `updatedAt` is an ISO
 * date. The caller (SetlistProvider) guards on `IS_E2E`, the literal `false` in every real build, so this is
 * compile-stripped there; it reads nothing unless the key is set.
 */
interface SeededSetlist {
  id: string;
  name: string;
  owned?: boolean;
  groupId?: string;
  updatedAt?: string;
}

export function e2eSeededSetlists(uid: string): Setlist[] {
  try {
    const raw = JSON.parse(localStorage.getItem('e2e-setlists') ?? '[]') as SeededSetlist[];
    return raw.map(({ id, name, owned = true, groupId, updatedAt }) => {
      const date = updatedAt ? new Date(updatedAt) : new Date(0);
      return {
        id,
        name,
        ownerId: owned ? uid : 'e2e-other-user',
        shares: groupId ? [{ kind: 'group', id: groupId }] : [],
        createdAt: date,
        updatedAt: date,
        items: [],
      };
    });
  } catch {
    return [];
  }
}
