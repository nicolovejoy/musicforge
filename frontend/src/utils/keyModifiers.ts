/** True when Cmd, Ctrl or Alt/Option is held on a keyboard event (#981).
 *
 *  A bare-key shortcut (`f`, `c`, `s`, Space, an arrow) must not fire for a
 *  combination like Cmd-C, Cmd-F or Alt-Left: those belong to the browser
 *  (copy, find, back), and calling preventDefault() on them swallows the
 *  browser's action. Shift is not counted — it only changes which character
 *  the key produces (`?`, `F`), and the existing shortcuts already account for
 *  that by matching the produced key. */
export function hasCommandModifier(e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean }): boolean {
  return e.metaKey || e.ctrlKey || e.altKey;
}
