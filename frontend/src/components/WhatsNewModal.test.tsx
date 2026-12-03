// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { CatalogChanges } from '@/hooks/useWhatsNew';
import { WhatsNewModal } from './WhatsNewModal';
import { __resetDialogStack } from '@/utils/dialogStack';

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

const noChanges: CatalogChanges = { newSongs: [], updatedSongs: [] };

describe('WhatsNewModal', () => {
  // #416
  it('is a modal dialog labelled by its heading', () => {
    render(<WhatsNewModal changes={noChanges} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(screen.getByText('Updated Charts').id);
  });

  // The hook moves focus to the first focusable (the X) and the component's own
  // effect — declared after the hook call, so it runs second — pulls it onto
  // "Got it". This assertion is what pins that order.
  it('leaves initial focus on Got it, not on the X', () => {
    render(<WhatsNewModal changes={noChanges} onClose={() => {}} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Got it' }));
  });

  it('closes on Escape, once (via the modal stack)', () => {
    const onClose = vi.fn();
    render(<WhatsNewModal changes={noChanges} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Enter was never handled by the container on purpose: the focused "Got it"
  // button fires its own click, so a wrapper branch would close twice.
  it('closes once on Enter with Got it focused', () => {
    const onClose = vi.fn();
    render(<WhatsNewModal changes={noChanges} onClose={onClose} />);
    const gotIt = screen.getByRole('button', { name: 'Got it' });
    fireEvent.keyDown(gotIt, { key: 'Enter' });
    fireEvent.click(gotIt);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on the X and on Got it', () => {
    const onClose = vi.fn();
    render(<WhatsNewModal changes={noChanges} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('still lists the changed songs', () => {
    const changes: CatalogChanges = {
      newSongs: [{ title: 'Blue in Green', default_key: 'bf' }],
      updatedSongs: [],
    };
    render(<WhatsNewModal changes={changes} onClose={() => {}} />);
    expect(screen.getByText('New Songs (1)')).toBeTruthy();
    expect(screen.getByText('Blue in Green')).toBeTruthy();
  });
});
