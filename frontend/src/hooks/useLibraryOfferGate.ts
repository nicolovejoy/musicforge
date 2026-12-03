// The library offer's face from the live Drive connection, for whoever is
// signed in (libraryOfferGateLogic). Read by Settings → Library updates and
// by the Settings row's summary (useLibrarySheetContents) so they always agree.
import { useAuth } from '@/contexts/AuthContext';
import { useStorage } from '@/contexts/StorageContext';
import { libraryOfferGate, type OfferGate } from '@/utils/libraryOfferGateLogic';

export function useLibraryOfferGate(): OfferGate {
  const { user } = useAuth();
  const storage = useStorage();
  return libraryOfferGate({
    signedIn: !!user,
    connected: !!storage.store,
    status: storage.status,
    remembered: storage.remembered,
    hasConnectedBefore: storage.hasConnectedBefore,
  });
}
