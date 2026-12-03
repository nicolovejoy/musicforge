import { describe, it, expect } from 'vitest';
import { CATALOG_ADDRESS } from '@/utils/catalogAddress';
import { HOME_RETURN, HOME_TAB_STATE, homeTabFrom, catalogInViewFrom, catalogListReturn, homeMountKey, withCatalogInView } from './homeAddressLogic';

describe('the catalog address (#1019 Phase 4)', () => {
  it('reads catalogInView only from an object that says true', () => {
    for (const state of [null, undefined, 'x', 1, {}, { catalogInView: false }, { catalogInView: 'yes' }]) {
      expect(catalogInViewFrom(state)).toBe(false);
    }
    expect(catalogInViewFrom({ catalogInView: true, other: 1 })).toBe(true);
  });
  it('lands with what the location carried, plus catalogInView', () => {
    expect(withCatalogInView({ from: 'setlist' })).toEqual({ from: 'setlist', catalogInView: true });
    expect(withCatalogInView(null)).toEqual({ catalogInView: true });
    expect(withCatalogInView('x')).toEqual({ catalogInView: true });
  });
  it('a fresh Home per arrival by the address; one Home for plain /', () => {
    expect(homeMountKey(false, 'a1')).toBe('home');
    expect(homeMountKey(false, 'b2')).toBe('home');
    expect(homeMountKey(true, 'a1')).toBe('catalog:a1');
    expect(homeMountKey(true, 'b2')).not.toBe(homeMountKey(true, 'a1'));
  });
  it('a row tapped with nothing typed closes to the catalog; with something typed, to the box', () => {
    expect(catalogListReturn('')).toEqual({ from: 'search', returnPath: CATALOG_ADDRESS });
    expect(catalogListReturn('   ')).toEqual({ from: 'search', returnPath: CATALOG_ADDRESS });
    expect(catalogListReturn('lush')).toEqual(HOME_RETURN);
    expect(HOME_RETURN).toEqual({ from: 'search', returnPath: '/' });
  });
  it('reads homeTab only from an object that says true', () => {
    for (const state of [null, undefined, 'x', {}, { homeTab: 1 }, { catalogInView: true }]) {
      expect(homeTabFrom(state)).toBe(false);
    }
    expect(homeTabFrom(HOME_TAB_STATE)).toBe(true);
  });
});
