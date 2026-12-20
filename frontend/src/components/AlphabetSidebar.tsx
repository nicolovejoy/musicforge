import { useState, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';

interface AlphabetSidebarProps {
  /** Array of first letters that have songs */
  availableLetters: string[];
  /** Callback when a letter is selected */
  onLetterSelect: (letter: string) => void;
  /** Whether the sidebar is visible */
  visible?: boolean;
  /** 'pane': absolute, inside the nearest positioned ancestor (wide Home).
   *  'section': inside the pinned controls, hanging under them (absolute, top-full). Its height is the screen minus
   *  16rem (nav, pinned controls and slack), so its letters shrink to fit; under 34rem of screen height that leaves
   *  under 18rem (about 11px a letter) and the rail hides instead: a floor would push its bottom letters off the
   *  screen, out of reach. Its letters are not tab stops (it sits ahead of the list). */
  placement: 'pane' | 'section';
}

export function AlphabetSidebar({
  availableLetters,
  onLetterSelect,
  visible = true,
  placement,
}: AlphabetSidebarProps) {
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const sidebarRef = useRef<HTMLDivElement>(null);

  // Sort letters and ensure unique
  const sortedLetters = useMemo(() => {
    const unique = [...new Set(availableLetters.map(l => l.toUpperCase()))];
    return unique.sort();
  }, [availableLetters]);

  const getLetterFromTouch = useCallback((clientY: number) => {
    if (!sidebarRef.current || sortedLetters.length === 0) return null;

    const rect = sidebarRef.current.getBoundingClientRect();
    const relativeY = clientY - rect.top;
    const letterHeight = rect.height / sortedLetters.length;
    const index = Math.floor(relativeY / letterHeight);

    if (index >= 0 && index < sortedLetters.length) {
      return sortedLetters[index];
    }
    return null;
  }, [sortedLetters]);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    e.preventDefault();
    setIsDragging(true);
    const touch = e.touches[0];
    const letter = getLetterFromTouch(touch.clientY);
    if (letter) {
      setActiveLetter(letter);
      onLetterSelect(letter);
    }
  }, [getLetterFromTouch, onLetterSelect]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    e.preventDefault();
    const touch = e.touches[0];
    const letter = getLetterFromTouch(touch.clientY);
    if (letter && letter !== activeLetter) {
      setActiveLetter(letter);
      onLetterSelect(letter);
    }
  }, [getLetterFromTouch, activeLetter, onLetterSelect]);

  const handleTouchEnd = useCallback(() => {
    setIsDragging(false);
    // Keep letter visible briefly, then fade
    setTimeout(() => setActiveLetter(null), 300);
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    setIsDragging(true);
    const letter = getLetterFromTouch(e.clientY);
    if (letter) {
      setActiveLetter(letter);
      onLetterSelect(letter);
    }
  }, [getLetterFromTouch, onLetterSelect]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isDragging) return;
    const letter = getLetterFromTouch(e.clientY);
    if (letter && letter !== activeLetter) {
      setActiveLetter(letter);
      onLetterSelect(letter);
    }
  }, [isDragging, getLetterFromTouch, activeLetter, onLetterSelect]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    setTimeout(() => setActiveLetter(null), 300);
  }, []);

  const handleMouseLeave = useCallback(() => {
    if (isDragging) {
      setIsDragging(false);
      setTimeout(() => setActiveLetter(null), 300);
    }
  }, [isDragging]);

  const handleLetterClick = useCallback((letter: string) => {
    setActiveLetter(letter);
    onLetterSelect(letter);
    setTimeout(() => setActiveLetter(null), 300);
  }, [onLetterSelect]);

  if (!visible || sortedLetters.length === 0) {
    return null;
  }

  // Large letter bubble indicator. 'section': the rail sits inside the pinned controls, whose backdrop-filter
  // makes it the containing block of fixed descendants (the bubble would centre on the controls and its z-index
  // would stay inside them), so the bubble goes to <body> and centres on the screen.
  const bubbleNode = activeLetter && (
    <div
      data-testid="alphabet-bubble"
      className={`${placement === 'pane' ? 'absolute' : 'fixed'} left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 pointer-events-none`}
    >
      <div className="w-20 h-20 bg-forge-500/90 backdrop-blur-sm rounded-lg flex items-center justify-center shadow-lg">
        <span className="text-4xl font-bold text-ink-strong">{activeLetter}</span>
      </div>
    </div>
  );
  const bubble = placement === 'section' && bubbleNode ? createPortal(bubbleNode, document.body) : bubbleNode;

  return (
    <>
      {bubble}

      {/* Alphabet sidebar */}
      <div
        ref={sidebarRef}
        data-testid="alphabet-rail"
        className={`${
          placement === 'section'
            ? 'absolute right-0 top-full mt-2 [@media(max-height:34rem)]:hidden'
            // 'pane': centred on the list's box and never taller than it (`max-h-full`; the letters below
            // give up height to fit). At a fixed 20 px a letter the 26 came to 528 px, more than the list's box
            // on a window 768 px tall, so A and Z lay outside it, Z under the window's edge.
            : 'absolute right-1 top-1/2 flex max-h-full -translate-y-1/2'
        } z-30 select-none`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
      >
        {/* An opaque token rail, not a black/20 scrim: under the route photos' 12%
            wash (there is none on Home now; the opaque rail stays) the scrim left
            the letters at 3.69:1 on Paper. On bg-surface-raised they clear AA in
            both appearances, the active letter included (readability sweep, 2026-10-29). */}
        <div className={`flex flex-col items-center py-1 px-1 bg-surface-raised rounded-full ${placement === 'section' ? 'max-h-[calc(100dvh-16rem)]' : ''}`}>
          {sortedLetters.map((letter) => (
            <button
              key={letter}
              // 'section': the rail sits in the pinned block, ahead of the list in DOM order. Its 26 letters
              // would be 26 tab stops before the first row; a finger or the pointer is how it is used.
              tabIndex={placement === 'section' ? -1 : undefined}
              onClick={() => handleLetterClick(letter)}
              className={`w-5 min-h-0 flex-1 basis-5 flex items-center justify-center text-[10px] font-semibold transition-colors ${
                activeLetter === letter
                  ? 'text-accent-ink scale-125'
                  : 'text-ink-muted hover:text-ink-strong'
              }`}
            >
              {letter}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
