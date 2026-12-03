/**
 * Barstock parity harness (M2 of #30).
 *
 * Parses every chart in barstock-core/fixtures/corpus/ with BOTH the TS
 * reference parser (frontend/src/lib/chartParser.ts) and the Rust core
 * (barstock-core/target/release/barstock_parse), normalizes each to a
 * canonical shape, and diffs them. Any mismatch is a parity gap to fix
 * before cutting the web over to WASM.
 *
 * Run from frontend/:
 *   cargo build --release --manifest-path ../barstock-core/Cargo.toml --bin barstock_parse
 *   npx tsx scripts/barstock-parity.ts
 *
 * barstock-core is a git submodule pinned to a tag (#273). Its fixtures/corpus
 * is committed and public there — tools/dump_barstock_corpus.py can populate
 * more charts into that same directory for a local parity run, but never
 * commit real-song dumps into the submodule (synthetic/original charts only,
 * see barstock-core's CONTRIBUTING.md).
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseChartTs } from '../src/lib/chartParser';
import type { ChartLine } from '../src/types/songwriter';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(HERE, '..', '..', 'barstock-core', 'fixtures', 'corpus');
const RUST_BIN = join(HERE, '..', '..', 'barstock-core', 'target', 'release', 'barstock_parse');

// Rust core JSON shapes (output of barstock_parse).
interface RustSlot { chord: string; annotation?: string }
interface RustMeasure { slots: RustSlot[] }
type RustLine =
  | { type: 'bars'; measures: RustMeasure[] }
  | { type: 'lyrics'; content: string }
  | { type: 'break' };
interface RustSection { name: string; lines: RustLine[]; inherited_chords?: RustLine[] }
interface RustChart {
  title: string;
  author: string;
  key: string;
  tempo: number | null;
  time_signature: string;
  sections: RustSection[];
}

type CanonSlot = { chord: string; ann: string | null };
type CanonLine =
  | { t: 'bars'; measures: CanonSlot[][] }
  | { t: 'lyrics'; content: string }
  | { t: 'break' };
type CanonSection = { name: string; lines: CanonLine[]; inherited: CanonLine[] | null };
type Canon = {
  title: string;
  author: string;
  key: string;
  tempo: number | null;
  timeSignature: string;
  sections: CanonSection[];
};

// --- Normalizers: both parsers -> one comparable shape ---

function canonLineTs(l: ChartLine): CanonLine {
  if (l.type === 'bars') {
    const measures = (l.measures ?? []).map(m =>
      m.slots.map(s => ({ chord: s.chord, ann: s.annotation ?? null }))
    );
    return { t: 'bars', measures };
  }
  if (l.type === 'lyrics') return { t: 'lyrics', content: l.content };
  return { t: 'break' };
}

function canonTs(text: string): Canon {
  const c = parseChartTs(text);
  return {
    title: c.title,
    author: c.author,
    key: c.key,
    tempo: c.tempo,
    timeSignature: c.timeSignature,
    sections: c.sections.map(s => ({
      name: s.name,
      lines: s.lines.map(canonLineTs),
      inherited: s.inheritedChords ? s.inheritedChords.map(canonLineTs) : null,
    })),
  };
}

function canonLineRust(l: RustLine): CanonLine {
  if (l.type === 'bars') {
    const measures = (l.measures ?? []).map(m =>
      m.slots.map(s => ({ chord: s.chord, ann: s.annotation ?? null }))
    );
    return { t: 'bars', measures };
  }
  if (l.type === 'lyrics') return { t: 'lyrics', content: l.content };
  return { t: 'break' };
}

function canonRust(text: string): Canon {
  const json = execFileSync(RUST_BIN, { input: text, encoding: 'utf8' });
  const c = JSON.parse(json) as RustChart;
  return {
    title: c.title,
    author: c.author,
    key: c.key,
    tempo: c.tempo ?? null,
    timeSignature: c.time_signature,
    sections: c.sections.map(s => ({
      name: s.name,
      lines: s.lines.map(canonLineRust),
      inherited: s.inherited_chords ? s.inherited_chords.map(canonLineRust) : null,
    })),
  };
}

// --- Run ---

function main() {
  let files: string[];
  try {
    files = readdirSync(CORPUS).filter(f => f.endsWith('.txt'));
  } catch {
    console.error(`No corpus at ${CORPUS}. Run tools/dump_barstock_corpus.py first.`);
    process.exit(2);
  }
  if (files.length === 0) {
    console.error(`Corpus is empty (${CORPUS}). Run tools/dump_barstock_corpus.py first.`);
    process.exit(2);
  }

  const mismatches: string[] = [];
  for (const f of files) {
    const text = readFileSync(join(CORPUS, f), 'utf8');
    const ts = JSON.stringify(canonTs(text));
    const rust = JSON.stringify(canonRust(text));
    if (ts !== rust) mismatches.push(f);
  }

  console.log(`Parity: ${files.length - mismatches.length}/${files.length} charts match.`);
  if (mismatches.length) {
    console.log(`\nMismatches (${mismatches.length}):`);
    for (const f of mismatches.slice(0, 20)) console.log(`  - ${f}`);
    if (mismatches.length > 20) console.log(`  ... and ${mismatches.length - 20} more`);
    process.exit(1);
  }
}

// Single-file dump modes for diffing a specific mismatch.
const arg = process.argv[2];
if (arg === '--dump-ts' || arg === '--dump-rust') {
  const text = readFileSync(join(CORPUS, process.argv[3]), 'utf8');
  const c = arg === '--dump-ts' ? canonTs(text) : canonRust(text);
  console.log(JSON.stringify(c, null, 2));
} else {
  main();
}
