// A MusicXML file's bytes as a parsed document and then a BarStock score.
// `.mxl` is a zip whose META-INF/container.xml names the score file; a plain
// `.musicxml` or `.xml` is the score itself. Every failure is returned, none
// is thrown, so the dialog has one shape to handle.

import { unzipSync } from 'fflate';
import { readMusicXml, type ReadFailure } from './musicXmlRead';
import { musicXmlToBarstock, type ImportedScore } from './musicXmlToBarstock';

/** The largest score file this reads, unpacked. */
export const MAX_ROOT_FILE_BYTES = 20 * 1024 * 1024;
/** META-INF/container.xml is a few hundred bytes; anything far past that is not one. */
const MAX_CONTAINER_BYTES = 64 * 1024;

const CONTAINER_PATH = 'META-INF/container.xml';
const notMusicXml: ReadFailure = { ok: false, reason: 'notMusicXml' };

export type OpenResult = { ok: true; doc: Document } | ReadFailure;
export type ImportResult = { ok: true; score: ImportedScore } | ReadFailure;

const isZip = (bytes: Uint8Array) => bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/** The encoding an XML declaration names in the first 200 bytes ("ISO-8859-1"), or null. */
function declaredEncoding(bytes: Uint8Array): string | null {
  const head = String.fromCharCode(...bytes.subarray(0, 200));
  const match = /^\s*<\?xml[^>]*?\sencoding\s*=\s*["']([A-Za-z0-9._:-]+)["']/.exec(head);
  return match ? match[1] : null;
}

/** Bytes to text, honouring a UTF-8 or UTF-16 byte order mark, else the declared
 *  encoding; UTF-8 when there is neither or the label is unknown. */
function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes);
  const label = declaredEncoding(bytes);
  // A declaration read as single bytes cannot be UTF-16, whatever it says.
  if (label && !/^utf-?16/i.test(label)) {
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // An unknown label: read it as UTF-8.
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function parseXml(text: string): Document | null {
  try {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (!doc.documentElement || doc.getElementsByTagName('parsererror').length > 0) return null;
    return doc;
  } catch {
    return null;
  }
}

const isScoreName = (name: string) => /\.(xml|musicxml)$/i.test(name) && !name.toUpperCase().startsWith('META-INF/');

/** The score file's bytes inside an archive, or null when there is none or it is too large. */
function unpackRoot(bytes: Uint8Array): Uint8Array | null {
  const sizes = new Map<string, number>();
  let container: Uint8Array | undefined;
  try {
    // The filter sees every entry's name and recorded size, and inflates only what it accepts.
    const first = unzipSync(bytes, {
      filter: (file) => {
        sizes.set(file.name, file.originalSize);
        return file.name === CONTAINER_PATH && file.originalSize <= MAX_CONTAINER_BYTES;
      },
    });
    container = first[CONTAINER_PATH];
  } catch {
    return null;
  }

  let rootName: string | undefined;
  if (container) {
    const doc = parseXml(decode(container));
    const named = doc?.getElementsByTagName('rootfile')[0]?.getAttribute('full-path') ?? '';
    if (named && sizes.has(named)) rootName = named;
  }
  rootName ??= [...sizes.keys()].find(isScoreName);
  if (!rootName) return null;
  if ((sizes.get(rootName) ?? 0) > MAX_ROOT_FILE_BYTES) return null;

  try {
    const second = unzipSync(bytes, { filter: (file) => file.name === rootName && file.originalSize <= MAX_ROOT_FILE_BYTES });
    const root = second[rootName];
    return root && root.length <= MAX_ROOT_FILE_BYTES ? root : null;
  } catch {
    return null;
  }
}

export function openMusicXml(bytes: Uint8Array, fileName: string): OpenResult {
  let xml = bytes;
  if (isZip(bytes) || /\.mxl$/i.test(fileName)) {
    const root = unpackRoot(bytes);
    if (!root) return notMusicXml;
    xml = root;
  } else if (bytes.length > MAX_ROOT_FILE_BYTES) {
    return notMusicXml;
  }
  const doc = parseXml(decode(xml));
  return doc ? { ok: true, doc } : notMusicXml;
}

/** The one call the import dialog makes: bytes in, a BarStock score or a typed failure out. */
export function importMusicXml(bytes: Uint8Array, fileName: string): ImportResult {
  const opened = openMusicXml(bytes, fileName);
  if (!opened.ok) return opened;
  const read = readMusicXml(opened.doc);
  if (!read.ok) return read;
  return { ok: true, score: musicXmlToBarstock(read, fileName.replace(/\.(mxl|musicxml|xml)$/i, '')) };
}
