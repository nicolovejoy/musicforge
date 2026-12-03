// @vitest-environment happy-dom
//
// #862: the BarStock Print's layout wait. The hidden host is watched until
// the sheet's pages land; a sheet that never lays out fails the print after
// 15 s with the print toast. The sheet is stubbed here to render only a
// measuring pass, never a `.print-page`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { parseChart } from '@/lib/chartParser';
import { formatKey } from '@/types/catalog';
import { buildPrintChart } from '@/lib/printChartModel';
import { PRINT_RASTER_HOST_CLASS, useBarstockPrint } from './useBarstockPrint';
import { PRINT_COPY } from './printSurfaceLogic';
import { printFrame } from '@/test/printFrame';

vi.mock('./BarstockPrintSheet', () => ({ BarstockPrintSheet: () => <div className="sb-measure" /> }));

const CHART = buildPrintChart(parseChart('Title: Test\nKey: C\n\n[Verse 1]\n| C | G7 |\nWhen I ^wake up ^alone\n'), {
  title: 'Test Song', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: 120, timeSignature: '4/4', formatKey,
});

let trigger: (() => void) | null = null;

function Harness() {
  const { handlePrint, surface, status } = useBarstockPrint({ chart: CHART, title: 'Test Song' });
  useEffect(() => { trigger = handlePrint; });
  return (
    <>
      {status && <div data-testid="status" data-kind={status.kind}>{status.text}</div>}
      {surface}
    </>
  );
}

const hostEl = () => document.querySelector(`.${PRINT_RASTER_HOST_CLASS}`);

beforeEach(() => { vi.useFakeTimers(); });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  trigger = null;
});

describe('useBarstockPrint layout wait (#862)', () => {
  it('a sheet that never lays out its pages fails the print after 15 s: the toast, no print, no host', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Harness />);
    act(() => { trigger!(); });
    expect(hostEl()!.querySelector('.sb-measure')).not.toBeNull();
    expect(screen.getByTestId('status').dataset.kind).toBe('preparing');

    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(screen.getByTestId('status').dataset.kind).toBe('preparing');
    expect(hostEl()).not.toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByTestId('status').dataset.kind).toBe('error');
    expect(screen.getByTestId('status').textContent).toBe(PRINT_COPY.failed);
    expect(errors).toHaveBeenCalledWith('Print preparation failed', expect.objectContaining({ message: 'The print sheet did not lay out' }));
    expect(hostEl()).toBeNull();
    expect(printFrame()).toBeNull();
  });
});
