// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { NoteStack } from './NoteStack';
import { NOTE_TIER_LABELS } from '@/services/gigNotesLogic';
import contract from '../../../tests/fixtures/gig-notes-contract.json';

/**
 * The stacking rule (#290), pinned against the shared fixture so iOS cannot
 * drift: a reader who learns the order at the stand on the iPad must not have
 * to relearn it on the laptop.
 *
 * No Firebase edge in this component's module graph — `gigNotesLogic` imports
 * only a type from `types/setlist` — which is why this spec needs no mocks at
 * all and loads on CI without a `.env`.
 */

afterEach(cleanup);

const tiers = () =>
  Array.from(document.querySelectorAll('[data-note-tier]')).map((el) =>
    el.getAttribute('data-note-tier')
  );

describe('NoteStack', () => {
  it('renders the tiers in the contract order', () => {
    render(<NoteStack band={<span>band block</span>} mine={<span>my block</span>} />);
    expect(tiers()).toEqual(contract.stacking.order);
  });

  it('labels both tiers with the Web labels', () => {
    render(<NoteStack band={<span>band block</span>} mine={<span>my block</span>} />);
    expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();
    expect(screen.getByText(NOTE_TIER_LABELS.mine)).toBeTruthy();
  });

  it('labels the surviving tier even when it is alone', () => {
    // An unlabelled note is exactly the ambiguity the three-tier model exists
    // to remove — "is this mine or the band's" has to be answerable at a glance
    // whether or not the other block happens to be there.
    render(<NoteStack band={null} mine={<span>my block</span>} />);
    expect(tiers()).toEqual(['mine']);
    expect(screen.getByText(NOTE_TIER_LABELS.mine)).toBeTruthy();
    expect(screen.queryByText(NOTE_TIER_LABELS.band)).toBeNull();
  });

  it('omits a tier whose node is null, label and all', () => {
    // What makes this safe to drop into a viewer with no setlist context.
    render(<NoteStack band={null} mine={<span>my block</span>} />);
    expect(screen.queryByText(NOTE_TIER_LABELS.band)).toBeNull();
  });

  it('renders nothing at all when neither tier applies', () => {
    const { container } = render(<NoteStack band={null} mine={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('keeps itself off the printed page', () => {
    // Both viewers mount this inside a print subtree: the barstock chart prints
    // through the browser, and a private note on the sheet was a real #288
    // defect. The band note is not private, but it is still viewer chrome.
    const { container } = render(<NoteStack band={null} mine={<span>my block</span>} />);
    expect((container.firstElementChild as HTMLElement).className).toContain('print:hidden');
  });

  // The PDF viewer's note panel is portaled to <body> and pinned to the
  // viewport edge (#290 defect found in the 2026-08-16 smoke): nothing on
  // screen names the song it belongs to. SetlistViewer and BarstockViewer
  // never pass this prop — their panels sit directly under an already-visible
  // song title, and repeating it there would be noise, not context.
  describe('songTitle', () => {
    it('renders above the tier captions when provided', () => {
      render(
        <NoteStack band={<span>band block</span>} mine={<span>my block</span>} songTitle="Autumn Leaves" />
      );
      expect(screen.getByText('Autumn Leaves')).toBeTruthy();
    });

    it('renders before the first tier in document order', () => {
      const { container } = render(
        <NoteStack band={<span>band block</span>} mine={<span>my block</span>} songTitle="Autumn Leaves" />
      );
      const title = screen.getByText('Autumn Leaves');
      const firstTier = container.querySelector('[data-note-tier]');
      expect(firstTier).toBeTruthy();
      // Node.DOCUMENT_POSITION_FOLLOWING: title comes before firstTier.
      expect(title.compareDocumentPosition(firstTier as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('is omitted when not provided, unchanged from pre-existing call sites', () => {
      const { container } = render(<NoteStack band={<span>band block</span>} mine={null} />);
      expect(container.querySelector('[data-note-stack-title]')).toBeNull();
    });

    it('is omitted entirely when there is nothing to show, even if passed', () => {
      const { container } = render(<NoteStack band={null} mine={null} songTitle="Autumn Leaves" />);
      expect(container.innerHTML).toBe('');
    });

    it('truncates instead of blowing out the panel width', () => {
      render(<NoteStack band={<span>band block</span>} mine={null} songTitle="A Very Long Song Title" />);
      const title = screen.getByText('A Very Long Song Title');
      expect(title.className).toContain('truncate');
    });
  });
});
