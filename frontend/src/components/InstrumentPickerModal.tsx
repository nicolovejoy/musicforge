import { choiceClasses } from './ui/choiceClasses';
import { useCallback, useId, useRef, useState } from 'react';
import { INSTRUMENTS, type Instrument } from '@/types/catalog';
import { useDialogChrome } from '@/hooks/useDialogChrome';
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
  SAVE_TIMEOUT_MS,
  type PickerState,
} from '@/utils/instrumentPickerLogic';

interface InstrumentPickerModalProps {
  currentInstrument: Instrument;
  /** Persist the pick. Must reject on failure so the modal can show the
   *  inline error state instead of closing (#352 — no silent failed writes). */
  onSelect: (instrument: Instrument) => Promise<void>;
  onClose: () => void;
}

const instrumentGroups = [
  {
    label: 'Concert Pitch (C)',
    instruments: INSTRUMENTS.filter(i => i.transposition === 'C' && i.clef === 'treble'),
  },
  {
    label: 'B♭ Instruments',
    instruments: INSTRUMENTS.filter(i => i.transposition === 'Bb'),
  },
  {
    label: 'E♭ Instruments',
    instruments: INSTRUMENTS.filter(i => i.transposition === 'Eb'),
  },
  {
    label: 'Bass Clef',
    instruments: INSTRUMENTS.filter(i => i.clef === 'bass'),
  },
];

export function InstrumentPickerModal({ currentInstrument, onSelect, onClose }: InstrumentPickerModalProps) {
  const [state, setState] = useState<PickerState>(() => createInitialPickerState(currentInstrument));

  // #416: dialog semantics, focus-on-open and the Tab trap. Escape is the modal
  // stack's (utils/dialogStack.ts), so it closes only this dialog even when it
  // is stacked on top of the Settings sheet.
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogChrome(panelRef, onClose);

  // Plain async handler, not a reducer-with-effects: the pure decision
  // (tap/saveSucceeded/saveFailed) and the actual save/onClose stay
  // separate, and onClose/onSelect are only ever called from here — never
  // from inside a setState updater. React 18 StrictMode double-invokes
  // updater functions in dev; an earlier version queued side effects from
  // inside one and fired the Firestore write and onClose twice per tap
  // (same class of bug GrooveSyncContext hit and fixed for #229).
  const handleTap = useCallback((instrument: Instrument) => {
    const result = tap(instrument, state);
    setState(result.state);
    if (result.shouldDismiss) {
      onClose();
      return;
    }
    if (!result.shouldSave) return;

    withTimeout(onSelect(instrument), SAVE_TIMEOUT_MS).then(
      () => {
        // Firestore's offline persistence means a timed-out write can still
        // resolve later — only apply it if nothing has superseded it.
        setState(prev => {
          const outcome = saveSucceeded(instrument, prev);
          if (outcome.shouldDismiss) onClose();
          return outcome.state;
        });
      },
      (err) => {
        const message = err instanceof SaveTimeoutError ? TIMEOUT_ERROR_MESSAGE : SAVE_ERROR_MESSAGE;
        setState(prev => saveFailed(instrument, prev, message));
      },
    );
  }, [state, onSelect, onClose]);

  const highlighted = highlightedInstrument(state);
  const isSaving = state.pending !== null;

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-panel-raised rounded-none max-w-md w-full max-h-[80vh] overflow-y-auto"
      >
        <div className="p-4 border-b border-line flex items-center justify-between">
          <h2 id={titleId} className="text-lg font-semibold text-ink-strong">Change Instrument</h2>
          <button
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close"
            className="text-ink-muted hover:text-ink-strong p-1 disabled:opacity-40"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-4 space-y-3">
          {instrumentGroups.map((group) => (
            <div key={group.label} className="bg-surface rounded-none p-3 border-2 border-line">
              <h3 className="text-xs font-medium text-ink-muted uppercase tracking-wide mb-2">
                {group.label}
              </h3>
              <div className="flex flex-wrap gap-2">
                {group.instruments.map((inst) => (
                  <button
                    key={inst.id}
                    onClick={() => handleTap(inst)}
                    disabled={isSaving}
                    className={`px-3 py-1.5 rounded-none border-2 text-sm transition-all disabled:opacity-60 ${
                      choiceClasses(highlighted.id === inst.id)
                    }`}
                  >
                    {inst.label}
                    {state.pending?.id === inst.id ? '…' : ''}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        {state.errorMessage && (
          <div className="px-4 pb-4">
            <p className="text-xs text-danger" role="alert">{state.errorMessage}</p>
          </div>
        )}
      </div>
    </div>
  );
}
