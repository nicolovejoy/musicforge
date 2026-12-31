import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { hasCommandModifier } from '@/utils/keyModifiers';
import { isTextEntryElement } from '@/utils/textEntry';

type ShortcutAction = 'find' | 'compose' | 'spin' | null;

/** Determine which shortcut action to take, if any.
 *  All shortcuts are single keys, only active when not in an input/textarea
 *  and not on the SongForge authoring page. #981: a held Cmd, Ctrl or Alt
 *  (`commandModifier`, from hasCommandModifier) makes it the browser's
 *  combination (Cmd-C copy, Cmd-F find, Cmd-S save), so none of ours fires. */
export function getShortcutAction(
  key: string,
  activeElement: Element | null,
  pathname?: string,
  commandModifier = false,
): ShortcutAction {
  if (commandModifier) return null;

  // The viewers' hidden pedal key sink is an input nobody types in: not text entry.
  if (isTextEntryElement(activeElement)) return null;

  // Suppress single-key shortcuts on SongForge — too easy to trigger while authoring
  if (pathname?.startsWith('/songforge')) return null;

  if (key === 'f') return 'find';
  if (key === 'c') return 'compose';
  if (key === 's') return 'spin';

  return null;
}

interface ShortcutHandlers {
  onFind?: () => void;
  onSpin?: () => void;
}

/** Install global keyboard shortcuts. */
export function useGlobalShortcuts({ onFind, onSpin }: ShortcutHandlers = {}) {
  const navigate = useNavigate();

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const action = getShortcutAction(e.key, document.activeElement, window.location.pathname, hasCommandModifier(e));
      if (!action) return;

      e.preventDefault();

      if (action === 'find') {
        onFind?.();
      } else if (action === 'compose') {
        navigate('/songforge');
      } else if (action === 'spin') {
        onSpin?.();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate, onFind, onSpin]);
}
