// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MetronomePreviewSettings } from './MetronomePreviewSettings';

const setMetronomePreviewItem = vi.fn(() => Promise.resolve());
const profileMock = vi.hoisted(() => ({
  metronomePreview: undefined as Record<string, unknown> | undefined,
}));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomePreview: profileMock.metronomePreview,
    setMetronomePreviewItem,
  }),
}));

afterEach(cleanup);

describe('MetronomePreviewSettings', () => {
  beforeEach(() => {
    setMetronomePreviewItem.mockClear();
    profileMock.metronomePreview = undefined;
  });

  it('carries the heading and help sentence', () => {
    render(<MetronomePreviewSettings />);
    expect(screen.getByText('Preview on chart open')).toBeTruthy();
    expect(
      screen.getByText(
        "Plays a few measures at the song's tempo when a chart opens, then stops. Tap play during it to keep going.",
      ),
    ).toBeTruthy();
  });

  it('shows the defaults: audio off, visual off, 2 measures', () => {
    render(<MetronomePreviewSettings />);
    expect(screen.getByRole('switch', { name: 'Preview audio' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('switch', { name: 'Preview visual' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('button', { name: 'Preview measures 2' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Preview measures 0' }).textContent).toBe('Off');
  });

  it('reflects stored preview prefs', () => {
    profileMock.metronomePreview = { audio: true, measures: 4 };
    render(<MetronomePreviewSettings />);
    expect(screen.getByRole('switch', { name: 'Preview audio' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('switch', { name: 'Preview visual' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('button', { name: 'Preview measures 4' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Preview measures 2' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('toggling audio writes the audio field', () => {
    render(<MetronomePreviewSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Preview audio' }));
    expect(setMetronomePreviewItem.mock.calls).toEqual([['audio', true]]);
  });

  it('toggling visual writes the visual field', () => {
    render(<MetronomePreviewSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Preview visual' }));
    expect(setMetronomePreviewItem.mock.calls).toEqual([['visual', true]]);
  });

  it('pressing a measures chip writes the measures field', () => {
    render(<MetronomePreviewSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview measures 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview measures 0' }));
    expect(setMetronomePreviewItem.mock.calls).toEqual([
      ['measures', 3],
      ['measures', 0],
    ]);
  });

  it('sits on the panel under a rule, with no card of its own', () => {
    const { container } = render(<MetronomePreviewSettings />);
    const root = container.firstElementChild!;
    expect(root.classList.contains('border-t-2')).toBe(true);
    // Resting classes only: no surface of its own behind the block.
    expect(Array.from(root.classList).filter((c) => c.startsWith('bg-'))).toEqual([]);
    for (const m of [0, 1, 2, 3, 4]) {
      const option = screen.getByRole('button', { name: `Preview measures ${m}` });
      expect(option.classList.contains('min-h-11'), String(m)).toBe(true);
      expect(option.hasAttribute('aria-pressed'), String(m)).toBe(true);
    }
  });

  it('the two switches sit side by side, each row a 44 px target', () => {
    render(<MetronomePreviewSettings />);
    const audio = screen.getByRole('switch', { name: 'Preview audio' }).closest('label')!;
    const visual = screen.getByRole('switch', { name: 'Preview visual' }).closest('label')!;
    expect(audio.parentElement).toBe(visual.parentElement);
    expect(audio.parentElement!.classList.contains('flex')).toBe(true);
    expect(audio.classList.contains('min-h-11')).toBe(true);
    expect(visual.classList.contains('min-h-11')).toBe(true);
  });
});
