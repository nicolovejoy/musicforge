// Reads one MusicXML file on the device for the import list: the score importMusicXml makes of it, and the hash of
// its bytes as picked (what tells a source already kept). Never throws. Nothing here leaves the device.
import { importMusicXml, type ImportResult } from '@/lib/musicXml/musicXmlOpen';
import { sha256Hex } from '@/utils/bundleHash';

export interface ScoreReadResult {
  /** Hex SHA-256 of the file's bytes; null when it could not be computed. */
  sha256: string | null;
  result: ImportResult;
}

const UNREADABLE: ScoreReadResult = { sha256: null, result: { ok: false, reason: 'notMusicXml' } };

export async function readScoreForImport(
  file: File,
  deps: { hash?: (bytes: Uint8Array) => Promise<string> } = {},
): Promise<ScoreReadResult> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return UNREADABLE;
  }
  const hash = deps.hash ?? sha256Hex;
  const sha256 = await hash(bytes).catch(() => null);
  return { sha256, result: importMusicXml(bytes, file.name) };
}
