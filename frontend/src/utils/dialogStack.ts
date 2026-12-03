// #416/#417 — the app's one modal stack: which dialogs are open, innermost last.
//
// WHY A MODULE SINGLETON RATHER THAN REACT CONTEXT: the dialogs that need to be
// on this stack are mounted from four different owners — App.tsx, SettingsPage,
// GroupsSection's inline sub-modals, and the viewers — and nothing wraps them
// all. A provider would have to be hoisted above every one of those trees (and
// stay there), whereas a module singleton is in scope the moment a component
// imports the hook. The trade is that the stack is process-global, so tests
// must call __resetDialogStack() in afterEach.
//
// WHY THE ESCAPE LISTENER IS CAPTURE-PHASE ON `document`, AND CALLS
// stopPropagation(): PDFViewer.tsx:525 and BarstockViewer.tsx:654 register
// their keyboard routers on `window` in the BUBBLE phase. A capture-phase
// listener on `document` runs before every one of those, so stopping
// propagation there keeps Escape out of the viewers' routers while a dialog is
// open — the dialog closes and the chart underneath does not also react. It
// still runs *after* the two window-capture listeners (SearchOverlay.tsx:55,
// App.tsx:519 Spin cancel), which is why those are deliberately untouched.

export interface DialogEntry {
  /** Called when this dialog is the top of the stack and Escape is pressed. */
  onClose: () => void;
  /** The dialog's panel element, when it has one. Used only to order a dialog
   *  that contains another one — see `pushDialog`. */
  panel?: HTMLElement | null;
  /** A name for a dialog that asks about the others (see `otherDialogOpen`).
   *  Most dialogs have none. */
  id?: string;
}

const stack: DialogEntry[] = [];
const listeners = new Set<() => void>();
let listenerInstalled = false;

function notify(): void {
  // Copy first: a subscriber may unsubscribe while we are notifying.
  for (const listener of [...listeners]) listener();
}

function handleKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  const top = stack[stack.length - 1];
  if (!top) return;
  e.preventDefault();
  e.stopPropagation();
  top.onClose();
}

function installListener(): void {
  // Guarded so importing this module under vitest's default `node` environment
  // (no DOM) cannot throw.
  if (listenerInstalled || typeof document === 'undefined') return;
  document.addEventListener('keydown', handleKeyDown, true);
  listenerInstalled = true;
}

function uninstallListener(): void {
  if (!listenerInstalled || typeof document === 'undefined') return;
  document.removeEventListener('keydown', handleKeyDown, true);
  listenerInstalled = false;
}

/**
 * Register a dialog as the new innermost one. Returns its remover, which is
 * idempotent — calling it twice is a no-op, so React 18/19 StrictMode's
 * double-invoked effect cleanups cannot pop somebody else's entry.
 *
 * Ordering is by DOM containment first, arrival second: a dialog whose panel
 * CONTAINS an already-registered panel is inserted underneath it rather than on
 * top. Mount order alone would get that backwards — React runs child effects
 * before parent effects, so a dialog rendered inside another one in the same
 * pass registers first and would otherwise sit above its own container.
 */
export function pushDialog(entry: DialogEntry): () => void {
  const panel = entry.panel;
  const containedIndex = panel
    ? stack.findIndex((e) => e.panel && e.panel !== panel && panel.contains(e.panel))
    : -1;
  if (containedIndex === -1) stack.push(entry);
  else stack.splice(containedIndex, 0, entry);

  if (stack.length === 1) installListener();
  notify();

  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const index = stack.indexOf(entry);
    if (index !== -1) stack.splice(index, 1);
    if (stack.length === 0) uninstallListener();
    notify();
  };
}

/** How many dialogs are open. 0 means none. */
export function dialogDepth(): number {
  return stack.length;
}

/**
 * Is any dialog open other than the one registered under `id`? For a dialog
 * that opens by itself and must never stack on another one: it asks this
 * rather than `dialogDepth() > 0`, which its own entry would make true.
 */
export function otherDialogOpen(id: string): boolean {
  return stack.some((entry) => entry.id !== id);
}

/** The innermost open dialog, or null when nothing is open. */
export function topDialog(): DialogEntry | null {
  return stack.length > 0 ? stack[stack.length - 1] : null;
}

/**
 * Subscribe to every push and pop. Returns the unsubscribe. Shaped for
 * useSyncExternalStore (#418).
 */
export function subscribeDialogStack(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Test-only. Empties the stack, drops the DOM listener and forgets every
 * subscriber, so one test file's leaked dialog cannot reach the next test.
 */
export function __resetDialogStack(): void {
  stack.length = 0;
  listeners.clear();
  uninstallListener();
}
