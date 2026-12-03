// Where the chords view gets a Core's form file (#1087): the device's copy
// first, so the view opens offline, and one GET second, written through so the
// next open (or the next offline one) finds it.
import type { CoreForm } from '@/lib/coreForm';
import { fetchForm } from '@/services/deviceLibraryFetch';
import type { ScoreMirror } from '@/storage/scoreMirror';

/** The form file of a Core: the device's copy, else one GET, written through. Null when neither has a form whose
 *  coreSha256 is `sha256`. A network failure rejects, as fetchForm does. A failed write never fails the read. */
export async function readCoreForm(
  sha256: string,
  mirror: ScoreMirror | null,
  signal?: AbortSignal,
): Promise<CoreForm | null> {
  if (mirror) {
    // A device that cannot be read is a device with no copy: fall through to the network.
    const held = await mirror.getForm(sha256).catch(() => undefined);
    if (held && held.coreSha256 === sha256) return held;
  }
  const fetched = await fetchForm(sha256, signal);
  if (!fetched || fetched.coreSha256 !== sha256) return null;
  if (mirror) await mirror.putForms([fetched]).catch(() => {});
  return fetched;
}
