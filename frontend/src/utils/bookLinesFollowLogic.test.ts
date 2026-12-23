import { describe, it, expect } from 'vitest';
import type { CollectionEntry } from '@/storage/driveTypes';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { followBookLines, pairEntriesByTitle, setlistsToFollow } from './bookLinesFollowLogic';

const oldEntries: CollectionEntry[] = [
  { id: 'e1', title: 'All of Me', first: 2, last: 3 },
  { id: 'e2', title: 'Autumn Leaves', first: 4, last: 4 },
  { id: 'e3', title: 'Wave', first: 7, last: 12, chartId: 'nico/wave-old' },
];
const newEntries: CollectionEntry[] = [
  { id: 'e1', title: 'Wave', first: 3, last: 8, chartId: 'nico/wave' },
  { id: 'e2', title: 'All of Me', first: 9, last: 10 },
];

const wave: SetlistItem = {
  id: 'i1', songTitle: 'Wave', songID: 'drv:old#p7-12.e3', chartId: 'nico/wave-old', pdfSha256: 'h',
  pdfKey: 'eb', pdfPages: '7-12', position: 1, notes: 'vamp',
  rendition: { title: 'Wave', concertKey: 'Eb', octaveOffset: -1 },
};
const allOfMe: SetlistItem = {
  id: 'i0', songTitle: 'All of Me', songID: 'drv:old#p2-3.e1', chartId: 'nico/all-of-me', pdfPages: '2-3',
  position: 0, notes: null,
};

describe('pairEntriesByTitle', () => {
  it('pairs each old song with the new song of the same title', () => {
    const pairs = pairEntriesByTitle(oldEntries, newEntries);
    expect(pairs.get('e1')?.id).toBe('e2');
    expect(pairs.get('e3')?.id).toBe('e1');
    expect(pairs.has('e2')).toBe(false);
  });

  it('titles that differ only by case or outer spaces match', () => {
    const pairs = pairEntriesByTitle(
      [{ id: 'a', title: '  ALL OF ME ', first: 1, last: 1 }],
      [{ id: 'b', title: 'all of me', first: 5, last: 5 }],
    );
    expect(pairs.get('a')?.id).toBe('b');
  });

  it('an empty title never matches', () => {
    const pairs = pairEntriesByTitle([{ id: 'a', title: ' ', first: 1, last: 1 }], [{ id: 'b', title: '', first: 2, last: 2 }]);
    expect(pairs.size).toBe(0);
  });

  it('a title twice on each side pairs by page order, not array order', () => {
    const pairs = pairEntriesByTitle(
      [
        { id: 'o2', title: 'Blues', first: 9, last: 9 },
        { id: 'o1', title: 'Blues', first: 3, last: 3 },
      ],
      [
        { id: 'n2', title: 'Blues', first: 20, last: 21 },
        { id: 'n1', title: 'Blues', first: 4, last: 4 },
      ],
    );
    expect(pairs.get('o1')?.id).toBe('n1');
    expect(pairs.get('o2')?.id).toBe('n2');
  });

  it('a page tie is broken by last page, then by entry id as a number', () => {
    const pairs = pairEntriesByTitle(
      [
        { id: 'e10', title: 'Blues', first: 3, last: 3 },
        { id: 'e9', title: 'Blues', first: 3, last: 3 },
        { id: 'e1', title: 'Blues', first: 3, last: 4 },
      ],
      [
        { id: 'n3', title: 'Blues', first: 30, last: 30 },
        { id: 'n1', title: 'Blues', first: 10, last: 10 },
        { id: 'n2', title: 'Blues', first: 20, last: 20 },
      ],
    );
    expect(pairs.get('e9')?.id).toBe('n1');
    expect(pairs.get('e10')?.id).toBe('n2');
    expect(pairs.get('e1')?.id).toBe('n3');
  });

  it('a title twice in the old PDF and once in the new pairs only the first', () => {
    const pairs = pairEntriesByTitle(
      [
        { id: 'o2', title: 'Blues', first: 9, last: 9 },
        { id: 'o1', title: 'Blues', first: 3, last: 3 },
      ],
      [{ id: 'n1', title: 'Blues', first: 4, last: 4 }],
    );
    expect(pairs.get('o1')?.id).toBe('n1');
    expect(pairs.has('o2')).toBe(false);
  });
});

describe('followBookLines', () => {
  const follow = followBookLines('old', oldEntries, 'new', newEntries);

  it('points a line at the new song of the same title, and changes nothing the person set', () => {
    const next = followBookLines('old', oldEntries, 'new', newEntries, 'h2')([allOfMe, wave])!;
    expect(next[1]).toEqual({
      ...wave, songID: 'drv:new#p3-8.e1', pdfPages: '3-8', songTitle: 'Wave', chartId: 'nico/wave', pdfSha256: 'h2',
    });
    expect(next[1].rendition).toBe(wave.rendition);
    expect(next[1].notes).toBe('vamp');
    expect(next[1].position).toBe(1);
    expect(next[1].id).toBe('i1');
  });

  it('takes the new song\'s title as written', () => {
    const next = followBookLines(
      'old', [{ id: 'e1', title: 'all of me', first: 2, last: 3 }],
      'new', [{ id: 'e5', title: 'All Of Me ', first: 1, last: 2 }],
    )([{ ...allOfMe, songTitle: 'all of me' }])!;
    expect(next[0].songTitle).toBe('All Of Me ');
    expect(next[0].songID).toBe('drv:new#p1-2.e5');
  });

  it('deletes the chart id when the new song has none', () => {
    const next = follow([allOfMe])!;
    const expected: SetlistItem = { ...allOfMe, songID: 'drv:new#p9-10.e2', pdfPages: '9-10' };
    delete expected.chartId;
    expect(next[0]).toEqual(expected);
    expect('chartId' in next[0]).toBe(false);
  });

  it('a line on a title the new PDF lacks stays the same object', () => {
    const leaves: SetlistItem = { id: 'i2', songTitle: 'Autumn Leaves', songID: 'drv:old#p4-4.e2', position: 2, notes: null };
    const next = follow([leaves, wave])!;
    expect(next[0]).toBe(leaves);
    expect(next[1].songID).toBe('drv:new#p3-8.e1');
  });

  it('the second line of a title twice in the old PDF and once in the new stays the same object', () => {
    const old = [
      { id: 'o1', title: 'Blues', first: 3, last: 3 },
      { id: 'o2', title: 'Blues', first: 9, last: 9 },
    ];
    const first: SetlistItem = { id: 'a', songTitle: 'Blues', songID: 'drv:old#p3-3.o1', position: 0, notes: null };
    const second: SetlistItem = { id: 'b', songTitle: 'Blues', songID: 'drv:old#p9-9.o2', position: 1, notes: null };
    const next = followBookLines('old', old, 'new', [{ id: 'n1', title: 'Blues', first: 4, last: 4 }])([first, second])!;
    expect(next[0].songID).toBe('drv:new#p4-4.n1');
    expect(next[1]).toBe(second);
  });

  it('a plain-form line from before 2026-12-07 is found by its pages and follows', () => {
    const plain: SetlistItem = { ...wave, songID: 'drv:old#p7-12' };
    expect(follow([plain])![0].songID).toBe('drv:new#p3-8.e1');
  });

  it('a line on another file and a line that opens a whole PDF are untouched', () => {
    const elsewhere: SetlistItem = { ...wave, songID: 'drv:other#p7-12.e3' };
    const whole: SetlistItem = { ...wave, songID: 'drv:old' };
    expect(follow([elsewhere, whole])).toBeNull();
  });

  it('a file whose id only starts like the old one, or is cut short of it, and a title-form line are untouched', () => {
    const longer: SetlistItem = { ...wave, songID: 'drv:old2#p7-12.e3' };
    const shorter: SetlistItem = { ...wave, songID: 'drv:ol#p7-12.e3' };
    const byTitle: SetlistItem = { ...wave, songID: 'drv:old#Wave' };
    expect(follow([longer, shorter, byTitle])).toBeNull();
  });

  it('leaves the line it was given as it was', () => {
    const before = structuredClone(wave);
    followBookLines('old', oldEntries, 'new', newEntries)([wave]);
    followBookLines('old', oldEntries, 'new', newEntries, 'h2')([wave]);
    expect(wave).toEqual(before);
  });

  it('answers null when no line changes', () => {
    expect(follow([])).toBeNull();
    expect(follow([{ id: 'x', songTitle: 'Autumn Leaves', songID: 'drv:old#p4-4.e2', position: 0, notes: null }])).toBeNull();
  });

  describe('the line\'s file hash', () => {
    const leaves: SetlistItem = {
      id: 'i2', songTitle: 'Autumn Leaves', songID: 'drv:old#p4-4.e2', pdfSha256: 'h', pdfKey: 'g', position: 2, notes: null,
    };

    it('a followed line carries the new PDF\'s hash in place of the old one, and its own key', () => {
      const next = followBookLines('old', oldEntries, 'new', newEntries, 'h2')([wave])!;
      expect(next[0].pdfSha256).toBe('h2');
      expect(next[0].pdfKey).toBe('eb');
    });

    it('a followed line that had no hash takes the new PDF\'s', () => {
      const next = followBookLines('old', oldEntries, 'new', newEntries, 'h2')([allOfMe])!;
      expect(next[0].pdfSha256).toBe('h2');
    });

    it('with no new hash, a followed line has no hash at all, and keeps its own key', () => {
      for (const none of [undefined, null]) {
        const next = followBookLines('old', oldEntries, 'new', newEntries, none)([wave])!;
        expect('pdfSha256' in next[0]).toBe(false);
        expect(next[0].pdfKey).toBe('eb');
      }
    });

    it('a line that is not followed keeps its old hash and is the same object', () => {
      const next = followBookLines('old', oldEntries, 'new', newEntries, 'h2')([leaves, wave])!;
      expect(next[0]).toBe(leaves);
      expect(next[0].pdfSha256).toBe('h');
    });
  });
});

describe('setlistsToFollow', () => {
  const setlist = (id: string, ownerId: string, items: SetlistItem[]) =>
    ({ id, ownerId, items }) as Pick<Setlist, 'id' | 'ownerId' | 'items'>;
  const leaves: SetlistItem = { id: 'i2', songTitle: 'Autumn Leaves', songID: 'drv:old#p4-4.e2', position: 0, notes: null };

  it('lists only the caller\'s own setlists in which a line changes', () => {
    const lists = [
      setlist('mine', 'u1', [wave]),
      setlist('theirs', 'u2', [wave]),
      setlist('mine-untouched', 'u1', [leaves]),
      setlist('mine-too', 'u1', [leaves, allOfMe]),
    ];
    expect(setlistsToFollow(lists, 'u1', 'old', oldEntries, 'new', newEntries)).toEqual(['mine', 'mine-too']);
    expect(setlistsToFollow(lists, 'u1', 'old', oldEntries, 'new', newEntries, 'h2')).toEqual(['mine', 'mine-too']);
  });

  it('no uid, no setlists', () => {
    const lists = [setlist('mine', 'u1', [wave])];
    expect(setlistsToFollow(lists, null, 'old', oldEntries, 'new', newEntries)).toEqual([]);
    expect(setlistsToFollow(lists, undefined, 'old', oldEntries, 'new', newEntries)).toEqual([]);
  });
});
