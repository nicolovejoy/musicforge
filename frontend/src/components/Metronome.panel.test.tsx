// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

function Overlay(props: { previewSettings?: boolean; docked?: boolean; variant?: 'chart' | 'editor' }) {
  return <MetronomeOverlay state={useMetronome()} onClose={() => {}} {...props} />;
}

const panel = () => document.querySelector('[data-metronome-panel]') as HTMLElement;

/** The option buttons under one caption (Feel, Sound, Visual, Count-In, Time
 *  Signature): the caption and its buttons share a parent. */
function optionsUnder(caption: string): HTMLElement[] {
  const group = screen.getByText(caption).parentElement!;
  return Array.from(group.querySelectorAll('button'));
}

const pressedIn = (buttons: HTMLElement[]) => buttons.filter((b) => b.getAttribute('aria-pressed') === 'true');

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('MetronomeOverlay names and pressed state', () => {
  it('− and + are named and step the tempo by one', () => {
    render(<Overlay />);
    const slower = screen.getByRole('button', { name: 'One BPM slower' });
    const faster = screen.getByRole('button', { name: 'One BPM faster' });
    expect(screen.getByText('120')).toBeTruthy();
    fireEvent.click(slower);
    expect(screen.getByText('119')).toBeTruthy();
    fireEvent.click(faster);
    expect(screen.getByText('120')).toBeTruthy();
  });

  it('the two sliders are named', () => {
    render(<Overlay />);
    expect(screen.getByRole('slider', { name: 'Tempo' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Volume' })).toBeTruthy();
  });

  it('the volume buttons are named', () => {
    render(<Overlay />);
    expect(screen.getByRole('button', { name: 'Full volume' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect((screen.getByRole('slider', { name: 'Volume' }) as HTMLInputElement).value).toBe('0');
  });

  it('each option reports aria-pressed and one per group is pressed', () => {
    render(<Overlay />);
    for (const caption of ['Feel', 'Sound', 'Visual', 'Count-In', 'Time Signature']) {
      const buttons = optionsUnder(caption);
      expect(buttons.length, caption).toBeGreaterThan(1);
      for (const b of buttons) expect(b.hasAttribute('aria-pressed'), `${caption}: ${b.textContent}`).toBe(true);
      expect(pressedIn(buttons), caption).toHaveLength(1);
    }
    const cowbell = screen.getByRole('button', { name: 'Cowbell' });
    fireEvent.click(cowbell);
    expect(cowbell.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Wood Block' }).getAttribute('aria-pressed')).toBe('false');
    expect(pressedIn(optionsUnder('Sound'))).toHaveLength(1);
  });

  it('every button in the panel has an accessible name', () => {
    render(<Overlay previewSettings />);
    const buttons = Array.from(panel().querySelectorAll('button'));
    expect(buttons.length).toBeGreaterThan(20);
    for (const b of buttons) {
      // A switch with no label of its own is named by the row's <label>.
      const name = b.getAttribute('aria-label') || b.textContent || b.closest('label')?.textContent || '';
      expect(name.trim(), b.outerHTML).not.toBe('');
      expect(b.getAttribute('type'), b.outerHTML).toBe('button');
    }
  });
});
