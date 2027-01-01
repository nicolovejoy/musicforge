// Tickets for a song change a viewer asks for by key, pedal or swipe. The ask
// travels with one load as a numbered ticket, so only that load honours it and
// any other open, close, chart switch or page turn leaves it behind. Two things
// can be asked: the book-style page back (the previous chart opens on its last
// page), and a toolbar that stays down if the chart opens in the other viewer.

/** What a song change asks of the chart it opens. */
export interface SongNavAsk {
  /** A page-back crossed to the previous song: that chart opens on its last page. */
  arriveAtEnd: boolean;
  /** The change came from a key, pedal or swipe: a viewer that mounts for the chart starts with its toolbar hidden. */
  quietToolbar: boolean;
}
const NOTHING_ASKED: SongNavAsk = { arriveAtEnd: false, quietToolbar: false };

/** The song change whose chart has not opened yet. `live` is its ticket, or null. `last` is the last ticket issued. `ask` is what the live ticket asks. */
export interface ArrivalTickets { live: number | null; last: number; ask: SongNavAsk }
export const NO_ARRIVAL: ArrivalTickets = { live: null, last: 0, ask: NOTHING_ASKED };

/**
 * What a previous-song or next-song call asks, or null for a plain one. Only an
 * explicit `true` counts: the toolbar's buttons can hand a click event in.
 */
export function songNavAsk(opts: { arriveAtEnd?: boolean; quietToolbar?: boolean } | undefined): SongNavAsk | null {
  const arriveAtEnd = opts?.arriveAtEnd === true;
  const quietToolbar = opts?.quietToolbar === true;
  return arriveAtEnd || quietToolbar ? { arriveAtEnd, quietToolbar } : null;
}

/** A song change that asks for something: a new ticket, which replaces any live one. The default ask is a page-back. */
export function issueArrival(
  t: ArrivalTickets,
  ask: SongNavAsk = { arriveAtEnd: true, quietToolbar: false },
): { tickets: ArrivalTickets; ticket: number } {
  const ticket = t.last + 1;
  return { tickets: { live: ticket, last: ticket, ask }, ticket };
}

/** Nothing is live any more: an open, a close, a plain song change, a page turn. */
export function voidArrival(t: ArrivalTickets): ArrivalTickets {
  return t.live === null ? t : { ...t, live: null, ask: NOTHING_ASKED };
}

/** A load is about to open its chart. The ask is handed back only for the live ticket, which is then spent. An undefined ticket asks for nothing and leaves `live` as it was. */
export function redeemArrival(t: ArrivalTickets, ticket: number | undefined): { tickets: ArrivalTickets } & SongNavAsk {
  if (ticket === undefined || ticket !== t.live) return { tickets: t, ...NOTHING_ASKED };
  return { tickets: { ...t, live: null, ask: NOTHING_ASKED }, ...t.ask };
}
