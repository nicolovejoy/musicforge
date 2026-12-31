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
    vi.restoreAllMocks();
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

  it('unmount removes the listeners it added, by the same function references', () => {
    const docAdd = vi.spyOn(document, 'addEventListener');
    const winAdd = vi.spyOn(window, 'addEventListener');
    const docRemove = vi.spyOn(document, 'removeEventListener');
    const winRemove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<PedalKeySink enabled />);
    const added = (spy: typeof docAdd, type: string) => spy.mock.calls.find(c => c[0] === type)?.[1];
    const pointerdown = added(docAdd, 'pointerdown');
    const keydown = added(docAdd, 'keydown');
    const focusout = added(docAdd, 'focusout');
    const visibility = added(docAdd, 'visibilitychange');
    const winFocus = added(winAdd, 'focus');
    const pointerupCall = docAdd.mock.calls.find(c => c[0] === 'pointerup');
    expect(pointerupCall?.[2]).toBe(true);
    expect(pointerdown).toBeTypeOf('function');
    expect(keydown).toBeTypeOf('function');
    expect(focusout).toBeTypeOf('function');
    expect(visibility).toBeTypeOf('function');
    expect(winFocus).toBeTypeOf('function');
    unmount();
    expect(docRemove).toHaveBeenCalledWith('pointerdown', pointerdown, true);
    expect(docRemove).toHaveBeenCalledWith('keydown', keydown, true);
    expect(docRemove).toHaveBeenCalledWith('focusout', focusout);
    expect(docRemove).toHaveBeenCalledWith('visibilitychange', visibility);
    expect(winRemove).toHaveBeenCalledWith('focus', winFocus);
    expect(docRemove).toHaveBeenCalledWith('pointerup', pointerupCall![1], true);
  });

  it('unmount clears a pending focusout timer', () => {
    const { unmount } = render(<PedalKeySink enabled />);
    document.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  describe('re-enabled after a menu, modal or cover closes', () => {
    function renderWithTrigger(enabled: boolean) {
      const trigger = document.createElement('button');
      document.body.appendChild(trigger);
      const view = render(<PedalKeySink enabled={enabled} />);
      return { trigger, ...view };
    }

    it('last input a pointer: takes focus from the control the close handed it to', () => {
      const { trigger, rerender } = renderWithTrigger(true);
      rerender(<PedalKeySink enabled={false} />);
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      trigger.focus(); // useMenuKeyboard's cleanup refocuses the ⋯ trigger
      rerender(<PedalKeySink enabled />);
      expect(document.activeElement).toBe(getSink());
    });

    it('last input a key (Escape): leaves focus on the control', () => {
      const { trigger, rerender } = renderWithTrigger(true);
      rerender(<PedalKeySink enabled={false} />);
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      trigger.focus();
      rerender(<PedalKeySink enabled />);
      expect(document.activeElement).toBe(trigger);
    });

    it('the control captures arrow keys: leaves focus there even after a pointer', () => {
      const { rerender } = renderWithTrigger(true);
      const field = document.createElement('input');
      document.body.appendChild(field);
      rerender(<PedalKeySink enabled={false} />);
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      field.focus();
      rerender(<PedalKeySink enabled />);
      expect(document.activeElement).toBe(field);
    });

    it('only at the transition: a later focusout does not take focus from a control after a pointer', () => {
      const { trigger } = renderWithTrigger(true);
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      act(() => {
        trigger.focus();
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(trigger);
    });

    it('mounted enabled with a control focused and a pointer press: still leaves it', () => {
      const trigger = document.createElement('button');
      document.body.appendChild(trigger);
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      trigger.focus();
      render(<PedalKeySink enabled />);
      expect(document.activeElement).toBe(trigger);
    });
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
    expect(sink.hasAttribute('data-1p-ignore')).toBe(true);
    expect(sink.getAttribute('data-lpignore')).toBe('true');
    expect(sink.getAttribute('data-form-type')).toBe('other');
  });

  describe('a pointerup re-syncs when focus reached body without a focusout', () => {
    it('the focused element is removed with no focus event: a pointerup, then the timer, gives the sink focus', () => {
      const button = document.createElement('button');
      document.body.appendChild(button);
      button.focus();
      render(<PedalKeySink enabled />);
      expect(document.activeElement).toBe(button);
      // WebKit fires no focusout here: take the button out without one.
      const swallow = (e: Event) => e.stopImmediatePropagation();
      document.addEventListener('focusout', swallow, true);
      document.addEventListener('blur', swallow, true);
      button.remove();
      document.removeEventListener('focusout', swallow, true);
      document.removeEventListener('blur', swallow, true);
      act(() => { vi.runAllTimers(); });
      expect(document.activeElement).not.toBe(getSink());
      act(() => {
        document.dispatchEvent(new Event('pointerup', { bubbles: true }));
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(getSink());
    });

    it('a pointerup while a button holds focus does not move focus', () => {
      const button = document.createElement('button');
      document.body.appendChild(button);
      button.focus();
      render(<PedalKeySink enabled />);
      act(() => {
        document.dispatchEvent(new Event('pointerup', { bubbles: true }));
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(button);
    });

    it('a pointerup after a pointer press does not use the re-enabled exception', () => {
      const button = document.createElement('button');
      document.body.appendChild(button);
      render(<PedalKeySink enabled />);
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      act(() => {
        button.focus();
        document.dispatchEvent(new Event('pointerup', { bubbles: true }));
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(button);
    });
  });

  it('focuses before it sets the selection, and sets it once', () => {
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');
    const selSpy = vi.spyOn(HTMLInputElement.prototype, 'setSelectionRange');
    render(<PedalKeySink enabled />);
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(selSpy).toHaveBeenCalledTimes(1);
    expect(focusSpy.mock.invocationCallOrder[0]).toBeLessThan(selSpy.mock.invocationCallOrder[0]);
    expect(getSink().selectionStart).toBe(SINK_CARET);
  });

  describe('back from another app', () => {
    function setVisibility(state: 'visible' | 'hidden') {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    }
    afterEach(() => setVisibility('visible'));

    it('with the sink focused, a visibilitychange to visible blurs then focuses it again', () => {
      render(<PedalKeySink enabled />);
      const sink = getSink();
      expect(document.activeElement).toBe(sink);
      const order: string[] = [];
      const blur = vi.spyOn(sink, 'blur');
      const focus = vi.spyOn(sink, 'focus');
      blur.mockImplementation(function () { order.push('blur'); HTMLElement.prototype.blur.call(sink); });
      focus.mockImplementation(function (o?: FocusOptions) { order.push('focus'); HTMLElement.prototype.focus.call(sink, o); });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(order).toEqual(['blur', 'focus']);
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      act(() => { vi.runAllTimers(); });
      expect(document.activeElement).toBe(sink);
      expect(sink.selectionStart).toBe(SINK_CARET);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('an ordinary sync with the sink focused does not blur it', () => {
      render(<PedalKeySink enabled />);
      const sink = getSink();
      const blur = vi.spyOn(sink, 'blur');
      act(() => {
        window.dispatchEvent(new Event('focus'));
        document.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        vi.runAllTimers();
      });
      expect(blur).not.toHaveBeenCalled();
    });

    it('going hidden does not blur or refocus', () => {
      render(<PedalKeySink enabled />);
      const sink = getSink();
      const blur = vi.spyOn(sink, 'blur');
      setVisibility('hidden');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(blur).not.toHaveBeenCalled();
    });
  });

  describe('the re-enable transition by device', () => {
    it('no touch points: enabled false then true after a pointer, a button focused: the sink does not take focus', () => {
      setTouchPoints(0);
      const trigger = document.createElement('button');
      document.body.appendChild(trigger);
      const { rerender } = render(<PedalKeySink enabled />);
      rerender(<PedalKeySink enabled={false} />);
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      trigger.focus();
      rerender(<PedalKeySink enabled />);
      expect(document.activeElement).toBe(trigger);
      expect(document.activeElement).not.toBe(getSink());
    });

    it('touch points: enabled false then true with body focused: the sink takes focus', () => {
      const { rerender } = render(<PedalKeySink enabled />);
      rerender(<PedalKeySink enabled={false} />);
      expect(document.activeElement).toBe(document.body);
      rerender(<PedalKeySink enabled />);
      expect(document.activeElement).toBe(getSink());
    });
  });
});
