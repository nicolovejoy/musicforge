// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ChartOptionsFrame } from './ChartOptionsFrame';
import { dialogDepth, __resetDialogStack } from '@/utils/dialogStack';
import { CHART_OPTIONS_MODAL_LAYER } from '@/utils/viewerToolbarLogic';

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

const base = { songTitle: 'All of Me', error: null, onClose: () => {} };

describe('ChartOptionsFrame Close button during a re-render', () => {
  it('stays disabled in the modal layout while generating (#301)', () => {
    render(<ChartOptionsFrame {...base} isGenerating><div /></ChartOptionsFrame>);
    expect((screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('stays enabled in the docked layout while generating, like a chart tap (#752, #302)', () => {
    render(<ChartOptionsFrame {...base} isGenerating docked><div /></ChartOptionsFrame>);
    expect((screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('ChartOptionsFrame layer', () => {
  it('the modal is on the layer over the viewer toolbar, with an opaque panel', () => {
    const { container } = render(<ChartOptionsFrame {...base} isGenerating={false}><div /></ChartOptionsFrame>);
    const frame = container.querySelector('[data-chart-options-frame]')!;
    expect(frame.classList.contains(CHART_OPTIONS_MODAL_LAYER)).toBe(true);
    expect(frame.classList.contains('z-50')).toBe(false);
    expect(screen.getByRole('dialog').classList.contains('bg-panel')).toBe(true);
  });

  it('docked beside the chart it keeps z-50: it lies beside the toolbar, not over it', () => {
    const { container } = render(<ChartOptionsFrame {...base} isGenerating={false} docked><div /></ChartOptionsFrame>);
    const frame = container.querySelector('[data-chart-options-frame]')!;
    expect(frame.classList.contains('z-50')).toBe(true);
    expect(frame.classList.contains(CHART_OPTIONS_MODAL_LAYER)).toBe(false);
  });
});

/** The viewer's key chip and the frame it opens, with three controls inside. */
function Viewer({ docked = false, onClose }: { docked?: boolean; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const close = onClose ?? (() => setOpen(false));
  return (
    <>
      <button onClick={() => setOpen(true)}>Chart Options</button>
      <button onClick={() => setOpen(false)}>outside close</button>
      <button>after</button>
      {open && (
        <ChartOptionsFrame {...base} onClose={close} isGenerating={false} docked={docked}>
          <button>C</button>
          <button>G</button>
        </ChartOptionsFrame>
      )}
    </>
  );
}

function openFromChip() {
  const chip = screen.getByRole('button', { name: 'Chart Options' });
  chip.focus();
  fireEvent.click(chip);
  return chip;
}

const frame = () => document.querySelector('[data-chart-options-frame]')!;

describe('ChartOptionsFrame focus, modal layout (#760)', () => {
  it('is a modal dialog named by the song title', () => {
    render(<Viewer />);
    openFromChip();
    const dialog = screen.getByRole('dialog', { name: 'All of Me' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialogDepth()).toBe(1);
  });

  it('moves focus inside on open, to the Close button', () => {
    render(<Viewer />);
    openFromChip();
    expect(frame().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });

  it('Tab from the last focusable wraps to the first', () => {
    render(<Viewer />);
    openFromChip();
    const last = screen.getByRole('button', { name: 'G' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });

  it('Shift+Tab from the first focusable wraps to the last', () => {
    render(<Viewer />);
    openFromChip();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'G' }));
  });

  it('closing returns focus to the key chip', () => {
    render(<Viewer />);
    const chip = openFromChip();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it('Escape closes it through the modal stack, exactly once', () => {
    let closes = 0;
    function Counting() {
      const [open, setOpen] = useState(true);
      return open ? (
        <ChartOptionsFrame {...base} isGenerating={false} onClose={() => { closes += 1; setOpen(false); }}>
          <button>C</button>
        </ChartOptionsFrame>
      ) : null;
    }
    render(<Counting />);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(closes).toBe(1);
    expect(frame()).toBeNull();
    expect(dialogDepth()).toBe(0);
  });
});

describe('ChartOptionsFrame focus, docked layout (#760)', () => {
  it('is a complementary region, not a modal dialog, and not on the modal stack', () => {
    render(<Viewer docked />);
    openFromChip();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('complementary', { name: 'Chart Options panel' })).toBeTruthy();
    expect(frame().querySelector('[aria-modal]')).toBeNull();
    expect(dialogDepth()).toBe(0);
  });

  it('moves focus inside on open', () => {
    render(<Viewer docked />);
    openFromChip();
    expect(frame().contains(document.activeElement)).toBe(true);
  });

  it('Tab from the last focusable is not trapped', () => {
    render(<Viewer docked />);
    openFromChip();
    const last = screen.getByRole('button', { name: 'G' });
    last.focus();
    // true: no listener prevented the default, so the browser moves focus on.
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it('closing returns focus to the key chip', () => {
    render(<Viewer docked />);
    const chip = openFromChip();
    fireEvent.click(screen.getByRole('button', { name: 'outside close' }));
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(chip);
  });
});
