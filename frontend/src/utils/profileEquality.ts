import type { UserProfile } from '@/types/userProfile';

/** JSON.stringify with recursively sorted object keys, so field order never affects equality. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

/**
 * Content equality for profile snapshots, ignoring the write timestamps.
 * A write that only touches updatedAt (a "touch") carries no user-visible
 * change and must not re-render every profile consumer in the app.
 */
export function profileContentEqual(a: UserProfile | null, b: UserProfile | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const strip = (p: UserProfile) => {
    const rest: Record<string, unknown> = { ...p };
    delete rest.createdAt;
    delete rest.updatedAt;
    return rest;
  };
  return stableStringify(strip(a)) === stableStringify(strip(b));
}
