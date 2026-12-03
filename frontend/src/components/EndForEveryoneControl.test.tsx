// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EndForEveryoneControl } from './EndForEveryoneControl';

afterEach(cleanup);

const names = ['Nico', 'Eric', 'Pseudo Nico'];

function open(onConfirm = vi.fn().mockResolvedValue(undefined)) {
  render(<EndForEveryoneControl names={names} onConfirm={onConfirm} />);
  fireEvent.click(screen.getByRole('button', { name: 'End for everyone' }));
  return onConfirm;
}

describe('EndForEveryoneControl (#55)', () => {
  it('asks first: no end on the first tap', () => {
    const onConfirm = open();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'End this session for everyone?' })).toBeTruthy();
  });

  it('lists every participant by name, the leader marked, and says it ends for everyone including the leader', () => {
    open();
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('This ends the session for everyone in it, including the leader.');
    const items = Array.from(dialog.querySelectorAll('li')).map((li) => li.textContent);
    expect(items).toEqual(['Nico (leader)', 'Eric', 'Pseudo Nico']);
  });

  it('Cancel closes it without ending', () => {
    const onConfirm = open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Escape closes it without ending (dialogStack)', () => {
    const onConfirm = open();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('End for everyone in the dialog confirms once', async () => {
    const onConfirm = open();
    const confirm = screen.getAllByRole('button', { name: 'End for everyone' }).find((b) => b.closest('[role="dialog"]'));
    fireEvent.click(confirm!);
    fireEvent.click(confirm!);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  });
});
