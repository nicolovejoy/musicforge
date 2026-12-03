import { describe, it, expect } from 'vitest';
import { bothSourcesFailedMessage, bucketFailedWarning, isReleaseTag, publicReleaseZipUrl, RELEASE_BUCKET_ORIGIN } from './releaseDownloadLogic';

describe('isReleaseTag', () => {
  it.each(['bundle-1', 'bundle-12', 'bundle-999999'])('accepts %s', (tag) => {
    expect(isReleaseTag(tag)).toBe(true);
  });

  it.each([
    '', 'bundle-', 'bundle-0', 'bundle-01', 'bundle-1234567', 'Bundle-1', 'bundle-1 ', ' bundle-1',
    'bundle-1/../x', 'bundle-1?x=1', 'bundle-1#x', 'bundle-1.musicforge.zip', 'bundle-١',
  ])('refuses %j', (tag) => {
    expect(isReleaseTag(tag)).toBe(false);
  });
});

describe('publicReleaseZipUrl', () => {
  it('is the tag-named zip at the root of the public bucket', () => {
    expect(RELEASE_BUCKET_ORIGIN).toBe('https://musicforge-bundles.s3.amazonaws.com');
    expect(publicReleaseZipUrl('bundle-12')).toBe('https://musicforge-bundles.s3.amazonaws.com/bundle-12.musicforge.zip');
  });

  it('throws for a tag that is not bundle-n, without echoing it', () => {
    expect(() => publicReleaseZipUrl('bundle-1/../x')).toThrow('Not a library release tag');
    expect(() => publicReleaseZipUrl('bundle-1/../x')).not.toThrow(/\.\./);
  });
});

describe('bucketFailedWarning', () => {
  it('names the bucket reason after a fixed prefix', () => {
    expect(bucketFailedWarning(new Error('Release zip download refused: 403')))
      .toBe('Release zip: public bucket failed, trying the signed route: Release zip download refused: 403');
  });

  it('takes a thrown non-Error as text', () => {
    expect(bucketFailedWarning('offline'))
      .toBe('Release zip: public bucket failed, trying the signed route: offline');
  });
});

describe('bothSourcesFailedMessage', () => {
  it('names both reasons, bucket first', () => {
    expect(bothSourcesFailedMessage(new Error('Release zip download refused: 403'), new Error('Release zip URL refused: 404')))
      .toBe('Release zip download failed: bucket: Release zip download refused: 403; signed route: Release zip URL refused: 404');
  });

  it('takes a thrown non-Error as text', () => {
    expect(bothSourcesFailedMessage('offline', new TypeError('Failed to fetch')))
      .toBe('Release zip download failed: bucket: offline; signed route: Failed to fetch');
  });
});
