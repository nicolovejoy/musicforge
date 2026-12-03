// #1099: where a SongForge publish files the song in "My Compositions".
//
// An account that may not yet share with a band (an email-and-password account
// whose address is unconfirmed) cannot create a setlist in a band: the rules
// refuse it. Its publish still succeeds, and the song goes into an unshared
// "My Compositions" instead. One the account already has in the band is still
// used: adding a song leaves its band untouched, which the rules allow.

/** The band a new "My Compositions" is created in: the active band, or none
 *  while the account may not share a setlist with a band. */
export function myCompositionsNewGroupId(
  groupId: string,
  mayShareWithBand: boolean,
): string | undefined {
  return mayShareWithBand ? groupId : undefined;
}

/** The first of the account's "My Compositions" setlists that is in no band,
 *  or null. `rows` are every setlist the account owns by that name, in the
 *  query's order. */
export function unsharedMyCompositionsId(
  rows: ReadonlyArray<{ id: string; groupId?: string | null }>,
): string | null {
  return rows.find((row) => !row.groupId)?.id ?? null;
}
