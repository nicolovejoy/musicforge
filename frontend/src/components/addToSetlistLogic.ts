/**
 * Add to Setlist modal decisions (#548), pure so they test without React or
 * Firebase.
 */
import type { AddSetlistItemInput, Setlist } from '@/types/setlist';
import type { ChartRendition } from '@/types/chartRendition';
import { projectForCarrier, stripCatalogTempo, type CatalogTempo } from '@/types/renditionCodec';
import { normalizeKeyToApi } from '@/utils/keyConvert';

/** What `onAdded` reports: the setlist the song landed in. */
export type AddedSetlist = Pick<Setlist, 'id' | 'name'>;

/**
 * The setlist to report after a successful add. A setlist the modal just
 * wrote (inline create, Copy to add) is not in the `setlists` snapshot yet —
 * the subscription delivers it later — so its id + name pass straight
 * through. Anything else is looked up in the snapshot; `null` when it is in
 * neither, and the caller skips `onAdded`.
 */
export function resolveAddedSetlist(
  setlistId: string,
  setlists: readonly Setlist[],
  justCreated?: AddedSetlist,
): AddedSetlist | null {
  if (justCreated && justCreated.id === setlistId) return justCreated;
  const found = setlists.find(s => s.id === setlistId);
  return found ? { id: found.id, name: found.name } : null;
}


/**
 * The item Add to Setlist writes: the pointer fields the viewer knows, each
 * present only when set (the page range of a song of a PDF with many songs
 * included), and the viewer's whole rendition projected to the fields a
 * setlist item carries (types/renditionCodec.ts), minus a tempo that is just
 * the song default (leak 4). #240: the BarStock viewer's key is chart form, so
 * it is normalized here.
 */
export function addToSetlistInput(args: {
  songTitle: string;
  songID?: string | null;
  chartId?: string;
  pdfSha256?: string;
  pdfKey?: string;
  pdfPages?: string;
  rendition: ChartRendition;
  catalogTempo?: CatalogTempo;
}): AddSetlistItemInput {
  const { songTitle, songID, chartId, pdfSha256, pdfKey, pdfPages, rendition, catalogTempo } = args;
  return {
    songTitle,
    songID: songID ?? null,
    ...(chartId ? { chartId } : {}),
    ...(pdfSha256 ? { pdfSha256 } : {}),
    ...(pdfKey ? { pdfKey } : {}),
    ...(pdfPages ? { pdfPages } : {}),
    rendition: projectForCarrier(
      stripCatalogTempo(
        { ...rendition, title: songTitle, concertKey: normalizeKeyToApi(rendition.concertKey) },
        catalogTempo ?? {},
      ),
      'setlistItem',
    ),
  };
}
