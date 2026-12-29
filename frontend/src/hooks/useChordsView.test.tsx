// @vitest-environment happy-dom
//
// The chords view's hook: fetch the form on demand, hold it for the open chart,
// and drop a result that arrives after the chart or the viewer moved on. The
// projection and availability rules live in utils/chordsViewLogic.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useLayoutEffect } from 'react';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';
import copy from '@/content/chordsView.json';
import { InMemoryScoreMirror, type ScoreMirror } from '@/storage/scoreMirror';
import { useChordsView } from './useChordsView';

const fetchForm = vi.fn();
const h = vi.hoisted(() => ({ chartThrows: false, contentCalls: 0 }));

vi.mock('@/services/deviceLibraryFetch', () => ({
  fetchForm: (...args: unknown[]) => fetchForm(...args),
}));

// The real logic, except that building the chart can be made to throw.
vi.mock('@/utils/chordsViewLogic', async (importActual) => {
  const actual = await importActual<typeof import('@/utils/chordsViewLogic')>();
  return {
    ...actual,
    chordsViewChart: (...args: Parameters<typeof actual.chordsViewChart>) => {
      if (h.chartThrows) throw new Error('projection failed');
      return actual.chordsViewChart(...args);
    },
    chordsViewContent: (...args: Parameters<typeof actual.chordsViewContent>) => {
      h.contentCalls += 1;
      return actual.chordsViewContent(...args);
    },
  };
});

const form = parseCoreForm(canthelp) as CoreForm;
const SHA = form.coreSha256;

interface Args {
  chartId: string | undefined;
  chartVersion: string | undefined;
  formVersions?: readonly string[];
  viewer: { kind: string; derived?: boolean; sheetReturn?: unknown } | null;
  storedLyrics?: boolean;
  mirror?: ScoreMirror | null;
}
const PDF: Args['viewer'] = { kind: 'pdf' };

function setup(initial?: Partial<Args>) {
  const switchToDerivedChart = vi.fn();
  const onUnavailable = vi.fn();
  const onLyricsChange = vi.fn();
  const hook = renderHook(
    (props: Args) => useChordsView({
      ...props,
      sheet: { songID: 'song-1', composer: 'Jerome Kern' },
      switchToDerivedChart,
      onUnavailable,
      onLyricsChange,
    }),
    { initialProps: { chartId: 'neonscribe/Can_t_Help', chartVersion: SHA, viewer: PDF, ...initial } as Args },
  );
  return { ...hook, switchToDerivedChart, onUnavailable, onLyricsChange };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  h.chartThrows = false;
  h.contentCalls = 0;
  fetchForm.mockReset();
  fetchForm.mockResolvedValue(null);
});

afterEach(cleanup);

describe('useChordsView', () => {
  it('is not available without a hosted chart id and a version, and open() does nothing', async () => {
    const { result } = setup({ chartId: 'musicforge/x' });
    expect(result.current.available).toBe(false);
    await act(async () => { result.current.open(); });
    expect(fetchForm).not.toHaveBeenCalled();
  });

  it('opens a good form once, busy in between and not after', async () => {
    const d = deferred<CoreForm | null>();
    fetchForm.mockReturnValue(d.promise);
    const { result, switchToDerivedChart, onUnavailable } = setup();
    expect(result.current.available).toBe(true);
    expect(result.current.busy).toBe(false);

    act(() => { result.current.open(); });
    expect(result.current.busy).toBe(true);
    expect(fetchForm).toHaveBeenCalledWith(SHA, expect.anything());

    await act(async () => { d.resolve(form); await d.promise; });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(switchToDerivedChart).toHaveBeenCalledTimes(1);
    expect(switchToDerivedChart.mock.calls[0][0].docId).toBe(`form:${SHA}`);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('says not available for a null form', async () => {
    fetchForm.mockResolvedValue(null);
    const { result, switchToDerivedChart, onUnavailable } = setup();
    await act(async () => { result.current.open(); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(onUnavailable).toHaveBeenCalledWith(copy.notAvailable);
    expect(switchToDerivedChart).not.toHaveBeenCalled();
  });

  it('says not available for a rejected fetch', async () => {
    fetchForm.mockRejectedValue(new Error('HTTP 500'));
    const { result, switchToDerivedChart, onUnavailable } = setup();
    await act(async () => { result.current.open(); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(onUnavailable).toHaveBeenCalledWith(copy.notAvailable);
    expect(switchToDerivedChart).not.toHaveBeenCalled();
  });

  it('says not available for a multi-score form', async () => {
    fetchForm.mockResolvedValue({ ...form, unresolved: ['multi-score'] });
    const { result, switchToDerivedChart, onUnavailable } = setup();
    await act(async () => { result.current.open(); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(onUnavailable).toHaveBeenCalledWith(copy.notAvailable);
    expect(switchToDerivedChart).not.toHaveBeenCalled();
  });

  it('openFromAddress opens a good form like open()', async () => {
    fetchForm.mockResolvedValue(form);
    const { result, switchToDerivedChart, onUnavailable } = setup();
    await act(async () => { result.current.openFromAddress(); });
    await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
    expect(switchToDerivedChart.mock.calls[0][0].docId).toBe(`form:${SHA}`);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('openFromAddress says nothing for a null form, a rejected fetch or a multi-score form', async () => {
    const outcomes: Array<() => Promise<unknown>> = [
      () => Promise.resolve(null),
      () => Promise.reject(new Error('offline')),
      () => Promise.resolve({ ...form, unresolved: ['multi-score'] }),
    ];
    for (const outcome of outcomes) {
      fetchForm.mockReset();
      fetchForm.mockImplementation(outcome);
      const { result, switchToDerivedChart, onUnavailable, unmount } = setup();
      await act(async () => { result.current.openFromAddress(); });
      await waitFor(() => expect(result.current.busy).toBe(false));
      expect(fetchForm).toHaveBeenCalledTimes(1);
      expect(switchToDerivedChart).not.toHaveBeenCalled();
      expect(onUnavailable).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('openFromAddress says nothing when building the chart throws', async () => {
    h.chartThrows = true;
    fetchForm.mockResolvedValue(form);
    const { result, switchToDerivedChart, onUnavailable } = setup();
    await act(async () => { result.current.openFromAddress(); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(switchToDerivedChart).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('openFromAddress fetches once while busy, and does nothing for a chart with no chords view', async () => {
    const d = deferred<CoreForm | null>();
    fetchForm.mockReturnValue(d.promise);
    const { result } = setup();
    act(() => { result.current.openFromAddress(); });
    act(() => { result.current.openFromAddress(); });
    expect(fetchForm).toHaveBeenCalledTimes(1);
    await act(async () => { d.resolve(form); await d.promise; });

    fetchForm.mockClear();
    const other = setup({ chartId: 'musicforge/x' });
    await act(async () => { other.result.current.openFromAddress(); });
    expect(fetchForm).not.toHaveBeenCalled();
    expect(other.onUnavailable).not.toHaveBeenCalled();
  });

  it('openFromAddress drops the result when the chart changed during the fetch', async () => {
    const d = deferred<CoreForm | null>();
    fetchForm.mockReturnValue(d.promise);
    const { result, rerender, switchToDerivedChart, onUnavailable } = setup();
    act(() => { result.current.openFromAddress(); });
    rerender({ chartId: 'neonscribe/Other', chartVersion: 'c'.repeat(64), viewer: PDF });
    await act(async () => { d.resolve(form); await d.promise; });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(switchToDerivedChart).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('fetches once for a second open() while busy', async () => {
    const d = deferred<CoreForm | null>();
    fetchForm.mockReturnValue(d.promise);
    const { result } = setup();
    act(() => { result.current.open(); });
    act(() => { result.current.open(); });
    expect(fetchForm).toHaveBeenCalledTimes(1);
    await act(async () => { d.resolve(form); await d.promise; });
  });

  it('drops the result when the chart version changed during the fetch', async () => {
    const d = deferred<CoreForm | null>();
    fetchForm.mockReturnValue(d.promise);
    const { result, rerender, switchToDerivedChart, onUnavailable } = setup();
    act(() => { result.current.open(); });
    rerender({ chartId: 'neonscribe/Other', chartVersion: 'c'.repeat(64), viewer: PDF });
    await act(async () => { d.resolve(form); await d.promise; });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(switchToDerivedChart).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
    expect(result.current.content).toBeNull();
  });

  it('drops a refusal too when the chart changed during the fetch', async () => {
    const d = deferred<CoreForm | null>();
    fetchForm.mockReturnValue(d.promise);
    const { result, rerender, switchToDerivedChart, onUnavailable } = setup();
    act(() => { result.current.open(); });
    rerender({ chartId: 'neonscribe/Other', chartVersion: 'c'.repeat(64), viewer: PDF });
    await act(async () => { d.resolve(null); await d.promise; });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(switchToDerivedChart).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('drops the result when the viewer stopped being the PDF viewer', async () => {
    const d = deferred<CoreForm | null>();
    fetchForm.mockReturnValue(d.promise);
    const { result, rerender, switchToDerivedChart, onUnavailable } = setup();
    act(() => { result.current.open(); });
    rerender({ chartId: 'neonscribe/Can_t_Help', chartVersion: SHA, viewer: { kind: 'barstock' } });
    await act(async () => { d.resolve(form); await d.promise; });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(switchToDerivedChart).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('holds the form so content shows once the viewer is the derived barstock one', async () => {
    fetchForm.mockResolvedValue(form);
    const { result, rerender } = setup();
    expect(result.current.content).toBeNull();
    await act(async () => { result.current.open(); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.content).toBeNull();
    rerender({
      chartId: 'neonscribe/Can_t_Help', chartVersion: SHA,
      viewer: { kind: 'barstock', derived: true, sheetReturn: {} },
    });
    expect(result.current.content).toMatch(/^Title: /);
  });

  it('projects the held form again only when its inputs change, not on every render', async () => {
    fetchForm.mockResolvedValue(form);
    const { result, rerender } = setup();
    await act(async () => { result.current.open(); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    const viewer = { kind: 'barstock', derived: true, sheetReturn: {} };
    const props = { chartId: 'neonscribe/Can_t_Help', chartVersion: SHA, viewer };
    rerender(props);
    const text = result.current.content;
    expect(text).toMatch(/^Title: /);
    const calls = h.contentCalls;
    rerender(props);
    rerender({ ...props });
    expect(h.contentCalls).toBe(calls);
    expect(result.current.content).toBe(text);
    act(() => { result.current.setLyrics(false); });
    expect(h.contentCalls).toBe(calls + 1);
    expect(result.current.content).not.toBe(text);
  });

  it('starts with lyrics on and setLyrics changes it', () => {
    const { result } = setup();
    expect(result.current.lyrics).toBe(true);
    act(() => { result.current.setLyrics(false); });
    expect(result.current.lyrics).toBe(false);
  });

  describe('the form held on the device', () => {
    it('opens from the held form with no network, and never says not available', async () => {
      const mirror = new InMemoryScoreMirror();
      await mirror.putForms([form]);
      fetchForm.mockRejectedValue(new Error('offline'));
      const { result, switchToDerivedChart, onUnavailable } = setup({ mirror });
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(result.current.busy).toBe(false));
      expect(fetchForm).not.toHaveBeenCalled();
      expect(switchToDerivedChart).toHaveBeenCalledTimes(1);
      expect(onUnavailable).not.toHaveBeenCalled();
    });

    it('says not available when the device holds nothing and the network is down', async () => {
      fetchForm.mockRejectedValue(new Error('offline'));
      const { result, switchToDerivedChart, onUnavailable } = setup({ mirror: new InMemoryScoreMirror() });
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(result.current.busy).toBe(false));
      expect(onUnavailable).toHaveBeenCalledWith(copy.notAvailable);
      expect(switchToDerivedChart).not.toHaveBeenCalled();
    });

    it('stores a form it fetched', async () => {
      const mirror = new InMemoryScoreMirror();
      fetchForm.mockResolvedValue(form);
      const { result, switchToDerivedChart } = setup({ mirror });
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
      expect(await mirror.getForm(SHA)).toEqual(form);
    });
  });

  describe('an older held copy whose form is missing (the current version\'s form stands in)', () => {
    const OLD = 'a'.repeat(64);
    const SHOWN = { kind: 'barstock', derived: true, sheetReturn: {} };
    const held = { chartId: 'neonscribe/Can_t_Help', chartVersion: OLD, formVersions: [OLD, SHA] };
    const onlyCurrent = (sha: string) => Promise.resolve(sha === SHA ? form : null);

    it('does not mark a form found for the row\'s own version', async () => {
      fetchForm.mockResolvedValue(form);
      const { result, rerender, switchToDerivedChart } = setup({ formVersions: [SHA, OLD] });
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
      expect(fetchForm).toHaveBeenCalledTimes(1);
      rerender({ chartId: 'neonscribe/Can_t_Help', chartVersion: SHA, formVersions: [SHA, OLD], viewer: SHOWN });
      expect(result.current.content).toMatch(/^Title: /);
      expect(result.current.fromCurrentVersion).toBe(false);
      expect(result.current.formVersion).toBeUndefined();
    });

    it('shows the current version\'s chords and marks them', async () => {
      fetchForm.mockImplementation(onlyCurrent);
      const { result, rerender, switchToDerivedChart, onUnavailable } = setup(held);
      expect(result.current.fromCurrentVersion).toBe(false);
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
      expect(fetchForm.mock.calls.map((c) => c[0])).toEqual([OLD, SHA]);
      expect(switchToDerivedChart.mock.calls[0][0].docId).toBe(`form:${SHA}`);
      expect(onUnavailable).not.toHaveBeenCalled();
      // Not marked until the chords are on screen.
      expect(result.current.fromCurrentVersion).toBe(false);
      rerender({ ...held, viewer: SHOWN });
      expect(result.current.content).toMatch(/^Title: /);
      expect(result.current.fromCurrentVersion).toBe(true);
      // The form on screen is the current version's: a Groove Sync leader names it.
      expect(result.current.formVersion).toBe(SHA);
      // Back on the sheet nothing is marked.
      rerender({ ...held, viewer: PDF });
      expect(result.current.fromCurrentVersion).toBe(false);
      expect(result.current.formVersion).toBeUndefined();
    });

    it('tries the current version when the read of the row\'s own rejects', async () => {
      fetchForm.mockImplementation((sha: string) => (sha === SHA ? Promise.resolve(form) : Promise.reject(new Error('offline'))));
      const { result, switchToDerivedChart, onUnavailable } = setup(held);
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
      expect(onUnavailable).not.toHaveBeenCalled();
    });

    it('opens from the address the same way', async () => {
      fetchForm.mockImplementation(onlyCurrent);
      const { result, rerender, switchToDerivedChart } = setup(held);
      await act(async () => { result.current.openFromAddress(); });
      await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
      rerender({ ...held, viewer: SHOWN });
      expect(result.current.fromCurrentVersion).toBe(true);
    });

    it('says not available when neither version has a form', async () => {
      fetchForm.mockResolvedValue(null);
      const { result, switchToDerivedChart, onUnavailable } = setup(held);
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(result.current.busy).toBe(false));
      expect(fetchForm.mock.calls.map((c) => c[0])).toEqual([OLD, SHA]);
      expect(onUnavailable).toHaveBeenCalledTimes(1);
      expect(onUnavailable).toHaveBeenCalledWith(copy.notAvailable);
      expect(switchToDerivedChart).not.toHaveBeenCalled();
    });

    it('does not try another version for a form that is there but cannot be drawn', async () => {
      fetchForm.mockResolvedValue({ ...form, unresolved: ['multi-score'] });
      const { result, onUnavailable } = setup({ formVersions: [SHA, OLD] });
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(result.current.busy).toBe(false));
      expect(fetchForm).toHaveBeenCalledTimes(1);
      expect(onUnavailable).toHaveBeenCalledWith(copy.notAvailable);
    });

    it('ignores a list that does not start with the open chart\'s version', async () => {
      fetchForm.mockResolvedValue(null);
      const { result } = setup({ formVersions: [OLD, 'c'.repeat(64)] });
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(result.current.busy).toBe(false));
      expect(fetchForm.mock.calls.map((c) => c[0])).toEqual([SHA]);
    });

    it('drops the held form when another chart opens', async () => {
      fetchForm.mockImplementation(onlyCurrent);
      const { result, rerender, switchToDerivedChart } = setup(held);
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
      rerender({ chartId: 'neonscribe/Other', chartVersion: 'c'.repeat(64), viewer: SHOWN });
      expect(result.current.content).toBeNull();
      expect(result.current.fromCurrentVersion).toBe(false);
    });
  });

  describe('the stored Lyrics choice', () => {
    it('opens with no lyrics when the account stored off', async () => {
      fetchForm.mockResolvedValue(form);
      const { result, switchToDerivedChart } = setup({ storedLyrics: false });
      expect(result.current.lyrics).toBe(false);
      await act(async () => { result.current.open(); });
      await waitFor(() => expect(switchToDerivedChart).toHaveBeenCalledTimes(1));
      expect(switchToDerivedChart.mock.calls[0][0].chartContent).not.toContain('^');
    });

    it('setLyrics changes the switch and tells the owner once', () => {
      const { result, onLyricsChange } = setup({ storedLyrics: false });
      act(() => { result.current.setLyrics(true); });
      expect(result.current.lyrics).toBe(true);
      expect(onLyricsChange).toHaveBeenCalledTimes(1);
      expect(onLyricsChange).toHaveBeenCalledWith(true);
    });

    it('follows a stored value that arrives after the first render, until the reader chooses', () => {
      const { result, rerender } = setup();
      expect(result.current.lyrics).toBe(true);
      rerender({ chartId: 'neonscribe/Can_t_Help', chartVersion: SHA, viewer: PDF, storedLyrics: false });
      expect(result.current.lyrics).toBe(false);
    });

    it('keeps the reader\'s choice when the stored value changes under it', () => {
      const { result, rerender } = setup();
      act(() => { result.current.setLyrics(true); });
      rerender({ chartId: 'neonscribe/Can_t_Help', chartVersion: SHA, viewer: PDF, storedLyrics: false });
      expect(result.current.lyrics).toBe(true);
    });
  });

  it('says not available and holds nothing when building the chart throws', async () => {
    h.chartThrows = true;
    fetchForm.mockResolvedValue(form);
    const { result, rerender, switchToDerivedChart, onUnavailable } = setup();
    await act(async () => { result.current.open(); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(onUnavailable).toHaveBeenCalledWith(copy.notAvailable);
    expect(switchToDerivedChart).not.toHaveBeenCalled();
    rerender({
      chartId: 'neonscribe/Can_t_Help', chartVersion: SHA,
      viewer: { kind: 'barstock', derived: true, sheetReturn: {} },
    });
    expect(result.current.content).toBeNull();
  });

  it('reads the props of the latest commit when open() runs in a layout effect', async () => {
    const NEW = 'c'.repeat(64);
    fetchForm.mockResolvedValue(null);
    const switchToDerivedChart = vi.fn();
    const onUnavailable = vi.fn();
    // A layout effect runs after the commit but before passive effects: the
    // moment a fetch resolving between the two would read the props.
    let opened = false;
    const { rerender } = renderHook(
      (props: { chartVersion: string }) => {
        const view = useChordsView({
          chartId: 'neonscribe/Can_t_Help', chartVersion: props.chartVersion, viewer: PDF,
          sheet: null, switchToDerivedChart, onUnavailable,
        });
        useLayoutEffect(() => {
          if (props.chartVersion === NEW && !opened) {
            opened = true;
            view.open();
          }
        }, [props.chartVersion, view]);
        return view;
      },
      { initialProps: { chartVersion: SHA } },
    );
    await act(async () => { rerender({ chartVersion: NEW }); });
    expect(fetchForm).toHaveBeenCalledTimes(1);
    expect(fetchForm).toHaveBeenCalledWith(NEW, expect.anything());
  });
});
