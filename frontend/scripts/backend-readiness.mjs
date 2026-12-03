import { isDeepStrictEqual } from 'node:util';
import {
  BACKEND_ORIGIN,
  BACKEND_READINESS_ROUTES,
} from './backend-readiness-manifest.mjs';

export const PROBE_TIMEOUT_MS = 5_000;

function isJsonValue(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  return value !== null && typeof value === 'object'
    && Object.getPrototypeOf(value) === Object.prototype
    && Object.values(value).every(isJsonValue);
}

export function validateBackendReadinessRoutes(routes) {
  if (!Array.isArray(routes) || routes.length === 0) {
    throw new Error('Backend readiness manifest must contain at least one route.');
  }
  for (const route of routes) {
    if (!route || typeof route.method !== 'string' || typeof route.path !== 'string'
      || !['GET', 'POST', 'DELETE', 'PUT', 'PATCH', 'HEAD', 'OPTIONS'].includes(route.method)
      || !/^\/api\/[A-Za-z0-9/_-]+$/.test(route.path)
      || !Number.isSafeInteger(route.pr) || route.pr <= 0
      || !route.expect || !Number.isInteger(route.expect.status)
      || route.expect.status < 100 || route.expect.status > 599
      || !route.expect.body || Array.isArray(route.expect.body)
      || typeof route.expect.body !== 'object' || Object.keys(route.expect.body).length === 0
      || !isJsonValue(route.expect.body)) {
      throw new Error('Backend readiness manifest contains an invalid route.');
    }
  }
  return routes;
}

async function probeRoute(route, {
  fetchImpl,
  origin,
  timeoutMs,
}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const target = new URL(route.path, origin).toString();

  try {
    const response = await fetchImpl(target, {
      method: route.method,
      headers: { accept: 'application/json' },
      credentials: 'omit',
      redirect: 'manual',
      signal: controller.signal,
    });

    if (response.status >= 300 && response.status < 400) {
      return `BACKEND_READINESS_FAILED ${route.method} ${route.path} (PR #${route.pr}): redirect/3xx response received (HTTP ${response.status}); redirects are not followed`;
    }
    if (route.path === '/api/v2/drive/oauth/health' && response.status === 503) {
      return `BACKEND_READINESS_FAILED ${route.method} ${route.path} (PR #${route.pr}): expected ${route.expect.status}, received 503; Drive OAuth is not ready (secrets missing/invalid or Firestore unavailable). Check fly secrets list -a musicforge and docs/drive-server-oauth.md, deploy the backend, then re-run.`;
    }
    if (response.status !== route.expect.status) {
      return `BACKEND_READINESS_FAILED ${route.method} ${route.path} (PR #${route.pr}): expected ${route.expect.status}, received ${response.status}`;
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!/^application\/json(?:;|$)/i.test(contentType)) {
      return `BACKEND_READINESS_FAILED ${route.method} ${route.path} (PR #${route.pr}): expected a JSON response`;
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      return `BACKEND_READINESS_FAILED ${route.method} ${route.path} (PR #${route.pr}): response was not valid JSON`;
    }

    if (!isDeepStrictEqual(payload, route.expect.body)) {
      return `BACKEND_READINESS_FAILED ${route.method} ${route.path} (PR #${route.pr}): response body did not match the manifest expectation`;
    }

    return null;
  } catch {
    if (controller.signal.aborted) {
      return `BACKEND_READINESS_FAILED ${route.method} ${route.path} (PR #${route.pr}): timed out after ${timeoutMs}ms`;
    }
    return `BACKEND_READINESS_FAILED ${route.method} ${route.path} (PR #${route.pr}): network request failed`;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Returns true only when every route is present behind the production proxy
 * and returns its exact declared status and JSON body.
 */
export async function runBackendReadiness({
  fetchImpl = globalThis.fetch,
  origin = BACKEND_ORIGIN,
  timeoutMs = PROBE_TIMEOUT_MS,
  log = console.error,
  routes = BACKEND_READINESS_ROUTES,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Backend readiness requires a fetch implementation.');
  }
  const manifest = validateBackendReadinessRoutes(routes);

  const failures = await Promise.all(manifest.map(route => probeRoute(route, {
    fetchImpl,
    origin,
    timeoutMs,
  })));
  const errors = failures.filter(Boolean);

  if (errors.length) {
    for (const error of errors) log(error);
    log('BACKEND_READINESS_ACTION: Deploy the backend, then re-run the readiness check and frontend deployment. For a transient outage, restore backend health and re-run.');
    return false;
  }

  console.log(`Backend readiness passed: ${manifest.length} required routes returned the expected status and body.`);
  return true;
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  try {
    const ready = await runBackendReadiness();
    if (!ready) process.exitCode = 1;
  } catch {
    console.error('BACKEND_READINESS_FAILED: Invalid manifest or probe setup. Fix the manifest and re-run.');
    process.exitCode = 1;
  }
}
