// Dependency-free API base URL. Split out of api.ts (telemetry, task 3,
// 2026-08-29) because a module that must stay Firebase-free — usageBeacon.ts,
// and through it any Firebase-free page's early-return carve-out in App.tsx
// — cannot import API_BASE from api.ts: api.ts pulls in ../firebase, which
// would drag Firebase into that bundle graph. Both api.ts and usageBeacon.ts
// import the constant from here instead.

// Web uses relative URLs (Vite proxy in dev, same origin in prod)
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';
export const API_BASE = `${BACKEND_URL}/api`;
