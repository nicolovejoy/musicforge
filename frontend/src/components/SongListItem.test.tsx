// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SongListItem } from './SongListItem';
import type { Instrument, SongSummary } from '@/types/catalog';

// The kept-PDFs context reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    getPreferredKey: (_ref: unknown, defaultKey: string) => defaultKey,
  }),
}));

afterEach(cleanup);

const PIANO: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

const YOUNG_AT_HEART: SongSummary = {
  title: 'Young at Heart',
  composer: 'Johnny Richards',
  default_key: 'bf',
  format: 'standard',
  has_lyrics: true,
  song_id: '2026-06-01T22:17:00.552222Z',
  available_params: [],
} as SongSummary;

describe('SongListItem (#404 code review: opening moved to useSongViewer.openBrowseSong)', () => {
  it('a card tap calls onOpenSong with the song and no explicit key — the handler resolves the preferred key itself', () => {
    const onOpenSong = vi.fn();
    render(<SongListItem song={YOUNG_AT_HEART} instrument={PIANO} onOpenSong={onOpenSong} />);

    fireEvent.click(screen.getByText('Young at Heart'));

    expect(onOpenSong).toHaveBeenCalledWith(YOUNG_AT_HEART);
  });

  it('the standard-key chip calls onOpenSong with an explicit key override and does not also trigger the card tap', () => {
    const onOpenSong = vi.fn();
    render(<SongListItem song={YOUNG_AT_HEART} instrument={PIANO} onOpenSong={onOpenSong} />);

    fireEvent.click(screen.getByText('B♭ Major'));

    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong).toHaveBeenCalledWith(YOUNG_AT_HEART, 'bf');
  });
});

describe('SongListItem key text', () => {
  it('an uploaded PDF with no key shows no key text and no button but the card', () => {
    const pdf = { title: 'Scan', format: 'pdf-upload', pdf_file_id: 'f1', default_key: '', has_lyrics: false, song_id: 'drv:f1', available_params: [] } as SongSummary;
    render(<SongListItem song={pdf} instrument={PIANO} onOpenSong={vi.fn()} />);
    expect(screen.queryByText(/Major|Minor/)).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('an uploaded PDF shows the key on its page and what it is written for as plain text, for every reader', () => {
    // Stored concert F, written for B\u266d: the page says G (ruled 2026-12-05).
    const pdf = { title: 'Scan', format: 'pdf-upload', pdf_file_id: 'f1', default_key: 'f', written_for: 'Bb', has_lyrics: false, song_id: 'drv:f1', available_params: [] } as SongSummary;
    const trumpet: Instrument = { id: 'trumpet', label: 'Trumpet', transposition: 'Bb', clef: 'treble' };
    const { unmount } = render(<SongListItem song={pdf} instrument={PIANO} onOpenSong={vi.fn()} />);
    expect(screen.getByText('G Major \u00b7 B\u266d part')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    unmount();
    render(<SongListItem song={pdf} instrument={trumpet} onOpenSong={vi.fn()} />);
    expect(screen.getByText('G Major \u00b7 B\u266d part')).toBeTruthy();
  });

  it('a hosted row with key c still shows a C Major button that opens in c', () => {
    const onOpenSong = vi.fn();
    const hosted = { title: 'Blue', format: 'standard', default_key: 'c', has_lyrics: false, song_id: 's1', available_params: [] } as SongSummary;
    render(<SongListItem song={hosted} instrument={PIANO} onOpenSong={onOpenSong} />);
    fireEvent.click(screen.getByRole('button', { name: 'C Major' }));
    expect(onOpenSong).toHaveBeenCalledWith(hosted, 'c');
  });
});
