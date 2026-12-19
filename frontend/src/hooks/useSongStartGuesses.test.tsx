// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { titledPage } from '@/test/pageTextFakes';
import { useSongStartGuesses } from './useSongStartGuesses';

const PAGES = [titledPage('Autumn Leaves'), titledPage('Wave')];
const source = () => ({ numPages: PAGES.length, pageText: vi.fn(async (n: number) => PAGES[n - 1]) });

describe('useSongStartGuesses', () => {
  it('is reading until the guesses are handed over', async () => {
    const onGuesses = vi.fn();
    const { result } = renderHook(() => useSongStartGuesses(source(), true, onGuesses));
    expect(result.current).toBe(true);
    await waitFor(() => expect(result.current).toBe(false));
    expect(onGuesses).toHaveBeenCalledWith({
      starts: [{ page: 1, title: 'Autumn Leaves' }, { page: 2, title: 'Wave' }],
      from: 'pageText',
    });
  });

  it('stops reading when the callback throws', async () => {
    const onGuesses = vi.fn(() => { throw new Error('fill failed'); });
    const doc = source();
    const { result } = renderHook(() => useSongStartGuesses(doc, true, onGuesses));
    await waitFor(() => expect(onGuesses).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('stops reading when the document is not what it says', async () => {
    // numPages that throws when read: the read itself fails before any page.
    const doc = { get numPages(): number { throw new Error('gone'); }, pageText: vi.fn() };
    const { result } = renderHook(() => useSongStartGuesses(doc, true, vi.fn()));
    await waitFor(() => expect(result.current).toBe(false));
  });
});
