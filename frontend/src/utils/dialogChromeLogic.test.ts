// @vitest-environment happy-dom
//
// #416 — the pure half of the focus trap. No listeners, no refs, no React:
// given a panel element, which of its descendants can hold focus, and which one
// comes next for a Tab / Shift+Tab. useDialogChrome is the thin shell over it.
import { describe, it, expect, afterEach } from 'vitest';
import {
  focusableWithin,
  nextFocusTarget,
  initialFocusTarget,
  menuFocusTarget,
} from './dialogChromeLogic';

afterEach(() => {
  document.body.innerHTML = '';
});

/** Build a panel from an HTML fragment and mount it, so :scope/closest work. */
function panelOf(html: string): HTMLElement {
  const panel = document.createElement('div');
  panel.innerHTML = html;
  document.body.appendChild(panel);
  return panel;
}

describe('focusableWithin', () => {
  it('returns the tabbable descendants in DOM order', () => {
    const panel = panelOf(`
      <a href="/one" id="a">one</a>
      <button id="b">two</button>
      <input id="c" />
      <select id="d"></select>
      <textarea id="e"></textarea>
      <div id="f" tabindex="0">custom</div>
    `);
    expect(focusableWithin(panel).map(el => el.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('skips disabled controls', () => {
    const panel = panelOf('<button id="a">a</button><button id="b" disabled>b</button>');
    expect(focusableWithin(panel).map(el => el.id)).toEqual(['a']);
  });

  it('skips [hidden] elements', () => {
    const panel = panelOf('<button id="a">a</button><button id="b" hidden>b</button>');
    expect(focusableWithin(panel).map(el => el.id)).toEqual(['a']);
  });

  it('skips tabindex="-1" elements', () => {
    const panel = panelOf('<button id="a">a</button><button id="b" tabindex="-1">b</button>');
    expect(focusableWithin(panel).map(el => el.id)).toEqual(['a']);
  });

  it('skips anything inside an aria-hidden ancestor', () => {
    const panel = panelOf(`
      <button id="a">a</button>
      <div aria-hidden="true"><button id="b">b</button></div>
      <div aria-hidden="false"><button id="c">c</button></div>
    `);
    expect(focusableWithin(panel).map(el => el.id)).toEqual(['a', 'c']);
  });

  it('anchors without an href are not focusable', () => {
    const panel = panelOf('<a id="a">no href</a><a id="b" href="#x">href</a>');
    expect(focusableWithin(panel).map(el => el.id)).toEqual(['b']);
  });

  it('returns an empty list for a panel with nothing focusable', () => {
    expect(focusableWithin(panelOf('<p>just words</p>'))).toEqual([]);
  });
});

describe('nextFocusTarget', () => {
  function list(): HTMLElement[] {
    const panel = panelOf('<button id="a">a</button><button id="b">b</button><button id="c">c</button>');
    return focusableWithin(panel);
  }

  it('moves forward through the list', () => {
    const items = list();
    expect(nextFocusTarget(items, items[0], false)).toBe(items[1]);
  });

  it('wraps forward from the last to the first', () => {
    const items = list();
    expect(nextFocusTarget(items, items[2], false)).toBe(items[0]);
  });

  it('moves backward through the list', () => {
    const items = list();
    expect(nextFocusTarget(items, items[2], true)).toBe(items[1]);
  });

  it('wraps backward from the first to the last', () => {
    const items = list();
    expect(nextFocusTarget(items, items[0], true)).toBe(items[2]);
  });

  it('sends an unknown current to the first going forward and the last going back', () => {
    const items = list();
    const stranger = document.createElement('button');
    expect(nextFocusTarget(items, stranger, false)).toBe(items[0]);
    expect(nextFocusTarget(items, stranger, true)).toBe(items[2]);
    expect(nextFocusTarget(items, null, false)).toBe(items[0]);
    expect(nextFocusTarget(items, null, true)).toBe(items[2]);
  });

  it('returns null for an empty list', () => {
    expect(nextFocusTarget([], null, false)).toBeNull();
    expect(nextFocusTarget([], null, true)).toBeNull();
  });

  it('returns the single entry from itself', () => {
    const panel = panelOf('<button id="only">only</button>');
    const items = focusableWithin(panel);
    expect(nextFocusTarget(items, items[0], false)).toBe(items[0]);
    expect(nextFocusTarget(items, items[0], true)).toBe(items[0]);
  });
});

describe('initialFocusTarget', () => {
  it('prefers an [autofocus] element wherever it sits', () => {
    const panel = panelOf('<button id="a">a</button><input id="b" autofocus /><button id="c">c</button>');
    expect(initialFocusTarget(panel)?.id).toBe('b');
  });

  it('falls back to the first focusable', () => {
    const panel = panelOf('<button id="a">a</button><button id="b">b</button>');
    expect(initialFocusTarget(panel)?.id).toBe('a');
  });

  it('skips a disabled first control when falling back', () => {
    const panel = panelOf('<button id="a" disabled>a</button><button id="b">b</button>');
    expect(initialFocusTarget(panel)?.id).toBe('b');
  });

  it('returns null when nothing inside can take focus — the caller focuses the panel', () => {
    expect(initialFocusTarget(panelOf('<p>just words</p>'))).toBeNull();
  });
});

// #760 — the viewers' ⋯ menu: the trigger button plus the rows it opens.
describe('menuFocusTarget', () => {
  function menuOf() {
    const root = panelOf(`
      <button id="trigger">more</button>
      <div id="menu"><button id="a">a</button><button id="b">b</button><button id="c">c</button></div>
    `);
    const trigger = root.querySelector<HTMLElement>('#trigger')!;
    const rows = focusableWithin(root.querySelector<HTMLElement>('#menu')!);
    const byId = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
    return { trigger, rows, byId };
  }

  it('ArrowDown from the trigger enters at the first row, ArrowUp at the last', () => {
    const { trigger, rows, byId } = menuOf();
    expect(menuFocusTarget('ArrowDown', false, trigger, rows, trigger)).toBe(byId('a'));
    expect(menuFocusTarget('ArrowUp', false, trigger, rows, trigger)).toBe(byId('c'));
  });

  it('arrows step through the rows and wrap, never landing on the trigger', () => {
    const { trigger, rows, byId } = menuOf();
    expect(menuFocusTarget('ArrowDown', false, trigger, rows, byId('a'))).toBe(byId('b'));
    expect(menuFocusTarget('ArrowDown', false, trigger, rows, byId('c'))).toBe(byId('a'));
    expect(menuFocusTarget('ArrowUp', false, trigger, rows, byId('a'))).toBe(byId('c'));
  });

  it('Tab and Shift+Tab cycle the trigger and the rows, so focus stays with the open menu', () => {
    const { trigger, rows, byId } = menuOf();
    expect(menuFocusTarget('Tab', false, trigger, rows, trigger)).toBe(byId('a'));
    expect(menuFocusTarget('Tab', false, trigger, rows, byId('c'))).toBe(trigger);
    expect(menuFocusTarget('Tab', true, trigger, rows, trigger)).toBe(byId('c'));
    expect(menuFocusTarget('Tab', true, trigger, rows, byId('a'))).toBe(trigger);
  });

  it('leaves arrows to a field that uses them, and other keys to everyone', () => {
    const { trigger, rows } = menuOf();
    const input = document.createElement('input');
    document.body.appendChild(input);
    expect(menuFocusTarget('ArrowDown', false, trigger, [...rows, input], input)).toBeNull();
    expect(menuFocusTarget('Enter', false, trigger, rows, trigger)).toBeNull();
    expect(menuFocusTarget('ArrowLeft', false, trigger, rows, trigger)).toBeNull();
  });

  it('an empty menu moves nothing', () => {
    const { trigger } = menuOf();
    expect(menuFocusTarget('ArrowDown', false, trigger, [], trigger)).toBeNull();
  });
});
