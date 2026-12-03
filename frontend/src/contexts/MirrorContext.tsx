/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { createScoreMirror, type ScoreMirror } from '@/storage/scoreMirror';
import { useAuth } from './AuthContext';
import { useRenderSwitch } from './RenderSwitchContext';

const MirrorContext = createContext<ScoreMirror | null>(null);

/** Tests (and anything else) hand in a mirror directly. */
export function MirrorProvider({ mirror, children }: { mirror: ScoreMirror | null; children: ReactNode }) {
  return <MirrorContext.Provider value={mirror}>{children}</MirrorContext.Provider>;
}

/** One on-device mirror per signed-in uid; none while signed out or while `enabled` is false (the render switch: the account's own flag and the global doc together). */
export function UserMirrorProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { user } = useAuth();
  const uid = user?.uid;
  const mirror = useMemo(() => (enabled && uid ? createScoreMirror(`musicforge-mirror-${uid}`) : null), [enabled, uid]);
  return <MirrorProvider mirror={mirror}>{children}</MirrorProvider>;
}

/** What main.tsx mounts: the mirror is up exactly while this user's render-on-device switch is on (their own flag, and the global doc not off). */
export function SwitchedMirrorProvider({ children }: { children: ReactNode }) {
  return <UserMirrorProvider enabled={useRenderSwitch()}>{children}</UserMirrorProvider>;
}

/** Null outside a provider or signed out: nothing is mirrored. */
export function useScoreMirror(): ScoreMirror | null {
  return useContext(MirrorContext);
}
