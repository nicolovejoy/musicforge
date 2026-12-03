// The library update offer's body. Settings → Library updates is its one
// mount site, on the render switch with Google Drive connected (the on-load
// banner is gone). Import fetches Eric's zip in one tap (from the public
// bucket, with the signed route as a fallback; services/releaseDownload.ts)
// and hands it to the one bundle import path (useBundleImport). When the
// download fails, the offer reveals the fallback: the GitHub Download link
// (GitHub sends no CORS header, so the browser saves the file) and a picker
// for the saved zip. The fallback shows only after a failure. The import is asked for
// the offered release only: any other zip is refused before anything is
// written. The screen is held awake from the tap (or the chosen file) until
// the import ends. While it runs, the progress names its phase (this device,
// then Drive), and once the device copy is whole it says the charts open now
// (libraryImportProgressLogic).
import { useEffect, useState, type ChangeEvent } from 'react';
import type { SongSummary } from '@/types/catalog';
import type { LatestRelease } from '@/utils/releaseCheckLogic';
import { BundleFormatError } from '@/utils/bundle';
import { useRenderSwitch } from '@/contexts/RenderSwitchContext';
import { useBundleImport } from '@/hooks/useBundleImport';
import { downloadReleaseZip } from '@/services/releaseDownload';
import { holdScreenAwake } from '@/utils/wakeLock';
import { importKeepOpen } from '@/utils/bundleCopy';
import { isImportBusy } from '@/utils/libraryImportBusyLogic';
import {
  IMPORT_PROGRESS_START,
  importProgressAfter,
  importingLines,
  type ImportProgressState,
} from '@/utils/libraryImportProgressLogic';
import {
  LIBRARY_UPDATES_COPY as COPY,
  importOutcomeLines,
  releaseOffer,
} from './settings/libraryUpdatesCopy';

type Step =
  | { kind: 'ready'; error?: string; showFallback: boolean }
  | { kind: 'downloading' }
  | { kind: 'importing'; progress: ImportProgressState }
  | { kind: 'done'; lines: string[] };

export function LibraryOfferFlow({ release, shelf, shelfReady, onImportStart, onReady, onBusyChange }: {
  release: LatestRelease;
  shelf: readonly SongSummary[];
  /** The catalog's last fetch succeeded: the import reads the hosted holdings from the shelf. */
  shelfReady: boolean;
  /** Import tapped or a file chosen (not the Download link): a download or import of the offered release is about to run. */
  onImportStart?: () => void;
  /** The flow is back at its ready step after a failed download or import: nothing is running and no outcome is on screen. */
  onReady?: () => void;
  /** True while a download or import runs, false otherwise (and on unmount). The Settings sheet holds itself open on it. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const switchOn = useRenderSwitch();
  const importBundle = useBundleImport();
  const [step, setStep] = useState<Step>({ kind: 'ready', showFallback: false });
  const busy = isImportBusy(step.kind);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  /** Import the zip's bytes; any failure returns to the ready step with the fallback shown. */
  const importBytes = async (readBytes: () => Promise<Uint8Array>, failedLine: string) => {
    setStep({ kind: 'importing', progress: IMPORT_PROGRESS_START });
    try {
      const run = await importBundle(await readBytes(), {
        shelf,
        expectedReleaseTag: release.tag,
        onProgress: (done, total, phase) => setStep((prev) => (prev.kind === 'importing'
          ? { kind: 'importing', progress: importProgressAfter(prev.progress, done, total, phase) }
          : prev)),
      });
      setStep({ kind: 'done', lines: importOutcomeLines(run) });
    } catch (err) {
      // The bundle's own refusals (not this release, an older one, a damaged
      // file) say what is wrong; anything else gets the plain line.
      if (!(err instanceof BundleFormatError)) console.warn('Library import failed:', err);
      setStep({ kind: 'ready', showFallback: true, error: err instanceof BundleFormatError ? err.message : failedLine });
      onReady?.();
    }
  };

  const onImport = async () => {
    onImportStart?.();
    // Held until the import ends, success or failure; not on unmount, since
    // the import runs on after the offer is gone.
    const letScreenSleep = holdScreenAwake();
    try {
      setStep({ kind: 'downloading' });
      let bytes: Uint8Array;
      try {
        bytes = await downloadReleaseZip(release.tag);
      } catch (err) {
        // The bucket and the signed route both failed, or the deadline passed: the picker takes over.
        console.warn('Library download failed:', err instanceof Error ? err.message : err);
        setStep({ kind: 'ready', showFallback: true, error: COPY.downloadFailed });
        onReady?.();
        return;
      }
      await importBytes(async () => bytes, COPY.importFailedOneTap);
    } finally {
      letScreenSleep();
    }
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    onImportStart?.();
    const letScreenSleep = holdScreenAwake();
    try {
      await importBytes(async () => new Uint8Array(await file.arrayBuffer()), COPY.importFailed);
    } finally {
      letScreenSleep();
    }
  };

  // The mount site gates on the switch already; the flow does not rely on it.
  if (!switchOn) return null;

  const importing = step.kind === 'importing' ? importingLines(step.progress) : null;
  const buttonClass = 'flex-shrink-0 rounded-full border border-line-strong px-3 py-1 text-xs font-medium text-ink-strong transition-colors hover:bg-surface-hover';
  const primaryClass = 'flex-shrink-0 rounded-full bg-accent-strong px-4 py-1 text-xs font-medium text-on-accent transition-colors hover:bg-accent-press disabled:opacity-50';

  return (
    <div className="space-y-2 text-sm">
      {step.kind === 'ready' && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="flex-1 min-w-[12rem] text-ink">{releaseOffer(release.tag)}</span>
            <button
              type="button"
              disabled={!shelfReady}
              onClick={() => { void onImport(); }}
              className={primaryClass}
            >
              {COPY.importOneTap}
            </button>
          </div>
          {!shelfReady && <p className="text-xs text-ink-muted">{COPY.waitingForCatalog}</p>}
          {step.error && <p role="alert" className="text-xs text-danger">{step.error}</p>}
          {step.showFallback && (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="flex-1 min-w-[12rem] text-ink">{COPY.chooseFile}</span>
                <a
                  href={release.zipUrl}
                  target="_blank"
                  rel="noopener"
                  download
                  className={buttonClass}
                >
                  {COPY.download}
                </a>
              </div>
              <input
                type="file"
                accept=".zip,.musicforge.zip"
                aria-label={COPY.chooseFileLabel}
                disabled={!shelfReady}
                onChange={(event) => { void onFile(event); }}
                className="block w-full text-xs text-ink"
              />
            </>
          )}
        </>
      )}
      {step.kind === 'downloading' && (
        <div role="status" className="text-ink">
          <p>{COPY.downloading}</p>
          <p className="text-xs text-ink-muted">{importKeepOpen}</p>
        </div>
      )}
      {importing && (
        <div role="status" className="text-ink">
          <p>{importing.progress}</p>
          <p className="text-xs text-ink-muted">{importing.note}</p>
        </div>
      )}
      {step.kind === 'done' && (
        <div role="status" className="text-ink">
          {step.lines.map((line) => <p key={line}>{line}</p>)}
        </div>
      )}
    </div>
  );
}
