// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ChartOptionsSheet } from './ChartOptionsSheet';

const setPrintNoteNames = vi.fn();
const setMultiMeasureChords = vi.fn();
const setListenService = vi.fn();
const setBarstockWrittenPitch = vi.fn();
const setLowercaseMinorNumerals = vi.fn();
const setChartLayout = vi.fn();
const setHideLyricsPreference = vi.fn();
let chartLayout = 'spacious';
let hideLyricsPreference = false;
// #197: the written-pitch row shows only for a transposing instrument.
let instrument = 'piano';
let barstockWrittenPitch = true;
let lowercaseMinorNumerals = false;
let noProfile = false;
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: noProfile ? null : { instrument, displayName: 'Nico' },
    barstockWrittenPitch,
    setBarstockWrittenPitch,
    lowercaseMinorNumerals,
    setLowercaseMinorNumerals,
    printNoteNames: false,
    setPrintNoteNames,
    multiMeasureChords: false,
    setMultiMeasureChords,
    listenService: 'youtube',
    setListenService,
    chartLayout,
    setChartLayout,
    hideLyricsPreference,
    setHideLyricsPreference,
  }),
}));

afterEach(cleanup);

describe('ChartOptionsSheet', () => {
  beforeEach(() => {
    setPrintNoteNames.mockClear();
    setMultiMeasureChords.mockClear();
    setListenService.mockClear();
    setBarstockWrittenPitch.mockClear();
    setLowercaseMinorNumerals.mockClear();
    setChartLayout.mockClear();
    setHideLyricsPreference.mockClear();
    instrument = 'piano';
    barstockWrittenPitch = true;
    lowercaseMinorNumerals = false;
    chartLayout = 'spacious';
    hideLyricsPreference = false;
  });

  // #987: Layout and Hide lyrics as profile preferences, under Notation.
  describe('layout and hide lyrics rows (#987)', () => {
    it('has a Layout radiogroup with Spacious, Compact and Extra compact', () => {
      render(<ChartOptionsSheet onClose={() => {}} />);
      const group = screen.getByRole('radiogroup', { name: 'Layout' });
      expect(Array.from(group.querySelectorAll('[role="radio"]'), r => r.textContent))
        .toEqual(['Spacious', 'Compact', 'Extra compact']);
      expect(screen.getByRole('radio', { name: 'Spacious' }).getAttribute('aria-checked')).toBe('true');
    });

    it('checks the radio for the stored level', () => {
      chartLayout = 'extraCompact';
      render(<ChartOptionsSheet onClose={() => {}} />);
      expect(screen.getByRole('radio', { name: 'Extra compact' }).getAttribute('aria-checked')).toBe('true');
      expect(screen.getByRole('radio', { name: 'Spacious' }).getAttribute('aria-checked')).toBe('false');
    });

    it('clicking Compact calls setChartLayout("compact")', () => {
      render(<ChartOptionsSheet onClose={() => {}} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
      expect(setChartLayout).toHaveBeenCalledWith('compact');
    });

    it('clicking Spacious from Compact calls setChartLayout("spacious")', () => {
      chartLayout = 'compact';
      render(<ChartOptionsSheet onClose={() => {}} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Spacious' }));
      expect(setChartLayout).toHaveBeenCalledWith('spacious');
    });

    it('has a Hide lyrics switch that calls setHideLyricsPreference(true)', () => {
      render(<ChartOptionsSheet onClose={() => {}} />);
      const toggle = screen.getByRole('switch', { name: 'Hide lyrics' });
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      fireEvent.click(toggle);
      expect(setHideLyricsPreference).toHaveBeenCalledWith(true);
    });

    it('turns Hide lyrics back off', () => {
      hideLyricsPreference = true;
      render(<ChartOptionsSheet onClose={() => {}} />);
      const toggle = screen.getByRole('switch', { name: 'Hide lyrics' });
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(toggle);
      expect(setHideLyricsPreference).toHaveBeenCalledWith(false);
    });

    it('sits inside Notation, before Listen with, and the Layout group is not named like the per-song modal', () => {
      render(<ChartOptionsSheet onClose={() => {}} />);
      const layout = screen.getByRole('radiogroup', { name: 'Layout' });
      const listen = screen.getByRole('radiogroup', { name: 'Listen with' });
      expect(layout.compareDocumentPosition(listen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const chords = screen.getByRole('switch', { name: 'Show chord symbols only when the chord changes' });
      expect(chords.compareDocumentPosition(layout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.queryByRole('radiogroup', { name: 'Chart Options' })).toBeNull();
    });
  });

  // #197: BarStock chords in the player's written pitch. The row is for Bb
  // and Eb instruments only; a C instrument has nothing to switch.
  describe('written pitch row (#197)', () => {
    const ROW = 'Show chord charts in my instrument\'s key';

    it('shows for a Trumpet profile, on by default, with its sub-line', () => {
      instrument = 'trumpet';
      render(<ChartOptionsSheet onClose={() => {}} />);
      const toggle = screen.getByRole('switch', { name: ROW });
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect(screen.getByText(
        'Chord symbols on BarStock charts move to the written key for a B♭ or E♭ instrument. Setlists and bandmates keep the concert key.',
      )).toBeTruthy();
    });

    it('shows for an Alto Sax profile', () => {
      instrument = 'alto-sax';
      render(<ChartOptionsSheet onClose={() => {}} />);
      expect(screen.getByRole('switch', { name: ROW })).toBeTruthy();
    });

    it('is absent for a Piano profile', () => {
      render(<ChartOptionsSheet onClose={() => {}} />);
      expect(screen.queryByRole('switch', { name: ROW })).toBeNull();
      expect(screen.queryByText(ROW)).toBeNull();
    });

    it('sits after the chords-on-change switch, inside Notation', () => {
      instrument = 'trumpet';
      render(<ChartOptionsSheet onClose={() => {}} />);
      const switches = screen.getAllByRole('switch').map(s => s.getAttribute('aria-label'));
      expect(switches.indexOf(ROW)).toBe(
        switches.indexOf('Show chord symbols only when the chord changes') + 1,
      );
    });

    it('switching it off calls setBarstockWrittenPitch(false)', () => {
      instrument = 'trumpet';
      render(<ChartOptionsSheet onClose={() => {}} />);
      fireEvent.click(screen.getByRole('switch', { name: ROW }));
      expect(setBarstockWrittenPitch).toHaveBeenCalledWith(false);
    });

    it('switching it back on calls setBarstockWrittenPitch(true)', () => {
      instrument = 'trumpet';
      barstockWrittenPitch = false;
      render(<ChartOptionsSheet onClose={() => {}} />);
      const toggle = screen.getByRole('switch', { name: ROW });
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      fireEvent.click(toggle);
      expect(setBarstockWrittenPitch).toHaveBeenCalledWith(true);
    });
  });

  // Tom's T4: minor, diminished and half-diminished numerals in lower case, a
  // personal switch, off by default, shown for every instrument.
  describe('lowercase numerals row', () => {
    const ROW = 'Lowercase numerals for minor chords';

    it('shows for a Piano profile, off, with its sub-line', () => {
      render(<ChartOptionsSheet onClose={() => {}} />);
      const toggle = screen.getByRole('switch', { name: ROW });
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      expect(screen.getByText(
        'When a chart shows chords as numerals, minor and diminished chords read iim7 and viidim. Major chords stay uppercase.',
      )).toBeTruthy();
    });

    it('shows for a Trumpet profile too', () => {
      instrument = 'trumpet';
      render(<ChartOptionsSheet onClose={() => {}} />);
      expect(screen.getByRole('switch', { name: ROW })).toBeTruthy();
    });

    it('sits directly after the written-pitch row, inside Notation', () => {
      instrument = 'trumpet';
      render(<ChartOptionsSheet onClose={() => {}} />);
      const switches = screen.getAllByRole('switch').map(s => s.getAttribute('aria-label'));
      expect(switches.indexOf(ROW)).toBe(switches.indexOf('Show chord charts in my instrument\'s key') + 1);
    });

    it('turning it on calls setLowercaseMinorNumerals(true)', () => {
      render(<ChartOptionsSheet onClose={() => {}} />);
      fireEvent.click(screen.getByRole('switch', { name: ROW }));
      expect(setLowercaseMinorNumerals).toHaveBeenCalledWith(true);
    });

    it('turning it back off calls setLowercaseMinorNumerals(false)', () => {
      lowercaseMinorNumerals = true;
      render(<ChartOptionsSheet onClose={() => {}} />);
      const toggle = screen.getByRole('switch', { name: ROW });
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(toggle);
      expect(setLowercaseMinorNumerals).toHaveBeenCalledWith(false);
    });
  });

  it('is headed "Chart Viewing Options", leaving "Chart Options" to the per-song modal', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Chart Viewing Options' })).toBeTruthy();
    // PDFViewer.tsx:1105 owns the button named exactly "Chart Options" — the
    // per-song rendition modal — and six e2e specs select it by that name.
    // This sheet is the personal, always-on surface and must not collide.
    expect(screen.queryByRole('button', { name: 'Chart Options' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chart Viewing Options' })).toBeNull();
  });

  // The note is a claim about where these settings travel, so it is pinned
  // rather than left as loose copy: nothing in this sheet enters
  // ChartRendition, and a Groove Sync follower renders with its own.
  it('says the settings are account-only and off the setlist, in two sentences', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    const note = screen.getByText(
      'These options apply to you only. They don’t affect your bandmates, and they aren’t stored on setlists.',
    );
    expect(note).toBeTruthy();
    // #987: the Groove Sync exception sits under the Layout row, not here.
    expect(note.textContent).not.toContain('Groove Sync');
    expect(note.textContent).not.toContain('One exception');
  });

  it('puts the Groove Sync exception as a subline under the Layout row (#987)', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    const subline = screen.getByText(
      'While you share a chart with your band in Groove Sync, they get your Layout so pages turn together.',
    );
    const layout = screen.getByRole('radiogroup', { name: 'Layout' });
    const hideLyrics = screen.getByRole('switch', { name: 'Hide lyrics' });
    expect(layout.compareDocumentPosition(subline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(subline.compareDocumentPosition(hideLyrics) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(layout.getAttribute('aria-describedby')).toBe(subline.id);
    expect(subline.id).not.toBe('');
  });

  it('toggles print note names', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Print note names above the staff' }));
    expect(setPrintNoteNames).toHaveBeenCalledWith(true);
  });

  it('toggles chord symbols on change and explains its PDF scope', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    fireEvent.click(screen.getByRole('switch', {
      name: 'Show chord symbols only when the chord changes',
    }));
    expect(setMultiMeasureChords).toHaveBeenCalledWith(true);
    expect(screen.getByText(
      'Repeated chords are only printed once.',
    )).toBeTruthy();
  });

  it('has two groups, Notation and Listen with', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    expect(screen.getByText('Notation')).toBeTruthy();
    expect(screen.getByText('Listen with')).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Listen with' })).toBeTruthy();
  });

  it('has no clef-displacement switch and no toolbar-button switches', () => {
    instrument = 'trumpet';
    render(<ChartOptionsSheet onClose={() => {}} />);
    expect(screen.queryByRole('switch', { name: 'Keep low melodies inside the staff' })).toBeNull();
    expect(screen.queryByText('Keep low melodies inside the staff')).toBeNull();
    const names = screen.getAllByRole('switch').map(s => s.getAttribute('aria-label') ?? '');
    expect(names.filter(n => /in the chart toolbar/i.test(n))).toEqual([]);
    expect(screen.queryByText(/toolbar/i)).toBeNull();
  });

  it('picks a listen service', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Spotify' }));
    expect(setListenService).toHaveBeenCalledWith('spotify');
  });

  // #772: the BarStock print layout choice (#753) is gone; every print is
  // Modern minimal, so the sheet has no print layout row.
  it('has no Print layout row', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    expect(screen.queryByRole('group', { name: 'Print layout' })).toBeNull();
    expect(screen.queryByText('Print layout')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Modern minimal' })).toBeNull();
  });
});

// Appearance moved here from the Settings page. It is a device preference
// (utils/theme.ts, localStorage), so it sits under the account-only options,
// after the last of them, and never touches the profile.
describe('Appearance block', () => {
  beforeEach(() => {
    instrument = 'piano';
    noProfile = false;
    window.localStorage.removeItem('mf.appearance');
  });
  afterEach(() => {
    noProfile = false;
    window.localStorage.removeItem('mf.appearance');
  });

  it('renders last, after Listen with', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    const listen = screen.getByRole('radiogroup', { name: 'Listen with' });
    const appearance = screen.getByRole('radiogroup', { name: 'Appearance' });
    expect(Array.from(appearance.querySelectorAll('[role="radio"]'), r => r.textContent))
      .toEqual(['Paper', 'Studio', 'System']);
    expect(listen.compareDocumentPosition(appearance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const radiogroups = screen.getAllByRole('radiogroup');
    expect(radiogroups[radiogroups.length - 1]).toBe(appearance);
  });

  it('choosing Studio paints the shell and stores the device preference', () => {
    render(<ChartOptionsSheet onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Studio' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('mf.appearance')).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Studio' }).getAttribute('aria-checked')).toBe('true');
    // Appearance never goes through the profile setters.
    expect(setPrintNoteNames).not.toHaveBeenCalled();
    expect(setMultiMeasureChords).not.toHaveBeenCalled();
    expect(setListenService).not.toHaveBeenCalled();
    expect(setBarstockWrittenPitch).not.toHaveBeenCalled();
  });

  it('opens and works with no profile', () => {
    noProfile = true;
    render(<ChartOptionsSheet onClose={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Chart Viewing Options' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Studio' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('mf.appearance')).toBe('dark');
  });
});

it('outlines only the selected choice in Listen with', () => {
  render(<ChartOptionsSheet onClose={() => {}} />);
  for (const radio of screen.getAllByRole('radio')) {
    expect(radio.classList.contains('outline-accent-strong')).toBe(radio.getAttribute('aria-checked') === 'true');
  }
});
