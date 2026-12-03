import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';

const require = createRequire(import.meta.url);
const loadConfig = require('tailwindcss/loadConfig');
const config = loadConfig(fileURLToPath(new URL('../tailwind.config.js', import.meta.url)));
const theme = readFileSync(new URL('../src/styles/theme.css', import.meta.url), 'utf8');
const fixture = `
  <div id="control" class="ring-2 ring-focus"></div>
  <div id="panel" class="shadow-panel ring-2 ring-focus"></div>
`;

// Compile the actual project mapping with fixture classes: the app need not
// already contain a ring utility for the panel token to compose safely with it.
let css: string;
test.beforeAll(async () => {
  const result = await postcss([
    tailwindcss({ ...config, content: [{ raw: fixture, extension: 'html' }] }),
  ]).process('@tailwind base; @tailwind utilities;', { from: undefined });
  css = `${theme}\n${result.css}`;
});

for (const appearance of [
  { name: 'default Paper', theme: null, studio: false, ink: 'rgb(27, 24, 21)' },
  { name: 'explicit Paper', theme: 'light', studio: false, ink: 'rgb(27, 24, 21)' },
  { name: 'Studio', theme: 'dark', studio: false, ink: 'rgb(236, 232, 224)' },
  { name: 'Studio subtree on Paper', theme: 'light', studio: true, ink: 'rgb(236, 232, 224)' },
]) {
  test(`shadow-panel preserves a visible compiled ring in ${appearance.name}`, async ({ page }) => {
    await page.setContent(`<html${appearance.theme ? ` data-theme="${appearance.theme}"` : ''}>
      <body${appearance.studio ? ' data-ground="studio"' : ''}>${fixture}</body></html>`);
    await page.addStyleTag({ content: css });
    await page.addStyleTag({ content: 'body { background: var(--mf-ground); padding: 24px; } body > div { width: 80px; height: 40px; margin: 16px; }' });

    const control = await page.locator('#control').evaluate(el => getComputedStyle(el).boxShadow);
    // A real, opaque 2px ring must exist independently of the panel utility.
    expect(control).toContain(`${appearance.ink} 0px 0px 0px 2px`);
    await expect(page.locator('#panel')).toBeVisible();
    await expect(page.locator('#panel')).toHaveCSS('box-shadow', control);
  });
}
