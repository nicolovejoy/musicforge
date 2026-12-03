import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runBackendReadiness } from './backend-readiness.mjs';

const SKIPPED_ENVS = new Set(['preview', 'development']);

export function requiresBackendReadiness(vercelEnv) {
  if (vercelEnv === 'production') return true;
  if (SKIPPED_ENVS.has(vercelEnv)) return false;
  throw new Error('VERCEL_ENV must be "production", "preview", or "development"; refusing to build without an explicit deployment environment.');
}

export async function runVercelBuild({
  vercelEnv = process.env.VERCEL_ENV,
  runReadiness = runBackendReadiness,
  runFetchEngine = fetchEngine,
  runBuild,
} = {}) {
  const production = requiresBackendReadiness(vercelEnv);
  if (production && !await runReadiness()) {
    throw new Error('Backend readiness failed (BACKEND_READINESS_FAILED); refusing the frontend production deployment. Deploy the backend, then re-run.');
  }
  // The LilyPond engine (#834) is served from dist/engine/lilypond/<build>/, so it is
  // assembled into public/ before vite copies public/ into dist/, in every environment.
  // Its download is cached under node_modules/.cache/lilypond-engine/ (kept by Vercel's
  // build cache). A failed fetch fails the build: no deploy ships without its engine.
  await runFetchEngine();
  return runBuild();
}

function fetchEngine() {
  const script = fileURLToPath(new URL('./lilypond-engine/fetch-engine.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`fetch-engine.mjs exited with status ${result.status ?? result.signal}; refusing to build without the LilyPond engine.`);
}

function npmBuild() {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['run', 'build'], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  try {
    await runVercelBuild({ runBuild: npmBuild });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
