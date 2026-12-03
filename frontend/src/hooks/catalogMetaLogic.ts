/**
 * Reading `catalogMeta/current`, the small Firestore doc lane 1 writes
 * (`catalog_sync.write_catalog_meta`): the Include version per provider and the
 * chart-options registry. Pure logic; the listener that feeds it lives elsewhere.
 *
 * The spec's rule (2.2 item 5): a missing doc must never read as "no Include
 * version". Without providers every PDF signature gets an empty version and an
 * offline device finds none of its saved charts. So a doc the server says is
 * missing (or has no usable providers) sends the session to the route, while a
 * doc missing only from the device cache waits for the server to answer.
 */
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { ChartOptionsRegistry } from '@/types/catalog';

export const CATALOG_META_COLLECTION = 'catalogMeta';
export const CATALOG_META_DOC = 'current';

export interface CatalogMeta {
  /** null unless every provider carries a non-empty includeVersion and there is at least one. */
  providers: ChartProviders | null;
  /** null unless options is a non-empty array of {name: string, type: string} and choices an array of {option: string, name: string}. */
  registry: ChartOptionsRegistry | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validProviders(value: unknown): ChartProviders | null {
  if (!isObject(value)) return null;
  const entries = Object.values(value);
  if (entries.length === 0) return null;
  for (const provider of entries) {
    if (!isObject(provider)) return null;
    const version = provider.includeVersion;
    if (typeof version !== 'string' || version === '') return null;
  }
  return value as ChartProviders;
}

function validRegistry(value: unknown): ChartOptionsRegistry | null {
  if (!isObject(value)) return null;
  const { options, choices } = value;
  if (!Array.isArray(options) || options.length === 0) return null;
  if (!Array.isArray(choices)) return null;
  const optionsOk = options.every(
    (o) => isObject(o) && typeof o.name === 'string' && typeof o.type === 'string',
  );
  const choicesOk = choices.every(
    (c) => isObject(c) && typeof c.option === 'string' && typeof c.name === 'string',
  );
  return optionsOk && choicesOk ? (value as unknown as ChartOptionsRegistry) : null;
}

/** Keeps each valid part as given (labels included); never throws. */
export function catalogMetaFromDoc(data: unknown): CatalogMeta {
  if (!isObject(data)) return { providers: null, registry: null };
  return {
    providers: validProviders(data.providers),
    registry: validRegistry(data.chartOptionsRegistry),
  };
}

export type MetaSnapshot = { exists: boolean; fromCache: boolean; meta: CatalogMeta | null };

/**
 * 'use': providers are known. 'wait': nothing decisive yet (missing or invalid,
 * from the device cache only). 'route': the server says there is no usable doc,
 * or the listener failed; this session reads the route. The registry's validity
 * does not affect the verdict (a bad registry falls back on its own).
 */
export function metaVerdict(snapshot: MetaSnapshot | 'error'): 'use' | 'wait' | 'route' {
  if (snapshot === 'error') return 'route';
  if (snapshot.exists && snapshot.meta?.providers) return 'use';
  return snapshot.fromCache ? 'wait' : 'route';
}
