/**
 * What /setlist/:id says when the device is offline and holds no copy of the
 * setlist (the read behind the route rejected, see `setlistRouteLogic.ts`).
 */
export const SETLIST_OFFLINE_TITLE = 'This setlist is not on this device';
export const SETLIST_OFFLINE_BODY =
  'The device is offline and holds no copy of this setlist. Try again when you are back online.';
export const SETLIST_OFFLINE_RETRY = 'Try again';
