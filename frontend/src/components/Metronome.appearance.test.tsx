// @vitest-environment jsdom
// jsdom models removal of a listener during dispatch; happy-dom snapshots listeners.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { MetronomeOverlay, useMetronome } from './Metronome';

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    setMetronomeAutoStart: vi.fn(),
    setSongMetronomeSettings: vi.fn(),
  }),
}));

function Overlay() {
  const state = useMetronome();
  return <MetronomeOverlay state={state} onClose={() => {}} />;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('MetronomeOverlay appearance', () => {
  it('keeps the Songwriter editor variant opaque and on paper', () => {
    function EditorOverlay() {
      return <MetronomeOverlay state={useMetronome()} variant="editor" onClose={() => {}} />;
    }
    render(<EditorOverlay />);
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay.getAttribute('data-ground')).toBe('paper');
    expect(overlay.firstElementChild!.classList.contains('bg-panel')).toBe(true);
    expect(overlay.firstElementChild!.classList.contains('viewer-floating-ink')).toBe(false);
    expect(overlay.firstElementChild!.classList.contains('viewer-floating-ink-light')).toBe(false);
  });

  it.each([
    ['chart', undefined, 'text-ink', 'text-accent-ink', 'text-ink-muted', 'text-accent-ink', 'text-ink', 'text-on-accent'],
    ['editor', 'editor', 'text-accent-ink', 'text-ink', 'text-accent-ink', 'text-ink-muted', 'text-on-accent', 'text-ink'],
  ] as const)(
    'recolours tempo style, Reset, song-default and +/- for the %s variant only where intended',
    (_label, variant, wantClass, notWantClass, songDefaultWant, songDefaultNotWant, plusMinusWant, plusMinusNotWant) => {
      function ThisOverlay() {
        const state = useMetronome();
        return (
          <MetronomeOverlay
            state={{ ...state, tempoStyle: 'Swing', hasUserOverride: true, catalogBpm: 90 }}
            variant={variant}
            onClose={() => {}}
          />
        );
      }
      render(<ThisOverlay />);

      const tempoStyle = screen.getByText('Swing', { selector: 'p' });
      expect(tempoStyle.classList.contains(wantClass)).toBe(true);
      expect(tempoStyle.classList.contains(notWantClass)).toBe(false);

      const reset = screen.getByRole('button', { name: 'Reset' });
      expect(reset.classList.contains(wantClass)).toBe(true);
      expect(reset.classList.contains(notWantClass)).toBe(false);

      const songDefault = screen.getByText(/song default/);
      expect(songDefault.classList.contains(songDefaultWant)).toBe(true);
      expect(songDefault.classList.contains(songDefaultNotWant)).toBe(false);

      const plusMinusButtons = screen.getAllByRole('button').filter(
        (b) => b.classList.contains('rounded-full') && b.classList.contains('bg-black/30')
      );
      expect(plusMinusButtons).toHaveLength(2);
      for (const button of plusMinusButtons) {
        expect(button.classList.contains(plusMinusWant), button.outerHTML).toBe(true);
        expect(button.classList.contains(plusMinusNotWant), button.outerHTML).toBe(false);
      }
    }
  );

    it('outlines selected choices across every pill group', () => {
    localStorage.setItem('metronome.showMore', 'true');
    render(<Overlay />);
    for (const name of ['3/4', 'Cowbell', 'Count-in 1 bars', 'Swing', 'Dramatic']) {
      const choice = screen.getByRole('button', { name });
      fireEvent.click(choice);
      expect(choice.classList.contains('outline-accent-strong'), name).toBe(true);
      expect(choice.classList.contains('font-semibold'), name).toBe(true);
    }
  });

  it('portals a translucent studio surface above viewer panels without a chart scrim and dismisses on outside pointer input', () => {
    const close = vi.fn();
    function DismissibleOverlay() {
      return <MetronomeOverlay state={useMetronome()} onClose={close} />;
    }
    render(<DismissibleOverlay />);
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay).not.toBeNull();
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay.getAttribute('data-ground')).toBe('studio');
    expect(overlay.classList.contains('z-[90]')).toBe(true);
    expect(overlay.classList.contains('bg-black/20')).toBe(false);
    expect(overlay.classList.contains('pointer-events-none')).toBe(true);
    const panel = overlay.firstElementChild!;
    expect(panel.classList.contains('bg-panel')).toBe(false);
    expect(panel.classList.contains('bg-black/60')).toBe(true);
    expect(panel.classList.contains('backdrop-blur-md')).toBe(true);
    // Light ink: the panel's own black/60 wash is dark over either chart
    // (ruled 2026-09-25 — the dark viewer-floating-ink is for the PDF's
    // black/25 chrome only).
    expect(panel.classList.contains('viewer-floating-ink-light')).toBe(true);
    expect(panel.classList.contains('viewer-floating-ink')).toBe(false);
    fireEvent.click(panel);
    expect(close).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(close).toHaveBeenCalledOnce();
  });

  it('still dismisses when an earlier outside listener rerenders the viewer during the same tap', () => {
    const close = vi.fn();
    let rerenderViewer: () => void = () => {};
    // The overflow menu's document listener is registered before the overlay's.
    const dismissMenu = () => flushSync(() => rerenderViewer());
    document.addEventListener('pointerdown', dismissMenu);
    function Viewer() {
      const [, setRender] = useState(0);
      useEffect(() => { rerenderViewer = () => setRender(n => n + 1); }, []);
      return <MetronomeOverlay state={useMetronome()} onClose={() => close()} />;
    }
    try {
      render(<Viewer />);
      fireEvent.pointerDown(document.body);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      document.removeEventListener('pointerdown', dismissMenu);
    }
  });

  it('#660 docked: an opaque full-height column on the right, no scrim, no tap-outside dismissal, its own X still closes', () => {
    const close = vi.fn();
    function DockedOverlay() {
      return <MetronomeOverlay state={useMetronome()} docked onClose={close} />;
    }
    render(<DockedOverlay />);
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay.getAttribute('data-docked')).toBe('true');
    expect(overlay.getAttribute('data-ground')).toBe('studio');
    expect(overlay.classList.contains('inset-y-0')).toBe(true);
    expect(overlay.classList.contains('right-0')).toBe(true);
    expect(overlay.classList.contains('inset-0')).toBe(false);
    expect(overlay.classList.contains('pointer-events-none')).toBe(false);
    expect(overlay.classList.contains('bg-black/20')).toBe(false);
    const panel = overlay.firstElementChild!;
    expect(panel.getAttribute('data-metronome-panel')).not.toBeNull();
    // Beside the chart, not over it: the app's normal panel surface, not the
    // translucent wash, and the metronome's existing 420px width.
    expect(panel.classList.contains('bg-panel')).toBe(true);
    expect(panel.classList.contains('h-full')).toBe(true);
    expect(panel.classList.contains('w-[420px]')).toBe(true);
    expect(panel.classList.contains('bg-black/60')).toBe(false);
    expect(panel.classList.contains('backdrop-blur-md')).toBe(false);
    expect(panel.classList.contains('viewer-floating-ink-light')).toBe(false);
    fireEvent.pointerDown(document.body);
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close metronome' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('stays inside the fullscreen viewer top layer when fullscreen is active', () => {
    const fullscreen = document.createElement('div');
    document.body.append(fullscreen);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: fullscreen });
    try {
      render(<Overlay />);
      expect(document.querySelector('[data-metronome-overlay]')!.parentElement).toBe(fullscreen);
    } finally {
      cleanup();
      Reflect.deleteProperty(document, 'fullscreenElement');
      fullscreen.remove();
    }
  });

  it('uses appearance-aware ink for captions and unselected choices on its panel', () => {
    localStorage.setItem('metronome.showMore', 'true');
    render(<Overlay />);
    for (const caption of ['Feel', 'Sound', 'Visual', 'Time Signature', 'Count-In', 'BPM']) {
      expect(screen.getByText(caption).classList.contains('text-ink-muted'), caption).toBe(true);
    }
    expect(screen.getByText('Auto-start with song').classList.contains('text-ink')).toBe(true);
    expect(screen.getByRole('button', { name: '3/4' }).classList.contains('text-ink')).toBe(true);
    expect(screen.getByRole('button', { name: 'Count-in 1 bars' }).classList.contains('text-ink')).toBe(true);
    expect(screen.getByRole('button', { name: 'Cowbell' }).classList.contains('text-ink')).toBe(true);
  });
});
