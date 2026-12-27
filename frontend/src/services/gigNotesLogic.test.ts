import { describe, it, expect } from 'vitest';
import contract from '../../../tests/fixtures/gig-notes-contract.json';
import {
  MAX_GIG_NOTE_LENGTH,
  NOTE_TIER_ORDER,
  NOTE_TIER_LABELS,
  canEditGigNote,
  gigNoteTargetKey,
  gigNoteWriteValue,
  clampGigNote,
  hasGigNote,
  parseGigNoteInput,
  resolveGigNote,
  resolveGigNoteTarget,
} from './gigNotesLogic';
import { AUTOSAVE_DELAY_MS } from '@/components/songNoteAutosaveLogic';

/**
 * The cases below come from tests/fixtures/gig-notes-contract.json, which
 * the retired iOS suite (GigNotesContractTests.swift) read too. A divergence here was
 * two devices disagreeing about the same setlist in front of a band — silently,
 * because nothing in Firestore would be wrong.
 */

interface TargetKeyCase {
  name: string;
  setlistId: string;
  itemId: string;
  expected: string | null;
}
interface NoteResolutionCase {
  name: string;
  stored: string | null;
  expectedText: string;
  expectedHasNote: boolean;
}
interface Repeat { char: string; count: number }
interface EditorInputCase {
  name: string;
  raw?: string;
  rawRepeat?: Repeat;
  current?: string | null;
  currentRepeat?: Repeat;
  expected: { kind: string; value?: string; valueRepeat?: Repeat };
}

/** Long fixture strings are carried as {char, count} so the file stays readable. */
const expand = (r: Repeat) => r.char.repeat(r.count);
const caseRaw = (c: EditorInputCase) => (c.rawRepeat ? expand(c.rawRepeat) : (c.raw ?? ''));
const caseCurrent = (c: EditorInputCase) =>
  c.currentRepeat ? expand(c.currentRepeat) : (c.current ?? null);
const caseExpected = (c: EditorInputCase) =>
  c.expected.valueRepeat
    ? { kind: c.expected.kind, value: expand(c.expected.valueRepeat) }
    : c.expected;

describe('gig note target keying (contract)', () => {
  const cases = contract.targetKeys as TargetKeyCase[];

  it('the fixture section is populated', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)('$name', ({ setlistId, itemId, expected }) => {
    expect(gigNoteTargetKey(setlistId, itemId)).toBe(expected);
  });

  it.each(cases)('resolveGigNoteTarget agrees with the key: $name', ({ setlistId, itemId, expected }) => {
    const target = resolveGigNoteTarget(setlistId, itemId);
    if (expected === null) expect(target).toBeNull();
    else expect(target).toEqual({ setlistId, itemId });
  });

  it('treats null and undefined the same as an empty id', () => {
    expect(gigNoteTargetKey(null, 'item')).toBeNull();
    expect(gigNoteTargetKey(undefined, 'item')).toBeNull();
    expect(gigNoteTargetKey('setlist', null)).toBeNull();
    expect(gigNoteTargetKey('setlist', undefined)).toBeNull();
  });
});

describe('gig note edit permission', () => {
  it.each([
    { name: 'owner', setlist: { ownerId: 'owner-1' }, uid: 'owner-1', canEdit: true },
    { name: 'reader', setlist: { ownerId: 'owner-1' }, uid: 'reader-1', canEdit: false },
    { name: 'unknown setlist', setlist: null, uid: 'owner-1', canEdit: false },
    { name: 'unknown uid', setlist: { ownerId: 'owner-1' }, uid: null, canEdit: false },
    { name: 'legacy document without ownerId', setlist: {}, uid: 'owner-1', canEdit: false },
    { name: 'book-bound owner', setlist: { ownerId: 'owner-1', sourceBook: 'Happy Campers Book' }, uid: 'owner-1', canEdit: true },
  ])('$name: $canEdit', ({ setlist, uid, canEdit }) => {
    expect(canEditGigNote(setlist, uid)).toBe(canEdit);
  });
});

describe('gig note resolution (contract)', () => {
  const cases = contract.noteResolution as NoteResolutionCase[];

  it('the fixture section is populated', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)('$name', ({ stored, expectedText, expectedHasNote }) => {
    expect(resolveGigNote({ notes: stored })).toBe(expectedText);
    expect(hasGigNote({ notes: stored })).toBe(expectedHasNote);
  });

  it('a missing item resolves to no note rather than throwing', () => {
    expect(resolveGigNote(null)).toBe('');
    expect(resolveGigNote(undefined)).toBe('');
    expect(hasGigNote(null)).toBe(false);
  });
});

describe('gig note editor input (contract)', () => {
  const cases = contract.editorInput as EditorInputCase[];

  it('the fixture section is populated', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)('$name', (c) => {
    expect(parseGigNoteInput(caseRaw(c), caseCurrent(c))).toEqual(caseExpected(c));
  });
});

describe('gig note clamping', () => {
  it('clamps what is displayed, so the editor is seeded with what can be stored', () => {
    // An over-long stored value is reachable (legacy rows, interchange, a book
    // projection). Seeding an editor with text the write path would silently
    // truncate on the first keystroke is the silent-loss class this whole
    // editor family is built against.
    const overLong = 'x'.repeat(MAX_GIG_NOTE_LENGTH + 200);
    expect(resolveGigNote({ notes: overLong })).toHaveLength(MAX_GIG_NOTE_LENGTH);
    expect(clampGigNote(overLong)).toHaveLength(MAX_GIG_NOTE_LENGTH);
  });

  it('leaves anything inside the cap untouched', () => {
    expect(clampGigNote('skip the bridge')).toBe('skip the bridge');
  });
});

describe('gig note write values', () => {
  it('clear persists null, not an empty string', () => {
    // The distinction is load-bearing for the row indicator: "" and null both
    // read as no-note through resolveGigNote, but null is what every other
    // absent-note writer stores, and one shape is easier to reason about.
    expect(gigNoteWriteValue(parseGigNoteInput('', 'gone'))).toBeNull();
  });

  it('set persists the trimmed text', () => {
    expect(gigNoteWriteValue(parseGigNoteInput('  keep  ', null))).toBe('keep');
  });

  it('unchanged persists nothing', () => {
    expect(gigNoteWriteValue(parseGigNoteInput('same', 'same'))).toBeUndefined();
  });

  it('clamps to the contract length', () => {
    const long = 'x'.repeat(MAX_GIG_NOTE_LENGTH + 500);
    const result = parseGigNoteInput(long, null);
    expect(result).toEqual({ kind: 'set', value: 'x'.repeat(MAX_GIG_NOTE_LENGTH) });
  });
});

describe('shared constants match the fixture', () => {
  it('max length', () => {
    expect(MAX_GIG_NOTE_LENGTH).toBe(contract.maxGigNoteLength);
  });

  it('autosave debounce is the same one the private note uses', () => {
    // One editor behaviour across every note surface (Nico, 2026-08-09). The
    // fixture carries the number (the retired iOS app was held to it too).
    expect(AUTOSAVE_DELAY_MS).toBe(contract.autosaveDebounceMs);
  });

  it('stacking order', () => {
    expect(NOTE_TIER_ORDER).toEqual(contract.stacking.order);
  });

  it('uses the Web setlist label while retaining the band storage key', () => {
    expect(NOTE_TIER_LABELS).toEqual({ band: 'Setlist', mine: 'Mine' });
  });
});
