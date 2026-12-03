// Features plan 2026-09-25: preview on chart open. Independent of auto-start
// (which only changes what the toolbar button does). It lives in the metronome
// panel, which floats over the chart, so it matches the panel's own rows: no
// card, no opaque backdrop, ink and borders only (the chart stays readable).
// Same profile fields as the Settings sheet it replaced, so a saved preference
// keeps working.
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
  PREVIEW_ON_OPEN_HELP,
  PREVIEW_ON_OPEN_HEADING,
  PREVIEW_VISUAL_ARIA_LABEL,
  PREVIEW_VISUAL_LABEL,
  previewMeasuresAriaLabel,
} from './metronomeCopy';

// The panel's own toggle is a raw ember at 70%; this block uses the accent
// token (the raw-colour guard allows no new raw palette classes).
const TOGGLE_ON = 'bg-accent-strong/70';
const TOGGLE_OFF = 'bg-black/30';

export function MetronomePreviewSettings() {
  const { metronomePreview, setMetronomePreviewItem } = useUserProfile();
  const preview = resolveMetronomePreviewPrefs(metronomePreview);

  return (
    <div className="mb-5 space-y-2.5">
      <div>
        <p className="text-sm text-ink">{PREVIEW_ON_OPEN_HEADING}</p>
        <p className="text-[11px] text-ink-muted mt-0.5">{PREVIEW_ON_OPEN_HELP}</p>
      </div>
      <label className="flex items-center gap-2.5 cursor-pointer select-none">
        <ToggleSwitch
          checked={preview.audio}
          onChange={(v) => { setMetronomePreviewItem('audio', v).catch(console.error); }}
          ariaLabel={PREVIEW_AUDIO_ARIA_LABEL}
          onClass={TOGGLE_ON}
          offClass={TOGGLE_OFF}
        />
        <span className="text-sm text-ink">{PREVIEW_AUDIO_LABEL}</span>
      </label>
      <label className="flex items-center gap-2.5 cursor-pointer select-none">
        <ToggleSwitch
          checked={preview.visual}
          onChange={(v) => { setMetronomePreviewItem('visual', v).catch(console.error); }}
          ariaLabel={PREVIEW_VISUAL_ARIA_LABEL}
          onClass={TOGGLE_ON}
          offClass={TOGGLE_OFF}
        />
        <span className="text-sm text-ink">{PREVIEW_VISUAL_LABEL}</span>
      </label>
      <div>
        <label className="block text-xs text-ink-muted mb-1.5 uppercase tracking-wide">
          {PREVIEW_MEASURES_CAPTION}
        </label>
        <div className="flex flex-wrap gap-1">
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
              className={`px-3 py-1.5 text-xs rounded-full border transition-all ${
                choiceClasses(preview.measures === m)
              }`}
            >
              {m === 0 ? 'Off' : m}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
