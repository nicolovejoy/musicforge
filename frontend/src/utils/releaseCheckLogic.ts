// Release check, pure part: read GitHub's "latest release" JSON for Eric's
// bundle and decide whether to offer an import. The fetch lives in
// services/releaseCheck.ts.

export interface LatestRelease {
  tag: string;
  /** The integer in the tag `bundle-<ordinal>`; matches the manifest's `release.ordinal`. */
  ordinal: number;
  publishedAt: string;
  zipUrl: string;
  zipBytes: number;
}

export type UpdateOffer =
  | { kind: 'none' }
  | { kind: 'first'; release: LatestRelease }
  | { kind: 'update'; release: LatestRelease };

const TAG_RE = /^bundle-(\d{1,9})$/;
const ASSET_RE = /\.musicforge\.zip$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse GitHub's release JSON (untrusted); null unless it is a `bundle-<int>` release with a `*.musicforge.zip` asset. */
export function parseLatestRelease(json: unknown): LatestRelease | null {
  if (!isRecord(json) || typeof json.tag_name !== 'string' || typeof json.published_at !== 'string') return null;
  const m = TAG_RE.exec(json.tag_name);
  if (!m || !Array.isArray(json.assets)) return null;
  for (const a of json.assets) {
    if (!isRecord(a) || typeof a.name !== 'string' || !ASSET_RE.test(a.name)) continue;
    if (typeof a.browser_download_url !== 'string' || typeof a.size !== 'number') continue;
    return { tag: json.tag_name, ordinal: Number(m[1]), publishedAt: json.published_at, zipUrl: a.browser_download_url, zipBytes: a.size };
  }
  return null;
}

export function updateOffer(latest: LatestRelease | null, lastImported: { ordinal: number } | null): UpdateOffer {
  if (!latest) return { kind: 'none' };
  if (!lastImported) return { kind: 'first', release: latest };
  return latest.ordinal > lastImported.ordinal ? { kind: 'update', release: latest } : { kind: 'none' };
}

/**
 * Whether an offer already on screen still stands: its release is newer than
 * the one the profile holds, or an import of it was started on this very offer
 * (its progress and outcome stay up until it is replaced). An import finished
 * elsewhere (the setlist file picker, another device) records the release on
 * the profile and so takes the offer away.
 */
export function offerStands(release: { ordinal: number }, lastImported: { ordinal: number } | null, started: boolean): boolean {
  return started || !lastImported || release.ordinal > lastImported.ordinal;
}
