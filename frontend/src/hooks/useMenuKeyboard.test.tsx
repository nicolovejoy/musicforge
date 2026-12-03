// @vitest-environment happy-dom
//
// #760 — the viewers' ⋯ menu from the keyboard. The movement rules are pinned
// in utils/dialogChromeLogic.test.ts (menuFocusTarget); this file pins the
// wiring: keys on the trigger and in the menu move focus, and closing the
// menu with focus inside it puts focus back on the trigger.
import { describe, it, expect, afterEach } from 'vitest';
import { useRef, useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useMenuKeyboard } from './useMenuKeyboard';

afterEach(cleanup);

function Toolbar() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useMenuKeyboard(open, triggerRef, menuRef);
  return (
    <>
      <div>
        <button ref={triggerRef} onClick={() => setOpen(o => !o)} aria-label="More options" />
        {open && (
          <div ref={menuRef}>
            <button>Metronome</button>
            <button>Print</button>
          </div>
        )}
      </div>
      <button onClick={() => setOpen(false)}>outside</button>
    </>
  );
}

function openMenu() {
  const trigger = screen.getByRole('button', { name: 'More options' });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

describe('useMenuKeyboard', () => {
  it('ArrowDown on the trigger enters the menu; arrows then step and wrap', () => {
    render(<Toolbar />);
    const trigger = openMenu();
    expect(fireEvent.keyDown(trigger, { key: 'ArrowDown' })).toBe(false);
    expect(document.activeElement).toBe(screen.getByText('Metronome'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByText('Print'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByText('Metronome'));
  });

  it('Tab from the last row comes back to the trigger instead of leaving', () => {
    render(<Toolbar />);
    const trigger = openMenu();
    const last = screen.getByText('Print');
    last.focus();
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('closing with focus on a row puts focus back on the trigger', () => {
    render(<Toolbar />);
    const trigger = openMenu();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByText('Metronome'));
    // The viewer's router closes the menu on Escape; here the trigger does.
    fireEvent.click(trigger);
    expect(screen.queryByText('Metronome')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('a control focused outside the menu keeps its focus when the menu closes', () => {
    render(<Toolbar />);
    openMenu();
    const outside = screen.getByText('outside');
    outside.focus();
    fireEvent.click(outside);
    expect(document.activeElement).toBe(outside);
  });

  it('a closed menu leaves the keys alone', () => {
    render(<Toolbar />);
    const trigger = screen.getByRole('button', { name: 'More options' });
    trigger.focus();
    expect(fireEvent.keyDown(trigger, { key: 'ArrowDown' })).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });
});
