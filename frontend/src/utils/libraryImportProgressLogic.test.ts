import { describe, expect, it } from 'vitest';
import type { ImportPhase } from './bundleImport';
import { IMPORT_PROGRESS_START, importProgressAfter, importingLines, type ImportProgressState } from './libraryImportProgressLogic';

const KEEP = 'Keep this tab open and your device awake until the import finishes.';
const READY = 'Your charts are ready to open now. Keep this tab open until saving finishes.';

const replay = (ticks: [number, number, ImportPhase][]): ImportProgressState =>
  ticks.reduce((p, [d, t, phase]) => importProgressAfter(p, d, t, phase), IMPORT_PROGRESS_START);

describe('importingLines', () => {
  it('before the first tick: Importing… with the keep-open line', () => {
    expect(importingLines(IMPORT_PROGRESS_START)).toEqual({ progress: 'Importing…', note: KEEP });
  });

  it('the device phase counts the scores copied, with the keep-open line', () => {
    expect(importingLines(replay([[0, 850, 'device']]))).toEqual({ progress: 'Copying to this device: 0 of 850', note: KEEP });
    expect(importingLines(replay([[0, 850, 'device'], [850, 850, 'device']])))
      .toEqual({ progress: 'Copying to this device: 850 of 850', note: KEEP });
  });

  it('a whole device phase: the Drive phase says the charts are ready to open now', () => {
    const p = replay([[0, 850, 'device'], [850, 850, 'device'], [12, 851, 'drive']]);
    expect(p.readyOnDevice).toBe(true);
    expect(importingLines(p)).toEqual({ progress: 'Saving to your Google Drive: 12 of 851', note: READY });
  });

  it('a device phase that ended short keeps the keep-open line through Drive', () => {
    const p = replay([[0, 850, 'device'], [50, 850, 'device'], [1, 851, 'drive']]);
    expect(p.readyOnDevice).toBe(false);
    expect(importingLines(p)).toEqual({ progress: 'Saving to your Google Drive: 1 of 851', note: KEEP });
  });

  it('no device phase (no mirror, nothing new to mirror): Drive progress with the keep-open line', () => {
    expect(importingLines(replay([[1, 2, 'drive'], [2, 2, 'drive']])))
      .toEqual({ progress: 'Saving to your Google Drive: 2 of 2', note: KEEP });
  });
});
