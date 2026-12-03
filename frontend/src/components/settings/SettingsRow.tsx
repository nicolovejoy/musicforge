// #410 A1: one Settings row — label, a live summary sub-line, an optional
// trailing value, chevron. A real <button>, so it is tab-reachable and
// Space/Enter activate it. Deliberately NO aria-label: the accessible name is
// the label + summary text, which keeps the "Chart Options" row from
// colliding with the viewer key chip's aria-label (PDFViewer.tsx:1027) that
// four e2e specs select by exact name.
import { PiCaretRightBold } from 'react-icons/pi';

interface SettingsRowProps {
  label: string;
  summary?: string;
  value?: string;
  onClick: () => void;
}

export function SettingsRow({ label, summary, value, onClick }: SettingsRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between gap-3 p-4 text-left bg-surface hover:bg-surface-raised rounded-none border-2 border-line transition-colors"
    >
      <span className="min-w-0">
        <span className="block text-ink-hover">{label}</span>
        {summary ? (
          <span data-testid="settings-row-summary" className="block text-xs text-ink-muted truncate">
            {summary}
          </span>
        ) : null}
      </span>
      <span className="flex items-center gap-2 flex-shrink-0">
        {value ? <span className="text-accent-ink">{value}</span> : null}
        <PiCaretRightBold className="text-ink-dim text-sm" />
      </span>
    </button>
  );
}
