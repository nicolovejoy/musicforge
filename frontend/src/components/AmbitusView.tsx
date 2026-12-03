/**
 * Renders a musical staff showing the note range (ambitus) for a song.
 * Uses Canvas-like rendering via SVG to draw staff lines and note heads.
 * The geometry lives in ambitusViewLogic.ts.
 */

import { STAFF, ambitusViewBox, noteLayout } from './ambitusViewLogic';

interface AmbitusViewProps {
  lowMidi: number;
  highMidi: number;
  useFlats?: boolean;
}

const { width, height, lineSpacing, staffTop, noteRadius, accidentalFontSize } = STAFF;

export function AmbitusView({ lowMidi, highMidi, useFlats = false }: AmbitusViewProps) {
  // Calculate note positions
  const lowNote = noteLayout(lowMidi, useFlats);
  const highNote = noteLayout(highMidi, useFlats);
  const lowY = lowNote.y;
  const highY = highNote.y;
  const viewBox = ambitusViewBox(lowMidi, highMidi, useFlats);

  // Generate ledger lines for a note
  const getLedgerLines = (lines: number[], x: number) => {
    const ledgerWidth = noteRadius * 3;

    return lines.map((y, i) => (
      <line
        key={`ledger-${x}-${i}`}
        x1={x - ledgerWidth / 2}
        y1={y}
        x2={x + ledgerWidth / 2}
        y2={y}
        stroke="currentColor"
        strokeWidth={0.5}
      />
    ));
  };

  const lowX = width * 0.35;
  const highX = width * 0.65;

  return (
    // #396: width="100%" (was the literal 52px) so the staff scales down
    // with its column instead of spilling out below 640px, where a key
    // column can render narrower than 52px. height stays fixed — it fits
    // inside both ambitus button heights (80px white / 72px black)
    // alongside the label. viewBox is unchanged, so none of the note-
    // position math above (midiToStaffNote, getLedgerLines, lowX/highX)
    // changes — only how the SVG's box maps onto its containing block
    // (the <button> grid item, which CSS Grid gives a definite pixel width
    // per track) does. preserveAspectRatio is the existing default made
    // explicit; "meet" never crops, so the whole 52x40 staff scales down
    // uniformly and nothing is hidden at any width.
    // #763: the viewBox's vertical extent comes from ambitusViewBox — the
    // 52x40 box for an ordinary cell, taller when a range note (head,
    // ledger lines, accidental) pokes past it, so nothing is ever clipped.
    <svg
      width="100%"
      height={height}
      viewBox={`0 ${viewBox.minY} ${width} ${viewBox.height}`}
      preserveAspectRatio="xMidYMid meet"
      className="text-ink-hover"
      // #761: decoration for sighted users. Its accidental glyphs are SVG
      // text; exposed, they joined the key button's name ("D♭♭♭").
      aria-hidden="true"
    >
      {/* Staff lines */}
      {[0, 1, 2, 3, 4].map((i) => (
        <line
          key={`staff-${i}`}
          x1={2}
          y1={staffTop + i * lineSpacing}
          x2={width - 2}
          y2={staffTop + i * lineSpacing}
          stroke="currentColor"
          strokeWidth={0.5}
          opacity={0.5}
        />
      ))}

      {/* Ledger lines */}
      {getLedgerLines(lowNote.ledgerYs, lowX)}
      {getLedgerLines(highNote.ledgerYs, highX)}

      {/* Accidentals */}
      {lowNote.accidental !== 'natural' && (
        <text
          x={lowX - noteRadius * 2.5}
          y={lowY}
          fontSize={accidentalFontSize}
          textAnchor="middle"
          dominantBaseline="central"
          fill="currentColor"
        >
          {lowNote.accidental === 'sharp' ? '♯' : '♭'}
        </text>
      )}
      {highNote.accidental !== 'natural' && (
        <text
          x={highX - noteRadius * 2.5}
          y={highY}
          fontSize={accidentalFontSize}
          textAnchor="middle"
          dominantBaseline="central"
          fill="currentColor"
        >
          {highNote.accidental === 'sharp' ? '♯' : '♭'}
        </text>
      )}

      {/* Note heads (ellipses rotated slightly) */}
      <ellipse
        cx={lowX}
        cy={lowY}
        rx={noteRadius}
        ry={noteRadius * 0.75}
        fill="currentColor"
        transform={`rotate(-17 ${lowX} ${lowY})`}
      />
      <ellipse
        cx={highX}
        cy={highY}
        rx={noteRadius}
        ry={noteRadius * 0.75}
        fill="currentColor"
        transform={`rotate(-17 ${highX} ${highY})`}
      />
    </svg>
  );
}
