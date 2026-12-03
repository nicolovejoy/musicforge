// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { DraftDeleteButton } from './DraftDeleteButton';

/**
 * #449: the armed state must be VISIBLE. The old button only changed its
 * `title`, which never shows on touch, so on an iPad the first tap read as
 * a no-op. These cases pin the text, the accessible names, the two-tap
 * contract, and that the tap never reaches the draft card behind it.
 */
afterEach(cleanup);

describe('DraftDeleteButton (#449)', () => {
  it('unarmed: icon only; the first tap arms and never deletes', () => {
    const onArm = vi.fn();
    const onDelete = vi.fn();
    render(<DraftDeleteButton armed={false} source="firestore" onArm={onArm} onDelete={onDelete} />);
    expect(screen.queryByText('Tap again to delete')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete draft' }));
    expect(onArm).toHaveBeenCalledTimes(1);
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('armed: shows "Tap again to delete" as visible text; the second tap deletes', () => {
    const onArm = vi.fn();
    const onDelete = vi.fn();
    render(<DraftDeleteButton armed source="firestore" onArm={onArm} onDelete={onDelete} />);
    expect(screen.getByText('Tap again to delete')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to delete' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onArm).not.toHaveBeenCalled();
  });

  it('the tap does not reach the card behind the button', () => {
    const onCard = vi.fn();
    render(
      <div onClick={onCard}>
        <DraftDeleteButton armed={false} source="firestore" onArm={() => {}} onDelete={() => {}} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete draft' }));
    expect(onCard).not.toHaveBeenCalled();
  });

  it('#477: armed Drive draft names Drive Trash instead of the generic delete wording', () => {
    const onArm = vi.fn();
    const onDelete = vi.fn();
    render(<DraftDeleteButton armed source="drive" onArm={onArm} onDelete={onDelete} />);
    expect(screen.getByText('Tap again to move to Drive Trash')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to move to Drive Trash' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onArm).not.toHaveBeenCalled();
  });
});
