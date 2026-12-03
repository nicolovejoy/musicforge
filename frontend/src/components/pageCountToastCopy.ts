// Reader-facing copy for the page-count toast (#883), kept out of PageCountToast.tsx.

/** Shown when a multi-page chart opens: the reader is on page 1 of `numPages`. */
export const pageCountToastText = (numPages: number): string => `Page 1 of ${numPages}`;
