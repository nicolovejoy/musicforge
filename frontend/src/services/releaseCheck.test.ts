// The release check's thin service (Task 3.1, tests added in Task 3.2): the
// fetch result mapping, with fetch stubbed. It stores nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { checkLatestRelease } from './releaseCheck';

const RELEASE_JSON = {
  tag_name: 'bundle-12',
  published_at: '2026-11-05T00:00:00Z',
  assets: [{ name: 'eric.musicforge.zip', browser_download_url: 'https://example.test/eric.musicforge.zip', size: 1234 }],
};

function respond(status: number, body: unknown = {}) {
  return vi.fn(async () => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response);
}

const storage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('checkLatestRelease', () => {
  it('parses the latest release', async () => {
    vi.stubGlobal('fetch', respond(200, RELEASE_JSON));
    expect(await checkLatestRelease()).toMatchObject({ tag: 'bundle-12', ordinal: 12, zipBytes: 1234 });
  });

  it('a 404 (no release yet) is null', async () => {
    vi.stubGlobal('fetch', respond(404));
    expect(await checkLatestRelease()).toBeNull();
  });

  it('any other non-ok answer throws', async () => {
    vi.stubGlobal('fetch', respond(403));
    await expect(checkLatestRelease()).rejects.toThrow(/403/);
  });

  // The stored check went with the on-load offer: every check asks GitHub, and
  // nothing is read from or written to the device.
  it('asks GitHub on every call and touches no storage', async () => {
    const fetchStub = respond(200, RELEASE_JSON);
    vi.stubGlobal('fetch', fetchStub);
    await checkLatestRelease();
    await checkLatestRelease();
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
