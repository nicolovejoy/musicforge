// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChartOptionsModal } from './ChartOptionsModal';
import { setPersonalRenderParams } from '@/services/api';
import type { AvailableOptions, ChartOptionsRegistry, Instrument, WrapperPreset } from '@/types/catalog';
import type { ChartRendition } from '@/types/chartRendition';
import type { BarlineStyle } from '@/lib/songbookBarlines';
import { MIN_BPM, MAX_BPM, DEFAULT_BPM } from './metronomeReducer';

const mockProfile = vi.hoisted(() => ({
  printNoteNames: false,
  setPrintNoteNames: vi.fn(async () => {}),
  multiMeasureChords: false,
  setMultiMeasureChords: vi.fn(async () => {}),
  chartLayout: 'spacious' as 'spacious' | 'compact' | 'extraCompact',
  setChartLayout: vi.fn(async () => {}),
  hideLyricsPreference: false,
  setHideLyricsPreference: vi.fn(async () => {}),
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    getPreferredKey: (_song: string, defaultKey: string) => defaultKey,
    ...mockProfile,
  }),
}));

vi.mock('@/services/api', () => ({
  setPersonalRenderParams: vi.fn(),
}));

const PIANO: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };
const TRUMPET: Instrument = { id: 'trumpet', label: 'Trumpet', transposition: 'Bb', clef: 'treble' };

const REGISTRY: ChartOptionsRegistry = {
  options: [
    { name: 'hideLyrics', category: 'language', type: 'toggle', description: 'Hide lyrics' },
    { name: 'noIntro', category: 'structure', type: 'toggle', description: 'Skip the intro' },
    { name: 'alternateChords', category: 'chords', type: 'choice', description: 'Chord voicings' },
    { name: 'singerGender', category: 'gender', type: 'choice', description: 'Singer voice' },
  ],
  choices: [
    { option: 'alternateChords', name: 'halleonard', description: 'Hal Leonard' },
    { option: 'alternateChords', name: 'billevans', description: 'Bill Evans' },
    { option: 'singerGender', name: 'male', description: 'Male' },
    { option: 'singerGender', name: 'female', description: 'Female' },
  ],
};

const OPTIONS: AvailableOptions = {
  toggles: ['hideLyrics', 'noIntro'],
  choices: {
    alternateChords: ['halleonard', 'billevans'],
    singerGender: ['male', 'female'],
  },
};

function renderModal(props: Partial<React.ComponentProps<typeof ChartOptionsModal>> = {}) {
  const onClose = vi.fn();
  const onUpdateRendition = vi.fn<(patch: Partial<ChartRendition>) => Promise<void>>().mockResolvedValue(undefined);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const result = render(
    <QueryClientProvider client={queryClient}>
      <ChartOptionsModal
        songTitle="Spring Is Here"
        defaultConcertKey="c"
        instrument={PIANO}
        availableOptions={OPTIONS}
        registryOverride={REGISTRY}
        onClose={onClose}
        onUpdateRendition={onUpdateRendition}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { ...result, onClose, onUpdateRendition };
}

/** The most recent rendition patch dispatched by any control. */
function lastPatch(onUpdateRendition: ReturnType<typeof vi.fn>): Partial<ChartRendition> {
  const calls = onUpdateRendition.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][0] as Partial<ChartRendition>;
}

/** The Hide radio of the Lyrics row (exact name, so "My default (Hide)" does not match). */
const hideRadio = () => screen.getByRole('radio', { name: 'Hide' });

describe('ChartOptionsModal', () => {
  afterEach(() => {
    cleanup();
    mockProfile.printNoteNames = false;
    mockProfile.multiMeasureChords = false;
    mockProfile.chartLayout = 'spacious';
    mockProfile.hideLyricsPreference = false;
    vi.mocked(setPersonalRenderParams).mockClear();
  });

  it('outlines selected choices and moves the outline when another option is picked', async () => {
    renderModal({ availableOptions: {
      ...OPTIONS, choices: { ...OPTIONS.choices, lyricsLanguage: ['English', 'French'] },
    } });
    for (const [selected, unselected] of [['Hal Leonard', 'Bill Evans'], ['Male', 'Female'], ['English', 'French']]) {
      const first = screen.getByRole('button', { name: selected });
      const second = screen.getByRole('button', { name: unselected });
      expect(first.classList.contains('outline-accent-strong')).toBe(true);
      expect(second.classList.contains('outline-accent-strong')).toBe(false);
      fireEvent.click(second);
      await waitFor(() => expect(second.classList.contains('outline-accent-strong')).toBe(true));
      expect(first.classList.contains('outline-accent-strong')).toBe(false);
    }
  });

  it('outlines selected toggles without an ember-filled switch track', async () => {
    mockProfile.printNoteNames = true;
    renderModal({ initialEnabledToggles: new Set(['hideLyrics', 'noIntro']) });
    for (const name of ['Skip the intro', 'Note names']) {
      const button = screen.getByRole('button', { name });
      expect(button.classList.contains('outline-accent-strong')).toBe(true);
      expect(button.querySelector('.bg-accent-strong')).toBeNull();
      expect(button.querySelector('.bg-ground')).not.toBeNull();
      fireEvent.click(button);
      await waitFor(() => expect(button.classList.contains('outline-accent-strong')).toBe(false));
    }
  });

  it('#622 follow-up: every choice/toggle button carries aria-pressed', () => {
    mockProfile.printNoteNames = true;
    renderModal({
      initialEnabledToggles: new Set(['hideLyrics']),
      presets: [
        { key: 'bb', octave: 0, subtitle: 'Bb Combo' },
      ],
    });
    const names = [
      // Choice-group buttons (alternateChords, singerGender)
      'Hal Leonard', 'Bill Evans', 'Male', 'Female',
      // Universal toggle rendered as its own choice button
      'Note names',
      // Per-song toggles (segmented control)
      'Skip the intro',
      // Preset chip
      'Bb Combo',
    ];
    for (const name of names) {
      const button = screen.getByRole('button', { name: new RegExp(name) });
      expect(button.hasAttribute('aria-pressed')).toBe(true);
    }
    // Selected state reflects true/false, not just presence.
    expect(screen.getByRole('button', { name: 'Note names' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Skip the intro' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('#531: toggling note names on and off preserves multiMeasureChords in the render-param holder', async () => {
    mockProfile.printNoteNames = true;
    mockProfile.multiMeasureChords = true;
    renderModal();

    fireEvent.click(screen.getByText('Note names'));
    await waitFor(() => expect(setPersonalRenderParams).toHaveBeenCalled());
    expect(vi.mocked(setPersonalRenderParams).mock.calls.at(-1)?.[0]).toMatchObject({
      multiMeasureChords: true,
    });

    fireEvent.click(screen.getByText('Note names'));
    await waitFor(() => expect(setPersonalRenderParams).toHaveBeenCalledTimes(2));
    expect(vi.mocked(setPersonalRenderParams).mock.calls.at(-1)?.[0]).toMatchObject({
      multiMeasureChords: true,
    });
  });

  it('#987: toggling note names keeps the layout and hide-lyrics preferences in the render-param holder', async () => {
    mockProfile.printNoteNames = true;
    mockProfile.chartLayout = 'compact';
    mockProfile.hideLyricsPreference = true;
    renderModal();

    fireEvent.click(screen.getByText('Note names'));
    await waitFor(() => expect(setPersonalRenderParams).toHaveBeenCalled());
    expect(vi.mocked(setPersonalRenderParams).mock.calls.at(-1)?.[0]).toEqual({
      noManualBreaks: true,
      noManualPageBreaks: true,
      hideLyrics: true,
    });
  });

  it('renders the song title as the headline with a Chart Options subtitle (iOS parity)', () => {
    renderModal();
    expect(screen.getByText('Spring Is Here')).toBeTruthy();
    expect(screen.getByText('Chart Options')).toBeTruthy();
    // The confirm button is gone — one-click Chart Options has no submit.
    expect(screen.queryByText('Update chart')).toBeNull();
  });

  it('renders one toggle per availableOptions.toggles, all default off', () => {
    renderModal();
    expect(screen.getByRole('radiogroup', { name: 'Lyrics' })).toBeTruthy();
    expect(screen.getByText('Skip the intro')).toBeTruthy();
  });

  it('keeps the personal chord-symbol preference out of per-song Chart Options', () => {
    renderModal();
    expect(screen.queryByText('Show chord symbols only when the chord changes')).toBeNull();
  });

  it('keeps the personal clef-displacement preference out of per-song Chart Options (#532)', () => {
    renderModal();
    expect(screen.queryByText('Keep low melodies inside the staff')).toBeNull();
  });

  it('renders one choice group per availableOptions.choices with first value selected', () => {
    renderModal();
    expect(screen.getByText('Chord voicings')).toBeTruthy();
    expect(screen.getByText('Hal Leonard')).toBeTruthy();
    expect(screen.getByText('Bill Evans')).toBeTruthy();
    expect(screen.getByText('Singer voice')).toBeTruthy();
  });

  it('#191: shows the full chord-set name, never a bare abbreviation code', () => {
    renderModal({
      registryOverride: {
        options: REGISTRY.options,
        choices: [
          ...REGISTRY.choices,
          { option: 'alternateChords', name: 'hlrb', description: 'Hal Leonard Real Book Chords' },
        ],
      },
      availableOptions: {
        toggles: OPTIONS.toggles,
        choices: { alternateChords: ['hlrb', 'billevans'] },
      },
    });
    expect(screen.getByText('Hal Leonard Real Book Chords')).toBeTruthy();
    expect(screen.queryByText('hlrb')).toBeNull();
    expect(screen.queryByText('HLRB')).toBeNull();
  });

  it('uses the currently open arrangement key instead of a stored/default preference', async () => {
    // A catalog C song whose global preference is also C can still be open
    // from a setlist item saved in G. The standard marker remains C while G
    // is selected, and a non-key edit must keep that setlist arrangement.
    const { onUpdateRendition } = renderModal({ currentConcertKey: 'g' });

    expect(screen.getByText('G').closest('button')?.className).toContain('outline-accent-strong');
    expect(screen.getByText('C').closest('button')?.className).toContain('bg-yellow-500/20');

    fireEvent.click(hideRadio());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).concertKey).toBe('g');
  });

  it('does not update an arrangement when Chart Options is opened and closed without an edit', () => {
    const { onUpdateRendition, onClose } = renderModal({ currentConcertKey: 'g' });

    fireEvent.click(screen.getByLabelText('Close'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('emits an explicit key change from the currently open arrangement', async () => {
    const { onUpdateRendition, onClose } = renderModal({ currentConcertKey: 'g' });

    fireEvent.click(screen.getByText('C'));

    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).concertKey).toBe('c');
  });

  it('normalizes an enharmonic minor arrangement and keeps written-key semantics for a transposing instrument', async () => {
    // The incoming viewer key is API-valid D♯ minor; this C-minor edition's
    // piano grid deliberately uses the E♭ spelling. Its selected concert
    // pitch and the trumpet's written pitch must both retain the minor mode.
    const { onUpdateRendition } = renderModal({
      defaultConcertKey: 'cm',
      currentConcertKey: 'dsm',
      instrument: TRUMPET,
    });

    expect(screen.getByText('E♭m').closest('button')?.className).toContain('outline-accent-strong');
    expect(screen.getByText('Cm').closest('button')?.className).toContain('bg-yellow-500/20');
    expect(screen.getByText('Written key: Fm (Concert E♭m)')).toBeTruthy();

    fireEvent.click(hideRadio());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).concertKey).toBe('efm');
  });

  describe('one-click key change', () => {
    it('tapping a key applies immediately and closes the modal', async () => {
      const { onUpdateRendition, onClose } = renderModal();
      fireEvent.click(screen.getByText('G'));

      expect(onClose).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      const patch = lastPatch(onUpdateRendition);
      expect(patch.concertKey).toBe('g');
      // Default choices ride along on every apply.
      expect(patch.options).toEqual({
        alternateChords: 'halleonard',
        singerGender: 'male',
      });
    });

    it('tapping the current key still applies and closes (iOS parity)', async () => {
      const { onUpdateRendition, onClose } = renderModal();
      fireEvent.click(screen.getByText('C'));
      expect(onClose).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      expect(lastPatch(onUpdateRendition).concertKey).toBe('c');
    });

    // #302 regression pair: the browser complaint was "key tap re-renders but
    // the modal stays open", suspected swallowed by the isGenerating guard.
    // These pin that the close happens SYNCHRONOUSLY on the tap and is
    // independent of the render's lifetime — including the two in-flight
    // shapes no other test exercised: the key tap's OWN render still pending,
    // and a PREVIOUS control's render still pending (coalescing-runner busy).
    it('#302: closes synchronously even though the key tap\'s own render never settles', async () => {
      const onUpdateRendition = vi
        .fn<(patch: Partial<ChartRendition>) => Promise<void>>()
        .mockImplementation(() => new Promise<void>(() => {}));
      const { onClose } = renderModal({ onUpdateRendition });
      fireEvent.click(screen.getByText('G'));
      // Close must have fired in the same tick as the tap — before (and
      // regardless of whether) the generation ever resolves.
      expect(onClose).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      expect(lastPatch(onUpdateRendition).concertKey).toBe('g');
    });

    it('#302: closes when tapped while a PREVIOUS apply is still in flight', async () => {
      // First apply (a toggle) never resolves — the modal sits in its
      // "Updating..." state with the coalescing runner busy. A key tap in
      // that state must still close immediately; the key's form state rides
      // the coalescing queue behind the scenes.
      let resolveFirst!: () => void;
      const onUpdateRendition = vi
        .fn<(patch: Partial<ChartRendition>) => Promise<void>>()
        .mockImplementationOnce(
          () => new Promise<void>((resolve) => { resolveFirst = resolve; }),
        )
        .mockResolvedValue(undefined);
      const { onClose } = renderModal({ onUpdateRendition });

      fireEvent.click(hideRadio());
      await waitFor(() => expect(screen.getByText('Updating...')).toBeTruthy());
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(screen.getByText('G'));
      expect(onClose).toHaveBeenCalledTimes(1);

      // The queued key change still lands once the first render settles.
      resolveFirst();
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
      expect(lastPatch(onUpdateRendition).concertKey).toBe('g');
    });
  });

  it('toggling a toggle applies immediately and keeps the modal open', async () => {
    const { onUpdateRendition, onClose } = renderModal();
    fireEvent.click(hideRadio());

    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).options).toMatchObject({ hideLyrics: true });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('toggling off again applies the removal', async () => {
    const { onUpdateRendition } = renderModal({ initialEnabledToggles: new Set(['noIntro']) });
    fireEvent.click(screen.getByText('Skip the intro'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).options).not.toHaveProperty('noIntro');
  });

  it('an explicit off from hydration rides every later patch as false, and turning that toggle on wins (#987)', async () => {
    const { onUpdateRendition } = renderModal({ initialExplicitOff: new Set(['hideLyrics']) });
    fireEvent.click(screen.getByText('Skip the intro'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition).options).toMatchObject({ noIntro: true, hideLyrics: false });

    fireEvent.click(hideRadio());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    expect(lastPatch(onUpdateRendition).options).toMatchObject({ hideLyrics: true });
  });

  it('switching a choice applies immediately and keeps the modal open', async () => {
    const { onUpdateRendition, onClose } = renderModal();
    fireEvent.click(screen.getByText('Bill Evans'));

    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).options).toMatchObject({ alternateChords: 'billevans' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('octave nudge applies immediately and keeps the modal open', async () => {
    const { onUpdateRendition, onClose } = renderModal();
    fireEvent.click(screen.getByLabelText('Octave down'));

    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).octaveOffset).toBe(-1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('coalesces changes made while a re-render is in flight (latest state wins)', async () => {
    // First apply never resolves until we let it; changes made meanwhile must
    // collapse into ONE trailing apply carrying the final state.
    let resolveFirst!: () => void;
    const onUpdateRendition = vi
      .fn<(patch: Partial<ChartRendition>) => Promise<void>>()
      .mockImplementationOnce(
        () => new Promise<void>((resolve) => { resolveFirst = resolve; }),
      )
      .mockResolvedValue(undefined);
    renderModal({ onUpdateRendition });

    fireEvent.click(hideRadio());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText('Skip the intro'));
    fireEvent.click(screen.getByText('Bill Evans'));
    // Still only the first call — the two later changes are queued as one.
    expect(onUpdateRendition).toHaveBeenCalledTimes(1);

    resolveFirst();
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    const patch = lastPatch(onUpdateRendition);
    expect(patch.options).toMatchObject({
      hideLyrics: true,
      noIntro: true,
      alternateChords: 'billevans',
    });
  });

  it('shows the error from a failed re-render and stays open', async () => {
    const onUpdateRendition = vi
      .fn<(patch: Partial<ChartRendition>) => Promise<void>>()
      .mockRejectedValue(new Error('Server error: 500'));
    const { onClose } = renderModal({ onUpdateRendition });
    fireEvent.click(hideRadio());
    await waitFor(() => expect(screen.getByText('Server error: 500')).toBeTruthy());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('renders empty state cleanly when availableOptions has no toggles or choices', () => {
    renderModal({ availableOptions: { toggles: [], choices: {} }, hasLyrics: false });
    expect(screen.queryByRole('radiogroup', { name: 'Lyrics' })).toBeNull();
    expect(screen.queryByText('Hal Leonard')).toBeNull();
  });

  it('renders the universal Lyrics row by default (no per-song customizer needed)', () => {
    renderModal({ availableOptions: { toggles: [], choices: {} } });
    // hasLyrics defaults to true, so the universal row renders even when
    // availableOptions has no per-song toggles.
    expect(screen.getByRole('radiogroup', { name: 'Lyrics' })).toBeTruthy();
  });

  it('suppresses the Lyrics row when hasLyrics is false (instrumental)', () => {
    renderModal({ availableOptions: { toggles: [], choices: {} }, hasLyrics: false });
    expect(screen.queryByRole('radiogroup', { name: 'Lyrics' })).toBeNull();
  });

  it('suppresses the Lyrics row when isBarstock is true', () => {
    renderModal({ availableOptions: { toggles: [], choices: {} }, isBarstock: true });
    expect(screen.queryByRole('radiogroup', { name: 'Lyrics' })).toBeNull();
  });

  it('does not double-render Hide lyrics when availableOptions still lists it (legacy catalog)', () => {
    renderModal({ availableOptions: { toggles: ['hideLyrics'], choices: {} } });
    // Exactly one Lyrics row, and no raw Hide lyrics switch beside it.
    expect(screen.getAllByRole('radiogroup', { name: 'Lyrics' }).length).toBe(1);
    expect(screen.queryByRole('button', { name: 'Hide lyrics' })).toBeNull();
    expect(screen.queryByText('Hide lyrics')).toBeNull();
  });

  it('toggling the universal Hide lyrics dispatches hideLyrics:true immediately', async () => {
    const { onUpdateRendition } = renderModal({ availableOptions: { toggles: [], choices: {} } });
    fireEvent.click(hideRadio());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).options).toMatchObject({ hideLyrics: true });
  });

  it('hydrates enabled toggles from initialEnabledToggles', () => {
    renderModal({ initialEnabledToggles: new Set(['hideLyrics']) });
    // The Lyrics row opens on Hide. We assert by the radio's checked state and
    // its ember selection outline.
    const row = hideRadio();
    expect(row.getAttribute('aria-checked')).toBe('true');
    expect(row.className).toContain('outline-accent-strong');
  });

  it('hydrates choice values from initialChoiceValues', () => {
    renderModal({ initialChoiceValues: { alternateChords: 'billevans' } });
    // Bill Evans is selected with the ruling-11 outline.
    const button = screen.getByText('Bill Evans').closest('button');
    expect(button).toBeTruthy();
    expect(button?.className).toContain('outline-accent-strong');
  });

  describe('preset chips (#140 Part D)', () => {
    const PRESETS: WrapperPreset[] = [
      {
        key: 'c',
        octave: 0,
        subtitle: 'Standard Key',
        isStandard: true,
      },
      {
        key: 'ef',
        octave: -1,
        subtitle: 'Ella Fitzgerald Key',
        singers: ['Ella Fitzgerald'],
        options: { alternateChords: 'billevans' },
      },
    ];

    it('does not render the Presets section when no presets are passed', () => {
      renderModal();
      expect(screen.queryByText('Presets')).toBeNull();
    });

    it('renders a chip per preset with key + octave annotation', () => {
      renderModal({ presets: PRESETS });
      expect(screen.getByText('Presets')).toBeTruthy();
      expect(screen.getByText('Standard Key (C)')).toBeTruthy();
      expect(screen.getByText('Ella Fitzgerald Key (E♭ ↓1)')).toBeTruthy();
    });

    it('tells two chips apart when presets differ only in hideLyrics', () => {
      renderModal({
        presets: [
          { key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
          { key: 'dm', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
        ],
      });
      expect(screen.getByText('Standard Key, No Lyrics (Dm)')).toBeTruthy();
      expect(screen.getByText('Standard Key (Dm)')).toBeTruthy();
    });

    it('highlights the matching preset when current state matches it', () => {
      renderModal({ presets: PRESETS });
      const standard = screen.getByText('Standard Key (C)').closest('button');
      expect(standard?.getAttribute('aria-pressed')).toBe('true');
      expect(standard?.classList.contains('outline-accent-strong')).toBe(true);
      const ella = screen.getByText('Ella Fitzgerald Key (E♭ ↓1)').closest('button');
      expect(ella?.getAttribute('aria-pressed')).toBe('false');
      expect(ella?.classList.contains('outline-accent-strong')).toBe(false);
    });

    it('clicking a preset applies key + octave + options immediately and keeps the modal open', async () => {
      const { onUpdateRendition, onClose } = renderModal({ presets: PRESETS });
      fireEvent.click(screen.getByText('Ella Fitzgerald Key (E♭ ↓1)'));

      // After click, that chip should be the highlighted one
      const ella = screen.getByText('Ella Fitzgerald Key (E♭ ↓1)').closest('button');
      expect(ella?.getAttribute('aria-pressed')).toBe('true');
      expect(onClose).not.toHaveBeenCalled();

      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      const patch = lastPatch(onUpdateRendition);
      expect(patch.concertKey).toBe('ef');
      expect(patch.octaveOffset).toBe(-1);
      expect(patch.options).toMatchObject({ alternateChords: 'billevans' });
    });

    it('#265 engraves the matched preset label as singerPreset', async () => {
      const { onUpdateRendition } = renderModal({ presets: PRESETS });
      fireEvent.click(screen.getByText('Ella Fitzgerald Key (E♭ ↓1)'));
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      expect(lastPatch(onUpdateRendition).options).toMatchObject({
        singerPreset: 'Ella Fitzgerald Key (E♭ ↓1)',
      });
    });

    it('#265 does not engrave singerPreset for the isStandard preset', async () => {
      // Tapping the song's own key (matching the Standard chip) — isStandard
      // must still be excluded from the subtitle engrave.
      const { onUpdateRendition } = renderModal({ presets: PRESETS });
      fireEvent.click(screen.getByText('C'));
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      expect(lastPatch(onUpdateRendition).options).not.toHaveProperty('singerPreset');
    });

    it('#265 drops a stale hydrated singerPreset once the user moves off the preset', async () => {
      // Simulates reopening a setlist item saved while a preset matched,
      // then changing the key away from it.
      const { onUpdateRendition } = renderModal({
        presets: PRESETS,
        initialChoiceValues: { singerPreset: 'Ella Fitzgerald Key (E♭ ↓1)' },
      });
      fireEvent.click(screen.getByText('G'));
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      expect(lastPatch(onUpdateRendition).options).not.toHaveProperty('singerPreset');
    });
  });

  it('emits the full options dict on any change', async () => {
    const { onUpdateRendition } = renderModal({
      initialEnabledToggles: new Set(['hideLyrics']),
      initialChoiceValues: { alternateChords: 'billevans', singerGender: 'female' },
    });
    fireEvent.click(screen.getByText('Skip the intro'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
    expect(lastPatch(onUpdateRendition).options).toEqual({
      hideLyrics: true,
      noIntro: true,
      alternateChords: 'billevans',
      singerGender: 'female',
    });
  });

  describe('placement octave flag (Phase 2c)', () => {
    afterEach(() => {
      localStorage.removeItem('mf.placementOctave');
    });

    it('holds octave constant on transpose when the flag is off (explicit override)', async () => {
      localStorage.setItem('mf.placementOctave', '0');
      const { onUpdateRendition } = renderModal();
      fireEvent.click(screen.getByText('G'));
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      const patch = lastPatch(onUpdateRendition);
      expect(patch.concertKey).toBe('g');
      expect(patch.octaveOffset).toBe(0);
    });

    it('holds octave on a plain key change from the standard key by default (#230)', async () => {
      // Flag on, no presets, no nudge: the key change must NOT auto-drop to -1.
      const { onUpdateRendition } = renderModal();
      fireEvent.click(screen.getByText('G'));
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      const patch = lastPatch(onUpdateRendition);
      expect(patch.concertKey).toBe('g');
      expect(patch.octaveOffset).toBe(0);
    });

    it('carries a user nudge across the transpose by default (flag on)', async () => {
      const { onUpdateRendition } = renderModal({ currentOctaveOffset: 1 });
      fireEvent.click(screen.getByText('G'));
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      // placement(G) = 0 (default never extrapolates), plus the user's +1 → 1.
      expect(lastPatch(onUpdateRendition).octaveOffset).toBe(1);
    });
  });

  describe('docked beside the chart (#660)', () => {
    const frame = (container: HTMLElement) => container.firstElementChild as HTMLElement;

    it('is a full-height right column with no scrim, on the normal panel surface', () => {
      const { container } = renderModal({ docked: true });
      const outer = frame(container);
      expect(outer.getAttribute('data-docked')).toBe('true');
      expect(outer.classList.contains('inset-y-0')).toBe(true);
      expect(outer.classList.contains('right-0')).toBe(true);
      expect(outer.classList.contains('inset-0')).toBe(false);
      expect(outer.classList.contains('bg-black/80')).toBe(false);
      expect(outer.classList.contains('backdrop-blur-sm')).toBe(false);
      const panel = outer.firstElementChild as HTMLElement;
      expect(panel.classList.contains('bg-panel')).toBe(true);
      expect(panel.classList.contains('h-full')).toBe(true);
      expect(panel.classList.contains('w-[420px]')).toBe(true);
      // The two section names the e2e specs select by are unchanged.
      expect(screen.getByText('Chart Options')).toBeTruthy();
    });

    it('keeps the "Your view" heading when docked', () => {
      renderModal({ docked: true, yourView: { barlineStyle: 'full', onBarlineStyleChange: vi.fn(), textStep: 0, onTextStepChange: vi.fn() } });
      expect(screen.getByRole('heading', { name: 'Your view' })).toBeTruthy();
    });

    it('a key tap applies but keeps the panel open (ruling 5)', async () => {
      const { onUpdateRendition, onClose } = renderModal({ docked: true });
      fireEvent.click(screen.getByText('G'));
      expect(onClose).not.toHaveBeenCalled();
      await waitFor(() => expect(onUpdateRendition).toHaveBeenCalled());
      expect(lastPatch(onUpdateRendition).concertKey).toBe('g');
      // A second key tap on the same open panel applies again.
      fireEvent.click(screen.getByText('D'));
      expect(onClose).not.toHaveBeenCalled();
      await waitFor(() => expect(lastPatch(onUpdateRendition).concertKey).toBe('d'));
    });

    it('a BarStock key tap hands the key over and keeps the panel open', () => {
      const onKeyChange = vi.fn();
      const { onClose } = renderModal({
        docked: true,
        isBarstock: true,
        instrument: undefined,
        availableOptions: { toggles: [], choices: {} },
        defaultConcertKey: 'C',
        barstock: { viewKey: 'C', defaultKey: 'C', onKeyChange, timeSignature: '4/4' },
      });
      fireEvent.click(screen.getByText('G'));
      expect(onKeyChange).toHaveBeenCalledWith('G');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('a tap outside the column does not close it; the X does', () => {
      const { container, onClose } = renderModal({ docked: true });
      fireEvent.click(frame(container));
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('the centred modal still closes on a key tap', () => {
      const { onClose } = renderModal({ docked: false });
      fireEvent.click(screen.getByText('G'));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('backdrop dismissal (#301)', () => {
    // The backdrop is the modal's outermost element (QueryClientProvider
    // renders no DOM of its own).
    const backdrop = (container: HTMLElement) => container.firstElementChild as HTMLElement;

    it('clicking the backdrop closes the modal', () => {
      const { container, onClose } = renderModal();
      fireEvent.click(backdrop(container));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('clicking inside the panel does not close it', () => {
      const { onClose } = renderModal();
      // Real interactions inside the modal that keep it open — a toggle and
      // the heading. (A key tap DOES close now — that's the one-click path.)
      fireEvent.click(hideRadio());
      fireEvent.click(screen.getByText('Spring Is Here'));
      expect(onClose).not.toHaveBeenCalled();
    });

    it('does not dismiss while a re-render is in flight (matches the disabled close button)', async () => {
      // Never-resolving update keeps the modal in its updating state.
      const { container, onClose } = renderModal({
        onUpdateRendition: vi.fn(() => new Promise<void>(() => {})),
      });
      fireEvent.click(hideRadio());
      await waitFor(() => expect(screen.getByText('Updating...')).toBeTruthy());
      fireEvent.click(backdrop(container));
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});

describe('ChartOptionsModal tempo row (features plan 2026-09-25)', () => {
  afterEach(() => cleanup());

  const slider = () => screen.getByRole('slider', { name: 'Tempo' }) as HTMLInputElement;
  const box = () => screen.getByRole('spinbutton', { name: 'Tempo BPM' }) as HTMLInputElement;

  it('seeds from the rendition tempo, then the catalog tempo, then the default', () => {
    renderModal({ currentTempoBpm: 132, defaultTempoBpm: 120 });
    expect(slider().value).toBe('132');
    expect(box().value).toBe('132');
    cleanup();

    renderModal({ currentTempoBpm: null, defaultTempoBpm: 96 });
    expect(slider().value).toBe('96');
    cleanup();

    renderModal();
    expect(slider().value).toBe(String(DEFAULT_BPM));
  });

  it('slider and number box show the same value while moving, without applying', () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120 });
    fireEvent.change(slider(), { target: { value: '150' } });
    expect(box().value).toBe('150');
    fireEvent.change(box(), { target: { value: '140' } });
    expect(slider().value).toBe('140');
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('typing 140 and pressing Enter applies exactly { tempoBpm: 140 }', async () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120 });
    fireEvent.change(box(), { target: { value: '140' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition)).toEqual({ tempoBpm: 140 });
  });

  it('on a song with Customizer choices, a tempo commit sends no options (no default choices written)', async () => {
    // renderModal's OPTIONS fixture has choices (alternateChords, singerGender),
    // which initialChoiceState seeds into the form. A full-form patch would carry them.
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120, availableOptions: OPTIONS });
    fireEvent.change(slider(), { target: { value: '150' } });
    fireEvent.pointerUp(slider());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition)).toEqual({ tempoBpm: 150 });
  });

  it('a failed tempo apply surfaces the error', async () => {
    const onUpdateRendition = vi
      .fn<(patch: Partial<ChartRendition>) => Promise<void>>()
      .mockRejectedValue(new Error('offline'));
    renderModal({ currentTempoBpm: 120, onUpdateRendition });
    fireEvent.change(box(), { target: { value: '140' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(screen.getByText('offline')).toBeTruthy());
  });

  it('releasing the slider applies once, with the released value', async () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120 });
    fireEvent.change(slider(), { target: { value: '130' } });
    fireEvent.change(slider(), { target: { value: '150' } });
    fireEvent.pointerUp(slider());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition)).toEqual({ tempoBpm: 150 });
  });

  it('a drag that ends off the slider still applies on blur', async () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120 });
    fireEvent.change(slider(), { target: { value: '160' } });
    fireEvent.blur(slider());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition)).toEqual({ tempoBpm: 160 });
  });

  it('out-of-range typing is clamped to the metronome range', async () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120 });
    fireEvent.change(box(), { target: { value: '999' } });
    fireEvent.blur(box());
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition).tempoBpm).toBe(MAX_BPM);
    expect(box().value).toBe(String(MAX_BPM));
    expect(slider().value).toBe(String(MAX_BPM));

    fireEvent.change(box(), { target: { value: '5' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    expect(lastPatch(onUpdateRendition).tempoBpm).toBe(MIN_BPM);
  });

  it('empty or garbage input snaps back to the applied tempo and applies nothing', () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 126 });
    fireEvent.change(box(), { target: { value: '' } });
    fireEvent.blur(box());
    expect(box().value).toBe('126');
    expect(slider().value).toBe('126');
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('committing the seeded value applies nothing', () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120 });
    fireEvent.pointerUp(slider());
    fireEvent.blur(box());
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('form patches never carry tempoBpm, even after a commit (fix round 1)', async () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120 });
    fireEvent.click(screen.getByLabelText('Octave down'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition)).not.toHaveProperty('tempoBpm');

    fireEvent.change(box(), { target: { value: '140' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    expect(lastPatch(onUpdateRendition)).toEqual({ tempoBpm: 140 });

    fireEvent.click(screen.getByLabelText('Octave up'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(3));
    expect(lastPatch(onUpdateRendition)).not.toHaveProperty('tempoBpm');
    expect(lastPatch(onUpdateRendition)).toMatchObject({ octaveOffset: 0 });
  });

  it('slider keyboard commit (onKeyUp) applies once with the current value', async () => {
    const { onUpdateRendition } = renderModal({ currentTempoBpm: 120 });
    fireEvent.change(slider(), { target: { value: '150' } });
    fireEvent.keyUp(slider(), { key: 'ArrowRight' });
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition)).toEqual({ tempoBpm: 150 });

    fireEvent.keyUp(slider(), { key: 'Tab' });
    expect(onUpdateRendition).toHaveBeenCalledTimes(1);
  });
});

const NO_OPTIONS: AvailableOptions = { toggles: [], choices: {} };

function renderBarstockModal(
  props: Partial<React.ComponentProps<typeof ChartOptionsModal>> = {},
  barstockOverrides: Partial<NonNullable<React.ComponentProps<typeof ChartOptionsModal>['barstock']>> = {},
) {
  const onKeyChange = vi.fn();
  const utils = renderModal({
    instrument: undefined,
    availableOptions: NO_OPTIONS,
    barstock: { viewKey: 'C', defaultKey: 'C', onKeyChange, timeSignature: '4/4', ...barstockOverrides },
    ...props,
  });
  return { ...utils, onKeyChange };
}

describe('ChartOptionsModal BarStock mode', () => {
  afterEach(() => {
    cleanup();
    mockProfile.printNoteNames = false;
  });

  it('shows key grid, tempo, time signature and Your view; hides LilyPond-only controls', () => {
    renderBarstockModal({
      yourView: { barlineStyle: 'full', onBarlineStyleChange: vi.fn(), textStep: 0, onTextStepChange: vi.fn() },
    });
    expect(screen.getByText('Key')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'D' })).toBeTruthy();
    expect(screen.getByText('Published key: C')).toBeTruthy();
    expect(screen.getByLabelText('Tempo')).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Time signature' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Your view' })).toBeTruthy();
    expect(screen.queryByLabelText('Octave down')).toBeNull();
    expect(screen.queryByLabelText('Octave up')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hide lyrics' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Lyrics' })).toBeNull();
    expect(screen.queryByText('Presets')).toBeNull();
  });

  // #197: the viewer hands in the written key when it draws written pitch.
  // The grid stays concert; the label and a second caption line say so.
  it('with barstock.writtenKey the grid is labelled "Concert Key" and the caption names both keys', () => {
    renderBarstockModal({}, { writtenKey: 'D' });
    expect(screen.getByText('Concert Key')).toBeTruthy();
    expect(screen.queryByText('Key')).toBeNull();
    expect(screen.getByText('Published key: C')).toBeTruthy();
    expect(screen.getByText('Written key: D (Concert C)')).toBeTruthy();
  });

  it('formats the written caption for display and keeps the grid selection concert', () => {
    renderBarstockModal({}, { viewKey: 'E', writtenKey: 'F#' });
    expect(screen.getByText('Written key: F♯ (Concert E)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'E' }).className).toContain('outline-accent-strong');
    expect(screen.getByRole('button', { name: 'F#' }).className).not.toContain('outline-accent-strong');
  });

  it('a key tap with writtenKey set still emits the concert key', () => {
    const { onKeyChange } = renderBarstockModal({}, { writtenKey: 'D' });
    fireEvent.click(screen.getByRole('button', { name: 'D' }));
    expect(onKeyChange).toHaveBeenCalledWith('D');
  });

  it('without writtenKey the label is "Key" and the caption has one line', () => {
    renderBarstockModal();
    expect(screen.getByText('Key')).toBeTruthy();
    expect(screen.queryByText('Concert Key')).toBeNull();
    expect(screen.queryByText(/Written key/)).toBeNull();
  });

  it('a key tap calls onClose then onKeyChange, and never onUpdateRendition', () => {
    const { onClose, onKeyChange, onUpdateRendition } = renderBarstockModal();
    const order: string[] = [];
    onClose.mockImplementation(() => order.push('close'));
    onKeyChange.mockImplementation(() => order.push('key'));
    fireEvent.click(screen.getByRole('button', { name: 'D' }));
    expect(order).toEqual(['close', 'key']);
    expect(onKeyChange).toHaveBeenCalledWith('D');
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('a time signature tap sends exactly { timeSignature }, checks the radio, stays open', async () => {
    const { onClose, onUpdateRendition } = renderBarstockModal();
    fireEvent.click(screen.getByRole('radio', { name: '3/4' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(onUpdateRendition).toHaveBeenCalledWith({ timeSignature: '3/4' });
    expect(screen.getByRole('radio', { name: '3/4' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: '4/4' }).getAttribute('aria-checked')).toBe('false');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('tapping the already-selected time signature calls nothing', () => {
    const { onClose, onUpdateRendition, onKeyChange } = renderBarstockModal();
    fireEvent.click(screen.getByRole('radio', { name: '4/4' }));
    expect(onUpdateRendition).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onKeyChange).not.toHaveBeenCalled();
  });

  it('renders with instrument omitted', () => {
    renderBarstockModal({ instrument: undefined });
    expect(screen.getByText('Chart Options')).toBeTruthy();
  });
});

describe('ChartOptionsModal Layout (#987)', () => {
  afterEach(() => {
    cleanup();
    mockProfile.chartLayout = 'spacious';
    mockProfile.hideLyricsPreference = false;
  });

  const NO_LAYOUT_KEYS = ['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'];

  it('is a radiogroup named Layout holding My default, Spacious, Compact and Extra compact', () => {
    renderModal();
    const group = screen.getByRole('radiogroup', { name: 'Layout' });
    const names = within(group).getAllByRole('radio').map((r) => r.getAttribute('aria-label') ?? r.textContent);
    expect(names).toEqual(['My default (Spacious)', 'Spacious', 'Compact', 'Extra compact']);
    // An untouched chart follows the preference: My default is the checked radio.
    expect(within(group).getByRole('radio', { name: 'My default (Spacious)' }).getAttribute('aria-checked')).toBe('true');
    expect(within(group).getByRole('radio', { name: 'Spacious' }).getAttribute('aria-checked')).toBe('false');
  });

  it('My default names the preference in force', () => {
    mockProfile.chartLayout = 'compact';
    renderModal();
    const mine = screen.getByRole('radio', { name: 'My default (Compact)' });
    expect(mine.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Compact' }).getAttribute('aria-checked')).toBe('false');
  });

  it('Compact sends two names true and noSectionBreaks false; Spacious then sends all three false', async () => {
    const { onUpdateRendition } = renderModal();
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    const compact = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    expect(compact.noManualBreaks).toBe(true);
    expect(compact.noManualPageBreaks).toBe(true);
    expect(compact.noSectionBreaks).toBe(false);
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Compact' }).getAttribute('aria-checked')).toBe('true'),
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Spacious' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    const spacious = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    for (const name of NO_LAYOUT_KEYS) expect(spacious[name]).toBe(false);
  });

  it('with the preference at Compact, picking Spacious sends the three names false', async () => {
    mockProfile.chartLayout = 'compact';
    const { onUpdateRendition } = renderModal();
    fireEvent.click(screen.getByRole('radio', { name: 'Spacious' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    const options = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    for (const name of NO_LAYOUT_KEYS) expect(options[name]).toBe(false);
    expect(screen.getByRole('radio', { name: 'Spacious' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'My default (Compact)' }).getAttribute('aria-checked')).toBe('false');
  });

  it('picking My default after an explicit level removes the three names from the patch', async () => {
    const { onUpdateRendition } = renderModal();
    fireEvent.click(screen.getByRole('radio', { name: 'Extra compact' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('radio', { name: 'My default (Spacious)' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    const options = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    for (const name of NO_LAYOUT_KEYS) expect(name in options).toBe(false);
    expect(screen.getByRole('radio', { name: 'My default (Spacious)' }).getAttribute('aria-checked')).toBe('true');
  });

  it('a stored explicit Spacious (three names false) opens on Spacious, not My default', () => {
    renderModal({ initialExplicitOff: new Set(NO_LAYOUT_KEYS) });
    expect(screen.getByRole('radio', { name: 'Spacious' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'My default (Spacious)' }).getAttribute('aria-checked')).toBe('false');
  });

  it('an item saved by phase 2 at Compact (two true names, no noSectionBreaks) opens on Compact, not My default', () => {
    renderModal({ initialEnabledToggles: new Set(['noManualBreaks', 'noManualPageBreaks']) });
    expect(screen.getByRole('radio', { name: 'Compact' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'My default (Spacious)' }).getAttribute('aria-checked')).toBe('false');
  });

  it('re-tapping the checked My default or Spacious sends nothing', async () => {
    const { onUpdateRendition } = renderModal();
    fireEvent.click(screen.getByRole('radio', { name: 'My default (Spacious)' }));
    expect(onUpdateRendition).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('radio', { name: 'Spacious' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Spacious' }).getAttribute('aria-checked')).toBe('true'),
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Spacious' }));
    expect(onUpdateRendition).toHaveBeenCalledTimes(1);
  });

  it('a pick keeps the other options the player has on', async () => {
    const { onUpdateRendition } = renderModal({ initialEnabledToggles: new Set(['hideLyrics']) });
    fireEvent.click(screen.getByRole('radio', { name: 'Extra compact' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition).options).toMatchObject({
      hideLyrics: true,
      noManualBreaks: true,
      noManualPageBreaks: true,
      noSectionBreaks: true,
    });
  });

  it('opened with all three names on, Extra compact is checked', () => {
    renderModal({ initialEnabledToggles: new Set(NO_LAYOUT_KEYS) });
    expect(screen.getByRole('radio', { name: 'Extra compact' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Compact' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('radio', { name: 'Spacious' }).getAttribute('aria-checked')).toBe('false');
  });

  it('re-tapping the checked Compact sends nothing', () => {
    const { onUpdateRendition } = renderModal({
      initialEnabledToggles: new Set(['noManualBreaks', 'noManualPageBreaks']),
    });
    const compact = screen.getByRole('radio', { name: 'Compact' });
    expect(compact.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(compact);
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('tapping the displayed level of a non-canonical stored set normalizes it', async () => {
    // Only noSectionBreaks reads as Extra compact, but it is not the canonical set.
    const { onUpdateRendition } = renderModal({ initialEnabledToggles: new Set(['noSectionBreaks']) });
    const extra = screen.getByRole('radio', { name: 'Extra compact' });
    expect(extra.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(extra);
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition).options).toMatchObject({
      noManualBreaks: true,
      noManualPageBreaks: true,
      noSectionBreaks: true,
    });
  });

  it('does not render for a BarStock chart', () => {
    renderModal({ isBarstock: true });
    expect(screen.queryByRole('radiogroup', { name: 'Layout' })).toBeNull();
    cleanup();
    renderBarstockModal();
    expect(screen.queryByRole('radiogroup', { name: 'Layout' })).toBeNull();
  });

  it('never shows the three names as separate switches, even when the catalog lists them', () => {
    renderModal({ availableOptions: { toggles: ['hideLyrics', 'noIntro', ...NO_LAYOUT_KEYS], choices: {} } });
    for (const name of NO_LAYOUT_KEYS) {
      expect(screen.queryByRole('button', { name })).toBeNull();
      expect(screen.queryByText(name)).toBeNull();
    }
    // The ordinary toggle beside them still renders, and the row is still there.
    expect(screen.getByRole('button', { name: 'Skip the intro' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Layout' })).toBeTruthy();
  });
});

describe('ChartOptionsModal Lyrics row (#987)', () => {
  afterEach(() => {
    cleanup();
    mockProfile.hideLyricsPreference = false;
  });

  it('is a radiogroup named Lyrics holding My default, Show and Hide', () => {
    renderModal();
    const group = screen.getByRole('radiogroup', { name: 'Lyrics' });
    const names = within(group).getAllByRole('radio').map((r) => r.getAttribute('aria-label') ?? r.textContent);
    expect(names).toEqual(['My default (Show)', 'Show', 'Hide']);
    expect(within(group).getByRole('radio', { name: 'My default (Show)' }).getAttribute('aria-checked')).toBe('true');
  });

  it('with the preference on, My default reads Hide and Show sends hideLyrics false', async () => {
    mockProfile.hideLyricsPreference = true;
    const { onUpdateRendition } = renderModal();
    const group = screen.getByRole('radiogroup', { name: 'Lyrics' });
    const names = within(group).getAllByRole('radio').map((r) => r.textContent);
    expect(names).toEqual(['My default (Hide)', 'Show', 'Hide']);
    expect(within(group).getByRole('radio', { name: 'My default (Hide)' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(within(group).getByRole('radio', { name: 'Show' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition).options).toMatchObject({ hideLyrics: false });
    expect(within(group).getByRole('radio', { name: 'Show' }).getAttribute('aria-checked')).toBe('true');
  });

  it('picking My default after an explicit choice sends options with no hideLyrics key', async () => {
    mockProfile.hideLyricsPreference = true;
    const { onUpdateRendition } = renderModal();
    fireEvent.click(screen.getByRole('radio', { name: 'Show' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('radio', { name: 'My default (Hide)' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    expect(lastPatch(onUpdateRendition).options).not.toHaveProperty('hideLyrics');
  });

  it('Hide sends hideLyrics true', async () => {
    const { onUpdateRendition } = renderModal();
    fireEvent.click(screen.getByRole('radio', { name: 'Hide' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition).options).toMatchObject({ hideLyrics: true });
  });

  it('a stored explicit show (hideLyrics false) opens on Show', () => {
    mockProfile.hideLyricsPreference = true;
    renderModal({ initialExplicitOff: new Set(['hideLyrics']) });
    expect(screen.getByRole('radio', { name: 'Show' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'My default (Hide)' }).getAttribute('aria-checked')).toBe('false');
  });

  it('re-tapping the checked radio sends nothing', async () => {
    const { onUpdateRendition } = renderModal();
    fireEvent.click(screen.getByRole('radio', { name: 'My default (Show)' }));
    expect(onUpdateRendition).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('radio', { name: 'Hide' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Hide' }).getAttribute('aria-checked')).toBe('true'),
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Hide' }));
    expect(onUpdateRendition).toHaveBeenCalledTimes(1);
  });

  it('is absent when the chart has no lyrics', () => {
    renderModal({ hasLyrics: false });
    expect(screen.queryByRole('radiogroup', { name: 'Lyrics' })).toBeNull();
  });

  it('a Layout pick keeps an explicit Lyrics choice in the same patch', async () => {
    const { onUpdateRendition } = renderModal();
    fireEvent.click(screen.getByRole('radio', { name: 'Show' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    expect(lastPatch(onUpdateRendition).options).toMatchObject({
      hideLyrics: false,
      noManualBreaks: true,
      noManualPageBreaks: true,
      noSectionBreaks: false,
    });
  });
});

describe('ChartOptionsModal presets and explicit choices (#987)', () => {
  afterEach(() => {
    cleanup();
    mockProfile.hideLyricsPreference = false;
    mockProfile.chartLayout = 'spacious';
  });

  const LAYOUT_NAMES = ['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'];
  // No preset here has a No Lyrics twin.
  const PRESETS: WrapperPreset[] = [
    { key: 'c', octave: 0, subtitle: 'Standard Key', isStandard: true },
    { key: 'ef', octave: -1, subtitle: 'Ella Fitzgerald Key', options: { alternateChords: 'billevans' } },
  ];
  const ELLA_CHIP = 'Ella Fitzgerald Key (E♭ ↓1)';

  it('a preset click keeps a stored explicit Show, and the next key change sends the same value', async () => {
    // No twin, so the preset leaves hideLyrics where it was: still an explicit Show (false).
    const { onUpdateRendition } = renderModal({
      presets: PRESETS,
      initialExplicitOff: new Set(['hideLyrics']),
    });
    fireEvent.click(screen.getByText(ELLA_CHIP));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    const first = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    expect(first.hideLyrics).toBe(false);

    fireEvent.click(screen.getByText('G'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    const second = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    expect(second.hideLyrics).toBe(first.hideLyrics);
    expect(screen.getByRole('radio', { name: 'Show' }).getAttribute('aria-checked')).toBe('true');
  });

  it('a preset click on a chart at explicit Spacious sends the three layout names false', async () => {
    const { onUpdateRendition } = renderModal({
      presets: PRESETS,
      initialExplicitOff: new Set(LAYOUT_NAMES),
    });
    fireEvent.click(screen.getByText(ELLA_CHIP));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    const options = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    for (const name of LAYOUT_NAMES) expect(options[name]).toBe(false);
    expect(screen.getByRole('radio', { name: 'Spacious' }).getAttribute('aria-checked')).toBe('true');
  });

  it('a preset click on a chart at Compact sends the two names true', async () => {
    const { onUpdateRendition } = renderModal({
      presets: PRESETS,
      initialEnabledToggles: new Set(['noManualBreaks', 'noManualPageBreaks']),
      initialExplicitOff: new Set(['noSectionBreaks']),
    });
    fireEvent.click(screen.getByText(ELLA_CHIP));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    const options = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    expect(options.noManualBreaks).toBe(true);
    expect(options.noManualPageBreaks).toBe(true);
    expect(options.noSectionBreaks).toBe(false);
    expect(screen.getByRole('radio', { name: 'Compact' }).getAttribute('aria-checked')).toBe('true');
  });

  it('a preset click on an untouched chart adds no layout name', async () => {
    const { onUpdateRendition } = renderModal({ presets: PRESETS });
    fireEvent.click(screen.getByText(ELLA_CHIP));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    const options = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    for (const name of LAYOUT_NAMES) expect(name in options).toBe(false);
  });

  it('the preset with lyrics writes an explicit Show and the Lyrics row follows; the No Lyrics twin writes Hide', async () => {
    const twins: WrapperPreset[] = [
      { key: 'c', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true } },
      { key: 'c', octave: 0, subtitle: 'Standard Key', options: {} },
    ];
    mockProfile.hideLyricsPreference = true;
    const { onUpdateRendition } = renderModal({ presets: twins });
    fireEvent.click(screen.getByText('Standard Key (C)'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect((lastPatch(onUpdateRendition).options as Record<string, unknown>).hideLyrics).toBe(false);
    expect(screen.getByRole('radio', { name: 'Show' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByText('Standard Key, No Lyrics (C)'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    expect((lastPatch(onUpdateRendition).options as Record<string, unknown>).hideLyrics).toBe(true);
    expect(screen.getByRole('radio', { name: 'Hide' }).getAttribute('aria-checked')).toBe('true');
  });

  it('#1054 Spring Is Here: the plain Standard chip after the Bill Evans chip brings back the plain chart', async () => {
    // Prod shapes; OPTIONS' chord choices are ['halleonard', 'billevans'].
    const spring: WrapperPreset[] = [
      { key: 'af', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
      {
        key: 'af', octave: 0, subtitle: 'Standard Key, Bill Evans Chords',
        options: { hideLyrics: true, alternateChords: 'billevans' }, isStandard: true,
      },
      { key: 'ef', octave: 0, subtitle: 'Ella Fitzgerald Key', options: {}, isStandard: false },
      {
        key: 'ef', octave: 0, subtitle: 'Ella Fitzgerald Key, Bill Evans Chords',
        options: { alternateChords: 'billevans' }, isStandard: false,
      },
    ];
    const { onUpdateRendition } = renderModal({ presets: spring, defaultConcertKey: 'af' });
    const chip = (text: string) => screen.getByText(text).closest('button')!;
    const chipTexts = [
      'Standard Key (A♭)',
      'Standard Key, Bill Evans Chords (A♭)',
      'Ella Fitzgerald Key (E♭)',
      'Ella Fitzgerald Key, Bill Evans Chords (E♭)',
    ];
    const pressed = () => chipTexts.filter((t) => chip(t).getAttribute('aria-pressed') === 'true');

    fireEvent.click(chip('Standard Key, Bill Evans Chords (A♭)'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    expect(lastPatch(onUpdateRendition).options).toMatchObject({
      alternateChords: 'billevans',
      hideLyrics: true,
      singerPreset: 'Standard Key, Bill Evans Chords (A♭)',
    });
    expect(pressed()).toEqual(['Standard Key, Bill Evans Chords (A♭)']);

    fireEvent.click(chip('Standard Key (A♭)'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(2));
    const options = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    expect(options.alternateChords).toBe('halleonard');
    expect(options).not.toHaveProperty('hideLyrics');
    expect(options).not.toHaveProperty('singerPreset');
    expect(pressed()).toEqual(['Standard Key (A♭)']);
    expect(screen.getByRole('radio', { name: 'My default (Show)' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: 'Hal Leonard' }).getAttribute('aria-pressed')).toBe('true');
  });

  describe('#1054: a chip lights only when a tap would leave the drawn chart unchanged', () => {
    const spring: WrapperPreset[] = [
      { key: 'af', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
      {
        key: 'af', octave: 0, subtitle: 'Standard Key, Bill Evans Chords',
        options: { hideLyrics: true, alternateChords: 'billevans' }, isStandard: true,
      },
    ];
    const pressedChips = () =>
      ['Standard Key (A♭)', 'Standard Key, Bill Evans Chords (A♭)'].filter(
        (t) => screen.getByText(t).closest('button')!.getAttribute('aria-pressed') === 'true',
      );

    it('Spring Is Here at A♭, Hal Leonard chords, Lyrics Hide by hand: the plain chip does not light', async () => {
      renderModal({ presets: spring, defaultConcertKey: 'af' });
      expect(pressedChips()).toEqual(['Standard Key (A♭)']);
      fireEvent.click(hideRadio());
      await waitFor(() => expect(hideRadio().getAttribute('aria-checked')).toBe('true'));
      expect(pressedChips()).toEqual([]);
    });

    it('preference Hide, Lyrics on My default, Bill Evans chords: the Bill Evans chip lights (same chart)', () => {
      mockProfile.hideLyricsPreference = true;
      renderModal({
        presets: spring,
        defaultConcertKey: 'af',
        initialChoiceValues: { alternateChords: 'billevans' },
      });
      expect(screen.getByRole('radio', { name: 'My default (Hide)' }).getAttribute('aria-checked')).toBe('true');
      expect(pressedChips()).toEqual(['Standard Key, Bill Evans Chords (A♭)']);
    });

    it('preference Show, Lyrics on My default, Bill Evans chords: no chip lights (a tap would hide the lyrics)', () => {
      renderModal({
        presets: spring,
        defaultConcertKey: 'af',
        initialChoiceValues: { alternateChords: 'billevans' },
      });
      expect(pressedChips()).toEqual([]);
    });

    it("Bernie's Tune opened fresh under a Show preference: the with-lyrics chip lights", () => {
      renderModal({
        presets: [
          { key: 'dm', octave: 0, subtitle: 'Standard Key', options: { hideLyrics: true }, isStandard: true },
          { key: 'dm', octave: 0, subtitle: 'Standard Key', options: {}, isStandard: true },
        ],
        defaultConcertKey: 'dm',
      });
      const pressed = (t: string) => screen.getByText(t).closest('button')!.getAttribute('aria-pressed');
      expect(pressed('Standard Key (Dm)')).toBe('true');
      expect(pressed('Standard Key, No Lyrics (Dm)')).toBe('false');
    });
  });

  it('a Hide lyrics preference never stamps a No Lyrics preset subtitle into the patch', async () => {
    mockProfile.hideLyricsPreference = true;
    const { onUpdateRendition } = renderModal({
      presets: [
        { key: 'c', octave: 0, subtitle: 'Instrumental', options: { hideLyrics: true } },
        { key: 'c', octave: 0, subtitle: 'Plain Key', options: {} },
      ],
    });
    fireEvent.click(screen.getByText('Skip the intro'));
    await waitFor(() => expect(onUpdateRendition).toHaveBeenCalledTimes(1));
    const options = lastPatch(onUpdateRendition).options as Record<string, unknown>;
    expect(String(options.singerPreset ?? '')).not.toMatch(/Instrumental/);
    expect(options).not.toHaveProperty('hideLyrics');
  });

  it('re-tapping the checked Extra compact sends nothing', () => {
    const { onUpdateRendition } = renderModal({ initialEnabledToggles: new Set(LAYOUT_NAMES) });
    const extra = screen.getByRole('radio', { name: 'Extra compact' });
    expect(extra.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(extra);
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('re-tapping the checked Lyrics Show sends nothing', () => {
    const { onUpdateRendition } = renderModal({ initialExplicitOff: new Set(['hideLyrics']) });
    const show = screen.getByRole('radio', { name: 'Show' });
    expect(show.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(show);
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });
});

describe('ChartOptionsModal Your view', () => {
  afterEach(() => {
    cleanup();
    mockProfile.printNoteNames = false;
  });

  function yourViewProps(over: Partial<{ barlineStyle: BarlineStyle; textStep: number }> = {}) {
    return {
      barlineStyle: 'full' as BarlineStyle,
      textStep: 0,
      onBarlineStyleChange: vi.fn(),
      onTextStepChange: vi.fn(),
      ...over,
    };
  }

  it('shows the heading and the account-only sentence', () => {
    renderModal({ yourView: yourViewProps() });
    expect(screen.getByRole('heading', { name: 'Your view' })).toBeTruthy();
    expect(screen.getByText('These options apply to your account only.')).toBeTruthy();
  });

  it('Barlines is a radiogroup that reflects the style and calls back with the tapped one', () => {
    const yv = yourViewProps({ barlineStyle: 'full' });
    renderModal({ yourView: yv });
    const group = screen.getByRole('radiogroup', { name: 'Barlines' });
    expect(within(group).getByRole('radio', { name: 'Full' }).getAttribute('aria-checked')).toBe('true');
    expect(within(group).getByRole('radio', { name: 'None' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(within(group).getByRole('radio', { name: 'Chords only' }));
    expect(yv.onBarlineStyleChange).toHaveBeenCalledWith('chords');
    fireEvent.click(within(group).getByRole('radio', { name: 'None' }));
    expect(yv.onBarlineStyleChange).toHaveBeenCalledWith('none');
  });

  it('text size buttons step, disable at the bounds, and the label reads Auto / +2', () => {
    const yv = yourViewProps({ textStep: 0 });
    const { unmount } = renderModal({ yourView: yv });
    expect(screen.getByText('Auto')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Larger text' }));
    expect(yv.onTextStepChange).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: 'Smaller text' }));
    expect(yv.onTextStepChange).toHaveBeenCalledWith(-1);
    unmount();

    renderModal({ yourView: yourViewProps({ textStep: 3 }) });
    expect((screen.getByRole('button', { name: 'Larger text' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    renderModal({ yourView: yourViewProps({ textStep: -1 }) });
    expect((screen.getByRole('button', { name: 'Smaller text' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    renderModal({ yourView: yourViewProps({ textStep: 2 }) });
    expect(screen.getByText('+2')).toBeTruthy();
  });

  it('no yourView handler ever calls onUpdateRendition', () => {
    const yv = yourViewProps({ textStep: 0 });
    const { onUpdateRendition } = renderModal({ yourView: yv });
    fireEvent.click(screen.getByRole('radio', { name: 'None' }));
    fireEvent.click(screen.getByRole('button', { name: 'Larger text' }));
    fireEvent.click(screen.getByRole('button', { name: 'Smaller text' }));
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('LilyPond, note names on at open, no yourView: section holds Note names', () => {
    mockProfile.printNoteNames = true;
    renderModal();
    const heading = screen.getByRole('heading', { name: 'Your view' });
    const section = heading.parentElement as HTMLElement;
    expect(section.contains(screen.getByRole('button', { name: 'Note names' }))).toBe(true);
  });

  it('LilyPond, note names off at open, no yourView: no Your view heading', () => {
    renderModal();
    expect(screen.queryByRole('heading', { name: 'Your view' })).toBeNull();
  });

  describe('Chords row (#1074)', () => {
    const chordNamesProps = (over: Partial<{ choice: 'letters' | 'numerals'; available: boolean }> = {}) => ({
      choice: 'letters' as const,
      available: true,
      onChange: vi.fn(),
      ...over,
    });

    it('no chordNames in yourView: no Chords row', () => {
      renderModal({ yourView: yourViewProps() });
      expect(screen.queryByRole('radiogroup', { name: 'Chords' })).toBeNull();
    });

    it('sits in Your view as a radiogroup of Letters and Numerals, reflecting the choice', () => {
      const chordNames = chordNamesProps({ choice: 'numerals' });
      renderModal({ yourView: { ...yourViewProps(), chordNames } });
      const section = screen.getByRole('heading', { name: 'Your view' }).parentElement as HTMLElement;
      const group = within(section).getByRole('radiogroup', { name: 'Chords' });
      expect(within(group).getByRole('radio', { name: 'Numerals' }).getAttribute('aria-checked')).toBe('true');
      expect(within(group).getByRole('radio', { name: 'Letters' }).getAttribute('aria-checked')).toBe('false');
      expect(screen.queryByText('This chart has no key')).toBeNull();
    });

    it('a tap calls back with the choice and never touches the rendition', () => {
      const chordNames = chordNamesProps();
      const { onUpdateRendition } = renderModal({ yourView: { ...yourViewProps(), chordNames } });
      fireEvent.click(screen.getByRole('radio', { name: 'Numerals' }));
      expect(chordNames.onChange).toHaveBeenCalledWith('numerals');
      fireEvent.click(screen.getByRole('radio', { name: 'Letters' }));
      expect(chordNames.onChange).toHaveBeenCalledWith('letters');
      expect(onUpdateRendition).not.toHaveBeenCalled();
    });

    it('a chart with no key: Letters, disabled, and the row says why', () => {
      const chordNames = chordNamesProps({ choice: 'numerals', available: false });
      renderModal({ yourView: { ...yourViewProps(), chordNames } });
      const numerals = screen.getByRole('radio', { name: 'Numerals' }) as HTMLButtonElement;
      const letters = screen.getByRole('radio', { name: 'Letters' }) as HTMLButtonElement;
      expect(letters.getAttribute('aria-checked')).toBe('true');
      expect(numerals.getAttribute('aria-checked')).toBe('false');
      expect(numerals.disabled).toBe(true);
      expect(letters.disabled).toBe(true);
      fireEvent.click(numerals);
      expect(chordNames.onChange).not.toHaveBeenCalled();
      expect(screen.getByText('This chart has no key')).toBeTruthy();
    });

    it('takes none of the reserved accessible names', () => {
      renderModal({ yourView: { ...yourViewProps(), chordNames: chordNamesProps() } });
      expect(screen.getAllByRole('heading', { name: 'Your view' })).toHaveLength(1);
      expect(screen.queryAllByRole('radiogroup', { name: /Chart Options|Chart Viewing Options|Your view/ })).toHaveLength(0);
      expect(screen.queryAllByRole('radio', { name: /Chart Options|Chart Viewing Options|Your view/ })).toHaveLength(0);
    });
  });
});
