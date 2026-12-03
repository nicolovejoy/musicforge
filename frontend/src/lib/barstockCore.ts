/**
 * Web binding for barstock-core (the canonical Rust chart engine, #30 M2).
 *
 * The Rust core is the authoritative parser. This module lazily instantiates the
 * WASM build and maps its JSON output back to the existing `ParsedChart` shape so
 * downstream renderers are unchanged. Until init completes (or if it fails),
 * `parseChartCore` returns null and `parseChart` falls back to the TS parser —
 * the two are proven byte-identical by scripts/barstock-parity.ts, so the
 * fallback is invisible.
 */
import type { ParsedChart, ChartLine, ChartSection, Measure, Annotation } from '@/types/songwriter';

let parseFn: ((content: string) => string) | null = null;
let initPromise: Promise<void> | null = null;

/** Instantiate the WASM core once. Idempotent; safe to call eagerly at startup. */
export function initBarstockCore(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const mod = await import('@/wasm/barstock-core/barstock_core.js');
    await mod.default(); // instantiate the wasm module
    parseFn = mod.parse_chart_json;
  })().catch(err => {
    // Leave parseFn null -> callers fall back to the TS parser.
    console.warn('[barstock-core] WASM init failed; using TS parser fallback', err);
  });
  return initPromise;
}

// JSON shapes emitted by the Rust core (barstock_parse / parse_chart_json).
interface CoreSlot { chord: string; annotation?: Annotation }
interface CoreMeasure { slots: CoreSlot[] }
type CoreLine =
  | { type: 'bars'; measures: CoreMeasure[] }
  | { type: 'lyrics'; content: string }
  | { type: 'break' };
interface CoreSection { name: string; lines: CoreLine[]; inherited_chords?: CoreLine[] }
interface CoreChart {
  title: string;
  author: string;
  key: string;
  tempo: number | null;
  time_signature: string;
  sections: CoreSection[];
}

function mapLine(l: CoreLine): ChartLine {
  if (l.type === 'bars') {
    const measures: Measure[] = l.measures.map(m => ({
      slots: m.slots.map(s => ({ chord: s.chord, annotation: s.annotation })),
    }));
    // Flat `chords` is deprecated but still read by validateChartChords.
    const chords = measures.flatMap(m => m.slots.map(s => s.chord));
    // Bars-line `content` (raw text) is unused downstream; rendering uses measures.
    return { type: 'bars', content: '', measures, chords };
  }
  if (l.type === 'lyrics') return { type: 'lyrics', content: l.content };
  return { type: 'break', content: ';' };
}

function mapSection(s: CoreSection): ChartSection {
  const section: ChartSection = { name: s.name, lines: s.lines.map(mapLine) };
  if (s.inherited_chords) section.inheritedChords = s.inherited_chords.map(mapLine);
  return section;
}

/** Parse via the Rust core, or null if the core isn't ready (caller falls back). */
export function parseChartCore(content: string): ParsedChart | null {
  if (!parseFn) return null;
  const c = JSON.parse(parseFn(content)) as CoreChart;
  return {
    title: c.title,
    author: c.author,
    key: c.key,
    tempo: c.tempo,
    timeSignature: c.time_signature,
    sections: c.sections.map(mapSection),
  };
}
