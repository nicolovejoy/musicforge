import type { Group } from '@/types/group';

/**
 * Opt-in bands for the signed-in e2e user. The e2e seam reads no Firestore, so Home has no bands; a spec
 * seeds `localStorage['e2e-groups']` (a JSON array of `{ id, name }`) via addInitScript to see the band
 * buttons. The caller (GroupsContext) guards on `IS_E2E`, which is the literal `false` in every real build,
 * so this is compile-stripped there; it reads nothing unless the key is set.
 */
export function e2eSeededGroups(): Group[] {
  try {
    const raw = JSON.parse(localStorage.getItem('e2e-groups') ?? '[]') as { id: string; name: string }[];
    return raw.map(({ id, name }) => ({ id, name, code: id, createdAt: new Date(0), updatedAt: new Date(0) }));
  } catch {
    return [];
  }
}
