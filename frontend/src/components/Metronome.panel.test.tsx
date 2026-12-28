// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MetronomeOverlay, useMetronome, type MetronomeState } from './Metronome';
import { TIME_SIGNATURES } from '@/lib/metronomeEngine';

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    setMetronomeAutoStart: vi.fn(),
    setSongMetronomeSettings: vi.fn(),
    metronomePreview: undefined,
    setMetronomePreviewItem: vi.fn(() => Promise.resolve()),
  }),
}));

interface OverlayProps {
  previewSettings?: boolean;
  docked?: boolean;
  variant?: 'chart' | 'editor';
  songTitle?: string;
  onClose?: () => void;
  /** Fields laid over the real hook's state (a song default, a spy). */
  over?: Partial<MetronomeState>;
}

function Overlay({ over, onClose = () => {}, ...props }: OverlayProps) {
  return <MetronomeOverlay state={{ ...useMetronome(), ...over }} onClose={onClose} {...props} />;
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

const overlay = () => document.querySelector('[data-metronome-overlay]') as HTMLElement;

const TARGET_44 = ['h-11', 'min-h-11', 'h-12', 'min-h-12'];

/** Every button, menu and range input in the panel is at least 44 px tall. A
 *  switch is small by design: its row, the `label`, is the target. */
function expectTargets44() {
  const controls = Array.from(panel().querySelectorAll('button, select, input[type="range"]'));
  expect(controls.length).toBeGreaterThan(8);
  for (const el of controls) {
    const target = el.getAttribute('role') === 'switch' ? el.closest('label')! : el;
    expect(target, el.outerHTML).not.toBeNull();
    expect(TARGET_44.some((c) => target.classList.contains(c)), el.outerHTML).toBe(true);
  }
}

describe('MetronomeOverlay column', () => {
  it('is a complementary region named Metronome panel', () => {
    render(<Overlay docked songTitle="Blue Monk" />);
    const region = screen.getByRole('complementary', { name: 'Metronome panel' });
    expect(region).toBe(overlay());
    expect(region.getAttribute('data-docked')).toBe('true');
  });

  it('its header names the song, then Metronome, and stays at the top', () => {
    render(<Overlay docked songTitle="Blue Monk" />);
    const heading = screen.getByRole('heading', { name: 'Blue Monk' });
    const subtitle = screen.getByText('Metronome');
    expect(precedes(heading, subtitle)).toBe(true);
    const header = heading.closest('.sticky')!;
    expect(header).not.toBeNull();
    expect(header.contains(subtitle)).toBe(true);
    for (const c of ['sticky', 'top-0', 'bg-panel']) expect(header.classList.contains(c), c).toBe(true);
  });

  it('with no song title the headline is Metronome', () => {
    render(<Overlay docked />);
    expect(screen.getByRole('heading', { name: 'Metronome' })).toBeTruthy();
    expect(screen.getAllByText('Metronome')).toHaveLength(1);
  });

  it('Reset shows only with an override', () => {
    render(<Overlay docked songTitle="Blue Monk" />);
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    cleanup();
    const resetToDefaults = vi.fn();
    render(<Overlay docked songTitle="Blue Monk" over={{ hasUserOverride: true, resetToDefaults }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(resetToDefaults).toHaveBeenCalledOnce();
  });

  it('the song default shows under the number only when the tempo differs', () => {
    render(<Overlay docked over={{ catalogBpm: 112, bpm: 120 }} />);
    expect(screen.getByText('song default 112')).toBeTruthy();
    cleanup();
    render(<Overlay docked over={{ catalogBpm: 120, bpm: 120 }} />);
    expect(screen.queryByText(/song default/)).toBeNull();
  });

  it('the time signature is twelve buttons', () => {
    render(<Overlay docked />);
    expect(TIME_SIGNATURES).toHaveLength(12);
    for (const ts of TIME_SIGNATURES) expect(screen.getByRole('button', { name: ts })).toBeTruthy();
    expect(optionsUnder('Time Signature')).toHaveLength(12);
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('Play is a wide button with its word, Tap a button beside it', () => {
    const tap = vi.fn();
    render(<Overlay docked over={{ tap }} />);
    const play = screen.getByRole('button', { name: 'Play' });
    expect(play.textContent).toBe('Play');
    expect(play.classList.contains('flex-1')).toBe(true);
    const tapButton = screen.getByRole('button', { name: 'Tap' });
    expect(tapButton.parentElement).toBe(play.parentElement);
    expect(tapButton.classList.contains('rounded-full')).toBe(false);
    fireEvent.click(tapButton);
    expect(tap).toHaveBeenCalledOnce();
    cleanup();
    render(<Overlay docked over={{ isPlaying: true }} />);
    expect(screen.getByRole('button', { name: 'Stop' }).textContent).toBe('Stop');
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  });

  it('every control is at least 44 px', () => {
    localStorage.setItem('metronome.showMore', 'true');
    render(<Overlay docked previewSettings songTitle="Blue Monk" over={{ hasUserOverride: true, catalogBpm: 112 }} />);
    expectTargets44();
  });

  it('does not draw the tempo style', () => {
    localStorage.setItem('metronome.showMore', 'true');
    render(<Overlay docked over={{ tempoStyle: 'Swing' }} />);
    const swings = screen.getAllByText('Swing');
    expect(swings).toHaveLength(1);
    expect(swings[0].tagName).toBe('BUTTON');
  });
});

describe('MetronomeOverlay modal (SongForge)', () => {
  it('keeps its scrim and paper ground and takes the column\'s header and body', () => {
    const onClose = vi.fn();
    render(<Overlay variant="editor" songTitle="Blue Monk" onClose={onClose} />);
    expect(overlay().getAttribute('data-ground')).toBe('paper');
    expect(overlay().classList.contains('bg-black/20')).toBe(true);
    expect(overlay().hasAttribute('data-docked')).toBe(false);
    expect(panel().classList.contains('bg-panel')).toBe(true);
    expect(screen.getByRole('heading', { name: 'Blue Monk' })).toBeTruthy();
    expect(optionsUnder('Time Signature')).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
    fireEvent.click(panel());
    fireEvent.click(screen.getByText('BPM'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(overlay());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('every control is at least 44 px', () => {
    localStorage.setItem('metronome.showMore', 'true');
    render(<Overlay variant="editor" songTitle="Blue Monk" over={{ hasUserOverride: true }} />);
    expectTargets44();
  });
});
