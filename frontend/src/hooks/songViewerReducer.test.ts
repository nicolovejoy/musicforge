import { describe, it, expect } from 'vitest';
import {
  songViewerReducer,
  initialState,
  closeDestinationFor,
  type SongViewerState,
  type SongViewerAction,
  type SongViewerSideEffect,
  type OpenSource,
  type PdfViewer,
  type BarstockViewer,
} from './songViewerReducer';
import type { PdfMetadata } from '@/types/app';
import { CATALOG_ADDRESS } from '@/utils/catalogAddress';
import { encodeSharedSong } from '@/types/renditionCodec';

// --- Test Helpers ---

function dispatch(state: SongViewerState, action: SongViewerAction): SongViewerState {
  return songViewerReducer(state, action).state;
}

function dispatchWithEffects(state: SongViewerState, action: SongViewerAction) {
  return songViewerReducer(state, action);
}

function effectTypes(effects: SongViewerSideEffect[]): string[] {
  return effects.map(e => e.type);
}

function findEffect<T extends SongViewerSideEffect['type']>(
  effects: SongViewerSideEffect[],
  type: T,
): Extract<SongViewerSideEffect, { type: T }> | undefined {
  return effects.find(e => e.type === type) as Extract<SongViewerSideEffect, { type: T }> | undefined;
}

// --- Fixtures ---

const testMetadata: PdfMetadata = {
  songTitle: 'All The Things You Are',
  key: 'af',
  defaultKey: 'af',
  clef: 'treble',
  cached: false,
  generationTimeMs: 500,
};

const catalogSource: OpenSource = { from: 'catalog', catalogIndex: 5 };
const setlistSource: OpenSource = { from: 'setlist', setlistId: 'sl-1', itemId: 'item-1' };
const historySource: OpenSource = { from: 'history' };
const routeSource: OpenSource = { from: 'route' };
const spinSource: OpenSource = { from: 'spin', returnPath: '/browse' };
const songwriterSource: OpenSource = { from: 'songwriter' };
const searchSource: OpenSource = { from: 'search', returnPath: '/browse' };

function stateWithPdf(overrides?: Partial<SongViewerState>): SongViewerState {
  return {
    ...initialState,
    viewer: {
      kind: 'pdf',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      rendition: {
        title: testMetadata.songTitle,
        concertKey: 'af',
        octaveOffset: 0,
      },
    },
    source: catalogSource,
    catalogIndex: 5,
    catalogTotal: 100,
    ...overrides,
  };
}

function stateWithBarstock(overrides?: Partial<SongViewerState>): SongViewerState {
  return {
    ...initialState,
    viewer: {
      kind: 'barstock',
      chartContent: 'Title: Test Song\nKey: C\n...',
      songTitle: 'Test Song',
      defaultKey: 'C',
      viewKey: 'C',
      tempoBpm: 120,
      tempoStyle: 'Swing',
      timeSignature: '4/4',
      composer: 'Nico',
      rendition: {
        title: 'Test Song',
        concertKey: 'c',
        octaveOffset: 0,
        tempoBpm: 120,
        timeSignature: '4/4',
      },
    },
    source: catalogSource,
    catalogIndex: 3,
    catalogTotal: 100,
    ...overrides,
  };
}

// ============================================================================
// OPEN_PDF
// ============================================================================

describe('OPEN_PDF', () => {
  it('sets pdf viewer mode', () => {
    const result = dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: catalogSource,
      catalogIndex: 5,
      catalogTotal: 100,
    });
    expect(result.viewer?.kind).toBe('pdf');
    expect((result.viewer as PdfViewer).pdfUrl).toBe('http://example.com/test.pdf');
    expect((result.viewer as PdfViewer).metadata.songTitle).toBe('All The Things You Are');
  });

  it('defaults octaveOffset to 0 when not provided', () => {
    const result = dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/new.pdf',
      metadata: { ...testMetadata, songTitle: 'New Song' },
      concertKey: 'c',
      source: catalogSource,
    });
    expect((result.viewer as PdfViewer).rendition.octaveOffset).toBe(0);
  });

  it('preserves octaveOffset when provided (e.g. from history)', () => {
    const result = dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/new.pdf',
      metadata: { ...testMetadata, songTitle: 'New Song' },
      concertKey: 'c',
      octaveOffset: 1,
      source: { from: 'history' },
    });
    expect((result.viewer as PdfViewer).rendition.octaveOffset).toBe(1);
  });

  // Regression: a setlist song must open at its saved octave, not 0.
  // SetlistViewer threads resolveItemOctaveOffset(item) into OPEN_PDF; the
  // value lands on rendition.octaveOffset — the viewer's only octave — so a
  // later Chart Options confirm / Groove Sync broadcast carries it.
  it('seeds viewer and rendition octave from a setlist open', () => {
    const { state, effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/setlist.pdf',
      metadata: { ...testMetadata, songTitle: 'Setlist Song' },
      concertKey: 'c',
      octaveOffset: -1,
      source: { from: 'setlist', setlistId: 'sl1', itemId: 'i1' },
    });
    expect((state.viewer as PdfViewer).rendition.octaveOffset).toBe(-1);
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry!.octaveOffset).toBe(-1);
  });

  it('emits ADD_HISTORY_ENTRY with octaveOffset 0', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: catalogSource,
    });
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry).toBeDefined();
    expect(entry!.songTitle).toBe('All The Things You Are');
    expect(entry!.concertKey).toBe('af');
    expect(entry!.octaveOffset).toBe(0);
  });

  it('emits ADD_HISTORY_ENTRY with tempo from metadata', () => {
    const metadataWithTempo = { ...testMetadata, tempoBpm: 140, timeSignature: '3/4' };
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: metadataWithTempo,
      concertKey: 'af',
      source: catalogSource,
    });
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry!.tempoBpm).toBe(140);
    expect(entry!.timeSignature).toBe('3/4');
  });

  it('emits NAVIGATE_TO_SONG for catalog source', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: catalogSource,
    });
    expect(effectTypes(effects)).toContain('NAVIGATE_TO_SONG');
  });

  it('emits NAVIGATE_TO_SONG for history source', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: historySource,
    });
    expect(effectTypes(effects)).toContain('NAVIGATE_TO_SONG');
  });

  it('does NOT emit NAVIGATE_TO_SONG for setlist source', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: setlistSource,
    });
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  it('does NOT emit NAVIGATE_TO_SONG for route source', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: routeSource,
    });
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  it('does NOT emit NAVIGATE_TO_SONG for spin source', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: spinSource,
    });
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  it('clears setlistInfo when source is not setlist', () => {
    const prev = { ...initialState, setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 } };
    const result = dispatch(prev, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: catalogSource,
    });
    expect(result.setlistInfo).toBeNull();
  });

  it('preserves setlistInfo when source is setlist', () => {
    const info = { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 };
    const prev = { ...initialState, setlistInfo: info };
    const result = dispatch(prev, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: setlistSource,
    });
    expect(result.setlistInfo).toEqual(info);
  });

  it('updates catalogIndex and catalogTotal when provided', () => {
    const result = dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: catalogSource,
      catalogIndex: 42,
      catalogTotal: 200,
    });
    expect(result.catalogIndex).toBe(42);
    expect(result.catalogTotal).toBe(200);
  });

  it('clears isLoadingFromRoute', () => {
    const prev = { ...initialState, isLoadingFromRoute: true };
    const result = dispatch(prev, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      source: routeSource,
    });
    expect(result.isLoadingFromRoute).toBe(false);
  });

  // Bug B fix (2026-05-08): openFromHistory passes the rendition recipe via
  // OPEN_PDF.params, so the viewer state holds it for the next octave/refresh
  // re-render and the history entry written on open carries the same options.
  it('seeds viewer.rendition.options + lyricsLanguage and history rendition when params provided', () => {
    // Post-R-1f: viewer.params is gone; rendition is the canonical carrier.
    // whatClef is filtered out (PersonalPresentation, not rendition).
    const { state, effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      params: { hideLyrics: true, whatClef: 'alto', lyricsLanguage: 'es' },
      source: historySource,
    });
    const r = (state.viewer as PdfViewer).rendition;
    expect(r.options).toEqual({ hideLyrics: true });
    expect(r.lyricsLanguage).toBe('es');
    expect(r).not.toHaveProperty('clef');
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry?.chartRendition.options).toEqual({ hideLyrics: true });
    expect(entry?.chartRendition).not.toHaveProperty('clef');
    expect(entry?.chartRendition.lyricsLanguage).toBe('es');
  });

  // #130: setlist opens flow through openPdfUrl which doesn't pass action.params,
  // but metadata.initialEnabledToggles/initialChoiceValues carry the setlist
  // item's rendition.options. OPEN_PDF must derive params from metadata so the
  // viewer rendition and history row reflect what the setlist requested.
  it('falls back to metadata.initialEnabledToggles/initialChoiceValues for params when action.params missing (#130)', () => {
    const meta = {
      ...testMetadata,
      initialEnabledToggles: new Set(['hideLyrics']),
      initialChoiceValues: { alternateChords: 'hlrb', lyricsLanguage: 'french' },
    };
    const { state, effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: meta,
      concertKey: 'd',
      source: setlistSource,
    });
    const r = (state.viewer as PdfViewer).rendition;
    expect(r.options).toEqual({ hideLyrics: true, alternateChords: 'hlrb' });
    expect(r.lyricsLanguage).toBe('french');
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry?.chartRendition.options).toEqual({ hideLyrics: true, alternateChords: 'hlrb' });
    expect(entry?.chartRendition.lyricsLanguage).toBe('french');
  });

  it('stamps metadata.initialEnabledToggles/initialChoiceValues from rendition for non-setlist opens (#130)', () => {
    const { state } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata, // no initialEnabledToggles set
      concertKey: 'd',
      params: { hideLyrics: true, alternateChords: 'billevans' },
      source: historySource,
    });
    const m = (state.viewer as PdfViewer).metadata;
    expect(m.initialEnabledToggles).toEqual(new Set(['hideLyrics']));
    expect(m.initialChoiceValues).toEqual({ alternateChords: 'billevans' });
  });
});

// ============================================================================
// OPEN_PDF with params (setlist item rendition, #964)
// ============================================================================

describe('OPEN_PDF with params (setlist item rendition, #964)', () => {
  const staleMeta: PdfMetadata = {
    ...testMetadata,
    initialChoiceValues: { alternateChords: 'standard' },
  };

  function openWithBebop() {
    return dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: staleMeta,
      concertKey: 'd',
      params: { alternateChords: 'bebop', lyricsLanguage: 'portuguese' },
      source: setlistSource,
    });
  }

  it('params wins over stale metadata hydration', () => {
    const v = openWithBebop().viewer as PdfViewer;
    expect(v.rendition.options).toEqual({ alternateChords: 'bebop' });
    expect(v.rendition.lyricsLanguage).toBe('portuguese');
    expect(v.metadata.initialChoiceValues).toEqual({ alternateChords: 'bebop', lyricsLanguage: 'portuguese' });
  });

  it('empty params clear stale hydration', () => {
    const state = dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: { ...testMetadata, initialEnabledToggles: new Set(['hideLyrics']) },
      concertKey: 'd',
      params: {},
      source: setlistSource,
    });
    const v = state.viewer as PdfViewer;
    expect(v.rendition.options).toBeUndefined();
    expect(v.rendition.lyricsLanguage).toBeUndefined();
    expect(v.metadata.initialEnabledToggles).toBeUndefined();
    expect(v.metadata.initialChoiceValues).toBeUndefined();
  });

  it("no params keeps today's synthesis", () => {
    const meta = { ...testMetadata, initialChoiceValues: { alternateChords: 'bebop' } };
    const state = dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: meta,
      concertKey: 'd',
      source: setlistSource,
    });
    const v = state.viewer as PdfViewer;
    expect(v.rendition.options).toEqual({ alternateChords: 'bebop' });
    expect(v.metadata).toBe(meta);
  });

  it('the share encodes both', () => {
    const v = openWithBebop().viewer as PdfViewer;
    const song = encodeSharedSong(v.rendition, { source: 'standard', currentPage: 0, pageCount: 2 });
    expect(song.params).toEqual({ alternateChords: 'bebop' });
    expect(song.lyricsLanguage).toBe('portuguese');
  });
});

// ============================================================================
// OPEN_BARSTOCK
// ============================================================================

describe('OPEN_BARSTOCK', () => {
  it('sets barstock viewer mode', () => {
    const result = dispatch(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'Title: Test\nKey: C',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'Eb',
      concertKey: 'ef',
      tempoBpm: 120,
      tempoStyle: 'Swing',
      timeSignature: '4/4',
      composer: 'Nico',
      source: catalogSource,
    });
    expect(result.viewer?.kind).toBe('barstock');
    expect((result.viewer as BarstockViewer).songTitle).toBe('Test');
    expect((result.viewer as BarstockViewer).viewKey).toBe('Eb');
  });

  it('emits ADD_HISTORY_ENTRY with octaveOffset 0', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'Title: Test\nKey: C',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      source: catalogSource,
    });
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry).toBeDefined();
    expect(entry!.octaveOffset).toBe(0);
  });

  it('emits ADD_HISTORY_ENTRY with tempo fields', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'Title: Test\nKey: C',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: 160,
      tempoStyle: 'Bossa',
      timeSignature: '6/8',
      composer: null,
      source: catalogSource,
    });
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry!.tempoBpm).toBe(160);
    expect(entry!.timeSignature).toBe('6/8');
  });

  it('emits NAVIGATE_TO_SONG for catalog source', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'c',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      source: catalogSource,
    });
    expect(effectTypes(effects)).toContain('NAVIGATE_TO_SONG');
  });

  it('does NOT emit NAVIGATE_TO_SONG for setlist source', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'c',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      source: setlistSource,
    });
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  it('replaces existing pdf viewer', () => {
    const prev = stateWithPdf();
    const result = dispatch(prev, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'c',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      source: catalogSource,
    });
    expect(result.viewer?.kind).toBe('barstock');
  });

  it('passes ownerId through to viewer state', () => {
    const result = dispatch(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'Title: Test\nKey: C',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      ownerId: 'user-123',
      source: catalogSource,
    });
    expect((result.viewer as BarstockViewer).ownerId).toBe('user-123');
  });

  it('ownerId defaults to undefined when not provided', () => {
    const result = dispatch(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'c',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      source: catalogSource,
    });
    expect((result.viewer as BarstockViewer).ownerId).toBeUndefined();
  });
});

// ============================================================================
// BARSTOCK_KEY_CHANGED
// ============================================================================

describe('BARSTOCK_KEY_CHANGED', () => {
  it('updates viewKey', () => {
    const result = dispatch(stateWithBarstock(), {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'Eb',
      defaultKey: 'C',
    });
    expect((result.viewer as BarstockViewer).viewKey).toBe('Eb');
  });

  it('emits SAVE_PREFERRED_KEY and ADD_HISTORY_ENTRY', () => {
    const { effects } = dispatchWithEffects(stateWithBarstock(), {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'Eb',
      defaultKey: 'C',
    });
    expect(effectTypes(effects)).toContain('SAVE_PREFERRED_KEY');
    expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
  });

  it('history entry always has octaveOffset 0', () => {
    const { effects } = dispatchWithEffects(stateWithBarstock(), {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'Eb',
      defaultKey: 'C',
    });
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry!.octaveOffset).toBe(0);
  });

  it('emits chartRendition with the normalized key', () => {
    const { effects } = dispatchWithEffects(stateWithBarstock(), {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'Eb',
      defaultKey: 'C',
    });
    const entry = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(entry!.chartRendition).toBeDefined();
    expect(entry!.chartRendition.concertKey).toBe('ef');
    expect(entry!.chartRendition.octaveOffset).toBe(0);
  });

  it('emits PERSIST_SETLIST_RENDITION (concertKey) when setlistInfo is set', () => {
    const state = stateWithBarstock({
      setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
    });
    const { effects } = dispatchWithEffects(state, {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'Eb',
      defaultKey: 'C',
    });
    const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
    expect(persist).toMatchObject({ setlistId: 'sl-1', itemId: 'item-1', fields: ['concertKey'] });
    expect(persist!.rendition.concertKey).toBe('ef');
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  // #300: a book-bound barstock item (a Country Book chart) takes the reader's
  // own preference, never a write to the shared item.
  it('does NOT write the item on a book-bound setlist, but still saves the preferred key', () => {
    const state = stateWithBarstock({
      setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5, bookBound: true },
    });
    const { effects } = dispatchWithEffects(state, {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'Eb',
      defaultKey: 'C',
    });
    expect(effectTypes(effects)).not.toContain('PERSIST_SETLIST_RENDITION');
    expect(effectTypes(effects)).toContain('SAVE_PREFERRED_KEY');
    expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  it('no-ops when viewer is not barstock', () => {
    const { effects } = dispatchWithEffects(stateWithPdf(), {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'Eb',
      defaultKey: 'C',
    });
    expect(effects).toHaveLength(0);
  });
});

// ============================================================================
// PDF_REFRESHED
// ============================================================================

describe('PDF_REFRESHED', () => {
  it('updates pdfUrl only', () => {
    const state = stateWithPdf();
    const result = dispatch(state, {
      type: 'PDF_REFRESHED',
      newUrl: 'http://example.com/refreshed.pdf',
      songTitle: testMetadata.songTitle,
    });
    expect((result.viewer as PdfViewer).pdfUrl).toBe('http://example.com/refreshed.pdf');
    expect((result.viewer as PdfViewer).metadata).toEqual(testMetadata);
  });

  // #1012: a render that replaces the PDF is no longer the older saved copy.
  it('clears shownAsLastSaved', () => {
    const state = stateWithPdf({ viewer: { ...(stateWithPdf().viewer as PdfViewer), metadata: { ...testMetadata, shownAsLastSaved: true } } });
    const result = dispatch(state, { type: 'PDF_REFRESHED', newUrl: 'http://example.com/refreshed.pdf', songTitle: testMetadata.songTitle });
    expect((result.viewer as PdfViewer).metadata.shownAsLastSaved).toBeUndefined();
    expect((result.viewer as PdfViewer).metadata.songTitle).toBe(testMetadata.songTitle);
  });

  // Chart import Phase 3: two versions of one song share a title. A render made
  // for one must not land on the other after a version swap, in either order.
  describe('a late render after a version swap', () => {
    const onVersion = (songID: string, extra: Partial<PdfMetadata> = {}) =>
      stateWithPdf({ viewer: { ...(stateWithPdf().viewer as PdfViewer), pdfUrl: 'blob:open', metadata: { ...testMetadata, songID, ...extra } } });

    it("drops the hosted score's render that lands on the PDF version, and revokes its engraved URL", () => {
      const state = onVersion('drv:b', { uploaded: true });
      const { state: next, effects } = dispatchWithEffects(state, {
        type: 'PDF_REFRESHED', newUrl: 'blob:late-render', songTitle: testMetadata.songTitle, songID: 'wave-hosted', engravedHere: true,
      });
      expect(next).toBe(state);
      expect(effects).toEqual([{ type: 'REVOKE_OBJECT_URL', url: 'blob:late-render' }]);
    });

    it("drops the PDF's refresh that lands on the hosted score", () => {
      const state = onVersion('wave-hosted');
      const { state: next } = dispatchWithEffects(state, {
        type: 'PDF_REFRESHED', newUrl: 'blob:late-pdf', songTitle: testMetadata.songTitle, songID: 'drv:b',
      });
      expect(next).toBe(state);
      expect((next.viewer as PdfViewer).pdfUrl).toBe('blob:open');
    });

    it('lands a render made for the chart on screen', () => {
      const state = onVersion('wave-hosted');
      const next = dispatch(state, {
        type: 'PDF_REFRESHED', newUrl: 'https://example.com/new.pdf', songTitle: testMetadata.songTitle, songID: 'wave-hosted',
      });
      expect((next.viewer as PdfViewer).pdfUrl).toBe('https://example.com/new.pdf');
    });

    it('an owned blob (an uploaded PDF, a Drive-held render) is revoked on every drop path', () => {
      const owned = { type: 'PDF_REFRESHED' as const, newUrl: 'blob:owned', ownedUrl: true };
      const revoke = [{ type: 'REVOKE_OBJECT_URL', url: 'blob:owned' }];
      // Another version of the same title.
      expect(dispatchWithEffects(onVersion('wave-hosted'), { ...owned, songTitle: testMetadata.songTitle, songID: 'drv:b' }).effects).toEqual(revoke);
      // Another song altogether.
      expect(dispatchWithEffects(onVersion('wave-hosted'), { ...owned, songTitle: 'Another Song', songID: 'wave-hosted' }).effects).toEqual(revoke);
      // No PDF on screen any more.
      expect(dispatchWithEffects(initialState, { ...owned, songTitle: testMetadata.songTitle, songID: 'wave-hosted' }).effects).toEqual(revoke);
    });

    it('an owned blob that lands is kept', () => {
      const { state: next, effects } = dispatchWithEffects(onVersion('drv:b', { uploaded: true }), {
        type: 'PDF_REFRESHED', newUrl: 'blob:owned', songTitle: testMetadata.songTitle, songID: 'drv:b', ownedUrl: true,
      });
      expect((next.viewer as PdfViewer).pdfUrl).toBe('blob:owned');
      expect(effects.filter((e) => e.type === 'REVOKE_OBJECT_URL' && e.url === 'blob:owned')).toEqual([]);
    });

    it('a chart with no song id matches a render with none', () => {
      const next = dispatch(stateWithPdf(), {
        type: 'PDF_REFRESHED', newUrl: 'https://example.com/new.pdf', songTitle: testMetadata.songTitle, songID: null,
      });
      expect((next.viewer as PdfViewer).pdfUrl).toBe('https://example.com/new.pdf');
    });
  });
});

// ============================================================================
// REVOKE_OBJECT_URL (#476: uploaded-PDF blob URLs were never revoked)
// ============================================================================

describe('REVOKE_OBJECT_URL', () => {
  const blobA = 'blob:https://musicforge.org/aaaa';
  const blobB = 'blob:https://musicforge.org/bbbb';
  const uploadedMetadata = { ...testMetadata, uploaded: true };

  it('revokes the outgoing blob url when PDF_REFRESHED replaces it', () => {
    const state = stateWithPdf({ viewer: { ...(stateWithPdf().viewer as PdfViewer), pdfUrl: blobA, metadata: uploadedMetadata } });
    const { effects } = dispatchWithEffects(state, { type: 'PDF_REFRESHED', newUrl: blobB, songTitle: testMetadata.songTitle });
    expect(findEffect(effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobA);
  });

  it('revokes on CLOSE', () => {
    const state = stateWithPdf({ viewer: { ...(stateWithPdf().viewer as PdfViewer), pdfUrl: blobA, metadata: uploadedMetadata } });
    const { effects } = dispatchWithEffects(state, { type: 'CLOSE' });
    expect(findEffect(effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobA);
  });

  it('never revokes http urls', () => {
    const { effects } = dispatchWithEffects(stateWithPdf(), { type: 'CLOSE' });
    expect(effectTypes(effects)).not.toContain('REVOKE_OBJECT_URL');
  });

  it('does not revoke a url the new state still holds', () => {
    const state = stateWithPdf({ viewer: { ...(stateWithPdf().viewer as PdfViewer), pdfUrl: blobA, metadata: uploadedMetadata } });
    const { effects } = dispatchWithEffects(state, { type: 'PDF_REFRESHED', newUrl: blobA, songTitle: testMetadata.songTitle });
    expect(effectTypes(effects)).not.toContain('REVOKE_OBJECT_URL');
  });

  it('keeps the sheet url alive while a derived chord chart holds it in sheetReturn', () => {
    const sheet = { ...(stateWithPdf().viewer as PdfViewer), pdfUrl: blobA, metadata: uploadedMetadata };
    const barstock = stateWithBarstock({ viewer: { ...(stateWithBarstock().viewer as BarstockViewer), sheetReturn: sheet } });
    // Something that leaves the barstock viewer up but changes state: a metadata patch is fine.
    const { effects } = dispatchWithEffects(barstock, { type: 'CATALOG_NAV_START' });
    expect(effectTypes(effects)).not.toContain('REVOKE_OBJECT_URL');
    // Closing releases it.
    const closed = dispatchWithEffects(barstock, { type: 'CLOSE' });
    expect(findEffect(closed.effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobA);
  });

  it('does NOT revoke a blob url on a viewer without metadata.uploaded (setlist prefetch owns it, #476 regression guard)', () => {
    const state = stateWithPdf({ viewer: { ...(stateWithPdf().viewer as PdfViewer), pdfUrl: blobA } });
    const { effects } = dispatchWithEffects(state, { type: 'CLOSE' });
    expect(effectTypes(effects)).not.toContain('REVOKE_OBJECT_URL');
  });

  describe('a PDF engraved on this device (metadata.engravedHere) is viewer-owned', () => {
    const engravedMetadata = { ...testMetadata, engravedHere: true };
    const engravedState = () =>
      stateWithPdf({ viewer: { ...(stateWithPdf().viewer as PdfViewer), pdfUrl: blobA, metadata: engravedMetadata } });

    it('revokes it on CLOSE', () => {
      const { effects } = dispatchWithEffects(engravedState(), { type: 'CLOSE' });
      expect(findEffect(effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobA);
    });

    it('revokes it when OPEN_PDF opens another chart', () => {
      const { effects } = dispatchWithEffects(engravedState(), {
        type: 'OPEN_PDF', pdfUrl: 'http://example.com/next.pdf', metadata: testMetadata, concertKey: 'c', source: { from: 'history' },
      });
      expect(findEffect(effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobA);
    });

    it('PDF_REFRESHED with an engraved URL marks it owned, then releases it when replaced', () => {
      const first = dispatchWithEffects(stateWithPdf(), {
        type: 'PDF_REFRESHED', newUrl: blobA, songTitle: testMetadata.songTitle, engravedHere: true,
      });
      expect((first.state.viewer as PdfViewer).metadata.engravedHere).toBe(true);
      expect(effectTypes(first.effects)).not.toContain('REVOKE_OBJECT_URL');
      const second = dispatchWithEffects(first.state, {
        type: 'PDF_REFRESHED', newUrl: blobB, songTitle: testMetadata.songTitle, engravedHere: true,
      });
      expect(findEffect(second.effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobA);
    });

    it('a server PDF replacing an engraved one clears the mark and releases the engraved URL', () => {
      const { state, effects } = dispatchWithEffects(engravedState(), {
        type: 'PDF_REFRESHED', newUrl: 'http://example.com/server.pdf', songTitle: testMetadata.songTitle,
      });
      expect(findEffect(effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobA);
      expect((state.viewer as PdfViewer).metadata.engravedHere).toBeUndefined();
    });

    it('a server PDF_REFRESHED leaves unmarked metadata untouched (same object)', () => {
      const before = stateWithPdf();
      const { state } = dispatchWithEffects(before, {
        type: 'PDF_REFRESHED', newUrl: 'http://example.com/server.pdf', songTitle: testMetadata.songTitle,
      });
      expect((state.viewer as PdfViewer).metadata).toBe((before.viewer as PdfViewer).metadata);
    });

    it('an engraved PDF_REFRESHED that lands on another song is released at once', () => {
      const { effects } = dispatchWithEffects(stateWithPdf(), {
        type: 'PDF_REFRESHED', newUrl: blobB, songTitle: 'Some Other Song', engravedHere: true,
      });
      expect(findEffect(effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobB);
    });

    it('a server PDF_REFRESHED that lands nowhere has no effects (unchanged)', () => {
      const { effects } = dispatchWithEffects(stateWithPdf(), {
        type: 'PDF_REFRESHED', newUrl: blobB, songTitle: 'Some Other Song',
      });
      expect(effects).toEqual([]);
    });

    it('keeps an engraved sheet alive in sheetReturn, releases it on CLOSE', () => {
      const sheet = { ...(stateWithPdf().viewer as PdfViewer), pdfUrl: blobA, metadata: engravedMetadata };
      const barstock = stateWithBarstock({ viewer: { ...(stateWithBarstock().viewer as BarstockViewer), sheetReturn: sheet } });
      expect(effectTypes(dispatchWithEffects(barstock, { type: 'CATALOG_NAV_START' }).effects)).not.toContain('REVOKE_OBJECT_URL');
      expect(findEffect(dispatchWithEffects(barstock, { type: 'CLOSE' }).effects, 'REVOKE_OBJECT_URL')?.url).toBe(blobA);
    });
  });
});

// ============================================================================
// CATALOG_NAV_START / CATALOG_NAV_PDF / CATALOG_NAV_BARSTOCK
// ============================================================================

describe('CATALOG_NAV_START', () => {
  it('sets isTransitioning', () => {
    const result = dispatch(stateWithPdf(), { type: 'CATALOG_NAV_START' });
    expect(result.isTransitioning).toBe(true);
  });
});

describe('CATALOG_NAV_FAILED', () => {
  it('clears isTransitioning and loading, and keeps the open chart', () => {
    const prev = { ...dispatch(stateWithPdf(), { type: 'CATALOG_NAV_START' }), isLoadingFromRoute: true };
    const { state, effects } = dispatchWithEffects(prev, { type: 'CATALOG_NAV_FAILED' });
    expect(state.isTransitioning).toBe(false);
    expect(state.isLoadingFromRoute).toBe(false);
    expect(state.viewer).toBe(prev.viewer);
    expect(effects).toEqual([]);
  });
});

describe('CATALOG_NAV_PDF', () => {
  it('replaces viewer with new pdf and clears transition', () => {
    const prev = { ...stateWithPdf(), isTransitioning: true };
    const newMeta = { ...testMetadata, songTitle: 'New Song', key: 'c' };
    const result = dispatch(prev, {
      type: 'CATALOG_NAV_PDF',
      pdfUrl: 'http://example.com/next.pdf',
      metadata: newMeta,
      newIndex: 6,
      catalogTotal: 100,
    });
    expect(result.isTransitioning).toBe(false);
    expect((result.viewer as PdfViewer).pdfUrl).toBe('http://example.com/next.pdf');
    expect(result.catalogIndex).toBe(6);
    expect(result.source).toEqual({ from: 'catalog', catalogIndex: 6 });
  });

  it('resets the rendition octave to 0', () => {
    const prev = stateWithPdf();
    (prev.viewer as PdfViewer).rendition.octaveOffset = 2;
    const result = dispatch(prev, {
      type: 'CATALOG_NAV_PDF',
      pdfUrl: 'http://example.com/next.pdf',
      metadata: testMetadata,
      newIndex: 6,
      catalogTotal: 100,
    });
    expect((result.viewer as PdfViewer).rendition.octaveOffset).toBe(0);
  });

  it('emits NAVIGATE_TO_SONG with replace', () => {
    const { effects } = dispatchWithEffects(stateWithPdf(), {
      type: 'CATALOG_NAV_PDF',
      pdfUrl: 'http://example.com/next.pdf',
      metadata: testMetadata,
      newIndex: 6,
      catalogTotal: 100,
    });
    const nav = findEffect(effects, 'NAVIGATE_TO_SONG');
    expect(nav).toBeDefined();
    expect(nav!.replace).toBe(true);
  });
});

describe('CATALOG_NAV_BARSTOCK', () => {
  it('switches to barstock viewer', () => {
    const prev = stateWithPdf();
    const result = dispatch(prev, {
      type: 'CATALOG_NAV_BARSTOCK',
      chartContent: 'Title: New\nKey: G',
      songTitle: 'New Song',
      defaultKey: 'G',
      viewKey: 'G',
      concertKey: 'g',
      tempoBpm: 100,
      tempoStyle: 'Bossa',
      timeSignature: '4/4',
      composer: null,
      newIndex: 7,
      catalogTotal: 100,
    });
    expect(result.viewer?.kind).toBe('barstock');
    expect(result.catalogIndex).toBe(7);
  });

  it('passes ownerId through to viewer state', () => {
    const prev = stateWithPdf();
    const result = dispatch(prev, {
      type: 'CATALOG_NAV_BARSTOCK',
      chartContent: 'Title: New\nKey: G',
      songTitle: 'New Song',
      defaultKey: 'G',
      viewKey: 'G',
      concertKey: 'g',
      tempoBpm: 100,
      tempoStyle: 'Bossa',
      timeSignature: '4/4',
      composer: null,
      ownerId: 'user-456',
      newIndex: 7,
      catalogTotal: 100,
    });
    expect((result.viewer as BarstockViewer).ownerId).toBe('user-456');
  });
});

// ============================================================================
// SET_SETLIST_INFO
// ============================================================================

describe('SET_SETLIST_INFO', () => {
  it('sets setlist info', () => {
    const info = { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 2, totalSongs: 10 };
    const result = dispatch(initialState, { type: 'SET_SETLIST_INFO', info });
    expect(result.setlistInfo).toEqual(info);
  });

  it('clears setlist info with null', () => {
    const prev = {
      ...initialState,
      setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
    };
    const result = dispatch(prev, { type: 'SET_SETLIST_INFO', info: null });
    expect(result.setlistInfo).toBeNull();
  });
});

// ============================================================================
// CLOSE
// ============================================================================

describe('CLOSE', () => {
  it('returns to initial state', () => {
    const prev = stateWithPdf({
      setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
    });
    const result = dispatch(prev, { type: 'CLOSE' });
    expect(result.viewer).toBeNull();
    expect(result.source).toBeNull();
    expect(result.catalogIndex).toBeNull();
    expect(result.setlistInfo).toBeNull();
    expect(result.isTransitioning).toBe(false);
    expect(result.isLoadingFromRoute).toBe(false);
  });

  it('emits NAVIGATE_TO_PATH to the catalog address when source was catalog', () => {
    const { effects } = dispatchWithEffects(stateWithPdf({ source: catalogSource }), { type: 'CLOSE' });
    const nav = effects.find(e => e.type === 'NAVIGATE_TO_PATH');
    expect(nav).toEqual({ type: 'NAVIGATE_TO_PATH', path: CATALOG_ADDRESS });
  });

  it('emits NAVIGATE_TO_PATH / when source was route (deep link)', () => {
    const { effects } = dispatchWithEffects(stateWithPdf({ source: routeSource }), { type: 'CLOSE' });
    const nav = effects.find(e => e.type === 'NAVIGATE_TO_PATH');
    expect(nav).toEqual({ type: 'NAVIGATE_TO_PATH', path: '/' });
  });

  it('emits NAVIGATE_TO_PATH /history when source was history', () => {
    const { effects } = dispatchWithEffects(stateWithPdf({ source: historySource }), { type: 'CLOSE' });
    const nav = effects.find(e => e.type === 'NAVIGATE_TO_PATH');
    expect(nav).toEqual({ type: 'NAVIGATE_TO_PATH', path: '/history' });
  });

  it('emits NAVIGATE_TO_PATH /songforge when source was songwriter', () => {
    const { effects } = dispatchWithEffects(stateWithPdf({ source: songwriterSource }), { type: 'CLOSE' });
    const nav = effects.find(e => e.type === 'NAVIGATE_TO_PATH');
    expect(nav).toEqual({ type: 'NAVIGATE_TO_PATH', path: '/songforge' });
  });

  it('emits NAVIGATE_TO_PATH returnPath when source was spin', () => {
    const { effects } = dispatchWithEffects(
      stateWithPdf({ source: { from: 'spin', returnPath: '/setlist/abc-123' } }),
      { type: 'CLOSE' },
    );
    const nav = effects.find(e => e.type === 'NAVIGATE_TO_PATH');
    expect(nav).toEqual({ type: 'NAVIGATE_TO_PATH', path: '/setlist/abc-123' });
  });

  it('emits NAVIGATE_TO_PATH returnPath when source was search', () => {
    const { effects } = dispatchWithEffects(
      stateWithPdf({ source: { from: 'search', returnPath: '/history' } }),
      { type: 'CLOSE' },
    );
    const nav = effects.find(e => e.type === 'NAVIGATE_TO_PATH');
    expect(nav).toEqual({ type: 'NAVIGATE_TO_PATH', path: '/history' });
  });

  it('does NOT emit NAVIGATE_TO_PATH when source was setlist', () => {
    const { effects } = dispatchWithEffects(stateWithPdf({ source: setlistSource }), { type: 'CLOSE' });
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_PATH');
  });

  it('does NOT emit NAVIGATE_TO_PATH when source is null', () => {
    const { effects } = dispatchWithEffects(stateWithPdf({ source: null }), { type: 'CLOSE' });
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_PATH');
  });
});

// ============================================================================
// BROWSER_NAVIGATED_AWAY
// ============================================================================

describe('BROWSER_NAVIGATED_AWAY', () => {
  it('returns to initial state', () => {
    const result = dispatch(stateWithPdf(), { type: 'BROWSER_NAVIGATED_AWAY' });
    expect(result.viewer).toBeNull();
  });

  it('does NOT emit NAVIGATE_TO_PATH', () => {
    const { effects } = dispatchWithEffects(stateWithPdf(), { type: 'BROWSER_NAVIGATED_AWAY' });
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_PATH');
  });
});

// ============================================================================
// PATCH_METADATA_TEMPO
// ============================================================================

describe('PATCH_METADATA_TEMPO', () => {
  it('patches pdf metadata with tempo', () => {
    const state = stateWithPdf();
    (state.viewer as PdfViewer).metadata.tempoBpm = undefined;
    const result = dispatch(state, {
      type: 'PATCH_METADATA_TEMPO',
      tempoBpm: 140,
      tempoStyle: 'Swing',
      timeSignature: '4/4',
    });
    expect((result.viewer as PdfViewer).metadata.tempoBpm).toBe(140);
  });

  it('no-ops when viewer is not pdf', () => {
    const { state, effects } = dispatchWithEffects(stateWithBarstock(), {
      type: 'PATCH_METADATA_TEMPO',
      tempoBpm: 140,
      tempoStyle: 'Swing',
      timeSignature: '4/4',
    });
    expect(state.viewer?.kind).toBe('barstock');
    expect(effects).toHaveLength(0);
  });

  it('no-ops when viewer is null', () => {
    const { state, effects } = dispatchWithEffects(initialState, {
      type: 'PATCH_METADATA_TEMPO',
      tempoBpm: 140,
      tempoStyle: 'Swing',
      timeSignature: '4/4',
    });
    expect(state.viewer).toBeNull();
    expect(effects).toHaveLength(0);
  });
});

// ============================================================================
// ROUTE_LOADING_START / ROUTE_LOADING_END
// ============================================================================

describe('ROUTE_LOADING', () => {
  it('sets isLoadingFromRoute', () => {
    const result = dispatch(initialState, { type: 'ROUTE_LOADING_START' });
    expect(result.isLoadingFromRoute).toBe(true);
  });

  it('clears isLoadingFromRoute', () => {
    const prev = { ...initialState, isLoadingFromRoute: true };
    const result = dispatch(prev, { type: 'ROUTE_LOADING_END' });
    expect(result.isLoadingFromRoute).toBe(false);
  });
});

// ============================================================================
// URL Navigation: key param logic
// ============================================================================

describe('URL key param logic', () => {
  it('includes key param when concertKey differs from defaultKey for OPEN_BARSTOCK', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'c',
      songTitle: 'Test',
      defaultKey: 'C',
      viewKey: 'Eb',
      concertKey: 'ef',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      source: songwriterSource,
    });
    const nav = findEffect(effects, 'NAVIGATE_TO_SONG');
    expect(nav!.keyParam).toBe('?key=ef');
  });

  it('omits key param when concertKey matches defaultKey for OPEN_BARSTOCK', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'c',
      songTitle: 'Test',
      defaultKey: 'c',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      source: searchSource,
    });
    const nav = findEffect(effects, 'NAVIGATE_TO_SONG');
    expect(nav!.keyParam).toBe('');
  });
});

// A shared-setlist reader may change the chart they are currently viewing,
// but none of those session changes may write the owner's SetlistItem. These
// cases cover every reducer path that can emit a PERSIST_SETLIST_* effect.
describe('read-only setlist item changes', () => {
  const readOnlyInfo = {
    setlistId: 'sl-1',
    itemId: 'item-1',
    currentIndex: 0,
    totalSongs: 5,
    canWriteItem: false,
  } as const;

  it('keeps a barstock key change personal and stays in the setlist', () => {
    const { state, effects } = dispatchWithEffects(
      stateWithBarstock({ setlistInfo: readOnlyInfo }),
      { type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'Eb', defaultKey: 'C' },
    );

    expect((state.viewer as BarstockViewer).rendition.concertKey).toBe('ef');
    expect(effectTypes(effects)).toContain('SAVE_PREFERRED_KEY');
    expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    expect(effectTypes(effects)).not.toContain('PERSIST_SETLIST_RENDITION');
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  it('applies a full rendition change without any setlist-item persistence', () => {
    const { state, effects } = dispatchWithEffects(
      stateWithPdf({ setlistInfo: readOnlyInfo }),
      {
        type: 'UPDATE_RENDITION',
        patch: {
          concertKey: 'bf',
          octaveOffset: 1,
          options: { alternateChords: 'hlrb' },
          lyricsLanguage: 'fr',
        },
      },
    );

    expect((state.viewer as PdfViewer).rendition).toMatchObject({
      concertKey: 'bf',
      octaveOffset: 1,
      options: { alternateChords: 'hlrb' },
      lyricsLanguage: 'fr',
    });
    expect(effectTypes(effects)).toContain('SAVE_PREFERRED_KEY');
    expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    expect(effectTypes(effects).filter(type => type.startsWith('PERSIST_SETLIST_'))).toEqual([]);
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });
});

// ============================================================================
// closeDestinationFor (pure helper)
// ============================================================================

describe('closeDestinationFor', () => {
  it('returns null for null source', () => {
    expect(closeDestinationFor(null)).toBeNull();
  });
  it('returns null for setlist (no nav, viewer just unmounts)', () => {
    expect(closeDestinationFor(setlistSource)).toBeNull();
  });
  it('returns the catalog address for catalog', () => {
    expect(closeDestinationFor(catalogSource)).toBe(CATALOG_ADDRESS);
  });
  it('returns /history for history', () => {
    expect(closeDestinationFor(historySource)).toBe('/history');
  });
  it('returns /songforge for songwriter', () => {
    expect(closeDestinationFor(songwriterSource)).toBe('/songforge');
  });
  it('returns / for route (deep link)', () => {
    expect(closeDestinationFor(routeSource)).toBe('/');
  });
  it('returns the captured returnPath for spin', () => {
    expect(closeDestinationFor({ from: 'spin', returnPath: '/setlist/abc' })).toBe('/setlist/abc');
  });
  it('returns the captured returnPath for search', () => {
    expect(closeDestinationFor({ from: 'search', returnPath: '/history' })).toBe('/history');
  });
});

// ============================================================================
// R-1a: viewer.rendition plumbing
//
// Additive plumbing — `viewer.rendition` is written by every OPEN and every
// mutator, but nothing reads it yet. These tests pin the canonical shape so
// later phases (R-1c onwards) can switch read paths to it confidently.
// See ~/.claude/plans/let-s-take-this-time-calm-fairy.md.
// ============================================================================

describe('R-1a viewer.rendition', () => {
  describe('OPEN_PDF', () => {
    it('populates rendition with title, concertKey, octaveOffset (zero)', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        source: catalogSource,
      });
      const r = (result.viewer as PdfViewer).rendition;
      expect(r).toBeDefined();
      expect(r.title).toBe('All The Things You Are');
      expect(r.concertKey).toBe('af');
      expect(r.octaveOffset).toBe(0);
    });

    it('populates rendition.octaveOffset from action.octaveOffset', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        octaveOffset: -1,
        source: catalogSource,
      });
      expect((result.viewer as PdfViewer).rendition.octaveOffset).toBe(-1);
    });

    it('folds catalog default tempoBpm + timeSignature into rendition', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: { ...testMetadata, tempoBpm: 96, timeSignature: '3/4' },
        concertKey: 'af',
        source: catalogSource,
      });
      const r = (result.viewer as PdfViewer).rendition;
      expect(r.tempoBpm).toBe(96);
      expect(r.timeSignature).toBe('3/4');
    });

    it('urlPrimitives.tempoBpm overrides catalog default in rendition', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: { ...testMetadata, tempoBpm: 96 },
        concertKey: 'af',
        urlPrimitives: { tempoBpm: 130 },
        source: routeSource,
      });
      expect((result.viewer as PdfViewer).rendition.tempoBpm).toBe(130);
    });

    it('urlPrimitives.timeSignature overrides catalog default in rendition', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: { ...testMetadata, timeSignature: '4/4' },
        concertKey: 'af',
        urlPrimitives: { timeSignature: '3/4' },
        source: routeSource,
      });
      expect((result.viewer as PdfViewer).rendition.timeSignature).toBe('3/4');
    });

    it('lifts params.lyricsLanguage into rendition.lyricsLanguage', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        params: { lyricsLanguage: 'fr' },
        source: catalogSource,
      });
      expect((result.viewer as PdfViewer).rendition.lyricsLanguage).toBe('fr');
    });

    it('lifts non-reserved params into rendition.options', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        params: { hideLyrics: true, alternateChords: 'billevans' },
        source: catalogSource,
      });
      const r = (result.viewer as PdfViewer).rendition;
      expect(r.options).toEqual({ hideLyrics: true, alternateChords: 'billevans' });
    });

    it('omits reserved keys (whatKey/whatClef/tempoBpm/timeSignature) from options', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        params: { whatKey: 'af', whatClef: 'treble', hideLyrics: true },
        source: catalogSource,
      });
      const r = (result.viewer as PdfViewer).rendition;
      expect(r.options).toEqual({ hideLyrics: true });
    });
  });

  describe('OPEN_BARSTOCK', () => {
    it('populates rendition for barstock', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_BARSTOCK',
        chartContent: 'Title: Test',
        songTitle: 'Test Song',
        defaultKey: 'C',
        viewKey: 'G',
        concertKey: 'g',
        tempoBpm: 110,
        tempoStyle: 'Swing',
        timeSignature: '4/4',
        composer: null,
        source: catalogSource,
      });
      const r = (result.viewer as BarstockViewer).rendition;
      expect(r.title).toBe('Test Song');
      expect(r.concertKey).toBe('g');
      expect(r.octaveOffset).toBe(0);
      expect(r.tempoBpm).toBe(110);
      expect(r.timeSignature).toBe('4/4');
    });

    it('omits tempoBpm when null in catalog', () => {
      const result = dispatch(initialState, {
        type: 'OPEN_BARSTOCK',
        chartContent: 'Title: Test',
        songTitle: 'Test Song',
        defaultKey: 'C',
        viewKey: 'C',
        concertKey: 'c',
        tempoBpm: null,
        tempoStyle: null,
        timeSignature: null,
        composer: null,
        source: catalogSource,
      });
      const r = (result.viewer as BarstockViewer).rendition;
      expect(r.tempoBpm).toBeUndefined();
      expect(r.timeSignature).toBeUndefined();
    });
  });

  describe('UPDATE_RENDITION octave (the only octave mutator)', () => {
    it('updates rendition.octaveOffset and preserves other fields', () => {
      let s = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: { ...testMetadata, tempoBpm: 96, timeSignature: '3/4' },
        concertKey: 'af',
        params: { hideLyrics: true },
        source: catalogSource,
      });
      s = dispatch(s, { type: 'UPDATE_RENDITION', patch: { octaveOffset: 1 } });
      const r = (s.viewer as PdfViewer).rendition;
      expect(r.octaveOffset).toBe(1);
      expect(r.concertKey).toBe('af');
      expect(r.tempoBpm).toBe(96);
      expect(r.timeSignature).toBe('3/4');
      expect(r.options).toEqual({ hideLyrics: true });
    });
  });

  describe('PDF_REFRESHED', () => {
    it('preserves rendition unchanged', () => {
      let s = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: { ...testMetadata, tempoBpm: 96 },
        concertKey: 'af',
        source: catalogSource,
      });
      const before = (s.viewer as PdfViewer).rendition;
      s = dispatch(s, { type: 'PDF_REFRESHED', newUrl: 'http://example.com/refreshed.pdf', songTitle: testMetadata.songTitle });
      expect((s.viewer as PdfViewer).rendition).toEqual(before);
      expect((s.viewer as PdfViewer).pdfUrl).toBe('http://example.com/refreshed.pdf');
    });

    it('is a no-op when the refresh belongs to a song that is no longer open', () => {
      const s = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        source: catalogSource,
      });
      const result = dispatch(s, { type: 'PDF_REFRESHED', newUrl: 'http://example.com/stale.pdf', songTitle: 'A Different Song' });
      expect((result.viewer as PdfViewer).pdfUrl).toBe('http://example.com/test.pdf');
    });
  });

  describe('BARSTOCK mutators', () => {
    it('normalizes rendition.concertKey to API form while viewKey stays the raw picker value', () => {
      let s = dispatch(initialState, {
        type: 'OPEN_BARSTOCK',
        chartContent: 'Title: Test',
        songTitle: 'Test Song',
        defaultKey: 'C',
        viewKey: 'C',
        concertKey: 'c',
        tempoBpm: 120,
        tempoStyle: null,
        timeSignature: '4/4',
        composer: null,
        source: catalogSource,
      });
      s = dispatch(s, { type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'Eb', defaultKey: 'C' });
      const viewer = s.viewer as BarstockViewer;
      expect(viewer.rendition.concertKey).toBe('ef');
      expect(viewer.viewKey).toBe('Eb');
    });
  });

  describe('CATALOG_NAV_PDF', () => {
    it('builds fresh rendition from new metadata, octaveOffset 0', () => {
      const prev = stateWithPdf();
      (prev.viewer as PdfViewer).rendition.octaveOffset = 2;
      const newMeta = { ...testMetadata, songTitle: 'New Song', key: 'c', tempoBpm: 88, timeSignature: '4/4' };
      const result = dispatch(prev, {
        type: 'CATALOG_NAV_PDF',
        pdfUrl: 'http://example.com/next.pdf',
        metadata: newMeta,
        newIndex: 6,
        catalogTotal: 100,
      });
      const r = (result.viewer as PdfViewer).rendition;
      expect(r.title).toBe('New Song');
      expect(r.concertKey).toBe('c');
      expect(r.octaveOffset).toBe(0);
      expect(r.tempoBpm).toBe(88);
      expect(r.timeSignature).toBe('4/4');
      expect(r.options).toBeUndefined();
    });
  });

  describe('CATALOG_NAV_BARSTOCK', () => {
    it('builds fresh rendition for new barstock song', () => {
      const prev = stateWithPdf();
      const result = dispatch(prev, {
        type: 'CATALOG_NAV_BARSTOCK',
        chartContent: 'Title: New',
        songTitle: 'New Song',
        defaultKey: 'G',
        viewKey: 'G',
        concertKey: 'g',
        tempoBpm: 100,
        tempoStyle: 'Bossa',
        timeSignature: '4/4',
        composer: null,
        newIndex: 7,
        catalogTotal: 100,
      });
      const r = (result.viewer as BarstockViewer).rendition;
      expect(r.title).toBe('New Song');
      expect(r.concertKey).toBe('g');
      expect(r.octaveOffset).toBe(0);
      expect(r.tempoBpm).toBe(100);
      expect(r.timeSignature).toBe('4/4');
    });
  });

  describe('PATCH_METADATA_TEMPO', () => {
    it('updates rendition.tempoBpm and timeSignature alongside metadata', () => {
      let s = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: { ...testMetadata, tempoBpm: 96, timeSignature: '4/4' },
        concertKey: 'af',
        source: catalogSource,
      });
      s = dispatch(s, {
        type: 'PATCH_METADATA_TEMPO',
        tempoBpm: 132,
        tempoStyle: 'Up',
        timeSignature: '3/4',
      });
      const r = (s.viewer as PdfViewer).rendition;
      expect(r.tempoBpm).toBe(132);
      expect(r.timeSignature).toBe('3/4');
    });
  });
});

// ============================================================================
// R-1b: UPDATE_RENDITION
//
// Single canonical mutator. Takes Partial<ChartRendition>, merges into
// viewer.rendition (replace semantics — `options` and `lyricsLanguage` patches
// fully replace; pass `options: {}` to clear). Emits the same effect family
// as the legacy actions. Dead code path until R-1c onwards switch callers.
// See ~/.claude/plans/let-s-take-this-time-calm-fairy.md.
// ============================================================================

describe('R-1b UPDATE_RENDITION', () => {
  function openedPdfState(): SongViewerState {
    return dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: { ...testMetadata, tempoBpm: 96, timeSignature: '4/4' },
      concertKey: 'af',
      source: catalogSource,
      catalogIndex: 5,
      catalogTotal: 100,
    });
  }

  function openedBarstockState(): SongViewerState {
    return dispatch(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'Title: Test',
      songTitle: 'Test Song',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: 120,
      tempoStyle: null,
      timeSignature: '4/4',
      composer: null,
      source: catalogSource,
    });
  }

  describe('merge semantics', () => {
    it('merges patch into rendition (concertKey)', () => {
      const result = dispatch(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      expect((result.viewer as PdfViewer).rendition.concertKey).toBe('bf');
    });

    it('preserves non-patched fields', () => {
      const result = dispatch(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      const r = (result.viewer as PdfViewer).rendition;
      expect(r.tempoBpm).toBe(96);
      expect(r.timeSignature).toBe('4/4');
      expect(r.octaveOffset).toBe(0);
    });

    it('options patch fully replaces (not merge) — caller passes full options dict', () => {
      let s = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        params: { hideLyrics: true, alternateChords: 'billevans' },
        source: catalogSource,
      });
      s = dispatch(s, {
        type: 'UPDATE_RENDITION',
        patch: { options: { hideLyrics: true } },
      });
      expect((s.viewer as PdfViewer).rendition.options).toEqual({ hideLyrics: true });
    });

    it('re-stamps metadata.initialChoiceValues so a reopened modal shows the new choice', () => {
      // Bug: changing the chord-set re-rendered the chart but the modal kept
      // reading metadata.initialChoiceValues (stamped at OPEN_PDF), so reopening
      // showed the OLD set and a re-sync reverted the chart.
      let s = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        params: { alternateChords: 'billevans' },
        source: catalogSource,
      });
      expect((s.viewer as PdfViewer).metadata.initialChoiceValues).toEqual({ alternateChords: 'billevans' });

      s = dispatch(s, {
        type: 'UPDATE_RENDITION',
        patch: { options: { alternateChords: 'gilevans' } },
      });

      expect((s.viewer as PdfViewer).rendition.options).toEqual({ alternateChords: 'gilevans' });
      // metadata must follow the rendition so the reopened modal reflects it.
      expect((s.viewer as PdfViewer).metadata.initialChoiceValues).toEqual({ alternateChords: 'gilevans' });
    });

    it('re-stamps metadata.key so the toolbar key chip follows the pick (#396)', () => {
      // Bug: the chart toolbar's key chip renders keyChipParts(metadata.key),
      // and metadata.key was stamped once at OPEN_PDF and never moved. Picking
      // a new key updated rendition.concertKey and re-rendered the chart, but
      // the chip kept showing the key the chart was OPENED at — Nico saw the
      // Chart Options modal on concert F while the chip still read D (concert
      // C, on a Bb instrument). Same class as the initialChoiceValues bug
      // above: metadata must follow the rendition for the chart on screen.
      let s = openedPdfState();
      expect((s.viewer as PdfViewer).metadata.key).toBe('af');

      s = dispatch(s, { type: 'UPDATE_RENDITION', patch: { concertKey: 'f' } });
      expect((s.viewer as PdfViewer).rendition.concertKey).toBe('f');
      expect((s.viewer as PdfViewer).metadata.key).toBe('f');

      // A second pick moves it again — the chip must never lag by one step.
      s = dispatch(s, { type: 'UPDATE_RENDITION', patch: { concertKey: 'c' } });
      expect((s.viewer as PdfViewer).metadata.key).toBe('c');
    });

    it('leaves metadata.defaultKey alone when the key changes (#396)', () => {
      // defaultKey is the chart's authored key — the "is this transposed?"
      // reference for the print header and the preferred-key write. Only
      // metadata.key tracks the pick.
      let s = openedPdfState();
      s = dispatch(s, { type: 'UPDATE_RENDITION', patch: { concertKey: 'f' } });
      expect((s.viewer as PdfViewer).metadata.defaultKey).toBe('af');
    });

    it('does not touch metadata.key on a non-key rendition change (#396)', () => {
      let s = openedPdfState();
      s = dispatch(s, { type: 'UPDATE_RENDITION', patch: { octaveOffset: 1 } });
      expect((s.viewer as PdfViewer).metadata.key).toBe('af');
    });

    it('re-stamps metadata toggles and clears them when options are emptied', () => {
      let s = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'af',
        params: { hideLyrics: true },
        source: catalogSource,
      });
      expect((s.viewer as PdfViewer).metadata.initialEnabledToggles).toEqual(new Set(['hideLyrics']));

      s = dispatch(s, { type: 'UPDATE_RENDITION', patch: { options: {} } });
      expect((s.viewer as PdfViewer).metadata.initialEnabledToggles).toBeUndefined();
      expect((s.viewer as PdfViewer).metadata.initialChoiceValues).toBeUndefined();
    });

    // #987 Phase 2: a chart layout level is stored as `true` values only, so
    // the generic hydration already carries it and the modal reopens at it.
    it('a Compact layout patch leaves both layout names in metadata.initialEnabledToggles', () => {
      const s = dispatch(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { options: { noManualBreaks: true, noManualPageBreaks: true } },
      });
      expect((s.viewer as PdfViewer).metadata.initialEnabledToggles).toEqual(
        new Set(['noManualBreaks', 'noManualPageBreaks']),
      );
    });

    // #987: an explicit off is stored as `false` and hydrates the modal as
    // initialExplicitOff, for any name, not a fixed list.
    it('an UPDATE_RENDITION with options { hideLyrics: false } stamps metadata.initialExplicitOff', () => {
      const s = dispatch(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { options: { hideLyrics: false, noSectionBreaks: false, noIntro: true } },
      });
      const m = (s.viewer as PdfViewer).metadata;
      expect(m.initialExplicitOff).toEqual(new Set(['hideLyrics', 'noSectionBreaks']));
      expect(m.initialEnabledToggles).toEqual(new Set(['noIntro']));
      expect((s.viewer as PdfViewer).rendition.options).toEqual({ hideLyrics: false, noSectionBreaks: false, noIntro: true });
    });

    it('clears metadata.initialExplicitOff when options are emptied', () => {
      let s = dispatch(openedPdfState(), { type: 'UPDATE_RENDITION', patch: { options: { hideLyrics: false } } });
      expect((s.viewer as PdfViewer).metadata.initialExplicitOff).toEqual(new Set(['hideLyrics']));
      s = dispatch(s, { type: 'UPDATE_RENDITION', patch: { options: {} } });
      expect((s.viewer as PdfViewer).metadata.initialExplicitOff).toBeUndefined();
    });

    it('an OPEN_PDF with no params and metadata carrying only an explicit off builds a rendition with options.hideLyrics === false', () => {
      const { state, effects } = dispatchWithEffects(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: { ...testMetadata, initialExplicitOff: new Set(['hideLyrics']) },
        concertKey: 'd',
        source: setlistSource,
      });
      const v = state.viewer as PdfViewer;
      expect(v.rendition.options).toEqual({ hideLyrics: false });
      // The metadata that carried only the explicit off is kept, not re-derived away.
      expect(v.metadata.initialExplicitOff).toEqual(new Set(['hideLyrics']));
      expect(findEffect(effects, 'ADD_HISTORY_ENTRY')?.chartRendition.options).toEqual({ hideLyrics: false });
    });

    it('an OPEN_PDF with params { hideLyrics: false } stamps metadata.initialExplicitOff', () => {
      const s = dispatch(initialState, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: testMetadata,
        concertKey: 'd',
        params: { hideLyrics: false },
        source: setlistSource,
      });
      expect((s.viewer as PdfViewer).metadata.initialExplicitOff).toEqual(new Set(['hideLyrics']));
    });

    it('empty patch is a no-op (no effects)', () => {
      const { state, effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: {},
      });
      expect(effects).toEqual([]);
      expect((state.viewer as PdfViewer).rendition).toEqual((openedPdfState().viewer as PdfViewer).rendition);
    });

    it('patch that does not change rendition is a no-op', () => {
      const { state, effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'af', octaveOffset: 0 },
      });
      expect(effects).toEqual([]);
      expect((state.viewer as PdfViewer).rendition.concertKey).toBe('af');
    });

    it('no-ops when viewer is null', () => {
      const { state, effects } = dispatchWithEffects(initialState, {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      expect(state).toBe(initialState);
      expect(effects).toEqual([]);
    });
  });

  describe('PDF — key change', () => {
    it('emits SAVE_PREFERRED_KEY when concertKey changes', () => {
      const { effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      const save = findEffect(effects, 'SAVE_PREFERRED_KEY');
      expect(save).toBeDefined();
      expect(save!.newKey).toBe('bf');
    });

    it('emits ADD_HISTORY_ENTRY for chart-affecting change', () => {
      const { effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      const hist = findEffect(effects, 'ADD_HISTORY_ENTRY');
      expect(hist).toBeDefined();
      expect(hist!.chartRendition.concertKey).toBe('bf');
    });

    it('emits NAVIGATE_TO_SONG (replace) when not in setlist', () => {
      const { effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      const nav = findEffect(effects, 'NAVIGATE_TO_SONG');
      expect(nav).toBeDefined();
      expect(nav!.replace).toBe(true);
    });

    it('emits PERSIST_SETLIST_RENDITION instead of NAVIGATE_TO_SONG when in setlist', () => {
      const prev = {
        ...openedPdfState(),
        source: setlistSource,
        setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
      };
      const { effects } = dispatchWithEffects(prev, {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
      expect(persist).toBeDefined();
      expect(persist!.fields).toEqual(['concertKey']);
      expect(persist!.rendition.concertKey).toBe('bf');
      expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
    });

    it('a key + options + language patch persists all three fields in one effect', () => {
      const prev = {
        ...openedPdfState(),
        source: setlistSource,
        setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
      };
      const { effects } = dispatchWithEffects(prev, {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf', options: { hideLyrics: true }, lyricsLanguage: 'fr' },
      });
      const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
      expect(persist!.fields).toEqual(['concertKey', 'options', 'lyricsLanguage']);
      expect(persist!.rendition).toMatchObject({ concertKey: 'bf', options: { hideLyrics: true }, lyricsLanguage: 'fr' });
    });

  });

  describe('PDF — octave change', () => {
    it('emits ADD_HISTORY_ENTRY', () => {
      const { effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { octaveOffset: 1 },
      });
      expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    });

    it('persists only octaveOffset when in setlist (no catalog tempo pinned)', () => {
      const prev = {
        ...openedPdfState(),
        source: setlistSource,
        setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
      };
      const { effects } = dispatchWithEffects(prev, {
        type: 'UPDATE_RENDITION',
        patch: { octaveOffset: 1 },
      });
      const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
      expect(persist).toBeDefined();
      expect(persist!.fields).toEqual(['octaveOffset']);
      expect(persist!.rendition.octaveOffset).toBe(1);
    });

    it('does NOT emit SAVE_PREFERRED_KEY for octave-only change', () => {
      const { effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { octaveOffset: 1 },
      });
      expect(effectTypes(effects)).not.toContain('SAVE_PREFERRED_KEY');
    });
  });

  describe('PDF — options + lyricsLanguage', () => {
    it('options patch emits ADD_HISTORY_ENTRY', () => {
      const { effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { options: { hideLyrics: true } },
      });
      expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    });

    it('persists only options when in setlist and only options change (#127)', () => {
      const prev = {
        ...openedPdfState(),
        source: setlistSource,
        setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
      };
      const { effects } = dispatchWithEffects(prev, {
        type: 'UPDATE_RENDITION',
        patch: { options: { alternateChords: 'hlrb' } },
      });
      const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
      expect(persist).toBeDefined();
      expect(persist!.fields).toEqual(['options']);
      expect(persist!.rendition.options).toEqual({ alternateChords: 'hlrb' });
    });

    it('persists only lyricsLanguage on a language change', () => {
      const prev = {
        ...openedPdfState(),
        source: setlistSource,
        setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
      };
      const { effects } = dispatchWithEffects(prev, {
        type: 'UPDATE_RENDITION',
        patch: { lyricsLanguage: 'fr' },
      });
      const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
      expect(persist).toBeDefined();
      expect(persist!.fields).toEqual(['lyricsLanguage']);
      expect(persist!.rendition.lyricsLanguage).toBe('fr');
    });

    it('a key + options change is ONE effect carrying both fields', () => {
      const prev = {
        ...openedPdfState(),
        source: setlistSource,
        setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
      };
      const { effects } = dispatchWithEffects(prev, {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf', options: { alternateChords: 'hlrb' } },
      });
      const persists = effects.filter((e) => e.type === 'PERSIST_SETLIST_RENDITION');
      expect(persists).toHaveLength(1);
      expect(findEffect(effects, 'PERSIST_SETLIST_RENDITION')!.fields).toEqual(['concertKey', 'options']);
    });
  });

  // #300: on a book-bound setlist the item is the book's and the document is
  // shared by the whole band, so a key change becomes the reader's own
  // preference. SAVE_PREFERRED_KEY still fires; PERSIST_SETLIST_RENDITION must
  // not carry the key.
  describe('PDF — key change on a BOOK-BOUND setlist (#300)', () => {
    const bookSetlistState = () => ({
      ...openedPdfState(),
      source: setlistSource,
      setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5, bookBound: true },
    });

    it('does NOT write the key to the shared setlist item', () => {
      const { effects } = dispatchWithEffects(bookSetlistState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      expect(effectTypes(effects)).not.toContain('PERSIST_SETLIST_RENDITION');
    });

    it('still saves the reader own preferred key', () => {
      const { effects } = dispatchWithEffects(bookSetlistState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      const pref = findEffect(effects, 'SAVE_PREFERRED_KEY');
      expect(pref).toBeDefined();
      expect(pref!.newKey).toBe('bf');
    });

    it('still updates viewer state and history', () => {
      const { state, effects } = dispatchWithEffects(bookSetlistState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      expect((state.viewer as PdfViewer).rendition.concertKey).toBe('bf');
      expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    });

    it('stays inside the setlist — no NAVIGATE_TO_SONG', () => {
      const { effects } = dispatchWithEffects(bookSetlistState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
    });

    it('options riding along a key change still persist to the item (KEY only is withheld)', () => {
      const { effects } = dispatchWithEffects(bookSetlistState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf', options: { alternateChords: 'hlrb' } },
      });
      const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
      expect(persist).toBeDefined();
      expect(persist!.fields).toEqual(['options']);
      expect(persist!.rendition.options).toEqual({ alternateChords: 'hlrb' });
    });

    it('octave still persists to the item — #300 changes KEY only', () => {
      const { effects } = dispatchWithEffects(bookSetlistState(), {
        type: 'UPDATE_RENDITION',
        patch: { octaveOffset: 1 },
      });
      const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
      expect(persist).toBeDefined();
      expect(persist!.fields).toEqual(['octaveOffset']);
    });

    it('bookBound: false behaves exactly like today', () => {
      const { effects } = dispatchWithEffects({
        ...openedPdfState(),
        source: setlistSource,
        setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5, bookBound: false },
      }, {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'bf' },
      });
      expect(findEffect(effects, 'PERSIST_SETLIST_RENDITION')!.fields).toEqual(['concertKey']);
    });
  });

  describe('PDF — tempo / time-signature only', () => {
    it('tempoBpm-only patch updates state', () => {
      const { state } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { tempoBpm: 132 },
      });
      expect((state.viewer as PdfViewer).rendition.tempoBpm).toBe(132);
    });

    it('timeSignature-only patch updates state', () => {
      const { state } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { timeSignature: '3/4' },
      });
      expect((state.viewer as PdfViewer).rendition.timeSignature).toBe('3/4');
    });

    it('tempo-only patch still emits ADD_HISTORY_ENTRY (every rendition change is a history row; R-2 debounces at dispatch)', () => {
      const { effects } = dispatchWithEffects(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { tempoBpm: 132 },
      });
      expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    });
  });

  describe('Barstock', () => {
    it('concertKey patch updates rendition.concertKey + emits history + navigate', () => {
      const { state, effects } = dispatchWithEffects(openedBarstockState(), {
        type: 'UPDATE_RENDITION',
        patch: { concertKey: 'G' },
      });
      expect((state.viewer as BarstockViewer).rendition.concertKey).toBe('G');
      expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
      expect(effectTypes(effects)).toContain('NAVIGATE_TO_SONG');
      expect(effectTypes(effects)).toContain('SAVE_PREFERRED_KEY');
    });

    it('tempoBpm patch updates rendition.tempoBpm', () => {
      const { state, effects } = dispatchWithEffects(openedBarstockState(), {
        type: 'UPDATE_RENDITION',
        patch: { tempoBpm: 144 },
      });
      expect((state.viewer as BarstockViewer).rendition.tempoBpm).toBe(144);
      expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    });
  });

  // Rendition propagation review, leak 1: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
  describe('LEAK 1: PDF octave twin (viewer.octaveOffset) follows the rendition', () => {
    it('UPDATE_RENDITION {octaveOffset: 1} moves the one octave the PDF viewer has', () => {
      const result = dispatch(openedPdfState(), {
        type: 'UPDATE_RENDITION',
        patch: { octaveOffset: 1 },
      });
      const viewer = result.viewer as PdfViewer;
      expect(viewer.rendition.octaveOffset).toBe(1);
      expect(
        'octaveOffset' in viewer,
        'LEAK 1: a second octave field on the PDF viewer is the stale twin the Groove Sync share used to read',
      ).toBe(false);
    });

    it('after an octave bump and a later key-only UPDATE_RENDITION, the octave is still the bumped one', () => {
      let s = dispatch(openedPdfState(), { type: 'UPDATE_RENDITION', patch: { octaveOffset: 1 } });
      s = dispatch(s, { type: 'UPDATE_RENDITION', patch: { concertKey: 'bf' } });
      const viewer = s.viewer as PdfViewer;
      expect(viewer.rendition.concertKey).toBe('bf');
      expect(viewer.rendition.octaveOffset).toBe(1);
      expect('octaveOffset' in viewer, 'LEAK 1: the twin came back').toBe(false);
    });
  });

  // Rendition propagation review, leak 6: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
  describe('LEAK 6: metronome tempo edit persists to the setlist item', () => {
    it('UPDATE_RENDITION {tempoBpm: 180} on a setlist-sourced PDF emits an item effect carrying tempoBpm 180', () => {
      let s = dispatch(initialState, {
        type: 'SET_SETLIST_INFO',
        info: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 },
      });
      s = dispatch(s, {
        type: 'OPEN_PDF',
        pdfUrl: 'http://example.com/test.pdf',
        metadata: { ...testMetadata, tempoBpm: 120, timeSignature: '4/4' },
        concertKey: 'af',
        source: setlistSource,
      });
      expect(s.setlistInfo?.itemId).toBe('item-1');
      const { effects } = dispatchWithEffects(s, {
        type: 'UPDATE_RENDITION',
        patch: { tempoBpm: 180 },
      });
      // Loose shape: any effect addressed to the setlist item whose payload
      // carries tempoBpm 180 (flat, inside a rendition, or inside params).
      const carriesTempo = (v: unknown): boolean => {
        if (!v || typeof v !== 'object') return false;
        const o = v as Record<string, unknown>;
        if (o.tempoBpm === 180) return true;
        return Object.values(o).some(carriesTempo);
      };
      const itemEffects = effects.filter(
        (e) => (e as { itemId?: string }).itemId === 'item-1',
      );
      expect(
        itemEffects.some(carriesTempo),
        `LEAK 6: no setlist-item effect carries tempoBpm 180 (effects: ${effectTypes(effects).join(', ')})`,
      ).toBe(true);
    });
  });

  describe('setlist persistence of tempo and time signature (fix 4)', () => {
    const setlistInfo = { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 };
    const inSetlist = (info: Record<string, unknown> = {}) => ({
      ...openedPdfState(),
      source: setlistSource,
      setlistInfo: { ...setlistInfo, ...info },
    });

    it('a tempo-only patch persists exactly [tempoBpm]', () => {
      const { effects } = dispatchWithEffects(inSetlist(), { type: 'UPDATE_RENDITION', patch: { tempoBpm: 180 } });
      const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
      expect(persist!.fields).toEqual(['tempoBpm']);
      expect(persist!.rendition.tempoBpm).toBe(180);
    });

    it('a time-signature-only patch persists exactly [timeSignature]', () => {
      const { effects } = dispatchWithEffects(inSetlist(), { type: 'UPDATE_RENDITION', patch: { timeSignature: '3/4' } });
      expect(findEffect(effects, 'PERSIST_SETLIST_RENDITION')!.fields).toEqual(['timeSignature']);
    });

    it("a reader's tempo change never writes the owner's item (B1)", () => {
      const { effects } = dispatchWithEffects(inSetlist({ canWriteItem: false }), { type: 'UPDATE_RENDITION', patch: { tempoBpm: 180 } });
      expect(effectTypes(effects)).not.toContain('PERSIST_SETLIST_RENDITION');
      expect(effectTypes(effects)).toContain('ADD_HISTORY_ENTRY');
    });
  });
});

// ============================================================================
// R-1c: ADD_HISTORY_ENTRY effect reads viewer.rendition
//
// History should record exactly what's in viewer.rendition — including URL
// primitives folded in at OPEN time. Latent bug pre-R-1c: opening a song with
// `?tempo=130` URL override stored 130 in viewer state but recorded the
// catalog default in history. Effect now reads the canonical rendition.
// See ~/.claude/plans/let-s-take-this-time-calm-fairy.md.
// ============================================================================

describe('R-1c history reads viewer.rendition', () => {
  it('OPEN_PDF with urlPrimitives.tempoBpm records the URL override in history', () => {
    const { state, effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: { ...testMetadata, tempoBpm: 96 },
      concertKey: 'af',
      urlPrimitives: { tempoBpm: 130 },
      source: routeSource,
    });
    const r = (state.viewer as PdfViewer).rendition;
    const hist = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(hist!.chartRendition).toBe(r);
    expect(hist!.chartRendition.tempoBpm).toBe(130);
    expect(hist!.tempoBpm).toBe(130);
  });

  it('OPEN_PDF history rendition is reference-identical to viewer.rendition', () => {
    const { state, effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      params: { hideLyrics: true, lyricsLanguage: 'fr' },
      source: catalogSource,
    });
    const hist = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(hist!.chartRendition).toBe((state.viewer as PdfViewer).rendition);
  });

  it('OPEN_BARSTOCK history is reference-identical to viewer.rendition', () => {
    const { state, effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'Title: Test',
      songTitle: 'Test Song',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: 110,
      tempoStyle: null,
      timeSignature: '4/4',
      composer: null,
      source: catalogSource,
    });
    const hist = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(hist!.chartRendition).toBe((state.viewer as BarstockViewer).rendition);
  });

  it('BARSTOCK_KEY_CHANGED history is reference-identical to new viewer.rendition', () => {
    const s = dispatch(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'Title: Test',
      songTitle: 'Test Song',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: 120,
      tempoStyle: null,
      timeSignature: '4/4',
      composer: null,
      source: catalogSource,
    });
    const { state, effects } = dispatchWithEffects(s, {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'G',
      defaultKey: 'C',
    });
    const hist = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(hist!.chartRendition).toBe((state.viewer as BarstockViewer).rendition);
  });

  it('UPDATE_RENDITION octave history is reference-identical to new viewer.rendition', () => {
    const s = dispatch(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: testMetadata,
      concertKey: 'af',
      params: { hideLyrics: true },
      source: catalogSource,
    });
    const { state, effects } = dispatchWithEffects(s, {
      type: 'UPDATE_RENDITION',
      patch: { octaveOffset: 1 },
    });
    const hist = findEffect(effects, 'ADD_HISTORY_ENTRY');
    expect(hist!.chartRendition).toBe((state.viewer as PdfViewer).rendition);
    expect(hist!.chartRendition.octaveOffset).toBe(1);
    expect(hist!.chartRendition.options).toEqual({ hideLyrics: true });
  });
});

// ============================================================================
// R-1d: PERSIST_SETLIST_* effects read viewer.rendition
//
// Same shape change as R-1c: effect types unchanged, but their inputs shrink
// to read the freshly-computed rendition instead of action.params /
// action.octaveOffset. Side effect: whatClef gets filtered out of
// setlist.params (PersonalPresentation, not rendition).
// ============================================================================

describe('R-1d setlist persist reads viewer.rendition', () => {
  const setlistInfo = { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 0, totalSongs: 5 };

  it('BARSTOCK_KEY_CHANGED persists the new rendition by reference', () => {
    const state = stateWithBarstock({ setlistInfo, source: setlistSource });
    const { state: nextState, effects } = dispatchWithEffects(state, {
      type: 'BARSTOCK_KEY_CHANGED',
      newViewKey: 'G',
      defaultKey: 'C',
    });
    const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION');
    expect(persist!.rendition).toBe((nextState.viewer as BarstockViewer).rendition);
    expect(persist!.rendition.concertKey).toBe('g');
  });
});

// ============================================================================
// Chart switcher — SWITCH_TO_DERIVED_CHART / SWITCH_TO_SHEET (#267 P3)
// ============================================================================

const switchAction: SongViewerAction = {
  type: 'SWITCH_TO_DERIVED_CHART',
  chartContent: 'Title: All The Things You Are\nKey: Ab\n\n[A]\n| Fm7 | Bbm7 |',
  songTitle: 'All The Things You Are',
  songID: 'song-1',
  defaultKey: 'Ab',
  viewKey: 'Ab',
  tempoBpm: 120,
  timeSignature: '4/4',
  composer: 'Jerome Kern',
};

describe('SWITCH_TO_DERIVED_CHART', () => {
  it('replaces the sheet with a read-only barstock viewer', () => {
    const state = dispatch(stateWithPdf(), switchAction);
    const viewer = state.viewer as BarstockViewer;
    expect(viewer.kind).toBe('barstock');
    expect(viewer.derived).toBe(true);
    expect(viewer.ownerId).toBeNull();
    expect(viewer.chartContent).toContain('Fm7');
    expect(viewer.viewKey).toBe('Ab');
  });

  it('carries the sheet rendition over unchanged — same arrangement, other view', () => {
    const before = stateWithPdf();
    const state = dispatch(before, switchAction);
    expect((state.viewer as BarstockViewer).rendition)
      .toEqual((before.viewer as PdfViewer).rendition);
  });

  it('stashes the sheet for the return trip', () => {
    const before = stateWithPdf();
    const state = dispatch(before, switchAction);
    expect((state.viewer as BarstockViewer).sheetReturn).toEqual(before.viewer);
  });

  it('emits no side effects — no history row, no navigation', () => {
    const { effects } = dispatchWithEffects(stateWithPdf(), switchAction);
    expect(effects).toEqual([]);
  });

  it('preserves source, catalog position, and setlist context', () => {
    const before = stateWithPdf({
      source: setlistSource,
      setlistInfo: { setlistId: 'sl-1', itemId: 'item-1', currentIndex: 2, totalSongs: 9 },
    });
    const state = dispatch(before, switchAction);
    expect(state.source).toEqual(setlistSource);
    expect(state.setlistInfo).toEqual(before.setlistInfo);
    expect(state.catalogIndex).toBe(before.catalogIndex);
    expect(state.catalogTotal).toBe(before.catalogTotal);
  });

  it('is a no-op unless a sheet is open', () => {
    const before = stateWithBarstock();
    expect(dispatch(before, switchAction)).toBe(before);
    expect(dispatch(initialState, switchAction)).toBe(initialState);
  });
});

describe('SWITCH_TO_SHEET', () => {
  it('restores the exact sheet the chart was opened from', () => {
    const before = stateWithPdf();
    const switched = dispatch(before, switchAction);
    const back = dispatch(switched, { type: 'SWITCH_TO_SHEET' });
    expect(back.viewer).toEqual(before.viewer);
  });

  it('keeps a rendition change made while on the chart (metronome tempo)', () => {
    const switched = dispatch(stateWithPdf(), switchAction);
    const retempoed = dispatch(switched, { type: 'UPDATE_RENDITION', patch: { tempoBpm: 168 } });
    const back = dispatch(retempoed, { type: 'SWITCH_TO_SHEET' });
    expect(back.viewer?.kind).toBe('pdf');
    expect((back.viewer as PdfViewer).rendition.tempoBpm).toBe(168);
  });

  it('emits no side effects when the key did not move', () => {
    const switched = dispatch(stateWithPdf(), switchAction);
    expect(dispatchWithEffects(switched, { type: 'SWITCH_TO_SHEET' }).effects).toEqual([]);
    const retempoed = dispatch(switched, { type: 'UPDATE_RENDITION', patch: { tempoBpm: 168 } });
    expect(dispatchWithEffects(retempoed, { type: 'SWITCH_TO_SHEET' }).effects).toEqual([]);
  });

  // #240 PR 4: the derived-chart transpose gate is gone — a key picked on the
  // chord chart persists on the source song, so the sheet must follow it back
  // instead of restoring the render (and the metadata.key every consumer
  // reads) captured at switch time.
  it('re-stamps metadata.key and regenerates when the key moved on the derived chart', () => {
    const switched = dispatch(stateWithPdf(), switchAction);
    const rekeyed = dispatch(switched, { type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'bf', defaultKey: 'af' });
    const { state: back, effects } = dispatchWithEffects(rekeyed, { type: 'SWITCH_TO_SHEET' });

    const sheet = back.viewer as PdfViewer;
    expect(sheet.kind).toBe('pdf');
    expect(sheet.metadata.key).toBe('bf');
    // The authored key is the "is this transposed?" reference — it must not move.
    expect(sheet.metadata.defaultKey).toBe('af');
    expect(sheet.rendition.concertKey).toBe('bf');

    const regenerate = findEffect(effects, 'REGENERATE_PDF');
    expect(regenerate).toBeDefined();
    expect(regenerate?.songTitle).toBe(testMetadata.songTitle);
    expect(regenerate?.rendition.concertKey).toBe('bf');
  });

  it('treats a key that only changed spelling as unmoved', () => {
    const switched = dispatch(stateWithPdf(), switchAction);
    // 'Ab' is the chart form of the sheet's 'af' — same key, no re-render.
    const respelled = dispatch(switched, { type: 'UPDATE_RENDITION', patch: { concertKey: 'Ab' } });
    const { effects } = dispatchWithEffects(respelled, { type: 'SWITCH_TO_SHEET' });
    expect(effectTypes(effects)).toEqual([]);
  });

  it('is a no-op on a barstock chart that was not reached through the switcher', () => {
    const before = stateWithBarstock();
    expect(dispatch(before, { type: 'SWITCH_TO_SHEET' })).toBe(before);
  });

  it('is a no-op on a sheet', () => {
    const before = stateWithPdf();
    expect(dispatch(before, { type: 'SWITCH_TO_SHEET' })).toBe(before);
  });
});

// ============================================================================
// SETLIST_WRITE_NOTICE: the reducer says when it declines to persist (#886)
// ============================================================================

describe('SETLIST_WRITE_NOTICE', () => {
  const info = (extra: Record<string, unknown> = {}) => ({
    setlistId: 'sl-1',
    itemId: 'item-1',
    currentIndex: 0,
    totalSongs: 5,
    setlistName: 'Smoke 2',
    ownerName: 'Eric',
    ...extra,
  });
  const pdfIn = (extra: Record<string, unknown> = {}) => stateWithPdf({ setlistInfo: info(extra) });
  const barstockIn = (extra: Record<string, unknown> = {}) => stateWithBarstock({ setlistInfo: info(extra) });
  const keyPatch = { type: 'UPDATE_RENDITION', patch: { concertKey: 'f' } } as const;

  it('emits a read-only notice when the reader cannot write the item', () => {
    const { effects } = dispatchWithEffects(pdfIn({ canWriteItem: false }), keyPatch);
    const notice = findEffect(effects, 'SETLIST_WRITE_NOTICE');
    expect(notice).toBeDefined();
    expect(notice!.outcome).toBe('read-only');
    expect(notice!.setlistName).toBe('Smoke 2');
    expect(notice!.ownerName).toBe('Eric');
    expect(typeof notice!.songTitle).toBe('string');
    expect(effectTypes(effects)).not.toContain('PERSIST_SETLIST_RENDITION');
  });

  it('emits a book-held notice when a key change is withheld on a book-bound setlist', () => {
    const state = pdfIn({ canWriteItem: true, bookBound: true });
    const { effects } = dispatchWithEffects(state, keyPatch);
    expect(findEffect(effects, 'SETLIST_WRITE_NOTICE')!.outcome).toBe('book-held');

    const tempo = dispatchWithEffects(state, { type: 'UPDATE_RENDITION', patch: { tempoBpm: 120 } });
    expect(effectTypes(tempo.effects)).toContain('PERSIST_SETLIST_RENDITION');
    expect(effectTypes(tempo.effects)).not.toContain('SETLIST_WRITE_NOTICE');
  });

  it('read-only wins over book-held', () => {
    const { effects } = dispatchWithEffects(pdfIn({ canWriteItem: false, bookBound: true }), keyPatch);
    const notices = effects.filter((e) => e.type === 'SETLIST_WRITE_NOTICE');
    expect(notices).toHaveLength(1);
    expect((notices[0] as { outcome: string }).outcome).toBe('read-only');
  });

  it('the barstock key change emits the same notice', () => {
    const action = { type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'Eb', defaultKey: 'C' } as const;
    const ro = dispatchWithEffects(barstockIn({ canWriteItem: false }), action);
    expect(findEffect(ro.effects, 'SETLIST_WRITE_NOTICE')!.outcome).toBe('read-only');
    const held = dispatchWithEffects(barstockIn({ canWriteItem: true, bookBound: true }), action);
    expect(findEffect(held.effects, 'SETLIST_WRITE_NOTICE')!.outcome).toBe('book-held');
  });

  // Final review fix 1: Chart Options always sends concertKey + octaveOffset +
  // the full options set. An unchanged set must not count as a change, or the
  // owner of a book-bound setlist gets a pointless options write whose "saved"
  // replaces the book-held notice.
  it('a Chart Options key change on a book-bound setlist (options unchanged) is one book-held notice and no persist', () => {
    const base = pdfIn({ canWriteItem: true, bookBound: true });
    const state = {
      ...base,
      viewer: { ...base.viewer!, rendition: { ...base.viewer!.rendition, options: { hideLyrics: true } } },
    } as typeof base;
    const prior = state.viewer!.rendition;
    const { effects } = dispatchWithEffects(state, {
      type: 'UPDATE_RENDITION',
      patch: { concertKey: 'f', octaveOffset: prior.octaveOffset, options: { hideLyrics: true } },
    });
    const notices = effects.filter((e) => e.type === 'SETLIST_WRITE_NOTICE');
    expect(notices).toHaveLength(1);
    expect((notices[0] as { outcome: string }).outcome).toBe('book-held');
    expect(effectTypes(effects)).not.toContain('PERSIST_SETLIST_RENDITION');
  });

  it('a book-bound key change that also writes another field carries keyHeld and the setlist name', () => {
    const { effects } = dispatchWithEffects(pdfIn({ canWriteItem: true, bookBound: true }), {
      type: 'UPDATE_RENDITION',
      patch: { concertKey: 'f', tempoBpm: 132 },
    });
    expect(findEffect(effects, 'SETLIST_WRITE_NOTICE')!.outcome).toBe('book-held');
    const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION')!;
    expect(persist.fields).toEqual(['tempoBpm']);
    expect(persist.keyHeld).toBe(true);
    expect(persist.setlistName).toBe('Smoke 2');
  });

  it('a plain-setlist persist carries the setlist name and no keyHeld', () => {
    const { effects } = dispatchWithEffects(pdfIn({ canWriteItem: true }), keyPatch);
    const persist = findEffect(effects, 'PERSIST_SETLIST_RENDITION')!;
    expect(persist.keyHeld).toBeUndefined();
    expect(persist.setlistName).toBe('Smoke 2');
  });

  it('an options-only patch equal to the prior options emits no persist', () => {
    const base = pdfIn({ canWriteItem: true });
    const state = {
      ...base,
      viewer: { ...base.viewer!, rendition: { ...base.viewer!.rendition, options: { alternateChords: 'hlrb', hideLyrics: true } } },
    } as typeof base;
    const prior = state.viewer!.rendition;
    // Same content, new object, different key order.
    const { effects } = dispatchWithEffects(state, {
      type: 'UPDATE_RENDITION',
      patch: { concertKey: prior.concertKey, octaveOffset: prior.octaveOffset, options: { hideLyrics: true, alternateChords: 'hlrb' } },
    });
    expect(effectTypes(effects)).not.toContain('PERSIST_SETLIST_RENDITION');
    // An absent options map and an empty one are the same: no write either.
    const bare = { ...base, viewer: { ...base.viewer!, rendition: { ...base.viewer!.rendition, options: undefined } } } as typeof base;
    const empty = dispatchWithEffects(bare, { type: 'UPDATE_RENDITION', patch: { options: {} } });
    expect(effectTypes(empty.effects)).not.toContain('PERSIST_SETLIST_RENDITION');
  });

  it("an owner's change on a plain setlist emits no notice", () => {
    const { effects } = dispatchWithEffects(pdfIn({ canWriteItem: true }), keyPatch);
    expect(effectTypes(effects)).toContain('PERSIST_SETLIST_RENDITION');
    expect(effectTypes(effects)).not.toContain('SETLIST_WRITE_NOTICE');
    const bs = dispatchWithEffects(barstockIn({ canWriteItem: true }), { type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'Eb', defaultKey: 'C' });
    expect(effectTypes(bs.effects)).not.toContain('SETLIST_WRITE_NOTICE');
  });
});

describe('PDF_DETAILS_EDITED', () => {
  const uploadedViewer: PdfViewer = {
    kind: 'pdf',
    pdfUrl: 'blob:http://localhost/wave',
    metadata: { ...testMetadata, songTitle: 'Wave', songID: 'drv:f1', key: '', defaultKey: '', uploaded: true },
    rendition: { title: 'Wave', concertKey: '', octaveOffset: 0 },
  };
  const action: SongViewerAction = { type: 'PDF_DETAILS_EDITED', songID: 'drv:f1', title: 'Wave (Bb)', key: 'f' };

  it('gives the open uploaded PDF its new title and key', () => {
    const state = stateWithPdf({ viewer: uploadedViewer });
    const { state: next, effects } = dispatchWithEffects(state, action);
    const viewer = next.viewer as PdfViewer;
    expect(viewer.metadata.songTitle).toBe('Wave (Bb)');
    expect(viewer.metadata.key).toBe('f');
    expect(viewer.metadata.defaultKey).toBe('f');
    expect(viewer.rendition.title).toBe('Wave (Bb)');
    expect(viewer.rendition.concertKey).toBe('f');
    expect(viewer.pdfUrl).toBe(uploadedViewer.pdfUrl);
    expect(viewer.metadata.uploaded).toBe(true);
    expect(viewer.metadata.songID).toBe('drv:f1');
    expect(next.source).toBe(state.source);
    expect(effects).toEqual([]);
  });

  it('returns the same state for another songID', () => {
    const state = stateWithPdf({ viewer: uploadedViewer });
    expect(dispatch(state, { ...action, songID: 'drv:f2' } as SongViewerAction)).toBe(state);
  });

  it('returns the same state for a viewer without uploaded', () => {
    const state = stateWithPdf({ viewer: { ...uploadedViewer, metadata: { ...uploadedViewer.metadata, uploaded: undefined } } });
    expect(dispatch(state, action)).toBe(state);
  });

  it('returns the same state for a barstock viewer', () => {
    const state = stateWithBarstock();
    expect(dispatch(state, action)).toBe(state);
  });

  it('returns the same state with no viewer', () => {
    const state = { ...initialState };
    expect(dispatch(state, action)).toBe(state);
  });
});

// ============================================================================
// The open chart's song id rides on NAVIGATE_TO_SONG (chart import Phase 3,
// Decision 10): the executor turns it into `?v=` when the chart is not its
// song's preferred version.
// ============================================================================

describe('NAVIGATE_TO_SONG carries the open chart\'s song id', () => {
  const barstockOpen = {
    chartContent: 'c', songTitle: 'Test', songID: 'drv:s', defaultKey: 'C', viewKey: 'C', concertKey: 'c',
    tempoBpm: null, tempoStyle: null, timeSignature: null, composer: null,
  };

  it('OPEN_PDF from a catalog source', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'http://example.com/test.pdf',
      metadata: { ...testMetadata, songID: 'drv:a' },
      concertKey: 'af',
      source: catalogSource,
    });
    expect(findEffect(effects, 'NAVIGATE_TO_SONG')?.songID).toBe('drv:a');
  });

  it('OPEN_BARSTOCK', () => {
    const { effects } = dispatchWithEffects(initialState, { type: 'OPEN_BARSTOCK', ...barstockOpen, source: catalogSource });
    expect(findEffect(effects, 'NAVIGATE_TO_SONG')?.songID).toBe('drv:s');
  });

  it('CATALOG_NAV_PDF and CATALOG_NAV_BARSTOCK: the chart navigated to', () => {
    const pdf = dispatchWithEffects(stateWithPdf(), {
      type: 'CATALOG_NAV_PDF', pdfUrl: 'http://example.com/next.pdf',
      metadata: { ...testMetadata, songID: 'drv:n' }, newIndex: 6, catalogTotal: 100,
    });
    expect(findEffect(pdf.effects, 'NAVIGATE_TO_SONG')?.songID).toBe('drv:n');
    const barstock = dispatchWithEffects(stateWithPdf(), {
      type: 'CATALOG_NAV_BARSTOCK', ...barstockOpen, newIndex: 6, catalogTotal: 100,
    });
    expect(findEffect(barstock.effects, 'NAVIGATE_TO_SONG')?.songID).toBe('drv:s');
  });

  it('BARSTOCK_KEY_CHANGED: the viewer\'s', () => {
    const state = stateWithBarstock();
    const { effects } = dispatchWithEffects(
      { ...state, viewer: { ...(state.viewer as BarstockViewer), songID: 'drv:k' } },
      { type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'D', defaultKey: 'C' },
    );
    expect(findEffect(effects, 'NAVIGATE_TO_SONG')?.songID).toBe('drv:k');
  });

  it('UPDATE_RENDITION: the viewer\'s', () => {
    const state = stateWithPdf();
    const { effects } = dispatchWithEffects(
      { ...state, viewer: { ...(state.viewer as PdfViewer), metadata: { ...testMetadata, songID: 'drv:u' } } },
      { type: 'UPDATE_RENDITION', patch: { concertKey: 'bf' } },
    );
    expect(findEffect(effects, 'NAVIGATE_TO_SONG')?.songID).toBe('drv:u');
  });
});

// Chart import Phase 3: the viewer's Versions row swaps the open chart for
// another version in place; the address is replaced, never pushed.
describe('an open with replaceUrl (a version swap)', () => {
  const openPdf = (source: OpenSource, replaceUrl?: boolean): SongViewerAction => ({
    type: 'OPEN_PDF',
    pdfUrl: 'blob:other',
    metadata: { ...testMetadata, songID: 'drv:b' },
    concertKey: 'af',
    source,
    ...(replaceUrl !== undefined ? { replaceUrl } : {}),
  });
  const openBarstock = (source: OpenSource, replaceUrl?: boolean): SongViewerAction => ({
    type: 'OPEN_BARSTOCK',
    chartContent: 'c',
    songTitle: 'Test',
    songID: 'drv:c',
    defaultKey: 'C',
    viewKey: 'C',
    concertKey: 'c',
    tempoBpm: null,
    tempoStyle: null,
    timeSignature: null,
    composer: null,
    source,
    ...(replaceUrl !== undefined ? { replaceUrl } : {}),
  });

  it('OPEN_PDF from a route source replaces the address', () => {
    const { effects } = dispatchWithEffects(stateWithPdf({ source: routeSource }), openPdf(routeSource, true));
    const nav = findEffect(effects, 'NAVIGATE_TO_SONG');
    expect(nav).toMatchObject({ replace: true, songID: 'drv:b' });
  });

  it('OPEN_PDF from a search, spin or catalog source replaces the address', () => {
    for (const source of [searchSource, spinSource, catalogSource, historySource, songwriterSource]) {
      const { effects } = dispatchWithEffects(stateWithPdf({ source }), openPdf(source, true));
      expect(findEffect(effects, 'NAVIGATE_TO_SONG'), source.from).toMatchObject({ replace: true });
    }
  });

  it('OPEN_PDF from a setlist source never navigates', () => {
    const { effects } = dispatchWithEffects(stateWithPdf({ source: setlistSource }), openPdf(setlistSource, true));
    expect(effectTypes(effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  it('without replaceUrl a route source still does not navigate, and a search source still pushes', () => {
    expect(effectTypes(dispatchWithEffects(initialState, openPdf(routeSource)).effects)).not.toContain('NAVIGATE_TO_SONG');
    expect(findEffect(dispatchWithEffects(initialState, openPdf(searchSource)).effects, 'NAVIGATE_TO_SONG')).toMatchObject({ replace: false });
  });

  it('OPEN_BARSTOCK follows the same rule', () => {
    expect(findEffect(dispatchWithEffects(stateWithPdf({ source: routeSource }), openBarstock(routeSource, true)).effects, 'NAVIGATE_TO_SONG'))
      .toMatchObject({ replace: true, songID: 'drv:c' });
    expect(effectTypes(dispatchWithEffects(stateWithPdf({ source: setlistSource }), openBarstock(setlistSource, true)).effects))
      .not.toContain('NAVIGATE_TO_SONG');
    expect(effectTypes(dispatchWithEffects(initialState, openBarstock(routeSource)).effects)).not.toContain('NAVIGATE_TO_SONG');
  });

  it('writes the history entry a normal open writes', () => {
    const swapped = dispatchWithEffects(stateWithPdf({ source: searchSource }), openPdf(searchSource, true));
    const plain = dispatchWithEffects(initialState, openPdf(searchSource));
    expect(findEffect(swapped.effects, 'ADD_HISTORY_ENTRY')).toEqual(findEffect(plain.effects, 'ADD_HISTORY_ENTRY'));
  });
});

// Final review I1: History records the opened version's own song id, so a
// PDF or BarStock titled like a hosted chart reopens as itself.
describe('ADD_HISTORY_ENTRY carries the opened song id', () => {
  it('an OPEN_PDF carries metadata.songID', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_PDF',
      pdfUrl: 'blob:own',
      metadata: { ...testMetadata, songID: 'drv:own-pdf', uploaded: true },
      concertKey: 'af',
      source: catalogSource,
    });
    expect(findEffect(effects, 'ADD_HISTORY_ENTRY')?.songID).toBe('drv:own-pdf');
  });

  it('an OPEN_BARSTOCK carries action.songID', () => {
    const { effects } = dispatchWithEffects(initialState, {
      type: 'OPEN_BARSTOCK',
      chartContent: 'Title: Test\nKey: C',
      songTitle: 'Test',
      songID: 'drv:own-chart',
      defaultKey: 'C',
      viewKey: 'C',
      concertKey: 'c',
      tempoBpm: null,
      tempoStyle: null,
      timeSignature: null,
      composer: null,
      source: catalogSource,
    });
    expect(findEffect(effects, 'ADD_HISTORY_ENTRY')?.songID).toBe('drv:own-chart');
  });

  it('a BARSTOCK_KEY_CHANGED carries the open chart\'s song id', () => {
    const base = stateWithBarstock();
    const state = { ...base, viewer: { ...(base.viewer as BarstockViewer), songID: 'drv:own-chart' } };
    const { effects } = dispatchWithEffects(state, { type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'Eb', defaultKey: 'C' });
    expect(findEffect(effects, 'ADD_HISTORY_ENTRY')?.songID).toBe('drv:own-chart');
  });

  it('an UPDATE_RENDITION carries the open PDF\'s song id', () => {
    const base = stateWithPdf();
    const state = { ...base, viewer: { ...(base.viewer as PdfViewer), metadata: { ...testMetadata, songID: 'drv:own-pdf' } } };
    const { effects } = dispatchWithEffects(state, { type: 'UPDATE_RENDITION', patch: { octaveOffset: 1 } });
    expect(findEffect(effects, 'ADD_HISTORY_ENTRY')?.songID).toBe('drv:own-pdf');
  });
});

// ============================================================================
// arriveAtEnd (book-style page back)
// ============================================================================

describe('arrive at the end', () => {
  const openPdf = (arriveAtEnd?: boolean): SongViewerAction => ({
    type: 'OPEN_PDF',
    pdfUrl: 'http://example.com/new.pdf',
    metadata: testMetadata,
    concertKey: 'af',
    source: setlistSource,
    arriveAtEnd,
  });
  const openBarstock = (arriveAtEnd?: boolean): SongViewerAction => ({
    type: 'OPEN_BARSTOCK',
    chartContent: 'Title: Test\nKey: C',
    songTitle: 'Test',
    defaultKey: 'C',
    viewKey: 'C',
    concertKey: 'c',
    tempoBpm: null,
    tempoStyle: null,
    timeSignature: null,
    composer: null,
    source: setlistSource,
    arriveAtEnd,
  });
  const catalogNavPdf = (arriveAtEnd?: boolean): SongViewerAction => ({
    type: 'CATALOG_NAV_PDF',
    pdfUrl: 'http://example.com/new.pdf',
    metadata: testMetadata,
    newIndex: 4,
    catalogTotal: 100,
    arriveAtEnd,
  });
  const catalogNavBarstock = (arriveAtEnd?: boolean): SongViewerAction => ({
    type: 'CATALOG_NAV_BARSTOCK',
    chartContent: 'Title: Test\nKey: C',
    songTitle: 'Test',
    defaultKey: 'C',
    viewKey: 'C',
    concertKey: 'c',
    tempoBpm: null,
    tempoStyle: null,
    timeSignature: null,
    composer: null,
    newIndex: 4,
    catalogTotal: 100,
    arriveAtEnd,
  });
  const opens: Array<[string, (arriveAtEnd?: boolean) => SongViewerAction]> = [
    ['OPEN_PDF', openPdf],
    ['OPEN_BARSTOCK', openBarstock],
    ['CATALOG_NAV_PDF', catalogNavPdf],
    ['CATALOG_NAV_BARSTOCK', catalogNavBarstock],
  ];
  const arrived = (): SongViewerState => ({ ...stateWithPdf(), arriveAtEnd: true });

  it('starts false', () => {
    expect(initialState.arriveAtEnd).toBe(false);
  });

  it.each(opens)('%s with arriveAtEnd sets it', (_name, make) => {
    expect(dispatch(initialState, make(true)).arriveAtEnd).toBe(true);
  });

  it.each(opens)('%s without it clears a state that had it set', (_name, make) => {
    expect(dispatch(arrived(), make()).arriveAtEnd).toBe(false);
    expect(dispatch(arrived(), make(false)).arriveAtEnd).toBe(false);
  });

  it('ARRIVAL_CONSUMED clears it and emits no effects', () => {
    const result = dispatchWithEffects(arrived(), { type: 'ARRIVAL_CONSUMED' });
    expect(result.state.arriveAtEnd).toBe(false);
    expect(result.effects).toEqual([]);
  });

  it('ARRIVAL_CONSUMED on a clear state returns the same object', () => {
    const state = stateWithPdf({ arriveAtEnd: false });
    const result = dispatchWithEffects(state, { type: 'ARRIVAL_CONSUMED' });
    expect(result.state).toBe(state);
    expect(result.effects).toEqual([]);
  });

  // quietToolbar: a song change by key, pedal or swipe opened the chart, so a
  // viewer that mounts for it starts with its toolbar hidden (public issue 156).
  const quiet = (): SongViewerState => ({ ...stateWithPdf(), quietToolbar: true });

  it('quietToolbar starts false', () => {
    expect(initialState.quietToolbar).toBe(false);
  });

  it.each(opens)('%s with quietToolbar sets it; without it clears it', (_name, make) => {
    expect(dispatch(initialState, { ...make(), quietToolbar: true } as SongViewerAction).quietToolbar).toBe(true);
    expect(dispatch(quiet(), make()).quietToolbar).toBe(false);
  });

  it('the chart switcher, CLOSE and BROWSER_NAVIGATED_AWAY clear quietToolbar', () => {
    const toChords = dispatch(quiet(), {
      type: 'SWITCH_TO_DERIVED_CHART',
      chartContent: 'Title: X\nKey: C\n\n| C |',
      songTitle: 'X',
      defaultKey: 'C',
      viewKey: 'C',
      tempoBpm: null,
      timeSignature: null,
      composer: null,
    });
    expect(toChords.viewer?.kind).toBe('barstock');
    expect(toChords.quietToolbar).toBe(false);
    expect(dispatch({ ...toChords, quietToolbar: true }, { type: 'SWITCH_TO_SHEET' }).quietToolbar).toBe(false);
    expect(dispatch(quiet(), { type: 'CLOSE' }).quietToolbar).toBe(false);
    expect(dispatch(quiet(), { type: 'BROWSER_NAVIGATED_AWAY' }).quietToolbar).toBe(false);
  });

  it('CLOSE and BROWSER_NAVIGATED_AWAY clear it', () => {
    expect(dispatch(arrived(), { type: 'CLOSE' }).arriveAtEnd).toBe(false);
    expect(dispatch(arrived(), { type: 'BROWSER_NAVIGATED_AWAY' }).arriveAtEnd).toBe(false);
  });

  it('SWITCH_TO_DERIVED_CHART then SWITCH_TO_SHEET both leave it false', () => {
    const toChords = dispatch(arrived(), {
      type: 'SWITCH_TO_DERIVED_CHART',
      chartContent: 'Title: Test\nKey: C',
      songTitle: 'All The Things You Are',
      defaultKey: 'C',
      viewKey: 'C',
      tempoBpm: null,
      timeSignature: null,
      composer: null,
    });
    expect(toChords.viewer?.kind).toBe('barstock');
    expect(toChords.arriveAtEnd).toBe(false);
    const back = dispatch({ ...toChords, arriveAtEnd: true }, { type: 'SWITCH_TO_SHEET' });
    expect(back.viewer?.kind).toBe('pdf');
    expect(back.arriveAtEnd).toBe(false);
  });

  it('PDF_REFRESHED and UPDATE_RENDITION keep it set', () => {
    const refreshed = dispatch(arrived(), {
      type: 'PDF_REFRESHED',
      newUrl: 'http://example.com/refreshed.pdf',
      songTitle: testMetadata.songTitle,
    });
    expect((refreshed.viewer as PdfViewer).pdfUrl).toBe('http://example.com/refreshed.pdf');
    expect(refreshed.arriveAtEnd).toBe(true);
    const updated = dispatch(arrived(), { type: 'UPDATE_RENDITION', patch: { octaveOffset: 1 } });
    expect(updated.arriveAtEnd).toBe(true);
  });

  it('CATALOG_NAV_START, CATALOG_NAV_FAILED and SET_SETLIST_INFO keep it set', () => {
    expect(dispatch(arrived(), { type: 'CATALOG_NAV_START' }).arriveAtEnd).toBe(true);
    expect(dispatch(arrived(), { type: 'CATALOG_NAV_FAILED' }).arriveAtEnd).toBe(true);
    expect(dispatch(arrived(), { type: 'SET_SETLIST_INFO', info: null }).arriveAtEnd).toBe(true);
  });
});
