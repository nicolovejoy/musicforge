import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { AA_NORMAL, contrastRatio, parseColor } from '@/utils/contrast';
import { KeyChipButton } from './KeyChipButton';

/**
 * The floating halo (readability sweep 2026-10-29, fix round 1).
 *
 * The paged BarStock toolbar and page pill pick their floating ink from the
 * ground under the text's midline (pagedChromeGround). At an in-between
 * letterbox the glyphs straddle the sheet's edge, so part of each one sits on
 * the other ground. A 1px text-shadow in the OPPOSITE floating ink keeps that
 * part legible. The e2e readability sampler measures ink against its ground and
 * does not model text-shadow, so this file pins the halo instead: its rule,
 * its token in each ink scope, and every label that carries it.
 */
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const themeCss = strip(readFileSync(resolve(process.cwd(), 'src/styles/theme.css'), 'utf8'));
const source = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

function block(selector: string): string {
  const start = themeCss.indexOf(selector);
  if (start === -1) throw new Error(`theme.css has no ${selector} block`);
  const open = themeCss.indexOf('{', start);
  return themeCss.slice(open + 1, themeCss.indexOf('}', open));
}
const token = (selector: string, name: string) => block(selector).match(new RegExp(`${name}\\s*:\\s*([^;]+);`))?.[1].trim();

const DARK = '.viewer-floating-ink {';
const LIGHT = '.viewer-floating-ink-light {';

describe('the floating halo', () => {
  it('is a 1px text-shadow drawn in the --mf-floating-halo token, nothing raw', () => {
    const rule = block('.viewer-floating-halo {');
    expect(rule).toMatch(/text-shadow:\s*0 0 1px var\(--mf-floating-halo\)/);
    expect(rule).not.toMatch(/#[0-9a-f]{3,6}|rgba?\(/i);
  });

  it('each floating ink scope sets the halo to the other scope\'s strong ink', () => {
    expect(token(DARK, '--mf-floating-halo')).toBe(token(LIGHT, '--mf-text-strong'));
    expect(token(LIGHT, '--mf-floating-halo')).toBe(token(DARK, '--mf-text-strong'));
  });

  it.each([DARK, LIGHT])('the halo stands apart from every text tier of %s', (selector) => {
    const halo = parseColor(token(selector, '--mf-floating-halo')!)!;
    for (const tier of ['--mf-text-strong', '--mf-text-muted', '--mf-text-dim']) {
      const ink = parseColor(token(selector, tier)!)!;
      expect(contrastRatio(ink, halo), `${tier} against its halo`).toBeGreaterThanOrEqual(AA_NORMAL);
    }
  });

  it('the BarStock toolbar labels carry it: the n/N counter, the title, the Auto-converted badge, the key chip', () => {
    const viewer = source('src/components/BarstockViewer.tsx');
    expect(viewer).toContain('<span className="hidden sm:inline text-xs text-ink-muted viewer-floating-halo">');
    expect(viewer).toContain('<h1 className="text-ink-strong font-medium truncate viewer-floating-halo">');
    expect(viewer).toMatch(/text-ink-dim border border-line px-2 py-1 shrink-0 viewer-floating-halo">\s*Auto-converted/);
    expect(viewer).toMatch(/<KeyChipButton[\s\S]*?\n\s+halo\n\s+\/>/);
  });

  it('the key chip takes the halo only when asked (the PDF pill does not)', () => {
    const chip = { letter: 'A', accidental: null, minor: true, label: 'Am' } as const;
    const props = { chip, tooltip: 'Chart Options', onClick: () => {} };
    expect(renderToStaticMarkup(createElement(KeyChipButton, { ...props, halo: true }))).toContain('viewer-floating-halo');
    expect(renderToStaticMarkup(createElement(KeyChipButton, props))).not.toContain('viewer-floating-halo');
  });

  it('the page pill carries it', () => {
    const body = source('src/components/BarstockPagedBody.tsx');
    const pill = body.slice(body.indexOf('data-testid="barstock-page-indicator"'));
    expect(pill.slice(0, pill.indexOf('style='))).toContain('text-ink-strong viewer-floating-halo');
  });
});
