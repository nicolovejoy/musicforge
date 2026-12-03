import { useEffect } from 'react';
import { sanitizeFilenamePart } from '@/utils/pdfFilenameLogic';

/**
 * Sets document.title for the lifetime of the calling screen, restoring the
 * previous value on unmount.
 *
 * Why this matters for PDF export (#286: "the file names are terrible"):
 * when the user prints → "Save as PDF" (a BarStock chart through the print
 * surface, the setlist print screen), Chrome/Safari/Firefox all
 * seed the suggested filename from `document.title`, not from anything in
 * the printed DOM. Without this, every print-to-PDF was saved as
 * "MusicForge.pdf" regardless of which song or setlist was on screen.
 */
export function useDocumentTitle(title: string | undefined | null): void {
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = sanitizeFilenamePart(title, previous);
    return () => {
      document.title = previous;
    };
  }, [title]);
}
