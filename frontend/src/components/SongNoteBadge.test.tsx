// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SongNoteBadge } from './SongNoteBadge';

afterEach(cleanup);

function openCard() {
  render(<SongNoteBadge band="skip the second chorus" docId="song-1" gigTargetKey="sl-1/item-1" />);
  const mark = screen.getByRole('button', { name: /Tap to read it/ });
  fireEvent.click(mark);
  const close = screen.getByRole('button', { name: 'Close the note' });
  return { mark, close };
}

describe('SongNoteBadge close button focus', () => {
  it('a pointer click (detail 1) closes the card and does not focus the mark', () => {
    const { mark, close } = openCard();
    close.focus();
    fireEvent.click(close, { detail: 1 });
    expect(screen.queryByRole('button', { name: 'Close the note' })).toBeNull();
    expect(document.activeElement).not.toBe(mark);
  });

  it('a keyboard click (detail 0) closes the card and focuses the mark', () => {
    const { mark, close } = openCard();
    close.focus();
    fireEvent.click(close, { detail: 0 });
    expect(screen.queryByRole('button', { name: 'Close the note' })).toBeNull();
    expect(document.activeElement).toBe(mark);
  });
});
