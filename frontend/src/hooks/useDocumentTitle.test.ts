// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useDocumentTitle } from './useDocumentTitle';

describe('useDocumentTitle', () => {
  afterEach(() => {
    document.title = 'MusicForge';
  });

  it('sets document.title on mount', () => {
    renderHook(() => useDocumentTitle('Autumn Leaves'));
    expect(document.title).toBe('Autumn Leaves');
  });

  it('sanitizes reserved characters', () => {
    renderHook(() => useDocumentTitle('Always (3/4)'));
    expect(document.title).toBe('Always (3-4)');
  });

  it('preserves a leading apostrophe and accents', () => {
    renderHook(() => useDocumentTitle("'Deed I Do"));
    expect(document.title).toBe("'Deed I Do");
    document.title = 'MusicForge';

    renderHook(() => useDocumentTitle('Água de Beber'));
    expect(document.title).toBe('Água de Beber');
  });

  it('restores the previous title on unmount', () => {
    document.title = 'MusicForge';
    const { unmount } = renderHook(() => useDocumentTitle('Sunny'));
    expect(document.title).toBe('Sunny');
    unmount();
    expect(document.title).toBe('MusicForge');
  });

  it('updates when the title prop changes, still restoring the original on unmount', () => {
    document.title = 'MusicForge';
    const { rerender, unmount } = renderHook(
      ({ title }: { title: string }) => useDocumentTitle(title),
      { initialProps: { title: 'Sunny' } },
    );
    expect(document.title).toBe('Sunny');

    rerender({ title: 'Stardust' });
    expect(document.title).toBe('Stardust');

    unmount();
    expect(document.title).toBe('MusicForge');
  });

  it('leaves document.title untouched when given an empty/undefined title', () => {
    document.title = 'MusicForge';
    const { unmount } = renderHook(() => useDocumentTitle(undefined));
    expect(document.title).toBe('MusicForge');
    unmount();
    expect(document.title).toBe('MusicForge');
  });
});
