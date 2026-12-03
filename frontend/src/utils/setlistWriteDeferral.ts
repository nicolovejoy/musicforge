/**
 * Offline setlist item writes (#888). Firestore's updateDoc settles only on
 * server ack, so offline the write hangs until reconnect. After DELAY_MS
 * unsettled and offline, tell the reader the change is held on this device;
 * when the write finally settles, show "Updated" only if the same setlist
 * item is still open. Pure: timers and the clock of "online" are injected.
 */
export const OFFLINE_NOTICE_DELAY_MS = 2000;

export interface TrackedWriteDeps<E> {
  write: Promise<unknown>;
  isOnline: () => boolean;
  /** True while the chart for the written item is still the one on screen. */
  stillOpen: () => boolean;
  onOffline: () => void;
  onSaved: () => void;
  onFailed: (err: unknown) => void;
  setTimer?: (fn: () => void, ms: number) => E;
  clearTimer?: (t: E) => void;
  delayMs?: number;
}

export function trackSetlistItemWrite<E = ReturnType<typeof setTimeout>>(deps: TrackedWriteDeps<E>): Promise<void> {
  const setT = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as E);
  const clearT = deps.clearTimer ?? ((t: E) => clearTimeout(t as unknown as ReturnType<typeof setTimeout>));
  // `late` is set whenever the timer fires, online or not: a captive portal
  // or dead link reports onLine true, and the reconnect toast must still be
  // dropped if the viewer moved on.
  let late = false;
  const timer = setT(() => {
    late = true;
    if (!deps.isOnline() && deps.stillOpen()) deps.onOffline();
  }, deps.delayMs ?? OFFLINE_NOTICE_DELAY_MS);
  return deps.write.then(
    () => {
      clearT(timer);
      if (late && !deps.stillOpen()) return;
      deps.onSaved();
    },
    (err) => {
      clearT(timer);
      deps.onFailed(err);
    },
  );
}
