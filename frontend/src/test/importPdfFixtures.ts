// Small fixture PDFs for the import tests (unit and e2e), written at test time: no binary files in the repo.
// A hand-written PDF 1.4 with the standard fonts (not embedded), as engine/lilypond/bookPdfTestHelpers.ts does.
// No '@/' imports, so e2e specs can import this file.

export interface FixtureLine {
  text: string;
  x: number;
  y: number;
  size: number;
  font?: 'F1' | 'F2' | 'F3';
}

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const FIRST_PAGE_OBJECT = 8;

/** ASCII only; ( ) and \ escaped for a literal string. */
function escapeText(text: string): string {
  return text.replace(/[\\()]/g, (c) => `\\${c}`);
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
}

/**
 * A PDF 1.4 file, 612 x 792 points, `pages` pages (default 1), the lines on page 1 (y from the bottom), F1
 * Helvetica-Bold, F2 Helvetica, F3 Times-Roman, an /Info dictionary when given. Plain cross-reference table.
 */
export function fixturePdf(opts: {
  info?: { Title?: string; Author?: string };
  pages?: number;
  lines?: readonly FixtureLine[];
}): Uint8Array {
  const pages = Math.max(1, opts.pages ?? 1);
  const lines = opts.lines ?? [];
  const content = lines
    .map((l) => `BT /${l.font ?? 'F2'} ${l.size} Tf 1 0 0 1 ${l.x} ${l.y} Tm (${escapeText(l.text)}) Tj ET`)
    .join('\n');

  const objects = new Map<number, string>();
  objects.set(1, `<< /Type /Catalog /Pages 2 0 R >>`);
  const kids = Array.from({ length: pages }, (_, i) => `${FIRST_PAGE_OBJECT + i} 0 R`).join(' ');
  objects.set(2, `<< /Type /Pages /Kids [ ${kids} ] /Count ${pages} >>`);
  // WinAnsiEncoding keeps a typed ' as ' (the standard encoding reads byte 39 as a curly quote).
  objects.set(3, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);
  objects.set(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
  objects.set(5, `<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>`);
  objects.set(6, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const info = opts.info;
  const infoEntries = [
    info?.Title !== undefined ? `/Title (${escapeText(info.Title)})` : '',
    info?.Author !== undefined ? `/Author (${escapeText(info.Author)})` : '',
  ].filter((e) => e !== '');
  if (infoEntries.length > 0) objects.set(7, `<< ${infoEntries.join(' ')} >>`);
  const resources = `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >>`;
  for (let i = 0; i < pages; i += 1) {
    const contents = i === 0 ? ` /Contents 6 0 R` : '';
    objects.set(
      FIRST_PAGE_OBJECT + i,
      `<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT} ] ${resources}${contents} >>`,
    );
  }

  const size = FIRST_PAGE_OBJECT + pages;
  const offsets = new Map<number, number>();
  let body = '%PDF-1.4\n';
  for (const [number, text] of [...objects].sort((a, b) => a[0] - b[0])) {
    offsets.set(number, body.length);
    body += `${number} 0 obj\n${text}\nendobj\n`;
  }
  const xrefAt = body.length;
  body += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let number = 1; number < size; number += 1) {
    const offset = offsets.get(number);
    body += offset === undefined ? '0000000000 65535 f \n' : `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  const infoRef = infoEntries.length > 0 ? ` /Info 7 0 R` : '';
  body += `trailer\n<< /Size ${size} /Root 1 0 R${infoRef} >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return ascii(body);
}

const line = (text: string, x: number, y: number, size: number, font: FixtureLine['font']): FixtureLine => ({
  text,
  x,
  y,
  size,
  font,
});

function chordLines(chords: readonly (readonly [string, number, number])[]): FixtureLine[] {
  return chords.map(([text, x, y]) => line(text, x, y, 14, 'F3'));
}

export const IMPORT_FIXTURES: Record<
  'stLouisBlues' | 'afterYouveGone' | 'avalon' | 'scan' | 'wordExport',
  { fileName: string; bytes: () => Uint8Array }
> = {
  stLouisBlues: {
    fileName: 'St Louis Blues - G.pdf',
    bytes: () =>
      fixturePdf({
        lines: [
          line('St. Louis Blues', 200, 732, 24, 'F1'),
          line('W. C. Handy', 450, 692, 12, 'F2'),
          line('Medium Blues', 72, 692, 12, 'F2'),
          ...chordLines([
            ['G', 80, 600],
            ['C7', 200, 600],
            ['G', 320, 600],
            ['D7', 80, 400],
            ['G', 300, 400],
          ]),
          line('A', 100, 100, 11, 'F2'),
        ],
      }),
  },
  afterYouveGone: {
    fileName: 'after_youve_gone_Bb_tenor.pdf',
    bytes: () =>
      fixturePdf({
        lines: [
          line("After You've Gone", 180, 742, 22, 'F1'),
          line('Music by Turner Layton', 380, 702, 11, 'F2'),
          line('Bb Tenor Sax', 72, 702, 12, 'F2'),
          ...chordLines([
            ['C', 80, 600],
            ['A7', 200, 600],
            ['D7', 320, 600],
            ['G7', 80, 400],
            ['C', 300, 400],
          ]),
        ],
      }),
  },
  avalon: {
    fileName: 'Avalon (Eb alto).pdf',
    bytes: () => fixturePdf({ info: { Title: 'Avalon', Author: 'Al Jolson, Vincent Rose' } }),
  },
  scan: {
    fileName: 'scan0042.pdf',
    bytes: () => fixturePdf({ pages: 3 }),
  },
  wordExport: {
    fileName: 'Careless Love.pdf',
    bytes: () =>
      fixturePdf({
        info: { Title: 'Microsoft Word - careless love.docx', Author: 'Administrator' },
        lines: [line('CARELESS LOVE', 220, 732, 20, 'F1'), line('Traditional', 470, 700, 11, 'F2')],
      }),
  },
};
