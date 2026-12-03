// Every string the book spike page shows (frontend/engine/book-spike.html, bookSpikePage.ts).
const ms = (value: number) => `${value.toLocaleString('en-US')} ms`

export const BOOK_SPIKE_COPY = {
  title: 'Book PDF spike',
  bookTitle: 'Spike Book',
  contentsBookmark: 'Table of Contents',
  intro: (build: string) =>
    `Compiles one LilyPond book of public-domain charts twice in this tab with engine build ${build}: ` +
    'pass one as written, pass two with a blank page wherever a two-page song would start on a right-hand page, ' +
    'or a three-page song on the side its chart does not ask for. The times answer whether a setlist can be made ' +
    'into a book PDF on this device.',
  keepAwake:
    'Keep this tab in front and the screen on until it says "Finished". The link to the PDF appears then. ' +
    'Nothing runs until you press Start.',
  countLabel: 'Songs',
  start: 'Start',
  copy: 'Copy results',
  columns: ['Pass', 'Time', 'Bytes', 'Pages', 'Result'] as const,
  ok: 'ok',
  fail: (error: string) => `fail: ${error}`,
  milliseconds: ms,
  number: (value: number | null) => (value === null ? '—' : value.toLocaleString('en-US')),
  badCount: 'Enter a whole number of songs, 1 to 200.',
  loading: 'Fetching the charts and loading the engine (about 31 MB the first time)…',
  loaded: (loadMs: number) => `Engine loaded in ${ms(loadMs)}.`,
  running: (pass: number, songs: number) => `Compiling pass ${pass} of 2: one book of ${songs} songs…`,
  finished: (failed: number, passesRun: number) =>
    failed === 0
      ? 'Finished. Both passes made a PDF.'
      : `Finished with ${failed} failed.${passesRun < 2 ? ' Pass two was not run.' : ''}`,
  noBookmarks: (error: string) => `The bookmarks could not be added (${error}). The PDF is the book as compiled.`,
  setupFailed: (error: string) => `The spike could not start: ${error}`,
  copied: 'Copied the results to the clipboard as JSON.',
  copiedEarly: 'Copied what there is so far. The run has not finished: copy again when it says "Finished".',
  copyFailed: 'The clipboard refused. The results are in the box below: select all and copy.',
  notStarted: 'Not started.',
  openBook: 'Open the book PDF',
  openPassOne: 'Open the pass 1 PDF (no blank pages: not the finished book)',
} as const
