// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GrooveSyncJoinBadge } from './GrooveSyncJoinBadge';
import type { GrooveSyncSession } from '@/services/grooveSyncService';

const session = {
  groupId: 'g-eric',
  sessionId: 'eric',
  leaderId: 'eric',
  leaderName: 'Eric',
  startedAt: new Date(0),
  lastActivityAt: new Date(0),
  currentSong: null,
  participants: {},
} as unknown as GrooveSyncSession;

describe('GrooveSyncJoinBadge', () => {
  // #554: minimum 44x44 CSS px hit target on touch widths, larger type.
  it('carries the 44px minimum tap size and a bumped type size', () => {
    render(
      <GrooveSyncJoinBadge
        state={{ kind: 'single', session }}
        onFollow={vi.fn()}
        onChoose={vi.fn()}
        inViewer={false}
      />,
    );

    const button = screen.getByTestId('groove-join-badge');
    expect(button.classList.contains('min-h-[44px]')).toBe(true);
    expect(button.classList.contains('min-w-[44px]')).toBe(true);
    expect(button.classList.contains('text-base')).toBe(true);
    expect(button.classList.contains('text-sm')).toBe(false);
  });

  it('keeps its existing accessible name for a single leader', () => {
    render(
      <GrooveSyncJoinBadge
        state={{ kind: 'single', session }}
        onFollow={vi.fn()}
        onChoose={vi.fn()}
        inViewer={false}
      />,
    );

    expect(screen.getByRole('button', { name: 'Follow Eric' })).toBeTruthy();
  });

  it('keeps its existing accessible name for multiple leaders', () => {
    render(
      <GrooveSyncJoinBadge
        state={{ kind: 'multi', count: 2 }}
        onFollow={vi.fn()}
        onChoose={vi.fn()}
        inViewer={false}
      />,
    );

    expect(screen.getByRole('button', { name: 'Choose a leader' })).toBeTruthy();
  });
});
