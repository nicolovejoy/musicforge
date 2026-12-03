// @vitest-environment jsdom
// PDFs dropped on the page (chart import Phase 2, Task 9, Decision 14): a file drag is always cancelled, so the tab
// never navigates to the file; what a drop does follows pdfDropAction.
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { usePdfDrop } from './usePdfDrop';
import type { PdfDropAction } from '@/storage/uploadAfterConnectLogic';

const f1 = new File(['%PDF'], 'One.pdf', { type: 'application/pdf' });
const f2 = new File(['%PDF'], 'Two.pdf', { type: 'application/pdf' });

/** A drag event on window (or on `target`, bubbling to window) with a dataTransfer stub; jsdom has no DataTransfer. */
function fire(type: 'drop' | 'dragover', types: string[], files: File[] = [], target: EventTarget = window): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types, files } });
  target.dispatchEvent(event);
  return event;
}

function setup(action: PdfDropAction) {
  const onFiles = vi.fn();
  const onNeedsDrive = vi.fn();
  const hook = renderHook((props: { action: PdfDropAction }) => usePdfDrop({ ...props, onFiles, onNeedsDrive }), {
    initialProps: { action },
  });
  return { onFiles, onNeedsDrive, hook };
}

describe('usePdfDrop', () => {
  it('accept hands the dropped files on and cancels the drop', () => {
    const { onFiles, onNeedsDrive } = setup('accept');
    const event = fire('drop', ['Files'], [f1, f2]);
    expect(onFiles).toHaveBeenCalledWith([f1, f2]);
    expect(onNeedsDrive).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('ignore does nothing but still cancels the drop', () => {
    const { onFiles, onNeedsDrive } = setup('ignore');
    const event = fire('drop', ['Files'], [f1, f2]);
    expect(onFiles).not.toHaveBeenCalled();
    expect(onNeedsDrive).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('needs-drive asks for Drive', () => {
    const { onFiles, onNeedsDrive } = setup('needs-drive');
    const event = fire('drop', ['Files'], [f1]);
    expect(onNeedsDrive).toHaveBeenCalledTimes(1);
    expect(onFiles).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('cancels a file dragover and leaves other drags alone', () => {
    setup('ignore');
    expect(fire('dragover', ['Files']).defaultPrevented).toBe(true);
    expect(fire('dragover', ['text/plain']).defaultPrevented).toBe(false);
    expect(fire('drop', ['text/plain']).defaultPrevented).toBe(false);
  });

  it('leaves a drop on a file input to the input: not cancelled, and the action does not run', () => {
    const { onFiles, onNeedsDrive } = setup('accept');
    const input = document.createElement('input');
    input.type = 'file';
    document.body.appendChild(input);
    try {
      expect(fire('dragover', ['Files'], [], input).defaultPrevented).toBe(false);
      const event = fire('drop', ['Files'], [f1], input);
      expect(event.defaultPrevented).toBe(false);
      expect(onFiles).not.toHaveBeenCalled();
      expect(onNeedsDrive).not.toHaveBeenCalled();
      // A drop on any other element is the page's.
      const other = document.createElement('input');
      document.body.appendChild(other);
      expect(fire('drop', ['Files'], [f1], other).defaultPrevented).toBe(true);
      expect(onFiles).toHaveBeenCalledWith([f1]);
      other.remove();
    } finally {
      input.remove();
    }
  });

  it('follows the latest action and lets go of window on unmount', () => {
    const { onFiles, hook } = setup('ignore');
    hook.rerender({ action: 'accept' });
    fire('drop', ['Files'], [f1]);
    expect(onFiles).toHaveBeenCalledWith([f1]);
    hook.unmount();
    const event = fire('drop', ['Files'], [f2]);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);
  });
});
