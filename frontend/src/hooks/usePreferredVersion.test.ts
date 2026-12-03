// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { ReaderPublisherContext } from '@/contexts/ReaderPublisherContext';
import type { SongSummary } from '@/types/catalog';
import { groupSongs } from '@/utils/songVersionsLogic';

const ctx = vi.hoisted(() => ({
  profile: { preferredVersions: undefined } as { preferredVersions?: Record<string, string> } | null,
  setPreferredVersion: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: ctx.profile, setPreferredVersion: ctx.setPreferredVersion }),
}));

import { usePreferredVersion } from './usePreferredVersion';

const row = (r: Record<string, unknown>) => r as unknown as SongSummary;
const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null });
const pdfC = row({ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z' });
const piano = { transposition: 'C', clef: 'treble' } as const;
const group = groupSongs([eric, pdfC])[0];
const ericId = eric.song_id as string;

beforeEach(() => {
  ctx.profile = { preferredVersions: undefined };
  ctx.setPreferredVersion.mockClear();
});

describe('usePreferredVersion', () => {
  it('with no pins, picks by rank: the reader\'s own PDF over the catalog score', () => {
    const { result } = renderHook(() => usePreferredVersion(piano as never));
    expect(result.current.uid).toBe('u1');
    expect(result.current.pick(group)).toBe(pdfC);
    expect(result.current.rank(group)).toEqual([pdfC, eric]);
    expect(result.current.pinnedFor(group.key)).toBeNull();
  });

  it('a pin wins', () => {
    ctx.profile = { preferredVersions: { [group.key]: ericId } };
    const { result } = renderHook(() => usePreferredVersion(piano as never));
    expect(result.current.pick(group)).toBe(eric);
    expect(result.current.rank(group)[0]).toBe(eric);
    expect(result.current.pinnedFor(group.key)).toBe(ericId);
  });

  it('a pin naming a chart not in the group is ignored', () => {
    ctx.profile = { preferredVersions: { [group.key]: 'drv:gone' } };
    const { result } = renderHook(() => usePreferredVersion(piano as never));
    expect(result.current.pick(group)).toBe(pdfC);
  });

  it('setPinned writes through the profile context', async () => {
    const { result } = renderHook(() => usePreferredVersion(piano as never));
    await result.current.setPinned(group.key, ericId);
    expect(ctx.setPreferredVersion).toHaveBeenCalledWith(group.key, ericId);
  });

  it('ranks by the reader\'s publisher name: their exported score over a newer Drive copy of Eric\'s (ruling 2026-12-01)', () => {
    const ericCopy = row({ title: 'Wave', song_id: 'drv:l', format: 'lilypond', ly_file_id: 'l', chart_id: 'neonscribe/wave', default_key: 'c', owner_id: 'u1', added_at: '2026-12-01T09:00:00.000Z' });
    const mine = row({ title: 'Wave', song_id: 'drv:x', format: 'barstock', chart_content: '| C |', chart_id: 'nico/wave', default_key: 'c', owner_id: 'u1', added_at: '2026-11-01T09:00:00.000Z' });
    const wave = groupSongs([ericCopy, mine])[0];
    const wrapper = ({ children }: { children: ReactNode }) => createElement(ReaderPublisherContext.Provider, { value: 'nico' }, children);
    const known = renderHook(() => usePreferredVersion(piano as never), { wrapper });
    expect(known.result.current.publisher).toBe('nico');
    expect(known.result.current.pick(wave)).toBe(mine);
    // Not known: a score with a chart id reads as the catalog's, so the newer copy leads.
    const unknown = renderHook(() => usePreferredVersion(piano as never));
    expect(unknown.result.current.publisher).toBeNull();
    expect(unknown.result.current.pick(wave)).toBe(ericCopy);
  });

  it('pick keeps its identity across a re-render with the same profile', () => {
    const { result, rerender } = renderHook(() => usePreferredVersion(piano as never));
    const first = result.current.pick;
    rerender();
    expect(result.current.pick).toBe(first);
  });
});
