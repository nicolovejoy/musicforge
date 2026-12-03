import { describe, expect, it } from 'vitest';
import { parseLatestRelease, offerStands, updateOffer, type LatestRelease } from './releaseCheckLogic';

const asset = { name: 'eric.musicforge.zip', browser_download_url: 'https://github.com/x/y/releases/download/bundle-12/eric.musicforge.zip', size: 1234 };
const release = (over: Record<string, unknown> = {}) => ({ tag_name: 'bundle-12', published_at: '2026-11-05T10:00:00Z', assets: [{ name: 'notes.txt', browser_download_url: 'u', size: 1 }, asset], ...over });
const latest = (ordinal: number): LatestRelease => ({ tag: `bundle-${ordinal}`, ordinal, publishedAt: 'p', zipUrl: 'z', zipBytes: 1 });

describe('parseLatestRelease', () => {
  it('parses a release with a bundle asset', () => {
    expect(parseLatestRelease(release())).toEqual({ tag: 'bundle-12', ordinal: 12, publishedAt: '2026-11-05T10:00:00Z', zipUrl: asset.browser_download_url, zipBytes: 1234 });
  });
  it('null when no bundle asset', () => {
    expect(parseLatestRelease(release({ assets: [{ name: 'a.zip', browser_download_url: 'u', size: 1 }] }))).toBeNull();
    expect(parseLatestRelease(release({ assets: undefined }))).toBeNull();
  });
  it('null when the tag is not bundle-<int>', () => {
    expect(parseLatestRelease(release({ tag_name: 'v12' }))).toBeNull();
    expect(parseLatestRelease(release({ tag_name: 'bundle-1x' }))).toBeNull();
  });
  it('null for junk', () => {
    expect(parseLatestRelease(null)).toBeNull();
    expect(parseLatestRelease('x')).toBeNull();
    expect(parseLatestRelease(release({ published_at: 5 }))).toBeNull();
  });
});

describe('offerStands', () => {
  it('stands while the profile holds nothing or an older release', () => {
    expect(offerStands(latest(4), null, false)).toBe(true);
    expect(offerStands(latest(4), { ordinal: 3 }, false)).toBe(true);
  });
  it('goes once the profile holds that release or a newer one', () => {
    expect(offerStands(latest(4), { ordinal: 4 }, false)).toBe(false);
    expect(offerStands(latest(4), { ordinal: 5 }, false)).toBe(false);
  });
  it('stays through an import started on it, so its outcome can be read', () => {
    expect(offerStands(latest(4), { ordinal: 4 }, true)).toBe(true);
  });
});

describe('updateOffer', () => {
  it('none when there is no release', () => expect(updateOffer(null, null)).toEqual({ kind: 'none' }));
  it('offer first when nothing imported', () => expect(updateOffer(latest(3), null)).toEqual({ kind: 'first', release: latest(3) }));
  it('offer update when the ordinal is higher', () => expect(updateOffer(latest(4), { ordinal: 3 })).toEqual({ kind: 'update', release: latest(4) }));
  it('none when equal or lower', () => {
    expect(updateOffer(latest(3), { ordinal: 3 })).toEqual({ kind: 'none' });
    expect(updateOffer(latest(2), { ordinal: 3 })).toEqual({ kind: 'none' });
  });
});
