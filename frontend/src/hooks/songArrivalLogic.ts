// Tickets for the book-style page back: a viewer that pages back across a song
// boundary asks for the previous chart to open on its last page. The ask
// travels with one load as a numbered ticket, so only that load honours it and
// any other open, close, chart switch or page turn leaves it behind.

/** The page-back whose chart has not opened yet. `live` is its ticket, or null. `last` is the last ticket issued. */
export interface ArrivalTickets { live: number | null; last: number }
export const NO_ARRIVAL: ArrivalTickets = { live: null, last: 0 };

/** A page-back crossed to the previous song: a new ticket, which replaces any live one. */
export function issueArrival(t: ArrivalTickets): { tickets: ArrivalTickets; ticket: number } {
  const ticket = t.last + 1;
  return { tickets: { live: ticket, last: ticket }, ticket };
}

/** Nothing is live any more: an open, a close, another song change, a page turn. */
export function voidArrival(t: ArrivalTickets): ArrivalTickets {
  return t.live === null ? t : { ...t, live: null };
}

/** A load is about to open its chart. True only for the live ticket, which is then spent. An undefined ticket is false and leaves `live` as it was. */
export function redeemArrival(t: ArrivalTickets, ticket: number | undefined): { tickets: ArrivalTickets; arriveAtEnd: boolean } {
  if (ticket === undefined || ticket !== t.live) return { tickets: t, arriveAtEnd: false };
  return { tickets: { ...t, live: null }, arriveAtEnd: true };
}
