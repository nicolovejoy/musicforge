import assert from 'node:assert/strict';
import test from 'node:test';
import { BACKEND_READINESS_ROUTES } from './backend-readiness-manifest.mjs';
import { runBackendReadiness } from './backend-readiness.mjs';
import { runVercelBuild } from './vercel-build.mjs';

const AUTH_ROUTE = BACKEND_READINESS_ROUTES[0];
const HEALTH_ROUTE = BACKEND_READINESS_ROUTES.find(route => route.path.endsWith('/health'));
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8' },
});

async function probe(route, response) {
  const failures = [];
  const ready = await runBackendReadiness({
    routes: [route], fetchImpl: async () => response,
    log: message => failures.push(message),
  });
  return { ready, failures };
}

test('every declared route passes its exact expected status and body without credentials or request bodies', async () => {
  const requests = [];
  assert.equal(await runBackendReadiness({
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      const route = BACKEND_READINESS_ROUTES.find(route => url.endsWith(route.path));
      return jsonResponse(route.expect.body, route.expect.status);
    },
    log: () => assert.fail('passing probes must not log failures'),
  }), true);
  assert.equal(requests.length, 8);
  for (const { url, init } of requests) {
    assert.ok(url.startsWith('https://www.musicforge.org/api/'));
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.body, undefined);
    assert.equal(init.headers.authorization, undefined);
  }
  assert.equal(BACKEND_READINESS_ROUTES.filter(route => route.expect.status === 401).length, 7);
});

test('production build refuses to publish when the group unshare preview is unavailable', async () => {
  let built = false;
  await assert.rejects(() => runVercelBuild({
    vercelEnv: 'production',
    runReadiness: () => runBackendReadiness({
      fetchImpl: async (url) => {
        if (url.endsWith('/api/v2/bands/readiness-probe/unshare-preview')) {
          return jsonResponse({ error: 'Not found' }, 404);
        }
        const route = BACKEND_READINESS_ROUTES.find(route => url.endsWith(route.path));
        return jsonResponse(route.expect.body, route.expect.status);
      },
      log: () => {},
    }),
    runBuild: () => { built = true; },
  }), /BACKEND_READINESS_FAILED/);
  assert.equal(built, false);
});

for (const missingPath of ['/api/v2/bands', '/api/v2/bands/readiness-probe/leave']) {
  test(`production build refuses to publish when ${missingPath} is unavailable`, async () => {
    let built = false;
    await assert.rejects(() => runVercelBuild({
      vercelEnv: 'production',
      runReadiness: () => runBackendReadiness({
        fetchImpl: async (url) => {
          if (url.endsWith(missingPath)) return jsonResponse({ error: 'Not found' }, 404);
          const route = BACKEND_READINESS_ROUTES.find(route => url.endsWith(route.path));
          return jsonResponse(route.expect.body, route.expect.status);
        },
        log: () => {},
      }),
      runBuild: () => { built = true; },
    }), /BACKEND_READINESS_FAILED/);
    assert.equal(built, false);
  });
}

test('auth route 401 passes', async () => {
  assert.equal((await probe(AUTH_ROUTE, jsonResponse({ error: 'Authentication required' }, 401))).ready, true);
});

test('health 200 with ready true passes', async () => {
  assert.equal((await probe(HEALTH_ROUTE, jsonResponse({ ready: true }))).ready, true);
});

test('health 503 fails with the secrets diagnosis and recovery commands', async () => {
  const { ready, failures } = await probe(HEALTH_ROUTE, jsonResponse({ ready: false }, 503));
  assert.equal(ready, false);
  for (const text of ['GET /api/v2/drive/oauth/health', 'PR #517', 'received 503', 'secrets missing/invalid',
    'fly secrets list -a musicforge', 'docs/drive-server-oauth.md']) assert.ok(failures[0].includes(text));
});

for (const body of [{ ready: false }, {}, { ready: 'true' }, { ready: true, extra: 'unexpected' }, null, []]) {
  test(`health 200 rejects wrong body ${JSON.stringify(body)}`, async () => {
    const { ready, failures } = await probe(HEALTH_ROUTE, jsonResponse(body));
    assert.equal(ready, false);
    assert.match(failures[0], /body did not match/);
  });
}

test('401 from an intermediary fails the exact body check', async () => {
  const { ready, failures } = await probe(AUTH_ROUTE, jsonResponse({ error: 'Unauthorized' }, 401));
  assert.equal(ready, false);
  assert.match(failures[0], /body did not match/);
});

for (const status of [404, 500, 502]) {
  test(`auth route ${status} fails`, async () => {
    const { ready, failures } = await probe(AUTH_ROUTE, new Response('private response data', { status }));
    assert.equal(ready, false);
    assert.match(failures[0], new RegExp(`expected 401, received ${status}`));
    assert.ok(!failures.join(' ').includes('private response data'));
  });
}

test('invalid JSON and non-JSON content types fail closed', async () => {
  for (const response of [
    new Response('not json', { status: 401, headers: { 'content-type': 'application/json' } }),
    new Response('private page', { status: 401, headers: { 'content-type': 'text/html' } }),
  ]) assert.equal((await probe(AUTH_ROUTE, response)).ready, false);
});

test('network errors fail without exposing exception data', async () => {
  const failures = [];
  assert.equal(await runBackendReadiness({
    routes: [AUTH_ROUTE],
    fetchImpl: async () => { throw new TypeError('private exception data'); },
    log: message => failures.push(message),
  }), false);
  assert.match(failures[0], /network request failed/);
  assert.ok(!failures.join(' ').includes('private exception data'));
});

test('each probe has a bounded timeout', async () => {
  const failures = [];
  assert.equal(await runBackendReadiness({
    fetchImpl: (_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }),
    timeoutMs: 1, log: message => failures.push(message),
  }), false);
  assert.equal(failures.length, BACKEND_READINESS_ROUTES.length + 1);
  for (const failure of failures.slice(0, -1)) assert.match(failure, /timed out after 1ms/);
});

test('empty and malformed manifest routes fail before network access', async () => {
  for (const routes of [[], null, {}, [null], [{}],
    [{ ...AUTH_ROUTE, path: '//other.example/api' }], [{ ...AUTH_ROUTE, method: 'INVALID' }],
    [{ ...AUTH_ROUTE, pr: undefined }], [{ ...AUTH_ROUTE, pr: '506' }]]) {
    await assert.rejects(() => runBackendReadiness({ routes,
      fetchImpl: () => assert.fail('invalid manifests must never make requests'),
    }), /manifest/);
  }
});

test('invalid expected status or JSON body fails manifest validation before network access', async () => {
  for (const expect of [undefined, null, {}, { status: '200', body: { ready: true } },
    { status: 99, body: { ready: true } }, { status: 600, body: { ready: true } },
    { status: 200.5, body: { ready: true } }, ...[undefined, null, {}, [], 'true',
      { ready: undefined }, { ready: NaN }, { nested: { fn: () => {} } }].map(body => ({ status: 200, body }))]) {
    await assert.rejects(() => runBackendReadiness({ routes: [{ ...HEALTH_ROUTE, expect }],
      fetchImpl: () => assert.fail('invalid expectations must never make requests'),
    }), /manifest/);
  }
});

test('body key order does not affect exact JSON matching', async () => {
  const route = { ...HEALTH_ROUTE, expect: { status: 200, body: { ready: true, version: 1 } } };
  assert.equal((await probe(route, jsonResponse({ version: 1, ready: true }))).ready, true);
});


for (const status of [301, 302, 303, 307, 308]) {
  test(`redirect ${status} is explicit and never exposes its destination`, async () => {
    const { ready, failures } = await probe(AUTH_ROUTE,
      new Response(null, { status, headers: { location: 'https://private.example/sensitive' } }));
    assert.equal(ready, false);
    assert.match(failures[0], new RegExp(`HTTP ${status}`));
    assert.match(failures[0], /redirects are not followed/);
    assert.ok(!failures.join(' ').includes('private.example'));
  });
}
