// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { musicXmlFixture } from '@/lib/musicXml/musicXmlFixture';
import { readScoreForImport } from './scoreImportReading';

/** A File whose bytes can be read: jsdom's File has no arrayBuffer. */
function picked(text: string, name: string): File {
  const f = new File([text], name);
  const bytes = new TextEncoder().encode(text);
  Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes.slice().buffer });
  return f;
}

const tune = musicXmlFixture({ title: 'Read Tune', composer: 'A. Writer', bars: [{ chords: [{ root: 'C' }] }] });

describe('readScoreForImport', () => {
  it('reads a MusicXML file into a score and hashes its bytes as picked', async () => {
    const read = await readScoreForImport(picked(tune, 'tune.musicxml'), { hash: async (b) => `len-${b.length}` });
    expect(read.sha256).toBe(`len-${new TextEncoder().encode(tune).length}`);
    expect(read.result.ok && read.result.score.title).toBe('Read Tune');
  });

  it('a file that is not MusicXML reads as notMusicXml; a hash that fails gives null', async () => {
    const read = await readScoreForImport(picked('not xml', 'x.xml'), { hash: async () => { throw new Error('no'); } });
    expect(read).toEqual({ sha256: null, result: { ok: false, reason: 'notMusicXml' } });
  });

  it('a file that cannot be read at all reads as notMusicXml', async () => {
    const broken = new File([tune], 'x.musicxml');
    Object.defineProperty(broken, 'arrayBuffer', { value: () => Promise.reject(new Error('gone')) });
    expect(await readScoreForImport(broken)).toEqual({ sha256: null, result: { ok: false, reason: 'notMusicXml' } });
  });
});
