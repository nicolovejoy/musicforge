// Shell of the melody spike page (#1105, frontend/engine/melody-spike.html). Prepare compiles the
// chosen public-domain song in the chosen concert key to MIDI through the engine (melodyWrapperContent),
// reads it (prepareFromOutput) and shows the numbers; Play hands the notes, scaled by the tempo slider,
// to the Web Audio player. The decisions are in melodySpikeLogic.ts, the strings in melodySpikeCopy.ts.
// body[data-melody] is idle, preparing, ready, playing or failed.
import jobsUrl from './soakJobs.json?url'
import { createLilyPondEngine, type LilyPondEngine } from './lilypondEngineClient'
import { ENGINE_BUILD, LilyPondEngineError, type CompileInput } from './lilypondEngineLogic'
import { WRAPPER_NAME } from './engraver'
import { melodyWrapperContent } from './melodyMidiLogic'
import { createMelodyPlayer, type MelodyPlayer } from './melodyPlayer'
import { scaleTempo } from './melodyPlayerLogic'
import { MELODY_SPIKE_COPY as COPY } from './melodySpikeCopy'
import {
  controlState,
  keyLabel,
  keysForSong,
  melodyResultsJson,
  prepareFromOutput,
  resultsLine,
  type MelodyPhase,
  type Prepared,
} from './melodySpikeLogic'
import { errorText, type SoakJob, type SoakJobList } from './soakLogic'
import { renderOctave } from './wrapperLogic'

/** A fresh engrave takes 7 to 20 s on a small tablet; a slow device gets room. */
const COMPILE_TIMEOUT_MS = 5 * 60 * 1000

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const songSelect = byId<HTMLSelectElement>('spike-song')
const keySelect = byId<HTMLSelectElement>('spike-key')
const prepareButton = byId<HTMLButtonElement>('spike-prepare')
const playButton = byId<HTMLButtonElement>('spike-play')
const stopButton = byId<HTMLButtonElement>('spike-stop')
const chordsBox = byId<HTMLInputElement>('spike-chords')
const melodyBox = byId<HTMLInputElement>('spike-melody')
const tempoSlider = byId<HTMLInputElement>('spike-tempo')
const tempoValue = byId<HTMLOutputElement>('spike-tempo-value')
const statusLine = byId<HTMLParagraphElement>('spike-status')
const resultsLineEl = byId<HTMLParagraphElement>('spike-results')
const copyButton = byId<HTMLButtonElement>('spike-copy')
const fallback = byId<HTMLTextAreaElement>('spike-fallback')

let list: SoakJobList | null = null
let engine: LilyPondEngine | null = null
let player: MelodyPlayer | null = null
let phase: MelodyPhase = 'idle'
let prepared: Extract<Prepared, { ok: true }> | null = null
let lastRun: { song: string; key: string; compileMs: number } | null = null

function setPhase(next: MelodyPhase) {
  phase = next
  document.body.dataset.melody = next
  const state = controlState(next)
  prepareButton.disabled = !state.prepare || list === null
  playButton.disabled = !state.play
  stopButton.disabled = !state.stop
  copyButton.disabled = !state.copy
  songSelect.disabled = !state.pickers
  keySelect.disabled = !state.pickers
}

function chosenJob(): SoakJob {
  const job = list?.jobs[songSelect.selectedIndex]
  if (!job) throw new Error('No song is chosen.')
  return job
}

function fillKeys() {
  const keys = keysForSong(chosenJob().key)
  keySelect.replaceChildren(
    ...keys.map((key) => {
      const option = document.createElement('option')
      option.value = key
      option.textContent = keyLabel(key)
      return option
    }),
  )
  keySelect.value = keys[0]
}

function getPlayer(): MelodyPlayer {
  if (!player) {
    player = createMelodyPlayer()
    player.setMuted('chords', !chordsBox.checked)
    player.setMuted('melody', !melodyBox.checked)
    player.onEnded = () => {
      if (phase !== 'playing') return
      statusLine.textContent = COPY.ended
      setPhase('ready')
    }
  }
  return player
}

/** Song or key changed: the prepared tune no longer matches the pickers. */
function pickerChanged() {
  player?.stop()
  prepared = null
  lastRun = null
  resultsLineEl.textContent = ''
  fallback.hidden = true
  statusLine.textContent = COPY.changed
  setPhase('idle')
}

function compileInput(job: SoakJob, key: string): CompileInput {
  const files: Record<string, string> = {}
  for (const [name, text] of Object.entries(list?.includes ?? {})) files[`Include/${name}`] = text
  files[`Core/${job.core}`] = job.coreText
  const source = melodyWrapperContent({
    coreInclude: `../Core/${job.core}`,
    concertKey: key,
    renderOctave: renderOctave(0, job.baseOctave, 'treble', 'standard'),
  })
  return { source, files, filename: WRAPPER_NAME }
}

async function prepare() {
  const job = chosenJob()
  const key = keySelect.value
  player?.stop()
  prepared = null
  lastRun = null
  resultsLineEl.textContent = ''
  fallback.hidden = true
  setPhase('preparing')
  try {
    if (!engine) engine = createLilyPondEngine({ compileTimeoutMs: COMPILE_TIMEOUT_MS })
    statusLine.textContent = COPY.loadingEngine
    await engine.load() // a no-op once loaded, and starts a new worker after a failure
    statusLine.textContent = COPY.compiling(job.title, keyLabel(key))
    const output = await engine.compile(compileInput(job, key))
    const result = prepareFromOutput(output.files)
    if (!result.ok) {
      const names = Object.keys(output.files).join(', ') || COPY.noFiles
      const logs = output.logs.join('\n')
      console.warn(`melody spike: no tune. Files returned: ${names}\n${logs}`)
      statusLine.textContent =
        result.reason === 'no-midi'
          ? COPY.noMidi(names)
          : result.reason === 'no-melody'
            ? COPY.noMelody
            : COPY.unreadable(result.detail ?? '')
      setPhase('failed')
      return
    }
    prepared = result
    lastRun = { song: job.title, key, compileMs: output.ms }
    resultsLineEl.textContent = resultsLine(output.ms, result.summary)
    statusLine.textContent = COPY.ready
    setPhase('ready')
  } catch (error) {
    const logs = error instanceof LilyPondEngineError ? error.logs.join('\n') : ''
    if (logs) console.warn(`melody spike: compile logs\n${logs}`)
    statusLine.textContent = COPY.compileFailed(errorText(error))
    setPhase('failed')
  }
}

async function play() {
  if (!prepared) return
  const notes = scaleTempo(prepared.notes, Number(tempoSlider.value)) // read now: moving the slider later changes nothing
  statusLine.textContent = COPY.playing
  setPhase('playing')
  try {
    await getPlayer().play(notes, prepared.parts)
  } catch (error) {
    statusLine.textContent = COPY.playFailed(errorText(error))
    setPhase('ready')
  }
}

function stop() {
  player?.stop()
  statusLine.textContent = COPY.stopped
  if (phase === 'playing') setPhase('ready')
}

async function copyResults() {
  if (!prepared || !lastRun) return
  const json = melodyResultsJson({ build: ENGINE_BUILD, ...lastRun, summary: prepared.summary })
  try {
    await navigator.clipboard.writeText(json)
    fallback.hidden = true
    statusLine.textContent = COPY.copied
  } catch {
    fallback.value = json
    fallback.hidden = false
    fallback.select()
    statusLine.textContent = COPY.copyFailed
  }
}

async function start() {
  try {
    statusLine.textContent = COPY.loadingSongs
    const response = await fetch(jobsUrl)
    if (!response.ok) throw new Error(`${jobsUrl}: HTTP ${response.status}`)
    list = (await response.json()) as SoakJobList
    songSelect.replaceChildren(
      ...list.jobs.map((job) => {
        const option = document.createElement('option')
        option.textContent = job.title
        return option
      }),
    )
    fillKeys()
    statusLine.textContent = COPY.notPrepared
    setPhase('idle')
  } catch (error) {
    statusLine.textContent = COPY.setupFailed(errorText(error))
    setPhase('failed')
  }
}

document.title = COPY.title
byId('spike-title').textContent = COPY.title
byId('spike-intro').textContent = COPY.intro(ENGINE_BUILD)
byId('spike-song-label').textContent = COPY.songLabel
byId('spike-key-label').textContent = COPY.keyLabel
byId('spike-chords-label').textContent = COPY.chordsLabel
byId('spike-melody-label').textContent = COPY.melodyLabel
byId('spike-tempo-label').textContent = COPY.tempoLabel
byId('spike-tempo-hint').textContent = COPY.tempoHint
prepareButton.textContent = COPY.prepare
playButton.textContent = COPY.play
stopButton.textContent = COPY.stop
copyButton.textContent = COPY.copy
tempoValue.textContent = COPY.tempoValue(Number(tempoSlider.value))

songSelect.addEventListener('change', () => {
  fillKeys()
  pickerChanged()
})
keySelect.addEventListener('change', pickerChanged)
prepareButton.addEventListener('click', () => void prepare())
playButton.addEventListener('click', () => void play())
stopButton.addEventListener('click', stop)
copyButton.addEventListener('click', () => void copyResults())
chordsBox.addEventListener('change', () => player?.setMuted('chords', !chordsBox.checked))
melodyBox.addEventListener('change', () => player?.setMuted('melody', !melodyBox.checked))
tempoSlider.addEventListener('input', () => {
  tempoValue.textContent = COPY.tempoValue(Number(tempoSlider.value))
})

setPhase('idle')
prepareButton.disabled = true // until the song list is in
void start()
