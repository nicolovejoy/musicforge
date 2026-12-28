/** Reader-facing text for the metronome panel's "preview on chart open" block.
 *  Moved verbatim from the Settings "Metronome Options" sheet. */
export const PREVIEW_ON_OPEN_HEADING = 'Preview on chart open';

export const PREVIEW_ON_OPEN_HELP =
  "Plays a few measures at the song's tempo when a chart opens, then stops. Tap play during it to keep going.";

export const PREVIEW_AUDIO_LABEL = 'Audio';
export const PREVIEW_VISUAL_LABEL = 'Visual';
export const PREVIEW_MEASURES_CAPTION = 'Measures';
/** The Measures option for zero: no preview. */
export const PREVIEW_MEASURES_OFF = 'Off';

/** Accessible names for the preview controls (the visible labels are shorter). */
export const PREVIEW_AUDIO_ARIA_LABEL = 'Preview audio';
export const PREVIEW_VISUAL_ARIA_LABEL = 'Preview visual';
export const previewMeasuresAriaLabel = (measures: number): string => `Preview measures ${measures}`;

/** Reader-facing text for the metronome panel (`MetronomeOverlay`): what is
 *  drawn and what a screen reader speaks. The pill's words stay in
 *  `METRONOME_CONTROL_COPY` (metronomeControlLogic.ts). */
export const METRONOME_PANEL_COPY = {
  /** The X. Not a bare "Close": the viewer has its own Close button. */
  close: 'Close metronome',
  reset: 'Reset',
  bpm: 'BPM',
  play: 'Play',
  stop: 'Stop',
  tap: 'Tap',
  timeSignature: 'Time Signature',
  feel: 'Feel',
  sound: 'Sound',
  visual: 'Visual',
  countIn: 'Count-In',
  autoStart: 'Auto-start with song',
  beats: 'Beats — tap to accent or silence',
  countInOff: 'Off — song starts immediately',
  songDefault: (bpm: number): string => `song default ${bpm}`,
  /** Between "BPM" and the song default, on one line under the column's number. */
  songDefaultJoin: ' · ',
  /** Accessible name of one Count-In option (the visible label is the number). */
  countInBarsName: (bars: number): string => `Count-in ${bars} bars`,
  countInLine: (bars: number): string => `${bars} bar${bars === 1 ? '' : 's'} before the song starts`,
  /** The word for one beat's level: a muted beat reads "silent". */
  beatLevel: (level: 'accent' | 'normal' | 'mute'): string => (level === 'mute' ? 'silent' : level),
  /** Accessible name of one beat button; `beat` counts from 1. */
  beatName: (beat: number, level: 'accent' | 'normal' | 'mute'): string =>
    `Beat ${beat}: ${level === 'mute' ? 'silent' : level} — tap to change`,

  /** The line under the song title; the headline when there is no title. */
  subtitle: 'Metronome',
  /** Accessible name of the sheet and of the docked column. */
  panelName: 'Metronome panel',
  showMore: 'Show more',
  showLess: 'Show less',
  /** − and +. */
  slower: 'One BPM slower',
  faster: 'One BPM faster',
  tempoSlider: 'Tempo',
  volumeSlider: 'Volume',
  mute: 'Mute',
  fullVolume: 'Full volume',
  /** The two ends of the pill's scrub ruler. */
  rulerSlower: 'slower',
  rulerFaster: 'faster',
} as const;
