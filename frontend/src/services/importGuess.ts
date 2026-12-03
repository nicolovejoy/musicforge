// Reads one PDF on the device and combines what its file name, properties and first page say into one guess.
// Nothing here leaves the device.
import { combineGuesses, type CatalogTitleIndex } from '@/utils/importReviewLogic';
import type { ImportGuess } from '@/utils/importGuessLogic';
import { guessFromFirstPage, pageHasText } from '@/utils/pageTextGuessLogic';
import { readPdfForImport } from './pdfImportReading';

export interface ReadResult {
  pages: number | null;
  hasText: boolean;
  guess: ImportGuess;
  /** Hex SHA-256 of the file's bytes; null when it could not be computed. */
  sha256: string | null;
}

export async function readAndGuess(
  file: File,
  ctx: { catalog: CatalogTitleIndex },
  deps: { read?: typeof readPdfForImport } = {},
): Promise<ReadResult> {
  const read = deps.read ?? readPdfForImport;
  const { pages, info, firstPage, sha256 } = await read(file);
  const guess = combineGuesses({
    fileName: file.name,
    info,
    page: firstPage ? guessFromFirstPage(firstPage) : null,
    catalog: ctx.catalog,
  });
  return { pages, hasText: pageHasText(firstPage), guess, sha256 };
}
