// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { INSTRUMENTS } from '@/types/catalog';
import { InstrumentPickerModal } from './InstrumentPickerModal';
import { __resetDialogStack } from '@/utils/dialogStack';

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

const piano = INSTRUMENTS.find(i => i.id === 'piano')!;

describe('InstrumentPickerModal', () => {
  // #416
  it('is a modal dialog labelled by its heading', () => {
    render(<InstrumentPickerModal currentInstrument={piano} onSelect={async () => {}} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(screen.getByText('Change Instrument').id);
  });

  it('moves focus into the panel on open', () => {
    render(<InstrumentPickerModal currentInstrument={piano} onSelect={async () => {}} onClose={() => {}} />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  // The X had no accessible name at all, which made the focus trap's first
  // stop unannounceable.
  it('gives the close (X) button an accessible name', () => {
    const onClose = vi.fn();
    render(<InstrumentPickerModal currentInstrument={piano} onSelect={async () => {}} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape, once (via the modal stack)', () => {
    const onClose = vi.fn();
    render(<InstrumentPickerModal currentInstrument={piano} onSelect={async () => {}} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still lists the instrument groups', () => {
    render(<InstrumentPickerModal currentInstrument={piano} onSelect={async () => {}} onClose={() => {}} />);
    expect(screen.getByText('Concert Pitch (C)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Trumpet' })).toBeTruthy();
  });
});

it('outlines the selected instrument without outlining its alternatives', () => {
  render(<InstrumentPickerModal currentInstrument={piano} onSelect={async () => {}} onClose={() => {}} />);
  expect(screen.getByRole('button', { name: 'Piano' }).classList.contains('outline-accent-strong')).toBe(true);
  expect(screen.getByRole('button', { name: 'Trumpet' }).classList.contains('outline-accent-strong')).toBe(false);
});
