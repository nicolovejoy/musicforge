// @vitest-environment happy-dom
//
// The catalog search does not ride a route change (ruled 2026-12-26). It was
// opened on one page and stayed open when the browser's Back or Forward moved
// to another, where its rows offered that page's actions.
import type { ReactNode } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { useSearchOpening } from './useSearchOpening';

afterEach(cleanup);

function renderOpening(entries: string[], index = entries.length - 1) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={entries} initialIndex={index}>{children}</MemoryRouter>
  );
  return renderHook(() => ({ search: useSearchOpening(), navigate: useNavigate() }), { wrapper });
}

describe('useSearchOpening and the route', () => {
  it('closes when Back moves to another page, and stays closed on the way Forward again', () => {
    const { result } = renderOpening(['/songforge', '/']);
    act(() => result.current.search.openSearch('spring'));
    expect(result.current.search.open).toBe(true);

    act(() => { void result.current.navigate(-1); });
    expect(result.current.search).toMatchObject({ open: false, initialQuery: '' });

    act(() => { void result.current.navigate(1); });
    expect(result.current.search).toMatchObject({ open: false, initialQuery: '' });
  });

  it('closes on a push to another page', () => {
    const { result } = renderOpening(['/']);
    act(() => result.current.search.openSearch());
    act(() => { void result.current.navigate('/history'); });
    expect(result.current.search.open).toBe(false);
  });

  it('opens again on the page it arrived at', () => {
    const { result } = renderOpening(['/']);
    act(() => result.current.search.openSearch());
    act(() => { void result.current.navigate('/setlist/abc'); });
    act(() => result.current.search.openSearch('spring'));
    expect(result.current.search).toMatchObject({ open: true, initialQuery: 'spring' });
  });

  it('stays open when only the query string of the address changes', () => {
    const { result } = renderOpening(['/?drive=connected']);
    act(() => result.current.search.openSearch('spring'));
    act(() => { void result.current.navigate('/', { replace: true }); });
    expect(result.current.search).toMatchObject({ open: true, initialQuery: 'spring' });
  });
});
