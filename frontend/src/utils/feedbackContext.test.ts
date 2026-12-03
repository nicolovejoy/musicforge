// frontend/src/utils/feedbackContext.test.ts
// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  recordTelemetryEvent,
  getRecentFeedbackContext,
  formatFeedbackContext,
  clearFeedbackContext,
} from './feedbackContext';

describe('feedbackContext (#391)', () => {
  beforeEach(() => {
    clearFeedbackContext();
  });

  it('records events with exactly name/timestamp/route/fields', () => {
    window.history.pushState({}, '', '/browse');
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    recordTelemetryEvent('song_open', { songTitle: 'Autumn Leaves', key: 'f' });
    const events = getRecentFeedbackContext();
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      name: 'song_open',
      timestamp: 1_700_000_000_000,
      route: '/browse',
      fields: { songTitle: 'Autumn Leaves', key: 'f' },
    });
    expect(Object.keys(events[0]).sort()).toEqual(['fields', 'name', 'route', 'timestamp']);
  });

  it('evicts the oldest event once more than 20 are recorded (FIFO)', () => {
    for (let i = 0; i < 25; i++) {
      recordTelemetryEvent(`event_${i}`, {});
    }
    const events = getRecentFeedbackContext();
    expect(events).toHaveLength(20);
    expect(events[0].name).toBe('event_5');
    expect(events[19].name).toBe('event_24');
  });

  it('never throws when a fields property getter throws (hostile input)', () => {
    const hostile: Record<string, string> = {};
    Object.defineProperty(hostile, 'boom', {
      get() {
        throw new Error('nope');
      },
      enumerable: true,
    });
    expect(() => recordTelemetryEvent('x', hostile)).not.toThrow();
    // the event is dropped, not stored half-broken
    expect(getRecentFeedbackContext().some((e) => e.name === 'x')).toBe(false);
  });

  it('never throws even if reading the current route fails', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'location');
    Object.defineProperty(window, 'location', {
      get() {
        throw new Error('nope');
      },
      configurable: true,
    });
    expect(() => recordTelemetryEvent('x', {})).not.toThrow();
    if (original) Object.defineProperty(window, 'location', original);
  });

  it('formatFeedbackContext renders one line per event with time, route, name, fields', () => {
    recordTelemetryEvent('pdf_load_ok', { source: 'tap', cached: 'true', ms: '642' });
    const line = formatFeedbackContext(getRecentFeedbackContext());
    expect(line).toContain('pdf_load_ok');
    expect(line).toContain('source=tap');
    expect(line).toContain('cached=true');
    expect(line).toContain('ms=642');
  });

  it('formatFeedbackContext joins multiple events with newlines, oldest first', () => {
    // songTitle, not the bare "title" this test used before the #391
    // allowlist landed — "title" isn't a key any real call site sends and
    // isn't allowlisted, so it would now be (correctly) dropped.
    recordTelemetryEvent('song_open', { songTitle: 'A' });
    recordTelemetryEvent('song_open', { songTitle: 'B' });
    const lines = formatFeedbackContext(getRecentFeedbackContext()).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('songTitle=A');
    expect(lines[1]).toContain('songTitle=B');
  });

  it('formatFeedbackContext of an empty buffer is an empty string', () => {
    expect(formatFeedbackContext(getRecentFeedbackContext())).toBe('');
  });

  it('drops identity fields (leaderId, bandCode, groupId) from the buffer — neither key nor value survives', () => {
    recordTelemetryEvent('groove_lead', {
      groupId: 'swing-band',
      songTitle: 'Autumn Leaves',
      leaderId: 'uid-nico-secret',
    });
    recordTelemetryEvent('band_join', { bandCode: 'BAND1234' });
    const digest = formatFeedbackContext(getRecentFeedbackContext());
    expect(digest).not.toContain('leaderId');
    expect(digest).not.toContain('uid-nico-secret');
    expect(digest).not.toContain('groupId');
    expect(digest).not.toContain('swing-band');
    expect(digest).not.toContain('bandCode');
    expect(digest).not.toContain('BAND1234');
    // the allowlisted field on the same event still comes through
    expect(digest).toContain('songTitle=Autumn Leaves');
  });
});
