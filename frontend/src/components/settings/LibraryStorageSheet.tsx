// Settings → Library and storage: where the user's library lives (Google
// Drive), how it is kept current (Library updates, on the render switch) and
// what this device holds of it (Offline charts). Each section gates itself:
// Google Drive shows for every signed-in account, Library updates only on the
// render switch with Drive connected; settingsPageLogic's librarySummary names the same set on the
// row. The sections moved here from the Account
// sheet and the Settings page unchanged.
import { useState } from 'react';
import type { SongSummary } from '@/types/catalog';
import { closeUnlessBusy } from '@/utils/libraryImportBusyLogic';
import { SettingsSheet } from './SettingsSheet';
import { StorageSection } from './StorageSection';
import { LibraryUpdatesSection } from './LibraryUpdatesSection';
import { OfflineChartsSection } from './OfflineChartsSection';

export function LibraryStorageSheet({ onClose, catalog, shelfReady }: {
  onClose: () => void;
  catalog: readonly SongSummary[];
  /** The catalog's last fetch succeeded; a library import reads the hosted holdings from it. */
  shelfReady: boolean;
}) {
  // A library import runs for minutes and reports into this sheet, so the
  // sheet stays up (Escape, Close and the backdrop all do nothing) until it ends.
  const [importBusy, setImportBusy] = useState(false);
  return (
    <SettingsSheet
      title="Library and storage"
      onClose={closeUnlessBusy(importBusy, onClose)}
      closeOnBackdropClick={!importBusy}
      wide
    >
      <StorageSection />
      <LibraryUpdatesSection shelf={catalog} shelfReady={shelfReady} onBusyChange={setImportBusy} />
      <OfflineChartsSection />
    </SettingsSheet>
  );
}
