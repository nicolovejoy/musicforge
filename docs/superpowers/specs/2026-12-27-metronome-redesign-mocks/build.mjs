// Writes the metronome redesign mocks as static, self-contained HTML, styled by the app's own Tailwind config, theme
// tokens and base CSS (frontend/src/index.css), with the app's font inlined. Mock only: nothing here is imported by
// the app. Run from anywhere, after `npm ci` in frontend/:
//   node docs/superpowers/specs/2026-12-27-metronome-redesign-mocks/build.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND = resolve(HERE, '../../../../frontend');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---- what the mocks show --------------------------------------------------------------------------------------------

const SONG = { title: 'Blue Monk', composer: 'Thelonious Monk', style: 'Medium Swing', bpm: 120, songBpm: 112 };
const MIN_BPM = 20; // metronomeReducer.ts
const MAX_BPM = 420;

// The option lists, as in frontend/src/lib/metronomeEngine.ts and metronomeReducer.ts.
const TIME_SIGNATURES = ['2/2', '2/4', '3/4', '4/4', '5/4', '6/4', '3/8', '5/8', '6/8', '7/8', '9/8', '12/8'];
const FEELS = ['Straight', '8ths', 'Swing', 'Triplets', '16ths', 'Shuffle 16ths'];
const SOUNDS = ['Wood Block', 'Cowbell', 'Hi-Hat', 'Click', 'Silent'];
const VISUALS = ['Off', 'Subtle', 'Moderate', 'Dramatic'];
const COUNT_IN = [0, 1, 2, 3, 4];
const MEASURES = ['Off', '1', '2', '3', '4'];

// Existing copy, verbatim (Metronome.tsx, metronomeControlLogic.ts, metronomeCopy.ts).
const COPY = {
  play: 'Play', pause: 'Pause', stop: 'Stop', tap: 'Tap', reset: 'Reset', bpm: 'BPM',
  options: 'Metronome options', end: 'End metronome', closeToday: 'Close metronome',
  readout: (bpm) => `Tempo ${bpm} BPM, drag or use arrow keys to change`,
  songDefault: `song default ${SONG.songBpm}`,
  timeSignature: 'Time Signature', feel: 'Feel', sound: 'Sound', visual: 'Visual', countIn: 'Count-In',
  countInOff: 'Off — song starts immediately',
  autoStart: 'Auto-start with song',
  beats: 'Beats — tap to accent or silence',
  previewHeading: 'Preview on chart open',
  previewHelp: "Plays a few measures at the song's tempo when a chart opens, then stops. Tap play during it to keep going.",
  previewAudio: 'Audio', previewVisual: 'Visual', previewMeasures: 'Measures',
  previewAudioName: 'Preview audio', previewVisualName: 'Preview visual',
};

// Copy the mocks add. Listed in README.md for the owner to confirm.
const NEW = {
  subtitle: 'Metronome',
  close: 'Close',
  showMore: 'Show more',
  showLess: 'Show less',
  slower: 'One BPM slower',
  faster: 'One BPM faster',
  tempo: 'Tempo',
  volume: 'Volume',
  mute: 'Mute',
  fullVolume: 'Full volume',
  closeCard: 'Close metronome options',
  slideHint: 'Slide the number to change tempo',
  rulerSlower: 'slower',
  rulerFaster: 'faster',
};

// ---- the app's own classes ------------------------------------------------------------------------------------------

// ui/choiceClasses.ts, copied.
const EMBER_OUTLINE_FOCUS = 'outline outline-2 outline-offset-[-2px] outline-accent-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-strong focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-ground';
const CHOICE_ON = `border-line bg-transparent text-ink-strong font-semibold ${EMBER_OUTLINE_FOCUS}`;
const CHOICE_OFF = 'border-line bg-transparent text-ink hover:bg-surface';
const choiceClasses = (selected) => (selected ? CHOICE_ON : CHOICE_OFF);

// Metronome.tsx: the pill's buttons, icons, readout and beat dots per size.
const CONTROL_BUTTON = {
  regular: 'h-10 w-10 flex items-center justify-center rounded-full transition-colors',
  large: 'h-14 w-14 flex items-center justify-center rounded-full transition-colors',
};
const CONTROL_ICON_PX = { regular: { main: 18, small: 16 }, large: { main: 26, small: 22 } };
const READOUT = {
  regular: 'h-10 min-w-10 px-1 flex items-center justify-center rounded-full text-ink-strong text-[19px] font-bold tabular-nums leading-none select-none touch-none cursor-ew-resize',
  large: 'h-14 min-w-14 px-1 flex items-center justify-center rounded-full text-ink-strong text-[26px] font-bold tabular-nums leading-none select-none touch-none cursor-ew-resize',
};
const BEAT_DOT = { regular: 'w-1.5 h-1.5', large: 'w-2 h-2' };
const DOT_ACCENT_NOW = 'bg-[rgb(51,204,77)]';
const DOT_NORMAL_NOW = 'bg-[rgb(255,128,0)]';
const DOT_IDLE = 'bg-surface-active';
// floatingControlSurface('sheet'): the pill over a white page.
const PILL_SURFACE = 'flex items-center gap-1 rounded-full px-1 viewer-floating-ink bg-black/25 backdrop-blur-sm';

// The mocks' own control on an opaque panel: the app's square 44px button (as ContentsEditorDialog's).
const BTN = 'min-h-11 min-w-11 px-3 border-2 border-line text-ink-strong rounded-none flex items-center justify-center';
const ICON_BTN = 'h-11 w-11 shrink-0 border-2 border-line text-ink-strong rounded-none flex items-center justify-center';
// The same on the translucent card (light ink over black/60).
const CARD_ICON_BTN = 'h-11 w-11 shrink-0 flex items-center justify-center rounded-full bg-black/30 text-ink';

// ---- icons (drawn here; the app's are react-icons/pi) ---------------------------------------------------------------

const svg = (size, body) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const icon = {
  play: (s) => svg(s, '<path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2z" fill="currentColor" stroke="none"/>'),
  pause: (s) => svg(s, '<rect x="5.5" y="4.5" width="4.6" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="13.9" y="4.5" width="4.6" height="15" rx="1" fill="currentColor" stroke="none"/>'),
  x: (s) => svg(s, '<path d="M6 6l12 12M18 6L6 18"/>'),
  caretUp: (s) => svg(s, '<path d="M5 15l7-7 7 7"/>'),
  caretDown: (s) => svg(s, '<path d="M5 9l7 7 7-7"/>'),
  left: (s) => svg(s, '<path d="M15 5l-7 7 7 7"/>'),
  right: (s) => svg(s, '<path d="M9 5l7 7-7 7"/>'),
  minus: (s) => svg(s, '<path d="M5 12h14"/>'),
  plus: (s) => svg(s, '<path d="M5 12h14M12 5v14"/>'),
  speakerOff: (s) => svg(s, '<path d="M3.5 9.5H7l5-4v13l-5-4H3.5z" fill="currentColor" stroke="none"/><path d="M16 9.5l4.5 5M20.5 9.5l-4.5 5" stroke-width="2"/>'),
  speakerOn: (s) => svg(s, '<path d="M3.5 9.5H7l5-4v13l-5-4H3.5z" fill="currentColor" stroke="none"/><path d="M15.5 9.5a3.6 3.6 0 0 1 0 5M18 7a7.2 7.2 0 0 1 0 10" stroke-width="2"/>'),
};

// ---- the chart behind everything ------------------------------------------------------------------------------------

const BLUES = ['B♭7', 'E♭7', 'B♭7', 'B♭7', 'E♭7', 'E°7', 'B♭7', 'B♭7', 'F7', 'F7', 'B♭7', 'F7'];

/** A drawn stand-in for one letter page of a lead sheet: title, staves, bar lines, chord symbols, note heads. */
function chartPage(n, cls = '') {
  let seed = 7919 * n + 13;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const ink = '#1b1815';
  const left = 54; const right = 558; const barW = (right - left) / 4;
  const top = n === 1 ? 172 : 84; const gap = 98; const systems = n === 1 ? 6 : 7;
  let out = '';
  if (n === 1) {
    out += `<text x="306" y="78" text-anchor="middle" font-size="32" font-weight="700">${esc(SONG.title)}</text>`;
    out += `<text x="${left}" y="124" font-size="13" font-style="italic">${esc(SONG.style)}</text>`;
    out += `<text x="${right}" y="124" text-anchor="end" font-size="13">${esc(SONG.composer)}</text>`;
  }
  for (let s = 0; s < systems; s++) {
    const y0 = top + s * gap;
    for (let i = 0; i < 5; i++) out += `<line x1="${left}" x2="${right}" y1="${y0 + i * 7}" y2="${y0 + i * 7}" stroke="${ink}" stroke-width="0.7"/>`;
    for (let b = 0; b <= 4; b++) out += `<line x1="${left + b * barW}" x2="${left + b * barW}" y1="${y0}" y2="${y0 + 28}" stroke="${ink}" stroke-width="${b === 4 && s === systems - 1 && n === 2 ? 3 : 1}"/>`;
    if (n === 1 && s === 0) out += `<text x="${left + 6}" y="${y0 + 13}" font-size="17" font-weight="700">4</text><text x="${left + 6}" y="${y0 + 27}" font-size="17" font-weight="700">4</text>`;
    for (let b = 0; b < 4; b++) {
      const x0 = left + b * barW;
      const chord = BLUES[((n - 1) * 24 + s * 4 + b) % 12];
      out += `<text x="${x0 + 8}" y="${y0 - 12}" font-size="16" font-weight="700">${chord.replace('♭', '<tspan font-style="italic" font-size="14">b</tspan>')}</text>`;
      const count = 3 + Math.floor(rnd() * 3);
      for (let k = 0; k < count; k++) {
        const x = x0 + 30 + (k * (barW - 40)) / count;
        const step = Math.floor(rnd() * 9);
        const y = y0 + 28 - step * 3.5;
        out += `<ellipse cx="${x.toFixed(1)}" cy="${y}" rx="4.4" ry="3.1" transform="rotate(-20 ${x.toFixed(1)} ${y})" fill="${ink}"/>`;
        out += step < 4
          ? `<line x1="${(x + 3.9).toFixed(1)}" x2="${(x + 3.9).toFixed(1)}" y1="${y - 1}" y2="${y - 24}" stroke="${ink}" stroke-width="1"/>`
          : `<line x1="${(x - 3.9).toFixed(1)}" x2="${(x - 3.9).toFixed(1)}" y1="${y + 1}" y2="${y + 24}" stroke="${ink}" stroke-width="1"/>`;
      }
    }
  }
  out += `<text x="306" y="770" text-anchor="middle" font-size="10">${n}</text>`;
  return `<svg class="${cls}" viewBox="0 0 612 792" preserveAspectRatio="xMidYMin meet" role="img" aria-label="${esc(SONG.title)}, page ${n}" font-family="Georgia, 'Times New Roman', serif" fill="${ink}">${out}</svg>`;
}

/** The viewer: the dark ground, the white sheet, one page (two side by side on a big landscape screen, one beside a
 *  docked panel, as the PDF viewer does at 1366x1024). */
const viewer = () => `
<div id="chart-region" data-chart>
  <div class="mock-sheet">${chartPage(1)}${chartPage(2, 'page-2 only-big')}</div>
</div>`;

// ---- the pill -------------------------------------------------------------------------------------------------------

function beatDots(size, live) {
  const dots = [0, 1, 2, 3].map((i) => `<div class="${BEAT_DOT[size]} rounded-full transition-all duration-75 ${i === 0 ? DOT_ACCENT_NOW : DOT_IDLE}"></div>`).join('');
  return `<div ${live ? 'data-dots ' : ''}class="${live ? 'when-playing ' : ''}flex gap-0.5 mx-1">${dots}</div>`;
}

/**
 * Today's floating control. `mode` 'live' follows the page's state (the four mock pages); 'stopped' and 'playing' are
 * fixed (pill.html's tiles). `chevrons` adds P1's two buttons. `card` is mock B's bottom row: the caret points down
 * and closes.
 */
function pill(size, { mode = 'live', chevrons = false, card = false, surface = PILL_SURFACE } = {}) {
  const button = CONTROL_BUTTON[size];
  const px = CONTROL_ICON_PX[size];
  const live = mode === 'live';
  const stopped = live ? 'when-stopped ' : '';
  const playing = live ? 'when-playing ' : '';
  const showStopped = live || mode === 'stopped';
  const showPlaying = live || mode === 'playing';
  const chevron = (act, name, glyph) => `<button type="button" data-act="${act}" aria-label="${esc(name)}" class="${size === 'large' ? 'h-14' : 'h-11 -my-0.5'} w-11 -mx-1 flex items-center justify-center rounded-full text-ink-muted opacity-60 hover:opacity-100">${glyph(size === 'large' ? 18 : 14)}</button>`;
  return `<div data-metronome-floating-control data-today-pill class="${surface}">
    ${showStopped ? `<button type="button" data-act="play" aria-label="${COPY.play}" class="${stopped}${button} bg-[rgb(51,179,77)] text-on-accent">${icon.play(px.main)}</button>` : ''}
    ${showPlaying ? `<button type="button" data-act="play" aria-label="${COPY.pause}" class="${playing}${button} bg-[rgb(140,140,140)] text-on-accent">${icon.pause(px.main)}</button>` : ''}
    ${chevrons ? chevron('minus', NEW.slower, icon.left) : ''}
    <div role="slider" tabindex="0" data-drag="${card ? 'stay' : 'open'}" aria-label="${esc(COPY.readout(SONG.bpm))}" aria-valuemin="${MIN_BPM}" aria-valuemax="${MAX_BPM}" aria-valuenow="${SONG.bpm}" aria-orientation="horizontal" class="${READOUT[size]}${chevrons ? ' !min-w-0' : ''}"><span data-bpm>${SONG.bpm}</span></div>
    ${chevrons ? chevron('plus', NEW.faster, icon.right) : ''}
    ${showPlaying ? beatDots(size, live) : ''}
    ${card
    ? `<button type="button" data-act="close" aria-label="${esc(NEW.closeCard)}" class="${button} text-ink-muted hover:text-ink-strong hover:bg-surface-raised">${icon.caretDown(px.small)}</button>`
    : `<button type="button" data-act="open" aria-label="${COPY.options}" class="${button} text-ink-muted hover:text-ink-strong hover:bg-surface-raised">${icon.caretUp(px.small)}</button>`}
    ${showStopped ? `<button type="button" data-act="end" aria-label="${COPY.end}" class="${stopped}${button} text-ink-muted hover:text-ink-strong hover:bg-surface-raised">${icon.x(px.small)}</button>` : ''}
  </div>`;
}

/** The pill where both viewers put it: bottom right, the large one on a big landscape screen. */
const pillAnchor = (opts = {}) => `
<div class="pill-anchor when-closed">
  <div class="only-small">${pill('regular', opts)}</div>
  <div class="only-big">${pill('large', opts)}</div>
</div>`;

// ---- pieces every panel shares --------------------------------------------------------------------------------------

/** A labelled set of options, one selected. `shape` is the button's own classes; the selected look is choiceClasses. */
function choices({ label, options, value, shape, layout, names = (o) => null, labelClass = 'block text-xs text-ink-muted mb-1.5 uppercase tracking-wide' }) {
  const id = `g${choices.n = (choices.n ?? 0) + 1}`;
  return `<div role="group" aria-labelledby="${id}">
    <p id="${id}" class="${labelClass}">${esc(label)}</p>
    <div data-choices class="${layout}">
      ${options.map((o) => `<button type="button" data-act="choice" aria-pressed="${String(o) === String(value)}"${names(o) ? ` aria-label="${esc(names(o))}"` : ''} class="${shape} ${choiceClasses(String(o) === String(value))}">${esc(o)}</button>`).join('')}
    </div>
  </div>`;
}

/** ToggleSwitch.tsx. `palette` 'panel' is its default colours; 'metronome' is the ones the metronome panel passes. */
function toggle({ label, name, checked = false, palette, rowClass }) {
  const track = palette === 'panel' ? 'bg-surface-active aria-checked:bg-ink-strong' : palette === 'accent' ? 'bg-black/30 aria-checked:bg-accent-strong/70' : 'bg-black/30 aria-checked:bg-[rgb(255,128,0)]/70';
  const knob = palette === 'panel' ? 'group-aria-checked:bg-ground' : '';
  return `<label class="${rowClass}">
    <button type="button" role="switch" data-act="switch" aria-checked="${checked}"${name ? ` aria-label="${esc(name)}"` : ''} class="group w-10 h-5 shrink-0 rounded-full relative transition-colors ${track}"><span class="absolute left-0 top-0.5 w-4 h-4 rounded-full shadow transition-transform bg-white translate-x-0.5 group-aria-checked:translate-x-5 ${knob}"></span></button>
    <span class="text-sm text-ink">${esc(label)}</span>
  </label>`;
}

const BEAT_LEVEL = { accent: 'bg-[rgb(51,204,77)]/80', normal: 'bg-white/40', mute: 'border border-white/40 bg-transparent' };
function beatsRow(buttonClass, labelClass) {
  const levels = ['accent', 'normal', 'normal', 'normal'];
  return `<div>
    <p class="${labelClass}">${esc(COPY.beats)}</p>
    <div class="flex justify-center gap-2">
      ${levels.map((level, i) => `<button type="button" data-act="beat" data-level="${level}" aria-label="Beat ${i + 1}: ${level} — tap to change" class="${buttonClass}"><span class="w-4 h-4 rounded-full transition-all duration-75 ${BEAT_LEVEL[level]}"></span></button>`).join('')}
    </div>
  </div>`;
}

const range = (kind, cls) => `<input type="range" ${kind === 'tempo' ? `data-tempo min="${MIN_BPM}" max="${MAX_BPM}" value="${SONG.bpm}" aria-label="${NEW.tempo}"` : `data-volume min="0" max="100" value="80" aria-label="${NEW.volume}"`} class="${cls}">`;

// ---- today: a copy of MetronomeOverlay ------------------------------------------------------------------------------

const TODAY_PILL_ROW = 'flex flex-wrap gap-1';
const TODAY_LABEL = 'block text-xs text-ink-muted mb-1.5 uppercase tracking-wide';
function todayBody() {
  const pillRow = (label, options, value, shape = 'px-3 py-1.5 text-xs rounded-full border transition-all') =>
    `<div class="mb-4">${choices({ label, options, value, shape, layout: TODAY_PILL_ROW })}</div>`;
  return `
  <div class="flex items-center justify-between px-5 pt-4 pb-2">
    <div class="flex-1 min-w-0"><p class="text-sm truncate text-ink">${esc(SONG.style)}</p></div>
    <div class="flex items-center gap-2">
      <button type="button" data-act="reset" class="when-override text-xs hover:text-ink-strong px-2 py-1 rounded transition-colors text-ink">${COPY.reset}</button>
      <button type="button" data-act="close" aria-label="${COPY.closeToday}" class="p-1.5 text-ink-muted hover:text-ink-strong rounded-full hover:bg-black/20 transition-colors">${icon.x(18)}</button>
    </div>
  </div>
  <div class="px-5 pb-5">
    <div class="flex items-center justify-center gap-4 mb-5">
      <button type="button" data-act="minus" aria-label="${NEW.slower}" class="w-9 h-9 flex items-center justify-center rounded-full bg-black/30 hover:bg-black/50 transition-colors text-ink">${icon.minus(16)}</button>
      <div class="text-center">
        <span data-bpm class="text-5xl font-light text-ink-strong tabular-nums drop-shadow-lg">${SONG.bpm}</span>
        <p class="text-xs text-ink-muted mt-0.5">${COPY.bpm}</p>
        <p class="when-override text-[11px] mt-0.5 tabular-nums text-ink-muted">${COPY.songDefault}</p>
      </div>
      <button type="button" data-act="plus" aria-label="${NEW.faster}" class="w-9 h-9 flex items-center justify-center rounded-full bg-black/30 hover:bg-black/50 transition-colors text-ink">${icon.plus(16)}</button>
    </div>
    <div class="mb-5">${range('tempo', 'w-full h-1.5 bg-black/30 rounded-full appearance-none cursor-pointer accent-[rgb(255,128,0)]')}</div>
    <div class="flex items-center gap-3 mb-5">
      <button type="button" data-act="vol0" aria-label="${NEW.mute}" class="text-ink-muted hover:text-ink-strong transition-colors">${icon.speakerOff(16)}</button>
      ${range('volume', 'flex-1 h-1.5 bg-black/30 rounded-full appearance-none cursor-pointer accent-[rgb(255,128,0)]')}
      <button type="button" data-act="vol1" aria-label="${NEW.fullVolume}" class="text-ink-muted hover:text-ink-strong transition-colors">${icon.speakerOn(16)}</button>
    </div>
    ${pillRow(COPY.timeSignature, TIME_SIGNATURES, '4/4', 'px-2.5 py-1.5 text-xs rounded-full border transition-all')}
    ${pillRow(COPY.feel, FEELS, 'Straight')}
    ${pillRow(COPY.sound, SOUNDS, 'Wood Block')}
    ${pillRow(COPY.visual, VISUALS, 'Moderate')}
    <div class="mb-4">
      ${choices({ label: COPY.countIn, options: COUNT_IN, value: 0, shape: 'px-3 py-1.5 text-xs rounded-full border transition-all', layout: `${TODAY_PILL_ROW} mb-1`, names: (o) => `Count-in ${o} bars` })}
      <p class="text-[11px] text-ink-muted">${esc(COPY.countInOff)}</p>
    </div>
    ${toggle({ label: COPY.autoStart, rowClass: 'flex items-center gap-2.5 mb-5 cursor-pointer select-none' })}
    <div class="mb-5 space-y-2.5">
      <div><p class="text-sm text-ink">${COPY.previewHeading}</p><p class="text-[11px] text-ink-muted mt-0.5">${esc(COPY.previewHelp)}</p></div>
      ${toggle({ label: COPY.previewAudio, name: COPY.previewAudioName, palette: 'accent', rowClass: 'flex items-center gap-2.5 cursor-pointer select-none' })}
      ${toggle({ label: COPY.previewVisual, name: COPY.previewVisualName, palette: 'accent', rowClass: 'flex items-center gap-2.5 cursor-pointer select-none' })}
      ${choices({ label: COPY.previewMeasures, options: MEASURES, value: '2', shape: 'px-3 py-1.5 text-xs rounded-full border transition-all', layout: TODAY_PILL_ROW, names: (o) => `Preview measures ${o === 'Off' ? 0 : o}` })}
    </div>
    <div class="flex items-center gap-3">
      <button type="button" data-act="play" class="when-stopped flex-1 flex items-center justify-center gap-2 py-3 rounded-lg font-medium text-sm transition-colors bg-[rgb(51,179,77)]/70 text-on-accent">${icon.play(18)}${COPY.play}</button>
      <button type="button" data-act="play" class="when-playing flex-1 flex items-center justify-center gap-2 py-3 rounded-lg font-medium text-sm transition-colors bg-[rgb(140,140,140)]/70 text-on-accent">${icon.pause(18)}${COPY.stop}</button>
      <button type="button" data-act="tap" class="relative w-16 h-16 flex flex-col items-center justify-center rounded-full border-2 border-line-hover bg-black/20 hover:bg-black/30 transition-colors">
        <div class="absolute w-14 h-14 rounded-full border border-line"></div>
        <div class="absolute w-10 h-10 rounded-full border border-white/8"></div>
        <div class="absolute w-5 h-5 rounded-full bg-surface-raised"></div>
        <span class="relative text-xs text-ink-hover font-medium mt-auto mb-2.5">${COPY.tap}</span>
      </button>
    </div>
    <div class="mt-4">${beatsRow('w-8 h-8 flex items-center justify-center rounded-full hover:bg-black/20 transition-colors', `${TODAY_LABEL} text-center`)}</div>
  </div>`;
}

const todayPage = () => `
${viewer()}
${pillAnchor()}
<div class="when-open only-small fixed inset-0 z-[90] flex items-end sm:items-center justify-center sm:justify-end sm:pr-6 pointer-events-none pt-40">
  <div data-metronome-panel data-scroll class="viewer-floating-ink-light bg-black/60 backdrop-blur-md pointer-events-auto max-h-[calc(100dvh-10rem)] w-full sm:w-[420px] sm:max-w-[95vw] sm:rounded-xl overflow-y-auto">${todayBody()}</div>
</div>
<div class="when-open only-big fixed inset-y-0 right-0 z-[90] flex" role="complementary" aria-label="Metronome">
  <div data-metronome-panel data-scroll class="bg-panel border-l-2 border-line-strong h-full w-[420px] max-w-[95vw] overflow-y-auto">${todayBody()}</div>
</div>`;

// ---- the cleaner panel (mock A at every size; mock C on a big landscape screen) -------------------------------------

const PANEL_LABEL = 'text-xs text-ink-muted mb-1.5 uppercase tracking-wide';
const PANEL_CHOICE = 'min-h-11 px-1 text-sm rounded-none border-2 transition-all';

/** The Chart Options header, with "Metronome" where "Chart Options" is, and Reset beside the X. */
const panelHeader = (id) => `
<div class="sticky top-0 z-10 bg-panel flex justify-between items-start gap-3 -mx-6 -mt-6 px-6 pt-6 pb-3 mb-3">
  <div class="min-w-0">
    <h2 id="${id}" class="text-lg font-semibold text-ink-strong">${esc(SONG.title)}</h2>
    <p class="text-sm text-ink-muted mt-1">${NEW.subtitle}</p>
  </div>
  <div class="flex items-center gap-2">
    <button type="button" data-act="reset" class="when-override ${BTN} text-sm">${COPY.reset}</button>
    <button type="button" data-act="close" aria-label="${NEW.close}" class="h-11 w-11 shrink-0 -mr-2.5 flex items-center justify-center text-ink-muted hover:text-ink-strong transition-colors">${icon.x(24)}</button>
  </div>
</div>`;

const moreButton = (cls, controls) => `<button type="button" data-act="more" aria-expanded="false" aria-controls="${controls}" class="${cls}"><span data-more-label>${NEW.showMore}</span><span class="mock-more-caret">${icon.caretDown(16)}</span></button>`;

/** Everything behind "Show more", on an opaque panel. */
const advancedPanel = (id) => `
<div id="${id}" class="when-more space-y-4">
  ${choices({ label: COPY.feel, options: FEELS, value: 'Straight', shape: PANEL_CHOICE, layout: 'grid grid-cols-3 gap-1', labelClass: PANEL_LABEL })}
  ${choices({ label: COPY.sound, options: SOUNDS, value: 'Wood Block', shape: PANEL_CHOICE, layout: 'grid grid-cols-3 gap-1', labelClass: PANEL_LABEL })}
  ${choices({ label: COPY.visual, options: VISUALS, value: 'Moderate', shape: PANEL_CHOICE, layout: 'grid grid-cols-4 gap-1', labelClass: PANEL_LABEL })}
  <div>
    ${choices({ label: COPY.countIn, options: COUNT_IN, value: 0, shape: PANEL_CHOICE, layout: 'grid grid-cols-5 gap-1', labelClass: PANEL_LABEL, names: (o) => `Count-in ${o} bars` })}
    <p class="text-xs text-ink-muted mt-1">${esc(COPY.countInOff)}</p>
  </div>
  ${beatsRow('w-11 h-11 flex items-center justify-center border-2 border-line', PANEL_LABEL)}
  ${toggle({ label: COPY.autoStart, palette: 'panel', rowClass: 'flex min-h-11 items-center gap-2.5 cursor-pointer select-none' })}
  <div class="border-t-2 border-line pt-3">
    <p class="text-sm font-semibold text-ink-strong">${COPY.previewHeading}</p>
    <p class="text-xs text-ink-muted mt-0.5">${esc(COPY.previewHelp)}</p>
    <div class="flex gap-6">
      ${toggle({ label: COPY.previewAudio, name: COPY.previewAudioName, palette: 'panel', rowClass: 'flex min-h-11 items-center gap-2.5 cursor-pointer select-none' })}
      ${toggle({ label: COPY.previewVisual, name: COPY.previewVisualName, palette: 'panel', rowClass: 'flex min-h-11 items-center gap-2.5 cursor-pointer select-none' })}
    </div>
    ${choices({ label: COPY.previewMeasures, options: MEASURES, value: '2', shape: PANEL_CHOICE, layout: 'grid grid-cols-5 gap-1', labelClass: PANEL_LABEL, names: (o) => `Preview measures ${o === 'Off' ? 0 : o}` })}
  </div>
</div>`;

const playStop = (cls) => `
<button type="button" data-act="play" class="when-stopped ${cls} bg-[rgb(51,179,77)]/70 text-on-accent">${icon.play(18)}${COPY.play}</button>
<button type="button" data-act="play" class="when-playing ${cls} bg-[rgb(140,140,140)]/70 text-on-accent">${icon.pause(18)}${COPY.stop}</button>`;

const volumeRow = (buttonClass, rangeClass) => `
<div class="flex items-center gap-2">
  <button type="button" data-act="vol0" aria-label="${NEW.mute}" class="${buttonClass}">${icon.speakerOff(18)}</button>
  ${range('volume', rangeClass)}
  <button type="button" data-act="vol1" aria-label="${NEW.fullVolume}" class="${buttonClass}">${icon.speakerOn(18)}</button>
</div>`;

const PANEL_RANGE = 'mock-range min-w-0 flex-1 h-11 cursor-pointer accent-[rgb(255,128,0)]';

/** Mock A's body: the everyday controls, then "Show more". */
const panelBody = (id) => `
<div class="space-y-4 pt-3">
  <div class="flex items-center justify-center gap-5">
    <button type="button" data-act="minus" aria-label="${NEW.slower}" class="${ICON_BTN}">${icon.minus(18)}</button>
    <div class="min-w-[7rem] text-center">
      <span data-bpm class="block text-5xl leading-tight font-light text-ink-strong tabular-nums">${SONG.bpm}</span>
      <p class="text-xs text-ink-muted mt-1">${COPY.bpm}<span class="when-override tabular-nums"> · ${COPY.songDefault}</span></p>
    </div>
    <button type="button" data-act="plus" aria-label="${NEW.faster}" class="${ICON_BTN}">${icon.plus(18)}</button>
  </div>
  <div class="flex">${range('tempo', PANEL_RANGE)}</div>
  <div class="flex items-stretch gap-3">
    ${playStop('flex-1 min-h-12 flex items-center justify-center gap-2 rounded-none font-medium')}
    <button type="button" data-act="tap" class="${BTN} w-24 font-medium">${COPY.tap}</button>
  </div>
  ${volumeRow(ICON_BTN, PANEL_RANGE)}
  ${choices({ label: COPY.timeSignature, options: TIME_SIGNATURES, value: '4/4', shape: PANEL_CHOICE, layout: 'grid grid-cols-6 gap-1', labelClass: PANEL_LABEL })}
  ${moreButton(`${BTN} w-full gap-2 text-sm font-medium`, id)}
  ${advancedPanel(id)}
</div>`;

/** The docked column: ChartOptionsFrame's docked classes. */
const dockedPanel = () => `
<div class="when-open only-big fixed inset-y-0 right-0 z-[90] flex" role="complementary" aria-label="Metronome panel">
  <div data-metronome-panel data-scroll class="bg-panel border-l-2 border-line-strong p-6 w-[420px] max-w-[95vw] h-full overflow-y-auto">
    ${panelHeader('dock-title')}
    ${panelBody('dock-more')}
  </div>
</div>`;

const mockAPage = () => `
${viewer()}
${pillAnchor()}
<div data-scrim class="when-open only-small fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
  <div data-metronome-panel data-scroll role="dialog" aria-modal="true" aria-labelledby="modal-title" class="bg-panel rounded-none border-2 border-line-strong p-6 max-w-xl w-full max-h-full overflow-y-auto">
    ${panelHeader('modal-title')}
    ${panelBody('modal-more')}
  </div>
</div>
${dockedPanel()}`;

// ---- mock B: a card that grows from the pill ------------------------------------------------------------------------

const CARD_LABEL = 'text-xs text-ink-muted mb-1.5 uppercase tracking-wide';
const CARD_CHOICE = 'min-h-11 px-1 text-xs rounded-full border transition-all';
const CARD_RANGE = 'mock-range min-w-0 flex-1 h-11 cursor-pointer accent-[rgb(255,128,0)]';
const CARD_SWITCH_ROW = 'flex min-h-11 items-center gap-2.5 cursor-pointer select-none';

function card(size) {
  const id = `card-more-${size}`;
  return `
<div data-metronome-panel role="group" aria-label="Metronome" class="mock-card viewer-floating-ink-light bg-black/60 backdrop-blur-md flex flex-col overflow-hidden ${size === 'large' ? 'rounded-[28px]' : 'rounded-[22px]'}">
  <div data-scroll class="mock-card-body min-h-0 overflow-y-auto p-3 space-y-2">
    <div class="flex min-h-11 items-center justify-between gap-2">
      <p class="min-w-0 truncate text-sm text-ink">${esc(SONG.style)}<span class="when-override text-ink-muted tabular-nums"> · ${COPY.songDefault}</span></p>
      <button type="button" data-act="reset" class="when-override min-h-11 shrink-0 px-4 text-sm rounded-full border border-line-strong text-ink">${COPY.reset}</button>
    </div>
    <div class="flex items-center gap-2">
      <button type="button" data-act="minus" aria-label="${NEW.slower}" class="${CARD_ICON_BTN}">${icon.minus(16)}</button>
      ${range('tempo', CARD_RANGE)}
      <button type="button" data-act="plus" aria-label="${NEW.faster}" class="${CARD_ICON_BTN}">${icon.plus(16)}</button>
    </div>
    ${volumeRow(`${CARD_ICON_BTN} !bg-transparent text-ink-muted`, CARD_RANGE)}
    ${choices({ label: COPY.timeSignature, options: TIME_SIGNATURES, value: '4/4', shape: CARD_CHOICE, layout: 'grid grid-cols-6 gap-1', labelClass: CARD_LABEL })}
    ${moreButton('w-full min-h-11 flex items-center justify-center gap-2 text-sm rounded-full border border-line-strong text-ink', id)}
    <div id="${id}" class="when-more space-y-3 pt-1">
      ${choices({ label: COPY.feel, options: FEELS, value: 'Straight', shape: CARD_CHOICE, layout: 'grid grid-cols-3 gap-1', labelClass: CARD_LABEL })}
      ${choices({ label: COPY.sound, options: SOUNDS, value: 'Wood Block', shape: CARD_CHOICE, layout: 'grid grid-cols-3 gap-1', labelClass: CARD_LABEL })}
      ${choices({ label: COPY.visual, options: VISUALS, value: 'Moderate', shape: CARD_CHOICE, layout: 'grid grid-cols-4 gap-1', labelClass: CARD_LABEL })}
      <div>
        ${choices({ label: COPY.countIn, options: COUNT_IN, value: 0, shape: CARD_CHOICE, layout: 'grid grid-cols-5 gap-1', labelClass: CARD_LABEL, names: (o) => `Count-in ${o} bars` })}
        <p class="text-[11px] text-ink-muted mt-1">${esc(COPY.countInOff)}</p>
      </div>
      ${beatsRow('w-11 h-11 flex items-center justify-center rounded-full hover:bg-black/20 transition-colors', CARD_LABEL)}
      ${toggle({ label: COPY.autoStart, rowClass: CARD_SWITCH_ROW })}
      <div>
        <p class="text-sm text-ink">${COPY.previewHeading}</p>
        <p class="text-[11px] text-ink-muted mt-0.5">${esc(COPY.previewHelp)}</p>
        <div class="flex gap-6">
          ${toggle({ label: COPY.previewAudio, name: COPY.previewAudioName, palette: 'accent', rowClass: CARD_SWITCH_ROW })}
          ${toggle({ label: COPY.previewVisual, name: COPY.previewVisualName, palette: 'accent', rowClass: CARD_SWITCH_ROW })}
        </div>
        ${choices({ label: COPY.previewMeasures, options: MEASURES, value: '2', shape: CARD_CHOICE, layout: 'grid grid-cols-5 gap-1', labelClass: CARD_LABEL, names: (o) => `Preview measures ${o === 'Off' ? 0 : o}` })}
      </div>
    </div>
  </div>
  <div class="mock-card-row shrink-0 flex items-center gap-1 border-t border-white/15">
    <button type="button" data-act="tap" class="${size === 'large' ? 'h-14 text-lg' : 'h-11 text-sm'} min-w-0 flex-1 rounded-full font-medium text-ink hover:bg-black/20">${COPY.tap}</button>
    ${pill(size, { card: true, surface: 'flex items-center gap-1 rounded-full px-1' })}
  </div>
</div>`;
}

const mockBPage = () => `
${viewer()}
${pillAnchor()}
<div class="pill-anchor when-open z-[90]">
  <div class="only-small">${card('regular')}</div>
  <div class="only-big">${card('large')}</div>
</div>`;

// ---- mock C: a bottom sheet -----------------------------------------------------------------------------------------

const mockCPage = () => `
${viewer()}
${pillAnchor()}
<div class="when-open only-small fixed inset-x-0 bottom-0 z-[90] flex justify-center pointer-events-none">
  <div data-metronome-panel data-scroll role="group" aria-label="Metronome" class="pointer-events-auto w-full max-w-[560px] max-h-[85dvh] overflow-y-auto bg-panel border-2 border-b-0 border-line-strong px-4 pb-4">
    <div aria-hidden="true" class="flex justify-center pt-2 pb-2"><span class="h-1 w-10 rounded-full bg-line-strong"></span></div>
    <div class="space-y-2">
      <div class="flex items-center gap-1.5">
        <button type="button" data-act="play" aria-label="${COPY.play}" class="when-stopped h-11 w-11 shrink-0 flex items-center justify-center rounded-full bg-[rgb(51,179,77)] text-on-accent">${icon.play(20)}</button>
        <button type="button" data-act="play" aria-label="${COPY.stop}" class="when-playing h-11 w-11 shrink-0 flex items-center justify-center rounded-full bg-[rgb(140,140,140)] text-on-accent">${icon.pause(20)}</button>
        <button type="button" data-act="minus" aria-label="${NEW.slower}" class="${ICON_BTN} ml-1">${icon.minus(18)}</button>
        <div role="slider" tabindex="0" data-drag="stay" aria-label="${esc(COPY.readout(SONG.bpm))}" aria-valuemin="${MIN_BPM}" aria-valuemax="${MAX_BPM}" aria-valuenow="${SONG.bpm}" aria-orientation="horizontal" class="h-11 min-w-16 flex items-center justify-center text-3xl font-light text-ink-strong tabular-nums leading-none select-none touch-none cursor-ew-resize"><span data-bpm>${SONG.bpm}</span></div>
        <button type="button" data-act="plus" aria-label="${NEW.faster}" class="${ICON_BTN}">${icon.plus(18)}</button>
        <button type="button" data-act="tap" class="${BTN} ml-1 font-medium">${COPY.tap}</button>
        <button type="button" data-act="close" aria-label="${NEW.close}" class="h-11 w-11 shrink-0 ml-auto -mr-2 flex items-center justify-center text-ink-muted hover:text-ink-strong">${icon.x(22)}</button>
      </div>
      <div class="flex items-center gap-3">
        ${range('tempo', PANEL_RANGE)}
        <span class="when-override shrink-0 text-xs text-ink-muted tabular-nums">${COPY.songDefault}</span>
        <button type="button" data-act="reset" class="when-override ${BTN} shrink-0 text-sm">${COPY.reset}</button>
      </div>
      <div class="space-y-2 sm:flex sm:items-center sm:gap-4 sm:space-y-0">
        <div class="sm:min-w-0 sm:flex-1">${volumeRow(ICON_BTN, PANEL_RANGE)}</div>
        <div class="flex items-center gap-2">
          <label class="flex min-w-0 flex-1 items-center gap-2 text-xs text-ink-muted uppercase tracking-wide"><span class="shrink-0">${COPY.timeSignature}</span>
            <select data-time aria-label="${COPY.timeSignature}" class="min-h-11 px-2 bg-surface border-2 border-line text-ink-strong text-sm rounded-none normal-case">${TIME_SIGNATURES.map((t) => `<option${t === '4/4' ? ' selected' : ''}>${t}</option>`).join('')}</select>
          </label>
          ${moreButton(`${BTN} shrink-0 gap-2 text-sm font-medium`, 'sheet-more')}
        </div>
      </div>
      ${advancedPanel('sheet-more').replace('when-more space-y-4', 'when-more space-y-4 pt-2')}
    </div>
  </div>
</div>
${dockedPanel()}`;

// ---- pill.html: three ways to show that the number slides -----------------------------------------------------------

const tileStaves = `<svg aria-hidden="true" class="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">${[14, 52].map((y) => [0, 1, 2, 3, 4].map((i) => `<line x1="4" x2="96" y1="${y + i * 4}" y2="${y + i * 4}" stroke="#1b1815" stroke-width="0.35" vector-effect="non-scaling-stroke"/>`).join('')).join('')}</svg>`;

const ruler = (size) => `
<div class="viewer-floating-ink-light bg-black/60 backdrop-blur-md rounded-xl px-3 py-2">
  <div class="flex w-60 items-end justify-between text-xs text-ink-muted">
    <span>‹ ${NEW.rulerSlower}</span>
    <span class="${size === 'large' ? 'text-5xl' : 'text-4xl'} font-bold text-ink-strong tabular-nums leading-none">${SONG.bpm}</span>
    <span>${NEW.rulerFaster} ›</span>
  </div>
  <div class="mock-ticks relative mt-2 h-5 w-60"><span class="absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2 bg-[rgb(255,128,0)]"></span></div>
  <div class="mock-tick-labels relative h-4 w-60 text-[11px] text-ink-muted tabular-nums">${[90, 100, 110, 120, 130, 140, 150].map((n, i) => `<span style="left:${i * 40}px">${n}</span>`).join('')}</div>
</div>`;

const hint = (size) => `<p class="viewer-floating-ink bg-black/25 backdrop-blur-sm rounded-full px-3 py-1 font-medium text-ink-strong ${size === 'large' ? 'text-base' : 'text-sm'}">${NEW.slideHint}</p>`;

function tile(variant, size, mode) {
  const above = variant === 'p2' ? ruler(size) : variant === 'p3' ? hint(size) : '';
  return `<figure>
    <div class="relative h-56 overflow-hidden bg-white">
      ${tileStaves}
      <div class="absolute bottom-4 right-4 flex flex-col items-end gap-2">${above}${pill(size, { mode, chevrons: variant === 'p1' })}</div>
    </div>
    <figcaption class="mt-1 text-sm text-ink-muted">${size === 'large' ? 'Large (56px), big landscape screens' : 'Regular (40px)'}, ${mode}</figcaption>
  </figure>`;
}

const PILL_VARIANTS = [
  { id: 'p1', name: 'P1: chevrons either side of the number', note: 'Always shown. Each chevron is also a button: one BPM slower, one BPM faster. The number still slides and a tap on it still opens the panel.' },
  { id: 'p2', name: 'P2: press and hold raises a scrub ruler', note: 'At rest the pill is today’s. Shown here while a finger is held on the number: the ruler appears above the pill and follows the slide.' },
  { id: 'p3', name: 'P3: a one-line hint', note: 'The pill is today’s. The line shows above it the first three times a session starts, then never again.' },
];

const pillPage = () => `
<main class="h-full overflow-y-auto p-6 text-ink-strong">
  <h1 class="text-xl font-bold">The pill: three ways to show that the number slides</h1>
  <p class="mt-1 text-sm text-ink-muted">Each on the regular and the large pill, stopped and playing, over a white page. In P1 the chevrons work and every number can be dragged.</p>
  ${PILL_VARIANTS.map((v) => `
  <section id="${v.id}" class="mt-6">
    <h2 class="text-lg font-semibold">${esc(v.name)}</h2>
    <p class="text-sm text-ink-muted">${esc(v.note)}</p>
    <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
      ${['regular', 'large'].flatMap((size) => ['stopped', 'playing'].map((mode) => tile(v.id, size, mode))).join('')}
    </div>
  </section>`).join('')}
</main>`;

// ---- pages ----------------------------------------------------------------------------------------------------------

const STATES = [
  { id: 'closed', label: 'Closed: the pill, stopped' },
  { id: 'open', label: 'Open: the everyday controls' },
  { id: 'more', label: 'Show more open' },
  { id: 'playing', label: 'Playing: the pill with its beat dots' },
];

const MOCKS = [
  { file: 'today.html', name: 'Today: the panel and the pill as they are', render: todayPage, attrs: 'data-tap-away="small" data-more-scroll="end"', states: { more: 'Open, scrolled to the end of the list (today has no Show more)' } },
  { file: 'mock-a-chart-options-twin.html', name: 'Mock A: the Chart Options twin', render: mockAPage, attrs: 'data-tap-away="all" data-docks' },
  { file: 'mock-b-card-from-pill.html', name: 'Mock B: a card that grows from the pill', render: mockBPage, attrs: 'data-tap-away="all" data-more-scroll="button"' },
  { file: 'mock-c-bottom-sheet.html', name: 'Mock C: a bottom sheet', render: mockCPage, attrs: 'data-tap-away="all" data-docks' },
  { file: 'pill.html', name: 'The pill: three ways to show that the number slides', render: pillPage, attrs: 'data-page="pill"', states: null },
];

const BIG = '(orientation: landscape) and (min-width: 1000px)';
const MOCK_CSS = `
@media (orientation: portrait), (max-width: 999.98px) { .only-big { display: none !important; } }
@media ${BIG} { .only-small { display: none !important; } }
body:not([data-open]) .when-open { display: none !important; }
body[data-open] .when-closed { display: none !important; }
body:not([data-more]) .when-more { display: none !important; }
body:not([data-playing]) .when-playing { display: none !important; }
body[data-playing] .when-stopped { display: none !important; }
body:not([data-override]) .when-override { display: none !important; }
body[data-more] .mock-more-caret { transform: rotate(180deg); }
#chart-region { position: absolute; inset: 0; background: var(--mf-deep); }
.mock-sheet { position: absolute; inset: 8px; display: flex; justify-content: center; background: #fff; }
.mock-sheet svg { flex: 1 1 0; min-width: 0; height: 100%; }
.pill-anchor { position: absolute; z-index: 40; right: 16px; bottom: 16px; }
.pill-anchor.z-\\[90\\] { z-index: 90; }
@media (orientation: portrait) and (min-width: 600px) { .pill-anchor { right: 64px; } }
.mock-range { background: transparent; }
.mock-card { width: 340px; max-width: calc(100vw - 32px); max-height: calc(100dvh - 30px); margin-bottom: -2px; }
.mock-card-row { padding: 0; }
.mock-ticks { color: rgba(255, 255, 255, 0.7);
  background: repeating-linear-gradient(to right, currentColor 0 1px, transparent 1px 40px) 0 0 / 100% 100% no-repeat,
              repeating-linear-gradient(to right, currentColor 0 1px, transparent 1px 8px) 0 100% / 100% 50% no-repeat;
  border-right: 1px solid currentColor; }
.mock-tick-labels span { position: absolute; top: 2px; transform: translateX(-50%); }
.mock-tick-labels span:first-child { transform: none; }
.mock-tick-labels span:last-child { transform: translateX(-100%); }
@media ${BIG} {
  .pill-anchor { right: 32px; }
  body[data-open][data-docks] #chart-region { right: 420px; }
  body[data-open][data-docks] .page-2 { display: none !important; }
  .mock-card { width: 442px; max-height: calc(100dvh - 32px); margin-bottom: 0; }
  .mock-card-body { zoom: 1.3; }
}
`;

// The mocks' light interactivity. Nothing makes sound. State comes from the URL hash and goes back to it.
const SCRIPT = `
(() => {
  const B = document.body;
  const SONG_BPM = ${SONG.songBpm}, MIN = ${MIN_BPM}, MAX = ${MAX_BPM}, PX_PER_STEP = 4;
  const ON = ${JSON.stringify(CHOICE_ON)}.split(' ');
  const OFF = ${JSON.stringify(CHOICE_OFF)}.split(' ');
  const LEVELS = ${JSON.stringify(BEAT_LEVEL)};
  const DOT = { accent: ${JSON.stringify(DOT_ACCENT_NOW)}, normal: ${JSON.stringify(DOT_NORMAL_NOW)}, idle: ${JSON.stringify(DOT_IDLE)} };
  const FLAGS = { closed: [], open: ['open'], more: ['open', 'more'], playing: ['playing'] };
  const all = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const big = () => matchMedia(${JSON.stringify(BIG)}).matches;
  const has = (flag) => B.hasAttribute('data-' + flag);
  let bpm = ${SONG.bpm}, beat = 0, timer = null;

  function sync() {
    B.toggleAttribute('data-override', bpm !== SONG_BPM);
    all('[data-bpm]').forEach((el) => { el.textContent = bpm; });
    all('input[data-tempo]').forEach((el) => { el.value = bpm; });
    all('[role=slider][data-drag]').forEach((el) => { el.setAttribute('aria-valuenow', bpm); el.setAttribute('aria-label', 'Tempo ' + bpm + ' BPM, drag or use arrow keys to change'); });
    all('[data-act=more]').forEach((el) => {
      el.setAttribute('aria-expanded', has('more'));
      el.querySelector('[data-more-label]').textContent = has('more') ? ${JSON.stringify(NEW.showLess)} : ${JSON.stringify(NEW.showMore)};
    });
    all('[data-dots]').forEach((row) => Array.from(row.children).forEach((dot, i) => {
      dot.classList.remove(DOT.accent, DOT.normal, DOT.idle);
      dot.classList.add(i === beat ? (i === 0 ? DOT.accent : DOT.normal) : DOT.idle);
    }));
  }
  function name() { return has('open') ? (has('more') ? 'more' : 'open') : has('playing') ? 'playing' : 'closed'; }
  function settle() {
    sync();
    if (B.dataset.page === 'pill') return;
    history.replaceState(null, '', '#' + name());
    const how = B.dataset.moreScroll;
    all('[data-scroll]').forEach((box) => {
      if (!has('more')) { box.scrollTop = 0; return; }
      if (how === 'end') box.scrollTop = box.scrollHeight;
      const button = box.querySelector('[data-act=more]');
      if (how === 'button' && button) box.scrollTop += (button.getBoundingClientRect().top - box.getBoundingClientRect().top) / (box.getBoundingClientRect().height / box.offsetHeight) - 12;
    });
  }
  function set(flag, on) {
    B.toggleAttribute('data-' + flag, on);
    if (flag === 'open' && !on) B.removeAttribute('data-more');
    settle();
  }
  function setBpm(next) { bpm = Math.max(MIN, Math.min(MAX, Math.round(next))); sync(); }
  function play(on) {
    clearInterval(timer); timer = null; beat = 0;
    // As today: the panel closes when playback starts, so the chart is the show.
    if (on) { B.removeAttribute('data-open'); B.removeAttribute('data-more'); timer = setInterval(() => { beat = (beat + 1) % 4; sync(); }, 60000 / bpm); }
    set('playing', on);
  }
  function fromHash() {
    const flags = FLAGS[location.hash.slice(1)] || [];
    ['open', 'more', 'playing'].forEach((flag) => B.toggleAttribute('data-' + flag, flags.includes(flag)));
    settle();
  }

  document.addEventListener('click', (event) => {
    if (event.target.matches('[data-scrim]')) { set('open', false); return; }
    const el = event.target.closest('[data-act]');
    if (!el) return;
    const tile = el.closest('figure');
    switch (el.dataset.act) {
      case 'open': set('open', true); break;
      case 'close': set('open', false); break;
      case 'more': set('more', !has('more')); break;
      case 'minus': case 'plus': {
        const step = el.dataset.act === 'plus' ? 1 : -1;
        if (tile) { const n = tile.querySelector('[data-bpm]'); n.textContent = Math.max(MIN, Math.min(MAX, Number(n.textContent) + step)); } else setBpm(bpm + step);
        break;
      }
      case 'reset': setBpm(SONG_BPM); break;
      case 'play': if (!tile) play(!has('playing')); break;
      case 'vol0': case 'vol1': all('input[data-volume]').forEach((input) => { input.value = el.dataset.act === 'vol1' ? 100 : 0; }); break;
      case 'switch': el.setAttribute('aria-checked', el.getAttribute('aria-checked') !== 'true'); break;
      case 'choice':
        all('[data-act=choice]', el.closest('[data-choices]')).forEach((other) => {
          const on = other === el;
          other.setAttribute('aria-pressed', on);
          other.classList.remove(...ON, ...OFF);
          other.classList.add(...(on ? ON : OFF));
        });
        break;
      case 'beat': {
        const next = { accent: 'normal', normal: 'mute', mute: 'accent' }[el.dataset.level];
        const dot = el.firstElementChild;
        dot.classList.remove(...LEVELS[el.dataset.level].split(' '));
        dot.classList.add(...LEVELS[next].split(' '));
        el.dataset.level = next;
        el.setAttribute('aria-label', el.getAttribute('aria-label').replace(/: \\w+/, ': ' + (next === 'mute' ? 'silent' : next)));
        break;
      }
    }
  });
  document.addEventListener('input', (event) => {
    if (event.target.matches('input[data-tempo]')) setBpm(Number(event.target.value));
    if (event.target.matches('input[data-volume]')) all('input[data-volume]').forEach((input) => { input.value = event.target.value; });
  });

  // A tap away closes. Today a docked panel stays (data-tap-away="small"); every mock closes at every size.
  document.addEventListener('pointerdown', (event) => {
    if (!has('open') || !event.target.closest('[data-chart]')) return;
    if (B.dataset.tapAway === 'all' || (B.dataset.tapAway === 'small' && !big())) set('open', false);
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && has('open')) set('open', false); });

  // The number: a horizontal drag changes the tempo, 1 BPM per 4px; on the pill a tap opens the panel.
  let drag = null;
  document.addEventListener('pointerdown', (event) => {
    const el = event.target.closest('[data-drag]');
    if (!el || event.button !== 0) return;
    const number = el.querySelector('[data-bpm]');
    drag = { el, number, tile: el.closest('figure'), x: event.clientX, y: event.clientY, start: Number(number.textContent), moved: false };
    el.setPointerCapture(event.pointerId);
  });
  document.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const next = Math.max(MIN, Math.min(MAX, drag.start + Math.trunc((event.clientX - drag.x) / PX_PER_STEP)));
    if (next !== drag.start) drag.moved = true;
    if (drag.tile) drag.number.textContent = next; else setBpm(next);
  });
  document.addEventListener('pointerup', (event) => {
    if (!drag) return;
    const tap = !drag.moved && Math.abs(event.clientX - drag.x) < PX_PER_STEP && Math.abs(event.clientY - drag.y) < PX_PER_STEP;
    const el = drag.el;
    drag = null;
    el.blur();
    if (tap && el.dataset.drag === 'open' && !el.closest('figure')) set('open', true);
  });
  document.addEventListener('keydown', (event) => {
    const el = event.target.closest && event.target.closest('[data-drag]');
    if (!el || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || el.closest('figure')) return;
    event.preventDefault();
    setBpm(bpm + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 10 : 1));
  });

  addEventListener('hashchange', fromHash);
  fromHash();
})();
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
<body class="font-sans" data-ground="studio" ${mock.attrs}>
${mock.render()}
<script>${SCRIPT}</script>
</body>
</html>
`;
}

function indexPage() {
  const link = 'inline-flex min-h-11 items-center border-2 border-line px-3 text-ink-strong';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Metronome redesign: mocks</title>
<style>/*CSS*/</style>
</head>
<body class="font-sans" data-ground="studio">
<main class="h-full space-y-5 overflow-y-auto p-6 text-ink-strong">
  <h1 class="text-xl font-bold">Metronome redesign: mocks</h1>
  <p class="max-w-2xl text-sm text-ink-muted">Each link opens one mock in one state. Inside a mock the controls work: the caret or the number opens the panel, the X or a tap on the chart closes it, Show more folds and unfolds, the number slides. Nothing makes sound. Resize the window to see the three sizes: a phone, a portrait tablet, and a landscape window at least 1000px wide. README.md beside this file has the screenshots and the questions.</p>
  ${MOCKS.map((mock) => `
  <section>
    <h2 class="text-lg font-semibold">${esc(mock.name)}</h2>
    <ul class="mt-2 flex flex-wrap gap-2">
      ${mock.states === null
    ? `<li><a class="${link}" href="${mock.file}">All three, on both pill sizes</a></li>`
    : STATES.map((st) => `<li><a class="${link}" href="${mock.file}#${st.id}">${esc(mock.states?.[st.id] ?? st.label)}</a></li>`).join('')}
    </ul>
  </section>`).join('')}
</main>
</body>
</html>
`;
}

const work = mkdtempSync(join(tmpdir(), 'metronome-redesign-mocks-'));
const drafts = [...MOCKS.map((mock) => ({ file: mock.file, html: page(mock) })), { file: 'index.html', html: indexPage() }];
drafts.forEach(({ file, html }) => writeFileSync(join(work, file), html));

// The app's stylesheet, compiled for the classes the mocks use, plus the app's font and the mocks' own few rules.
const font = readFileSync(join(FRONTEND, 'node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2')).toString('base64');
const fontFace = `@font-face{font-family:"Instrument Sans Variable";font-style:normal;font-display:block;font-weight:400 700;src:url(data:font/woff2;base64,${font}) format("woff2-variations");}`;
const cssOut = join(work, 'out.css');
execFileSync(join(FRONTEND, 'node_modules/.bin/tailwindcss'), [
  '-c', join(FRONTEND, 'tailwind.config.js'), '-i', join(FRONTEND, 'src/index.css'), '--content', join(work, '*.html'), '-o', cssOut, '--minify',
], { cwd: FRONTEND, stdio: ['ignore', 'ignore', 'inherit'] });
const css = `${fontFace}\n${readFileSync(cssOut, 'utf8')}\n${MOCK_CSS}`;
for (const { file, html } of drafts) {
  writeFileSync(join(HERE, file), html.replace('/*CSS*/', () => css));
  console.log(file);
}
