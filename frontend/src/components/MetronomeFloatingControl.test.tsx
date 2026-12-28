// @vitest-environment happy-dom
//
// #710: the metronome's floating control — 40px round buttons with accessible
// names, a 19px tabular readout that sets the tempo by a horizontal drag or
// by arrow keys, and a wash and ink chosen by the ground it floats over.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { MetronomeFloatingControl, type MetronomeState } from './Metronome';
import { METRONOME_CONTROL_COPY } from './metronomeControlLogic';
import { MAX_BPM, MIN_BPM } from './metronomeReducer';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

function baseMetronome(overrides: Partial<MetronomeState> = {}): MetronomeState {
  return {
    isPlaying: false,
    currentBeat: 0,
    totalBeatsPlayed: 0,
    songBeatsPlayed: 0,
    songMeasure: 0,
    isCountingIn: false,
    countInBeatsRemaining: 0,
    currentCountInBeat: -1,
    countInBars: 0,
    bpm: 120,
    timeSignature: '4/4',
    beatsPerMeasure: 4,
    soundType: 'woodBlock',
    subdivisionFeel: 'straight',
    volume: 0.8,
    visualIntensity: 'moderate',
    beatLevels: ['accent', 'normal', 'normal', 'normal'],
    tempoStyle: null,
    catalogBpm: 120,
    catalogTimeSig: '4/4',
    hasUserOverride: false,
    tempoLoaded: true,
    sessionActive: true,
    setBpm: vi.fn(),
    adjustBpm: vi.fn(),
    setTimeSignature: vi.fn(),
    setSoundType: vi.fn(),
    setSubdivisionFeel: vi.fn(),
    setVolume: vi.fn(),
    setVisualIntensity: vi.fn(),
    setCountInBars: vi.fn(),
    cycleBeatLevel: vi.fn(),
    toggle: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    tap: vi.fn(),
    endSession: vi.fn(),
    resetToDefaults: vi.fn(),
    loadSongTempo: vi.fn(),
    songChanged: vi.fn(),
    syncFromRendition: vi.fn(),
    visualActive: false,
    startPreview: vi.fn(),
    ...overrides,
  };
}

function mount(
  overrides: Partial<MetronomeState> = {},
  ground: 'sheet' | 'ground' | 'editor' | 'dock' = 'sheet',
  size?: 'regular' | 'large',
) {
  const state = baseMetronome(overrides);
  const onExpand = vi.fn();
  const utils = render(<MetronomeFloatingControl state={state} onExpand={onExpand} ground={ground} size={size} />);
  return { ...utils, state, onExpand };
}

const readout = () => screen.getByRole('slider', { name: /^Tempo \d+ BPM/ });
const control = () => document.querySelector<HTMLElement>('[data-metronome-floating-control]')!;

describe('MetronomeFloatingControl size (big screen)', () => {
  it('large: 56px buttons, a 56px readout in 26px type', () => {
    mount({}, 'sheet', 'large');
    for (const name of [METRONOME_CONTROL_COPY.play, METRONOME_CONTROL_COPY.options, METRONOME_CONTROL_COPY.end]) {
      const classes = screen.getByRole('button', { name }).className.split(/\s+/);
      expect(classes, name).toContain('h-14');
      expect(classes, name).toContain('w-14');
      expect(classes, name).not.toContain('h-10');
    }
    const classes = readout().className.split(/\s+/);
    expect(classes).toContain('h-14');
    expect(classes).toContain('text-[26px]');
    expect(classes).not.toContain('text-[19px]');
  });

  it('regular is the default: 40px buttons and 19px type', () => {
    mount();
    expect(screen.getByRole('button', { name: METRONOME_CONTROL_COPY.play }).className.split(/\s+/)).toContain('h-10');
    expect(readout().className.split(/\s+/)).toContain('text-[19px]');
  });
});

describe('MetronomeFloatingControl (#710)', () => {
  it('renders nothing without a live session', () => {
    mount({ sessionActive: false });
    expect(control()).toBeNull();
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('ruling 4: every button has its name; End shows only while stopped', () => {
    const { state, onExpand, rerender } = mount();
    fireEvent.click(screen.getByRole('button', { name: METRONOME_CONTROL_COPY.play }));
    expect(state.toggle).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: METRONOME_CONTROL_COPY.options }));
    expect(onExpand).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: METRONOME_CONTROL_COPY.end }));
    expect(state.endSession).toHaveBeenCalledTimes(1);

    rerender(<MetronomeFloatingControl state={{ ...state, isPlaying: true }} onExpand={onExpand} ground="sheet" />);
    expect(screen.getByRole('button', { name: METRONOME_CONTROL_COPY.pause })).toBeTruthy();
    expect(screen.queryByRole('button', { name: METRONOME_CONTROL_COPY.play })).toBeNull();
    expect(screen.queryByRole('button', { name: METRONOME_CONTROL_COPY.end })).toBeNull();
  });

  it('ruling 1: the buttons are 40px rounds and the readout is 19px tabular type', () => {
    mount();
    for (const name of [METRONOME_CONTROL_COPY.play, METRONOME_CONTROL_COPY.options, METRONOME_CONTROL_COPY.end]) {
      const classes = screen.getByRole('button', { name }).className.split(/\s+/);
      expect(classes, name).toContain('h-10');
      expect(classes, name).toContain('w-10');
      expect(classes, name).toContain('rounded-full');
    }
    const r = readout();
    expect(r.textContent).toBe('120');
    const classes = r.className.split(/\s+/);
    expect(classes).toContain('text-[19px]');
    expect(classes).toContain('tabular-nums');
    expect(classes).toContain('h-10');
    expect(classes).toContain('text-ink-strong');
  });

  it('ruling 3: the readout is a focusable slider named from the copy', () => {
    mount({ bpm: 96 });
    const r = screen.getByRole('slider', { name: METRONOME_CONTROL_COPY.readout(96) });
    expect(r.tabIndex).toBe(0);
    expect(r.getAttribute('aria-valuenow')).toBe('96');
    expect(r.getAttribute('aria-valuemin')).toBe(String(MIN_BPM));
    expect(r.getAttribute('aria-valuemax')).toBe(String(MAX_BPM));
  });

  it('ruling 3: a horizontal drag sets the tempo at 1 BPM per 4px, vertical travel ignored', () => {
    const { state } = mount();
    const r = readout();
    const capture = vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    const release = vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});

    fireEvent.pointerDown(r, { pointerId: 7, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    expect(capture).toHaveBeenCalledWith(7);
    fireEvent.pointerMove(r, { pointerId: 7, clientX: 140, clientY: 50 });
    expect(state.setBpm).toHaveBeenLastCalledWith(130);
    // Straight down: no new tempo, and nothing re-sent for the same value.
    fireEvent.pointerMove(r, { pointerId: 7, clientX: 140, clientY: 400 });
    expect(state.setBpm).toHaveBeenCalledTimes(1);
    // Back past the start: slower than where it began.
    fireEvent.pointerMove(r, { pointerId: 7, clientX: 60, clientY: 400 });
    expect(state.setBpm).toHaveBeenLastCalledWith(110);
    fireEvent.pointerUp(r, { pointerId: 7, clientX: 60, clientY: 400 });
    expect(release).toHaveBeenCalledWith(7);
    // After release, movement is nobody's.
    fireEvent.pointerMove(r, { pointerId: 7, clientX: 200, clientY: 400 });
    expect(state.setBpm).toHaveBeenCalledTimes(2);
  });

  it('ruling 3: under 4px of travel is a tap, not a drag, and changes nothing', () => {
    const { state } = mount();
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    fireEvent.pointerDown(r, { pointerId: 1, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerMove(r, { pointerId: 1, clientX: 102, clientY: 50 });
    fireEvent.pointerUp(r, { pointerId: 1, clientX: 102, clientY: 50 });
    expect(state.setBpm).not.toHaveBeenCalled();
  });

  it('ruling 3: a cancelled pointer ends the drag', () => {
    const { state } = mount();
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    const release = vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    fireEvent.pointerDown(r, { pointerId: 2, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerCancel(r, { pointerId: 2 });
    expect(release).toHaveBeenCalledWith(2);
    fireEvent.pointerMove(r, { pointerId: 2, clientX: 180, clientY: 50 });
    expect(state.setBpm).not.toHaveBeenCalled();
  });

  it('ruling 3: arrow keys on the focused readout step the tempo, Shift by ten, and the viewer never sees them', () => {
    const { state } = mount();
    const r = readout();
    const windowSaw = vi.fn();
    window.addEventListener('keydown', windowSaw);
    r.focus();
    expect(fireEvent.keyDown(r, { key: 'ArrowRight' })).toBe(false); // default prevented
    expect(state.adjustBpm).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(r, { key: 'ArrowLeft' });
    expect(state.adjustBpm).toHaveBeenLastCalledWith(-1);
    fireEvent.keyDown(r, { key: 'ArrowRight', shiftKey: true });
    expect(state.adjustBpm).toHaveBeenLastCalledWith(10);
    fireEvent.keyDown(r, { key: 'ArrowLeft', shiftKey: true });
    expect(state.adjustBpm).toHaveBeenLastCalledWith(-10);
    expect(windowSaw).not.toHaveBeenCalled();
    // Any other key is the viewer's (Space toggles the metronome there).
    expect(fireEvent.keyDown(r, { key: ' ' })).toBe(true);
    expect(windowSaw).toHaveBeenCalledTimes(1);
    expect(state.adjustBpm).toHaveBeenCalledTimes(4);
    window.removeEventListener('keydown', windowSaw);
  });

  it('review: a pointer interaction leaves the readout unfocused, so the next arrow key is the viewer\'s page turn', () => {
    const { state } = mount();
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    const windowSaw = vi.fn();
    window.addEventListener('keydown', windowSaw);
    // A browser focuses a tabIndex element on pointerdown; fireEvent does not.
    r.focus();
    expect(document.activeElement).toBe(r);
    fireEvent.pointerDown(r, { pointerId: 3, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerMove(r, { pointerId: 3, clientX: 140, clientY: 50 });
    fireEvent.pointerUp(r, { pointerId: 3, clientX: 140, clientY: 50 });
    expect(state.setBpm).toHaveBeenLastCalledWith(130);
    expect(document.activeElement).not.toBe(r);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowRight' });
    expect(state.adjustBpm).not.toHaveBeenCalled();
    expect(windowSaw).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', windowSaw);
  });

  it('review: a second pointer during a drag is ignored; the first finger keeps the drag', () => {
    const { state } = mount();
    const r = readout();
    const capture = vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    fireEvent.pointerDown(r, { pointerId: 1, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerDown(r, { pointerId: 2, clientX: 300, clientY: 50, button: 0, isPrimary: false });
    expect(capture).toHaveBeenCalledTimes(1);
    fireEvent.pointerMove(r, { pointerId: 2, clientX: 340, clientY: 50 });
    expect(state.setBpm).not.toHaveBeenCalled();
    fireEvent.pointerMove(r, { pointerId: 1, clientX: 140, clientY: 50 });
    expect(state.setBpm).toHaveBeenLastCalledWith(130);
    fireEvent.pointerUp(r, { pointerId: 2, clientX: 340, clientY: 50 });
    fireEvent.pointerMove(r, { pointerId: 1, clientX: 180, clientY: 50 });
    expect(state.setBpm).toHaveBeenLastCalledWith(140);
  });

  // The panel opens from the tap's click, not from pointer-up: opening on
  // pointer-up unmounts the control before the browser sends the click, and on
  // a touch screen that click then lands on whatever is under the finger.
  it('a tap on the readout opens the panel from its click, once', () => {
    const { state, onExpand } = mount();
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    fireEvent.pointerDown(r, { pointerId: 4, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerUp(r, { pointerId: 4, clientX: 100, clientY: 50 });
    fireEvent.click(r);
    expect(onExpand).toHaveBeenCalledTimes(1);
    expect(state.setBpm).not.toHaveBeenCalled();
  });

  it('a pointer-up on the readout alone does not open the panel; the click does', () => {
    const { onExpand } = mount();
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    fireEvent.pointerDown(r, { pointerId: 4, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerUp(r, { pointerId: 4, clientX: 100, clientY: 50 });
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('a tap followed by a second bare click opens the panel once in total', () => {
    const { onExpand } = mount();
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    fireEvent.pointerDown(r, { pointerId: 4, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerUp(r, { pointerId: 4, clientX: 100, clientY: 50 });
    fireEvent.click(r);
    fireEvent.click(r);
    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it('a drag on the readout changes the tempo and its click does not open the panel', () => {
    const { state, onExpand } = mount();
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    fireEvent.pointerDown(r, { pointerId: 5, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerMove(r, { pointerId: 5, clientX: 140, clientY: 50 });
    fireEvent.pointerUp(r, { pointerId: 5, clientX: 140, clientY: 50 });
    fireEvent.click(r);
    expect(state.setBpm).toHaveBeenLastCalledWith(130);
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('a cancelled press on the readout does not open the panel, even with a click after', () => {
    const { onExpand } = mount();
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    fireEvent.pointerDown(r, { pointerId: 6, clientX: 100, clientY: 50, button: 0, isPrimary: true });
    fireEvent.pointerCancel(r, { pointerId: 6 });
    fireEvent.click(r);
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('an arrow key on the focused readout changes the tempo and does not open the panel', () => {
    const { state, onExpand } = mount();
    const r = readout();
    r.focus();
    fireEvent.keyDown(r, { key: 'ArrowRight' });
    expect(state.adjustBpm).toHaveBeenLastCalledWith(1);
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('ruling 2: over a sheet the pill carries the chrome wash and the dark floating ink', () => {
    mount({}, 'sheet');
    const classes = control().className.split(/\s+/);
    expect(classes).toContain('viewer-floating-ink');
    expect(classes).toContain('bg-black/25');
    expect(classes).toContain('backdrop-blur-sm');
  });

  it('ruling 2: in the phone dock the pill has no wash and no ink of its own', () => {
    mount({}, 'dock');
    const classes = control().className.split(/\s+/);
    expect(classes).not.toContain('viewer-floating-ink');
    expect(classes).not.toContain('bg-black/25');
  });
});

describe('MetronomeFloatingControl scrub ruler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const ruler = () => document.querySelector<HTMLElement>('[data-metronome-ruler]');
  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  /** The readout with pointer capture stubbed (happy-dom has no active pointer). */
  function pressable(): HTMLElement {
    const r = readout();
    vi.spyOn(r, 'setPointerCapture').mockImplementation(() => {});
    vi.spyOn(r, 'releasePointerCapture').mockImplementation(() => {});
    return r;
  }
  const down = (r: HTMLElement, pointerId = 1, clientX = 100, clientY = 50) =>
    fireEvent.pointerDown(r, { pointerId, clientX, clientY, button: 0, isPrimary: pointerId === 1 });

  it('no ruler at rest', () => {
    mount();
    expect(ruler()).toBeNull();
  });

  it('a press held still for 350 ms raises the ruler', () => {
    mount();
    const r = pressable();
    down(r);
    advance(349);
    expect(ruler()).toBeNull();
    advance(1);
    const el = ruler()!;
    expect(el).not.toBeNull();
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('[data-metronome-ruler-bpm]')!.textContent).toBe('120');
    expect(el.textContent).toContain('slower');
    expect(el.textContent).toContain('faster');
  });

  it('releasing lowers it and does not open the panel', () => {
    const { onExpand } = mount();
    const r = pressable();
    down(r);
    advance(350);
    expect(ruler()).not.toBeNull();
    fireEvent.pointerUp(r, { pointerId: 1, clientX: 100, clientY: 50 });
    fireEvent.click(r);
    expect(ruler()).toBeNull();
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('a slide during a hold changes the tempo at 1 BPM per 4 px and the ruler follows', () => {
    const { state, onExpand, rerender } = mount();
    const r = pressable();
    down(r);
    advance(350);
    fireEvent.pointerMove(r, { pointerId: 1, clientX: 140, clientY: 50 });
    expect(state.setBpm).toHaveBeenLastCalledWith(130);
    rerender(<MetronomeFloatingControl state={{ ...state, bpm: 130 }} onExpand={onExpand} ground="sheet" />);
    expect(ruler()!.querySelector('[data-metronome-ruler-bpm]')!.textContent).toBe('130');
  });

  it('a plain slide raises the ruler as soon as the tempo changes', () => {
    const { state } = mount();
    const r = pressable();
    down(r);
    fireEvent.pointerMove(r, { pointerId: 1, clientX: 108, clientY: 50 });
    expect(state.setBpm).toHaveBeenLastCalledWith(122);
    expect(ruler()).not.toBeNull();
  });

  it('a quick tap still opens the panel and raises nothing', () => {
    const { onExpand } = mount();
    const r = pressable();
    down(r);
    advance(100);
    expect(ruler()).toBeNull();
    fireEvent.pointerUp(r, { pointerId: 1, clientX: 100, clientY: 50 });
    expect(ruler()).toBeNull();
    fireEvent.click(r);
    expect(onExpand).toHaveBeenCalledTimes(1);
    advance(400);
    expect(ruler()).toBeNull();
  });

  it('a press that drifts past the slop before 350 ms does not become a hold', () => {
    mount();
    const r = pressable();
    down(r);
    fireEvent.pointerMove(r, { pointerId: 1, clientX: 100, clientY: 55 });
    advance(400);
    expect(ruler()).toBeNull();
  });

  it('a cancelled pointer lowers the ruler', () => {
    const { onExpand } = mount();
    const r = pressable();
    down(r);
    advance(350);
    expect(ruler()).not.toBeNull();
    fireEvent.pointerCancel(r, { pointerId: 1, clientX: 100, clientY: 50 });
    expect(ruler()).toBeNull();
    fireEvent.click(r);
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('unmounting during a press leaves no timer', () => {
    const { unmount } = mount();
    const r = pressable();
    down(r);
    unmount();
    expect(() => vi.advanceTimersByTime(400)).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a second finger does not restart the hold', () => {
    mount();
    const r = pressable();
    down(r, 1);
    advance(200);
    down(r, 2, 300, 50);
    advance(150);
    expect(ruler()).not.toBeNull();
  });

  it('arrow keys raise nothing', () => {
    const { state } = mount();
    fireEvent.keyDown(readout(), { key: 'ArrowRight' });
    expect(state.adjustBpm).toHaveBeenCalledWith(1);
    advance(400);
    expect(ruler()).toBeNull();
  });

  it('the ruler sits above the pill and takes no pointer input', () => {
    const { state, onExpand, unmount } = mount();
    down(pressable());
    advance(350);
    let classes = ruler()!.className.split(/\s+/);
    for (const c of ['absolute', 'bottom-full', 'right-0', 'pointer-events-none']) expect(classes, c).toContain(c);
    expect(control().contains(ruler())).toBe(true);
    expect(control().className.split(/\s+/)).toContain('relative');
    unmount();

    render(<MetronomeFloatingControl state={state} onExpand={onExpand} ground="sheet" rulerPlacement="below" />);
    down(pressable());
    advance(350);
    classes = ruler()!.className.split(/\s+/);
    expect(classes).toContain('top-full');
    expect(classes).not.toContain('bottom-full');
  });

  it("the large pill's ruler shows the number at text-5xl, the regular at text-4xl", () => {
    const first = mount();
    down(pressable());
    advance(350);
    expect(ruler()!.querySelector('[data-metronome-ruler-bpm]')!.className.split(/\s+/)).toContain('text-4xl');
    first.unmount();

    mount({}, 'sheet', 'large');
    down(pressable());
    advance(350);
    expect(ruler()!.querySelector('[data-metronome-ruler-bpm]')!.className.split(/\s+/)).toContain('text-5xl');
  });

  it("a long press does not raise the browser's menu", () => {
    mount();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => void readout().dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  });
});
