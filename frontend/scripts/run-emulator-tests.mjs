import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const frontend = fileURLToPath(new URL('..', import.meta.url));
const root = fileURLToPath(new URL('../..', import.meta.url));
const localPython = join(root, '.venv', 'bin', 'python');
// `python3` before `python`: macOS ships no bare `python`, so the fallback used
// to spawn ENOENT and fail the whole suite AFTER the 32 rules tests had passed
// — a red run with nothing red in it (#612 review).
const python = process.env.PYTHON
  || (existsSync(localPython) ? localPython : 'python3');

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, env: process.env, stdio: 'inherit' });
  if (result.error) console.error(result.error.message);
  if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
}

run(join(frontend, 'node_modules', '.bin', 'vitest'), [
  'run', '--config', 'vitest.emulator.config.ts',
], frontend);
run(python, ['-m', 'pytest', '-q', 'tests/test_band_unshare_emulator.py'], root);
