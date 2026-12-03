// #563: Paper, Studio or System for the whole shell. A device preference kept
// in localStorage by utils/theme.ts (`appearance`), never in the profile, like
// Chart Options' "Your view". The chart viewers' studio ground is invariant to
// it. Rendered as the last block of ChartOptionsSheet ("Chart Viewing
// Options"), not on the Settings page. Same radiogroup shape as "Listen with".
import { useState } from 'react';
import { choiceClasses } from '@/components/ui/choiceClasses';
import { appearance, type ThemePreference } from '@/utils/theme';
import { APPEARANCE_CHOICES, APPEARANCE_HELP, APPEARANCE_LABEL } from './settingsPageLogic';

export function AppearanceRow() {
  const [preference, setPreference] = useState<ThemePreference>(() => appearance.preference());
  const choose = (next: ThemePreference) => {
    appearance.set(next);
    setPreference(next);
  };

  return (
    <div className="flex items-center justify-between gap-3 p-4 bg-surface rounded-none border-2 border-line">
      <span className="min-w-0">
        <span className="block text-ink-hover">{APPEARANCE_LABEL}</span>
        <span className="block text-xs text-ink-muted">{APPEARANCE_HELP}</span>
      </span>
      <div className="flex gap-1 flex-shrink-0" role="radiogroup" aria-label={APPEARANCE_LABEL}>
        {APPEARANCE_CHOICES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={preference === value}
            onClick={() => choose(value)}
            className={`px-3 py-1.5 text-sm border-2 transition-colors ${choiceClasses(preference === value)}`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
