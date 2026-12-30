// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
        onDismiss={vi.fn()}
        dismissLabel="Dismiss the offer to follow Eric"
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
        onDismiss={vi.fn()}
        dismissLabel="Dismiss the offer to follow Eric"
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
        onDismiss={vi.fn()}
        dismissLabel="Dismiss the offer to follow Eric"
      />,
    );

    expect(screen.getByRole('button', { name: 'Choose a leader' })).toBeTruthy();
  });

  // #178: the dismiss is its own 44px button beside Follow; it never follows.
  it('dismisses without following', () => {
    const onFollow = vi.fn();
    const onDismiss = vi.fn();
    render(
      <GrooveSyncJoinBadge
        state={{ kind: 'single', session }}
        onFollow={onFollow}
        onChoose={vi.fn()}
        inViewer
        onDismiss={onDismiss}
        dismissLabel="Dismiss the offer to follow Eric"
      />,
    );
    const dismiss = screen.getByRole('button', { name: 'Dismiss the offer to follow Eric' });
    expect(dismiss.classList.contains('min-h-[44px]')).toBe(true);
    expect(dismiss.classList.contains('min-w-[44px]')).toBe(true);
    fireEvent.click(dismiss);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onFollow).not.toHaveBeenCalled();
  });

  // Chrome over a chart stays translucent.
  it('keeps the capsule translucent', () => {
    render(
      <GrooveSyncJoinBadge
        state={{ kind: 'single', session }}
        onFollow={vi.fn()}
        onChoose={vi.fn()}
        inViewer
        onDismiss={vi.fn()}
        dismissLabel="Dismiss the offer to follow Eric"
      />,
    );
    expect(screen.getByTestId('groove-join-badge').parentElement?.classList.contains('bg-black/60')).toBe(true);
  });
});
