// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src/components', f), 'utf8');

describe('the studio ground is opted into by the three live surfaces', () => {
  // A chart on a music stand is read in a dim room. These three roots
  // stamp data-ground="studio", which re-resolves every --mf-* token
  // inside them to the studio set no matter which appearance the shell is
  // in. See docs/superpowers/specs/2026-09-17-ux-overhaul-design.md.
  it.each(['PDFViewer.tsx', 'BarstockViewer.tsx', 'GrooveSyncFollower.tsx'])(
    '%s stamps the studio ground on its root',
    (file) => {
      expect(read(file)).toContain('data-ground="studio"');
    }
  );
});
