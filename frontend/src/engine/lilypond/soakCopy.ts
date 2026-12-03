// Every string the Gate C soak page shows (frontend/engine/soak.html, soakPage.ts).
import type { SoakSummary } from './soakLogic'

const ms = (value: number) => `${value.toLocaleString('en-US')} ms`

export const SOAK_COPY = {
  title: 'LilyPond engine soak',
  intro: (jobs: number, build: string) =>
    `Compiles ${jobs} public-domain charts in rotation in this tab with engine build ${build}, one at a time, ` +
    'each the first pass at the chart’s own key. A compile passes when it returns a PDF within 2% of the size ' +
    'of that chart’s first compile in this session.',
  introLoading: 'Loading the job list…',
  keepAwake: 'Keep this tab in front and the screen on until it finishes. Nothing runs until you press Start.',
  countLabel: 'Compiles',
  start: 'Start',
  copy: 'Copy results',
  columns: ['#', 'Chart', 'Pass', 'Time', 'Bytes', 'Result'] as const,
  ok: 'ok',
  fail: (error: string) => `fail: ${error}`,
  milliseconds: ms,
  bytes: (value: number | null) => (value === null ? '—' : value.toLocaleString('en-US')),
  badCount: 'Enter a whole number of compiles, 1 or more.',
  loadingJobs: 'Fetching the job list and the page-start include…',
  loadingEngine: 'Loading the engine (about 31 MB the first time)…',
  running: (index: number, count: number, chart: string) => `Compiling ${index} of ${count}: ${chart}`,
  finished: (failed: number) => (failed === 0 ? 'Finished with no failures.' : `Finished with ${failed} failed.`),
  setupFailed: (error: string) => `The soak could not start: ${error}`,
  copied: 'Copied the results to the clipboard as JSON.',
  copyFailed: 'The clipboard refused. The results are in the box below: select all and copy.',
  notStarted: 'Not started.',
  // The Result column's reasons and the empty-list error (soakLogic.ts).
  notAPdf: (head: string) => `the output is not a PDF (it starts "${head}")`,
  sizeOff: (bytes: number, offPercent: string, firstBytes: number) =>
    `${bytes} bytes is ${offPercent}% off the first compile of this chart (${firstBytes} bytes)`,
  noJobs: 'the soak has no jobs',
  summary: (summary: SoakSummary, count: number) =>
    `Done ${summary.done} of ${count} · failed ${summary.failed} · slowest ` +
    (summary.slowest ? `${ms(summary.slowest.ms)} (#${summary.slowest.index}, ${summary.slowest.chart})` : '—'),
} as const
