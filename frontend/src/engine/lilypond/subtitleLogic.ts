// The chart's subtitle line (#232, ruled 2026-11-22): the preset label, then the
// chord set; blank for a plain chart. Port of app.py chart_subtitle,
// customizer_default_choice, default_chord_set_for, legacy_subtitle and
// chord_set_labels; both read tests/fixtures/chart-subtitle-cases.json, so the
// device and the server write the same subtitle for the same inputs.

import type { AvailableOptions, ChartOptionsRegistry, WrapperPreset } from '@/types/catalog'

/** The chart-options param whose value is a chord set. */
export const CHORD_SET_PARAM = 'alternateChords'

const SINGER_PRESET_PARAM = 'singerPreset'

/**
 * Between the preset label and the chord set. Eric's own wrapper subtitles join
 * a key and a chord set this way ("Standard Key, Bill Evans Chords"), so a chart
 * the app labels reads like one he labelled.
 */
export const SUBTITLE_SEPARATOR = ', '

export type SubtitleParams = Readonly<Record<string, string | boolean>> | null | undefined
export type SubtitlePreset = Pick<WrapperPreset, 'subtitle' | 'options'> & Partial<Pick<WrapperPreset, 'key' | 'octave'>>

/** The render the subtitle is for: its concert key and octave offset (null when not known). */
export interface SubtitleRender {
  concertKey?: string | null
  octaveOffset?: number | null
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The first value the Core's Customizer block lists for `option`, which is that
 * song's default; null when the Core has no Customizer entry for it.
 */
export function customizerDefaultChoice(coreText: string | null | undefined, option: string): string | null {
  const text = coreText ?? ''
  const start = text.indexOf('"Customizer"')
  if (start === -1) return null
  const match = new RegExp(`"${escapeRegExp(option)}"\\s*:\\s*\\[\\s*"([^"]*)"`).exec(text.slice(start))
  return match ? match[1] : null
}

/**
 * The song's default chord set: the first alternateChords value of the catalog
 * row's Customizer list, else of the Core's own Customizer block (read only
 * then), else null. As app.py default_chord_set_for, so a row with no list and a
 * Drive-held Core give the same answer on both sides.
 */
export function defaultChordSetFor(
  availableOptions: Partial<AvailableOptions> | null | undefined,
  readCoreText: () => string | null | undefined,
): string | null {
  const values = availableOptions?.choices?.[CHORD_SET_PARAM]
  if (Array.isArray(values) && typeof values[0] === 'string') return values[0]
  return customizerDefaultChoice(readCoreText() ?? '', CHORD_SET_PARAM)
}

/** {chord set value: label}, the label Chart Options shows (`label`, else Eric's `description`). */
export function chordSetLabels(registry: ChartOptionsRegistry | null | undefined): Record<string, string> {
  const labels: Record<string, string> = {}
  for (const choice of registry?.choices ?? []) {
    if (choice.option !== CHORD_SET_PARAM || !choice.name) continue
    const label = choice.label || choice.description
    if (label) labels[choice.name] = label
  }
  return labels
}

function stringParam(params: SubtitleParams, name: string): string {
  const value = params?.[name]
  return typeof value === 'string' ? value : ''
}

/** A key's pitch for comparing a preset with a render: lower case, minor mark dropped (presetsLogic stripMode). */
function keyPitch(key: string): string {
  const k = key.toLowerCase()
  return k.length > 1 && k.endsWith('m') ? k.slice(0, -1) : k
}

/**
 * The chord set the subtitle may name before its label is known: the params'
 * chord set when it is not the song's default and the current preset did not
 * set it, else null. The current preset is the one the label names: its
 * subtitle starts the label and its key (pitch) and octave are the render's. A
 * caller with no labels at hand fetches them only when this is not null
 * (renderChart). With no known default nothing is named: Chart Options seeds
 * every choice with its default, so it may be the seeded one.
 */
export function chordSetToName(
  params: SubtitleParams,
  defaultChordSet: string | null | undefined,
  presets: readonly SubtitlePreset[] | null | undefined,
  render: SubtitleRender = {},
): string | null {
  const chord = stringParam(params, CHORD_SET_PARAM)
  if (!chord || !defaultChordSet || chord === defaultChordSet) return null
  const preset = stringParam(params, SINGER_PRESET_PARAM)
  const concertKey = render.concertKey
  const octave = render.octaveOffset ?? 0
  const presetSetsIt = preset !== '' && typeof concertKey === 'string' && (presets ?? []).some((p) =>
    typeof p?.subtitle === 'string'
    && p.options != null && typeof p.options === 'object'
    && p.options[CHORD_SET_PARAM] === chord
    && preset.startsWith(`${p.subtitle} (`)
    && typeof p.key === 'string'
    && keyPitch(p.key) === keyPitch(concertKey)
    && p.octave === octave)
  return presetSetsIt ? null : chord
}

/**
 * The subtitle for one render, unescaped (the wrapper escapes it).
 *
 * - The preset label is `params.singerPreset`, as Chart Options engraves it.
 * - The chord set (`params.alternateChords`) is named only when chordSetToName
 *   allows it (not the song's default, not set by the current preset), it has
 *   a label, and the preset label does not already contain that label (a route
 *   with no presets known).
 */
export function chartSubtitle(
  params: SubtitleParams,
  defaultChordSet: string | null | undefined,
  presets: readonly SubtitlePreset[] | null | undefined,
  chordLabels: Readonly<Record<string, string>> | null | undefined,
  render: SubtitleRender = {},
): string {
  const preset = stringParam(params, SINGER_PRESET_PARAM)
  const parts = preset ? [preset] : []
  const chord = chordSetToName(params, defaultChordSet, presets, render)
  // Not Object.hasOwn: Safari before 15.4 lacks it, and the oldest iPad matters.
  const label = chord && chordLabels && Object.prototype.hasOwnProperty.call(chordLabels, chord) ? chordLabels[chord] : undefined
  if (typeof label === 'string' && label && !preset.toLowerCase().includes(label.toLowerCase())) parts.push(label)
  return parts.join(SUBTITLE_SEPARATOR)
}

/** The subtitle the wrapper wrote before #232: the preset label alone (#265). */
export function legacySubtitle(params: SubtitleParams): string {
  return stringParam(params, SINGER_PRESET_PARAM)
}
