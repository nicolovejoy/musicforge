// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ToggleSwitch } from './ToggleSwitch';

afterEach(cleanup);

describe('ToggleSwitch (#398 review finding 3)', () => {
  it('is a real button, so it is keyboard reachable', () => {
    render(<ToggleSwitch checked onChange={() => {}} ariaLabel="Do a thing" />);
    const el = screen.getByRole('switch', { name: 'Do a thing' });
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('type')).toBe('button');
    expect(el.getAttribute('aria-checked')).toBe('true');
  });

  it('reports the toggled value, not the current one', () => {
    const onChange = vi.fn();
    render(<ToggleSwitch checked={false} onChange={onChange} ariaLabel="Do a thing" />);
    fireEvent.click(screen.getByRole('switch', { name: 'Do a thing' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  // The knob is `absolute`; with no horizontal anchor it falls back to its
  // static position, which inside a <button> is the UA-centered content box,
  // not x=0. That shifted both states 20px right and put the "on" knob
  // entirely outside its 40px track — shipped that way from #398 until it was
  // measured. happy-dom does no layout, so the class is the only level this
  // can be pinned at; the assertion is here to stop the anchor being dropped
  // again, not to check the rendering.
  it('anchors the knob horizontally, so translate-x means what it says', () => {
    const { container } = render(<ToggleSwitch checked onChange={() => {}} ariaLabel="Do a thing" />);
    const knob = container.querySelector('button > span');
    expect(knob).toBeTruthy();
    expect(knob!.className).toContain('left-0');
  });

  // Ruling 11 (#622 follow-up): the default on-state track is the ink token
  // the Chart Options modal's own tracks use, not filled ember — filled
  // ember is reserved for actions. Callers that pass their own onClass
  // (e.g. the Metronome modal's orange track) are unaffected.
  it('defaults the on-state track to the ink token, not filled ember', () => {
    render(<ToggleSwitch checked onChange={() => {}} ariaLabel="Do a thing" />);
    const el = screen.getByRole('switch', { name: 'Do a thing' });
    expect(el.classList.contains('bg-ink-strong')).toBe(true);
    expect(el.classList.contains('bg-accent-strong')).toBe(false);
  });

  // Final review I1: the ink track is near-white in dark theme, so the "on"
  // knob with the default track must be the ground color, not white, or the
  // knob disappears. A caller with its own track keeps a white knob.
  it('paints the on-knob bg-ground on the default ink track', () => {
    const { container } = render(<ToggleSwitch checked onChange={() => {}} ariaLabel="Do a thing" />);
    const knob = container.querySelector('button > span')!;
    expect(knob.classList.contains('bg-ground')).toBe(true);
    expect(knob.classList.contains('bg-white')).toBe(false);
  });

  it('keeps a white on-knob when the caller passes its own onClass', () => {
    const { container } = render(
      <ToggleSwitch checked onChange={() => {}} ariaLabel="Do a thing" onClass="bg-orange-500" />,
    );
    const knob = container.querySelector('button > span')!;
    expect(knob.classList.contains('bg-white')).toBe(true);
    expect(knob.classList.contains('bg-ground')).toBe(false);
    expect(container.querySelector('button')!.classList.contains('bg-orange-500')).toBe(true);
  });

  it('honours an explicit knobOnClass', () => {
    const { container } = render(
      <ToggleSwitch checked onChange={() => {}} ariaLabel="Do a thing" onClass="bg-orange-500" knobOnClass="bg-ground" />,
    );
    expect(container.querySelector('button > span')!.classList.contains('bg-ground')).toBe(true);
  });

  it('the off-state knob stays white', () => {
    const { container } = render(<ToggleSwitch checked={false} onChange={() => {}} ariaLabel="Do a thing" />);
    expect(container.querySelector('button > span')!.classList.contains('bg-white')).toBe(true);
  });

  it('a click on the wrapping label’s text toggles it (button is labelable)', () => {
    const onChange = vi.fn();
    render(
      <label>
        <span>Row text</span>
        <ToggleSwitch checked={false} onChange={onChange} />
      </label>
    );
    fireEvent.click(screen.getByText('Row text'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
