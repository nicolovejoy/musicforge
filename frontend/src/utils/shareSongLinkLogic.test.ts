import { describe, it, expect, vi } from 'vitest';
import { HOLDING_KINDS } from '@/types/songFormat';
import {
  buildSongShareUrl,
  hasShareableAddress,
  shareLinkNotice,
  shareSongLink,
  type ShareLinkNavigator,
  type ShareableRendition,
} from './shareSongLinkLogic';
import { resolveRouteParams } from '@/routes/songRouteLogic';
import { viewerChromeLayout } from './viewerToolbarLogic';

const abort = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });
const DATA = { title: 'Lush Life', url: 'https://www.musicforge.org/song/lush-life?key=af' };

describe('hasShareableAddress: which charts get a link', () => {
  it('hosted LilyPond and hosted BarStock charts do', () => {
    expect(hasShareableAddress('hosted:lilypond')).toBe(true);
    expect(hasShareableAddress('hosted:barstock')).toBe(true);
  });

  it('an uploaded PDF never does, with or without a twin', () => {
    expect(hasShareableAddress('drive:pdf')).toBe(false);
    expect(hasShareableAddress('drive:pdf', true)).toBe(false);
  });

  it('a Drive-held BarStock chart does not', () => {
    expect(hasShareableAddress('drive:barstock')).toBe(false);
    expect(hasShareableAddress('drive:barstock', true)).toBe(false);
  });

  it('a Drive-held LilyPond chart does only when it won over a hosted twin', () => {
    expect(hasShareableAddress('drive:lilypond')).toBe(false);
    expect(hasShareableAddress('drive:lilypond', true)).toBe(true);
  });

  it('every kind is decided: only the two hosted kinds pass without a twin', () => {
    expect(HOLDING_KINDS.filter((k) => hasShareableAddress(k))).toEqual(['hosted:lilypond', 'hosted:barstock']);
  });
});

describe('buildSongShareUrl', () => {
  const origin = 'https://www.musicforge.org';

  const lily = (rendition: ShareableRendition, catalogDefaults?: { tempoBpm?: number | null; timeSignature?: string | null }) =>
    buildSongShareUrl({ origin, rendition, form: 'lilypond', catalogDefaults });
  const bar = (rendition: ShareableRendition, catalogDefaults?: { tempoBpm?: number | null; timeSignature?: string | null }) =>
    buildSongShareUrl({ origin, rendition, form: 'barstock', catalogDefaults });
  const LUSH = { title: 'Lush Life', concertKey: 'af', octaveOffset: 0 };

  it('from the chords view, ends with view=chords after the rendition fields', () => {
    expect(buildSongShareUrl({ origin, rendition: { ...LUSH, octaveOffset: 1 }, form: 'lilypond', view: 'chords' }))
      .toBe('https://www.musicforge.org/song/lush-life?key=af&octave=1&view=chords');
  });
  it('with no view, is unchanged', () => {
    expect(buildSongShareUrl({ origin, rendition: LUSH, form: 'lilypond' })).toBe('https://www.musicforge.org/song/lush-life?key=af');
  });

  it('is the slug on the current origin, with the concert key in API form', () => {
    expect(lily(LUSH)).toBe('https://www.musicforge.org/song/lush-life?key=af');
  });

  it('turns chart-form and Unicode keys into the API form the route reads', () => {
    expect(lily({ ...LUSH, concertKey: 'Ab' })).toBe('https://www.musicforge.org/song/lush-life?key=af');
    expect(lily({ ...LUSH, concertKey: 'E♭m' })).toBe('https://www.musicforge.org/song/lush-life?key=efm');
  });

  it('uses the origin it is given (preview host, localhost) and tolerates a trailing slash', () => {
    expect(buildSongShareUrl({ origin: 'https://preview.musicforge.org/', rendition: { title: 'Blue Bossa', concertKey: 'cm' }, form: 'lilypond' }))
      .toBe('https://preview.musicforge.org/song/blue-bossa?key=cm');
  });

  it('slugs the title the way the route does (apostrophes dropped, punctuation folded)', () => {
    expect(lily({ title: "I've Got Rhythm", concertKey: 'bf' })).toBe('https://www.musicforge.org/song/ive-got-rhythm?key=bf');
  });

  it('leaves the key off when none is known', () => {
    expect(lily({ title: 'Lush Life', concertKey: '' })).toBe('https://www.musicforge.org/song/lush-life');
    expect(lily({ title: 'Lush Life', concertKey: '  ' })).toBe('https://www.musicforge.org/song/lush-life');
  });

  it('is null when the title leaves no slug', () => {
    expect(lily({ title: '', concertKey: 'af' })).toBeNull();
    expect(lily({ title: '!!!', concertKey: 'af' })).toBeNull();
  });

  describe('every rendition field the route reads', () => {
    const all: ShareableRendition = {
      title: 'Lush Life', concertKey: 'ef', octaveOffset: -1, lyricsLanguage: 'es', tempoBpm: 132, timeSignature: '3/4',
    };

    it('a LilyPond chart carries key, octave, lyrics language, tempo and time signature, in the address bar\'s order', () => {
      expect(lily(all, { tempoBpm: 100, timeSignature: '4/4' }))
        .toBe('https://www.musicforge.org/song/lush-life?key=ef&octave=-1&lyrics=es&tempo=132&ts=3%2F4');
    });

    it('each field alone', () => {
      expect(lily({ ...LUSH, octaveOffset: 1 })).toBe('https://www.musicforge.org/song/lush-life?key=af&octave=1');
      expect(lily({ ...LUSH, lyricsLanguage: 'fr' })).toBe('https://www.musicforge.org/song/lush-life?key=af&lyrics=fr');
      expect(lily({ ...LUSH, tempoBpm: 90 })).toBe('https://www.musicforge.org/song/lush-life?key=af&tempo=90');
      expect(lily({ ...LUSH, timeSignature: '6/8' })).toBe('https://www.musicforge.org/song/lush-life?key=af&ts=6%2F8');
    });

    it('a field at its default or unset stays out: tempo and time signature equal to the catalog\'s, octave 0, no lyrics language', () => {
      expect(lily({ ...LUSH, tempoBpm: 100, timeSignature: '4/4' }, { tempoBpm: 100, timeSignature: '4/4' }))
        .toBe('https://www.musicforge.org/song/lush-life?key=af');
      expect(lily({ ...LUSH, lyricsLanguage: '' })).toBe('https://www.musicforge.org/song/lush-life?key=af');
    });

    it('a tempo that differs from the catalog\'s is carried, and so is one when the catalog tempo is unknown', () => {
      expect(lily({ ...LUSH, tempoBpm: 120 }, { tempoBpm: 100 })).toContain('tempo=120');
      expect(lily({ ...LUSH, tempoBpm: 120 }, { tempoBpm: null })).toContain('tempo=120');
    });

    it('a BarStock chart carries key, tempo and time signature only: the route applies no octave or lyrics language to it', () => {
      expect(bar(all, { tempoBpm: 100, timeSignature: '4/4' }))
        .toBe('https://www.musicforge.org/song/lush-life?key=ef&tempo=132&ts=3%2F4');
    });

    it('is the address bar\'s own serialiser: what the route reads back is what was written', () => {
      const url = new URL(lily(all, { tempoBpm: 100, timeSignature: '4/4' })!);
      expect(resolveRouteParams(url.searchParams, 'af')).toEqual({
        key: 'ef', octave: -1, lyricsLanguage: 'es', tempoBpm: 132, timeSignature: '3/4',
      });
    });
  });

  describe('nothing personal, nothing the route does not read', () => {
    it('chart options (chord sets, toggles, choices) never enter the link, even when the rendition holds them', () => {
      const withOptions = { ...LUSH, options: { chordSet: 'extended', hideLyrics: true } } as ShareableRendition;
      expect(lily(withOptions)).toBe('https://www.musicforge.org/song/lush-life?key=af');
      expect(bar(withOptions)).toBe('https://www.musicforge.org/song/lush-life?key=af');
    });

    it('clef, instrument, "Your view" settings and anything else on the object are never read', () => {
      const noisy = {
        ...LUSH, tempoBpm: 90,
        clef: 'bass', whatClef: 'bass', instrument: 'trumpet', chartLayout: 'compact', barlineStyle: 'dotted',
        textStep: 3, noteNames: true, chordNumerals: true, hideLyrics: true, displayKey: 'bf', writtenKey: 'bf',
      } as ShareableRendition;
      const url = new URL(lily(noisy)!);
      expect([...url.searchParams.keys()]).toEqual(['key', 'tempo']);
      expect(bar(noisy)).toBe('https://www.musicforge.org/song/lush-life?key=af&tempo=90');
      expect(url.hash).toBe('');
    });

    it('the only parameters a link can hold are the five the route reads', () => {
      const url = new URL(lily({ title: 'Lush Life', concertKey: 'ef', octaveOffset: 2, lyricsLanguage: 'es', tempoBpm: 70, timeSignature: '5/4' })!);
      expect([...url.searchParams.keys()]).toEqual(['key', 'octave', 'lyrics', 'tempo', 'ts']);
    });
  });
});

describe('shareSongLink: share sheet, clipboard, by hand', () => {
  it('uses the share sheet when the platform has one, with a title and the url only', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    const out = await shareSongLink({ share, clipboard: { writeText } }, DATA);
    expect(out).toEqual({ kind: 'shared' });
    expect(share).toHaveBeenCalledWith({ title: 'Lush Life', url: DATA.url });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('a dismissed share sheet is not an error and does not fall through to a copy', async () => {
    const share = vi.fn().mockRejectedValue(abort());
    const writeText = vi.fn();
    const out = await shareSongLink({ share, clipboard: { writeText } }, DATA);
    expect(out).toEqual({ kind: 'cancelled' });
    expect(writeText).not.toHaveBeenCalled();
    expect(shareLinkNotice(out)).toBeNull();
  });

  it('a share sheet that fails for another reason falls through to the clipboard', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('lapsed'), { name: 'NotAllowedError' }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    const out = await shareSongLink({ share, clipboard: { writeText } }, DATA);
    expect(out).toEqual({ kind: 'copied' });
    expect(writeText).toHaveBeenCalledWith(DATA.url);
  });

  it('no share sheet: copies, and says "Link copied"', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const out = await shareSongLink({ clipboard: { writeText } }, DATA);
    expect(out).toEqual({ kind: 'copied' });
    expect(writeText).toHaveBeenCalledWith(DATA.url);
    expect(shareLinkNotice(out)).toEqual({ text: 'Link copied', tone: 'ink' });
  });

  it('a canShare that says no skips the sheet and copies', async () => {
    const share = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const nav: ShareLinkNavigator = { share, canShare: () => false, clipboard: { writeText } };
    expect(await shareSongLink(nav, DATA)).toEqual({ kind: 'copied' });
    expect(share).not.toHaveBeenCalled();
  });

  it('a canShare that throws counts as no', async () => {
    const share = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const nav: ShareLinkNavigator = { share, canShare: () => { throw new Error('x'); }, clipboard: { writeText } };
    expect(await shareSongLink(nav, DATA)).toEqual({ kind: 'copied' });
  });

  it('a refused clipboard hands back the address to copy by hand', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    const out = await shareSongLink({ clipboard: { writeText } }, DATA);
    expect(out).toEqual({ kind: 'manual', url: DATA.url });
    expect(shareLinkNotice(out)).toBeNull();
  });

  it('no clipboard at all hands back the address too', async () => {
    expect(await shareSongLink({}, DATA)).toEqual({ kind: 'manual', url: DATA.url });
    expect(await shareSongLink({ clipboard: {} }, DATA)).toEqual({ kind: 'manual', url: DATA.url });
  });

  it('a failed share sheet and a refused clipboard still end in the manual address', async () => {
    const share = vi.fn().mockRejectedValue(new Error('boom'));
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    expect(await shareSongLink({ share, clipboard: { writeText } }, DATA)).toEqual({ kind: 'manual', url: DATA.url });
  });
});

describe('Share link in the viewer toolbar model', () => {
  it('the toolbar holds it in ⋯ only, at every width, with a key chip, when the chart has an address', () => {
    for (let w = 320; w <= 1440; w += 40) {
      const l = viewerChromeLayout({
        chartWidth: w,
        keyChip: true,
        inSetlist: false,
        present: { share: true, addToSetlist: true, listen: true, shareLink: true },
      });
      expect(l.inline.has('shareLink'), `width ${w}`).toBe(false);
      expect(l.overflow, `width ${w}`).toContain('shareLink');
    }
  });

  it('and with no key chip (an uploaded PDF), in and out of a setlist', () => {
    for (const inSetlist of [false, true]) {
      for (let w = 320; w <= 1440; w += 40) {
        const l = viewerChromeLayout({
          chartWidth: w,
          keyChip: false,
          inSetlist,
          present: { share: true, addToSetlist: true, listen: true, shareLink: true },
        });
        expect(l.inline.has('shareLink'), `width ${w}`).toBe(false);
        expect(l.overflow, `width ${w}`).toContain('shareLink');
      }
    }
  });

  it('it is not listed when the chart has no address (a Drive-held chart), with or without a key chip', () => {
    for (const keyChip of [false, true]) {
      const l = viewerChromeLayout({
        chartWidth: 1024,
        keyChip,
        inSetlist: false,
        present: { share: false, addToSetlist: true, listen: true, shareLink: false },
      });
      expect([...l.inline, ...l.overflow]).not.toContain('shareLink');
    }
  });
});
