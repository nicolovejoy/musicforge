import navCopy from '@/content/nav.json';

/** The connect Upload a PDF started never reached Google (offline): say so, on whatever page the person is on (#1019). */
export function UploadFailedBanner({ show, onDismiss }: { show: boolean; onDismiss: () => void }) {
  if (!show) return null;
  return (
    <div role="alert" className="mb-4 flex items-center gap-3 border border-danger-line bg-danger-tint px-4 py-2.5 text-sm text-ink print:hidden">
      <span className="flex-1">{navCopy.upload.connectFailed}</span>
      <button type="button" onClick={onDismiss} aria-label={navCopy.upload.dismiss}>×</button>
    </div>
  );
}
