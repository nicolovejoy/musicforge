import { PiBroadcastFill, PiXBold } from 'react-icons/pi';
import type { SongChangeBanner } from '@/contexts/GrooveSyncContext';

interface GrooveSyncReturnBannerProps {
  banner: SongChangeBanner;
  onReturn: () => void;
  onDismiss: () => void;
}

export function GrooveSyncReturnBanner({ banner, onReturn, onDismiss }: GrooveSyncReturnBannerProps) {
  return (
    <div className="fixed top-14 left-0 right-0 z-50 flex justify-center pt-[env(safe-area-inset-top)]">
      <div className="mx-4 flex items-center gap-3 px-4 py-2.5 bg-green-600/90 backdrop-blur-md rounded-full shadow-lg text-on-accent text-sm">
        <PiBroadcastFill className="text-green-200 flex-shrink-0" />
        <button onClick={onReturn} className="hover:underline">
          <span className="font-medium">{banner.leaderName}</span> switched to <span className="font-medium">{banner.title}</span> — Return
        </button>
        <button
          onClick={onDismiss}
          className="text-green-200 hover:text-ink-strong ml-1 flex-shrink-0"
          title="Stay browsing"
        >
          <PiXBold />
        </button>
      </div>
    </div>
  );
}
