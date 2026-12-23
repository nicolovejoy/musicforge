# Plan: PR 4. BarStock gains Fullscreen

**Goal.** The BarStock viewer (and so the chords view) gets Fullscreen. The ⋯ menu shows Fullscreen or Exit Fullscreen, but only where `document.fullscreenEnabled` is true. `f` toggles fullscreen. Escape leaves fullscreen first, and a second Escape closes the chart. A docked Chart Options or metronome still sits on the right in fullscreen. Print from fullscreen prints no toolbar. There is no Download row.

**Spec.** /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/docs/superpowers/specs/2026-12-08-barstock-toolbar-pill-design.md. Read: "Fullscreen in BarStock" at line 268, Risks at lines 310 and 312, tests at lines 328 and 340, by-eye steps 8 and 9 at lines 352 and 353, and calls at lines 371 to 373. Build plan: /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/docs/superpowers/plans/2026-12-08-viewer-toolbar-pill.md, section "PR 4" (line 76).

**Worktree.** /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen, branch `web/barstock-fullscreen`, HEAD `1260ea4`. All line numbers below are as of `1260ea4`, before any edit. Inside a file, make your edits from the bottom up so the earlier line numbers stay true.

## What the code already has

- `frontend/src/components/ViewerToolbar.tsx` already renders the Fullscreen row. Line 92 is `tail.fullscreen: { active: boolean; onToggle: () => void } | null`. Line 245 gates it with `tail.fullscreen != null && !!document.fullscreenEnabled`. Lines 264 to 268 label the row "Fullscreen" or "Exit Fullscreen". `menuRows` (`frontend/src/utils/viewerToolbarLogic.ts`, lines 310 to 341) already orders it. BarStock passes `fullscreen: null` at `BarstockViewer.tsx` line 1165.
- `keyboardAction` (`frontend/src/components/pdfViewerLogic.ts`, lines 283 to 344) already decides `f`/`F` → `toggle-fullscreen`, and Escape → `close-overlay`, then `exit-fullscreen` (when `isFullscreen`), then `close`. BarStock passes `isFullscreen: false` (line 876) and drops both actions (lines 894 and 895).
- How PDFViewer.tsx does fullscreen:
  - state `isFullscreen` (line 412) and `containerRef` (line 428);
  - a `fullscreenchange` listener that sets `!!document.fullscreenElement` (lines 586 to 596);
  - `toggleFullscreen` as a `useCallback` on `[isFullscreen]`, which calls `containerRef.current?.requestFullscreen()` or `document.exitFullscreen()` and logs `'Fullscreen error:'` (lines 660 to 670);
  - `exitFullscreen` as a plain async function, guarded on `document.fullscreenElement`, which logs `'Exit fullscreen error:'` (lines 677 to 685);
  - a key handler that switches `exit-fullscreen` / `toggle-fullscreen` (lines 762 to 770), with deps at line 781;
  - `tail.fullscreen: { active: isFullscreen, onToggle: toggleFullscreen }` (line 1346);
  - the root `<div ref={containerRef} … className="fixed inset-0 bg-white z-50">` (line 1216), with the inner `pdf-chart-region` (`absolute inset-0 flex flex-col`, `style={{ right: split ? panelWidth : undefined }}`, lines 1225 to 1228). The panels are siblings after the region (lines 1655 to 1717).
- `floatingSurfaceHost(document)` (`metronomeDismissLogic.ts` line 59) returns `document.fullscreenElement ?? document.body` at render. The callers must re-render on `fullscreenchange`; the fullscreen state does this. BarStock portals the metronome overlay (`Metronome.tsx` line 771), AddToSetlistModal (`BarstockViewer.tsx` line 1195) and SetlistNotePanel this way. The docked Chart Options (`chartOptions/ChartOptionsFrame.tsx` line 57, `fixed inset-y-0 right-0 z-50`) is not portaled; it stays inside the root.
- Print: the toolbar's Print calls `useBarstockPrint.handlePrint`. That draws page images and prints a hidden iframe (`PrintSurface.tsx` lines 91 to 112), so only the frame's document prints. The raster host is appended to `document.body`, off-screen; it is laid out even while the viewer is fullscreen.
- Test helper: `frontend/src/test/fullscreenEnabled.ts` exports `setFullscreenEnabled(value)`, which returns a restore function, and `withFullscreenEnabled(value = true)`, which adds a beforeEach and afterEach pair. The test DOM leaves `document.fullscreenEnabled` undefined, so no existing BarStock test sees a Fullscreen row.

## Sharing: yes, a small and safe lift

The PDF code is about 30 lines of browser glue with no decisions in it; the decisions are already in `keyboardAction` and `menuRows`. It moves into `frontend/src/hooks/useViewerFullscreen.ts`. Both viewers call it.

The PDF behaviour stays the same: the same state source, the same toggle on `isFullscreen`, the same guard and the same log messages. The one difference is that `exit` becomes a stable `useCallback` and is added to the PDF key effect's deps. That adds a dependency that never changes, so behaviour does not change. No new `*Logic.ts` is needed, because the hook holds no pure decision.

## What hangs on the BarStock root today (`BarstockViewer.tsx`)

- Line 1075: the root class carries `flex flex-col pt-[env(safe-area-inset-top)] print:pt-0`. Line 1076 adds `pl-/pr-[env(safe-area-inset-left/right)]` on a phone. Line 1081 sets `style={split ? { right: panelWidth } : undefined}`. Comments at lines 1062 to 1067 (#728), 1069 to 1074 (#1142) and 1078 to 1080 say why.
- In-flow children that rely on the root's flex column and padding: `BarstockPagedBody` (`flex-1 min-h-0 relative`, `BarstockPagedBody.tsx` line 286) and the phone dock (lines 1285 to 1304).
- Absolute children that rely on the root's box, which today is inset by the panel:
  - ViewerToolbar's wrapper (top `calc(env(safe-area-inset-top, 0px) + 1.5rem)`);
  - the note badge (line 1214, `VIEWER_NOTE_BADGE_PLACE`);
  - `PageCountToast` (absolute inset-0 z-30);
  - `BeatPulseOverlay`, `BeatIndicatorDots`, `CountInOverlay`;
  - the transition overlay (lines 1382 to 1389).
- The floating metronome anchor (line 1310, `fixed bottom-4 z-50`, `right: panelWidth + floatingControlInset(…)`) is viewport-fixed and does not depend on the root.
- Comments to update: lines 451 to 454 ("the root takes a right inset"), 985 and 986 ("the root's inset width"), and 894.
- Tests that read the root:
  - `BarstockViewer.paged.test.tsx`: lines 267 to 270 and 276 to 278 (safe-area classes on the root), and lines 910 to 968 (`root().style.right` in the split describe).
  - `BarstockViewer.autoHide.test.tsx` line 413 (`closest('.z-40')`). It still passes, because the root keeps `z-40`.
  - `frontend/e2e/readability-sweep.spec.ts` line 588 expects the ground under the icons to be `div[barstock-viewer-root]`. Its sampler skips elements with no painted background (line 550), so the region must paint no background.
  - Specs that find the h1 inside `barstock-viewer-root`: `viewer-note-mark` 47, `viewer-toolbar-widths` 310 and 506, `barstock-paged-setlist-note` 62. They still pass, because the region is a descendant.
  - `ui/adoption.test.tsx` needs `data-ground="studio"` in the file, which stays on the root.
- `frontend/e2e/landscape-split-view.spec.ts` lines 174 to 222 cover the BarStock docked split by the sheet's box, not the root, so they still pass. `frontend/e2e/viewer-toolbar-widths.spec.ts` lines 104 to 111 expect Fullscreen only for `format === 'standard'`.

## Global Constraints (binding on every task)

- Web only (the React app in `frontend/`). No Backend.
- Never `cd`. Use absolute paths and `git -C /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen`. No shell variables and no loops; one literal command per call.
- Unit tests: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- <file relative to frontend/>`.
- Type check: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend exec -- tsc -b /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend`. It must exit 0.
- Lint is a gate: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend run lint`. No new errors.
- Pure logic goes in `*Logic.ts` / `*Helpers.ts`; components stay thin shells.
- Chrome over a chart stays translucent. Do not deepen any backdrop.
- The accessible names "Chart Options" and "Chart Viewing Options" each belong to exactly one element. Add no element with either name.
- Playwright runs headless on Edge (the config's `channel: 'msedge'`). Never use `--headed`, `--debug`, `--ui` or `PWDEBUG`. When it starts its own server, use port 5191 (never 5173 or 5180): `env PLAYWRIGHT_PORT=5191 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend run test:e2e -- <spec paths>`.
- Commit messages start with "Web: " and are one plain sentence saying what a user sees. End each with a blank line and then `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Commit with `git -C … commit -m "<sentence>" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"`. Do not push. Do not merge.
- Known unrelated failure: `src/hooks/useIncludeStamp.import.test.tsx` fails on a laptop only.

---

### Task 1: A shared fullscreen hook, adopted by the PDF viewer with no change in behaviour

**Files**
- Create `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/hooks/useViewerFullscreen.ts`.
- Create `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/hooks/useViewerFullscreen.test.tsx`.
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/components/PDFViewer.tsx`, lines 412, 428, 586 to 596, 660 to 685 and 781, plus one import.

**Test first.** Write `useViewerFullscreen.test.tsx`:

```tsx
// @vitest-environment happy-dom
//
// Element fullscreen for the chart viewers (the PDF viewer and the BarStock
// viewer). The test DOM has no fullscreen, so the document's side and the
// element's are stubbed per test, the way a browser behaves.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useViewerFullscreen } from './useViewerFullscreen';

let element: Element | null = null;
let exitFullscreen = vi.fn(async () => {});
let own: { element?: PropertyDescriptor; exit?: PropertyDescriptor } = {};

function restore(key: 'fullscreenElement' | 'exitFullscreen', desc: PropertyDescriptor | undefined) {
  if (desc) Object.defineProperty(document, key, desc);
  else Reflect.deleteProperty(document, key);
}

beforeEach(() => {
  element = null;
  own = {
    element: Object.getOwnPropertyDescriptor(document, 'fullscreenElement'),
    exit: Object.getOwnPropertyDescriptor(document, 'exitFullscreen'),
  };
  exitFullscreen = vi.fn(async () => {
    element = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });
});

afterEach(() => {
  restore('fullscreenElement', own.element);
  restore('exitFullscreen', own.exit);
  vi.restoreAllMocks();
});

/** An element whose requestFullscreen makes it the fullscreen element, as a browser does. */
function target() {
  const el = document.createElement('div');
  const request = vi.fn(async () => {
    element = el;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.defineProperty(el, 'requestFullscreen', { configurable: true, value: request });
  return { el, request };
}

describe('useViewerFullscreen', () => {
  it('starts out of fullscreen', () => {
    const { el } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    expect(result.current.isFullscreen).toBe(false);
  });

  it('toggle puts the element in fullscreen, and isFullscreen follows fullscreenchange', async () => {
    const { el, request } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.toggle(); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBe(el);
    expect(result.current.isFullscreen).toBe(true);
  });

  it('toggle in fullscreen leaves it', async () => {
    const { el, request } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.toggle(); });
    await act(async () => { await result.current.toggle(); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(result.current.isFullscreen).toBe(false);
  });

  it('follows a fullscreen the browser leaves on its own (its own Escape)', async () => {
    const { el } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.toggle(); });
    act(() => {
      element = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(result.current.isFullscreen).toBe(false);
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  it('exit leaves fullscreen only when something is in it', async () => {
    const { el } = target();
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.exit(); });
    expect(exitFullscreen).not.toHaveBeenCalled();
    await act(async () => { await result.current.toggle(); });
    await act(async () => { await result.current.exit(); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(result.current.isFullscreen).toBe(false);
  });

  it('a refused request is logged, not thrown', async () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'requestFullscreen', {
      configurable: true,
      value: vi.fn(async () => { throw new TypeError('not allowed'); }),
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useViewerFullscreen({ current: el }));
    await act(async () => { await result.current.toggle(); });
    expect(error).toHaveBeenCalledWith('Fullscreen error:', expect.any(TypeError));
    expect(result.current.isFullscreen).toBe(false);
  });

  it('stops listening on unmount', () => {
    const remove = vi.spyOn(document, 'removeEventListener');
    const { el } = target();
    const { unmount } = renderHook(() => useViewerFullscreen({ current: el }));
    unmount();
    expect(remove).toHaveBeenCalledWith('fullscreenchange', expect.any(Function));
  });
});
```

Run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- src/hooks/useViewerFullscreen.test.tsx`. Expected: it fails because `./useViewerFullscreen` cannot be resolved.

**Implementation.** Write `useViewerFullscreen.ts`:

```ts
import { useCallback, useEffect, useState, type RefObject } from 'react';

/**
 * Element fullscreen for a chart viewer (the PDF viewer and the BarStock
 * viewer). The element in `ref` is the one that goes fullscreen: the viewer's
 * root. The browser pins a fullscreen element to the screen edges, so a docked
 * panel's inset lives on an inner chart region, never on that root.
 *
 * `isFullscreen` follows `fullscreenchange`, including a fullscreen the browser
 * leaves on its own, so a viewer that portals to `floatingSurfaceHost`
 * re-renders as the host changes. The decisions are elsewhere: `f` toggles and
 * Escape leaves fullscreen before it closes the chart (`keyboardAction`); the
 * ⋯ row shows only where `document.fullscreenEnabled` is true (ViewerToolbar).
 */
export function useViewerFullscreen(ref: RefObject<HTMLElement | null>) {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleFullscreenChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggle = useCallback(async () => {
    try {
      if (!isFullscreen) {
        await ref.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.error('Fullscreen error:', err);
    }
  }, [isFullscreen, ref]);

  const exit = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.error('Exit fullscreen error:', err);
    }
  }, []);

  return { isFullscreen, toggle, exit };
}
```

Edit `PDFViewer.tsx`, from the bottom up:
1. Line 781, the keyboard effect's deps: after `toggleFullscreen,` add `exitFullscreen,`.
2. Delete lines 660 to 685. That is the whole `const toggleFullscreen = useCallback(…)` block, the comment at lines 672 to 676 ("Hoisted above the keyboard-shortcuts effect…"), and the `const exitFullscreen = async () => {…};` block.
3. Delete lines 586 to 596 (the comment `// Fullscreen change listener` and its `useEffect`).
4. Right after line 428 (`const containerRef = useRef<HTMLDivElement>(null);`), insert:
   ```ts
   // Element fullscreen, shared with BarstockViewer: this root goes fullscreen;
   // the docked inset lives on the inner chart region (pdf-chart-region) below.
   const { isFullscreen, toggle: toggleFullscreen, exit: exitFullscreen } = useViewerFullscreen(containerRef);
   ```
5. Delete line 412 (`const [isFullscreen, setIsFullscreen] = useState(false);`).
6. Add `import { useViewerFullscreen } from '@/hooks/useViewerFullscreen';` beside the other `@/hooks/…` imports (for example next to `useWakeLock`).

Leave lines 762 to 770 (`exitFullscreen();` and `toggleFullscreen();`) and line 1346 as they are.

**Commands and expected results**
- `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- src/hooks/useViewerFullscreen.test.tsx`: 7 pass.
- `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- src/components/PDFViewer`: every PDFViewer test file passes, including `PDFViewer.download.test.tsx` "follows fullscreen in and out while open" (around line 959), `PDFViewer.sharedToolbar.test.tsx` "Fullscreen" (line 205) and `PDFViewer.fixedToolbar.test.tsx`.
- The type check exits 0. Lint shows no new errors.

**Commit:** `Web: The PDF viewer's Fullscreen works as before, now through one fullscreen hook the BarStock viewer can share.`

---

### Task 2: The BarStock viewer's docked inset moves from its root to an inner chart region

Nothing changes on screen. After this, the root can become the fullscreen element.

**Files**
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/components/BarstockViewer.paged.test.tsx`, lines 264 to 280 and 910 to 968.
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/components/BarstockViewer.tsx`, lines 451 to 454, 985 and 986, 1058 to 1082, 1326 to 1328 and 1379 to 1391.

**Test first.** In `BarstockViewer.paged.test.tsx`:

(a) Replace lines 264 to 270, the end of the test "at 390 by 844 (phone)…", with:
```ts
    // The chart region keeps the body and the dock inside the safe area
    // (notch, status bar); the root, the element that goes fullscreen, carries
    // no inset. The floating toolbar keeps its controls clear of a notch on its
    // own; the DOM cannot evaluate env(), so this pins the values.
    const region = body.closest('[data-testid="barstock-chart-region"]') as HTMLElement;
    expect(region.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(region.className).toContain('pl-[env(safe-area-inset-left)]');
    expect(region.className).toContain('pr-[env(safe-area-inset-right)]');
    const root = region.closest('[data-testid="barstock-viewer-root"]') as HTMLElement;
    expect(root.className).not.toContain('safe-area-inset');
    expect(within(region).getByTestId('barstock-phone-dock')).toBeTruthy();
```

(b) Replace the whole test at lines 273 to 280 with:
```ts
  it('at 1024 by 768 (iPad): the strip under the status bar is the root\'s own opaque ground, and the toolbar starts below it (#1142)', () => {
    setViewport(1024, 768);
    renderChart();
    const root = screen.getByTestId('barstock-viewer-root');
    const region = screen.getByTestId('barstock-chart-region');
    expect(region.parentElement).toBe(root);
    // The region pads the strip and paints nothing, so the root's bg-deep is
    // what shows there; it sets no layer, so it makes no stacking context.
    expect(root.className.split(/\s+/)).toContain('bg-deep');
    expect(region.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(region.className).not.toContain('safe-area-inset-left');
    expect(region.className.split(/\s+/).some(c => /^bg-/.test(c))).toBe(false);
    expect(region.className.split(/\s+/).some(c => /^z-/.test(c))).toBe(false);
    expect(region.contains(screen.getByTestId('barstock-toolbar'))).toBe(true);
    expectToolbarPlace();
  });
```

(c) Replace the whole describe at lines 910 to 968 with:
```ts
describe('BarstockViewer paged mode: landscape split (#660)', () => {
  const root = () => document.querySelector<HTMLElement>('[data-testid="barstock-viewer-root"]')!;
  const region = () => document.querySelector<HTMLElement>('[data-testid="barstock-chart-region"]')!;
  const overlay = () => document.querySelector('[data-metronome-overlay]');

  it('iPad landscape: the metronome docks and the chart region takes a 420px right inset; the root, the fullscreen element, takes none', () => {
    setViewport(1180, 820);
    renderChart();
    expect(region().style.right).toBe('');
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlay()!.getAttribute('data-docked')).toBe('true');
    expect(region().style.right).toBe('420px');
    expect(root().style.right).toBe('');
    // A tap on the chart is not a dismissal (ruling 2).
    fireEvent.pointerDown(screen.getByTestId('barstock-paged-body'));
    expect(overlay()).not.toBeNull();
    expect(region().style.right).toBe('420px');
    // Escape closes it and the inset goes.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(overlay()).toBeNull();
    expect(region().style.right).toBe('');
  });

  it('the toolbar, the page and the badge are inside the region; docked Chart Options is beside it, inside the root', () => {
    setViewport(1180, 820);
    renderChart();
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    const frame = document.querySelector<HTMLElement>('[data-chart-options-frame]')!;
    for (const id of ['barstock-toolbar', 'barstock-paged-body', 'barstock-note-badge']) {
      expect(region().contains(screen.getByTestId(id)), id).toBe(true);
    }
    expect(region().contains(frame)).toBe(false);
    expect(root().contains(frame)).toBe(true);
  });

  it('Chart Options docks and stays open across a key tap (ruling 5)', () => {
    setViewport(1180, 820);
    const onKeyChange = vi.fn();
    renderChart({ onKeyChange });
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    const frame = document.querySelector('[data-chart-options-frame]')!;
    expect(frame.getAttribute('data-docked')).toBe('true');
    expect(region().style.right).toBe('420px');
    expect(root().style.right).toBe('');
    fireEvent.click(within(frame as HTMLElement).getByText('G'));
    expect(onKeyChange).toHaveBeenCalledWith('G');
    expect(document.querySelector('[data-chart-options-frame]')).not.toBeNull();
    expect(screen.getByText('Your view')).toBeTruthy();
    // The viewer Close dismisses it first (#658).
    fireEvent.click(closeButton());
    expect(document.querySelector('[data-chart-options-frame]')).toBeNull();
    expect(region().style.right).toBe('');
  });

  it('portrait is unchanged: the panel floats, no inset, a tap outside closes it', () => {
    setViewport(768, 1024);
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlay()!.getAttribute('data-docked')).toBeNull();
    expect(region().style.right).toBe('');
    fireEvent.pointerDown(document.body);
    expect(overlay()).toBeNull();
    fireEvent.click(document.body); // spend swallowNextClick
  });

  it('a wide, short desktop window is a phone (#728) and, being landscape at ≥1000px, still docks the panel (#660)', () => {
    setViewport(1180, 560);
    renderChart();
    expect(screen.getByTestId('barstock-paged-body').getAttribute('data-phone-layout')).toBe('true');
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlay()!.getAttribute('data-docked')).toBe('true');
    expect(region().style.right).toBe('420px');
    expect(root().style.right).toBe('');
    // The phone dock is in the region, so it narrows with the page.
    expect(region().contains(screen.getByTestId('barstock-phone-dock'))).toBe(true);
  });
});
```

Run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- src/components/BarstockViewer.paged.test.tsx`. Expected: the edited tests fail. No `barstock-chart-region` exists yet, so `closest(...)` returns null or `getByTestId` throws.

**Implementation in `BarstockViewer.tsx`** (bottom up):

1. Cut lines 1379 to 1391. That runs from the comment `{/* Another chart loading in place of this one (a version swap)…` through `<p role="status" data-testid="viewer-transition-status" …>`. Paste them right after line 1326, which closes the `{!phoneLayout && metronome.sessionActive && …}` floating control block. Then, still before line 1328 (`{showMetronomeOverlay && (`), add:
   ```tsx
      </div>
      {/* End of the chart region. The panels below float over it, or dock
          beside it (#660, `docked`); they are fixed, so the region's inset
          does not move them. */}
   ```
   The floating metronome anchor stays where it is, inside the region, with its `fixed` class and `right: panelWidth + floatingControlInset(…)`. MetronomeOverlay, ChartOptionsModal, the print status toast, the notice dock, ShareLinkStatusDock, `{printSurface}` and FeedbackModal stay after the region, inside the root. Do not re-indent the moved or wrapped children; PDFViewer does not either.

2. Replace lines 1058 to 1082 (the root's opening tag) with:
   ```tsx
    <div
      ref={containerRef}
      inert={covered || undefined}
      data-ground="studio"
      data-testid="barstock-viewer-root"
      // The root is the element that goes fullscreen. The browser pins a
      // fullscreen element to the screen edges, so the docked inset (#660)
      // and the safe-area padding live on the chart region inside it. #1142:
      // the strip under the status bar is this root's own opaque ground
      // (bg-deep): the region pads it and paints nothing, and nothing with a
      // backdrop-filter may sit in it. The toolbar pill sits below the strip
      // and carries no blur. The PDF viewer keeps the same strip.
      className="fixed inset-0 z-40 bg-deep print:static print:block print:bg-white"
    >
      {/* #660: the chart region, as the PDF viewer's pdf-chart-region.
          Everything that belongs to the chart (the toolbar, the badge, the
          page, the dock, the beat visuals, the floating control) lives inside
          it, so a docked panel on the right pushes all of it left by the
          region's right inset. #728: on a phone the in-flow children (the page
          body, the dock) stay inside the safe area, so a notch or the status
          bar never covers a column once the toolbar has faded (`index.html`
          sets viewport-fit=cover); the body measures its own box, so the inset
          sits here, outside it. The toolbar and the badge are absolute and set
          their own place below the safe area. No layer and no background: the
          region makes no stacking context (the toolbar's z-30 and Chart
          Options' z-50 still meet in the root's), and the root's ground shows
          through it. */}
      <div
        data-testid="barstock-chart-region"
        className={`absolute inset-0 flex flex-col pt-[env(safe-area-inset-top)] print:static print:block print:pt-0${
          phoneLayout ? ' pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]' : ''
        }`}
        style={split ? { right: panelWidth } : undefined}
      >
   ```

3. Lines 985 and 986: change the comment to `// #660: the pill's budget is the chart region (its right inset is the docked panel), not the window; panelWidth is 0 when not split.`

4. Lines 451 to 454: change "the root takes a right inset of the panel's width" to "the chart region (not the root, which is the fullscreen element) takes a right inset of the panel's width".

Do not give the region a `z-*`, `bg-*`, `transform`, `filter` or `opacity` class.

**Commands and expected results**
- `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- src/components/BarstockViewer`: all BarstockViewer test files pass, including `BarstockViewer.autoHide.test.tsx` line 413 (`.z-40`) and the floating control inset cases (paged test lines 357 to 378, `64px` and `16px`).
- `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- src/components/ui/adoption.test.tsx src/components/chartSwitcher.test.tsx`: pass.
- The type check exits 0. Lint shows no new errors.
- `env PLAYWRIGHT_PORT=5191 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend run test:e2e -- e2e/landscape-split-view.spec.ts e2e/barstock-paged-viewer.spec.ts e2e/barstock-phone-pages.spec.ts e2e/notch-top-controls.spec.ts e2e/viewer-toolbar-tap-to-hide.spec.ts e2e/studio-ground.spec.ts e2e/chords-view.spec.ts`: all pass. If the same spec already failed at `1260ea4`, report it and do not fix it.
- `env PLAYWRIGHT_PORT=5191 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend run test:e2e -- e2e/readability-sweep.spec.ts -g "BarStock pill"`: passes, and the ground under the icons still reads `div[barstock-viewer-root]` over the studio ground.

**Commit:** `Web: The BarStock viewer looks the same, and a docked Chart Options or metronome still pushes the chart left, now from an inner chart region.`

---

### Task 3: BarStock gains Fullscreen in ⋯, on `f` and on Escape

**Files**
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/components/BarstockViewer.paged.test.tsx`: add an import, and append a new describe after the split describe (the one that Task 2 rewrote, which began at line 910).
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/components/BarstockViewer.tsx`: imports (around line 64), line 213, lines 845 to 930 and line 1165.
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/utils/viewerToolbarLogic.test.ts`, lines 362 to 369.

**Test first.** Add `import { setFullscreenEnabled, withFullscreenEnabled } from '@/test/fullscreenEnabled';` to the paged test's imports. Then append:

```ts
// PR 4 of the toolbar pill plan: Fullscreen in BarStock, as in the PDF viewer.
// The root goes fullscreen; the docked inset stays on the chart region.
describe('BarstockViewer: Fullscreen', () => {
  withFullscreenEnabled();
  const root = () => screen.getByTestId('barstock-viewer-root');
  const region = () => screen.getByTestId('barstock-chart-region');
  let element: Element | null = null;
  let exitFullscreen = vi.fn(async () => {});
  let own: { element?: PropertyDescriptor; exit?: PropertyDescriptor } = {};
  const restoreOwn = (key: 'fullscreenElement' | 'exitFullscreen', desc: PropertyDescriptor | undefined) => {
    if (desc) Object.defineProperty(document, key, desc);
    else Reflect.deleteProperty(document, key);
  };

  beforeEach(() => {
    element = null;
    own = {
      element: Object.getOwnPropertyDescriptor(document, 'fullscreenElement'),
      exit: Object.getOwnPropertyDescriptor(document, 'exitFullscreen'),
    };
    exitFullscreen = vi.fn(async () => {
      element = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });
  });

  afterEach(() => {
    restoreOwn('fullscreenElement', own.element);
    restoreOwn('exitFullscreen', own.exit);
  });

  /** The root's requestFullscreen, as a browser's: it becomes the fullscreen element and the change fires. */
  const stubRequest = () => {
    const el = root();
    const request = vi.fn(async () => {
      element = el;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    Object.defineProperty(el, 'requestFullscreen', { configurable: true, value: request });
    return request;
  };
  const openMenu = () => {
    fireEvent.click(screen.getByLabelText('More options'));
    return screen.getByLabelText('More options').closest('[data-overflow-menu]')!.lastElementChild as HTMLElement;
  };
  const enterFromMenu = async () => {
    const request = stubRequest();
    const menu = openMenu();
    await act(async () => { fireEvent.click(within(menu).getByRole('button', { name: 'Fullscreen' })); });
    return request;
  };

  it('⋯ has Fullscreen and no Download, and Fullscreen puts the viewer root into fullscreen', async () => {
    renderChart();
    const request = stubRequest();
    const menu = openMenu();
    expect(within(menu).queryByRole('button', { name: /^(Download|Share)$/ })).toBeNull();
    await act(async () => { fireEvent.click(within(menu).getByRole('button', { name: 'Fullscreen' })); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBe(root());
  });

  it('in fullscreen the row reads Exit Fullscreen, and it leaves fullscreen', async () => {
    renderChart();
    await enterFromMenu();
    const menu = openMenu();
    expect(within(menu).queryByRole('button', { name: 'Fullscreen' })).toBeNull();
    await act(async () => { fireEvent.click(within(menu).getByRole('button', { name: 'Exit Fullscreen' })); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBeNull();
  });

  it('f enters fullscreen; Escape leaves it first and a second Escape closes the chart', async () => {
    const onClose = vi.fn();
    renderChart({ onClose });
    const request = stubRequest();
    await act(async () => { fireEvent.keyDown(window, { key: 'f' }); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBe(root());
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.fullscreenElement).toBeNull();
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a second f leaves fullscreen', async () => {
    renderChart();
    stubRequest();
    await act(async () => { fireEvent.keyDown(window, { key: 'f' }); });
    await act(async () => { fireEvent.keyDown(window, { key: 'F' }); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBeNull();
  });

  it('where the browser has no element fullscreen (an iPhone), ⋯ has no Fullscreen row', () => {
    const restore = setFullscreenEnabled(false);
    try {
      renderChart();
      const menu = openMenu();
      expect(within(menu).getByRole('button', { name: 'Send feedback' })).toBeTruthy();
      expect(within(menu).queryByRole('button', { name: 'Fullscreen' })).toBeNull();
    } finally {
      restore();
    }
  });

  it('docked in fullscreen: Chart Options sits on the right inside the fullscreen root, and the region, not the root, takes the inset', async () => {
    setViewport(1180, 820);
    renderChart();
    await enterFromMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    const frame = document.querySelector<HTMLElement>('[data-chart-options-frame]')!;
    expect(frame.getAttribute('data-docked')).toBe('true');
    expect(root().contains(frame)).toBe(true);
    expect(region().style.right).toBe('420px');
    expect(root().style.right).toBe('');
  });

  it('in fullscreen the metronome portals into the fullscreen root and docks', async () => {
    setViewport(1180, 820);
    renderChart();
    await enterFromMenu();
    fireEvent.click(screen.getByLabelText('Metronome'));
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay.getAttribute('data-docked')).toBe('true');
    expect(overlay.parentElement).toBe(root());
    expect(region().style.right).toBe('420px');
  });
});
```

In `viewerToolbarLogic.test.ts`, replace lines 362 to 369 with the following. These pin BarStock's new shape and keep the no-fullscreen case:
```ts
    it('BarStock\'s shape: Fullscreen, no download, edit details or edit songs', () => {
      expect(menuRows({ ...everything, download: false, editDetails: false, editSongs: false })).toEqual([
        'prevSong', 'nextSong', 'divider',
        'listen', 'versions', 'divider',
        'fullscreen', 'feedback', 'divider',
        'delete',
      ]);
    });

    it('a browser with no element fullscreen: no Fullscreen row', () => {
      expect(menuRows({ ...everything, fullscreen: false, download: false, editDetails: false, editSongs: false })).toEqual([
        'prevSong', 'nextSong', 'divider',
        'listen', 'versions', 'divider',
        'feedback', 'divider',
        'delete',
      ]);
    });
```

Run `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- src/components/BarstockViewer.paged.test.tsx`. Expected: the new describe fails, with no "Fullscreen" row and `f` doing nothing; the iPhone case passes. The two `menuRows` cases pass at once, because `menuRows` is unchanged.

**Implementation in `BarstockViewer.tsx`:**

1. Line 1165, inside `tail={{…}}`: replace `fullscreen: null,` with:
   ```tsx
          // Shown only where the browser offers element fullscreen
          // (ViewerToolbar reads document.fullscreenEnabled; an iPhone has none).
          fullscreen: { active: isFullscreen, onToggle: toggleFullscreen },
   ```
   Leave `download: null,` unchanged; there is no Download in BarStock.

2. Lines 894 and 895: replace the comment and the `if` with `if (result.action === 'none') return;`.

3. Line 876: `isFullscreen: false,` becomes `isFullscreen,`.

4. In the `switch (result.action)` (lines 897 to 929), add after the `case 'close-overlay':` block:
   ```ts
      case 'exit-fullscreen':
        void exitFullscreen();
        break;
      case 'toggle-fullscreen':
        void toggleFullscreen();
        break;
   ```

5. Lines 845 to 848, the comment: after "Left/Right turn pages and fall through to the neighbouring setlist song at the edges." add "`f` toggles fullscreen, and Escape leaves fullscreen before it closes the chart."

6. After line 213 (`const containerRef = useRef<HTMLDivElement>(null);`) insert:
   ```ts
  // Element fullscreen, shared with the PDF viewer: the root goes fullscreen,
  // and the docked inset lives on the inner chart region (barstock-chart-region),
  // since the browser pins a fullscreen element to the screen edges. The state
  // re-renders the viewer on fullscreenchange, so the portaled surfaces
  // (floatingSurfaceHost) follow it into and out of fullscreen.
  const { isFullscreen, toggle: toggleFullscreen, exit: exitFullscreen } = useViewerFullscreen(containerRef);
   ```

7. Add `import { useViewerFullscreen } from '@/hooks/useViewerFullscreen';` beside `import { useViewerChrome } from '@/hooks/useViewerChrome';` (line 64).

**Commands and expected results**
- `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test -- src/components/BarstockViewer.paged.test.tsx src/utils/viewerToolbarLogic.test.ts`: all pass.
- `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend test`: the whole suite passes, except the known laptop-only `useIncludeStamp.import.test.tsx`.
- The type check exits 0. Lint shows no new errors.

**Commit:** `Web: The BarStock viewer and the chords view have Fullscreen in ⋯ where the browser offers it, f toggles it, and Escape leaves it before it closes the chart.`

---

### Task 4: Browser pins for BarStock Fullscreen: docked Chart Options, Escape, and Print

**Files**
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/e2e/landscape-split-view.spec.ts`: add an import, and add a test inside the describe at lines 174 to 222.
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/e2e/barstock-print.spec.ts`: add an import, and append a describe after line 632.
- Edit `/Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/e2e/viewer-toolbar-widths.spec.ts`, lines 104 to 111.

Tasks 1 to 3 already hold the implementation. These are pins, and each should pass on its first run. If one fails, debug the viewer and do not loosen the test. If the chart closes on the first Escape, stop and report it (see Picks, item 10).

**Tests to write.**

(a) `landscape-split-view.spec.ts`: add `import { showViewerToolbar } from './viewerChrome.js';` after line 3. Inside `test.describe('BarStock paged viewer, iPad landscape (1180×820)…', …)`, after the test that ends at line 221, add:
```ts
  test('Fullscreen from ⋯: Chart Options still docks on the right, Escape leaves fullscreen, a second Escape closes the chart', async ({ page }) => {
    await openBarstock(page, IPAD_LANDSCAPE);
    const fullscreenId = () => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid') ?? null);
    // A real click: requestFullscreen needs the user's gesture.
    await showViewerToolbar(page);
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    await expect.poll(fullscreenId).toBe('barstock-viewer-root');
    // Measured in fullscreen, in case the window took the screen's size.
    const size = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));

    await tapToolbar(page, 'Chart Options');
    const frame = chartOptionsFrame(page);
    await expect(frame).toHaveAttribute('data-docked', 'true');
    await expectDockedColumn(page, frame.locator(':scope > div'), size);
    // The chart region gives up the panel's width; the pill's Close is left of the panel.
    const chartRegion = (await page.getByTestId('barstock-chart-region').boundingBox())!;
    expect(Math.round(chartRegion.width)).toBe(size.width - PANEL_WIDTH);
    const close = (await page.locator('[data-viewer-close]').boundingBox())!;
    expect(Math.round(close.x + close.width)).toBeLessThanOrEqual(size.width - PANEL_WIDTH);
    await expect.poll(async () => {
      const sheet = (await page.locator('.sbv-page-wrap').boundingBox())!;
      return Math.round(sheet.x + sheet.width) <= size.width - PANEL_WIDTH;
    }).toBe(true);

    // Chart Options' own X closes it; the viewer stays fullscreen.
    await frame.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(frame).toHaveCount(0);
    expect(await fullscreenId()).toBe('barstock-viewer-root');
    // ⋯ now reads Exit Fullscreen.
    const more = page.getByRole('button', { name: 'More options', exact: true });
    await tapToolbar(page, 'More options');
    await expect(page.getByRole('button', { name: 'Exit Fullscreen', exact: true })).toBeVisible();
    await tapToolbar(page, 'More options');
    await expect(more).toHaveAttribute('aria-expanded', 'false');

    // Escape leaves fullscreen and leaves the chart open; the next one closes it.
    await page.keyboard.press('Escape');
    await expect.poll(fullscreenId).toBeNull();
    await expect(page.getByTestId('barstock-viewer-root')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('barstock-viewer-root')).toHaveCount(0);
  });
```

(b) `barstock-print.spec.ts`: add `import { showViewerToolbar } from './viewerChrome.js';` after line 9. Append at the end of the file:
```ts
test.describe('Print from fullscreen (BarStock Fullscreen)', () => {
  test('Print in fullscreen prints the page images and no toolbar, and the viewer stays fullscreen', async ({ page }) => {
    await openSong(page, PRINT_SONG, { size: LANDSCAPE });
    await showViewerToolbar(page);
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    const fullscreenId = () => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid') ?? null);
    await expect.poll(fullscreenId).toBe('barstock-viewer-root');

    await page.getByLabel('Print', { exact: true }).dispatchEvent('click');
    await expect.poll(() => printCalls(page), { timeout: 20_000 }).toBe(1);
    await expect(printDoc(page).locator(`${SURFACE} .print-surface-page img`).first()).toBeAttached();
    const { inkShare } = pngInkShares(Buffer.from(await firstImagePng(page), 'base64'));
    expect(inkShare, 'the first printed image has ink on it').toBeGreaterThan(MIN_INK_SHARE);
    // The printed document is the frame's: no app, no toolbar.
    await expect(printDoc(page).locator('#root')).toHaveCount(0);
    await expect(printDoc(page).locator('[data-viewer-toolbar]')).toHaveCount(0);
    await expect(printDoc(page).getByTestId('barstock-toolbar')).toHaveCount(0);
    expect(await fullscreenId()).toBe('barstock-viewer-root');
  });
});
```

(c) `viewer-toolbar-widths.spec.ts`: change the comment at line 104 to `// ⋯ always holds Fullscreen (both viewers, where the browser has it), Listen and Send feedback.` Replace lines 109 to 111 (the `if (format === 'standard') { … }` block) with:
```ts
      await expect(page.getByRole('button', { name: 'Fullscreen', exact: true })).toBeVisible();
```

**Commands and expected results**
- `env PLAYWRIGHT_PORT=5191 npm --prefix /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend run test:e2e -- e2e/landscape-split-view.spec.ts e2e/barstock-print.spec.ts e2e/viewer-toolbar-widths.spec.ts e2e/viewer-overlay-layering.spec.ts`: all pass. `viewer-overlay-layering` covers the PDF viewer's fullscreen after Task 1's refactor.
- Lint ignores `e2e/**`. The type check: run it anyway; it exits 0.

**Commit:** `Web: Fullscreen in the BarStock viewer is checked in the browser: Chart Options still docks on the right, Escape leaves fullscreen first, and Print from fullscreen prints no toolbar.`

---

## By-eye steps

Do these on prod after the merge, in order. Each step says where to start.

1. **Fullscreen from ⋯.**
   - Steps: on a laptop in Chrome or Edge, open https://www.musicforge.org. Open any LilyPond chart (one with a key chip), tap ⋯, then tap "Chord chart" to reach the chords view. Tap ⋯ again, then tap Fullscreen.
   - Pass: the chart fills the whole screen, and ⋯ now reads Exit Fullscreen. Press Escape once: the screen leaves fullscreen and the chart stays open. Press Escape again: the chart closes.
   - Fail: ⋯ has no Fullscreen row; or the first Escape closes the chart; or the chart closes and the screen stays black or fullscreen.
2. **The `f` key.**
   - Steps: same as step 1 up to the chords view. Click once on the chart so the page has focus, then press `f`.
   - Pass: the chart goes fullscreen. Press `f` again and it leaves fullscreen, with the chart still open.
   - Fail: nothing happens, or `f` closes the chart.
3. **Print from fullscreen.**
   - Steps: same as step 1 up to fullscreen. Tap ⋯ (or the Print button if it is in the pill), then tap Print.
   - Pass: "Preparing…" shows, then the print preview shows the chart's pages with no toolbar, pill, Close or ⋯ on them. Cancel the print and the chart is still there.
   - Fail: the toolbar is printed, the preview is blank, or nothing happens.
4. **Docked Chart Options in fullscreen.**
   - Steps: on a laptop browser window at least 1000 px wide and wider than it is tall, open https://www.musicforge.org, open any chart and switch to the chords view as in step 1. Enter Fullscreen from ⋯, then tap the key chip.
   - Pass: Chart Options opens as a full-height column on the right edge of the screen. The chart, the pill and the red Close all sit left of it. A tap on a key changes the chart and keeps the panel open. A tap on the chart closes the panel and the chart widens again, still in fullscreen.
   - Fail: Chart Options is missing or opens behind the chart; the pill or Close sits under the panel; or the panel's opening leaves fullscreen.
5. **Docked metronome in fullscreen.**
   - Steps: same setup as step 4. In fullscreen, tap Metronome, press Play, then close the panel with its X.
   - Pass: the panel docks on the right while open. With it closed and playing, the small round metronome control sits at the bottom right and the chart keeps time.
   - Fail: the metronome panel does not show in fullscreen, or the small control is missing or off screen.
6. **iPhone.**
   - Steps: on an iPhone in Safari, open https://www.musicforge.org, open a chart in the chords view as in step 1, and tap ⋯.
   - Pass: there is no Fullscreen row, and the other rows are as before.
   - Fail: a Fullscreen row that does nothing.

## Picks to confirm

1. **A shared hook.** I lifted fullscreen into `frontend/src/hooks/useViewerFullscreen.ts`, used by both viewers. In the PDF viewer the only change is that `exitFullscreen` becomes a stable callback and joins the key effect's deps.
2. **No new `*Logic.ts`.** The decisions stay in `keyboardAction` (`pdfViewerLogic.ts`) and `menuRows` (`viewerToolbarLogic.ts`). The hook is browser glue.
3. **The region's name and look.** It is called `barstock-chart-region`, after `pdf-chart-region`. It has no background and no z-index, so it makes no stacking context and the readability sweep's ground sampler still finds the root under the icons.
4. **Where the padding goes.** The safe-area padding (the top inset on every layout, left and right on a phone) moves from the root to the region. The root keeps `fixed inset-0 z-40 bg-deep`, `data-ground="studio"`, the ref, `inert` and its testid. I read #1142 as still met: the strip under the status bar is still the root's own opaque ground.
5. **The floating metronome control stays as it is.** It keeps `fixed` with `right: panelWidth + floatingControlInset(…)`, as the spec's risk line names. I did not switch it to the PDF viewer's `absolute` inside the region.
6. **What sits where.** The panels, toasts, ShareLinkStatusDock, FeedbackModal and `printSurface` become siblings after the region, as in the PDF viewer. The transition overlay and its status line move into the region, so they keep covering only the chart's part.
7. **`f` without fullscreen.** `f` behaves as in the PDF viewer even where `document.fullscreenEnabled` is false: the request fails quietly and is logged. The other choice is to leave `f` to the browser there, as BarStock does today.
8. **Things outside the viewer are hidden in fullscreen.** The Groove Sync follower view and any App-level toast outside the viewer root sit behind a fullscreen viewer. The PDF viewer already behaves this way, and I have not addressed it.
9. **Cmd+P in fullscreen is not pinned.** Only the toolbar's Print path is pinned, which prints the hidden frame. A browser-started print (Cmd+P) hides `#root` through `body.print-surface-open`. I did not check how a top-layer fullscreen element prints in that case.
10. **Escape in a real browser.** A real browser usually spends the first Escape on leaving fullscreen itself. The viewer is safe if the key never reaches the page, and safe if it arrives while the state still says fullscreen. It is not safe if the browser sends the key after `fullscreenchange`: then the chart would close. The PDF viewer shares this, and by-eye step 1 checks it. If the e2e shows it, stop and report rather than adding a timer guard.
11. **Pins beyond the spec.** The spec asks for one Playwright pin (Fullscreen, Escape, docked Chart Options). I added two more: Print from fullscreen in the browser, and the widths spec expecting Fullscreen in both viewers.
12. **One logic test renamed.** In `viewerToolbarLogic.test.ts`, the case "BarStock's shape: no fullscreen…" now has Fullscreen in BarStock's shape, and a separate no-fullscreen case is added.
13. **No docs changes.** None of the tasks updates `docs/decisions.md` or the build plan's PR 4 section.

### Critical Files for Implementation
- /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/components/BarstockViewer.tsx
- /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/components/PDFViewer.tsx
- /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/hooks/useViewerFullscreen.ts (new)
- /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/src/components/BarstockViewer.paged.test.tsx
- /Users/nico/src/musicforge/.claude/worktrees/barstock-fullscreen/frontend/e2e/landscape-split-view.spec.ts
