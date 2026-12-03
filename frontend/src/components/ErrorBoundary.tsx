import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportBoundaryError } from '../services/errorCapture';

interface Props {
  children: ReactNode;
  /**
   * Rendered instead of the default full-screen recovery screen when a
   * descendant throws. Use a feature-scoped fallback (see FeatureErrorFallback)
   * when wrapping a single subtree so one crash fails locally rather than
   * blanking the app.
   */
  fallback?: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Boundary so a render-time throw shows a recoverable screen instead of a
 * dead/blank page. Catches render + lifecycle errors only (async event handlers
 * handle their own errors); the failure mode this guards against is a wedged
 * tree where the page looks present but no longer responds. See #94.
 *
 * Used top-level (default fallback) and around crash-prone subtrees (PDF viewer,
 * barstock viewer, Groove Sync follower) with a feature-scoped `fallback`.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled render error:', error, info.componentStack);
    // #289: also ship it to the backend (fail-safe, never throws).
    reportBoundaryError(error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;

    return (
      <div data-ground="studio" className="fixed inset-0 bg-deep flex items-center justify-center p-6 z-[100]">
        <div className="text-center max-w-md">
          <h1 className="text-2xl font-bold text-ink-strong mb-3">Something went wrong</h1>
          <p className="text-ink-muted mb-6">
            The page hit an error and stopped responding. Reloading usually clears it.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="bg-accent-press hover:bg-accent-strong text-on-accent px-6 py-2 rounded-none font-medium transition-colors"
          >
            Reload
          </button>
          {import.meta.env.DEV && (
            <pre className="mt-6 text-left text-xs text-ink-dim overflow-auto max-h-48 whitespace-pre-wrap">
              {this.state.error.message}
            </pre>
          )}
        </div>
      </div>
    );
  }
}
