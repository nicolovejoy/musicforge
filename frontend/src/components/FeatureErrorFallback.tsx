interface Props {
  /** What broke, e.g. "Chart viewer" — shown in the heading. */
  label?: string;
  /** When given, a Close button dismisses the broken view (unmounting its
   *  boundary, which resets it). Omit for self-managed views. */
  onClose?: () => void;
}

/**
 * Feature-scoped error fallback for a crash-prone subtree (passed to
 * ErrorBoundary's `fallback`). Covers the broken modal so the user isn't stuck
 * on a half-rendered view, and offers Close (back to the app) and/or Reload —
 * the rest of the app stays live because only this subtree's boundary tripped.
 */
export function FeatureErrorFallback({ label = 'This view', onClose }: Props) {
  return (
    <div data-ground="studio" className="fixed inset-0 bg-deep flex items-center justify-center p-6 z-[70]">
      <div className="text-center max-w-md">
        <h2 className="text-xl font-bold text-ink-strong mb-3">{label} hit an error</h2>
        <p className="text-ink-muted mb-6">
          It stopped responding. Close it and try again, or reload the app.
        </p>
        <div className="flex gap-3 justify-center">
          {onClose && (
            <button
              onClick={onClose}
              className="bg-surface-raised hover:bg-surface-active text-ink-strong px-6 py-2 rounded-none font-medium transition-colors"
            >
              Close
            </button>
          )}
          <button
            onClick={() => window.location.reload()}
            className="bg-accent-press hover:bg-accent-strong text-on-accent px-6 py-2 rounded-none font-medium transition-colors"
          >
            Reload
          </button>
        </div>
      </div>
    </div>
  );
}
