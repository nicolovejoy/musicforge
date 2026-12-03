// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen, act } from '@testing-library/react';
import { useNoteFailureRepaint, useNoteFailureWarning } from './useNoteFailureWarning';
import {
  clearNoteFailure,
  hasNoteFailure,
  holdNoteFailure,
  resetNoteFailures,
  type NoteFailureQuery,
} from '@/services/noteFailures';

/**
 * The half of decision N3 that no pure test can reach: the mark has to APPEAR,
 * on chrome that is not inside the editor, in the frame the rejection settles.
 *
 * A held failure is stored in a module-scoped Map (it has to outlive the editor
 * component — see noteFailures.ts), and React does not re-render for a mutation
 * it cannot see. Without the subscription the predicate would be correct and the
 * icon would still be silent until something else happened to repaint it, which
 * is indistinguishable from not having built the feature.
 */

const MINE: NoteFailureQuery[] = [{ key: 'mine:song-1', stored: '' }];

function Probe({ queries }: { queries: NoteFailureQuery[] }) {
  const warned = useNoteFailureWarning(queries);
  return <div data-testid="warned">{warned ? 'yes' : 'no'}</div>;
}

function RowProbe() {
  useNoteFailureRepaint();
  // What a list does: subscribe once, ask per row.
  return (
    <div data-testid="warned">
      {hasNoteFailure([{ key: 'band:sl-1/item-1', stored: '' }]) ? 'yes' : 'no'}
    </div>
  );
}

afterEach(() => {
  cleanup();
  resetNoteFailures();
});

describe('useNoteFailureWarning', () => {
  it('repaints when a hold appears and again when it clears', () => {
    render(<Probe queries={MINE} />);
    expect(screen.getByTestId('warned').textContent).toBe('no');

    act(() => holdNoteFailure('mine:song-1', 'capo 3', ''));
    expect(screen.getByTestId('warned').textContent).toBe('yes');

    act(() => clearNoteFailure('mine:song-1'));
    expect(screen.getByTestId('warned').textContent).toBe('no');
  });

  it('stays quiet for a hold on a target it did not ask about', () => {
    render(<Probe queries={MINE} />);
    act(() => holdNoteFailure('band:sl-1/item-1', 'Eric takes the bridge', ''));
    expect(screen.getByTestId('warned').textContent).toBe('no');
  });

  it('sees a hold that was already there when it mounted', () => {
    // The ordinary case for the PDF badge: the write was refused, the reader
    // closed the panel, and the badge mounts afterwards.
    holdNoteFailure('mine:song-1', 'capo 3', '');
    render(<Probe queries={MINE} />);
    expect(screen.getByTestId('warned').textContent).toBe('yes');
  });
});

describe('useNoteFailureRepaint', () => {
  it('repaints a list that asks per row', () => {
    render(<RowProbe />);
    expect(screen.getByTestId('warned').textContent).toBe('no');
    act(() => holdNoteFailure('band:sl-1/item-1', 'Eric takes the bridge', ''));
    expect(screen.getByTestId('warned').textContent).toBe('yes');
  });
});
