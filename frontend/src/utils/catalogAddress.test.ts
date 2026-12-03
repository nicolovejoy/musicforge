import { describe, it, expect } from 'vitest';
import { CATALOG_ADDRESS } from './catalogAddress';

describe('CATALOG_ADDRESS', () => {
  it('is /browse: the address the address old links and bookmarks still use', () => {
    expect(CATALOG_ADDRESS).toBe('/browse');
  });
});
