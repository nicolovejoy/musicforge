import { describe, it, expect } from 'vitest';
import { getCapabilities, isUserOwned, isTransposable, isEditable, hasParams, HOLDING_KINDS, capabilitiesOf, holdingKind, holdingKindOfView } from './songFormat';

describe('getCapabilities', () => {
  it('falls back to standard for an unknown or missing format', () => {
    expect(getCapabilities(undefined)).toEqual(getCapabilities('standard'));
    expect(getCapabilities('bogus')).toEqual(getCapabilities('standard'));
  });

  it('returns the documented capabilities per format', () => {
    expect(getCapabilities('standard')).toEqual({ transposable: true, hasParams: true, editable: false, userOwned: false });
    expect(getCapabilities('custom')).toEqual({ transposable: true, hasParams: true, editable: false, userOwned: true });
    expect(getCapabilities('barstock')).toEqual({ transposable: true, hasParams: false, editable: true, userOwned: true });
    expect(getCapabilities('pdf-upload')).toEqual({ transposable: false, hasParams: false, editable: false, userOwned: true });
  });

  it('gives a Drive-held lilypond chart its own entry, not the standard fallback', () => {
    expect(getCapabilities('lilypond')).toEqual({ transposable: true, hasParams: false, editable: false, userOwned: true });
  });
});

describe('isUserOwned / isTransposable / hasParams', () => {
  it('read straight through to the format capabilities', () => {
    expect(isUserOwned('barstock')).toBe(true);
    expect(isUserOwned('standard')).toBe(false);
    expect(isTransposable('pdf-upload')).toBe(false);
    expect(hasParams('custom')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// isEditable (#267: derived override)
// ---------------------------------------------------------------------------

describe('isEditable', () => {
  it('matches the format capability when derived is omitted', () => {
    expect(isEditable('barstock')).toBe(true);
    expect(isEditable('standard')).toBe(false);
  });

  it('matches the format capability when derived is explicitly false', () => {
    expect(isEditable('barstock', false)).toBe(true);
  });

  it('is never editable when derived is true, regardless of format', () => {
    expect(isEditable('barstock', true)).toBe(false);
    expect(isEditable('custom', true)).toBe(false);
    expect(isEditable(undefined, true)).toBe(false);
  });
});

describe('holding capabilities: one table for what each kind of holding can do', () => {
  it('the whole table, as the code behaves at ca999d38 (plus Spin for Drive BarStock, an uploaded PDF in a setlist, #708, Groove Sync on every kind, #683, and delete, #718)', () => {
    const table = Object.fromEntries(HOLDING_KINDS.map((k) => [k, capabilitiesOf(k)]));
    expect(table).toEqual({
      'hosted:lilypond': { opensWith: 'generate', opensFromSetlist: true, spin: true, prefetch: true, grooveSyncShare: true, addToSetlistFromViewer: true, bundleBytes: false, whatsNew: true, telemetry: true, transposable: true, deletes: false },
      'hosted:barstock': { opensWith: 'barstock-viewer', opensFromSetlist: true, spin: true, prefetch: false, grooveSyncShare: true, addToSetlistFromViewer: true, bundleBytes: false, whatsNew: true, telemetry: true, transposable: true, deletes: 'catalog' },
      'drive:lilypond': { opensWith: 'render-route', opensFromSetlist: true, spin: true, prefetch: false, grooveSyncShare: true, addToSetlistFromViewer: true, bundleBytes: true, whatsNew: false, telemetry: false, transposable: true, deletes: 'drive' },
      'drive:barstock': { opensWith: 'barstock-viewer', opensFromSetlist: true, spin: true, prefetch: false, grooveSyncShare: true, addToSetlistFromViewer: true, bundleBytes: true, whatsNew: false, telemetry: false, transposable: true, deletes: 'drive' },
      'drive:pdf': { opensWith: 'drive-blob', opensFromSetlist: true, spin: true, prefetch: false, grooveSyncShare: true, addToSetlistFromViewer: true, bundleBytes: true, whatsNew: false, telemetry: false, transposable: false, deletes: 'drive' },
    });
  });
  it('every Drive kind deletes to Drive Trash; hosted BarStock unpublishes; hosted LilyPond never deletes (#718)', () => {
    for (const kind of HOLDING_KINDS.filter((k) => k.startsWith('drive:'))) {
      expect([kind, capabilitiesOf(kind).deletes]).toEqual([kind, 'drive']);
    }
    expect(capabilitiesOf('hosted:barstock').deletes).toBe('catalog');
    expect(capabilitiesOf('hosted:lilypond').deletes).toBe(false);
  });
  it('store-level facts hold for every Drive kind, so a caller that knows only "it is Drive-held" can ask any of them', () => {
    for (const kind of HOLDING_KINDS.filter((k) => k.startsWith('drive:'))) {
      const c = capabilitiesOf(kind);
      expect([kind, c.whatsNew, c.telemetry, c.bundleBytes]).toEqual([kind, false, false, true]);
    }
    for (const kind of HOLDING_KINDS.filter((k) => k.startsWith('hosted:'))) {
      const c = capabilitiesOf(kind);
      expect([kind, c.whatsNew, c.telemetry, c.bundleBytes]).toEqual([kind, true, true, false]);
    }
  });
  it('holdingKind joins store and form; a PDF is always Drive-held (we host none)', () => {
    expect(holdingKind({ store: 'hosted', form: 'lilypond' })).toBe('hosted:lilypond');
    expect(holdingKind({ store: 'drive', form: 'barstock' })).toBe('drive:barstock');
    expect(holdingKind({ store: 'drive', form: 'pdf' })).toBe('drive:pdf');
    expect(holdingKind({ store: 'hosted', form: 'pdf' })).toBe('drive:pdf');
  });
  it('holdingKindOfView reads what a viewer knows about its chart', () => {
    expect(holdingKindOfView({})).toBe('hosted:lilypond');
    expect(holdingKindOfView({ songID: 'id-1' })).toBe('hosted:lilypond');
    expect(holdingKindOfView({ uploaded: true })).toBe('drive:pdf');
    expect(holdingKindOfView({ driveLilypond: true })).toBe('drive:lilypond');
    expect(holdingKindOfView({ barstock: true })).toBe('hosted:barstock');
    expect(holdingKindOfView({ barstock: true, songID: 'id-1' })).toBe('hosted:barstock');
    expect(holdingKindOfView({ barstock: true, songID: 'drv:f1' })).toBe('drive:barstock');
    expect(holdingKindOfView({ songID: 'drv:f1' })).toBe('drive:lilypond');
  });
});
