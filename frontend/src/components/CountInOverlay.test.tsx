// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { CountInOverlay } from './CountInOverlay';

afterEach(cleanup);

describe('CountInOverlay (#261)', () => {
  it('renders nothing when not counting in', () => {
    const { container } = render(
      <CountInOverlay isCountingIn={false} countInBars={2} beatsPerMeasure={4} currentCountInBeat={-1} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when countInBars is 0 (count-in off — matches web today)', () => {
    const { container } = render(
      <CountInOverlay isCountingIn={true} countInBars={0} beatsPerMeasure={4} currentCountInBeat={0} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders countInBars rows of beatsPerMeasure dots each', () => {
    const { getByTestId } = render(
      <CountInOverlay isCountingIn={true} countInBars={2} beatsPerMeasure={4} currentCountInBeat={0} />
    );
    // 2 bars * 4 beats = 8 dots, indices 0..7.
    for (let i = 0; i < 8; i++) {
      expect(getByTestId(`count-in-dot-${i}`)).toBeTruthy();
    }
  });

  it('illuminates exactly the dot matching currentCountInBeat, none other', () => {
    const { getByTestId } = render(
      <CountInOverlay isCountingIn={true} countInBars={2} beatsPerMeasure={4} currentCountInBeat={3} />
    );
    for (let i = 0; i < 8; i++) {
      const dot = getByTestId(`count-in-dot-${i}`);
      expect(dot.getAttribute('data-lit')).toBe(i === 3 ? 'true' : 'false');
    }
  });

  // Pure component contract: given isCountingIn=true, every dot index lights
  // for its matching currentCountInBeat. In the wired app the LAST beat of a
  // count-in never actually reaches this component with isCountingIn=true —
  // metronomeReducer's isCountingIn flips false the same render totalBeatsPlayed
  // reaches countInBeats (see grooveSyncLeaderPlayhead / metronomeReducer.test.ts
  // for that reducer-level behavior) — but the component itself must still
  // render every index correctly if it ever were passed.
  it('illumination advances in sequence across a simulated count-in', () => {
    const beatsPerMeasure = 4;
    const countInBars = 2;
    for (let beat = 0; beat < countInBars * beatsPerMeasure; beat++) {
      const { getByTestId, unmount } = render(
        <CountInOverlay
          isCountingIn={true}
          countInBars={countInBars}
          beatsPerMeasure={beatsPerMeasure}
          currentCountInBeat={beat}
        />
      );
      expect(getByTestId(`count-in-dot-${beat}`).getAttribute('data-lit')).toBe('true');
      unmount();
    }
  });

  it('is a passive display (pointer-events-none) — never blocks interaction with controls above it', () => {
    const { getByTestId } = render(
      <CountInOverlay isCountingIn={true} countInBars={1} beatsPerMeasure={4} currentCountInBeat={0} />
    );
    expect(getByTestId('count-in-overlay').className).toContain('pointer-events-none');
  });
});
