// The device library's bucket reads: a Core, an Include zip and a Core's form
// file. A plain GET with no credentials and no header, so the browser sends no
// preflight (the bucket's CORS refuses HEAD). A file the bucket does not have yet
// answers 403, not 404, because the bucket grants no listing: both mean "not
// there yet" and answer null. Any other status or a network failure throws. A
// Core and a zip come back as the bytes that came, since a caller that checks a
// hash hashes these, never decoded text; a form file comes back parsed and
// checked, or null when it is not a form.
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import { coreUrl, formUrl, includeZipUrl } from '@/utils/deviceLibraryLogic';

export const LIBRARY_FETCH_TIMEOUT_MS = 30_000;

/** GET; 403 and 404 answer null; another status throws `HTTP <status>`; the body as bytes. */
export async function fetchLibraryFile(url: string, signal?: AbortSignal): Promise<Uint8Array | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIBRARY_FETCH_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', onCallerAbort, { once: true });
  try {
    const response = await fetch(url, { method: 'GET', signal: controller.signal });
    if (response.status === 403 || response.status === 404) return null;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}

export const fetchCore = (sha256: string, signal?: AbortSignal) => fetchLibraryFile(coreUrl(sha256), signal);
export const fetchIncludeZip = (includeVersion: string, signal?: AbortSignal) => fetchLibraryFile(includeZipUrl(includeVersion), signal);

/** A Core's form file, read and checked. Null when the bucket has none (403, 404), or the bytes are not JSON or not a form. */
export async function fetchForm(sha256: string, signal?: AbortSignal): Promise<CoreForm | null> {
  const bytes = await fetchLibraryFile(formUrl(sha256), signal);
  if (!bytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    return null;
  }
  return parseCoreForm(value);
}
