// One-tap library import: the app fetches Eric's release zip itself. The bytes
// come from the public bucket `musicforge-bundles` with a plain fetch: no
// credentials, no auth header, so the browser sends no preflight. If the
// bucket cannot serve them (a missing zip answers 403, CORS or the bucket not
// set up yet rejects the fetch), the backend's signed route is the fallback
// until lane 5 removes it; it signs a short-lived S3 URL and never touches the
// bytes. One 60 s deadline covers every request. Any failure throws; the offer
// falls back to the Download link and picker.
//
// `./api` is loaded with a dynamic import, as in bandApi.ts: it imports
// `../firebase`, which initializes Firebase at import time and throws under
// vitest on CI, and the offer that imports this module renders in many tests.
// It now loads only on the fallback path.
import { bothSourcesFailedMessage, bucketFailedWarning, publicReleaseZipUrl } from './releaseDownloadLogic';

export const RELEASE_DOWNLOAD_TIMEOUT_MS = 60_000;

async function fetchZip(url: string, signal: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Release zip download refused: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function downloadReleaseZip(tag: string): Promise<Uint8Array> {
  const bucketUrl = publicReleaseZipUrl(tag);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RELEASE_DOWNLOAD_TIMEOUT_MS);
  try {
    return await fetchZip(bucketUrl, controller.signal);
  } catch (bucketErr) {
    if (controller.signal.aborted) throw bucketErr;
    console.warn(bucketFailedWarning(bucketErr));
    try {
      const { api } = await import('./api');
      const signedUrl = await api.getReleaseZipUrl(tag, controller.signal);
      return await fetchZip(signedUrl, controller.signal);
    } catch (routeErr) {
      if (controller.signal.aborted) throw routeErr;
      throw new Error(bothSourcesFailedMessage(bucketErr, routeErr));
    }
  } finally {
    clearTimeout(timer);
  }
}
