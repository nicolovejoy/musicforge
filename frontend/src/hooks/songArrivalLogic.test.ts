import { describe, it, expect } from 'vitest';
import { NO_ARRIVAL, issueArrival, redeemArrival, voidArrival } from './songArrivalLogic';

describe('songArrivalLogic', () => {
  it('a first ticket is 1 and live', () => {
    const { tickets, ticket } = issueArrival(NO_ARRIVAL);
    expect(ticket).toBe(1);
    expect(tickets).toEqual({ live: 1, last: 1 });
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
});
