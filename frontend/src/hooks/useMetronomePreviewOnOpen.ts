import { useEffect, useRef } from 'react';
import {
  previewStartForOpen,
  resolveMetronomePreviewPrefs,
  type PreviewRequest,
} from '@/components/metronomeReducer';
import type { MetronomePreviewPrefs } from '@/types/userProfile';

export interface MetronomePreviewOnOpenInput {
  /** Identifies one chart open (PDF: metadata?.songTitle; barstock: songTitle). Null = nothing open. */
  songKey: string | null;
  /** The song's live tempo; null until known. No tempo, no preview. */
  tempoBpm: number | null;
  timeSignature: string | null;
  isFollowing: boolean;
  /** Sparse stored prefs from useUserProfile(). */
  metronomePreview: Partial<MetronomePreviewPrefs> | undefined;
  /** useUserProfile().loading. While true the decision is deferred, so a
   *  profile that lands after the chart still gets its one preview. */
  profileLoading: boolean;
  startPreview: (request: PreviewRequest) => void;
}

/**
 * Features plan 2026-09-25: metronome preview on chart open. Once per song
 * open, after the song's tempo is known (no tempo, no preview: the same gate
 * auto-start uses), after the profile has loaded, never while following a
 * leader. Independent of metronomeAutoStart, which on web only changes what
 * the toolbar button does. Shared by PDFViewer and BarstockViewer.
 */
export function useMetronomePreviewOnOpen(input: MetronomePreviewOnOpenInput): void {
  const previewedSongRef = useRef<string | null>(null);
  const { songKey, tempoBpm, profileLoading } = input;
  useEffect(() => {
    if (!songKey || previewedSongRef.current === songKey) return;
    if (tempoBpm == null) return;
    if (profileLoading) return;
    previewedSongRef.current = songKey;
    const request = previewStartForOpen({
      prefs: resolveMetronomePreviewPrefs(input.metronomePreview),
      tempoBpm,
      timeSignature: input.timeSignature,
      isFollowing: input.isFollowing,
    });
    if (request) input.startPreview(request);
  }, [songKey, tempoBpm, profileLoading]); // eslint-disable-line react-hooks/exhaustive-deps
}
