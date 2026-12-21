// Headless screenshots of every state of every mock, at 390 px (phone) and 1280 px wide.
// Run after build.mjs:  node docs/superpowers/specs/2026-12-20-contents-editor-mocks/shots.cjs
const { chromium } = require('playwright');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

const MOCKS = ['mock-a-table', 'mock-b-stepper', 'mock-c-summary'];
const STATES = ['five-guessed', 'editing', 'left-out', 'many', 'all-left-out'];
const WIDTHS = [{ name: '390', viewport: { width: 390, height: 844 } }, { name: '1280', viewport: { width: 1280, height: 800 } }];

(async () => {
  const browser = await chromium.launch({ headless: true });
  for (const width of WIDTHS) {
    const context = await browser.newContext({ viewport: width.viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    for (const mock of MOCKS) {
      for (const state of STATES) {
        await page.goto(`${pathToFileURL(join(__dirname, `${mock}.html`))}#${state}`);
        await page.evaluate(() => document.fonts.ready);
        // The state with a song being edited is shown scrolled to that song, as it would be on screen.
        await page.evaluate(() => {
          const open = document.querySelector('.state:target .border-accent.border-2:not(.mock-thumb):not(button)');
          const list = open?.closest('.overflow-y-auto');
          if (open && list) list.scrollTop += open.getBoundingClientRect().top - list.getBoundingClientRect().top - 48;
        });
        const overflow = await page.evaluate(() => {
          const state = document.querySelector('.state:target');
          return state ? state.scrollWidth - state.clientWidth : -1;
        });
        if (overflow !== 0) console.warn(`${mock} ${state} ${width.name}: sideways overflow ${overflow}`);
        await page.screenshot({ path: join(__dirname, 'screenshots', `${mock}-${state}-${width.name}.png`) });
      }
    }
    await context.close();
  }
  await browser.close();
})().catch((error) => { console.error(error); process.exit(1); });
