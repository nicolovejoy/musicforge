// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';
import { Tooltip, TOOLTIP_DELAY_MS } from './Tooltip';

afterEach(cleanup);

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('Tooltip', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not show immediately on hover', () => {
    render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    fireEvent.mouseEnter(screen.getByRole('button'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows after the delay elapses on hover', () => {
    render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    fireEvent.mouseEnter(screen.getByRole('button'));

    // Mutation guard: one tick short of the delay must still be hidden.
    advance(TOOLTIP_DELAY_MS - 1);
    expect(screen.queryByRole('tooltip')).toBeNull();

    advance(1);
    expect(screen.getByRole('tooltip').textContent).toBe('Metronome');
  });

  it('paints the bubble in panel ink, not the surrounding scope ink (#719)', () => {
    // Inside the PDF toolbar pill, `.viewer-floating-ink` turns every text tier
    // dark for the white sheet beneath, while `bg-panel` stays the studio's
    // opaque dark panel. `text-ink-panel` is the one tier the scope never
    // re-points, so the bubble reads wherever it opens.
    render(
      <Tooltip label="Share with band">
        <button>icon</button>
      </Tooltip>
    );
    fireEvent.mouseEnter(screen.getByRole('button'));
    advance(TOOLTIP_DELAY_MS);
    const bubble = screen.getByRole('tooltip');
    expect(bubble.className).toContain('bg-panel');
    expect(bubble.className).toContain('text-ink-panel');
    expect(bubble.className).not.toContain('text-ink-strong');
  });

  it('hides on mouseleave', () => {
    render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    const button = screen.getByRole('button');
    fireEvent.mouseEnter(button);
    advance(TOOLTIP_DELAY_MS);
    expect(screen.getByRole('tooltip')).toBeTruthy();

    fireEvent.mouseLeave(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('cancels a pending show on mouseleave before the delay fires', () => {
    render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    const button = screen.getByRole('button');
    fireEvent.mouseEnter(button);
    fireEvent.mouseLeave(button);
    advance(TOOLTIP_DELAY_MS);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('hides on Escape', () => {
    render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    fireEvent.mouseEnter(screen.getByRole('button'));
    advance(TOOLTIP_DELAY_MS);
    expect(screen.getByRole('tooltip')).toBeTruthy();

    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows on keyboard focus', () => {
    render(
      <Tooltip label="Change key">
        <button>icon</button>
      </Tooltip>
    );
    fireEvent.keyDown(document, { key: 'Tab' });
    fireEvent.focus(screen.getByRole('button'));
    advance(TOOLTIP_DELAY_MS);
    expect(screen.getByRole('tooltip').textContent).toBe('Change key');
  });

  // #760: a dialog or the ⋯ menu hands focus back to its opener after a mouse
  // close (the X, the scrim, a key pick). That programmatic focus is not the
  // user arriving by keyboard, so the opener's tooltip must not pop up and
  // stay there until something blurs it.
  it('does not show on a programmatic focus after a click', () => {
    render(
      <>
        <Tooltip label="Chart Options: key, octave, voicings">
          <button>chip</button>
        </Tooltip>
        <button>close</button>
      </>
    );
    const close = screen.getByRole('button', { name: 'close' });
    fireEvent.pointerDown(close);
    fireEvent.click(close);
    act(() => { screen.getByRole('button', { name: 'Chart Options: key, octave, voicings' }).focus(); });
    advance(TOOLTIP_DELAY_MS);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('does not show on a programmatic focus after Escape', () => {
    render(
      <Tooltip label="Chart Options: key, octave, voicings">
        <button>chip</button>
      </Tooltip>
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => { screen.getByRole('button').focus(); });
    advance(TOOLTIP_DELAY_MS);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows on a Tab-arrived focus', () => {
    render(
      <Tooltip label="Chart Options: key, octave, voicings">
        <button>chip</button>
      </Tooltip>
    );
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document, { key: 'Tab' });
    act(() => { screen.getByRole('button').focus(); });
    advance(TOOLTIP_DELAY_MS);
    expect(screen.getByRole('tooltip').textContent).toBe('Chart Options: key, octave, voicings');
  });

  it('hides on blur', () => {
    render(
      <Tooltip label="Change key">
        <button>icon</button>
      </Tooltip>
    );
    const button = screen.getByRole('button');
    fireEvent.keyDown(document, { key: 'Tab' });
    fireEvent.focus(button);
    advance(TOOLTIP_DELAY_MS);
    expect(screen.getByRole('tooltip')).toBeTruthy();

    fireEvent.blur(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('never shows following a touchstart, even after the delay elapses', () => {
    render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    const button = screen.getByRole('button');
    fireEvent.touchStart(button);
    // A real tap synthesizes mouseenter right after touchstart on many
    // browsers — the tooltip must stay off through that sequence.
    fireEvent.mouseEnter(button);
    advance(TOOLTIP_DELAY_MS);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('touchstart cancels an already-pending show', () => {
    render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    const button = screen.getByRole('button');
    fireEvent.mouseEnter(button);
    fireEvent.touchStart(button);
    advance(TOOLTIP_DELAY_MS);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('sets aria-label on the wrapped control when it has none', () => {
    render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    expect(screen.getByRole('button').getAttribute('aria-label')).toBe('Metronome');
  });

  it('preserves an existing aria-label on the wrapped control', () => {
    render(
      <Tooltip label="Sharing with The Band">
        <button aria-label="Sharing">icon</button>
      </Tooltip>
    );
    expect(screen.getByRole('button').getAttribute('aria-label')).toBe('Sharing');
  });

  it('never renders a tooltip bubble when label is falsy', () => {
    render(
      <Tooltip label={undefined}>
        <button>icon</button>
      </Tooltip>
    );
    fireEvent.mouseEnter(screen.getByRole('button'));
    advance(TOOLTIP_DELAY_MS);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('does not add an aria-label when label is falsy', () => {
    render(
      <Tooltip label={undefined}>
        <button>icon</button>
      </Tooltip>
    );
    expect(screen.getByRole('button').hasAttribute('aria-label')).toBe(false);
  });

  it('defaults the wrapper to inline-flex for icon buttons', () => {
    const { container } = render(
      <Tooltip label="Metronome">
        <button>icon</button>
      </Tooltip>
    );
    expect(container.querySelector('span')?.className).toContain('inline-flex');
  });

  it('accepts a wrapperClassName override for block-level rows', () => {
    const { container } = render(
      <Tooltip label="Full width row" wrapperClassName="flex w-full">
        <button className="w-full">icon</button>
      </Tooltip>
    );
    const wrapper = container.querySelector('span');
    expect(wrapper?.className).toContain('w-full');
    expect(wrapper?.className).not.toContain('inline-flex');
  });
});
