import { afterEach, beforeEach } from 'vitest';

/**
 * Sets `document.fullscreenEnabled` and returns a function that puts back
 * what was there. The test DOM does not define it, and the shared viewer
 * toolbar draws its Fullscreen row only where it is true.
 */
export function setFullscreenEnabled(value: boolean | undefined): () => void {
  const own = Object.getOwnPropertyDescriptor(document, 'fullscreenEnabled');
  Object.defineProperty(document, 'fullscreenEnabled', { value, configurable: true, writable: true });
  return () => {
    if (own) Object.defineProperty(document, 'fullscreenEnabled', own);
    else delete (document as { fullscreenEnabled?: boolean }).fullscreenEnabled;
  };
}

/** `setFullscreenEnabled(value)` around every test in the calling file or describe. */
export function withFullscreenEnabled(value: boolean | undefined = true): void {
  let restore: (() => void) | null = null;
  beforeEach(() => {
    restore = setFullscreenEnabled(value);
  });
  afterEach(() => {
    restore?.();
    restore = null;
  });
}
