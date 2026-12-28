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
    localStorage.setItem('metronome.showMore', 'true');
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
    localStorage.setItem('metronome.showMore', 'true');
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

/** True when `a` comes before `b` in the document. */
const precedes = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

function expectInOrder(nodes: [string, Node][]) {
  for (let i = 0; i < nodes.length - 1; i++) {
    expect(precedes(nodes[i][1], nodes[i + 1][1]), `${nodes[i][0]} before ${nodes[i + 1][0]}`).toBe(true);
  }
}

const BEATS = 'Beats — tap to accent or silence';

describe('MetronomeOverlay fold', () => {
  it('opens folded: the everyday controls show and the advanced ones do not', () => {
    render(<Overlay previewSettings />);
    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Tempo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tap' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Volume' })).toBeTruthy();
    expect(screen.getByText('Time Signature')).toBeTruthy();
    const more = screen.getByRole('button', { name: 'Show more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    for (const hidden of ['Feel', 'Sound', 'Visual', 'Count-In', 'Auto-start with song', BEATS, 'Preview on chart open']) {
      expect(screen.queryByText(hidden), hidden).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /^Beat 1:/ })).toBeNull();
  });

  it('everyday controls come in the ruled order', () => {
    render(<Overlay />);
    expectInOrder([
      ['One BPM slower', screen.getByRole('button', { name: 'One BPM slower' })],
      ['Tempo slider', screen.getByRole('slider', { name: 'Tempo' })],
      ['Play', screen.getByRole('button', { name: 'Play' })],
      ['Volume slider', screen.getByRole('slider', { name: 'Volume' })],
      ['Time Signature', screen.getByText('Time Signature')],
      ['Show more', screen.getByRole('button', { name: 'Show more' })],
    ]);
  });

  it('Show more opens the advanced settings in the ruled order and reads Show less', () => {
    render(<Overlay previewSettings />);
    const more = screen.getByRole('button', { name: 'Show more' });
    fireEvent.click(more);
    expect(more.textContent).toBe('Show less');
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expectInOrder([
      ['Show less', more],
      ['Feel', screen.getByText('Feel')],
      ['Sound', screen.getByText('Sound')],
      // "Visual" is also a switch label in the preview block; the first is the caption.
      ['Visual', screen.getAllByText('Visual')[0]],
      ['Count-In', screen.getByText('Count-In')],
      ['Beats', screen.getByText(BEATS)],
      ['Auto-start with song', screen.getByText('Auto-start with song')],
      ['Preview on chart open', screen.getByText('Preview on chart open')],
    ]);
  });

  it('Show more names the block it opens', () => {
    render(<Overlay />);
    const more = screen.getByRole('button', { name: 'Show more' });
    const id = more.getAttribute('aria-controls');
    expect(id).toBeTruthy();
    const block = document.getElementById(id!)!;
    expect(block).not.toBeNull();
    expect(panel().contains(block)).toBe(true);
    fireEvent.click(more);
    expect(block.contains(screen.getByText('Feel'))).toBe(true);
    expect(block.contains(screen.getByText('Auto-start with song'))).toBe(true);
    expect(block.contains(more)).toBe(false);
  });

  it('the choice is remembered on the device', () => {
    render(<Overlay />);
    expect(localStorage.getItem('metronome.showMore')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(localStorage.getItem('metronome.showMore')).toBe('true');
    cleanup();
    render(<Overlay />);
    expect(screen.getByText('Feel')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(localStorage.getItem('metronome.showMore')).toBe('false');
    expect(screen.queryByText('Feel')).toBeNull();
  });

  it('a stored value that is not true opens folded', () => {
    localStorage.setItem('metronome.showMore', '"yes"');
    render(<Overlay />);
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
    expect(screen.queryByText('Feel')).toBeNull();
  });

  it('the editor and the docked column fold the same way', () => {
    for (const props of [{ variant: 'editor' as const }, { docked: true }]) {
      render(<Overlay {...props} />);
      expect(screen.queryByText('Feel')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      expect(screen.getByText('Feel')).toBeTruthy();
      cleanup();
      localStorage.clear();
    }
  });
});
