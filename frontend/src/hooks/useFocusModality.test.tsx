// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import { useFocusModality } from './useFocusModality';

afterEach(() => { cleanup(); document.body.innerHTML = ''; });

function button(): HTMLButtonElement {
  const b = document.createElement('button');
  document.body.appendChild(b);
  return b;
}

// #309 C1: the modality that moved focus onto an element is stamped on
// focusin and read back at Space keydown — a later key press must not
// re-stamp it (that is exactly the :focus-visible trap).
describe('useFocusModality', () => {
  it('pointerdown then focus → pointer, and a later keydown does not change it', () => {
    const { result } = renderHook(() => useFocusModality());
    const b = button();
    b.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    b.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(result.current(b)).toBe('pointer');
  });

  it('keydown (Tab) then focus → keyboard', () => {
    const { result } = renderHook(() => useFocusModality());
    const b = button();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    b.focus();
    expect(result.current(b)).toBe('keyboard');
  });

  it('Tab to a button, then click the same (already focused) button → pointer', () => {
    const { result } = renderHook(() => useFocusModality());
    const b = button();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    b.focus();
    b.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(result.current(b)).toBe('pointer');
  });

  it('Shift+Tab then focus → keyboard', () => {
    const { result } = renderHook(() => useFocusModality());
    const b = button();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    b.focus();
    expect(result.current(b)).toBe('keyboard');
  });

  // Final review I-2: only Tab / Shift+Tab is keyboard ARRIVAL. A focus that
  // follows any other key — useDialogChrome restoring the opener after Escape
  // is the case that bit — must not stamp keyboard, or the next Space
  // re-opens the modal instead of pausing the metronome, forever.
  it('a mouse-opened trigger keeps its pointer stamp when Escape restores focus to it', () => {
    const { result } = renderHook(() => useFocusModality());
    const trigger = button();
    const close = button();
    trigger.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    trigger.focus();
    close.focus(); // the dialog's initial focus
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    trigger.focus(); // programmatic restore
    expect(result.current(trigger)).toBe('pointer');
  });

  it('a Tabbed-to trigger keeps its keyboard stamp through a Space-open and Escape-close', () => {
    const { result } = renderHook(() => useFocusModality());
    const trigger = button();
    const close = button();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    trigger.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    close.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    trigger.focus();
    expect(result.current(trigger)).toBe('keyboard');
  });

  // #760: arrowing through the open ⋯ menu is the user navigating to a row,
  // so Space on that row is its activation (#309), as after a Tab.
  it('ArrowDown / ArrowUp then focus → keyboard', () => {
    const { result } = renderHook(() => useFocusModality());
    const a = button();
    const b = button();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    a.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    b.focus();
    expect(result.current(a)).toBe('keyboard');
    expect(result.current(b)).toBe('keyboard');
  });

  it('a focus after a non-Tab key on an unstamped element → pointer, not keyboard', () => {
    const { result } = renderHook(() => useFocusModality());
    const b = button();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    b.focus();
    expect(result.current(b)).toBe('pointer');
  });

  it('a pointer arrival re-stamps an element that was keyboard-stamped earlier', () => {
    const { result } = renderHook(() => useFocusModality());
    const b = button();
    const other = button();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    b.focus();
    other.focus();
    b.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    b.focus();
    expect(result.current(b)).toBe('pointer');
  });

  it('an element focused before the hook mounted → null', () => {
    const b = button();
    b.focus();
    const { result } = renderHook(() => useFocusModality());
    expect(result.current(b)).toBeNull();
    expect(result.current(null)).toBeNull();
  });

  it('stops listening on unmount', () => {
    const { result, unmount } = renderHook(() => useFocusModality());
    const read = result.current;
    unmount();
    const b = button();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    b.focus();
    expect(read(b)).toBeNull();
  });
});
