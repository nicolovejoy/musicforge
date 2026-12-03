// The tune as MIDI, from the on-device engine without a change to the engine module (#1105).
// Eric's includes write a MIDI file and skip the printed scores when `midiOnly` is true
// (Include/lead-sheets.ily reads the variable, Include/refrain.ily and its siblings pick midi.ily).
// The engine's worker always asks for a PDF and fails a compile that wrote none, so the wrapper
// prints one small thing of its own after the Core; the MIDI then arrives in CompileOutput.files.
import { concertToWritten } from './keyArithmetic'
import { generateWrapperContent } from './wrapperLogic'

/** Set before the Core include: Include/lead-sheets.ily keeps a `midiOnly` the wrapper already defined. */
export const MIDI_ONLY_LINE = 'midiOnly = ##t'

/** The one printed thing, after the include, so LilyPond still writes score.pdf. */
export const PRINTED_STUB = '\\markup { " " }'

export interface MelodyWrapperInput {
  /** The `\include` target as the wrapper writes it, e.g. '../Core/all-of-me.ly'. */
  coreInclude: string
  /** The concert key, LilyPond name ('ef'); a minor marker ('dm') is dropped. Playback is at concert pitch. */
  concertKey: string
  /** octaveOffset + baseOctave as renderOctave() computes it. */
  renderOctave: number
}

/**
 * The app's treble wrapper for a concert-pitch rendition (no params, no subtitle, no date), with
 * `midiOnly` set before the Core include and a small printed thing after it.
 */
export function melodyWrapperContent(input: MelodyWrapperInput): string {
  const base = generateWrapperContent({
    coreInclude: input.coreInclude,
    writtenKey: concertToWritten(input.concertKey, 'C'),
    clef: 'treble',
    renderOctave: input.renderOctave,
  })
  const include = `\\include "${input.coreInclude}"`
  const at = base.lastIndexOf(include)
  return `${base.slice(0, at)}${MIDI_ONLY_LINE}\n\n${base.slice(at)}\n${PRINTED_STUB}\n`
}

const MIDI_FILE_NAMES = ['score.midi', 'score.mid'] as const
const MIDI_HEADER = [0x4d, 0x54, 0x68, 0x64] // "MThd"

/** The MIDI file LilyPond wrote, or null when there is none or it is not a MIDI file. */
export function midiFromOutput(files: Readonly<Record<string, Uint8Array>>): Uint8Array | null {
  for (const name of MIDI_FILE_NAMES) {
    const bytes = files[name]
    if (bytes && MIDI_HEADER.every((byte, i) => bytes[i] === byte)) return bytes
  }
  return null
}
