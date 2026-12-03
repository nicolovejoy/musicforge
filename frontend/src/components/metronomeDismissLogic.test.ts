// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  isMetronomeDismissTap,
  surfacesClosedByOpening,
  openViewerSurface,
  surfacesClosedByCovering,
  coverClosesSurfaces,
  closeViewerSurfacesOnCover,
  swallowNextClick,
  floatingSurfaceHost,
  type ViewerSurface,
} from './metronomeDismissLogic';

afterEach(() => { document.body.innerHTML = ''; });

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

describe('isMetronomeDismissTap', () => {
  it('dismisses on a tap on the chart', () => {
    const root = mount('<div id="chart"><span id="line">C</span></div>');
    expect(isMetronomeDismissTap(root.querySelector('#line'))).toBe(true);
  });

  it('keeps the panel open for a tap inside the panel', () => {
    const root = mount('<div data-metronome-panel><button id="plus">+</button></div>');
    expect(isMetronomeDismissTap(root.querySelector('#plus'))).toBe(false);
  });

  it('keeps the panel open for a tap on a viewer toolbar (its own opener lives there)', () => {
    const root = mount('<div data-viewer-toolbar><button id="metronome">M</button></div>');
    expect(isMetronomeDismissTap(root.querySelector('#metronome'))).toBe(false);
  });

  it('dismisses on a tap on the viewer Close button even though it sits in the toolbar (#658)', () => {
    const root = mount('<div data-viewer-toolbar><button id="metronome">M</button><button id="close" data-viewer-close><svg id="icon"></svg></button></div>');
    expect(isMetronomeDismissTap(root.querySelector('#close'))).toBe(true);
    expect(isMetronomeDismissTap(root.querySelector('#icon'))).toBe(true);
    expect(isMetronomeDismissTap(root.querySelector('#metronome'))).toBe(false);
  });

  it('ignores a non-element target', () => {
    expect(isMetronomeDismissTap(null)).toBe(false);
    expect(isMetronomeDismissTap(document)).toBe(false);
  });
});

describe('surfacesClosedByOpening', () => {
  it('opening the metronome closes every other surface, modals included', () => {
    expect([...surfacesClosedByOpening('metronome')].sort()).toEqual([
      'add-to-setlist', 'chart-options', 'feedback', 'follower-list', 'key-picker',
      'note-panel', 'overflow-menu', 'share-menu',
    ]);
  });

  // Final review M1: one floating surface at a time means ANY opening closes
  // every other surface — Chart Options' scrim sits under the z-70 toolbar,
  // so Add to Setlist could otherwise open over it (and, in fullscreen, the
  // key chip over Add to Setlist).
  const ALL: ViewerSurface[] = [
    'metronome', 'overflow-menu', 'note-panel', 'share-menu', 'chart-options', 'add-to-setlist',
    'feedback', 'key-picker', 'follower-list',
  ];
  for (const surface of ALL) {
    it(`opening ${surface} closes every other surface`, () => {
      expect([...surfacesClosedByOpening(surface)].sort()).toEqual(ALL.filter(s => s !== surface).sort());
    });
  }

  it('opening Add to Setlist closes Chart Options', () => {
    expect(surfacesClosedByOpening('add-to-setlist')).toContain('chart-options');
  });

  it('opening Chart Options closes Add to Setlist', () => {
    expect(surfacesClosedByOpening('chart-options')).toContain('add-to-setlist');
  });
});

describe('openViewerSurface', () => {
  it('closes the conflicting surfaces and opens the requested one', () => {
    const metronome = vi.fn();
    const overflow = vi.fn();
    openViewerSurface('overflow-menu', { metronome, 'overflow-menu': overflow });
    expect(metronome).toHaveBeenCalledWith(false);
    expect(overflow).toHaveBeenCalledWith(true);
  });

  it('skips surfaces a viewer does not have', () => {
    const metronome = vi.fn();
    expect(() => openViewerSurface('metronome', { metronome })).not.toThrow();
    expect(metronome).toHaveBeenCalledWith(true);
  });
});

describe('surfacesClosedByCovering (#841)', () => {
  it('the follower view coming up closes every surface a viewer can open', () => {
    // MUTATION GUARD: drop the portaled ones (add-to-setlist, note-panel,
    // metronome) and they float above the follower view after auto-return.
    expect([...surfacesClosedByCovering()].sort()).toEqual([
      'add-to-setlist', 'chart-options', 'feedback', 'follower-list', 'key-picker',
      'metronome', 'note-panel', 'overflow-menu', 'share-menu',
    ]);
  });
});

describe('coverClosesSurfaces (#841)', () => {
  it('closes on the rising edge only', () => {
    expect(coverClosesSurfaces(false, true)).toBe(true);
  });

  it('staying covered, staying uncovered or being uncovered closes nothing', () => {
    // Uncovered: a surface opened while the follower view is minimized stays up.
    expect(coverClosesSurfaces(true, true)).toBe(false);
    expect(coverClosesSurfaces(false, false)).toBe(false);
    expect(coverClosesSurfaces(true, false)).toBe(false);
  });
});

describe('closeViewerSurfacesOnCover (#841)', () => {
  it('closes every surface the viewer has and opens none', () => {
    const setters = {
      metronome: vi.fn(),
      'overflow-menu': vi.fn(),
      'note-panel': vi.fn(),
      'share-menu': vi.fn(),
      'chart-options': vi.fn(),
      'add-to-setlist': vi.fn(),
      feedback: vi.fn(),
    };
    closeViewerSurfacesOnCover(setters);
    for (const setter of Object.values(setters)) {
      expect(setter).toHaveBeenCalledTimes(1);
      expect(setter).toHaveBeenCalledWith(false);
    }
  });

  it('skips surfaces a viewer does not have', () => {
    const feedback = vi.fn();
    expect(() => closeViewerSurfacesOnCover({ feedback })).not.toThrow();
    expect(feedback).toHaveBeenCalledWith(false);
  });
});

describe('swallowNextClick', () => {
  // As in production: installed from a document pointerdown listener, during
  // the dismissing pointerdown's own dispatch.
  let installer: ((e: Event) => void) | null = null;
  afterEach(() => {
    if (installer) document.removeEventListener('pointerdown', installer);
    installer = null;
  });
  const installOnNextPointerDown = () => {
    installer = () => {
      swallowNextClick(document);
      document.removeEventListener('pointerdown', installer!);
    };
    document.addEventListener('pointerdown', installer);
  };
  const click = (el: Element) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event;
  };

  it('eats the click that follows the dismissing pointerdown, then lets clicks through', () => {
    const root = mount('<button id="line">C</button>');
    const line = root.querySelector('#line')!;
    const onClick = vi.fn();
    line.addEventListener('click', onClick);
    installOnNextPointerDown();
    // The pointerdown that installs the swallow must not also expire it.
    line.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const swallowed = click(line);
    expect(onClick).not.toHaveBeenCalled();
    expect(swallowed.defaultPrevented).toBe(true);
    const next = click(line);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(next.defaultPrevented).toBe(false);
  });

  it('expires at the next pointerdown, so a tap that never became a click cannot eat a later one', () => {
    const root = mount('<button id="line">C</button>');
    const line = root.querySelector('#line')!;
    const onClick = vi.fn();
    line.addEventListener('click', onClick);
    installOnNextPointerDown();
    line.dispatchEvent(new Event('pointerdown', { bubbles: true })); // installs (e.g. then a scroll, no click)
    line.dispatchEvent(new Event('pointerdown', { bubbles: true })); // a fresh tap
    const event = click(line);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);
  });

  it('expires at the next keydown, so a keyboard activation is never eaten', () => {
    const root = mount('<button id="line">C</button>');
    const line = root.querySelector('#line')!;
    const onClick = vi.fn();
    line.addEventListener('click', onClick);
    installOnNextPointerDown();
    line.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    line.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    const event = click(line);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);
  });
});

// #627: a body-level portal disappears behind a fullscreen viewer, which the
// browser promotes into the top layer. Every body-portaled floating surface
// takes its host from here.
describe('floatingSurfaceHost', () => {
  afterEach(() => { Reflect.deleteProperty(document, 'fullscreenElement'); });

  it('is the body when nothing is fullscreen', () => {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    expect(floatingSurfaceHost(document)).toBe(document.body);
  });

  it('is the fullscreen element while one is active', () => {
    const fullscreen = document.createElement('div');
    document.body.append(fullscreen);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: fullscreen });
    expect(floatingSurfaceHost(document)).toBe(fullscreen);
  });
});
