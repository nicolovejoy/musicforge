// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importMusicXml, MAX_ROOT_FILE_BYTES, openMusicXml } from './musicXmlOpen';
import { musicXmlFixture } from './musicXmlFixture';

const score = (title = 'Test Tune') =>
  musicXmlFixture({ title, bars: [{ chords: [{ root: 'C' }] }, { chords: [{ root: 'G', kind: 'dominant' }] }] });

const container = (path: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="${path}" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>`;

const zip = (files: Record<string, string | Uint8Array>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, typeof data === 'string' ? strToU8(data) : data])));

describe('openMusicXml', () => {
  it('parses a plain .musicxml file', () => {
    const result = openMusicXml(strToU8(score()), 'tune.musicxml');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.doc.documentElement.tagName).toBe('score-partwise');
  });

  it('reads the root file the container names, not the first file', () => {
    const bytes = zip({
      'META-INF/container.xml': container('real/score.xml'),
      'a-first.xml': '<other/>',
      'real/score.xml': score('Named'),
    });
    const result = openMusicXml(bytes, 'tune.mxl');
    expect(result.ok && result.doc.getElementsByTagName('work-title')[0].textContent).toBe('Named');
  });

  it('falls back to the first .xml outside META-INF when there is no container', () => {
    const bytes = zip({ 'META-INF/other.xml': '<other/>', 'dir/score.musicxml': score('Fallback') });
    const result = openMusicXml(bytes, 'tune.mxl');
    expect(result.ok && result.doc.getElementsByTagName('work-title')[0].textContent).toBe('Fallback');
  });

  it('falls back when the container names a file the archive lacks', () => {
    const bytes = zip({ 'META-INF/container.xml': container('missing.xml'), 'score.xml': score('Present') });
    const result = openMusicXml(bytes, 'tune.mxl');
    expect(result.ok && result.doc.getElementsByTagName('work-title')[0].textContent).toBe('Present');
  });

  it('unzips by signature even when the name does not say .mxl', () => {
    const bytes = zip({ 'score.xml': score() });
    expect(openMusicXml(bytes, 'tune.xml').ok).toBe(true);
  });

  it('refuses an archive with no root file', () => {
    const bytes = zip({ 'META-INF/container.xml': container('x.xml'), 'readme.txt': 'hello' });
    expect(openMusicXml(bytes, 'tune.mxl')).toEqual({ ok: false, reason: 'notMusicXml' });
  });

  it('refuses a corrupt archive', () => {
    const bytes = zip({ 'score.xml': score() });
    const broken = bytes.slice(0, Math.floor(bytes.length / 2));
    expect(openMusicXml(broken, 'tune.mxl')).toEqual({ ok: false, reason: 'notMusicXml' });
    expect(openMusicXml(strToU8('not a zip at all'), 'tune.mxl')).toEqual({ ok: false, reason: 'notMusicXml' });
  });

  it('refuses a root file over the limit, from its recorded size', () => {
    const big = `<score-partwise>${' '.repeat(MAX_ROOT_FILE_BYTES + 1)}</score-partwise>`;
    const bytes = zip({ 'score.xml': big });
    expect(openMusicXml(bytes, 'tune.mxl')).toEqual({ ok: false, reason: 'notMusicXml' });
  });

  it('refuses text that is not well-formed XML', () => {
    expect(openMusicXml(strToU8('<score-partwise><part></score-partwise>'), 'tune.xml')).toEqual({
      ok: false,
      reason: 'notMusicXml',
    });
    expect(openMusicXml(strToU8(''), 'tune.xml')).toEqual({ ok: false, reason: 'notMusicXml' });
  });

  it('honours a UTF-8 byte order mark', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8(score('Café'))]);
    const result = openMusicXml(bytes, 'tune.xml');
    expect(result.ok && result.doc.getElementsByTagName('work-title')[0].textContent).toBe('Café');
  });

  it('decodes by the encoding the XML declaration names when there is no byte order mark', () => {
    const text = score('Café').replace('encoding="UTF-8"', 'encoding="ISO-8859-1"');
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
    expect(bytes.includes(0xe9)).toBe(true);
    const result = openMusicXml(bytes, 'tune.xml');
    expect(result.ok && result.doc.getElementsByTagName('work-title')[0].textContent).toBe('Café');
  });

  it('falls back to UTF-8 when the declared encoding is unknown', () => {
    const text = score('Café').replace('encoding="UTF-8"', 'encoding="no-such-encoding"');
    const result = openMusicXml(strToU8(text), 'tune.xml');
    expect(result.ok && result.doc.getElementsByTagName('work-title')[0].textContent).toBe('Café');
  });

  it('reads UTF-16 with a byte order mark, either order', () => {
    const text = score('Café');
    const le = new Uint8Array(2 + text.length * 2);
    const be = new Uint8Array(2 + text.length * 2);
    le.set([0xff, 0xfe]);
    be.set([0xfe, 0xff]);
    for (let i = 0; i < text.length; i += 1) {
      const c = text.charCodeAt(i);
      le[2 + i * 2] = c & 0xff;
      le[3 + i * 2] = c >> 8;
      be[2 + i * 2] = c >> 8;
      be[3 + i * 2] = c & 0xff;
    }
    for (const bytes of [le, be]) {
      const result = openMusicXml(bytes, 'tune.xml');
      expect(result.ok && result.doc.getElementsByTagName('work-title')[0].textContent).toBe('Café');
    }
  });
});

describe('importMusicXml', () => {
  it('turns a plain file into a BarStock score', () => {
    const result = importMusicXml(strToU8(score('Plain')), 'plain.musicxml');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.score.title).toBe('Plain');
      expect(result.score.key).toBe('C');
      expect(result.score.barstock).toContain('C');
    }
  });

  it('turns a compressed file into a BarStock score', () => {
    const bytes = zip({ 'META-INF/container.xml': container('score.xml'), 'score.xml': score('Packed') });
    const result = importMusicXml(bytes, 'packed.mxl');
    expect(result.ok && result.score.title).toBe('Packed');
  });

  it('titles a file with no title after its file name, without the extension', () => {
    const xml = musicXmlFixture({ bars: [{ chords: [{ root: 'C' }] }] });
    const result = importMusicXml(strToU8(xml), 'My Tune.musicxml');
    expect(result.ok && result.score.title).toBe('My Tune');
  });

  it('titles a file with a placeholder title after its file name', () => {
    const xml = musicXmlFixture({ title: 'Untitled score', bars: [{ chords: [{ root: 'C' }] }] });
    const result = importMusicXml(strToU8(xml), 'My Tune.musicxml');
    expect(result.ok && result.score.title).toBe('My Tune');
  });

  it('passes the reader failures through typed', () => {
    const timewise = musicXmlFixture({ root: 'score-timewise', bars: [{ chords: [{ root: 'C' }] }] });
    expect(importMusicXml(strToU8(timewise), 't.xml')).toEqual({ ok: false, reason: 'timewise' });
    expect(importMusicXml(strToU8(musicXmlFixture({ bars: [{}] })), 't.xml')).toEqual({ ok: false, reason: 'noChords' });
    expect(importMusicXml(strToU8('<html/>'), 't.xml')).toEqual({ ok: false, reason: 'notMusicXml' });
  });

  it('never throws on garbage', () => {
    expect(importMusicXml(new Uint8Array([0, 1, 2, 3, 255]), 'x.mxl')).toEqual({ ok: false, reason: 'notMusicXml' });
  });
});
