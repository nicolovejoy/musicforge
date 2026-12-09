/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, type ReactNode } from 'react';
import { useKeptPdfsState, type KeptPdfs } from '@/hooks/useKeptPdfs';
import type { DriveListingSource } from '@/storage/keptListingLogic';

/** Outside a provider nothing has been read, so no row is called unsaved and a component under test needs no wrapper. */
const NOTHING_KEPT: KeptPdfs = { source: 'none', heads: [], kept: null, refresh: async () => [] };

const KeptPdfsContext = createContext<KeptPdfs>(NOTHING_KEPT);

/** Reads the device's kept PDFs once and shares them with every row below. */
export function KeptPdfsProvider({ source, children }: { source: DriveListingSource; children: ReactNode }) {
  const value = useKeptPdfsState(source);
  return <KeptPdfsContext.Provider value={value}>{children}</KeptPdfsContext.Provider>;
}

export function useKeptPdfs(): KeptPdfs {
  return useContext(KeptPdfsContext);
}
