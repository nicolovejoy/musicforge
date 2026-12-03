import type { Instrument } from '@/types/catalog';

// Pure state machine for the auto-saving instrument picker (#357). Tapping
// an instrument saves immediately — no separate Save button. The previously
// applied instrument stays visible as the current selection while the save
// is in flight, and reverts to being shown as current again if the save
// fails, so the modal never looks like it saved when it didn't (#352 — no
// silent failed-write states).
//
// Deliberately NOT a reducer-with-effects: the caller (InstrumentPickerModal)
// runs these as plain functions from a handler and performs the actual
// async save / onClose itself. An earlier version routed everything through
// a reducer whose side effects were queued from inside a setState updater —
// React 18 StrictMode double-invokes updaters in dev, which fired the
// Firestore write and the onClose callback twice per tap. GrooveSyncContext
// hit the same bug (#229) and moved effects out of the updater; this stays
// out of the updater shape entirely rather than reintroducing it.

export interface PickerState {
  /** The instrument actually confirmed saved (or the one the modal opened with). */
  applied: Instrument;
  /** The instrument currently being saved, or null when idle. */
  pending: Instrument | null;
  errorMessage: string | null;
}

export const SAVE_ERROR_MESSAGE = "Couldn't save instrument. Try again.";
/** Distinct copy for a save that never confirmed — offline persistence
 *  (Firestore's persistentLocalCache / iOS's default persistence) means an
 *  offline write can hang indefinitely with no error, so a timeout is a
 *  different situation from a server-confirmed failure (#357 review). */
export const TIMEOUT_ERROR_MESSAGE = "Couldn't confirm the save. Check your connection.";
export const SAVE_TIMEOUT_MS = 8000;

export function createInitialPickerState(current: Instrument): PickerState {
  return { applied: current, pending: null, errorMessage: null };
}

/** Tapping the already-applied instrument just dismisses — nothing to save.
 *  Tapping any other instrument starts a save and clears any prior error. */
export function tap(
  instrument: Instrument,
  state: PickerState,
): { state: PickerState; shouldSave: boolean; shouldDismiss: boolean } {
  if (instrument.id === state.applied.id) {
    return { state, shouldSave: false, shouldDismiss: true };
  }
  return {
    state: { applied: state.applied, pending: instrument, errorMessage: null },
    shouldSave: true,
    shouldDismiss: false,
  };
}

/** A stale response — from a save superseded by a later tap — is ignored. */
export function saveSucceeded(
  instrument: Instrument,
  state: PickerState,
): { state: PickerState; shouldDismiss: boolean } {
  if (state.pending?.id !== instrument.id) return { state, shouldDismiss: false };
  return { state: { applied: instrument, pending: null, errorMessage: null }, shouldDismiss: true };
}

export function saveFailed(instrument: Instrument, state: PickerState, message: string = SAVE_ERROR_MESSAGE): PickerState {
  if (state.pending?.id !== instrument.id) return state;
  return { applied: state.applied, pending: null, errorMessage: message };
}

/** The instrument that should be shown as selected right now. */
export function highlightedInstrument(state: PickerState): Instrument {
  return state.pending ?? state.applied;
}

/** Thrown by {@link withTimeout} when the wrapped promise doesn't settle in
 *  time. Kept distinct from whatever `promise` itself rejects with, so a
 *  save that never confirms (offline persistence swallowing the write) is
 *  diagnosable apart from a server-reported failure. */
export class SaveTimeoutError extends Error {
  constructor() {
    super('Save timed out');
    this.name = 'SaveTimeoutError';
  }
}

/** Race `promise` against a `ms`-long timer. Resolves/rejects with
 *  `promise`'s outcome if it settles first; rejects with
 *  {@link SaveTimeoutError} if the timer wins. Does not cancel `promise` —
 *  an offline Firestore write can still resolve later, which is why the
 *  stale-response guards above matter. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SaveTimeoutError()), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}
