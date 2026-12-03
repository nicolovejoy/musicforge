import { describe, it, expect } from 'vitest';
import { buildSongViewRecord, songViewFromRendition } from './songViewRecord';
import type { ChartRendition } from '@/types/chartRendition';
import type { SongSummary } from '@/types/catalog';

const lilypondSong = {
  title: 'Blue Bossa',
  default_key: 'c',
  format: 'standard',
  song_id: '2026-06-01T22:16:31.034642Z',
} as SongSummary;

const barstockSong = {
  title: 'Sunny',
  default_key: 'C',
  format: 'barstock',
  song_id: 'sunny-1',
  chart_content: 'C | F | G |',
} as SongSummary;

const catalog = [lilypondSong, barstockSong];

describe('buildSongViewRecord', () => {
  it('writes the entry shape the browse reducer effect has always written', () => {
    const rendition: ChartRendition = {
      title: 'Blue Bossa',
      concertKey: 'ef',
      octaveOffset: -1,
      tempoBpm: 140,
      timeSignature: '3/4',
      lyricsLanguage: 'french',
      options: { useAlternateChords: true },
    };
    const { entry } = buildSongViewRecord(
      {
        songTitle: 'Blue Bossa',
        concertKey: 'ef',
        octaveOffset: -1,
        tempoBpm: 140,
        timeSignature: '3/4',
        chartRendition: rendition,
      },
      'trumpet',
      catalog,
    );
    expect(entry).toEqual({
      songTitle: 'Blue Bossa',
      songID: '2026-06-01T22:16:31.034642Z',
      concertKey: 'ef',
      instrumentId: 'trumpet',
      octaveOffset: -1,
      tempoBpm: 140,
      timeSignature: '3/4',
      chartRendition: rendition,
    });
  });

  it('keeps null tempo/time signature as null and songID null when the catalog has no row', () => {
    const rendition: ChartRendition = { title: 'My Composition', concertKey: 'c', octaveOffset: 0 };
    const { entry, beacon } = buildSongViewRecord(
      { songTitle: 'My Composition', concertKey: 'c', octaveOffset: 0, tempoBpm: null, timeSignature: null, chartRendition: rendition },
      'piano',
      catalog,
    );
    expect(entry.songID).toBeNull();
    expect(entry.tempoBpm).toBeNull();
    expect(entry.timeSignature).toBeNull();
    // Un-stamped song: the beacon carries no format.
    expect(beacon).toEqual({ songTitle: 'My Composition', concertKey: 'c', instrumentId: 'piano' });
  });

  it('beacon format is pdf for a LilyPond song and barstock for a chart', () => {
    const pdf = buildSongViewRecord(
      { songTitle: 'Blue Bossa', concertKey: 'c', octaveOffset: 0, chartRendition: { title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0 } },
      'alto-sax',
      catalog,
    );
    expect(pdf.beacon).toEqual({ songTitle: 'Blue Bossa', concertKey: 'c', instrumentId: 'alto-sax', format: 'pdf' });

    const chart = buildSongViewRecord(
      { songTitle: 'Sunny', concertKey: 'C', octaveOffset: 0, chartRendition: { title: 'Sunny', concertKey: 'C', octaveOffset: 0 } },
      'alto-sax',
      catalog,
    );
    expect(chart.beacon.format).toBe('barstock');
    expect(chart.entry.songID).toBe('sunny-1');
  });

  it('ignores extra keys on the view (a reducer effect carries its `type`)', () => {
    const effect = {
      type: 'ADD_HISTORY_ENTRY',
      songTitle: 'Blue Bossa',
      concertKey: 'c',
      octaveOffset: 0,
      chartRendition: { title: 'Blue Bossa', concertKey: 'c', octaveOffset: 0 },
    };
    const { entry } = buildSongViewRecord(effect, 'piano', catalog);
    expect('type' in entry).toBe(false);
  });
});

describe('songViewFromRendition', () => {
  it('lifts rendition fields, defaulting absent overrides to null', () => {
    const rendition: ChartRendition = { title: 'Sunny', concertKey: 'bf', octaveOffset: 1, options: { chords: 'alt' } };
    expect(songViewFromRendition(rendition)).toEqual({
      songTitle: 'Sunny',
      concertKey: 'bf',
      octaveOffset: 1,
      tempoBpm: null,
      timeSignature: null,
      chartRendition: rendition,
    });
  });

  it('carries tempo and time signature when the rendition has them', () => {
    const rendition: ChartRendition = { title: 'Sunny', concertKey: 'c', octaveOffset: 0, tempoBpm: 120, timeSignature: '4/4' };
    const view = songViewFromRendition(rendition);
    expect(view.tempoBpm).toBe(120);
    expect(view.timeSignature).toBe('4/4');
  });
});

// Final review I1: two versions of one song share a title. The view's own
// song id picks the row (songID first, title as the fallback).
describe('buildSongViewRecord with two versions of one title', () => {
  const hostedLeaves = { title: 'Autumn Leaves', default_key: 'g', format: 'standard', song_id: 'leaves-hosted' } as SongSummary;
  const ownLeaves = { title: 'Autumn Leaves', default_key: 'e', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1' } as SongSummary;
  const shelf = [hostedLeaves, ownLeaves];
  const rendition: ChartRendition = { title: 'Autumn Leaves', concertKey: 'e', octaveOffset: 0 };
  const view = { songTitle: 'Autumn Leaves', concertKey: 'e', octaveOffset: 0, chartRendition: rendition };

  it('records the drv: row the view names, not the hosted row first by title', () => {
    const { entry } = buildSongViewRecord({ ...view, songID: 'drv:f1' }, 'piano', shelf);
    expect(entry.songID).toBe('drv:f1');
  });

  it('falls back to the title when the view names no song id', () => {
    const { entry } = buildSongViewRecord(view, 'piano', shelf);
    expect(entry.songID).toBe('leaves-hosted');
  });

  it('falls back to the title when a hosted id is stale', () => {
    const { entry } = buildSongViewRecord({ ...view, songID: 'gone' }, 'piano', shelf);
    expect(entry.songID).toBe('leaves-hosted');
  });
});
