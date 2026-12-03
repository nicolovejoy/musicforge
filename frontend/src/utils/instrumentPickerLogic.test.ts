import { describe, it, expect, vi } from 'vitest';
import {
  tap,
  saveSucceeded,
  saveFailed,
  createInitialPickerState,
  highlightedInstrument,
  withTimeout,
  SaveTimeoutError,
  SAVE_ERROR_MESSAGE,
  TIMEOUT_ERROR_MESSAGE,
  type PickerState,
} from './instrumentPickerLogic';
import { getInstrumentById } from '@/types/catalog';

const trumpet = getInstrumentById('trumpet')!;
const clarinet = getInstrumentById('clarinet')!;
const altoSax = getInstrumentById('alto-sax')!;

describe('instrumentPickerLogic', () => {
  describe('createInitialPickerState', () => {
    it('starts idle with the current instrument applied', () => {
      expect(createInitialPickerState(trumpet)).toEqual({ applied: trumpet, pending: null, errorMessage: null });
    });
  });

  describe('tap', () => {
    it('tapping the already-applied instrument just dismisses — nothing to save (#357)', () => {
      const state = createInitialPickerState(trumpet);
      const result = tap(trumpet, state);
      expect(result.state).toBe(state);
      expect(result.shouldSave).toBe(false);
      expect(result.shouldDismiss).toBe(true);
    });

    it('tapping a different instrument starts a save and clears any prior error', () => {
      const state: PickerState = { applied: trumpet, pending: null, errorMessage: SAVE_ERROR_MESSAGE };
      const result = tap(clarinet, state);
      expect(result.state).toEqual({ applied: trumpet, pending: clarinet, errorMessage: null });
      expect(result.shouldSave).toBe(true);
      expect(result.shouldDismiss).toBe(false);
    });
  });

  describe('saveSucceeded', () => {
    it('applies the saved instrument and dismisses', () => {
      const state: PickerState = { applied: trumpet, pending: clarinet, errorMessage: null };
      const result = saveSucceeded(clarinet, state);
      expect(result.state).toEqual({ applied: clarinet, pending: null, errorMessage: null });
      expect(result.shouldDismiss).toBe(true);
    });

    it('a late success from a timed-out save is ignored once the user has retried with a different instrument', () => {
      // Scenario from review: the first save to clarinet times out (pending
      // cleared, timeout error shown), the user retries and taps alto sax
      // (now pending), and only THEN does clarinet's original write finally
      // land (Firestore's persistentLocalCache can resolve arbitrarily late
      // once back online). It must not clobber the alto-sax retry.
      const timedOut = saveFailed(clarinet, { applied: trumpet, pending: clarinet, errorMessage: null }, TIMEOUT_ERROR_MESSAGE);
      const retried = tap(altoSax, timedOut);
      const lateResult = saveSucceeded(clarinet, retried.state);
      expect(lateResult.state).toBe(retried.state);
      expect(lateResult.shouldDismiss).toBe(false);
    });
  });

  describe('saveFailed', () => {
    it('shows an inline error and keeps the previous selection highlighted (#352)', () => {
      const state: PickerState = { applied: trumpet, pending: clarinet, errorMessage: null };
      const result = saveFailed(clarinet, state);
      expect(result).toEqual({ applied: trumpet, pending: null, errorMessage: SAVE_ERROR_MESSAGE });
      expect(highlightedInstrument(result)).toBe(trumpet);
    });

    it('accepts a distinct message for a timed-out save', () => {
      const state: PickerState = { applied: trumpet, pending: clarinet, errorMessage: null };
      const result = saveFailed(clarinet, state, TIMEOUT_ERROR_MESSAGE);
      expect(result.errorMessage).toBe(TIMEOUT_ERROR_MESSAGE);
    });

    it('a late failure from a timed-out save is ignored once the user has retried with a different instrument', () => {
      const timedOut = saveFailed(clarinet, { applied: trumpet, pending: clarinet, errorMessage: null }, TIMEOUT_ERROR_MESSAGE);
      const retried = tap(altoSax, timedOut);
      const lateResult = saveFailed(clarinet, retried.state);
      expect(lateResult).toBe(retried.state);
    });
  });

  describe('highlightedInstrument', () => {
    it('shows the pending instrument while a save is in flight', () => {
      const state: PickerState = { applied: trumpet, pending: clarinet, errorMessage: null };
      expect(highlightedInstrument(state)).toBe(clarinet);
    });

    it('shows the applied instrument when idle', () => {
      const state: PickerState = { applied: trumpet, pending: null, errorMessage: null };
      expect(highlightedInstrument(state)).toBe(trumpet);
    });
  });

  describe('withTimeout', () => {
    it('resolves with the promise value when it settles before the timeout', async () => {
      await expect(withTimeout(Promise.resolve('ok'), 1000)).resolves.toBe('ok');
    });

    it('rejects with the promise error when it rejects before the timeout', async () => {
      await expect(withTimeout(Promise.reject(new Error('boom')), 1000)).rejects.toThrow('boom');
    });

    it('rejects with SaveTimeoutError when the promise never settles in time', async () => {
      vi.useFakeTimers();
      try {
        const never = new Promise(() => {});
        const raced = withTimeout(never, 8000);
        const assertion = expect(raced).rejects.toBeInstanceOf(SaveTimeoutError);
        await vi.advanceTimersByTimeAsync(8000);
        await assertion;
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
