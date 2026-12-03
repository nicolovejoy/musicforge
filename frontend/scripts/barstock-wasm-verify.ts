/**
 * Verify the compiled WASM binary produces byte-identical JSON to the native
 * Rust build over the corpus. Native vs TS parity is proven separately
 * (barstock-parity.ts); this confirms the wasm32 artifact == native. Run from
 * frontend/:  npx tsx scripts/barstock-wasm-verify.ts
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initSync, parse_chart_json } from '../src/wasm/barstock-core/barstock_core.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(HERE, '..', '..', 'barstock-core', 'fixtures', 'corpus');
const WASM = join(HERE, '..', 'src', 'wasm', 'barstock-core', 'barstock_core_bg.wasm');
const RUST_BIN = join(HERE, '..', '..', 'barstock-core', 'target', 'release', 'barstock_parse');

initSync({ module: readFileSync(WASM) });

const files = readdirSync(CORPUS).filter(f => f.endsWith('.txt'));
let ok = 0;
const bad: string[] = [];
for (const f of files) {
  const text = readFileSync(join(CORPUS, f), 'utf8');
  const native = execFileSync(RUST_BIN, { input: text, encoding: 'utf8' });
  const wasm = parse_chart_json(text);
  if (native === wasm) ok++;
  else bad.push(f);
}
console.log(`WASM == native: ${ok}/${files.length}`);
if (bad.length) {
  for (const f of bad) console.log(`  - ${f}`);
  process.exit(1);
}
