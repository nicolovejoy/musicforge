/**
 * Backend routes that must be live before a frontend production deployment.
 *
 * Keep this list declarative: a backend-first frontend feature adds its
 * unauthenticated readiness probe here, rather than adding another gate.
 */
export const BACKEND_ORIGIN = 'https://www.musicforge.org';

const AUTH_FAILURE = Object.freeze({ status: 401, body: Object.freeze({ error: 'Authentication required' }) });

export const BACKEND_READINESS_ROUTES = Object.freeze([
  Object.freeze({ method: 'POST', path: '/api/v2/drive/oauth/start', pr: 506, expect: AUTH_FAILURE }),
  Object.freeze({ method: 'POST', path: '/api/v2/drive/oauth/token', pr: 506, expect: AUTH_FAILURE }),
  Object.freeze({ method: 'DELETE', path: '/api/v2/drive/oauth', pr: 506, expect: AUTH_FAILURE }),
  Object.freeze({ method: 'GET', path: '/api/v2/drive/oauth/health', pr: 517, expect: Object.freeze({ status: 200, body: Object.freeze({ ready: true }) }) }),
  Object.freeze({ method: 'POST', path: '/api/v2/dashboard/identities', pr: 519, expect: AUTH_FAILURE }),
  Object.freeze({ method: 'POST', path: '/api/v2/bands', pr: 602, expect: AUTH_FAILURE }),
  Object.freeze({ method: 'POST', path: '/api/v2/bands/readiness-probe/leave', pr: 602, expect: AUTH_FAILURE }),
  Object.freeze({ method: 'GET', path: '/api/v2/bands/readiness-probe/unshare-preview', pr: 612, expect: AUTH_FAILURE }),
]);
