// Printable setlist (#204) — the band-facing artifact: order, key, BPM, notes.
// On screen it renders a white page preview with a Print button; printing uses
// the body-class + visible-root trick from the chart viewer (see index.css
// `body.setlist-print-open` / `.setlist-print-root`).
import { useEffect, useState } from 'react';
import { PiCaretLeftBold, PiPrinterFill } from 'react-icons/pi';
import { useNavigate, useParams } from 'react-router-dom';
import { getSetlist } from '@/services/setlistFirestoreService';
import type { SongSummary } from '@/types/catalog';
import type { Setlist } from '@/types/setlist';
import { buildPrintRows } from '@/utils/setlistPrintLogic';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

interface SetlistPrintViewProps {
  catalog: SongSummary[];
}

export function SetlistPrintView({ catalog }: SetlistPrintViewProps) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [setlist, setSetlist] = useState<Setlist | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    getSetlist(id)
      .then((s) => {
        if (cancelled) return;
        if (s) setSetlist(s);
        else navigate('/setlists', { replace: true });
      })
      .catch(() => navigate('/setlists', { replace: true }));
    return () => { cancelled = true; };
  }, [id, navigate]);

  useEffect(() => {
    document.body.classList.add('setlist-print-open');
    return () => document.body.classList.remove('setlist-print-open');
  }, []);

  // #286: drives the suggested filename for browser print → "Save as PDF".
  useDocumentTitle(setlist?.name);

  if (!setlist) {
    return (
      <div className="flex justify-center py-20">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-forge-400"></div>
      </div>
    );
  }

  const rows = buildPrintRows(setlist.items, catalog);
  const songCount = rows.filter((r) => r.kind === 'song').length;

  return (
    <div className="max-w-3xl mx-auto">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <button
          onClick={() => navigate(`/setlist/${setlist.id}`)}
          className="flex items-center gap-2 px-3 py-2 text-gray-400 hover:text-white transition-colors"
        >
          <PiCaretLeftBold />
          Back to setlist
        </button>
        <button
          onClick={() => window.print()}
          className="flex items-center gap-2 px-4 py-2 bg-forge-500/30 hover:bg-forge-500/50 rounded-none text-white text-sm transition-colors"
        >
          <PiPrinterFill />
          Print
        </button>
      </div>

      <div className="setlist-print-root bg-white text-black p-8 shadow-lg">
        <div className="flex items-baseline justify-between border-b-2 border-black pb-2 mb-4">
          <h1 className="text-2xl font-bold">{setlist.name}</h1>
          <span className="text-sm text-gray-600">{songCount} songs</span>
        </div>

        <table className="w-full text-left align-top">
          <thead>
            <tr className="text-xs uppercase tracking-wide text-gray-500 border-b border-gray-300">
              <th className="py-1 pr-3 w-8 font-semibold">#</th>
              <th className="py-1 pr-3 font-semibold">Song</th>
              <th className="py-1 pr-3 w-16 font-semibold">Key</th>
              <th className="py-1 w-20 font-semibold text-right">BPM</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) =>
              row.kind === 'break' ? (
                <tr key={`break-${i}`} className="setlist-print-row">
                  <td colSpan={4} className="py-3">
                    <div className="flex items-center gap-3 text-gray-500 text-sm">
                      <div className="flex-1 border-t border-gray-400" />
                      Set Break
                      <div className="flex-1 border-t border-gray-400" />
                    </div>
                  </td>
                </tr>
              ) : (
                <tr key={`song-${row.number}`} className="setlist-print-row border-b border-gray-200">
                  <td className="py-2 pr-3 text-gray-500 tabular-nums">{row.number}</td>
                  <td className="py-2 pr-3">
                    <span className="font-medium">{row.title}</span>
                    {row.notes && (
                      <div className="text-sm text-gray-600 whitespace-pre-wrap">{row.notes}</div>
                    )}
                  </td>
                  <td className="py-2 pr-3 tabular-nums">{row.key ?? '—'}</td>
                  <td className="py-2 tabular-nums text-right">
                    {row.bpm != null ? (
                      row.bpmIsOverride ? (
                        <span className="font-bold" title="setlist override">{row.bpm}*</span>
                      ) : (
                        row.bpm
                      )
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
        {rows.some((r) => r.kind === 'song' && r.bpmIsOverride) && (
          <p className="mt-4 text-xs text-gray-500">* setlist tempo override (differs from the song's default)</p>
        )}
      </div>
    </div>
  );
}
