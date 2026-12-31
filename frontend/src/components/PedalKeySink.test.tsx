// @vitest-environment happy-dom
import { render, screen, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { PedalKeySink } from './PedalKeySink';
import { SINK_VALUE, SINK_CARET } from './pedalKeySinkLogic';

function setTouchPoints(n: number) {
  Object.defineProperty(navigator, 'maxTouchPoints', { value: n, configurable: true });
}

function getSink(): HTMLInputElement {
  return screen.getByLabelText('Page turner') as HTMLInputElement;
}

describe('PedalKeySink', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setTouchPoints(5);
  });
  afterEach(() => {
    vi.useRealTimers();
    setTouchPoints(0);
    document.body.innerHTML = '';
  });

  it('touch device, enabled, nothing focused: holds focus with the caret parked', () => {
    render(<PedalKeySink enabled />);
    const sink = getSink();
    expect(document.activeElement).toBe(sink);
    expect(sink.value).toBe(SINK_VALUE);
    expect(sink.selectionStart).toBe(SINK_CARET);
    expect(sink.selectionEnd).toBe(SINK_CARET);
  });

  it('no touch points: rendered, not focused', () => {
    setTouchPoints(0);
    render(<PedalKeySink enabled />);
    expect(getSink()).toBeTruthy();
    expect(document.activeElement).not.toBe(getSink());
  });

  it('does not take focus from a focused button', () => {
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    render(<PedalKeySink enabled />);
    expect(document.activeElement).toBe(button);
  });

  it('takes focus once that button blurs to body', () => {
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    render(<PedalKeySink enabled />);
    act(() => {
      button.blur();
      vi.runAllTimers();
    });
    expect(document.activeElement).toBe(getSink());
  });

  it('enabled false while holding focus: blurs; true again: refocuses', () => {
    const { rerender } = render(<PedalKeySink enabled />);
    expect(document.activeElement).toBe(getSink());
    rerender(<PedalKeySink enabled={false} />);
    expect(document.activeElement).not.toBe(getSink());
    rerender(<PedalKeySink enabled />);
    expect(document.activeElement).toBe(getSink());
  });

  it('typing a character leaves the value at SINK_VALUE', () => {
    render(<PedalKeySink enabled />);
    const sink = getSink();
    act(() => {
      sink.value = 'a' + SINK_VALUE;
      sink.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(sink.value).toBe(SINK_VALUE);
    expect(sink.selectionStart).toBe(SINK_CARET);
  });

  it('keyup restores the caret', () => {
    render(<PedalKeySink enabled />);
    const sink = getSink();
    sink.setSelectionRange(0, 0);
    act(() => {
      sink.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(sink.selectionStart).toBe(SINK_CARET);
  });

  it('adds no keydown handling: a keydown is not default-prevented', () => {
    render(<PedalKeySink enabled />);
    const ev = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    getSink().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });

  it('unmount removes the listeners: a later focusout neither throws nor refocuses', () => {
    const { unmount } = render(<PedalKeySink enabled />);
    const sink = getSink();
    unmount();
    expect(() => {
      document.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      vi.runAllTimers();
    }).not.toThrow();
    expect(document.activeElement).not.toBe(sink);
  });

  it('unmount clears a pending focusout timer', () => {
    const { unmount } = render(<PedalKeySink enabled />);
    document.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('carries the attributes the guards and the pedal rely on', () => {
    render(<PedalKeySink enabled />);
    const sink = getSink();
    expect(sink.tagName).toBe('INPUT');
    expect(sink.getAttribute('type')).toBe('text');
    expect(sink.getAttribute('inputmode')).toBe('none');
    expect(sink.hasAttribute('data-pedal-sink')).toBe(true);
    expect(sink.getAttribute('tabindex')).toBe('-1');
    expect(sink.getAttribute('autocomplete')).toBe('off');
    expect(sink.getAttribute('autocapitalize')).toBe('off');
    expect(sink.getAttribute('autocorrect')).toBe('off');
    expect(sink.getAttribute('spellcheck')).toBe('false');
    expect(sink.hasAttribute('aria-hidden')).toBe(false);
    expect(sink.hasAttribute('readonly')).toBe(false);
  });
});
