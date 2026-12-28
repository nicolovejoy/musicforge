// Features plan 2026-09-25: preview on chart open. Independent of auto-start
// (which only changes what the toolbar button does). It is the last block of
// the metronome panel's advanced settings, on the panel's own opaque surface:
// a rule above it and no card of its own (metronome redesign, 2026-12-27).
// Same profile fields as the Settings sheet it replaced, so a saved preference
// keeps working.
import { useId } from 'react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { choiceClasses } from '@/components/ui/choiceClasses';
import { ToggleSwitch } from './ToggleSwitch';
import {
  MAX_PREVIEW_MEASURES,
  MIN_PREVIEW_MEASURES,
  resolveMetronomePreviewPrefs,
} from './metronomeReducer';
import {
  PREVIEW_AUDIO_ARIA_LABEL,
  PREVIEW_AUDIO_LABEL,
  PREVIEW_MEASURES_CAPTION,
  PREVIEW_MEASURES_OFF,
  PREVIEW_ON_OPEN_HELP,
  PREVIEW_ON_OPEN_HEADING,
  PREVIEW_VISUAL_ARIA_LABEL,
  PREVIEW_VISUAL_LABEL,
  previewMeasuresAriaLabel,
} from './metronomeCopy';
import { PANEL_CHOICE, PANEL_LABEL, PANEL_SWITCH_ROW } from './metronomePanelClasses';

export function MetronomePreviewSettings() {
  const { metronomePreview, setMetronomePreviewItem } = useUserProfile();
  const preview = resolveMetronomePreviewPrefs(metronomePreview);
  const measuresId = useId();

  return (
    <div className="border-t-2 border-line pt-3">
      <p className="text-sm font-semibold text-ink-strong">{PREVIEW_ON_OPEN_HEADING}</p>
      <p className="text-xs text-ink-muted mt-0.5">{PREVIEW_ON_OPEN_HELP}</p>
      <div className="flex gap-6">
        <label className={PANEL_SWITCH_ROW}>
          <ToggleSwitch
            checked={preview.audio}
            onChange={(v) => { setMetronomePreviewItem('audio', v).catch(console.error); }}
            ariaLabel={PREVIEW_AUDIO_ARIA_LABEL}
          />
          <span className="text-sm text-ink">{PREVIEW_AUDIO_LABEL}</span>
        </label>
        <label className={PANEL_SWITCH_ROW}>
          <ToggleSwitch
            checked={preview.visual}
            onChange={(v) => { setMetronomePreviewItem('visual', v).catch(console.error); }}
            ariaLabel={PREVIEW_VISUAL_ARIA_LABEL}
          />
          <span className="text-sm text-ink">{PREVIEW_VISUAL_LABEL}</span>
        </label>
      </div>
      <div role="group" aria-labelledby={measuresId}>
        <p id={measuresId} className={PANEL_LABEL}>{PREVIEW_MEASURES_CAPTION}</p>
        <div className="grid grid-cols-5 gap-1">
          {Array.from(
            { length: MAX_PREVIEW_MEASURES - MIN_PREVIEW_MEASURES + 1 },
            (_, i) => MIN_PREVIEW_MEASURES + i,
          ).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => { setMetronomePreviewItem('measures', m).catch(console.error); }}
              aria-pressed={preview.measures === m}
              aria-label={previewMeasuresAriaLabel(m)}
              className={`${PANEL_CHOICE} ${choiceClasses(preview.measures === m)}`}
            >
              {m === 0 ? PREVIEW_MEASURES_OFF : m}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
