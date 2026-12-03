// #775: the app's own Print mounts the print surface in a hidden same-origin
// iframe (`iframe.print-frame`) and calls that frame's print(). happy-dom's
// frame window has no print(), so tests stub it through the contentWindow
// getter, and read the surface and fire afterprint inside the frame.
import { vi } from 'vitest';

type FrameWindow = Window & typeof globalThis & { __printFrameStubbed?: boolean };

// Read once: inside a test the descriptor's getter may be a spy.
const contentWindowGetter = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!.get!;

/**
 * Every iframe's window gets `print = () => print(win)`. The frame's own
 * HTMLImageElement (if happy-dom gives it one) delegates decode() to the top
 * window's, so a test's `HTMLImageElement.prototype.decode` spy applies.
 */
export function stubFramePrint(print: (win: Window) => void): void {
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockImplementation(function (this: HTMLIFrameElement) {
    const win = contentWindowGetter.call(this) as FrameWindow | null;
    if (win && !win.__printFrameStubbed) {
      win.__printFrameStubbed = true;
      win.print = () => print(win);
      const FrameImage = win.HTMLImageElement;
      if (FrameImage && FrameImage !== HTMLImageElement) {
        FrameImage.prototype.decode = function (this: HTMLImageElement) { return HTMLImageElement.prototype.decode.call(this); };
      }
    }
    return win;
  });
}

export const printFrame = () => document.querySelector<HTMLIFrameElement>('iframe.print-frame');
export const printFrameWindow = () => printFrame()?.contentWindow ?? null;
/** The surface inside the print frame, or null. */
export const frameSurface = () =>
  printFrame()?.contentDocument?.querySelector<HTMLElement>('[data-testid="print-surface"]') ?? null;
/** What the browser does when the frame's print sheet closes. */
export const fireFrameAfterprint = () => { printFrameWindow()?.dispatchEvent(new Event('afterprint')); };
