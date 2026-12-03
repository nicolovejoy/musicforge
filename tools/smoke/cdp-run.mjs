// Runs one Playwright snippet against a browser opened by open-profile.sh, then
// disconnects and leaves the browser open. Prints the snippet's return value.
// Usage: node tools/smoke/cdp-run.mjs 'async (page) => page.url()'
//   SMOKE_CDP_PORT (default 9333). Needs frontend/node_modules (npm ci in frontend/).
const { chromium } = await import(new URL('../../frontend/node_modules/playwright/index.mjs', import.meta.url));
const port = process.env.SMOKE_CDP_PORT ?? '9333';
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const ctx = browser.contexts()[0];
const page = ctx.pages().find(p => p.url().startsWith('http')) ?? ctx.pages()[0] ?? await ctx.newPage();
const snippet = eval(process.argv[2]);
try {
  const result = await snippet(page);
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 1));
} catch (e) {
  console.log('ERR', e.message.split('\n').slice(0, 6).join('\n'));
  process.exitCode = 1;
}
process.exit();
