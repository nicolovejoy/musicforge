/**
 * The dev emulator seed (`scripts/seed-emulator.mjs`) writes the docs in
 * `scripts/emulator-catalog-seed.json`. This pins that the file holds what the
 * Firestore catalog source needs: public BarStock rows the mapper accepts, and a
 * meta doc a client uses. The seed script itself runs only under
 * `npm run dev:emulator`.
 */
import { describe, expect, it } from 'vitest';
import seed from '../../scripts/emulator-catalog-seed.json';
import { snapshotToCatalogRows } from './catalogRowLogic';
import { catalogMetaFromDoc, metaVerdict } from './catalogMetaLogic';
import { isBarstockSong } from '@/types/catalog';

describe('emulator catalog seed', () => {
  it('holds three public BarStock rows, in route order', () => {
    const docs = Object.values(seed.publishedSongs);
    const rows = snapshotToCatalogRows(docs);
    expect(rows.map((r) => r.title)).toEqual([
      'Paged Long Song',
      'Paged Lyrics Song',
      'Paged Short Song',
    ]);
    for (const row of rows) {
      expect(isBarstockSong(row)).toBe(true);
      expect(row.default_key).toBe('c');
    }
    for (const doc of docs) {
      expect(doc.audiences).toEqual(['public']);
    }
  });

  it('holds a meta doc a client uses', () => {
    const meta = catalogMetaFromDoc(seed.catalogMeta.current);
    expect(meta.providers).not.toBeNull();
    expect(meta.registry).not.toBeNull();
    expect(metaVerdict({ exists: true, fromCache: false, meta })).toBe('use');
  });

  it('carries no timestamps (the seed adds them)', () => {
    for (const doc of Object.values(seed.publishedSongs)) {
      expect(doc).not.toHaveProperty('updatedAt');
    }
    expect(seed.catalogMeta.current).not.toHaveProperty('syncedAt');
  });
});
