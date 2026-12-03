import { describe, expect, it } from 'vitest';
import {
  COPY_WINDOWS,
  DEFAULT_COPY_WINDOW,
  ERRORS_COPY,
  copyWindowMs,
  errorsInWindow,
  formatErrorsForCopy,
  pacificStamp,
} from './errorsCopyLogic';
import type { ClientErrorDoc } from './usageDashboardLogic';

const at = (iso: string) => new Date(iso);
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605 Safari/605';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit Safari';

const err = (over: Partial<ClientErrorDoc>): ClientErrorDoc => ({
  id: 'e',
  message: 'Boom',
  platform: 'web',
  receivedAt: at('2026-10-19T15:56:00Z'),
  ...over,
});

const NOW = at('2026-10-19T16:00:00Z').getTime();
const HOUR = 60 * 60 * 1000;

describe('copy windows (#793)', () => {
  it('offers 1h, 12h, 24h and 7d, defaulting to 12h', () => {
    expect(COPY_WINDOWS.map((w) => w.key)).toEqual(['1h', '12h', '24h', '7d']);
    expect(DEFAULT_COPY_WINDOW).toBe('12h');
    expect(copyWindowMs('1h')).toBe(HOUR);
    expect(copyWindowMs('7d')).toBe(7 * 24 * HOUR);
  });
});

describe('errorsInWindow', () => {
  it('keeps rows received inside the window, newest first', () => {
    const rows = [
      err({ id: 'old', receivedAt: new Date(NOW - 2 * HOUR) }),
      err({ id: 'a', receivedAt: new Date(NOW - 30 * 60 * 1000) }),
      err({ id: 'edge', receivedAt: new Date(NOW - HOUR) }),
      err({ id: 'b', receivedAt: new Date(NOW - 5 * 60 * 1000) }),
    ];
    expect(errorsInWindow(rows, NOW, HOUR).map((e) => e.id)).toEqual(['b', 'a', 'edge']);
  });

  it('is empty when nothing falls in the window', () => {
    expect(errorsInWindow([err({ receivedAt: new Date(NOW - 2 * HOUR) })], NOW, HOUR)).toEqual([]);
  });
});

describe('pacificStamp', () => {
  it('formats in America/Los_Angeles, not UTC', () => {
    // 03:30 UTC on the 20th is 20:30 the evening before in Pacific (PDT).
    expect(pacificStamp(at('2026-10-20T03:30:05Z'))).toBe('2026-10-19 20:30:05 PDT');
  });

  it('shows standard time in winter', () => {
    expect(pacificStamp(at('2026-12-01T20:00:00Z'))).toBe('2026-12-01 12:00:00 PST');
  });
});

describe('formatErrorsForCopy', () => {
  it('writes one tab-separated line per error: time, message, who, platform, route, count', () => {
    const rows = [
      err({ id: '1', message: 'Print failed', source: 'print', uid: 'u-nico', userAgent: IPAD_UA, url: 'https://www.musicforge.org/song/monday?x=1', receivedAt: at('2026-10-19T15:56:00Z') }),
      err({ id: '2', message: 'Print failed', source: 'print', uid: 'u-nico', userAgent: IPAD_UA, url: 'https://www.musicforge.org/song/monday', receivedAt: at('2026-10-19T15:50:00Z') }),
      err({ id: '3', message: 'Other', uid: 'u-stranger', userAgent: MAC_UA, receivedAt: at('2026-10-19T15:58:00Z') }),
    ];
    const { text, count } = formatErrorsForCopy(rows, { 'u-nico': 'Nico' }, NOW, HOUR);
    expect(count).toBe(3);
    expect(text.split('\n')).toEqual([
      '2026-10-19 08:58:00 PDT\tOther\tu-stranger\tWeb / Mac\t\t1',
      '2026-10-19 08:56:00 PDT\tPrint failed\tNico\tWeb / iPad\t/song/monday\t2',
      '2026-10-19 08:50:00 PDT\tPrint failed\tNico\tWeb / iPad\t/song/monday\t2',
    ]);
  });

  it('counts by message + source within the window only', () => {
    const rows = [
      err({ id: '1', source: 'a' }),
      err({ id: '2', source: 'b' }),
      err({ id: '3', source: 'a', receivedAt: new Date(NOW - 3 * HOUR) }),
    ];
    const lines = formatErrorsForCopy(rows, {}, NOW, HOUR).text.split('\n');
    expect(lines.map((l) => l.split('\t')[5])).toEqual(['1', '1']);
  });

  it('keeps each error on one line: tabs and newlines in a message become spaces', () => {
    const { text } = formatErrorsForCopy([err({ message: 'line one\nline\ttwo' })], {}, NOW, HOUR);
    expect(text.split('\n')).toHaveLength(1);
    expect(text.split('\t')[1]).toBe('line one line two');
  });

  it('labels an unverified uid and an anonymous reporter', () => {
    const rows = [
      err({ id: '1', claimedUid: 'c-1', receivedAt: new Date(NOW - 1000) }),
      err({ id: '2', receivedAt: new Date(NOW - 2000) }),
    ];
    const lines = formatErrorsForCopy(rows, {}, NOW, HOUR).text.split('\n');
    expect(lines.map((l) => l.split('\t')[2])).toEqual(['c-1 (unverified)', 'anonymous']);
  });

  it('is empty text and zero count for an empty window', () => {
    expect(formatErrorsForCopy([err({ receivedAt: new Date(NOW - 2 * HOUR) })], {}, NOW, HOUR)).toEqual({ text: '', count: 0 });
  });
});

describe('ERRORS_COPY', () => {
  it('says how many were copied, singular and plural, and when the fetch hit its cap', () => {
    expect(ERRORS_COPY.copied(1, false)).toBe('Copied 1 error');
    expect(ERRORS_COPY.copied(3, false)).toBe('Copied 3 errors');
    expect(ERRORS_COPY.copied(5000, true)).toBe('Copied 5000 errors (the newest; the window holds more)');
  });
});
