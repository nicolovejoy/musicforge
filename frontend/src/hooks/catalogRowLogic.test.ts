import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import contract from '../../../tests/fixtures/catalog-row-contract.json';
import { titleSortKey } from '@/storage/catalogMergeLogic';
import {
  isFirestoreTimestamp, publishedSongToSummary, pyTruthy, pythonUtcIsoformat,
  routeTitleSortKey, snapshotToCatalogRows, sortByRouteTitle,
} from './catalogRowLogic';

function revive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Object.keys(o).length === 1 && typeof o.__timestamp__ === 'string') return Timestamp.fromMillis(Date.parse(o.__timestamp__));
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, revive(x)]));
  }
  return v;
}
const doc = (d: unknown) => revive(d) as Record<string, unknown>;

describe('the shared contract (tests/fixtures/catalog-row-contract.json)', () => {
  it.each(contract.rows.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(publishedSongToSummary(doc(c.doc))).toEqual(c.row);
  });

  it('a snapshot of the fixture docs comes back mapped, in the route order', () => {
    const rows = snapshotToCatalogRows(contract.rows.map((c) => doc(c.doc)));
    expect(rows.map((r) => r.title)).toEqual([
      'All of Me', 'Bare', 'Blues for Camp', 'Explicit Nulls', 'Minor Blues', 'Monday Comes too Early', 'No Public Field',
    ]);
  });

  it('titleOrder: arrival order sorts to the route order (Hebrew first, equal keys stable)', () => {
    const got = sortByRouteTitle(contract.titleOrder.docIdOrder.map((title) => ({ title })));
    expect(got.map((r) => r.title)).toEqual(contract.titleOrder.routeOrder);
  });

  it.each(contract.updatedAtForms.map((f) => [f.timestamp, f.route] as const))('updatedAt %s gives %s', (ts, route) => {
    const row = publishedSongToSummary(doc({ title: 'T', format: 'barstock', updatedAt: { __timestamp__: ts } }));
    expect(row).toMatchObject({ updated_at: route });
  });
});

describe('routeTitleSortKey', () => {
  it('the real catalog\'s one disagreement: curly double quotes are dropped, as the route does', () => {
    expect(routeTitleSortKey('The “In” Crowd')).toBe('in crowd');
    expect(titleSortKey('The “In” Crowd')).not.toBe('in crowd');
    expect(sortByRouteTitle(['The “In” Crowd', 'In a Sentimental Mood', 'Imagination', 'Impressions'].map((title) => ({ title })))
      .map((r) => r.title)).toEqual(['Imagination', 'Impressions', 'In a Sentimental Mood', 'The “In” Crowd']);
  });
  it('strips a parenthesis only at the very start, then Python whitespace', () => {
    expect(routeTitleSortKey('(Je Suis) \tSeul ce Soir')).toBe('seul ce soir');
    expect(routeTitleSortKey(' (x) y')).toBe(' (x) y');
    expect(routeTitleSortKey('(unclosed')).toBe('(unclosed');
  });
  it('drops letters with no ASCII form and keeps their spaces', () => {
    expect(routeTitleSortKey('Søndag i Oslo')).toBe('sndag i oslo');
    expect(routeTitleSortKey('יוסף יוסף')).toBe(' ');
  });
  it('folds the apostrophe look-alikes, then strips one article', () => {
    expect(routeTitleSortKey('Ain’t She Sweet')).toBe("ain't she sweet");
    expect(routeTitleSortKey('A Day in the Life')).toBe('day in the life');
    expect(routeTitleSortKey('Anna')).toBe('anna');
  });
  it('a missing title sorts as the empty string', () => {
    expect(routeTitleSortKey(null)).toBe('');
  });
});

describe('publishedSongToSummary, beyond the fixture', () => {
  it('Python truthiness on public', () => {
    expect(publishedSongToSummary({ title: 'T', public: [] }).public).toBe(false);
    expect(publishedSongToSummary({ title: 'T', public: 'yes' }).public).toBe(true);
  });
  it('an empty chartId, chartSha256 or firstPublishedAt is omitted', () => {
    const row = publishedSongToSummary({ title: 'T', chartId: '', chartSha256: null, firstPublishedAt: '' });
    expect(row).not.toHaveProperty('chart_id');
    expect(row).not.toHaveProperty('chart_sha256');
    expect(row).not.toHaveProperty('first_published_at');
  });
  it('a null defaultKey reads as c', () => {
    expect(publishedSongToSummary({ title: 'T', defaultKey: null }).default_key).toBe('c');
  });
  it('a string updatedAt passes through; a number is stringified; nanoseconds truncate to microseconds', () => {
    expect(publishedSongToSummary({ title: 'T', format: 'barstock', updatedAt: '2026-01-01' })).toMatchObject({ updated_at: '2026-01-01' });
    expect(publishedSongToSummary({ title: 'T', format: 'barstock', updatedAt: 5 })).toMatchObject({ updated_at: '5' });
    expect(pythonUtcIsoformat(1759320000, 123456789)).toBe('2025-10-01T12:00:00.123456+00:00');
    expect(pythonUtcIsoformat(1759320000, 999)).toBe('2025-10-01T12:00:00+00:00');
  });
  it('doc-only fields never reach a row, and the doc is not changed', () => {
    const d = { title: 'T', coreFiles: ['a.ly'], s3SourceKey: 'k', draftId: 'd', audiences: ['public'], syncedFrom: 'catalog.db', updatedAt: Timestamp.fromMillis(0) };
    const before = JSON.stringify(d);
    const row = publishedSongToSummary(d) as unknown as Record<string, unknown>;
    for (const k of ['coreFiles', 's3SourceKey', 'draftId', 'audiences', 'syncedFrom', 'updatedAt', 'updated_at', 'chart_content']) expect(row).not.toHaveProperty(k);
    expect(JSON.stringify(d)).toBe(before);
  });
});

describe('helpers', () => {
  it('pyTruthy', () => {
    for (const v of [null, undefined, false, 0, '', [], {}]) expect(pyTruthy(v)).toBe(false);
    for (const v of ['x', [0], { a: 1 }, 1, true, Timestamp.fromMillis(0)]) expect(pyTruthy(v)).toBe(true);
  });
  it('isFirestoreTimestamp recognises the SDK class and nothing else', () => {
    expect(isFirestoreTimestamp(Timestamp.now())).toBe(true);
    expect(isFirestoreTimestamp({ seconds: 1, nanoseconds: 0 })).toBe(false);
    expect(isFirestoreTimestamp('2026-01-01')).toBe(false);
  });
});
