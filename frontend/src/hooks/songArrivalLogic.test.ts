import { describe, it, expect } from 'vitest';
import { NO_ARRIVAL, issueArrival, redeemArrival, songNavAsk, voidArrival } from './songArrivalLogic';

describe('songArrivalLogic', () => {
  it('a first ticket is 1 and live', () => {
    const { tickets, ticket } = issueArrival(NO_ARRIVAL);
    expect(ticket).toBe(1);
    expect(tickets).toEqual({ live: 1, last: 1, ask: { arriveAtEnd: true, quietToolbar: false } });
  });

  it('a second issue replaces the first: the first no longer redeems', () => {
    const first = issueArrival(NO_ARRIVAL);
    const second = issueArrival(first.tickets);
    expect(second.ticket).toBe(2);
    expect(redeemArrival(second.tickets, first.ticket).arriveAtEnd).toBe(false);
    expect(redeemArrival(second.tickets, second.ticket).arriveAtEnd).toBe(true);
  });

  it('the live ticket redeems once and not twice', () => {
    const { tickets, ticket } = issueArrival(NO_ARRIVAL);
    const once = redeemArrival(tickets, ticket);
    expect(once.arriveAtEnd).toBe(true);
    expect(once.tickets.live).toBeNull();
    expect(redeemArrival(once.tickets, ticket).arriveAtEnd).toBe(false);
  });

  it('a voided ticket does not redeem', () => {
    const { tickets, ticket } = issueArrival(NO_ARRIVAL);
    const voided = voidArrival(tickets);
    expect(voided.live).toBeNull();
    expect(redeemArrival(voided, ticket).arriveAtEnd).toBe(false);
  });

  it('voiding with nothing live returns the same object', () => {
    expect(voidArrival(NO_ARRIVAL)).toBe(NO_ARRIVAL);
  });

  it('undefined never redeems and does not void a live ticket', () => {
    const { tickets, ticket } = issueArrival(NO_ARRIVAL);
    const result = redeemArrival(tickets, undefined);
    expect(result.arriveAtEnd).toBe(false);
    expect(result.tickets).toBe(tickets);
    expect(redeemArrival(result.tickets, ticket).arriveAtEnd).toBe(true);
  });

  it('a stale ticket does not void the live one', () => {
    const first = issueArrival(NO_ARRIVAL);
    const second = issueArrival(first.tickets);
    const stale = redeemArrival(second.tickets, first.ticket);
    expect(stale.arriveAtEnd).toBe(false);
    expect(stale.tickets).toBe(second.tickets);
    expect(stale.tickets.live).toBe(second.ticket);
  });

  it('tickets never repeat after a void', () => {
    const first = issueArrival(NO_ARRIVAL);
    const voided = voidArrival(first.tickets);
    const second = issueArrival(voided);
    expect(second.ticket).toBe(2);
    expect(second.ticket).not.toBe(first.ticket);
    expect(redeemArrival(second.tickets, first.ticket).arriveAtEnd).toBe(false);
  });

  // A song change by key, pedal or swipe also asks that the toolbar stay down
  // if the chart opens in the other viewer (public issue 156).
  it('a ticket carries what was asked, and the redeem hands it back', () => {
    const next = issueArrival(NO_ARRIVAL, { arriveAtEnd: false, quietToolbar: true });
    expect(redeemArrival(next.tickets, next.ticket)).toMatchObject({ arriveAtEnd: false, quietToolbar: true });

    const back = issueArrival(NO_ARRIVAL, { arriveAtEnd: true, quietToolbar: true });
    expect(redeemArrival(back.tickets, back.ticket)).toMatchObject({ arriveAtEnd: true, quietToolbar: true });
  });

  it('a ticket that does not redeem asks for nothing', () => {
    const { tickets, ticket } = issueArrival(NO_ARRIVAL, { arriveAtEnd: true, quietToolbar: true });
    expect(redeemArrival(tickets, undefined)).toMatchObject({ arriveAtEnd: false, quietToolbar: false });
    expect(redeemArrival(voidArrival(tickets), ticket)).toMatchObject({ arriveAtEnd: false, quietToolbar: false });
    const spent = redeemArrival(tickets, ticket).tickets;
    expect(redeemArrival(spent, ticket)).toMatchObject({ arriveAtEnd: false, quietToolbar: false });
  });

  describe('songNavAsk', () => {
    it('reads only an explicit true', () => {
      expect(songNavAsk({ arriveAtEnd: true })).toEqual({ arriveAtEnd: true, quietToolbar: false });
      expect(songNavAsk({ quietToolbar: true })).toEqual({ arriveAtEnd: false, quietToolbar: true });
      expect(songNavAsk({ arriveAtEnd: true, quietToolbar: true })).toEqual({ arriveAtEnd: true, quietToolbar: true });
    });

    it('is null when nothing is asked: no argument, both false, or a click event', () => {
      expect(songNavAsk(undefined)).toBeNull();
      expect(songNavAsk({ arriveAtEnd: false, quietToolbar: false })).toBeNull();
      expect(songNavAsk({ type: 'click' } as never)).toBeNull();
    });
  });
});
