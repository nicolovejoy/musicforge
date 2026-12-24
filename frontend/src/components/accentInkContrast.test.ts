import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { AA_NORMAL, composite, contrastRatio, parseColor, type Rgba } from '@/utils/contrast';
import { Badge } from './ui/Badge';

/**
 * The small ember labels the e2e sweep cannot reach (readability sweep,
 * 2026-10-29). Prod measured them under AA on Paper, all in the kit's
 * `text-accent` #A84A20: Home's "Shared" / "Book" tags 4.40:1, the "Shared
 * with …" chips on /setlists 4.17:1, SongForge's key chips 3.86:1 and "In
 * Catalog" 4.28:1, the publisher name in Settings 3.96:1. The e2e seam gates
 * the Firestore reads that would render them (setlist rows, Firestore drafts
 * with a key) and the e2e profile has no publisher name, so they are pinned
 * here instead: each site's classes are read from its source (or its
 * rendered markup), then the token pair they name is measured under Paper and
 * Studio, on every surface the label sits on.
 *
 * A route with a photo (`/browse`, `/settings`, `/setlist*`, App.tsx) paints a
 * fixed 12% photo. Since <main> is `relative` the photo paints beneath the
 * content, not over it: under an opaque card it does not show at all, and
 * under a translucent fill it tints the ground only. This model still lays
 * the photo over both ink and ground (as pure white or pure black, the worse
 * of the two), which is the conservative case: it is never kinder than what
 * the page paints.
 */
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const themeCss = strip(readFileSync(resolve(process.cwd(), 'src/styles/theme.css'), 'utf8'));
const source = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

function tokens(selector: string): Record<string, string> {
  const start = themeCss.indexOf(selector);
  if (start === -1) throw new Error(`theme.css has no ${selector} block`);
  const open = themeCss.indexOf('{', start);
  const body = themeCss.slice(open + 1, themeCss.indexOf('}', open));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--mf-[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const APPEARANCES = [
  ['Paper (bare :root)', ':root {'],
  ['Paper (explicit light)', ":root[data-theme='light']"],
  ['Studio', ":root[data-theme='dark']"],
] as const;

const UTILITY_TOKENS: Record<string, string> = {
  'text-accent-ink': '--mf-accent-ink',
  'text-ink-muted': '--mf-text-muted',
  'hover:text-accent-press': '--mf-accent-press',
  'bg-surface': '--mf-surface',
  'bg-accent-tint': '--mf-accent-tint',
  'bg-live-tint': '--mf-live-tint',
};

const PHOTOS: Rgba[] = [{ r: 255, g: 255, b: 255, a: 0.12 }, { r: 0, g: 0, b: 0, a: 0.12 }];

interface Site {
  name: string;
  /** The label's classes, as the source writes them. */
  classes: string;
  /** Where those classes come from, so a change there fails here. */
  from: () => string;
  /** The fills under the label, bottom first, over the page ground. Each
   *  entry is one surface the label is measured on (rest, hover). */
  grounds: string[][];
  /** The route paints a 12% photo over the page. */
  photo: boolean;
  /** The ink utility, when it is not the one text-* class in `classes` (a hover state). */
  ink?: string;
}

const badgeMarkup = renderToStaticMarkup(createElement(Badge, { tone: 'accent', children: 'Shared with Band' }));

const SITES: Site[] = [
  {
    name: 'Home: the "Shared" / "Book" setlist tag, on its card',
    classes: 'border-accent-line bg-accent-tint text-accent-ink',
    from: () => source('src/components/HomePage.tsx'),
    grounds: [['bg-surface', 'bg-accent-tint']],
    photo: false,
  },
  {
    name: '/setlists: the "Shared with …" chip (Badge tone="accent"), on a ruled row at rest and on hover',
    classes: 'border-accent-line text-accent-ink',
    from: () => badgeMarkup,
    grounds: [[], ['bg-surface']],
    photo: true,
  },
  {
    name: 'SongForge: a draft\'s key chip, on its card',
    classes: 'bg-accent-tint text-accent-ink',
    from: () => source('src/components/SongwriterView.tsx'),
    grounds: [['bg-surface', 'bg-accent-tint']],
    photo: false,
  },
  {
    name: 'SongForge editor header: the untransposed key chip, on the page or a card',
    classes: ": 'bg-accent-tint text-accent-ink'}",
    from: () => source('src/components/SongwriterView.tsx'),
    grounds: [['bg-accent-tint'], ['bg-surface', 'bg-accent-tint']],
    photo: false,
  },
  {
    name: 'SongForge editor header: "Rewrite in X", at rest, on the page or a card',
    classes: 'bg-accent-tint text-accent-ink hover:bg-accent-tint hover:text-accent-press',
    from: () => source('src/components/SongwriterView.tsx'),
    grounds: [['bg-accent-tint'], ['bg-surface', 'bg-accent-tint']],
    photo: false,
    ink: 'text-accent-ink',
  },
  {
    // hover:bg-forge-500/40 under accent-press measured 3.97 Paper, 3.42 Studio.
    name: 'SongForge editor header: "Rewrite in X", on hover, on the page or a card',
    classes: 'bg-accent-tint text-accent-ink hover:bg-accent-tint hover:text-accent-press',
    from: () => source('src/components/SongwriterView.tsx'),
    grounds: [['bg-accent-tint'], ['bg-surface', 'bg-accent-tint']],
    photo: false,
    ink: 'hover:text-accent-press',
  },
  {
    name: 'SongForge: the saved badge ("In my charts" or "In Catalog"), on its card',
    classes: 'bg-live-tint text-accent-ink',
    from: () => source('src/components/SongwriterView.tsx'),
    grounds: [['bg-surface', 'bg-live-tint']],
    photo: false,
  },
  {
    name: 'Settings: the publisher name, on its block',
    classes: '<span className="text-accent-ink">{publisher.slug}</span>',
    from: () => source('src/components/settings/PublisherNameRow.tsx'),
    grounds: [['bg-surface']],
    photo: true,
  },
  {
    name: 'Settings: a row\'s stored value ("Piano"), at rest',
    classes: '<span className="text-accent-ink">{value}</span>',
    from: () => source('src/components/settings/SettingsRow.tsx'),
    grounds: [['bg-surface']],
    photo: true,
  },
  {
    name: 'History: a rendition chip ("78 bpm"), on its chip',
    classes: "const TAG_INK = 'text-ink-muted';",
    from: () => source('src/hooks/historyCardLabels.ts'),
    grounds: [['bg-surface', 'bg-surface']],
    photo: false,
  },
];

function color(t: Record<string, string>, utility: string): Rgba {
  const name = UTILITY_TOKENS[utility];
  if (!name) throw new Error(`unmapped utility ${utility}: add it to UTILITY_TOKENS`);
  const parsed = t[name] === undefined ? undefined : parseColor(t[name]);
  if (!parsed) throw new Error(`could not parse ${name}: ${t[name]}`);
  return parsed;
}

const inkOf = (classes: string) => {
  const found = classes.match(/\btext-(?:accent-ink|ink-muted)\b/g) ?? [];
  if (found.length !== 1) throw new Error(`expected one ink utility in "${classes}"`);
  return found[0];
};

describe('small ember labels the e2e sweep cannot reach clear AA', () => {
  for (const site of SITES) {
    it(`${site.name}: its source carries the measured classes`, () => {
      expect(site.from()).toContain(site.classes);
    });

    for (const [appearance, selector] of APPEARANCES) {
      it(`${site.name}, ${appearance}`, () => {
        const t = tokens(selector);
        const page = parseColor(t['--mf-bg-a'])!;
        const ink = color(t, site.ink ?? inkOf(site.classes));
        const failing: string[] = [];
        for (const fills of site.grounds) {
          const ground = fills.reduce((under, fill) => composite(color(t, fill), under), page);
          const inked = composite(ink, ground);
          const ratios = site.photo
            ? PHOTOS.map((photo) => contrastRatio(composite(photo, inked), composite(photo, ground)))
            : [contrastRatio(inked, ground)];
          const worst = Math.min(...ratios);
          if (worst < AA_NORMAL) failing.push(`on [${fills.join(' + ') || 'the page'}]: ${worst.toFixed(2)}:1`);
        }
        expect(failing).toEqual([]);
      });
    }
  }

  it('the old ember measured under AA on Paper where these labels sit, which is why they moved', () => {
    const t = tokens(':root {');
    const page = parseColor(t['--mf-bg-a'])!;
    const tint = composite(parseColor(t['--mf-accent-tint'])!, composite(parseColor(t['--mf-surface'])!, page));
    expect(contrastRatio(parseColor(t['--mf-accent'])!, tint)).toBeLessThan(AA_NORMAL);
  });
});
