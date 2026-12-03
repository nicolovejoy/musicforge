// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/storage/scoreMirror', () => ({ createScoreMirror: vi.fn(() => ({ fake: true })) }));

import { SwitchedMirrorProvider, UserMirrorProvider, useScoreMirror } from './MirrorContext';
import { RenderSwitchContext } from './RenderSwitchContext';
import { createScoreMirror } from '@/storage/scoreMirror';

describe('UserMirrorProvider', () => {
  it('yields null when disabled and creates no database', () => {
    const wrapper = ({ children }: { children: ReactNode }) => <UserMirrorProvider enabled={false}>{children}</UserMirrorProvider>;
    const { result } = renderHook(() => useScoreMirror(), { wrapper });
    expect(result.current).toBeNull();
    expect(createScoreMirror).not.toHaveBeenCalled();
  });
  it('yields a mirror per uid when enabled', () => {
    const wrapper = ({ children }: { children: ReactNode }) => <UserMirrorProvider enabled>{children}</UserMirrorProvider>;
    const { result } = renderHook(() => useScoreMirror(), { wrapper });
    expect(result.current).not.toBeNull();
    expect(createScoreMirror).toHaveBeenCalledWith('musicforge-mirror-u1');
  });
});

describe('SwitchedMirrorProvider', () => {
  beforeEach(() => { vi.mocked(createScoreMirror).mockClear(); });
  it('has no mirror while the render switch is off', () => {
    const wrapper = ({ children }: { children: ReactNode }) => <SwitchedMirrorProvider>{children}</SwitchedMirrorProvider>;
    const { result } = renderHook(() => useScoreMirror(), { wrapper });
    expect(result.current).toBeNull();
    expect(createScoreMirror).not.toHaveBeenCalled();
  });
  it('brings the mirror up when the render switch is on', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RenderSwitchContext.Provider value><SwitchedMirrorProvider>{children}</SwitchedMirrorProvider></RenderSwitchContext.Provider>
    );
    const { result } = renderHook(() => useScoreMirror(), { wrapper });
    expect(result.current).not.toBeNull();
    expect(createScoreMirror).toHaveBeenCalledWith('musicforge-mirror-u1');
  });
});
