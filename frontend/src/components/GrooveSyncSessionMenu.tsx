import { useEffect, useRef, useState } from 'react';
import { PiBroadcastFill } from 'react-icons/pi';
import { NAV_MIN_TAP_HEIGHT_CLASS, sessionPillClass, sessionPillLabelClass } from './topNavLayoutLogic';
import { SESSION_ROW_ICON, sessionRowTone } from './sessionControlIcons';
import { sessionPill, type SessionControlRow, type SessionControlState } from '@/utils/grooveSyncSessionControlLogic';

export interface GrooveSyncSessionMenuProps {
  state: Exclude<SessionControlState, null>;
  rows: readonly SessionControlRow[];
  onRow: (row: SessionControlRow) => void;
  /** The rows opened or closed: App takes the song-change banner, which
   *  shares this corner on a phone, out from over them. */
  onOpenChange?: (open: boolean) => void;
  /** The follower view is up, over the nav: the rows are shut and stay shut
   *  after the next Minimize. */
  covered?: boolean;
}

/** #179: the one Groove Sync session control on a page, in TopNav where the
 *  Return pill was (#825), with that pill's size and colours. A tap opens its
 *  rows (Stop Sharing, Return, Leave, Follow); it never opens by itself.
 *  An offer to follow is drawn in the accent and names its leader: on a page
 *  with the nav the pill is the offer, and the floating capsule is not shown.
 *  Opaque: TopNav is not drawn over a chart. */
export function GrooveSyncSessionMenu({ state, rows, onRow, onOpenChange, covered = false }: GrooveSyncSessionMenuProps) {
  const [open, setOpen] = useState(false);
  if (covered && open) setOpen(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    onOpenChange?.(true);
    return () => onOpenChange?.(false);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pill = sessionPill(state, rows);

  return (
    <div ref={rootRef} className="relative shrink-0 ml-1 mr-1 md:mr-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={sessionPillClass(pill.prominent)}
        aria-label={pill.name}
        title={pill.name}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="groove-session-control"
        data-session-state={state}
      >
        <PiBroadcastFill className="text-sm shrink-0" />
        <span className={sessionPillLabelClass(pill.prominent)}>{pill.text}</span>
      </button>
      {open && (
        <div role="menu" className="absolute top-full right-0 mt-1 z-50 min-w-[220px] bg-panel border-2 border-line-strong shadow-xl">
          {rows.map((row, i) => {
            const Icon = SESSION_ROW_ICON[row.kind];
            return (
              <button
                key={`${row.kind}-${i}`}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onRow(row);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 ${NAV_MIN_TAP_HEIGHT_CLASS} text-left hover:bg-surface-raised transition-colors ${sessionRowTone(row.kind)}`}
              >
                <Icon className="flex-shrink-0" />
                <span className="text-sm">{row.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
