// Headless screenshots of every state of today and of mocks A to C at three sizes, and of pill.html once, at 2x.
// Warns on sideways overflow and on any tap target under 44px on the two small sizes.
// Run after build.mjs:  node docs/superpowers/specs/2026-12-27-metronome-redesign-mocks/shots.cjs
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(resolve(__dirname, '../../../../frontend/node_modules/playwright'));

const MOCKS = [
  { file: 'today', shot: 'today', baseline: true },
  { file: 'mock-a-chart-options-twin', shot: 'mock-a' },
  { file: 'mock-b-card-from-pill', shot: 'mock-b' },
  { file: 'mock-c-bottom-sheet', shot: 'mock-c' },
];
const STATES = ['closed', 'open', 'more', 'playing'];
const SIZES = [
  { name: '390', viewport: { width: 390, height: 844 }, small: true },
  { name: '820', viewport: { width: 820, height: 1180 }, small: true },
  { name: '1366', viewport: { width: 1366, height: 1024 }, small: false },
];
const MIN_TARGET = 44;

/** Runs in the page. Every visible control: its name, its size, and whether it sticks out sideways. */
function measure() {
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const controls = Array.from(document.querySelectorAll('button, input, select, a, [role=slider]')).filter(visible);
  const label = (el) => el.getAttribute('aria-label') || el.textContent.trim() || el.tagName.toLowerCase();
  const found = { small: [], unnamed: [], sideways: [] };
  for (const el of controls) {
    // A switch's target is its row: the wrapping label forwards the tap.
    const target = el.matches('[role=switch]') && el.closest('label') ? el.closest('label') : el;
    const box = target.getBoundingClientRect();
    // A control that copies today's pill keeps today's 40px.
    const floor = el.closest('[data-today-pill]') && !el.matches('[data-act=minus], [data-act=plus]') ? 40 : 44;
    if (box.width < floor - 0.5 || box.height < floor - 0.5) found.small.push(`${label(el)} ${Math.round(box.width)}x${Math.round(box.height)}`);
    if (!el.getAttribute('aria-label') && !el.textContent.trim() && !(el.closest('label') && el.closest('label').textContent.trim())) found.unnamed.push(el.outerHTML.slice(0, 80));
    if (box.right > innerWidth + 0.5 || box.left < -0.5) found.sideways.push(`${label(el)} ${Math.round(box.left)}..${Math.round(box.right)}`);
  }
  for (const box of document.querySelectorAll('[data-scroll], [data-metronome-panel], main')) {
    if (visible(box) && box.scrollWidth > box.clientWidth + 1) found.sideways.push(`scrolls sideways by ${box.scrollWidth - box.clientWidth}`);
    const rect = box.getBoundingClientRect();
    if (visible(box) && (rect.right > innerWidth + 0.5 || rect.left < -0.5)) found.sideways.push(`panel ${Math.round(rect.left)}..${Math.round(rect.right)}`);
  }
  const panel = Array.from(document.querySelectorAll('[data-metronome-panel]')).find(visible);
  return { ...found, panelHeight: panel ? Math.round(panel.getBoundingClientRect().height) : null };
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--mute-audio'] });
  let warnings = 0;
  const warn = (text) => { warnings += 1; console.warn(`WARNING ${text}`); };
  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: size.viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    for (const mock of MOCKS) {
      for (const state of STATES) {
        const where = `${mock.shot} ${state} ${size.name}`;
        // A fresh load per state: the hash alone would not reload the file.
        await page.goto('about:blank');
        await page.goto(`${pathToFileURL(join(__dirname, `${mock.file}.html`))}#${state}`);
        await page.evaluate(() => document.fonts.ready);
        const found = await page.evaluate(measure);
        for (const line of found.sideways) warn(`${where}: sideways overflow, ${line}`);
        for (const line of found.unnamed) warn(`${where}: control with no accessible name, ${line}`);
        if (mock.baseline) {
          // today.html copies today's sizes on purpose; one line, not one per control.
          if (size.small && found.small.length > 0) console.log(`note ${where}: ${found.small.length} controls under ${MIN_TARGET}px (the baseline, copied from the app)`);
        } else if (size.small) {
          for (const line of found.small) warn(`${where}: tap target under ${MIN_TARGET}px, ${line}`);
        }
        if (found.panelHeight !== null) console.log(`info ${where}: panel ${found.panelHeight}px tall`);
        await page.screenshot({ path: join(__dirname, 'screenshots', `${mock.shot}-${state}-${size.name}.png`) });
      }
    }
    await context.close();
  }

  // pill.html once, 820 wide, as tall as its content.
  const context = await browser.newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 });
  let page = await context.newPage();
  await page.goto(pathToFileURL(join(__dirname, 'pill.html')).href);
  await page.evaluate(() => document.fonts.ready);
  const height = await page.evaluate(() => document.querySelector('main').scrollHeight);
  await context.close();
  const tall = await browser.newContext({ viewport: { width: 820, height }, deviceScaleFactor: 2 });
  page = await tall.newPage();
  await page.goto(pathToFileURL(join(__dirname, 'pill.html')).href);
  await page.evaluate(() => document.fonts.ready);
  const found = await page.evaluate(measure);
  for (const line of found.sideways) warn(`pill 820: sideways overflow, ${line}`);
  for (const line of found.unnamed) warn(`pill 820: control with no accessible name, ${line}`);
  for (const line of found.small) warn(`pill 820: tap target under ${MIN_TARGET}px, ${line}`);
  console.log(`info pill 820: page ${height}px tall`);
  await page.screenshot({ path: join(__dirname, 'screenshots', 'pill-820.png') });
  await tall.close();

  await browser.close();
  console.log(warnings === 0 ? 'No warnings.' : `${warnings} warnings.`);
})().catch((error) => { console.error(error); process.exit(1); });
