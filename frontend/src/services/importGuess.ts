// Reads one PDF on the device and combines what its file name, properties and first page say into one guess.
// Nothing here leaves the device.
import { combineGuesses, type CatalogTitleIndex } from '@/utils/importReviewLogic';
import type { Guessed, ImportGuess } from '@/utils/importGuessLogic';
import type { OutlineNode } from '@/utils/pdfOutlineLogic';
import { guessFromFirstPage, pageHasText } from '@/utils/pageTextGuessLogic';
import { readPdfForImport } from './pdfImportReading';

export interface ReadResult {
  pages: number | null;
  hasText: boolean;
  guess: ImportGuess;
  /** Hex SHA-256 of the file's bytes; null when it could not be computed. */
  sha256: string | null;
  /** The PDF's bookmarks, pages resolved; null (or absent) when it has none or they could not be read. Optional until
   *  the importer's fixtures and its UNREADABLE value carry it. */
  outline?: OutlineNode[] | null;
  /** The title the file alone gives (its properties', else its file name's), without page 1: what a PDF with many songs is titled by. */
  fileTitle?: Guessed<string>;
}

export async function readAndGuess(
  file: File,
  ctx: { catalog: CatalogTitleIndex },
  deps: { read?: typeof readPdfForImport } = {},
): Promise<ReadResult> {
  const read = deps.read ?? readPdfForImport;
  const { pages, info, firstPage, sha256, outline } = await read(file);
  const guess = combineGuesses({
    fileName: file.name,
    info,
    page: firstPage ? guessFromFirstPage(firstPage) : null,
    catalog: ctx.catalog,
  });
  const fileTitle = combineGuesses({ fileName: file.name, info, page: null, catalog: ctx.catalog }).title;
  return { pages, hasText: pageHasText(firstPage), guess, sha256, outline, fileTitle };
}
