/**
 * "Listen" link builder (#328): opens a streaming service's SEARCH for the
 * song's reference recording. Search-only by design — no catalog matching,
 * no developer tokens, works for anyone regardless of subscription.
 *
 * Query = "<Title>" <cleaned tempo_source>  (Eric's bracketed recording ref,
 *                                            e.g. "Frank Sinatra 1956")
 *       → "<Title>" <first preset singer>
 *       → "<Title>"
 *
 * Contract cases live in tests/fixtures/listen-link-contract.json and are
 * driven by listenLink.test.ts; the iOS leg must build byte-identical queries.
 */

export type ListenService = 'youtube' | 'appleMusic' | 'spotify';

export const LISTEN_SERVICES: ReadonlyArray<{ id: ListenService; label: string }> = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'appleMusic', label: 'Apple Music' },
  { id: 'spotify', label: 'Spotify' },
];

export const DEFAULT_LISTEN_SERVICE: ListenService = 'youtube';

export function isListenService(value: unknown): value is ListenService {
  return value === 'youtube' || value === 'appleMusic' || value === 'spotify';
}

/**
 * The catalog's tempo_source is parsed greedily (first `[` to last `]`), so
 * "X or Y" tempo marks leak junk like "Frank Sinatra 1955] or Medium Fast
 * [Red Norvo 1939". Keep only the text before the first `]`, and drop a
 * trailing ", NN BPM" annotation.
 */
export function cleanTempoSource(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw;
  const bracket = s.indexOf(']');
  if (bracket >= 0) s = s.slice(0, bracket);
  s = s.replace(/,\s*\d+\s*BPM\s*$/i, '');
  s = s.trim();
  return s.length ? s : null;
}

export interface ListenQueryInput {
  title: string;
  tempoSource?: string | null;
  singers?: ReadonlyArray<string> | null;
}

export function buildListenQuery({ title, tempoSource, singers }: ListenQueryInput): string {
  const t = `"${title.trim()}"`;
  const source = cleanTempoSource(tempoSource);
  if (source) return `${t} ${source}`;
  const singer = singers?.find((s) => s && s.trim().length)?.trim();
  if (singer) return `${t} ${singer}`;
  return t;
}

export function buildListenUrl(service: ListenService, query: string): string {
  const q = encodeURIComponent(query);
  switch (service) {
    case 'appleMusic':
      return `https://music.apple.com/us/search?term=${q}`;
    case 'spotify':
      return `https://open.spotify.com/search/${q}`;
    case 'youtube':
    default:
      return `https://www.youtube.com/results?search_query=${q}`;
  }
}

/** First singer credited on any preset, in catalog order. */
export function firstPresetSinger(
  presets: ReadonlyArray<{ singers?: string[] | null }> | null | undefined,
): string[] {
  if (!presets) return [];
  const out: string[] = [];
  for (const p of presets) for (const s of p.singers ?? []) out.push(s);
  return out;
}
