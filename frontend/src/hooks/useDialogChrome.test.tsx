// @vitest-environment happy-dom
//
// #416 — the hook every App-level modal calls. The wrap-around arithmetic is
// already pinned in utils/dialogChromeLogic.test.ts; what this file pins is the
// wiring: focus moves in on mount, Tab cannot leave, Escape reaches the stack
// (and only the top dialog), and focus goes back where it came from on unmount.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useDialogChrome } from './useDialogChrome';
import { dialogDepth, __resetDialogStack } from '@/utils/dialogStack';

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

/** A throwaway dialog: a panel div, the hook, and three focusable children. */
function Dialog({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogChrome(panelRef, onClose);
  return (
    <div ref={panelRef} data-testid="panel">
      {children ?? (
        <>
          <button>first</button>
          <button>second</button>
          <button>third</button>
        </>
      )}
    </div>
  );
}

/**
 * An opener that really opens the dialog, so the hook sees it as the previously
 * focused element — plus a way to unmount the opener and the dialog together.
 */
function Harness({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const [openerMounted, setOpenerMounted] = useState(true);
  return (
    <>
      {openerMounted && (
        <button data-testid="opener" onClick={() => setOpen(true)}>
          Open
        </button>
      )}
      <button data-testid="close-dialog" onClick={() => setOpen(false)}>
        close dialog
      </button>
      <button
        data-testid="close-both"
        onClick={() => {
          setOpenerMounted(false);
          setOpen(false);
        }}
      >
        close both
      </button>
      {open && <Dialog onClose={onClose} />}
    </>
  );
}

describe('useDialogChrome — focus on mount', () => {
  it('focuses the first focusable child', () => {
    render(<Dialog onClose={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByText('first'));
  });

  it('focuses the panel itself, with tabIndex -1, when nothing inside can take focus', () => {
    render(
      <Dialog onClose={vi.fn()}>
        <p>just words</p>
      </Dialog>,
    );
    const panel = screen.getByTestId('panel');
    expect(document.activeElement).toBe(panel);
    expect(panel.tabIndex).toBe(-1);
  });
});

describe('useDialogChrome — Tab trap', () => {
  it('wraps forward from the last child to the first', () => {
    render(<Dialog onClose={vi.fn()} />);
    const last = screen.getByText('third');
    last.focus();

    fireEvent.keyDown(last, { key: 'Tab' });

    expect(document.activeElement).toBe(screen.getByText('first'));
  });

  it('wraps backward from the first child to the last', () => {
    render(<Dialog onClose={vi.fn()} />);
    const first = screen.getByText('first');
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });

    expect(document.activeElement).toBe(screen.getByText('third'));
  });

  it('steps forward through the middle of the list', () => {
    render(<Dialog onClose={vi.fn()} />);
    fireEvent.keyDown(screen.getByText('first'), { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByText('second'));
  });

  it('leaves other keys alone', () => {
    render(<Dialog onClose={vi.fn()} />);
    const first = screen.getByText('first');
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(first);
  });
});

describe('useDialogChrome — nested Tab (#465)', () => {
  /** Outer dialog whose panel contains a second dialog, mounted a render
   * later so the two mount effects don't race for initial focus (that race
   * is a separate concern from the bug under test). */
  function OuterWithNestedInner({
    outerClose,
    innerClose,
  }: {
    outerClose: () => void;
    innerClose: () => void;
  }) {
    const [innerOpen, setInnerOpen] = useState(false);
    const outerPanelRef = useRef<HTMLDivElement>(null);
    useDialogChrome(outerPanelRef, outerClose);
    return (
      <div ref={outerPanelRef} data-testid="outer-panel">
        <button>outer first</button>
        <button onClick={() => setInnerOpen(true)}>open inner</button>
        {innerOpen && (
          <Dialog onClose={innerClose}>
            <button>inner first</button>
            <button>inner second</button>
            <button>inner third</button>
          </Dialog>
        )}
      </div>
    );
  }

  it('a Tab handled by the inner dialog does not also advance in the outer one', () => {
    render(<OuterWithNestedInner outerClose={vi.fn()} innerClose={vi.fn()} />);
    fireEvent.click(screen.getByText('open inner'));

    // The inner dialog's mount effect focused its own first child.
    expect(document.activeElement).toBe(screen.getByText('inner first'));

    fireEvent.keyDown(screen.getByText('inner first'), { key: 'Tab' });

    // One Tab press must move focus by exactly one element — to the inner
    // dialog's second child — not two (which is what happens when the outer
    // panel's listener also handles the same bubbling event).
    expect(document.activeElement).toBe(screen.getByText('inner second'));
  });
});

describe('useDialogChrome — Escape', () => {
  it('calls onClose exactly once', () => {
    const onClose = vi.fn();
    render(<Dialog onClose={onClose} />);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes only the inner dialog when two are open', () => {
    const outerClose = vi.fn();
    const innerClose = vi.fn();
    render(
      <>
        <Dialog onClose={outerClose}>
          <button>outer button</button>
        </Dialog>
        <Dialog onClose={innerClose}>
          <button>inner button</button>
        </Dialog>
      </>,
    );
    expect(dialogDepth()).toBe(2);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(innerClose).toHaveBeenCalledTimes(1);
    expect(outerClose).not.toHaveBeenCalled();
  });

  it('re-renders do not re-register the dialog, and Escape reaches the latest onClose', () => {
    // The reason onClose is read through a ref: a new closure identity per
    // render must not pop and re-push the entry, which would reorder the stack
    // on every keystroke typed inside the panel.
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Dialog onClose={first} />);
    expect(dialogDepth()).toBe(1);

    rerender(<Dialog onClose={second} />);
    expect(dialogDepth()).toBe(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('useDialogChrome — unmount', () => {
  it('pops itself off the stack', () => {
    const { unmount } = render(<Dialog onClose={vi.fn()} />);
    expect(dialogDepth()).toBe(1);

    unmount();

    expect(dialogDepth()).toBe(0);
  });

  it('returns focus to the opener when it is still in the document', () => {
    render(<Harness onClose={vi.fn()} />);
    const opener = screen.getByTestId('opener');
    opener.focus();

    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByText('first'));

    fireEvent.click(screen.getByTestId('close-dialog'));

    expect(document.activeElement).toBe(opener);
    expect(dialogDepth()).toBe(0);
  });

  it('does not throw when the opener has been removed from the document', () => {
    render(<Harness onClose={vi.fn()} />);
    const opener = screen.getByTestId('opener');
    opener.focus();
    fireEvent.click(opener);
    expect(dialogDepth()).toBe(1);

    expect(() => fireEvent.click(screen.getByTestId('close-both'))).not.toThrow();

    expect(screen.queryByTestId('opener')).toBeNull();
    expect(document.contains(opener)).toBe(false);
    expect(dialogDepth()).toBe(0);
  });
});

describe('useDialogChrome — non-modal (#760, docked Chart Options)', () => {
  /** A side panel beside the content: focus moves in and back, nothing else. */
  function SidePanel({ modal = false, onClose = vi.fn() }: { modal?: boolean; onClose?: () => void }) {
    const panelRef = useRef<HTMLDivElement>(null);
    useDialogChrome(panelRef, onClose, { modal });
    return (
      <div ref={panelRef} data-testid="panel">
        <button>first</button>
        <button>last</button>
      </div>
    );
  }

  function SideHarness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button data-testid="opener" onClick={() => setOpen(true)}>Open</button>
        <button data-testid="close-panel" onClick={() => setOpen(false)}>close</button>
        {open && <SidePanel />}
      </>
    );
  }

  it('focuses the first focusable child on mount', () => {
    render(<SidePanel />);
    expect(document.activeElement).toBe(screen.getByText('first'));
  });

  it('is not on the modal stack, so Escape stays with its owner', () => {
    const onClose = vi.fn();
    render(<SidePanel onClose={onClose} />);
    expect(dialogDepth()).toBe(0);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not trap Tab: the last child lets the browser move focus on', () => {
    render(<SidePanel />);
    const last = screen.getByText('last');
    last.focus();
    // fireEvent returns false when a listener called preventDefault.
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it('returns focus to the opener on unmount', () => {
    render(<SideHarness />);
    const opener = screen.getByTestId('opener');
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByText('first'));
    fireEvent.click(screen.getByTestId('close-panel'));
    expect(document.activeElement).toBe(opener);
  });

  it('switching modal → non-modal while open leaves the stack and stops trapping', () => {
    const { rerender } = render(<SidePanel modal />);
    expect(dialogDepth()).toBe(1);
    rerender(<SidePanel modal={false} />);
    expect(dialogDepth()).toBe(0);
    const last = screen.getByText('last');
    last.focus();
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(true);
    rerender(<SidePanel modal />);
    expect(dialogDepth()).toBe(1);
    const first = screen.getByText('first');
    expect(fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(last);
  });
});

describe('useDialogChrome — focus the user moved elsewhere (#760)', () => {
  it('a control focused outside the panel keeps focus when the dialog closes', () => {
    function Outside() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button data-testid="opener" onClick={() => setOpen(true)}>Open</button>
          <button data-testid="elsewhere" onClick={() => setOpen(false)}>elsewhere</button>
          {open && <Dialog onClose={vi.fn()} />}
        </>
      );
    }
    render(<Outside />);
    const opener = screen.getByTestId('opener');
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByText('first'));
    const elsewhere = screen.getByTestId('elsewhere');
    elsewhere.focus();
    fireEvent.click(elsewhere);
    expect(document.activeElement).toBe(elsewhere);
  });
});
