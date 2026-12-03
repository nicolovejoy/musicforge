// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { Group } from '@/types/group';
import { BandQRModal } from './BandQRModal';
import { __resetDialogStack } from '@/utils/dialogStack';

// The QR bitmap itself is not what this file is about — the modal's chrome is
// (#416). `qrcode` draws through a canvas happy-dom does not implement, so the
// real module would only ever hand back the error state here.
const toDataURL = vi.fn<(text: string, opts?: unknown) => Promise<string>>(() => Promise.resolve('data:image/png;base64,x'));
vi.mock('qrcode', () => ({
  default: { toDataURL: (text: string, opts?: unknown) => toDataURL(text, opts) },
}));

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

const group: Group = {
  id: 'g1',
  name: 'The Bebop Trio',
  code: 'bebop-monk-cool',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

describe('BandQRModal', () => {
  // #416
  it('is a modal dialog labelled by the band name', () => {
    render(<BandQRModal group={group} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(screen.getByText('The Bebop Trio').id);
  });

  it('moves focus into the panel on open', () => {
    render(<BandQRModal group={group} onClose={() => {}} />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  // The component used to own a `window` keydown listener; the modal stack
  // (utils/dialogStack.ts) owns Escape now, and must fire onClose exactly once.
  it('closes on Escape, once (via the modal stack)', () => {
    const onClose = vi.fn();
    render(<BandQRModal group={group} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ignores other keys', () => {
    const onClose = vi.fn();
    render(<BandQRModal group={group} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'a' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on Done', () => {
    const onClose = vi.fn();
    render(<BandQRModal group={group} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still shows the join link and the copy button', () => {
    render(<BandQRModal group={group} onClose={() => {}} />);
    expect((screen.getByLabelText('Band join link') as HTMLInputElement).value).toContain('/join/bebop-monk-cool');
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
  });

  // #420: the QR and the link under it carry the lowercase code, the same
  // string the invite text carries, even for a code stored with capitals.
  it('encodes the lowercase join link in the QR and the link field', () => {
    toDataURL.mockClear();
    render(<BandQRModal group={{ ...group, name: 'Smoke Swing', code: 'SWING' }} onClose={() => {}} />);
    const url = `${window.location.origin}/join/swing`;
    expect((screen.getByLabelText('Band join link') as HTMLInputElement).value).toBe(url);
    expect(toDataURL).toHaveBeenCalledWith(url, expect.anything());
  });
});
