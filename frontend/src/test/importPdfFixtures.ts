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

/** One bookmark of a fixture's outline: `page` is 1-based. */
export interface FixtureOutlineItem {
  title: string;
  page: number;
  children?: readonly FixtureOutlineItem[];
}

/** ASCII only; ( ) and \ escaped for a literal string. */
function escapeText(text: string): string {
  return text.replace(/[\\()]/g, (c) => `\\${c}`);
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
}

/** The /Outlines root at `rootNumber` and one item object per node, numbered after it in reading order. */
function addOutlineObjects(
  objects: Map<number, string>,
  outline: readonly FixtureOutlineItem[],
  rootNumber: number,
): void {
  let next = rootNumber + 1;
  let total = 0;
  const addLevel = (items: readonly FixtureOutlineItem[], parent: number): { first: number; last: number } => {
    const numbers = items.map(() => next++);
    items.forEach((item, i) => {
      total += 1;
      const number = numbers[i];
      const kids = item.children ?? [];
      const level = kids.length > 0 ? addLevel(kids, number) : null;
      const entries = [
        `/Title (${escapeText(item.title)})`,
        `/Parent ${parent} 0 R`,
        i > 0 ? `/Prev ${numbers[i - 1]} 0 R` : '',
        i < items.length - 1 ? `/Next ${numbers[i + 1]} 0 R` : '',
        level ? `/First ${level.first} 0 R /Last ${level.last} 0 R /Count ${kids.length}` : '',
        `/Dest [ ${FIRST_PAGE_OBJECT + item.page - 1} 0 R /Fit ]`,
      ].filter((e) => e !== '');
      objects.set(number, `<< ${entries.join(' ')} >>`);
    });
    return { first: numbers[0], last: numbers[numbers.length - 1] };
  };
  const top = addLevel(outline, rootNumber);
  objects.set(rootNumber, `<< /Type /Outlines /First ${top.first} 0 R /Last ${top.last} 0 R /Count ${total} >>`);
}

/**
 * A PDF 1.4 file, 612 x 792 points, `pages` pages (default 1), `lines` on page 1 or `pageLines` page by page (y from the bottom), F1
 * Helvetica-Bold, F2 Helvetica, F3 Times-Roman, an /Info dictionary when given, an /Outlines tree when `outline` is
 * given (titles ASCII only). Plain cross-reference table.
 */
export function fixturePdf(opts: {
  info?: { Title?: string; Author?: string };
  pages?: number;
  lines?: readonly FixtureLine[];
  /** Lines per page: index 0 is page 1. A page with no entry (or an empty one) is blank. Not with `lines`. */
  pageLines?: readonly (readonly FixtureLine[])[];
  outline?: readonly FixtureOutlineItem[];
}): Uint8Array {
  const pages = Math.max(1, opts.pages ?? 1);
  const contentOf = (lines: readonly FixtureLine[]): string =>
    lines
      .map((l) => `BT /${l.font ?? 'F2'} ${l.size} Tf 1 0 0 1 ${l.x} ${l.y} Tm (${escapeText(l.text)}) Tj ET`)
      .join('\n');
  const stream = (content: string): string => `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  const content = contentOf(opts.lines ?? opts.pageLines?.[0] ?? []);

  const objects = new Map<number, string>();
  const outline = opts.outline ?? [];
  const outlinesObject = FIRST_PAGE_OBJECT + pages;
  objects.set(
    1,
    `<< /Type /Catalog /Pages 2 0 R${outline.length > 0 ? ` /Outlines ${outlinesObject} 0 R` : ''} >>`,
  );
  const kids = Array.from({ length: pages }, (_, i) => `${FIRST_PAGE_OBJECT + i} 0 R`).join(' ');
  objects.set(2, `<< /Type /Pages /Kids [ ${kids} ] /Count ${pages} >>`);
  // WinAnsiEncoding keeps a typed ' as ' (the standard encoding reads byte 39 as a curly quote).
  objects.set(3, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);
  objects.set(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
  objects.set(5, `<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>`);
  objects.set(6, stream(content));
  const info = opts.info;
  const infoEntries = [
    info?.Title !== undefined ? `/Title (${escapeText(info.Title)})` : '',
    info?.Author !== undefined ? `/Author (${escapeText(info.Author)})` : '',
  ].filter((e) => e !== '');
  if (infoEntries.length > 0) objects.set(7, `<< ${infoEntries.join(' ')} >>`);
  if (outline.length > 0) addOutlineObjects(objects, outline, outlinesObject);

  // Page 1's content is object 6; a later page with lines gets the next free number after the pages and the outline.
  const resources = `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >>`;
  let nextContent = Math.max(FIRST_PAGE_OBJECT + pages - 1, ...objects.keys()) + 1;
  for (let i = 0; i < pages; i += 1) {
    let contents = i === 0 ? ` /Contents 6 0 R` : '';
    const later = i === 0 ? [] : (opts.pageLines?.[i] ?? []);
    if (later.length > 0) {
      objects.set(nextContent, stream(contentOf(later)));
      contents = ` /Contents ${nextContent} 0 R`;
      nextContent += 1;
    }
    objects.set(
      FIRST_PAGE_OBJECT + i,
      `<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT} ] ${resources}${contents} >>`,
    );
  }

  const size = Math.max(...objects.keys()) + 1;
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
  'stLouisBlues' | 'afterYouveGone' | 'avalon' | 'scan' | 'wordExport' | 'manySongs' | 'gigBook',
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
  manySongs: {
    fileName: 'Standards Vol 1.pdf',
    bytes: () =>
      fixturePdf({
        pages: 12,
        outline: [
          {
            title: 'A',
            page: 2,
            children: [
              { title: 'All of Me - C', page: 2 },
              { title: 'Autumn Leaves - Gm', page: 4 },
            ],
          },
          { title: 'Blue Bossa', page: 4 },
          { title: 'Wave', page: 7 },
        ],
      }),
  },
  // Six pages, no bookmarks: the songs are marked by hand in the contents editor.
  gigBook: {
    fileName: 'Gig Book.pdf',
    bytes: () => fixturePdf({ pages: 6 }),
  },
};
