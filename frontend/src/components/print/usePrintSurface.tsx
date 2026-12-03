/**
 * #753: one print path for every viewer. `print({ content, objectUrls })`
 * mounts `PrintSurface` with `content` in a hidden same-origin iframe (#775:
 * WebKit defers a top-document print() while any request is in flight),
 * waits a frame and for every <img> in it to decode, then calls the frame's
 * `print()`. Render the returned `surface` anywhere in the caller's tree (it
 * portals into the frame, or to <body>).
 *
 * A frame job's surface stays mounted — hidden on screen — until one of
 * two things happens (`printSurfaceTransition`): the next job starts, or
 * the caller calls `release()` before drawing one; or the caller unmounts.
 * Never on a timer: on iOS `window.print()` returns before the print sheet
 * has built its preview, and a torn-down surface prints blank. Nor on the
 * frame's `afterprint` (#852): iPad Safari fires it while the sheet is still
 * drawing the page images, so a frame torn down there printed a blank page.
 * The job is told `afterprint` (the print watch reads it) and the frame
 * stays. Nor on a browser-started print once it has printed (#856): the
 * document surface mounts beside the kept frame, so two can be up at once.
 * Teardown removes the frame (or takes the body class off) and revokes the
 * job's object URLs.
 *
 * The promise resolves once `window.print()` has returned (or on afterprint,
 * where print() blocks). It rejects if the surface could not be prepared (an
 * image failed to decode, print() threw) — tearing it down at once — or with
 * `name: 'AbortError'` if a newer job, `release()`, an unmount or the job's
 * own `signal` replaced it before it printed.
 *
 * The job's `signal` (#867) is its per-job cancel: aborting it tears down
 * that job's frame only while it is still preparing, so its print() is never
 * called. Unlike `release()` it never touches a frame that has printed or a
 * browser print that took the job over (#777).
 *
 * `adoptBrowserPrint(content)` serves a print the browser started (Cmd+P, its
 * menu), from a `beforeprint` listener: when nothing is mounted, or only a
 * frame job that has printed (kept beneath it, #856), it mounts
 * `content` in the top document, with `body.print-surface-open`,
 * synchronously (`flushSync`, so the browser's snapshot sees it),
 * never calls print(), and ends on afterprint like any job. Content that must
 * load asynchronously (the PDF viewer's page images) cannot use it.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { PrintSurface, type PrintSurfaceTarget } from './PrintSurface';
import type { PrintWatchExtra, PrintWatchPhase } from './printWatch';
import {
  PRINT_SURFACE_IDLE,
  PRINT_SURFACE_PAGE_CLASS,
  decodeImages,
  openPrintSurface,
  printSurfaceTransition,
  printThenClose,
  type PrintSurfaceEvent,
  type PrintSurfaceHandle,
  type PrintSurfaceState,
  type PrintSurfaceTransition,
} from './printSurfaceLogic';

export interface PrintJob {
  content: ReactNode;
  /** Object URLs the content uses; revoked when the surface is torn down. */
  objectUrls?: readonly string[];
  /**
   * Progress for the print watch (`printWatch.ts`): `decoded`, `print-called`,
   * `print-returned`, `beforeprint`, then `afterprint`; or `fail` with the reason.
   * A frame kept past its afterprint says `released` when it is torn down.
   */
  onPhase?: (phase: PrintWatchPhase, extra?: PrintWatchExtra) => void;
  /** #867: aborting it cancels this job if it has not printed yet (see above). */
  signal?: AbortSignal;
}

export interface UsePrintSurface {
  /** The mounted surface, or null. Render it in the caller's tree. */
  surface: ReactNode;
  print: (job: PrintJob) => Promise<void>;
  /**
   * Tears down any mounted surface now (revoking its URLs). Call before
   * drawing the next job's pages so two jobs' images are never held at once.
   */
  release: () => void;
  /**
   * For a `beforeprint` the app did not start: mounts `content` now, with the
   * body class, and ends on afterprint. Returns false (and does nothing) when
   * a surface is already printing, or after unmount. Otherwise `'kept'` when a
   * printed frame stays mounted beneath it (#856; the print watch's late
   * report), `'fresh'` when nothing printed was kept.
   */
  adoptBrowserPrint: (content: ReactNode) => AdoptResult;
  /** True while a surface is mounted (preparing, printing, or printed and kept until the next Print or unmount). */
  active: boolean;
}

/** What `adoptBrowserPrint` did: mounted over a kept printed frame, mounted with none, or nothing. */
export type AdoptResult = 'kept' | 'fresh' | false;

interface ActiveJob {
  id: number;
  handle: PrintSurfaceHandle;
  resolve: () => void;
  reject: (err: unknown) => void;
  settled: boolean;
  /** Drops the afterprint listener once print() has been called. */
  cancelAfterprint: (() => void) | null;
  onPhase: PrintJob['onPhase'] | null;
  /** Set at afterprint on a kept frame: tells the job's watch when the frame goes (`released`). */
  onReleased: (() => void) | null;
  /** Drops the job's abort-signal listener (#867). */
  cancelAbort: (() => void) | null;
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message || err.name : String(err);
}

/** Resolves (no error) or rejects the job's promise, once. */
function settle(job: ActiveJob, error?: unknown): void {
  if (job.settled) return;
  job.settled = true;
  if (error === undefined) job.resolve(); else job.reject(error);
}

function cancelledError(): Error {
  const err = new Error('Print was cancelled');
  err.name = 'AbortError';
  return err;
}

interface MountedSurface {
  id: number;
  content: ReactNode;
  target: PrintSurfaceTarget;
}

export function usePrintSurface(): UsePrintSurface {
  // At most two: a document job and the printed frame kept beneath it (#856).
  const [mounted, setMounted] = useState<readonly MountedSurface[]>([]);
  const stateRef = useRef<PrintSurfaceState>(PRINT_SURFACE_IDLE);
  const jobsRef = useRef(new Map<number, ActiveJob>());
  const seqRef = useRef(0);
  const unmountedRef = useRef(false);
  // True inside our own print() call on the frame. Chrome runs print()
  // synchronously, so a top-window beforeprint raised then can only be the
  // frame's own (if a browser ever mirrors it up): never one to adopt (#777).
  const inPrintCallRef = useRef(false);

  const dispatch = useCallback((event: PrintSurfaceEvent, error?: unknown): PrintSurfaceTransition => {
    const transition = printSurfaceTransition(stateRef.current, event);
    stateRef.current = transition.next;
    const jobs = jobsRef.current;
    if (event.type === 'afterprint' && transition.next.phase === 'printed' && transition.next.jobId === event.jobId) {
      const job = jobs.get(event.jobId);
      if (job) {
        // #852: the print is over but the frame and its URLs stay.
        job.cancelAfterprint = null; // its listener has run and removed itself
        const onPhase = job.onPhase;
        onPhase?.('afterprint');
        job.onPhase = null; // the frame going later is news only to the watch's late window
        job.onReleased = onPhase ? () => onPhase('released') : null;
      }
    }
    const teardown = (id: number) => {
      const job = jobs.get(id);
      if (!job) return;
      jobs.delete(id);
      job.cancelAbort?.();
      job.cancelAbort = null;
      const cancelAfterprint = job.cancelAfterprint;
      job.cancelAfterprint = null;
      cancelAfterprint?.(); // its afterprint dispatch for this job is now a no-op
      job.handle.close();
      job.onReleased?.();
      if (event.type === 'afterprint') { job.onPhase?.('afterprint'); settle(job); }
      else if (event.type === 'fail') { job.onPhase?.('fail', { reason: reasonOf(error) }); settle(job, error); }
      else settle(job, cancelledError());
      if (!unmountedRef.current) setMounted(m => m.filter(s => s.id !== id));
    };
    if (transition.teardown !== null) teardown(transition.teardown);
    if (transition.teardownKept !== undefined) teardown(transition.teardownKept);
    return transition;
  }, []);

  const print = useCallback((job: PrintJob) => new Promise<void>((resolve, reject) => {
    // The caller unmounted (or gave up) while its pages were drawn: no surface, no body class.
    if (unmountedRef.current || job.signal?.aborted) {
      for (const url of job.objectUrls ?? []) URL.revokeObjectURL(url);
      reject(cancelledError());
      return;
    }
    const id = ++seqRef.current;
    dispatch({ type: 'start', jobId: id }); // replaces (tears down) every mounted job first
    const signal = job.signal;
    const onAbort = () => { dispatch({ type: 'cancel', jobId: id }); };
    signal?.addEventListener('abort', onAbort, { once: true });
    jobsRef.current.set(id, {
      id,
      handle: openPrintSurface(null, job.objectUrls ?? []),
      resolve,
      reject,
      settled: false,
      cancelAfterprint: null,
      onPhase: job.onPhase ?? null,
      onReleased: null,
      cancelAbort: signal ? () => signal.removeEventListener('abort', onAbort) : null,
    });
    setMounted(m => [...m, { id, content: job.content, target: 'frame' }]);
  }), [dispatch]);

  const release = useCallback(() => { dispatch({ type: 'release' }); }, [dispatch]);

  const adoptBrowserPrint = useCallback((content: ReactNode): AdoptResult => {
    if (unmountedRef.current || inPrintCallRef.current) return false;
    const id = seqRef.current + 1;
    // Takes over a frame job still preparing (#777): dispatch tears it down
    // (settled as cancelled) before the document surface mounts below. A
    // printed frame stays mounted beneath it (#856).
    const transition = dispatch({ type: 'adopt', jobId: id });
    if (transition.next.phase !== 'printing' || transition.next.jobId !== id) return false;
    seqRef.current = id;
    const onAfterprint = () => { dispatch({ type: 'afterprint', jobId: id }); };
    window.addEventListener('afterprint', onAfterprint);
    jobsRef.current.set(id, {
      id,
      handle: openPrintSurface(document.body),
      resolve: () => {},
      reject: () => {},
      settled: true, // no caller is waiting on a browser-started print
      cancelAfterprint: () => window.removeEventListener('afterprint', onAfterprint),
      onPhase: null,
      onReleased: null,
      cancelAbort: null,
    });
    flushSync(() => setMounted(m => [...m, { id, content, target: 'document' }]));
    return transition.next.keptFrame !== undefined ? 'kept' : 'fresh';
  }, [dispatch]);

  const onReady = useCallback(async (id: number, root: HTMLDivElement, win: Window) => {
    const job = jobsRef.current.get(id);
    if (!job) return;
    try {
      await decodeImages(root.querySelectorAll('img'));
      await win.document.fonts?.ready;
      if (jobsRef.current.get(id) !== job) return; // replaced or unmounted while decoding (already settled)
      job.onPhase?.('decoded');
      if (!dispatch({ type: 'ready', jobId: job.id }).print) return;
      // Printing now: an abort can no longer cancel it (#867).
      job.cancelAbort?.();
      job.cancelAbort = null;
      if (win !== window) {
        // The frame's title seeds "Save as PDF"'s filename (#286): the song's,
        // set on the top document by the sheet.
        win.document.title = document.title;
        // The frame's own beforeprint: the top window's (printWatch) may not fire.
        win.addEventListener('beforeprint', () => job.onPhase?.('beforeprint'), { once: true });
      }
      job.onPhase?.('print-called', {
        pages: root.querySelectorAll(`.${PRINT_SURFACE_PAGE_CLASS}`).length,
        chars: (root.textContent ?? '').length,
        images: root.querySelectorAll('img').length,
        attached: root.isConnected,
      });
      inPrintCallRef.current = true;
      try {
        job.cancelAfterprint = printThenClose(win, () => { dispatch({ type: 'afterprint', jobId: job.id }); });
      } finally {
        inPrintCallRef.current = false;
      }
      job.onPhase?.('print-returned');
      settle(job);
    } catch (err) {
      dispatch({ type: 'fail', jobId: job.id }, err);
    }
  }, [dispatch]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      dispatch({ type: 'release' });
    };
  }, [dispatch]);

  const onError = useCallback((id: number, err: unknown) => {
    dispatch({ type: 'fail', jobId: id }, err);
  }, [dispatch]);

  // Newest first, so a commit that removes both (a document sheet and the
  // kept frame beneath it, #856) runs their effect cleanups last-in,
  // first-out: each sheet's useDocumentTitle restores the title it found,
  // and the app's comes back last. React does not move a keyed portal, so
  // the kept frame's iframe is never re-inserted (which would reload it).
  const surface = mounted.length > 0
    ? (
      <>
        {[...mounted].reverse().map(m => (
          <PrintSurface
            key={m.id}
            target={m.target}
            onReady={(root, win) => { void onReady(m.id, root, win); }}
            onError={err => onError(m.id, err)}
          >
            {m.content}
          </PrintSurface>
        ))}
      </>
    )
    : null;

  return { surface, print, release, adoptBrowserPrint, active: mounted.length > 0 };
}
