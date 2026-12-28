// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MetronomeOverlay, useMetronome } from './Metronome';

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    setMetronomeAutoStart: vi.fn(),
    setSongMetronomeSettings: vi.fn(),
    metronomePreview: undefined,
    setMetronomePreviewItem: vi.fn(() => Promise.resolve()),
  }),
}));

function Overlay(props: { previewSettings?: boolean; variant?: 'chart' | 'editor' }) {
  return <MetronomeOverlay state={useMetronome()} onClose={() => {}} {...props} />;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('MetronomeOverlay preview-on-open block', () => {
  it('shows under the Auto-Start toggle when the viewer asks for it (PDF and BarStock viewers)', () => {
    localStorage.setItem('metronome.showMore', 'true');
    render(<Overlay previewSettings />);
    expect(screen.getByText('Preview on chart open')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Preview audio' })).toBeTruthy();
    const autoStart = screen.getByText('Auto-start with song');
    const heading = screen.getByText('Preview on chart open');
    expect(
      autoStart.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('is hidden by default (Groove Sync follower: the preview never runs while following)', () => {
    render(<Overlay />);
    expect(screen.queryByText('Preview on chart open')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Preview audio' })).toBeNull();
  });

  it('is hidden in the SongForge editor, where no preview runs (editor mount passes nothing)', () => {
    render(<Overlay variant="editor" />);
    expect(screen.queryByText('Preview on chart open')).toBeNull();
  });
});
