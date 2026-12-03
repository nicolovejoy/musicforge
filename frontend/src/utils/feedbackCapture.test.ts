// frontend/src/utils/feedbackCapture.test.ts
// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { buildPageCapture, OUTLINE_MAX_CHARS } from './feedbackCapture';

function makeDoc(html: string): Document {
  const doc = document.implementation.createHTMLDocument('Test');
  doc.body.innerHTML = html;
  return doc;
}

describe('buildPageCapture (#391 port)', () => {
  it('captures h1-h3 headings and the route/title', () => {
    const doc = makeDoc('<h1>Browse</h1><h2>All of Me</h2>');
    doc.title = 'MusicForge';
    const cap = buildPageCapture(doc, { pathname: '/browse' });
    expect(cap.route).toBe('/browse');
    expect(cap.title).toBe('MusicForge');
    expect(cap.outline).toContain('h1: Browse');
    expect(cap.outline).toContain('h2: All of Me');
  });

  it('excludes subtrees marked data-loop-redact', () => {
    const doc = makeDoc('<h1>Visible</h1><div data-loop-redact><h1>Hidden</h1></div>');
    const cap = buildPageCapture(doc, { pathname: '/' });
    expect(cap.outline).toContain('Visible');
    expect(cap.outline).not.toContain('Hidden');
  });

  it('excludes hidden and aria-hidden elements', () => {
    const doc = makeDoc('<h1 hidden>Nope</h1><h1 aria-hidden="true">Also nope</h1><h1>Yes</h1>');
    const cap = buildPageCapture(doc, { pathname: '/' });
    expect(cap.outline).not.toContain('Nope');
    expect(cap.outline).not.toContain('Also nope');
    expect(cap.outline).toContain('Yes');
  });

  it('joins button labels onto one line, deduped', () => {
    const doc = makeDoc('<button>Save</button><button>Save</button><button aria-label="Close">×</button>');
    const cap = buildPageCapture(doc, { pathname: '/' });
    expect(cap.outline).toContain('buttons: Save | Close');
  });

  it('caps the outline at OUTLINE_MAX_CHARS', () => {
    const headings = Array.from(
      { length: 40 },
      (_, i) => `<h1>Heading number ${i} with some extra padding text</h1>`,
    ).join('');
    const doc = makeDoc(headings);
    const cap = buildPageCapture(doc, { pathname: '/' });
    expect(cap.outline.length).toBeLessThanOrEqual(OUTLINE_MAX_CHARS);
  });
});
