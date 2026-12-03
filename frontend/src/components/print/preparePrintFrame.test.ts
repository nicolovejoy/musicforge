// @vitest-environment happy-dom
//
// #775: the print frame's document. It carries the app's readable styles as
// text (no <link>, so no load in the frame), the <html> attributes and the
// base print styles, and is written once per iframe.
import { afterEach, describe, expect, it } from 'vitest';
import { PRINT_FRAME_BASE_CSS, openPrintSurface, preparePrintFrame, PRINT_SURFACE_BODY_CLASS } from './printSurfaceLogic';

function frameIn(host: Document): HTMLIFrameElement {
  const frame = host.createElement('iframe');
  host.body.appendChild(frame);
  return frame;
}

afterEach(() => {
  document.body.innerHTML = '';
  document.head.querySelectorAll('style[data-test]').forEach(s => s.remove());
  document.documentElement.removeAttribute('data-theme');
});

describe('preparePrintFrame', () => {
  it('copies the host styles as text, the <html> attributes and the base print styles, and starts no load', () => {
    const style = document.createElement('style');
    style.dataset.test = '';
    style.textContent = '.mm-sheet { color: red; }';
    document.head.appendChild(style);
    document.documentElement.setAttribute('data-theme', 'dark');

    const { doc, win } = preparePrintFrame(frameIn(document), document);
    expect(win).toBeTruthy();
    expect(doc.documentElement.getAttribute('data-theme')).toBe('dark');
    const css = Array.from(doc.head.querySelectorAll('style'), s => s.textContent ?? '');
    expect(css.some(c => c.includes('.mm-sheet'))).toBe(true);
    expect(css.at(-1)).toBe(PRINT_FRAME_BASE_CSS);
    expect(PRINT_FRAME_BASE_CSS).toContain('@page { size: letter; margin: 0.5in; }');
    expect(doc.querySelectorAll('link, script, img')).toHaveLength(0);
    expect(doc.body.children).toHaveLength(0);
  });

  it('a second call for the same iframe returns the first document unchanged', () => {
    const frame = frameIn(document);
    const first = preparePrintFrame(frame, document);
    first.doc.body.appendChild(first.doc.createElement('div'));
    const second = preparePrintFrame(frame, document);
    expect(second).toBe(first);
    expect(second.doc.body.children).toHaveLength(1);
  });
});

describe('openPrintSurface(null)', () => {
  it('a frame surface adds no body class and still revokes its URLs once', () => {
    const revoked: string[] = [];
    const handle = openPrintSurface(null, ['blob:a'], url => revoked.push(url));
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    handle.close();
    handle.close();
    expect(revoked).toEqual(['blob:a']);
  });
});
