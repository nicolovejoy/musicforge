import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SongNoteBadge } from './SongNoteBadge';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { AA_NORMAL, contrastRatio, parseColor, type Rgba } from '@/utils/contrast';

/**
 * The note badge's two grounds (#288 v3 web leg).
 *
 * The badge is the one piece of chrome in this app that renders over two
 * completely different surfaces: the PDF viewer's white sheet music
 * (`bg-white`, PDFViewer.tsx's root — literally white, in every theme, because
 * it is paper) and a chart inside the pinned Studio ground. A single accent
 * tier is unreadable at one end, so the `ground` prop selects the right tier.
 *
 * Read the selected utility from the rendered component, resolving inherited
 * tokens from Studio and literal sheet ink from the actual utility. The browser
 * regression in studio-ground.spec.ts also checks real computed styles in both
 * expanded and collapsed states.
 *
 * The badge's note text is ~13px and not bold, so AA_NORMAL (4.5:1) is the
 * floor that applies, not the 3:1 glyph one.
 */
const css = readFileSync(resolve(process.cwd(), 'src/styles/theme.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
);

function token(selector: string, name: string): Rgba {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`theme.css has no ${selector} block`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const body = css.slice(open + 1, close);
  const match = body.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  if (!match) throw new Error(`theme.css ${selector} is missing ${name}`);
  const parsed = parseColor(match[1].trim());
  if (!parsed) throw new Error(`could not parse ${name}: ${match[1]}`);
  return parsed;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

function renderedAccent(ground: 'light' | 'dark'): Rgba {
  const markup = renderToStaticMarkup(createElement(SongNoteBadge, {
    ground, band: 'Skip the second chorus', docId: 'contrast-proof',
  }));
  // Read the real badge's selected utility, including fixed white-sheet ink.
  // Both viewers opt into Studio; inherited utilities resolve there.
  const fixed = markup.match(/text-\[(#[0-9a-fA-F]{6})\]/);
  if (fixed) return parseColor(fixed[1])!;
  const utility = markup.match(/\btext-(accent(?:-press)?)\b/);
  if (!utility) throw new Error('Rendered badge has no recognized accent utility');
  return token("[data-ground='studio']", `--mf-${utility[1]}`);
}

describe('SongNoteBadge rendered accent tiers in studio viewers', () => {
  it('ground="light" clears AA against the literal white PDF sheet', () => {
    const ratio = contrastRatio(renderedAccent('light'), WHITE);
    expect(ratio, `rendered light badge on white measured ${ratio.toFixed(2)}:1`)
      .toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it('ground="dark" clears AA against the actual studio chart backdrop', () => {
    const ratio = contrastRatio(renderedAccent('dark'), token("[data-ground='studio']", '--mf-deep'));
    expect(ratio, `rendered dark badge on studio measured ${ratio.toFixed(2)}:1`)
      .toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it('the selected tiers are not interchangeable across the two chart grounds', () => {
    const lightOnDark = contrastRatio(renderedAccent('light'), token("[data-ground='studio']", '--mf-deep'));
    const darkOnWhite = contrastRatio(renderedAccent('dark'), WHITE);
    expect(Math.max(lightOnDark, darkOnWhite)).toBeLessThan(AA_NORMAL);
  });
});
