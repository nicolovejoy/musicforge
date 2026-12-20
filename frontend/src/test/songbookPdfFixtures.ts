// Songbook PDFs with text, for the song-start guesser's tests (unit and e2e), written at test time by fixturePdf.
// No '@/' imports, so e2e specs can import this file.
import { fixturePdf, type FixtureLine } from './importPdfFixtures';

const NUMBER_Y = 770;

const title = (text: string, x = 200): FixtureLine => ({ text, x, y: 732, size: 24, font: 'F1' });
const composer = (text: string): FixtureLine => ({ text, x: 450, y: 700, size: 11, font: 'F2' });
/** A small line in the top right corner: a page number or a "Page 2". */
const corner = (text: string, x = 560): FixtureLine => ({ text, x, y: NUMBER_Y, size: 10, font: 'F2' });

/** Three 11 pt lines from `y0` down, so the document's body size is 11. */
function lyrics(y0: number): FixtureLine[] {
  return [
    'The falling leaves drift by the window',
    'The autumn leaves of red and gold',
    'I see your lips, the summer kisses',
  ].map((text, i): FixtureLine => ({ text, x: 72, y: y0 - 20 * i, size: 11, font: 'F2' }));
}

const TITLED: readonly (readonly [title: string, composer: string])[] = [
  ['All of Me', 'Marks and Simons'],
  ['Blue Bossa', 'Kenny Dorham'],
  ['Corcovado', 'Antonio Carlos Jobim'],
  ['Wave', 'Antonio Carlos Jobim'],
];

/** Invented songs of a book whose printed table of contents is page 1: two pages each, from page 2. */
const TOC_SONGS = [
  'Moonlight Harbor',
  'Paper Lanterns',
  'Slow River Waltz',
  'Copper Sky',
  'Northern Lights Blues',
  'Velvet Morning',
] as const;

export const SONGBOOK_FIXTURES: Record<
  'titledSongbook' | 'multiPageSongbook' | 'tocSongbook' | 'catalogSongbook',
  { fileName: string; bytes: () => Uint8Array; starts: readonly { page: number; title: string }[] }
> = {
  // A song on every page, each with the book's own page number in the corner and a copyright line at the foot.
  titledSongbook: {
    fileName: 'Text Songbook.pdf',
    bytes: () =>
      fixturePdf({
        pages: TITLED.length,
        pageLines: TITLED.map(([song, by], i) => [
          title(song),
          composer(by),
          corner(String(i + 1)),
          { text: 'Copyright 1950 Some Publisher', x: 72, y: 40, size: 8, font: 'F2' },
          ...lyrics(500),
        ]),
      }),
    starts: TITLED.map(([song], i) => ({ page: i + 1, title: song })),
  },
  // Three songs of two pages each. The second pages: no title and a bare "2"; the same title and "Page 2"; another
  // heading and "Page 2".
  multiPageSongbook: {
    fileName: 'Gig Tunes.pdf',
    bytes: () =>
      fixturePdf({
        pages: 6,
        pageLines: [
          [title('Autumn Leaves'), composer('Joseph Kosma'), ...lyrics(500)],
          [corner('2'), ...lyrics(600)],
          [title('Wave'), ...lyrics(500)],
          [title('Wave'), corner('Page 2', 540), ...lyrics(500)],
          [title('Desafinado'), ...lyrics(500)],
          [title('Solos', 250), corner('Page 2', 540), ...lyrics(500)],
        ],
      }),
    starts: [
      { page: 1, title: 'Autumn Leaves' },
      { page: 3, title: 'Wave' },
      { page: 5, title: 'Desafinado' },
    ],
  },
  // A table of contents on page 1 ("Name . . . . 2", the page numbers the PDF's own), then six songs of two pages
  // each whose titles are set at the body size, so the text guesser alone finds none of them.
  tocSongbook: {
    fileName: 'Gig Book.pdf',
    bytes: () =>
      fixturePdf({
        pages: 1 + 2 * TOC_SONGS.length,
        pageLines: [
          [
            { text: 'Contents', x: 72, y: 740, size: 11, font: 'F2' },
            ...TOC_SONGS.map(
              (song, i): FixtureLine => ({ text: `${song} . . . . . ${2 + 2 * i}`, x: 72, y: 700 - 24 * i, size: 11, font: 'F2' }),
            ),
          ],
          ...TOC_SONGS.flatMap((song): FixtureLine[][] => [
            [{ text: song, x: 72, y: 740, size: 11, font: 'F2' }, ...lyrics(500)],
            lyrics(600),
          ]),
        ],
      }),
    starts: TOC_SONGS.map((song, i) => ({ page: 2 + 2 * i, title: song })),
  },
  // Two songs of two pages each, titled as a chord book prints them: the title, a hyphen, the key, "Chords". The first
  // is a real standard a test's catalog can serve; the second is invented.
  catalogSongbook: {
    fileName: 'Chord Book.pdf',
    bytes: () =>
      fixturePdf({
        pages: 4,
        pageLines: [
          [title('Lush Life - Db Chords', 150), ...lyrics(500)],
          [corner('2'), ...lyrics(600)],
          [title('Paper Lanterns - G Chords', 150), ...lyrics(500)],
          [corner('2'), ...lyrics(600)],
        ],
      }),
    starts: [
      { page: 1, title: 'Lush Life - Db Chords' },
      { page: 3, title: 'Paper Lanterns - G Chords' },
    ],
  },
};
