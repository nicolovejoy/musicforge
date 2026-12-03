// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock Firebase to prevent initialization errors in test environment
vi.mock('../firebase', () => ({
  auth: { currentUser: null },
}));

vi.mock('@/utils/feedbackContext', () => ({
  recordTelemetryEvent: vi.fn(),
}));

import { recordTelemetryEvent } from '@/utils/feedbackContext';
import { sendTelemetry, getAnonId, setTelemetryTokenProvider } from './usageBeacon';

describe('usageBeacon', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    localStorage.clear();
    setTelemetryTokenProvider(null);
    vi.mocked(recordTelemetryEvent).mockClear();
  });

  it('does not POST when not a production build (dev/test/e2e all proxy to prod Fly)', () => {
    vi.stubEnv('PROD', false);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(() => sendTelemetry('app_open')).not.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('POSTs the event with keepalive and swallows network errors', async () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'));
    expect(() => sendTelemetry('song_open', { songTitle: 'All of Me' })).not.toThrow();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/v2/telemetry');
    expect(init?.method).toBe('POST');
    expect(init?.keepalive).toBe(true);
    const body = JSON.parse(String(init?.body));
    expect(body.event).toBe('song_open');
    expect(body.songTitle).toBe('All of Me');
  });

  it('never throws even when fetch itself throws synchronously', () => {
    vi.stubEnv('PROD', true);
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => { throw new Error('sync'); });
    expect(() => sendTelemetry('app_open')).not.toThrow();
  });

  it('getAnonId is stable across calls and stored in localStorage', () => {
    const a = getAnonId();
    const b = getAnonId();
    expect(a).toBeTruthy();
    expect(a).toBe(b);
    expect(localStorage.getItem('mf_anon_id')).toBe(a);
  });

  it('sends a bearer token without name fields or a client-claimed UID', async () => {
    vi.stubEnv('PROD', true);
    setTelemetryTokenProvider(async () => 'verified-token');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    sendTelemetry('song_open', { songTitle: 'All of Me', displayName: 'Nico', name: 'Nico', email: 'private', uid: 'forged' });
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const init = fetchSpy.mock.calls[0][1];
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer verified-token' });
    expect(JSON.parse(String(init?.body))).toEqual({
      event: 'song_open',
      songTitle: 'All of Me',
      anonId: expect.any(String),
      build: expect.any(String),
    });
  });

  it('drops a beacon when token acquisition fails', async () => {
    vi.stubEnv('PROD', true);
    setTelemetryTokenProvider(async () => { throw new Error('expired'); });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    sendTelemetry('app_open');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('drops an in-flight beacon on account change', async () => {
    vi.stubEnv('PROD', true);
    let resolveToken!: (token: string) => void;
    setTelemetryTokenProvider(() => new Promise(resolve => { resolveToken = resolve; }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    sendTelemetry('app_open');
    await Promise.resolve();
    setTelemetryTokenProvider(null);
    resolveToken('old-account-token');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fetchSpy).not.toHaveBeenCalled();
    sendTelemetry('app_open', { displayName: 'Old Name' });
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).not.toHaveProperty('displayName');
    expect(fetchSpy.mock.calls[0][1]?.headers).not.toHaveProperty('Authorization');
  });

  it('getAnonId returns null when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => { throw new Error('blocked'); }),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
      length: 0,
      key: vi.fn(),
    });
    expect(getAnonId()).toBeNull();
  });

  it('sends groove_lead with a groupId', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    sendTelemetry('groove_lead', { groupId: 'g1', songTitle: 'All of Me' });
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body.event).toBe('groove_lead');
    expect(body.groupId).toBe('g1');
    expect(body.songTitle).toBe('All of Me');
  });

  it('#547: stamps every beacon with the build id, even one the caller never mentions', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    sendTelemetry('app_open');
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(typeof body.build).toBe('string');
    expect(body.build.length).toBeGreaterThan(0);
    expect(body.build.length).toBeLessThanOrEqual(40);
  });

  it('sends groove_follow', () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    sendTelemetry('groove_follow', { groupId: 'g1' });
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body.event).toBe('groove_follow');
  });

  it('#391: feeds the ring buffer via recordTelemetryEvent, even when not PROD', () => {
    vi.stubEnv('PROD', false);
    sendTelemetry('song_open', { songTitle: 'All of Me' });
    expect(recordTelemetryEvent).toHaveBeenCalledWith('song_open', { songTitle: 'All of Me' });
  });

  it('#391: passes the raw fields argument, before anonId is merged in', () => {
    vi.stubEnv('PROD', true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    sendTelemetry('groove_lead', { groupId: 'g1' });
    expect(recordTelemetryEvent).toHaveBeenCalledWith('groove_lead', { groupId: 'g1' });
  });
});
