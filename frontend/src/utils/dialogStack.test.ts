// @vitest-environment happy-dom
//
// #416/#417 — the app's single modal stack. These tests pin the two behaviours
// the rest of the feature leans on: the stack is LIFO (Escape closes exactly
// one dialog, the innermost), and its listener is capture-phase with
// stopPropagation so Escape never reaches the viewers' window-bubble keyboard
// routers (PDFViewer.tsx:525, BarstockViewer.tsx:654) while a dialog is open.
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  pushDialog,
  dialogDepth,
  topDialog,
  subscribeDialogStack,
  __resetDialogStack,
} from './dialogStack';

afterEach(() => {
  __resetDialogStack();
  document.body.innerHTML = '';
});

/** A real keydown, dispatched the way a browser would: on the focused node. */
function pressKey(key: string, target: EventTarget = document): boolean {
  return target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );
}

describe('dialogStack — push/pop', () => {
  it('grows the depth and hands back the last pushed entry', () => {
    expect(dialogDepth()).toBe(0);
    expect(topDialog()).toBeNull();

    const outer = { onClose: vi.fn() };
    const inner = { onClose: vi.fn() };
    pushDialog(outer);
    expect(dialogDepth()).toBe(1);
    expect(topDialog()).toBe(outer);

    pushDialog(inner);
    expect(dialogDepth()).toBe(2);
    expect(topDialog()).toBe(inner);
  });

  it('pops via the returned remover, and removing twice is a no-op', () => {
    const outer = { onClose: vi.fn() };
    const inner = { onClose: vi.fn() };
    pushDialog(outer);
    const popInner = pushDialog(inner);

    popInner();
    expect(dialogDepth()).toBe(1);
    expect(topDialog()).toBe(outer);

    // StrictMode double-invokes effect cleanups; a second call must not eat
    // the entry that is still legitimately open underneath.
    popInner();
    expect(dialogDepth()).toBe(1);
    expect(topDialog()).toBe(outer);
  });

  it('popping a middle entry keeps the order of the rest', () => {
    const a = { onClose: vi.fn() };
    const b = { onClose: vi.fn() };
    const c = { onClose: vi.fn() };
    const popA = pushDialog(a);
    const popB = pushDialog(b);
    const popC = pushDialog(c);

    popB();
    expect(dialogDepth()).toBe(2);
    expect(topDialog()).toBe(c);

    popC();
    expect(dialogDepth()).toBe(1);
    expect(topDialog()).toBe(a);

    popA();
    expect(dialogDepth()).toBe(0);
    expect(topDialog()).toBeNull();
  });

  // React runs child effects before parent effects, so a dialog rendered
  // inside another one in the same pass registers FIRST. Arrival order alone
  // would put the container on top and hand it the Escape meant for the dialog
  // it contains.
  it('puts a dialog underneath the one it contains, whatever the arrival order', () => {
    const outerPanel = document.createElement('div');
    const innerPanel = document.createElement('div');
    outerPanel.appendChild(innerPanel);
    document.body.appendChild(outerPanel);

    const inner = { onClose: vi.fn(), panel: innerPanel };
    const outer = { onClose: vi.fn(), panel: outerPanel };
    pushDialog(inner);
    pushDialog(outer);

    expect(topDialog()).toBe(inner);
  });

  it('still stacks two unrelated panels by arrival order', () => {
    const first = document.createElement('div');
    const second = document.createElement('div');
    document.body.append(first, second);

    const a = { onClose: vi.fn(), panel: first };
    const b = { onClose: vi.fn(), panel: second };
    pushDialog(a);
    pushDialog(b);

    expect(topDialog()).toBe(b);
  });
});

describe('dialogStack — subscribers', () => {
  it('fires on push and on pop, and unsubscribing stops it', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeDialogStack(listener);

    const pop = pushDialog({ onClose: vi.fn() });
    expect(listener).toHaveBeenCalledTimes(1);

    pop();
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    pushDialog({ onClose: vi.fn() });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('dialogStack — Escape', () => {
  it('closes only the top dialog', () => {
    const outer = { onClose: vi.fn() };
    const inner = { onClose: vi.fn() };
    pushDialog(outer);
    pushDialog(inner);

    pressKey('Escape');

    expect(inner.onClose).toHaveBeenCalledTimes(1);
    expect(outer.onClose).not.toHaveBeenCalled();
  });

  it('closes the next one down on the following Escape', () => {
    const outer = { onClose: vi.fn() };
    pushDialog(outer);
    // A real dialog pops itself from its unmount cleanup; model that here.
    const inner = { onClose: vi.fn(() => popInner()) };
    const popInner = pushDialog(inner);

    pressKey('Escape');
    expect(inner.onClose).toHaveBeenCalledTimes(1);
    expect(outer.onClose).not.toHaveBeenCalled();

    pressKey('Escape');
    expect(inner.onClose).toHaveBeenCalledTimes(1);
    expect(outer.onClose).toHaveBeenCalledTimes(1);
  });

  it('does nothing and does not throw with an empty stack', () => {
    expect(() => pressKey('Escape')).not.toThrow();

    // Also after the stack has been emptied — the listener is uninstalled, and
    // a stray Escape must stay harmless.
    const entry = { onClose: vi.fn() };
    const pop = pushDialog(entry);
    pop();
    expect(() => pressKey('Escape')).not.toThrow();
    expect(entry.onClose).not.toHaveBeenCalled();
  });

  it('ignores every other key', () => {
    const entry = { onClose: vi.fn() };
    pushDialog(entry);

    pressKey('Enter');
    pressKey('Tab');
    pressKey('a');
    pressKey('esc');

    expect(entry.onClose).not.toHaveBeenCalled();
  });

  it('preventDefault()s the Escape it consumes', () => {
    pushDialog({ onClose: vi.fn() });
    // dispatchEvent returns false once preventDefault() has been called.
    expect(pressKey('Escape')).toBe(false);
  });

  it('keeps the Escape out of bubble-phase listeners while a dialog is open', () => {
    // The regression this guards: PDFViewer/BarstockViewer register their
    // keyboard routers on `window` in the BUBBLE phase. The stack's listener
    // is capture-phase on `document`, so stopPropagation() there stops the
    // event before it ever reaches them.
    //
    // The event is dispatched on a child node (as a real keydown is, on the
    // focused element) rather than on `document` itself: listeners on the
    // event's own target all run at AT_TARGET, and stopPropagation — unlike
    // stopImmediatePropagation — never suppresses same-node listeners.
    const focused = document.createElement('button');
    document.body.appendChild(focused);

    const documentBubble = vi.fn();
    const windowBubble = vi.fn();
    document.addEventListener('keydown', documentBubble);
    window.addEventListener('keydown', windowBubble);

    const entry = { onClose: vi.fn() };
    pushDialog(entry);
    pressKey('Escape', focused);

    expect(entry.onClose).toHaveBeenCalledTimes(1);
    expect(documentBubble).not.toHaveBeenCalled();
    expect(windowBubble).not.toHaveBeenCalled();

    // With no dialog open the same event flows through untouched.
    __resetDialogStack();
    pressKey('Escape', focused);
    expect(documentBubble).toHaveBeenCalledTimes(1);
    expect(windowBubble).toHaveBeenCalledTimes(1);

    document.removeEventListener('keydown', documentBubble);
    window.removeEventListener('keydown', windowBubble);
  });
});
