/**
 * A reader for the standard MIDI file LilyPond writes (melody playback spike, #1105).
 *
 * Pure logic, no DOM and no Web Audio. `parseMidi` turns the bytes into notes with times in ticks;
 * `notesInSeconds` applies the tempo map; `melodyParts` finds which track is the chords and which
 * is the melody, the way Eric's `Include/midi.ily` writes them.
 *
 * The reader is strict about the structure (a file that is not MIDI or is cut short throws an
 * `Error` with a plain message) and lenient about what it does not need (it skips every event it
 * has no use for by that event's own length). It always moves forward and never reads past the end
 * of the file or of its track chunk.
 */

export type MidiNote = {
  pitch: number
  startTick: number
  endTick: number
  velocity: number
}

export type MidiTrack = {
  /** The last track-name or instrument-name event in the track; '' when it has none. */
  name: string
  /** In order of start. */
  notes: MidiNote[]
}

export type MidiFile = {
  ticksPerQuarter: number
  /** Every tempo event of every track, in order of tick. */
  tempos: { tick: number; microsPerQuarter: number }[]
  /** Every time signature event of every track, in order of tick. */
  timeSignatures: { tick: number; numerator: number; denominator: number }[]
  tracks: MidiTrack[]
}

export type TimedNote = {
  /** Index into `MidiFile.tracks`. */
  track: number
  pitch: number
  /** Seconds from the start of the file. */
  start: number
  /** Seconds. */
  duration: number
  velocity: number
}

/** MIDI's own default when a file sets no tempo: 120 bpm. */
const DEFAULT_MICROS_PER_QUARTER = 500000

const NOT_MIDI = 'This is not a MIDI file.'
const CUT_SHORT = 'The MIDI file is cut short.'

/** A reader over `bytes[start, end)` that throws instead of reading past `end`. */
class Cursor {
  pos: number
  private readonly bytes: Uint8Array
  private readonly end: number
  constructor(bytes: Uint8Array, start: number, end: number) {
    this.bytes = bytes
    this.pos = start
    this.end = end
  }

  get done(): boolean {
    return this.pos >= this.end
  }

  byte(): number {
    if (this.pos >= this.end) throw new Error(CUT_SHORT)
    return this.bytes[this.pos++]
  }

  u16(): number {
    const hi = this.byte()
    return (hi << 8) | this.byte()
  }

  u32(): number {
    const a = this.byte()
    const b = this.byte()
    const c = this.byte()
    return ((a * 256 + b) * 256 + c) * 256 + this.byte()
  }

  /** A variable-length quantity: seven bits per byte, high bit set on all but the last. At most four bytes. */
  vlq(what: string): number {
    let value = 0
    for (let i = 0; i < 4; i++) {
      const b = this.byte()
      value = value * 128 + (b & 0x7f)
      if ((b & 0x80) === 0) return value
    }
    throw new Error(`The MIDI file has ${what} that is too long.`)
  }

  skip(count: number): void {
    if (count > this.end - this.pos) throw new Error(CUT_SHORT)
    this.pos += count
  }
}

const hex = (n: number): string => `0x${n.toString(16).toUpperCase()}`

function latin1(bytes: Uint8Array, start: number, length: number): string {
  let out = ''
  for (let i = start; i < start + length; i++) out += String.fromCharCode(bytes[i])
  return out
}

type OpenNote = { startTick: number; velocity: number }

function parseTrack(
  bytes: Uint8Array,
  start: number,
  end: number,
  tempos: MidiFile['tempos'],
  timeSignatures: MidiFile['timeSignatures'],
): MidiTrack {
  const cur = new Cursor(bytes, start, end)
  const notes: MidiNote[] = []
  /** Notes sounding now, by channel and pitch; the oldest closes first. */
  const open = new Map<number, OpenNote[]>()
  let name = ''
  let tick = 0
  let status = 0

  const close = (key: number, pitch: number, atTick: number): void => {
    const sounding = open.get(key)
    const note = sounding?.shift()
    if (note) notes.push({ pitch, startTick: note.startTick, endTick: atTick, velocity: note.velocity })
  }

  while (!cur.done) {
    tick += cur.vlq('a delta time')
    let first = cur.byte()
    if (first >= 0x80) {
      status = first
    } else {
      if (status === 0) throw new Error('The MIDI file uses running status before any status byte.')
      cur.pos-- // the byte just read is the first data byte of the running status
      first = status
    }

    if (first === 0xff) {
      const type = cur.byte()
      const length = cur.vlq('a length')
      const at = cur.pos
      cur.skip(length)
      if (type === 0x2f) break // end of track
      if (type === 0x51) {
        if (length !== 3) throw new Error('A MIDI tempo event has the wrong length.')
        tempos.push({
          tick,
          microsPerQuarter: (bytes[at] << 16) | (bytes[at + 1] << 8) | bytes[at + 2],
        })
      } else if (type === 0x58) {
        // nn dd cc bb: the denominator is a power of two; a short or zero-numerator event is not usable
        if (length >= 2 && bytes[at] > 0 && bytes[at + 1] <= 6) {
          timeSignatures.push({ tick, numerator: bytes[at], denominator: 2 ** bytes[at + 1] })
        }
      } else if (type === 0x03 || type === 0x04) {
        name = latin1(bytes, at, length)
      }
    } else if (first === 0xf0 || first === 0xf7) {
      cur.skip(cur.vlq('a length'))
    } else if (first >= 0xf1) {
      throw new Error(`The MIDI file has an unsupported event (${hex(first)}).`)
    } else {
      const kind = first & 0xf0
      const channel = first & 0x0f
      const pitch = cur.byte()
      const value = kind === 0xc0 || kind === 0xd0 ? 0 : cur.byte()
      if (kind === 0x90 && value > 0) {
        const key = channel * 128 + pitch
        const sounding = open.get(key)
        if (sounding) sounding.push({ startTick: tick, velocity: value })
        else open.set(key, [{ startTick: tick, velocity: value }])
      } else if (kind === 0x80 || kind === 0x90) {
        close(channel * 128 + pitch, pitch, tick)
      }
    }
  }

  // A note still sounding at the end of the track ends at the track's last tick.
  for (const [key, sounding] of open) {
    for (const note of sounding) {
      notes.push({ pitch: key % 128, startTick: note.startTick, endTick: tick, velocity: note.velocity })
    }
  }
  notes.sort((a, b) => a.startTick - b.startTick || a.pitch - b.pitch)
  return { name, notes }
}

/** Read a standard MIDI file (format 0 or 1). Throws an `Error` with a plain message on bad input. */
export function parseMidi(bytes: Uint8Array): MidiFile {
  const isHeader =
    bytes.length >= 4 && bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64
  if (!isHeader) throw new Error(NOT_MIDI)

  const head = new Cursor(bytes, 4, bytes.length)
  const headerLength = head.u32()
  if (headerLength < 6) throw new Error(NOT_MIDI)
  const headerEnd = head.pos + headerLength
  head.u16() // format: 0 and 1 read the same way here
  const trackCount = head.u16()
  const division = head.u16()
  if (division & 0x8000) throw new Error('A MIDI file with SMPTE time division is not supported.')
  if (division === 0) throw new Error('The MIDI file has a time division of zero.')
  if (headerEnd > bytes.length) throw new Error(CUT_SHORT)

  const tempos: MidiFile['tempos'] = []
  const timeSignatures: MidiFile['timeSignatures'] = []
  const tracks: MidiTrack[] = []
  const chunks = new Cursor(bytes, headerEnd, bytes.length)
  while (tracks.length < trackCount) {
    const id = latin1(bytes, chunks.pos, Math.min(4, bytes.length - chunks.pos))
    chunks.skip(4)
    const length = chunks.u32()
    if (length > bytes.length - chunks.pos) throw new Error(CUT_SHORT)
    if (id === 'MTrk') tracks.push(parseTrack(bytes, chunks.pos, chunks.pos + length, tempos, timeSignatures))
    chunks.skip(length)
  }

  tempos.sort((a, b) => a.tick - b.tick) // stable: events at one tick keep file order
  timeSignatures.sort((a, b) => a.tick - b.tick)
  return { ticksPerQuarter: division, tempos, timeSignatures, tracks }
}

type TempoSegment = { tick: number; seconds: number; microsPerQuarter: number }

/** The tempo map as segments with the second each begins at. Starts at tick 0, 120 bpm unless a tempo event says otherwise. */
function tempoSegments(file: MidiFile): TempoSegment[] {
  const segments: TempoSegment[] = [{ tick: 0, seconds: 0, microsPerQuarter: DEFAULT_MICROS_PER_QUARTER }]
  const tempos = [...file.tempos].sort((a, b) => a.tick - b.tick)
  for (const tempo of tempos) {
    const last = segments[segments.length - 1]
    if (tempo.tick === last.tick) {
      last.microsPerQuarter = tempo.microsPerQuarter // the later event at one tick wins
      continue
    }
    const seconds =
      last.seconds + ((tempo.tick - last.tick) / file.ticksPerQuarter) * (last.microsPerQuarter / 1e6)
    segments.push({ tick: tempo.tick, seconds, microsPerQuarter: tempo.microsPerQuarter })
  }
  return segments
}

/** The microseconds per quarter in force at `tick`: the last tempo event at or before it, 120 bpm when none is. */
export function tempoAtTick(tempos: MidiFile['tempos'], tick: number): number {
  let micros = DEFAULT_MICROS_PER_QUARTER
  let at = -Infinity
  for (const tempo of tempos) {
    if (tempo.tick <= tick && tempo.tick >= at) {
      micros = tempo.microsPerQuarter // the later event at one tick wins
      at = tempo.tick
    }
  }
  return micros
}

/** Every note of every track with its start and length in seconds, sorted by start. */
export function notesInSeconds(file: MidiFile): TimedNote[] {
  const segments = tempoSegments(file)
  const toSeconds = (tick: number): number => {
    let low = 0
    let high = segments.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (segments[mid].tick <= tick) low = mid
      else high = mid - 1
    }
    const seg = segments[low]
    return seg.seconds + ((tick - seg.tick) / file.ticksPerQuarter) * (seg.microsPerQuarter / 1e6)
  }

  const out: TimedNote[] = []
  file.tracks.forEach((track, index) => {
    for (const note of track.notes) {
      const start = toSeconds(note.startTick)
      out.push({
        track: index,
        pitch: note.pitch,
        start,
        duration: toSeconds(note.endTick) - start,
        velocity: note.velocity,
      })
    }
  })
  return out.sort((a, b) => a.start - b.start || a.track - b.track || a.pitch - b.pitch)
}

/** True when no note starts before the one before it has ended. */
function oneAtATime(notes: readonly MidiNote[]): boolean {
  let soundingUntil = -Infinity
  for (const note of notes) {
    if (note.startTick < soundingUntil) return false
    soundingUntil = Math.max(soundingUntil, note.endTick)
  }
  return true
}

/**
 * The track indexes of the two parts, as `Include/midi.ily` writes them. The melody is the track
 * with notes that never has two sounding at once (the later one, if two qualify); the chords are the
 * first other track with notes. When no track qualifies, a melody written in chords itself, the
 * melody is the last track with notes, provided another track with notes comes before it
 * (`midi.ily` writes the chord staff first). Null where a part is absent. Names are not consulted.
 */
export function melodyParts(file: MidiFile): { chords: number | null; melody: number | null } {
  let melody: number | null = null
  for (let index = 0; index < file.tracks.length; index++) {
    const notes = file.tracks[index].notes
    if (notes.length > 0 && oneAtATime(notes)) melody = index
  }
  if (melody === null) {
    const withNotes = file.tracks.flatMap((track, index) => (track.notes.length > 0 ? [index] : []))
    if (withNotes.length >= 2) melody = withNotes[withNotes.length - 1]
  }
  const chords = file.tracks.findIndex((track, index) => index !== melody && track.notes.length > 0)
  return { chords: chords === -1 ? null : chords, melody }
}
