import { describe, it, expect } from 'vitest';
import contract from '../../../tests/fixtures/song-annotations-contract.json';
import {
  encodeAnnotationDocId,
  annotationDocId,
  annotationCompatDocId,
  annotationDocIds,
  resolveAnnotation,
  resolveAnnotationText,
  decodeAnnotation,
  parseAnnotationInput,
  MAX_ANNOTATION_LENGTH,
  type SongAnnotation,
} from './songAnnotationsLogic';

const ann = (text: string, over: Partial<SongAnnotation> = {}): SongAnnotation => ({
  text,
  songID: null,
  title: 'x',
  updatedAt: null,
  ...over,
});

describe('annotation doc IDs', () => {
  it('leaves a plain title untouched', () => {
    expect(encodeAnnotationDocId('St. Thomas')).toBe('St. Thomas');
  });

  it('leaves a songID (ISO timestamp) untouched', () => {
    expect(encodeAnnotationDocId('2024-01-01T00:00:00.000000Z')).toBe('2024-01-01T00:00:00.000000Z');
  });

  it('escapes slashes, which Firestore forbids in a document ID', () => {
    expect(encodeAnnotationDocId('Love/Hate')).toBe('Love%2FHate');
  });

  it('is reversible — % is escaped first so two distinct titles cannot collide', () => {
    expect(encodeAnnotationDocId('100%2Fine')).toBe('100%252Fine');
    expect(encodeAnnotationDocId('100%2Fine')).not.toBe(encodeAnnotationDocId('100/ine'));
  });

  it('escapes the reserved . and .. document IDs', () => {
    expect(encodeAnnotationDocId('.')).toBe('%2E');
    expect(encodeAnnotationDocId('..')).toBe('%2E%2E');
  });

  it('escapes the reserved __*__ form', () => {
    expect(encodeAnnotationDocId('__proto__')).toBe('%5F_proto__');
  });

  it('clamps a pathological title below the Firestore ID limit', () => {
    expect(encodeAnnotationDocId('a'.repeat(5000)).length).toBe(1200);
  });

  it('keeps a dotted title one segment (no field-path fragmentation)', () => {
    expect(annotationDocId({ songID: null, title: 'Mr. P.C.' })).toBe('Mr. P.C.');
  });
});

describe('keying — songID-first with a title fallback (#223)', () => {
  it('keys a write on the songID when the song has one', () => {
    expect(annotationDocId({ songID: '2024-01-01T00:00:00.000000Z', title: 'St. Thomas' })).toBe(
      '2024-01-01T00:00:00.000000Z'
    );
  });

  it('keys a write on the title when there is no songID', () => {
    expect(annotationDocId({ songID: null, title: 'My Tune' })).toBe('My Tune');
  });

  it('treats an empty-string songID as absent', () => {
    expect(annotationDocId({ songID: '', title: 'E.S.P.' })).toBe('E.S.P.');
  });

  it('exposes the title as a compat doc ID only when it differs', () => {
    expect(annotationCompatDocId({ songID: 'sid', title: 'St. Thomas' })).toBe('St. Thomas');
    expect(annotationCompatDocId({ songID: null, title: 'My Tune' })).toBeUndefined();
  });

  // MUTATION GUARD: flipping resolution to title-first must turn this red.
  it('resolves the songID document over a stale title document (survives a retitle)', () => {
    const map = {
      '2024-01-01T00:00:00.000000Z': ann('current note'),
      'Old Title': ann('stale note'),
    };
    expect(
      resolveAnnotationText(map, { songID: '2024-01-01T00:00:00.000000Z', title: 'Old Title' })
    ).toBe('current note');
  });

  it('falls back to the title document when no songID document exists', () => {
    const map = { 'St. Thomas': ann('written before the song had an id') };
    expect(resolveAnnotationText(map, { songID: 'sid', title: 'St. Thomas' })).toBe(
      'written before the song had an id'
    );
  });

  it('resolves a songID-less song from its title document', () => {
    expect(resolveAnnotationText({ 'My Tune': ann('n') }, { songID: null, title: 'My Tune' })).toBe('n');
  });

  it('returns empty for a song with no annotation, and for an empty store', () => {
    expect(resolveAnnotationText({}, { songID: 'sid', title: 't' })).toBe('');
    expect(resolveAnnotationText(null, { songID: 'sid', title: 't' })).toBe('');
    expect(resolveAnnotation(undefined, { songID: 'sid', title: 't' })).toBeUndefined();
  });

  it('resolves through the slash escape (a slashed title is findable)', () => {
    const map = { 'Love%2FHate': ann('note') };
    expect(resolveAnnotationText(map, { songID: null, title: 'Love/Hate' })).toBe('note');
  });
});

describe('decodeAnnotation — tolerant', () => {
  it('decodes a well-formed document', () => {
    const d = decodeAnnotation(
      { text: ' capo 3 ', songID: 'sid', title: 'St. Thomas', updatedAt: new Date(5) },
      'sid'
    );
    expect(d).toEqual({ text: 'capo 3', songID: 'sid', title: 'St. Thomas', updatedAt: new Date(5) });
  });

  it('unwraps a Firestore Timestamp', () => {
    const d = decodeAnnotation({ text: 'x', title: 't', updatedAt: { toDate: () => new Date(7) } }, 'id');
    expect(d?.updatedAt).toEqual(new Date(7));
  });

  it('skips a document with no text, empty text, or a non-string text', () => {
    expect(decodeAnnotation({ title: 't' }, 'id')).toBeUndefined();
    expect(decodeAnnotation({ text: '   ', title: 't' }, 'id')).toBeUndefined();
    expect(decodeAnnotation({ text: 42, title: 't' }, 'id')).toBeUndefined();
  });

  it('skips a non-object', () => {
    expect(decodeAnnotation('nope', 'id')).toBeUndefined();
    expect(decodeAnnotation(null, 'id')).toBeUndefined();
    expect(decodeAnnotation([1], 'id')).toBeUndefined();
  });

  it('falls back to the doc ID when a title is missing', () => {
    expect(decodeAnnotation({ text: 'x' }, 'My Tune')?.title).toBe('My Tune');
  });

  it('caps an over-long stored note', () => {
    const d = decodeAnnotation({ text: 'a'.repeat(MAX_ANNOTATION_LENGTH + 500), title: 't' }, 'id');
    expect(d?.text.length).toBe(MAX_ANNOTATION_LENGTH);
  });
});

describe('parseAnnotationInput', () => {
  it('reports unchanged when the trimmed text matches what is stored', () => {
    expect(parseAnnotationInput('  capo 3  ', 'capo 3')).toEqual({ kind: 'unchanged' });
  });

  it('reports unchanged for an empty editor over no stored note', () => {
    expect(parseAnnotationInput('   ', null)).toEqual({ kind: 'unchanged' });
    expect(parseAnnotationInput('', undefined)).toEqual({ kind: 'unchanged' });
  });

  it('reports clear when the editor is emptied over a stored note', () => {
    expect(parseAnnotationInput('  ', 'capo 3')).toEqual({ kind: 'clear' });
  });

  it('reports set with the trimmed value', () => {
    expect(parseAnnotationInput('  capo 3\nwatch the tag ', 'capo 3')).toEqual({
      kind: 'set',
      value: 'capo 3\nwatch the tag',
    });
  });

  it('preserves interior newlines — a note is multi-line', () => {
    expect(parseAnnotationInput('a\n\nb', '')).toEqual({ kind: 'set', value: 'a\n\nb' });
  });

  it('caps a set at MAX_ANNOTATION_LENGTH', () => {
    const r = parseAnnotationInput('x'.repeat(MAX_ANNOTATION_LENGTH + 100), '');
    expect(r.kind).toBe('set');
    expect(r.kind === 'set' && r.value.length).toBe(MAX_ANNOTATION_LENGTH);
  });
});

describe('annotationDocIds — every key a write must touch', () => {
  // Regression guard for the review's confirmed data-loss path. A viewer can
  // open before the catalog resolves (/history is interactive first, and
  // nothing backfills songID into an already-open viewer), so the SAME song is
  // sometimes {songID, title} and sometimes {title} alone. Writing only the
  // canonical key made those two views diverge into two documents, and the
  // delete-the-compat-key save then destroyed the newer one.

  it('writes both keys when the song has a songID', () => {
    const ref = { songID: '2024-01-01T00:00:00.000000Z', title: 'St. Thomas' };
    expect(annotationDocIds(ref)).toEqual(['2024-01-01T00:00:00.000000Z', 'St. Thomas']);
  });

  it('writes one key when there is no songID to distinguish', () => {
    expect(annotationDocIds({ songID: undefined, title: 'My Draft' })).toEqual(['My Draft']);
    expect(annotationDocIds({ songID: '', title: 'My Draft' })).toEqual(['My Draft']);
  });

  it('never emits the same key twice, even if songID equals the title', () => {
    const ids = annotationDocIds({ songID: 'Same', title: 'Same' });
    expect(ids).toEqual(['Same']);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('escapes every key it returns, not just the canonical one', () => {
    const ids = annotationDocIds({ songID: 'a/b', title: 'c/d' });
    expect(ids).toEqual(['a%2Fb', 'c%2Fd']);
    expect(ids.every((id) => !id.includes('/'))).toBe(true);
  });

  it('agrees with annotationDocId and annotationCompatDocId', () => {
    // One source of truth: the plural must be exactly the two singulars, or a
    // read could resolve a key no write ever lands on.
    const ref = { songID: 'id-1', title: 'Title' };
    expect(annotationDocIds(ref)[0]).toBe(annotationDocId(ref));
    expect(annotationDocIds(ref)[1]).toBe(annotationCompatDocId(ref));
  });

  it('makes a songID-less read see what a resolved write stored', () => {
    // The actual failure, expressed end to end: write as the resolved song,
    // read as the unresolved one. Before dual-write this returned undefined
    // and the user retyped into a second document.
    const resolved = { songID: 'id-1', title: 'St. Thomas' };
    const unresolved = { songID: undefined, title: 'St. Thomas' };
    const store: Record<string, SongAnnotation> = {};
    for (const id of annotationDocIds(resolved)) store[id] = ann('capo 3');

    expect(resolveAnnotationText(store, unresolved)).toBe('capo 3');
    expect(resolveAnnotationText(store, resolved)).toBe('capo 3');
  });

  it('leaves nothing behind for the read fallback to resurrect on a clear', () => {
    const ref = { songID: 'id-1', title: 'St. Thomas' };
    const store: Record<string, SongAnnotation> = {};
    for (const id of annotationDocIds(ref)) store[id] = ann('capo 3');

    for (const id of annotationDocIds(ref)) delete store[id];

    expect(resolveAnnotation(store, ref)).toBeUndefined();
    expect(resolveAnnotation(store, { songID: undefined, title: 'St. Thomas' })).toBeUndefined();
  });
});

describe('resolveAnnotation — newest wins, songID-first as tiebreak', () => {
  // Dual-write closes the resolved -> unresolved direction. This closes the
  // other one: a session with no songID can only write the title key, so a
  // strictly songID-first read would show the resolved session a stale note
  // and overwrite the newer text on its next save.
  const ref = { songID: 'id-1', title: 'St. Thomas' };
  const at = (ms: number) => new Date(ms);

  it('prefers the title document when it is the newer write', () => {
    const map = {
      'id-1': ann('written first, from a resolved session', { updatedAt: at(1000) }),
      'St. Thomas': ann('written later, before the catalog loaded', { updatedAt: at(2000) }),
    };
    expect(resolveAnnotationText(map, ref)).toBe('written later, before the catalog loaded');
  });

  it('prefers the songID document when it is the newer write', () => {
    const map = {
      'id-1': ann('newer', { updatedAt: at(2000) }),
      'St. Thomas': ann('older', { updatedAt: at(1000) }),
    };
    expect(resolveAnnotationText(map, ref)).toBe('newer');
  });

  it('breaks an exact tie songID-first', () => {
    const map = {
      'id-1': ann('canonical', { updatedAt: at(1000) }),
      'St. Thomas': ann('compat', { updatedAt: at(1000) }),
    };
    expect(resolveAnnotationText(map, ref)).toBe('canonical');
  });

  it('falls back to songID-first when either timestamp is missing', () => {
    // serverTimestamp() reads back null until the write is acked, so an absent
    // stamp means "too new to compare", not "old" — treating it as 0 would let
    // a stale sibling win during every pending write.
    expect(
      resolveAnnotationText(
        { 'id-1': ann('canonical', { updatedAt: null }), 'St. Thomas': ann('compat', { updatedAt: at(9) }) },
        ref
      )
    ).toBe('canonical');
    expect(
      resolveAnnotationText(
        { 'id-1': ann('canonical', { updatedAt: at(9) }), 'St. Thomas': ann('compat', { updatedAt: null }) },
        ref
      )
    ).toBe('canonical');
  });

  it('still survives a retitle — the orphaned old-title doc is never a candidate', () => {
    const map = {
      'id-1': ann('current', { updatedAt: at(1000) }),
      'Old Title': ann('stale, from before the rename', { updatedAt: at(5000) }),
    };
    expect(resolveAnnotationText(map, { songID: 'id-1', title: 'New Title' })).toBe('current');
  });

  it('is unchanged when only one document exists', () => {
    expect(resolveAnnotationText({ 'id-1': ann('only') }, ref)).toBe('only');
    expect(resolveAnnotationText({ 'St. Thomas': ann('only') }, ref)).toBe('only');
  });
});

/**
 * Shared wire contract (#288) — the SAME cases the retired iOS suite ran against
 * tests/fixtures/song-annotations-contract.json
 * (MusicForge/MusicForgeTests/SongAnnotationsContractTests.swift).
 *
 * The suites above are the web's own; this block existed so the two apps
 * could not drift on the part that has no error path. Both wrote to
 * users/{uid}/songAnnotations/{docId}, so a disagreement about how a song maps
 * to a document ID meant a note typed on one app was simply invisible on
 * the other — no exception, no log line, nothing to notice.
 */
describe('cross-platform contract fixture', () => {
  type RefRow = { songID: string | null; title: string };
  type StoreRow = Record<string, { text: string; updatedAt: number | null }>;

  const toStore = (raw: StoreRow): Record<string, SongAnnotation> =>
    Object.fromEntries(
      Object.entries(raw).map(([docId, e]) => [
        docId,
        { text: e.text, songID: null, title: docId, updatedAt: e.updatedAt === null ? null : new Date(e.updatedAt) },
      ])
    );

  it.each(contract.docIdEscapes as Array<{ name: string; input: string; expected: string }>)(
    'doc ID: $name',
    ({ input, expected }) => {
      expect(encodeAnnotationDocId(input)).toBe(expected);
    }
  );

  it('clamps a pathological title in UTF-16 code units', () => {
    const { repeatChar, repeatCount, expectedLength } = contract.docIdClamp;
    expect(encodeAnnotationDocId(repeatChar.repeat(repeatCount)).length).toBe(expectedLength);
  });

  it.each(
    contract.keying as Array<{
      name: string;
      ref: RefRow;
      docId: string;
      compatDocId: string | null;
      docIds: string[];
    }>
  )('keying: $name', ({ ref, docId, compatDocId, docIds }) => {
    expect(annotationDocId(ref)).toBe(docId);
    expect(annotationCompatDocId(ref) ?? null).toBe(compatDocId);
    expect(annotationDocIds(ref)).toEqual(docIds);
    // A write must never touch the same key twice.
    expect(new Set(docIds).size).toBe(docIds.length);
  });

  it.each(
    contract.resolution as Array<{ name: string; store: StoreRow; ref: RefRow; expectedText: string }>
  )('resolution: $name', ({ store, ref, expectedText }) => {
    expect(resolveAnnotationText(toStore(store), ref)).toBe(expectedText);
  });

  it.each(
    contract.editorInput as Array<{
      name: string;
      raw: string;
      current: string | null;
      expected: { kind: string; value?: string };
    }>
  )('editor input: $name', ({ raw, current, expected }) => {
    const result = parseAnnotationInput(raw, current);
    expect(result.kind).toBe(expected.kind);
    if (expected.kind === 'set') {
      expect(result.kind === 'set' && result.value).toBe(expected.value);
    }
  });
});
