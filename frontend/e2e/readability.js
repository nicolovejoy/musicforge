/**
 * One readability sampler, shared by the e2e specs (`readability-sweep.spec.ts`,
 * `signup-contrast.spec.ts`) and the prod smoke (`tools/smoke/readability-sweep.mjs`).
 *
 * Plain JS on purpose: the smoke script is plain Node with no TypeScript
 * loader, and Playwright's spec loader imports a `.js` module as it is. The
 * ratio maths is NOT re-implemented here: `judgeSample` takes the exports of
 * `src/utils/contrast.ts` as an argument (the specs import it, the smoke script
 * transpiles that same file), so there is one formula.
 *
 * Two halves:
 * - `sampleReadability` runs in the page (`page.evaluate(sampleReadability, '#root')`
 *   or `locator.evaluate(sampleReadability)`). It reports raw computed colours
 *   only: each visible text's ink and the layers actually painted under it.
 * - `judgeSample` runs in Node and turns one sample into a contrast ratio.
 */

const WHITE = { r: 255, g: 255, b: 255, a: 1 };
const BLACK = { r: 0, g: 0, b: 0, a: 1 };

/**
 * Browser side. Self-contained (Playwright serialises it), so every helper
 * lives inside.
 *
 * For every visible text node under `scope` (an Element, or a selector), and
 * every text-like input, returns its text, its ink, the opacity groups the ink
 * paints inside, its font size and weight, and the paint under it.
 *
 * Not visible, so not sampled: an empty or zero-size box, a 1px box (the
 * sr-only pattern), `visibility` other than visible, a cumulative ancestor
 * opacity under 0.1, transparent ink, anything inside `svg` or `canvas`, a
 * disabled control (WCAG 1.4.3 exempts inactive UI), text clipped away by an
 * overflow ancestor, and text hidden at its centre by an opaque element painted
 * over it. `aria-hidden` and `inert` text is still painted, so it is sampled.
 *
 * The backdrop is what is painted at the text's position, not its DOM
 * ancestors: `document.elementsFromPoint` at the centre of the text's first
 * line box gives the stacking order, and every element below the text's own
 * element is reported as a layer, top first. That is what makes a pill floating
 * over a chart measure against the chart's paper. Translucent paint stacked
 * above the text (a fixed photo wash, a scrim) is reported as `overlays`, top
 * first, since it tints ink and ground alike. Adjacent text nodes are read as
 * one text (React renders `({n})` as three nodes). While sampling, a style sheet
 * forces `pointer-events: auto` so that click-through layers are hit-tested
 * too; text below the fold is scrolled to (user-scrollable containers only) and
 * every scroll position is put back before returning.
 *
 * @param {Element | string | undefined} scope
 */
export function sampleReadability(scope) {
  const root = typeof scope === 'string' || scope === undefined
    ? document.querySelector(scope ?? 'body')
    : scope;
  if (!root) return { error: `no element matches ${String(scope)}`, samples: [], skipped: {} };

  const skipped = { hidden: 0, clipped: 0, covered: 0, offscreen: 0 };
  const samples = [];
  const styleOf = (el) => getComputedStyle(el);
  const TRANSPARENT = 'rgba(0, 0, 0, 0)';

  const opacityCache = new Map();
  const opacityOf = (el) => {
    if (!el || el.nodeType !== 1) return 1;
    if (opacityCache.has(el)) return opacityCache.get(el);
    const own = Number(styleOf(el).opacity);
    const value = (Number.isFinite(own) ? own : 1) * opacityOf(el.parentElement);
    opacityCache.set(el, value);
    return value;
  };

  const describe = (el) => {
    const testId = el.getAttribute('data-testid');
    const cls = typeof el.className === 'string' ? el.className.trim().replace(/\s+/g, '.') : '';
    return `${el.tagName.toLowerCase()}${testId ? `[data-testid=${testId}]` : ''}${cls ? `.${cls}` : ''}`.slice(0, 160);
  };

  const alphaOf = (color) => {
    const m = /^rgba\([^)]*,\s*([\d.]+)\)$/.exec(color);
    return m ? Number(m[1]) : color === 'transparent' ? 0 : 1;
  };

  /** An element that paints something at a point: a background colour, a
   *  background image, or replaced content. */
  const paints = (el) => {
    if (opacityOf(el) < 0.01) return false;
    const s = styleOf(el);
    if (s.backgroundImage !== 'none') return true;
    if (alphaOf(s.backgroundColor) > 0) return true;
    return /^(IMG|VIDEO|CANVAS|IFRAME)$/.test(el.tagName);
  };

  const intersect = (a, b) => {
    const left = Math.max(a.left, b.left), top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right), bottom = Math.min(a.bottom, b.bottom);
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  };

  const isScroller = (el) => {
    const s = styleOf(el);
    const scrollY = /(auto|scroll|overlay)/.test(s.overflowY) && el.scrollHeight > el.clientHeight;
    const scrollX = /(auto|scroll|overlay)/.test(s.overflowX) && el.scrollWidth > el.clientWidth;
    return scrollY || scrollX;
  };

  /** The rect after clipping by every overflow ancestor (and the viewport). */
  const visibleRect = (rect, host, withScrollers) => {
    let r = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    for (let a = host.parentElement; a && r; a = a.parentElement) {
      if (a === document.body || a === document.documentElement) break;
      const s = styleOf(a);
      const clips = s.overflowX !== 'visible' || s.overflowY !== 'visible';
      if (!clips) continue;
      if (!withScrollers && isScroller(a)) continue;
      r = intersect(r, a.getBoundingClientRect());
    }
    if (r && withScrollers) r = intersect(r, { left: 0, top: 0, right: innerWidth, bottom: innerHeight });
    return r;
  };

  const savedScroll = new Map();
  const remember = (el) => { if (!savedScroll.has(el)) savedScroll.set(el, [el.scrollLeft, el.scrollTop]); };
  const windowScroll = [scrollX, scrollY];

  /** Bring `rectOf()`'s centre into view, scrolling only user-scrollable boxes. */
  const reveal = (host, rectOf) => {
    for (let a = host.parentElement; a; a = a.parentElement) {
      if (a === document.body || a === document.documentElement) break;
      if (!isScroller(a)) continue;
      const r = rectOf(), box = a.getBoundingClientRect();
      if (r.top < box.top || r.bottom > box.bottom) {
        remember(a);
        a.scrollTop += (r.top + r.bottom) / 2 - (box.top + box.bottom) / 2;
      }
      if (r.left < box.left || r.right > box.right) {
        remember(a);
        a.scrollLeft += (r.left + r.right) / 2 - (box.left + box.right) / 2;
      }
    }
    const r = rectOf();
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) {
      scrollBy((r.left + r.right) / 2 - innerWidth / 2, (r.top + r.bottom) / 2 - innerHeight / 2);
    }
  };

  /** The opacity groups an element paints inside, outermost first: every
   *  ancestor-or-self with opacity under 1. CSS composites each group once. */
  const groupIds = new Map();
  const groupsOf = (el) => {
    const groups = [];
    for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
      const own = Number(styleOf(a).opacity);
      if (!(own < 1)) continue;
      if (!groupIds.has(a)) groupIds.set(a, groupIds.size + 1);
      groups.unshift({ id: groupIds.get(a), opacity: own });
    }
    return groups;
  };

  const layerOf = (el) => {
    const s = styleOf(el);
    const image = s.backgroundImage;
    const photo = image.includes('url(');
    const gradient = image.includes('gradient(');
    return {
      color: s.backgroundColor,
      groups: groupsOf(el),
      ...(photo ? { photo: true } : {}),
      // Gradient stops on the same background-image paint over its photo.
      ...(gradient ? { stops: image.match(/rgba?\([^)]*\)/g) ?? [] } : {}),
      where: describe(el),
    };
  };

  /** An element painted above the text that hides it outright. */
  const hides = (el) => {
    const opacity = opacityOf(el);
    if (/^(IMG|VIDEO|CANVAS|IFRAME)$/.test(el.tagName)) return true;
    const s = styleOf(el);
    if (s.backgroundImage.includes('url(')) return opacity >= 1;
    return s.backgroundImage === 'none' && alphaOf(s.backgroundColor) * opacity >= 1;
  };

  /**
   * Layers under `host` at (x, y), top first, and any translucent layers
   * painted over it (a fixed photo wash, a scrim), also top first.
   */
  const layersAt = (host, x, y) => {
    const stack = document.elementsFromPoint(x, y);
    const at = stack.indexOf(host);
    if (at === -1) return { clipped: true };
    const overlays = [];
    for (let i = 0; i < at; i++) {
      if (!paints(stack[i])) continue;
      if (hides(stack[i])) return { covered: true };
      overlays.push(layerOf(stack[i]));
    }
    const layers = [];
    for (let i = at; i < stack.length; i++) {
      const layer = layerOf(stack[i]);
      if (!layer.photo && !layer.stops && layer.color === TRANSPARENT) continue;
      layers.push(layer);
      if (layer.photo && layer.groups.length === 0) break;
    }
    return { layers, overlays };
  };

  const hiddenByAncestry = (el) =>
    !!el.closest('svg, canvas, script, style, noscript, template, option, :disabled');

  const style = document.createElement('style');
  style.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
  document.head.append(style);
  try {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      // React splits `({count})` into three sibling text nodes: read a run of
      // adjacent text nodes as the one text a reader sees.
      let last = node;
      while (last.nextSibling?.nodeType === Node.TEXT_NODE) last = last.nextSibling;
      const first = node;
      let raw = '';
      for (let t = first; ; t = t.nextSibling) { raw += t.textContent ?? ''; if (t === last) break; }
      walker.currentNode = last;
      node = last;
      const text = raw.trim();
      let host = first.parentElement;
      while (host && styleOf(host).display === 'contents') host = host.parentElement;
      if (!text || !host) continue;
      if (hiddenByAncestry(host)) { skipped.hidden++; continue; }
      const s = styleOf(host);
      const box = host.getBoundingClientRect();
      if (s.visibility !== 'visible' || box.width <= 1 || box.height <= 1 || opacityOf(host) < 0.1 || alphaOf(s.color) === 0) {
        skipped.hidden++;
        continue;
      }
      range.setStartBefore(first);
      range.setEndAfter(last);
      const firstLine = () => Array.from(range.getClientRects()).find((r) => r.width > 0 && r.height > 0);
      const line = firstLine();
      if (!line) { skipped.hidden++; continue; }
      if (!visibleRect(line, host, false)) { skipped.clipped++; continue; }
      reveal(host, () => firstLine() ?? line);
      const shown = visibleRect(firstLine() ?? line, host, true);
      if (!shown) { skipped.offscreen++; continue; }
      const at = layersAt(host, (shown.left + shown.right) / 2, (shown.top + shown.bottom) / 2);
      if (at.clipped) { skipped.clipped++; continue; }
      if (at.covered) { skipped.covered++; continue; }
      samples.push({
        text,
        ink: s.color,
        inkGroups: groupsOf(host),
        fontSize: parseFloat(s.fontSize),
        fontWeight: Number(s.fontWeight) || 400,
        where: describe(host),
        // The sampled line's box, so a caller can tell which texts lie under
        // a given element (readability-sweep.spec.ts, the BarStock pill).
        box: { left: shown.left, top: shown.top, right: shown.right, bottom: shown.bottom },
        layers: at.layers,
        overlays: at.overlays,
      });
    }

    const TEXT_INPUT = /^(text|email|password|search|url|tel|number)$/;
    const fields = Array.from(root.querySelectorAll('input, textarea, select'));
    if (root.matches?.('input, textarea, select')) fields.unshift(root);
    for (const field of fields) {
      if (field.tagName === 'INPUT' && !TEXT_INPUT.test(field.type)) continue;
      if (hiddenByAncestry(field)) { skipped.hidden++; continue; }
      const s = styleOf(field);
      const box = field.getBoundingClientRect();
      if (s.visibility !== 'visible' || box.width <= 1 || box.height <= 1 || opacityOf(field) < 0.1) { skipped.hidden++; continue; }
      if (!visibleRect(box, field, false)) { skipped.clipped++; continue; }
      reveal(field, () => field.getBoundingClientRect());
      const shown = visibleRect(field.getBoundingClientRect(), field, true);
      if (!shown) { skipped.offscreen++; continue; }
      const at = layersAt(field, (shown.left + shown.right) / 2, (shown.top + shown.bottom) / 2);
      if (at.clipped) { skipped.clipped++; continue; }
      if (at.covered) { skipped.covered++; continue; }
      const name = field.getAttribute('placeholder') ?? field.getAttribute('aria-label') ?? field.getAttribute('name') ?? field.tagName.toLowerCase();
      const base = { inkGroups: groupsOf(field), where: describe(field), layers: at.layers, overlays: at.overlays };
      if (field.tagName === 'SELECT') {
        const chosen = field.selectedOptions?.[0]?.textContent?.trim() ?? '';
        samples.push({ ...base, text: `select ${chosen || name}`, ink: s.color, fontSize: parseFloat(s.fontSize), fontWeight: Number(s.fontWeight) || 400 });
        continue;
      }
      if (field.hasAttribute('placeholder')) {
        const ph = getComputedStyle(field, '::placeholder');
        samples.push({ ...base, text: `placeholder ${name}`, ink: ph.color, fontSize: parseFloat(ph.fontSize), fontWeight: Number(ph.fontWeight) || 400 });
      }
      samples.push({ ...base, text: `input ink ${name}`, ink: s.color, fontSize: parseFloat(s.fontSize), fontWeight: Number(s.fontWeight) || 400 });
    }
  } finally {
    style.remove();
    for (const [el, [left, top]] of savedScroll) { el.scrollLeft = left; el.scrollTop = top; }
    scrollTo(windowScroll[0], windowScroll[1]);
  }
  return { samples, skipped };
}

/**
 * Node side: one sample's contrast ratio and its AA floor.
 *
 * Paint is replayed bottom first, the way CSS composites it: the layers under
 * the text (down to the first opaque one outside any opacity group, else the
 * white canvas), the ink, then any translucent overlays above it. Once with
 * the ink and once without; the ratio is between the two results.
 *
 * - An opacity group (an element with opacity under 1) is composited once:
 *   its contents paint onto the backdrop it opened over, then the result is
 *   mixed back with that backdrop at the group's opacity. That equals CSS's
 *   transparent-buffer compositing, and it means an opacity shared by the ink
 *   and its chip is applied once, not twice.
 * - A colour layer that can paint more than one colour is a set of
 *   alternatives, and the worst combination counts: a gradient is its stops
 *   (over the element's own background colour; no parseable stop throws), and
 *   a `url(...)` photo is unknowable, so it is pure white or pure black, with
 *   any gradient stops on the same background-image painted over it.
 *
 * @typedef {{ id: number, opacity: number }} Group
 * @typedef {{ color: string, groups: Group[], photo?: boolean, stops?: string[], where: string }} Layer
 * @param {{ text: string, ink: string, inkGroups: Group[], fontSize: number, fontWeight: number, where: string, layers: Layer[], overlays?: Layer[] }} sample
 * @param {{ composite: Function, contrastRatio: Function, parseColor: Function, AA_NORMAL: number, AA_LARGE: number }} maths `src/utils/contrast.ts`
 */
export function judgeSample(sample, maths) {
  const { composite, contrastRatio, parseColor, AA_NORMAL, AA_LARGE } = maths;
  const must = (value, what) => {
    const parsed = parseColor(value);
    if (!parsed) throw new Error(`unparseable colour "${value}" for ${what} of "${sample.text}"`);
    return parsed;
  };

  /** One layer's paints, bottom first; each paint is a set of alternative colours. */
  const paintsOf = (layer) => {
    const out = [];
    const base = must(layer.color, `background (${layer.where})`);
    if (base.a > 0) out.push([base]);
    if (layer.photo) out.push([WHITE, BLACK]);
    if (layer.stops) {
      if (layer.stops.length === 0) throw new Error(`gradient with no parseable stops behind "${sample.text}" (${layer.where})`);
      out.push(layer.stops.map((stop) => must(stop, `gradient stop (${layer.where})`)));
    }
    return out;
  };
  const opaque = (paints) => paints.some((alts) => alts.every((c) => c.a >= 1));

  // Under the text: top first, down to the first opaque layer outside any group.
  const under = [];
  for (const layer of sample.layers) {
    const paints = paintsOf(layer);
    under.push({ groups: layer.groups, paints });
    if (layer.groups.length === 0 && opaque(paints)) break;
  }
  const items = [
    ...under.reverse(),
    { groups: sample.inkGroups, paints: [[must(sample.ink, 'ink')]], ink: true },
    ...(sample.overlays ?? []).map((layer) => ({ groups: layer.groups, paints: paintsOf(layer) })).reverse(),
  ];

  /** Replay `items` with one choice per paint; skip the ink for the bare ground. */
  const replay = (choice, withInk) => {
    let color = WHITE;
    const open = []; // { id, opacity, backdrop }
    const close = () => { const g = open.pop(); color = composite({ ...color, a: g.opacity }, g.backdrop); };
    let k = 0;
    for (const item of items) {
      let shared = 0;
      while (shared < open.length && shared < item.groups.length && open[shared].id === item.groups[shared].id) shared++;
      while (open.length > shared) close();
      for (const g of item.groups.slice(shared)) open.push({ ...g, backdrop: color });
      for (let p = 0; p < item.paints.length; p++, k++) {
        if (item.ink && !withInk) continue;
        color = composite(item.paints[p][choice[k]], color);
      }
    }
    while (open.length) close();
    return color;
  };

  const sizes = items.flatMap((item) => item.paints.map((alts) => alts.length));
  let ratio = Infinity;
  const choice = sizes.map(() => 0);
  for (;;) {
    ratio = Math.min(ratio, contrastRatio(replay(choice, true), replay(choice, false)));
    let i = 0;
    while (i < sizes.length && ++choice[i] === sizes[i]) choice[i++] = 0;
    if (i === sizes.length) break;
  }
  const large = sample.fontSize >= 24 || (sample.fontSize >= 18.66 && sample.fontWeight >= 700);
  return { text: sample.text, ratio, floor: large ? AA_LARGE : AA_NORMAL, large, ink: sample.ink, where: sample.where, under: sample.layers[0]?.where ?? 'canvas' };
}

/** A ratio rounded down to 2 dp, the form KNOWN_FAILURES records. */
export function floor2(ratio) {
  return Math.floor(ratio * 100) / 100;
}
