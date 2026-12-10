import { describe, it, expect } from 'vitest';
import { setlistTitleActions, setlistTitleActionsLayout, type SetlistTitleActionsInput } from './setlistTitleActionsLogic';

const owner: SetlistTitleActionsInput = {
  isOwner: true,
  hasSharedGroup: true,
  offlineBusy: false,
  offlineUnavailable: false,
  cacheableCount: 3,
  itemCount: 3,
  liveSetlistLoaded: true,
  holdsDriveCharts: false,
  publisherLoading: false,
  driveListed: true,
  exporting: false,
};

const ids = (input: SetlistTitleActionsInput) => setlistTitleActions(input).map((a) => a.id);
const disabled = (input: SetlistTitleActionsInput, id: string) => setlistTitleActions(input).find((a) => a.id === id)?.disabled;

describe('setlistTitleActionsLayout (#756)', () => {
  it('folds the row into ⋯ below Tailwind sm (640px), keeps it inline from sm up', () => {
    expect(setlistTitleActionsLayout(390)).toBe('menu');
    expect(setlistTitleActionsLayout(639)).toBe('menu');
    expect(setlistTitleActionsLayout(640)).toBe('inline');
    expect(setlistTitleActionsLayout(1280)).toBe('inline');
  });
});

describe('setlistTitleActions (#756)', () => {
  it('lists every action in the row order for an owner of a shared setlist', () => {
    expect(ids(owner)).toEqual(['share', 'transfer', 'offline', 'print', 'export', 'copyLink']);
  });

  it('Transfer needs a shared group', () => {
    expect(ids({ ...owner, hasSharedGroup: false })).toEqual(['share', 'offline', 'print', 'export', 'copyLink']);
  });

  it('Share, Transfer and Export stay owner-only', () => {
    expect(ids({ ...owner, isOwner: false })).toEqual(['offline', 'print', 'copyLink']);
  });

  it('Save offline is disabled while checking or caching, or with nothing to cache', () => {
    expect(disabled(owner, 'offline')).toBe(false);
    expect(disabled({ ...owner, offlineBusy: true }, 'offline')).toBe(true);
    expect(disabled({ ...owner, offlineUnavailable: true }, 'offline')).toBe(true);
    expect(disabled({ ...owner, cacheableCount: 0 }, 'offline')).toBe(true);
  });

  it('on an all-PDF setlist Save offline follows the count of PDF rows alone (offline PDFs)', () => {
    // The count now includes uploaded PDFs; the logic only reads the number it is given.
    expect(disabled({ ...owner, cacheableCount: 3 }, 'offline')).toBe(false);
    expect(disabled({ ...owner, cacheableCount: 0 }, 'offline')).toBe(true);
  });

  it('Print is disabled on an empty setlist', () => {
    expect(disabled(owner, 'print')).toBe(false);
    expect(disabled({ ...owner, itemCount: 0 }, 'print')).toBe(true);
  });

  it('Export is disabled until the Drive list lands, the live setlist loads, and a Drive-held setlist has its publisher', () => {
    expect(disabled(owner, 'export')).toBe(false);
    expect(disabled({ ...owner, driveListed: false }, 'export')).toBe(true);
    expect(disabled({ ...owner, liveSetlistLoaded: false }, 'export')).toBe(true);
    expect(disabled({ ...owner, itemCount: 0 }, 'export')).toBe(true);
    expect(disabled({ ...owner, holdsDriveCharts: true, publisherLoading: true }, 'export')).toBe(true);
    expect(disabled({ ...owner, holdsDriveCharts: false, publisherLoading: true }, 'export')).toBe(false);
  });

  it('Export is disabled while an export is running, and nothing else is (#1014)', () => {
    const running = { ...owner, exporting: true };
    expect(disabled(running, 'export')).toBe(true);
    for (const id of ['share', 'transfer', 'offline', 'print', 'copyLink']) expect(disabled(running, id)).toBe(false);
  });

  it('Share, Transfer and Copy Link are never disabled', () => {
    const none = { ...owner, driveListed: false, itemCount: 0, cacheableCount: 0, liveSetlistLoaded: false, exporting: true };
    expect(disabled(none, 'share')).toBe(false);
    expect(disabled(none, 'transfer')).toBe(false);
    expect(disabled(none, 'copyLink')).toBe(false);
  });
});
