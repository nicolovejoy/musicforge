// Writes the three contents-editor mocks as static HTML, styled by the app's own Tailwind config, theme tokens and
// base CSS (frontend/src/index.css), with the app's font inlined. Mock only: nothing here is imported by the app.
// Run from anywhere, after `npm ci` in frontend/:  node docs/superpowers/specs/2026-12-20-contents-editor-mocks/build.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND = resolve(HERE, '../../../../frontend');
const copy = JSON.parse(readFileSync(join(FRONTEND, 'src/content/manySongsPdf.json'), 'utf8'));
const text = copy.editor;

// ---- helpers ------------------------------------------------------------------------------------------------------

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fill = (template, values) => template.replace(/\{(\w+)\}/g, (place, name) => (name in values ? String(values[name]) : place));
const plural = (pair, count) => (count === 1 ? pair.one : fill(pair.many, { count }));
const pagesLine = (s) => fill(s.first === s.last ? copy.versionPages.one : copy.versionPages.many, s);

// The app's own two control classes (ContentsEditorDialog.tsx).
const BUTTON = 'min-h-11 min-w-11 px-3 border-2 border-line text-ink-strong disabled:opacity-50';
const FIELD = 'min-h-11 px-3 bg-surface border-2 border-line text-ink-strong rounded-none disabled:opacity-50';
const INPUT = `${FIELD} w-full`;

// Copy the mocks add. Listed in README.md for the owner to confirm; nothing here is in manySongsPdf.json.
const NEW = {
  hintA: 'Check each title and the page it starts on. A song runs to the page before the next one starts.',
  hintB: 'Check the songs one at a time. A song runs to the page before the next one starts.',
  find: 'Find a song',
  guessTag: 'Guess',
  pageOf: 'Page where {title} starts',
  showPages: 'Show the pages of {title}',
  hidePages: 'Hide the pages of {title}',
  pagesButton: 'Pages',
  earlier: 'One page earlier',
  later: 'One page later',
  addSong: 'Add a song',
  newTitleName: 'Title of the new song',
  pagePlaceholder: 'Page',
  toFix: { one: '1 song needs a fix before you can save.', many: '{count} songs need a fix before you can save.' },
  showFix: 'Show it',
  songOf: 'Song {n} of {count}',
  allSongs: 'All songs',
  previous: 'Previous song',
  next: 'Next song',
  nextGuess: 'Go to the next guess',
  showSongs: 'Show the songs',
  hideSongs: 'Hide the songs',
  close: 'Close this song',
  moved: '{title} now starts on page {page}. {before} is now {pages}.',
};

/** A drawn stand-in for a page thumbnail: a title where a song starts, then staves. */
function thumb(title, border = 'border-line') {
  return `<div class="mock-thumb border-2 ${border}" aria-hidden="true">${title ? `<div class="mock-thumb-title">${esc(title)}</div>` : ''}<div class="mock-staves${title ? '' : ' mock-staves-full'}"></div></div>`;
}

// ---- the five states ------------------------------------------------------------------------------------------------

/** Songs from starts, as rangesFromStarts does: each runs to the page before the next start. */
function songsFrom(starts, numPages) {
  return starts.map((s, i) => ({ ...s, n: i + 1, first: s.page, last: i + 1 < starts.length ? Math.max(s.page, starts[i + 1].page - 1) : numPages }));
}

const FIVE = [
  { title: 'Autumn Leaves', page: 1 }, { title: 'Blue Bossa', page: 3 }, { title: 'Corcovado', page: 6 },
  { title: 'Lush Life', page: 9 }, { title: 'Wave', page: 11 },
];

function bigBook() {
  const firsts = ['Blue', 'Distant', 'Early', 'Easy', 'Golden', 'Green', 'Last', 'Late', 'Little', 'Lonely', 'Midnight', 'Old', 'Open', 'Paper', 'Quiet', 'Second', 'Silver', 'Slow', 'Summer', 'Winter'];
  const seconds = ['Avenue', 'Garden', 'Harbor', 'Lantern', 'Letter', 'Morning', 'Promise', 'River', 'Samba', 'Street', 'Train', 'Waltz', 'Window'];
  const lengths = [1, 2, 2, 1, 3, 2, 1, 2, 1, 2];
  const titles = firsts.flatMap((a) => seconds.map((b) => `${a} ${b}`)).slice(0, 246);
  let page = 3; // two pages of front matter belong to no song
  const starts = titles.map((title, i) => {
    const start = { title, page, guessed: true, leftOut: [3, 77, 150, 201].includes(i) };
    page += lengths[i % lengths.length];
    return start;
  });
  starts[5] = { title: '', page: starts[5].page, noTitle: true }; // one the person added and has not titled
  return { starts, numPages: page - 1 };
}
const BIG = bigBook();

const STATES = [
  {
    id: 'five-guessed', label: 'Five guessed songs', pdf: 'Gig Book', numPages: 12, done: text.use, from: 'pageText',
    starts: FIVE.map((s) => ({ ...s, guessed: true })),
  },
  {
    id: 'editing', label: 'One song being edited', pdf: 'Gig Book', numPages: 12, done: text.use, from: 'pageText',
    starts: FIVE.map((s) => ({ ...s, guessed: true })), editing: 3,
  },
  {
    id: 'left-out', label: 'One song left out: the catalog has it', pdf: 'Gig Book', numPages: 12, done: text.use, from: 'pageText',
    starts: FIVE.map((s) => ({ ...s, guessed: true, leftOut: s.title === 'Lush Life' })), focus: 4,
  },
  {
    id: 'many', label: 'A 246-song PDF', pdf: 'Session Book', numPages: BIG.numPages, done: text.save, from: 'contents',
    starts: BIG.starts, notice: `<p role="status" class="text-sm text-ink-muted">${esc(text.splitNote)}</p>`,
  },
  {
    id: 'all-left-out', label: 'Every song left out', pdf: 'Three Standards', numPages: 7, done: text.use, from: 'pageText',
    starts: [{ title: 'All of Me', page: 1 }, { title: 'Lush Life', page: 3 }, { title: 'Misty', page: 6 }].map((s) => ({ ...s, guessed: true, leftOut: true })),
  },
].map((state) => {
  const songs = songsFrom(state.starts, state.numPages);
  const kept = songs.filter((s) => !s.leftOut);
  return {
    ...state, songs, kept,
    leftOutCount: songs.length - kept.length,
    guessCount: songs.filter((s) => s.guessed).length,
    toFix: kept.filter((s) => s.noTitle).length,
  };
});

// ---- lines every mock shares ---------------------------------------------------------------------------------------

const countLine = (st) => (st.songs.length === 0 ? text.count.none : plural(text.count, st.songs.length));
const leftOutCountLine = (st) => (st.leftOutCount === 0 ? '' : plural(text.leftOut.count, st.leftOutCount));
const guessLine = (st) => (st.guessCount === 0 ? '' : plural(st.from === 'contents' ? text.guess.fromContents : text.guess.found, st.guessCount));
const guessLabel = (st) => (st.from === 'contents' ? text.guess.labelFromContents : text.guess.label);
const canSave = (st) => st.kept.length > 0 && st.toFix === 0;
const clearButton = (st) => (st.guessCount === 0 ? '' : `<button type="button" class="${BUTTON} shrink-0">${esc(text.guess.clear)}</button>`);
const statusLines = (st) => `
  <div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
    <p role="status" class="font-medium">${esc(countLine(st))}</p>
    ${leftOutCountLine(st) ? `<p role="status" class="text-ink-muted">${esc(leftOutCountLine(st))}</p>` : ''}
    ${guessLine(st) ? `<p role="status" class="text-ink-muted">${esc(guessLine(st))}</p>` : ''}
  </div>`;
const findBox = (cls = '') => `<input type="search" aria-label="${esc(NEW.find)}" placeholder="${esc(NEW.find)}" class="${INPUT} ${cls}">`;

/** A song's notes as the open block shows them today: the guess label, the left-out note, what to fix. */
function noteLines(st, s) {
  return [
    s.guessed ? `<p class="text-sm text-ink-muted">${esc(guessLabel(st))}</p>` : '',
    s.leftOut ? `<p class="text-sm font-medium text-ink-strong">${esc(text.leftOut.note)}</p>` : '',
    s.noTitle ? `<p class="text-sm text-danger">${esc(copy.notes.noTitle)}</p>` : '',
  ].join('');
}

function footer(st, extra = '') {
  return `
  <div class="shrink-0 space-y-2 border-t-2 border-line p-3">
    ${st.kept.length === 0 ? `<p role="status" class="text-sm text-ink-muted">${esc(text.leftOut.all)}</p>` : ''}
    ${st.toFix > 0 ? `<div class="flex items-center justify-between gap-2"><p role="status" class="text-sm text-danger">${esc(plural(NEW.toFix, st.toFix))}</p><button type="button" class="${BUTTON}">${esc(NEW.showFix)}</button></div>` : ''}
    ${st.notice ?? ''}
    ${extra}
    <div class="flex gap-2 lg:justify-end">
      <button type="button" class="${BUTTON} flex-1 lg:w-56 lg:flex-none">${esc(text.cancel)}</button>
      <button type="button" class="${BUTTON} flex-1 bg-accent-tint font-medium lg:w-56 lg:flex-none"${canSave(st) ? '' : ' disabled'}>${esc(st.done)}</button>
    </div>
  </div>`;
}

function frame(st, { header, body, foot }) {
  return `
<section id="${st.id}" class="state fixed inset-0 z-50 flex-col overflow-hidden bg-panel text-ink-strong" role="dialog" aria-modal="true" aria-labelledby="${st.id}-h">
  <div class="shrink-0 space-y-2 border-b-2 border-line p-3">${header}</div>
  ${body}
  ${foot}
</section>`;
}
const heading = (st) => `<h2 id="${st.id}-h" tabindex="0" class="text-lg font-bold">${esc(fill(text.heading, { pdf: st.pdf }))}</h2>`;
const titleInput = (s, cls = '') => `<input type="text" value="${esc(s.title)}" placeholder="${esc(text.titlePlaceholder)}" aria-label="${esc(fill(text.titleName, { page: s.first }))}" class="${INPUT} ${s.leftOut ? 'text-ink-muted line-through' : ''} ${cls}">`;
const nameOf = (s) => s.title || text.titlePlaceholder;
const removeButton = (s, cls = '') => `<button type="button" class="${BUTTON} text-danger ${cls}">${esc(fill(text.removeStart, { page: s.first }))}</button>`;
const anotherButton = (cls = '') => `<button type="button" class="${BUTTON} ${cls}">${esc(text.anotherHere)}</button>`;

/** Pages by number: which song starts there (the first, for the picture) and which song holds the page. */
function pageIndex(st) {
  const startsOn = new Map();
  const holder = new Map();
  for (const s of st.songs) {
    if (!startsOn.has(s.first)) startsOn.set(s.first, []);
    startsOn.get(s.first).push(s);
    for (let p = s.first; p <= s.last; p += 1) holder.set(p, s);
  }
  return { startsOn, holder };
}

// ---- Mock A: a songs table beside a page strip -----------------------------------------------------------------------

function mockA(st) {
  const { startsOn, holder } = pageIndex(st);
  const selected = st.editing ?? null;
  const COLS = 'grid grid-cols-[minmax(0,1fr)_3.5rem_2rem_2.75rem] items-center gap-2 lg:grid-cols-[minmax(0,1fr)_5rem_4rem_4rem_5rem]';

  const context = (s) => {
    const pages = [s.first - 1, s.first, s.first + 1].filter((p) => p >= 1 && p <= st.numPages);
    return `
      <div class="grid max-w-md grid-cols-3 gap-2">
        ${pages.map((p) => {
          const here = p === s.first;
          const of = holder.get(p);
          return `<div class="space-y-1">${thumb(startsOn.get(p)?.[0]?.title, here ? 'border-accent' : 'border-line')}
            <p class="text-sm ${here ? 'font-medium' : 'text-ink-muted'}">${esc(fill(text.pageLabel, { page: p }))}</p>
            <p class="truncate text-sm text-ink-muted">${of ? esc(nameOf(of)) : '&nbsp;'}</p></div>`;
        }).join('')}
      </div>`;
  };

  const row = (s) => {
    const open = s.n === selected;
    return `
    <li class="px-3 py-2 ${open ? 'border-2 border-accent' : 'border-b border-line'}"${s.leftOut ? ' data-left-out' : ''}>
      <div class="${COLS}">
        ${titleInput(s)}
        <input type="text" inputmode="numeric" value="${s.first}" aria-label="${esc(fill(NEW.pageOf, { title: nameOf(s) }))}" class="${INPUT} px-1 text-center">
        <span class="text-center text-sm text-ink-muted"><span class="sr-only">${esc(copy.entryColumns.last)} </span>${s.last}</span>
        <span class="hidden text-sm text-ink-muted lg:block">${s.guessed ? esc(NEW.guessTag) : ''}</span>
        <button type="button" aria-expanded="${open}" aria-label="${esc(fill(open ? NEW.hidePages : NEW.showPages, { title: nameOf(s) }))}" class="${BUTTON} px-0 lg:px-3 ${open ? 'border-accent' : ''}">
          <span class="lg:hidden" aria-hidden="true">${open ? '▴' : '▾'}</span><span class="hidden lg:inline">${esc(NEW.pagesButton)}</span>
        </button>
      </div>
      ${!open && s.guessed ? `<p class="text-xs text-ink-muted lg:hidden">${esc(NEW.guessTag)}</p>` : ''}
      ${!open && s.leftOut ? `<p class="mt-1 text-sm font-medium">${esc(text.leftOut.note)}</p>` : ''}
      ${!open && s.noTitle ? `<p class="mt-1 text-sm text-danger">${esc(copy.notes.noTitle)}</p>` : ''}
      ${open ? `
      <div class="mt-2 space-y-2">
        ${context(s)}
        <div class="flex max-w-md gap-2">
          <button type="button" class="${BUTTON} flex-1">${esc(NEW.earlier)}</button>
          <button type="button" class="${BUTTON} flex-1">${esc(NEW.later)}</button>
        </div>
        ${noteLines(st, s)}
        <div class="flex flex-col gap-2 lg:flex-row lg:justify-between">
          ${anotherButton()}
          ${removeButton(s)}
        </div>
      </div>` : ''}
    </li>`;
  };

  const pane = Array.from({ length: st.numPages }, (_, i) => i + 1).map((p) => {
    const here = startsOn.get(p) ?? [];
    const inSelected = selected !== null && holder.get(p)?.n === selected;
    return `
      <div class="space-y-1 p-2 ${inSelected ? 'bg-surface-hover' : ''}">
        ${thumb(here[0]?.title, here.length > 0 ? 'border-accent' : 'border-line')}
        <p class="text-sm font-medium">${esc(fill(text.pageLabel, { page: p }))}</p>
        ${here.length > 0
          ? here.map((s) => `<p class="truncate text-sm ${s.leftOut ? 'text-ink-muted line-through' : ''}">${esc(nameOf(s))}</p>`).join('')
          : `<button type="button" aria-label="${esc(fill(text.startHereName, { page: p }))}" class="${BUTTON} w-full bg-accent-tint px-1 text-sm">${esc(text.startHere)}</button>`}
      </div>`;
  }).join('');

  const addRow = `
          <form class="grid grid-cols-[minmax(0,1fr)_4.5rem_auto] gap-2 p-3 lg:grid-cols-[minmax(0,1fr)_5rem_auto]">
            <input type="text" placeholder="${esc(text.titlePlaceholder)}" aria-label="${esc(NEW.newTitleName)}" class="${INPUT}">
            <input type="text" inputmode="numeric" placeholder="${esc(NEW.pagePlaceholder)}" aria-label="${esc(text.startsOnPage)}" class="${INPUT} px-1 text-center">
            <button type="button" class="${BUTTON}">${esc(NEW.addSong)}</button>
          </form>`;

  return frame(st, {
    header: `
      ${heading(st)}
      <p class="text-sm text-ink-muted">${esc(NEW.hintA)}</p>
      ${statusLines(st)}
      <div class="flex gap-2">${findBox('lg:max-w-sm')}${clearButton(st)}</div>`,
    body: `
      <div class="flex min-h-0 flex-1">
        <div class="flex min-w-0 flex-1 flex-col lg:border-r-2 lg:border-line">
          <div class="${COLS} shrink-0 border-b-2 border-line px-3 py-1 text-xs text-ink-muted" aria-hidden="true">
            <span>${esc(copy.entryColumns.title)}</span><span class="text-center">${esc(copy.entryColumns.first)}</span><span class="text-center">${esc(copy.entryColumns.last)}</span><span class="hidden lg:block"></span><span></span>
          </div>
          <ul class="min-h-0 flex-1 overflow-y-auto">${st.songs.map(row).join('')}<li class="lg:hidden">${addRow}</li></ul>
          <div class="hidden shrink-0 border-t-2 border-line lg:block">${addRow}</div>
        </div>
        <div class="hidden min-h-0 w-[44%] shrink-0 overflow-y-auto lg:block">
          <div class="grid grid-cols-4 gap-1 p-2">${pane}</div>
        </div>
      </div>`,
    foot: footer(st),
  });
}

// ---- Mock B: a stepper, one song at a time ---------------------------------------------------------------------------

function mockB(st) {
  const { startsOn } = pageIndex(st);
  const current = st.songs[(st.editing ?? st.focus ?? 1) - 1];
  const stepOnPhone = st.editing !== undefined;
  const prev = st.songs[current.n - 2];
  const pair = current.first > 1 ? [current.first - 1, current.first] : [current.first, Math.min(current.first + 1, st.numPages)];

  const overviewRow = (s) => `
    <li class="space-y-1">
      <button type="button"${s.n === current.n ? ' aria-current="true"' : ''}${s.leftOut ? ' data-left-out' : ''} class="${BUTTON} flex w-full items-center justify-between gap-2 text-left ${s.n === current.n ? 'lg:border-accent' : ''}">
        <span class="min-w-0 truncate ${s.leftOut ? 'text-ink-muted line-through' : ''} ${s.noTitle ? 'text-danger' : ''}">${esc(s.noTitle ? copy.notes.noTitle : s.title)}</span>
        <span class="shrink-0 text-sm text-ink-muted">${s.guessed ? `${esc(NEW.guessTag)} · ` : ''}${esc(pagesLine(s))}</span>
      </button>
      ${s.leftOut ? `<p class="text-sm font-medium">${esc(text.leftOut.note)}</p>` : ''}
    </li>`;

  const figure = (p) => {
    const here = p === current.first;
    const of = here ? current : (p < current.first ? prev : current);
    return `
      <div class="space-y-1">
        ${thumb(startsOn.get(p)?.[0]?.title, here ? 'border-accent' : 'border-line')}
        <p class="text-sm ${here ? 'font-medium' : 'text-ink-muted'}">${esc(fill(text.pageLabel, { page: p }))}</p>
        <p class="truncate text-sm text-ink-muted">${of ? `${esc(nameOf(of))}, ${esc(pagesLine(of))}` : '&nbsp;'}</p>
      </div>`;
  };

  const step = `
    <div class="mx-auto max-w-2xl space-y-3 p-3">
      <div class="flex min-h-11 items-center justify-between gap-2">
        <p role="status" class="font-medium">${esc(fill(NEW.songOf, { n: current.n, count: st.songs.length }))}</p>
        <button type="button" class="${BUTTON} lg:hidden">${esc(NEW.allSongs)}</button>
      </div>
      <label class="block space-y-1 text-sm text-ink-muted"><span>${esc(copy.entryColumns.title)}</span>${titleInput(current, 'text-base')}</label>
      <div class="grid max-w-xs grid-cols-2 gap-3 lg:max-w-md">${pair.map(figure).join('')}</div>
      <div class="flex flex-col gap-2 lg:flex-row lg:items-center">
        <label class="flex shrink-0 items-center gap-2 text-sm text-ink-muted">
          <span class="shrink-0">${esc(text.startsOnPage)}</span>
          <input type="text" inputmode="numeric" value="${current.first}" class="${FIELD} w-20 text-center">
        </label>
        <div class="flex min-w-0 flex-1 gap-2">
          <button type="button" class="${BUTTON} flex-1"${current.first === 1 ? ' disabled' : ''}>${esc(NEW.earlier)}</button>
          <button type="button" class="${BUTTON} flex-1"${current.first === st.numPages ? ' disabled' : ''}>${esc(NEW.later)}</button>
        </div>
      </div>
      ${noteLines(st, current)}
      <div class="flex flex-col gap-2 lg:flex-row lg:justify-between">${anotherButton()}${removeButton(current)}</div>
      <div class="flex gap-2 border-t border-line pt-3">
        <button type="button" class="${BUTTON} flex-1"${current.n === 1 ? ' disabled' : ''}>${esc(NEW.previous)}</button>
        <button type="button" class="${BUTTON} flex-1 font-medium"${current.n === st.songs.length ? ' disabled' : ''}>${esc(NEW.next)}</button>
      </div>
    </div>`;

  const details = `
      <p class="text-sm text-ink-muted">${esc(NEW.hintB)}</p>
      ${statusLines(st)}`;

  return frame(st, {
    header: `${heading(st)}<div class="space-y-2 ${stepOnPhone ? 'hidden lg:block' : ''}">${details}</div>`,
    body: `
      <div class="flex min-h-0 flex-1">
        <div class="${stepOnPhone ? 'hidden lg:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col lg:w-[24rem] lg:border-r-2 lg:border-line">
          <div class="shrink-0 space-y-2 border-b border-line p-3">
            <div class="flex gap-2">${findBox()}<button type="button" class="${BUTTON} shrink-0">${esc(NEW.addSong)}</button></div>
            ${st.guessCount > 0 ? `<div class="flex flex-wrap gap-2"><button type="button" class="${BUTTON} bg-accent-tint">${esc(NEW.nextGuess)}</button>${clearButton(st)}</div>` : ''}
          </div>
          <ul class="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">${st.songs.map(overviewRow).join('')}</ul>
        </div>
        <div class="${stepOnPhone ? 'block' : 'hidden lg:block'} min-h-0 min-w-0 flex-1 overflow-y-auto">${step}</div>
      </div>`,
    foot: footer(st),
  });
}

// ---- Mock C: today's page list with an always-visible song summary ---------------------------------------------------

function mockC(st) {
  const { startsOn } = pageIndex(st);
  const editing = st.editing ?? null;
  const summaryOpenOnPhone = editing === null;
  // On a phone a long summary takes the whole body while it is open; a short one shares it with the pages.
  const summaryFills = summaryOpenOnPhone && st.songs.length > 8;
  const editingSong = editing === null ? null : st.songs[editing - 1];
  const before = editingSong ? st.songs[editing - 2] : null;

  const summaryRow = (s) => `
    <li class="space-y-1">
      <button type="button"${s.leftOut ? ' data-left-out' : ''} class="${BUTTON} flex w-full items-center justify-between gap-2 text-left ${s.n === editing ? '!border-accent' : ''}">
        <span class="min-w-0 truncate ${s.leftOut ? 'text-ink-muted line-through' : ''} ${s.noTitle ? 'text-danger' : ''}">${esc(s.noTitle ? copy.notes.noTitle : s.title)}</span>
        <span class="shrink-0 text-sm text-ink-muted">${s.guessed ? `${esc(NEW.guessTag)} · ` : ''}${esc(pagesLine(s))}</span>
      </button>
      ${s.leftOut ? `<p class="text-sm font-medium">${esc(text.leftOut.note)}</p>` : ''}
    </li>`;

  const closedBlock = (s) => `
    <div class="space-y-1">
      <button type="button"${s.leftOut ? ' data-left-out' : ''} class="${BUTTON} flex w-full items-center justify-between gap-2 text-left">
        <span class="min-w-0 truncate ${s.leftOut ? 'text-ink-muted line-through' : ''}">${esc(s.title)}</span>
        <span class="shrink-0 text-sm text-ink-muted">${esc(pagesLine(s))}</span>
      </button>
      ${s.guessed ? `<p class="text-sm text-ink-muted">${esc(NEW.guessTag)}</p>` : ''}
      ${s.leftOut ? `<p class="text-sm font-medium">${esc(text.leftOut.note)}</p>` : ''}
      ${s.noTitle ? `<p class="text-sm text-danger">${esc(copy.notes.noTitle)}</p>` : ''}
    </div>`;

  const openBlock = (s) => `
    <div class="mt-2 space-y-2 border-2 border-accent p-2"${s.leftOut ? ' data-left-out' : ''}>
      ${before ? `<p role="status" class="text-sm font-medium">${esc(fill(NEW.moved, { title: s.title, page: s.first, before: before.title, pages: pagesLine(before) }))}</p>` : ''}
      ${titleInput(s)}
      <p class="text-sm text-ink-muted">${esc(pagesLine(s))}</p>
      <div class="flex items-center gap-2 text-sm text-ink-muted">
        <label class="flex items-center gap-2"><span class="shrink-0">${esc(text.startsOnPage)}</span>
          <input type="text" inputmode="numeric" value="${s.first}" class="${FIELD} w-16 text-center"></label>
        <button type="button" aria-label="${esc(NEW.earlier)}" class="${BUTTON} text-base">−</button>
        <button type="button" aria-label="${esc(NEW.later)}" class="${BUTTON} text-base">+</button>
      </div>
      ${noteLines(st, s)}
      <div class="flex flex-col gap-2 lg:flex-row">
        <button type="button" class="${BUTTON} bg-accent-tint font-medium lg:flex-1">${esc(NEW.close)}</button>
        ${anotherButton('lg:flex-1')}
        ${removeButton(s, 'lg:flex-1')}
      </div>
    </div>`;

  const pageRow = (p) => {
    const here = startsOn.get(p) ?? [];
    const open = here.find((s) => s.n === editing);
    return `
    <div data-page="${p}" class="border-b border-line px-3 py-2">
      <div class="flex gap-3">
        <div class="w-24 shrink-0 lg:w-36">${thumb(here[0]?.title, here.length > 0 ? 'border-accent' : 'border-line')}</div>
        <div class="min-w-0 flex-1 space-y-2">
          <div class="flex min-h-11 flex-wrap items-center justify-between gap-2">
            <span class="text-sm font-medium">${esc(fill(text.pageLabel, { page: p }))}</span>
            ${here.length === 0 ? `<button type="button" aria-label="${esc(fill(text.startHereName, { page: p }))}" class="${BUTTON} bg-accent-tint">${esc(text.startHere)}</button>` : ''}
          </div>
          ${here.filter((s) => s !== open).map(closedBlock).join('')}
        </div>
      </div>
      ${open ? openBlock(open) : ''}
    </div>`;
  };

  return frame(st, {
    header: `
      ${heading(st)}
      <p class="text-sm text-ink-muted">${esc(text.hint)}</p>
      ${statusLines(st)}
      <button type="button" aria-expanded="${summaryOpenOnPhone}" class="${BUTTON} w-full lg:hidden">${esc(summaryOpenOnPhone ? NEW.hideSongs : NEW.showSongs)}</button>`,
    body: `
      <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div class="${summaryOpenOnPhone ? 'flex' : 'hidden lg:flex'} ${summaryFills ? 'flex-1 lg:flex-none' : 'max-h-[62%] shrink-0'} min-h-0 flex-col border-b-2 border-line lg:max-h-none lg:w-[22rem] lg:border-b-0 lg:border-r-2">
          <div class="shrink-0 space-y-2 border-b border-line p-3">
            <div class="flex gap-2">
              ${findBox()}
              <label class="flex shrink-0 items-center gap-2 text-sm text-ink-muted"><span class="shrink-0">${esc(text.goToPage)}</span>
                <input type="text" inputmode="numeric" class="${FIELD} w-16 text-center"></label>
            </div>
            ${clearButton(st)}
          </div>
          <ul class="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">${st.songs.map(summaryRow).join('')}</ul>
        </div>
        <div class="${summaryFills ? 'hidden lg:block' : ''} min-h-0 min-w-0 flex-1 overflow-y-auto">${Array.from({ length: st.numPages }, (_, i) => pageRow(i + 1)).join('')}</div>
      </div>`,
    foot: footer(st),
  });
}

// ---- pages ---------------------------------------------------------------------------------------------------------

const MOCKS = [
  { file: 'mock-a-table.html', name: 'Mock A: a songs table beside a page strip', render: mockA },
  { file: 'mock-b-stepper.html', name: 'Mock B: a stepper, one song at a time', render: mockB },
  { file: 'mock-c-summary.html', name: 'Mock C: today’s page list with a song summary', render: mockC },
];

const MOCK_CSS = `
.state { display: none; }
.state:target { display: flex; }
body:has(.state:target) .mock-index { display: none; }
.mock-thumb { position: relative; width: 100%; aspect-ratio: 612 / 792; overflow: hidden; background: #fff; container-type: inline-size; }
.mock-thumb-title { position: absolute; top: 6%; left: 0; right: 0; text-align: center; font-weight: 700; font-size: 8cqw; line-height: 1.1; color: #1b1815; white-space: nowrap; overflow: hidden; }
.mock-staves { position: absolute; left: 9%; right: 9%; top: 20%; bottom: 6%;
  background: repeating-linear-gradient(to bottom, #8a8a8a 0 1px, transparent 1px 2.4cqw);
  -webkit-mask-image: repeating-linear-gradient(to bottom, #000 0 10.6cqw, transparent 10.6cqw 21cqw);
          mask-image: repeating-linear-gradient(to bottom, #000 0 10.6cqw, transparent 10.6cqw 21cqw); }
.mock-staves-full { top: 8%; }
`;

function page(mock) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(mock.name)}</title>
<style>/*CSS*/</style>
</head>
<body class="font-sans">
<main class="mock-index h-full space-y-3 overflow-y-auto p-4 text-ink-strong">
  <h1 class="text-lg font-bold">${esc(mock.name)}</h1>
  <p class="text-sm text-ink-muted">A static mock of the contents editor. Nothing here works: each link shows one state. Use the browser's Back to return.</p>
  <ul class="space-y-2">
    ${STATES.map((st) => `<li><a href="#${st.id}" class="${BUTTON} flex items-center">${esc(st.label)}</a></li>`).join('')}
  </ul>
</main>
${STATES.map((st) => mock.render(st)).join('\n')}
</body>
</html>
`;
}

const work = mkdtempSync(join(tmpdir(), 'contents-editor-mocks-'));
const drafts = MOCKS.map((mock) => ({ mock, html: page(mock) }));
drafts.forEach(({ mock, html }) => writeFileSync(join(work, mock.file), html));

// The app's stylesheet, compiled for the classes the mocks use, plus the app's font and the mock's own few rules.
const font = readFileSync(join(FRONTEND, 'node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2')).toString('base64');
const fontFace = `@font-face{font-family:"Instrument Sans Variable";font-style:normal;font-display:block;font-weight:400 700;src:url(data:font/woff2;base64,${font}) format("woff2-variations");}`;
const cssOut = join(work, 'out.css');
execFileSync(join(FRONTEND, 'node_modules/.bin/tailwindcss'), [
  '-c', join(FRONTEND, 'tailwind.config.js'), '-i', join(FRONTEND, 'src/index.css'), '--content', join(work, '*.html'), '-o', cssOut, '--minify',
], { cwd: FRONTEND, stdio: ['ignore', 'ignore', 'inherit'] });
const css = `${fontFace}\n${readFileSync(cssOut, 'utf8')}\n${MOCK_CSS}`;
for (const { mock, html } of drafts) {
  writeFileSync(join(HERE, mock.file), html.replace('/*CSS*/', () => css));
  console.log(mock.file);
}
