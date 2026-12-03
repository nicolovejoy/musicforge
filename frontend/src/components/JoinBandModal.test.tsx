// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { JoinBandModal } from './JoinBandModal';
import { getGroupByCode } from '@/services/groupService';
import { GroupLookupFailedError } from '@/services/groupLookupLogic';
import { JoinUnconfirmedError, GROUP_JOIN_UNCONFIRMED_MESSAGE } from '@/services/groupJoinLogic';
import type { Group } from '@/types/group';

/**
 * The iPad join-QR hang (2026-08-24 incident handoff): scanning a band QR on
 * flaky wifi left this modal on "Looking up band..." forever. What these pin
 * is that no lookup outcome leaves the spinner up, and that a code that does
 * not exist reads differently from a lookup that never answered.
 */

const joinGroup = vi.fn();

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [], joinGroup }),
}));

vi.mock('@/services/groupService', () => ({
  getGroupByCode: vi.fn(),
  ALREADY_MEMBER_ERROR: 'Already a member of this band',
}));

vi.mock('@/services/telemetry', () => ({
  trackBandJoined: vi.fn(),
}));

const lookup = vi.mocked(getGroupByCode);

const band: Group = {
  id: 'g1',
  name: 'Friday Band',
  code: 'blue-tale-voicing',
  createdAt: new Date(),
  updatedAt: new Date(),
};

function renderModal() {
  return render(
    <JoinBandModal code="blue-tale-voicing" onClose={vi.fn()} onJoined={vi.fn()} />
  );
}

/** Let the lookup promise settle into state. */
async function settle() {
  await act(async () => {});
}

beforeEach(() => {
  lookup.mockReset();
  joinGroup.mockReset();
});

afterEach(cleanup);

describe('JoinBandModal lookup failure', () => {
  it('leaves the spinner and offers a Retry when the lookup never answers', async () => {
    lookup.mockRejectedValue(new GroupLookupFailedError('timeout', 2, undefined));

    renderModal();
    expect(screen.getByText(/looking up band/i)).toBeTruthy();

    await settle();

    expect(screen.queryByText(/looking up band/i)).toBeNull();
    expect(screen.getByText(/couldn't load that band/i)).toBeTruthy();
    expect(screen.getByText(/check your connection/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('retries the lookup on demand and recovers', async () => {
    lookup
      .mockRejectedValueOnce(new GroupLookupFailedError('timeout', 2, undefined))
      .mockResolvedValueOnce(band);

    renderModal();
    await settle();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await settle();

    expect(lookup).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/join friday band\?/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shows the spinner again while a retry is in flight', async () => {
    lookup
      .mockRejectedValueOnce(new GroupLookupFailedError('error', 2, undefined))
      .mockImplementationOnce(() => new Promise(() => {}));

    renderModal();
    await settle();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(screen.getByText(/looking up band/i)).toBeTruthy();
    expect(screen.queryByText(/couldn't load that band/i)).toBeNull();
  });

  // A code that does not exist is an answer. Offering Retry there would invite
  // someone to tap forever at a band that will never appear.
  it('reports an unknown code as not found, with nothing to retry', async () => {
    lookup.mockResolvedValue(null);

    renderModal();
    await settle();

    expect(screen.getByText(/band not found/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByText(/check your connection/i)).toBeNull();
  });

  it('falls back to the standard message for an unrecognised failure', async () => {
    lookup.mockRejectedValue(new Error('boom'));

    renderModal();
    await settle();

    expect(screen.getByText(/couldn't load that band/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});

describe('JoinBandModal join (#339)', () => {
  async function openAndJoin() {
    lookup.mockResolvedValue(band);
    renderModal();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Join Band' }));
    await settle();
  }

  it('shows Joining... while the join is out, then restores the button when it fails', async () => {
    let rejectJoin: (e: Error) => void = () => {};
    joinGroup.mockImplementation(() => new Promise((_res, rej) => { rejectJoin = rej; }));

    await openAndJoin();
    expect((screen.getByRole('button', { name: 'Joining...' }) as HTMLButtonElement).disabled).toBe(true);

    rejectJoin(new JoinUnconfirmedError('unknown'));
    await settle();
    expect((screen.getByRole('button', { name: 'Join Band' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each(['unknown', 'not-joined'] as const)(
    'says the join could not be confirmed (%s) and lets the person try again',
    async (state) => {
      joinGroup.mockRejectedValue(new JoinUnconfirmedError(state));

      await openAndJoin();

      expect(screen.getByText(GROUP_JOIN_UNCONFIRMED_MESSAGE)).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Join Band' }) as HTMLButtonElement).disabled).toBe(false);
    },
  );

  it('shows the joined screen when a timed-out join turns out to have landed', async () => {
    joinGroup.mockResolvedValue(band);

    await openAndJoin();

    expect(screen.getByText('Joined Friday Band')).toBeTruthy();
  });

  it('treats 409 already-a-member on retry as success', async () => {
    joinGroup.mockRejectedValue(new Error('Already a member of this band'));

    await openAndJoin();

    expect(screen.getByText('Joined Friday Band')).toBeTruthy();
    expect(screen.queryByText('Already a member of this band')).toBeNull();
  });
});

describe('JoinBandModal autoJoin (the landing promised a join with no tap)', () => {
  function renderAuto() {
    return render(
      <JoinBandModal code="blue-tale-voicing" autoJoin onClose={vi.fn()} onJoined={vi.fn()} />
    );
  }

  it('joins as soon as the band is found, with no confirm', async () => {
    lookup.mockResolvedValue(band);
    joinGroup.mockResolvedValue(band);

    renderAuto();
    await settle();

    expect(joinGroup).toHaveBeenCalledTimes(1);
    expect(joinGroup).toHaveBeenCalledWith('blue-tale-voicing');
    expect(screen.getByText('Joined Friday Band')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join Band' })).toBeNull();
  });

  it('shows the joining line, never the question, while the join is in flight', async () => {
    lookup.mockResolvedValue(band);
    joinGroup.mockReturnValue(new Promise(() => {}));

    renderAuto();
    await settle();

    expect(screen.getByText('Joining Friday Band...')).toBeTruthy();
    expect(screen.queryByText('Join Friday Band?')).toBeNull();
  });

  it('falls back to the confirm with the error when the join fails', async () => {
    lookup.mockResolvedValue(band);
    joinGroup.mockRejectedValue(new Error('Network down'));

    renderAuto();
    await settle();

    expect(screen.getByText('Network down')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Join Band' }) as HTMLButtonElement).disabled).toBe(false);
    expect(joinGroup).toHaveBeenCalledTimes(1);
  });

  it('does not join when the band does not exist', async () => {
    lookup.mockResolvedValue(null);

    renderAuto();
    await settle();

    expect(joinGroup).not.toHaveBeenCalled();
    expect(screen.getByText('Band not found')).toBeTruthy();
  });

  it('without autoJoin, still asks', async () => {
    lookup.mockResolvedValue(band);

    renderModal();
    await settle();

    expect(joinGroup).not.toHaveBeenCalled();
    expect(screen.getByText('Join Friday Band?')).toBeTruthy();
  });
});
