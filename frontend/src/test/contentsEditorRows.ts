// The contents editor's songs table, read for the tests of the dialogs that open it.
import { within } from '@testing-library/react';

/** Each row as its title and pages, as the import list writes them: "Wavepp. 3–4", "Wavep. 3". */
export function editorSongRows(editor: HTMLElement): string[] {
  return within(editor).queryAllByRole('listitem').map((li) => {
    const title = (li.querySelector('[data-field="title"]') as HTMLInputElement).value;
    const first = (li.querySelector('[data-field="page"]') as HTMLInputElement).value;
    const last = li.querySelector('[data-field="last"]')?.textContent;
    return `${title}${first === last ? `p. ${first}` : `pp. ${first}–${last}`}`;
  });
}
