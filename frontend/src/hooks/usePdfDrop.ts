// PDFs dropped anywhere on the page (chart import Phase 2, Decision 14). A drag that carries files is cancelled, so a
// dropped PDF never replaces the app in the tab; what the drop does follows `pdfDropAction`. No overlay is drawn. A
// drag over a file input is the input's own: the browser hands it the files, and the action does not run.
import { useEffect, useRef } from 'react';
import type { PdfDropAction } from '@/storage/uploadAfterConnectLogic';

function carriesFiles(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  return !!types && Array.from(types).includes('Files');
}

function onFileInput(e: DragEvent): boolean {
  return e.target instanceof HTMLInputElement && e.target.type === 'file';
}

/** A file drag the page takes: it carries files and is not over a file input. */
function pageFileDrag(e: DragEvent): boolean {
  return carriesFiles(e) && !onFileInput(e);
}

export function usePdfDrop(input: {
  action: PdfDropAction;
  onFiles: (files: File[]) => void;
  onNeedsDrive: () => void;
}): void {
  // The latest action and callbacks, so the window listeners are added once.
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });

  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (pageFileDrag(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!pageFileDrag(e)) return;
      e.preventDefault();
      const { action, onFiles, onNeedsDrive } = latest.current;
      if (action === 'accept') onFiles(Array.from(e.dataTransfer?.files ?? []));
      else if (action === 'needs-drive') onNeedsDrive();
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);
}
