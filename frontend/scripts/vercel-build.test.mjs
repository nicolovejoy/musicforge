import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runVercelBuild } from './vercel-build.mjs';

test('a production Vercel build runs readiness before the frontend build', async () => {
  const calls = [];
  await runVercelBuild({
    vercelEnv: 'production',
    runReadiness: async () => {
      calls.push('readiness');
      return true;
    },
    runFetchEngine: async () => { calls.push('fetch-engine'); },
    runBuild: () => calls.push('build'),
  });
  assert.deepEqual(calls, ['readiness', 'fetch-engine', 'build']);
});

test('a failing production readiness gate prevents the frontend build', async () => {
  let built = false;
  await assert.rejects(() => runVercelBuild({
    vercelEnv: 'production',
    runReadiness: async () => false,
    runFetchEngine: async () => assert.fail('a failed gate must not fetch the engine'),
    runBuild: () => { built = true; },
  }), /Backend readiness failed/);
  assert.equal(built, false);
});

test('a rejected production readiness check prevents the frontend build', async () => {
  let built = false;
  await assert.rejects(() => runVercelBuild({
    vercelEnv: 'production',
    runReadiness: async () => { throw new Error('probe setup failed'); },
    runFetchEngine: async () => assert.fail('a rejected gate must not fetch the engine'),
    runBuild: () => { built = true; },
  }), /probe setup failed/);
  assert.equal(built, false);
});

test('preview and development builds skip the readiness probe', async () => {
  for (const vercelEnv of ['preview', 'development']) {
    let checked = false;
    let built = false;
    await runVercelBuild({
      vercelEnv,
      runReadiness: async () => { checked = true; return true; },
      runFetchEngine: async () => {},
      runBuild: () => { built = true; },
    });
    assert.equal(checked, false);
    assert.equal(built, true, `${vercelEnv} should continue to the frontend build`);
  }
});

test('unset and unknown deployment environments fail closed', async () => {
  await assert.rejects(() => runVercelBuild({
    vercelEnv: undefined,
    runReadiness: async () => assert.fail('unset VERCEL_ENV must not run a probe'),
    runFetchEngine: async () => assert.fail('unset VERCEL_ENV must not fetch the engine'),
    runBuild: () => assert.fail('unset VERCEL_ENV must not build'),
  }), /VERCEL_ENV must be/);

  await assert.rejects(() => runVercelBuild({
    vercelEnv: 'staging',
    runReadiness: async () => assert.fail('unknown VERCEL_ENV must not run a probe'),
    runFetchEngine: async () => assert.fail('unknown VERCEL_ENV must not fetch the engine'),
    runBuild: () => assert.fail('unknown VERCEL_ENV must not build'),
  }), /VERCEL_ENV must be/);
});

test('production and preview builds fetch the engine before the frontend build', async () => {
  for (const vercelEnv of ['production', 'preview']) {
    const calls = [];
    await runVercelBuild({
      vercelEnv,
      runReadiness: async () => true,
      runFetchEngine: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        calls.push('fetch-engine');
      },
      runBuild: () => calls.push('build'),
    });
    assert.deepEqual(calls, ['fetch-engine', 'build'], `${vercelEnv} must await the engine fetch before building`);
  }
});

test('a rejected engine fetch rejects the build', async () => {
  for (const vercelEnv of ['production', 'preview', 'development']) {
    let built = false;
    await assert.rejects(() => runVercelBuild({
      vercelEnv,
      runReadiness: async () => true,
      runFetchEngine: async () => { throw new Error('engine integrity does not match'); },
      runBuild: () => { built = true; },
    }), /engine integrity does not match/);
    assert.equal(built, false, `${vercelEnv} must not build without the engine`);
  }
});

test('vercel.json serves the engine immutable and keeps it and /assets/ out of the SPA fallback', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.headers, [{
    source: '/engine/lilypond/(.*)',
    headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
  }]);
  const sources = config.rewrites.map((rule) => rule.source);
  const fallback = config.rewrites.at(-1);
  assert.deepEqual(fallback, { source: '/((?!engine/|assets/).*)', destination: '/index.html' });
  assert.ok(sources.indexOf('/api/:path*') < sources.length - 1, '/api/ stays above the fallback');
  assert.ok(sources.indexOf('/__/auth/:path*') < sources.length - 1, '/__/auth/ stays above the fallback');
  assert.ok(!sources.includes('/:path*'), 'the old catch-all is gone');
  const spa = new RegExp(`^${fallback.source}$`);
  for (const path of ['/', '/setlist/abc', '/song/x', '/engineering', '/how-it-works.html']) assert.ok(spa.test(path), `${path} reaches the shell`);
  for (const path of ['/setlist/abc', '/settings', '/song/Some%20Title', '/assetsmith']) assert.ok(spa.test(path), `${path} reaches the shell`);
  for (const path of ['/engine/lilypond/0.2.0-mf2/nope.wasm', '/engine/x']) assert.ok(!spa.test(path), `${path} is not the shell`);
  // A hashed build asset missing from this deployment must be a real 404, not the shell:
  // a service worker installing across a deploy would otherwise store index.html under a .css/.js URL.
  for (const path of ['/assets/main-abc123.css', '/assets/x.js', '/assets/missing/deep.wasm']) assert.ok(!spa.test(path), `${path} is a 404, not the shell`);
});

test('vercel.json invokes the build wrapper', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(config.buildCommand, 'node scripts/vercel-build.mjs');
});
