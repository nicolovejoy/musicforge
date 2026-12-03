// Which of the Library and storage sheet's optional sections will render, for
// the Settings row's summary. Reads the same hooks as StorageSection and
// LibraryUpdatesSection and asks the same two functions they ask
// (storageSectionFlags, libraryUpdatesShown), so the row never names a block
// the sheet leaves out: Library updates is named only on the render switch
// with Google Drive connected. Offline charts always renders and is not asked
// about.
import { useAuth } from '@/contexts/AuthContext';
import { useRenderSwitch } from '@/contexts/RenderSwitchContext';
import { useStorage } from '@/contexts/StorageContext';
import { storageSectionFlags } from '@/components/settings/storageSectionLogic';
import { libraryUpdatesShown } from '@/utils/libraryOfferGateLogic';
import { useLibraryOfferGate } from './useLibraryOfferGate';

export function useLibrarySheetContents(): { drive: boolean; updates: boolean } {
  const { user } = useAuth();
  const { status, remembered, hasConnectedBefore } = useStorage();
  const gate = useLibraryOfferGate();
  const switchOn = useRenderSwitch();
  return {
    drive: storageSectionFlags({ signedIn: !!user, status, remembered, hasConnectedBefore }).shown,
    updates: libraryUpdatesShown({ switchOn, signedIn: !!user, gate }),
  };
}
