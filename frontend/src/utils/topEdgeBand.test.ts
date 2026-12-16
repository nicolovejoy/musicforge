import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The installed app on iPadOS 26 blurs the strip under the status bar unless a
 * fixed box sits at the top edge from the first frame and never leaves (public
 * issue 111). That box is a band in index.html, outside the app's root. These
 * checks hold what the system needs of it.
 */
describe('index.html top edge band', () => {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const band = html.match(/<div data-top-edge-band[^>]*><\/div>/)?.[0] ?? '';
  const style = band.match(/style="([^"]*)"/)?.[1] ?? '';
  const rule = (name: string) => style.match(new RegExp(`(?:^|;)${name}:([^;]*)`))?.[1];

  it('is in the page markup, before the root the app renders into', () => {
    expect(band).not.toBe('');
    expect(html.indexOf(band)).toBeGreaterThan(html.indexOf('<body>'));
    expect(html.indexOf(band)).toBeLessThan(html.indexOf('<div id="root">'));
  });

  it('is a fixed box across the whole top edge, over 10px tall', () => {
    expect(rule('position')).toBe('fixed');
    expect(rule('top')).toBe('0');
    expect(rule('left')).toBe('0');
    expect(rule('right')).toBe('0');
    expect(parseFloat(rule('height') ?? '0')).toBeGreaterThan(10);
  });

  it('sits over everything, so no dialog or viewer covers the point the system reads', () => {
    expect(rule('z-index')).toBe('2147483647');
  });

  it('carries the ground colour and paints nothing, and takes no touch', () => {
    expect(rule('background-color')).toBe('var(--mf-ground,#F7F4EE)');
    expect(rule('background-clip')).toBe('text');
    expect(rule('pointer-events')).toBe('none');
  });
});
