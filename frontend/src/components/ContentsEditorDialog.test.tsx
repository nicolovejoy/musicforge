// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ThumbDoc } from '@/services/pdfPageThumb';
import { BLANK_PAGE, pageOf, run, titledPage, untitledPage } from '@/test/pageTextFakes';
import type { FirstPageText } from '@/utils/pageTextGuessLogic';
import type { SongSummary } from '@/types/catalog';
import { __resetDialogStack } from '@/utils/dialogStack';
import { catalogTitleIndex } from '@/utils/importReviewLogic';

// Which pages the viewport is "near": the real hook is an IntersectionObserver per row.
const viewport = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    near: new Set<number>(),
    listeners,
    setNear(pages: number[]) {
      viewport.near = new Set(pages);
      for (const listener of [...listeners]) listener();
    },
  };
});
vi.mock('@/hooks/useNearViewport', async () => {
  const React = await import('react');
  return {
    useNearViewport: (row: { current: Element | null }) => {
      const [near, setNear] = React.useState(false);
      React.useEffect(() => {
        const page = Number((row.current as HTMLElement | null)?.dataset.page);
        const update = () => setNear(viewport.near.has(page));
        update();
        viewport.listeners.add(update);
        return () => { viewport.listeners.delete(update); };
      }, [row]);
      return near;
    },
  };
});

// pdfjs needs a browser; every test passes its own loadDoc and drawThumb.
vi.mock('@/services/pdfPageThumb', () => ({ loadThumbDoc: vi.fn(), drawPageThumb: vi.fn() }));

import { ContentsEditorDialog, type ContentsEditorDialogProps } from './ContentsEditorDialog';

function fakeDoc(numPages: number, pageText?: ThumbDoc['pageText']): ThumbDoc {
  return {
    numPages,
    pageSize: vi.fn(async () => ({ widthPt: 612, heightPt: 792 })),
    ...(pageText ? { pageText } : {}),
    destroy: vi.fn(async () => {}),
  };
}

interface Draw { page: number; canvas: HTMLCanvasElement; cancel: ReturnType<typeof vi.fn> }

function fakeDraw(failPages: number[] = []) {
  const draws: Draw[] = [];
  const drawThumb = vi.fn((_doc: ThumbDoc, page: number, canvas: HTMLCanvasElement) => {
    const cancel = vi.fn();
    draws.push({ page, canvas, cancel });
    return { done: failPages.includes(page) ? Promise.reject(new Error('no draw')) : Promise.resolve(), cancel };
  });
  return { draws, drawThumb };
}

async function flush() {
  await act(async () => { await Promise.resolve(); });
}

async function open(props: Partial<ContentsEditorDialogProps> & { numPages?: number; failPages?: number[]; doc?: ThumbDoc } = {}) {
  const { numPages = 12, failPages, doc = fakeDoc(numPages), ...rest } = props;
  const { draws, drawThumb } = fakeDraw(failPages);
  const loadDoc = vi.fn(async () => doc);
  const onDone = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <ContentsEditorDialog
      pdfUrl="blob:fake" pdfTitle="Fake PDF" seeds={[]} doneLabel="Use these songs"
      onCancel={onCancel} onDone={onDone} loadDoc={loadDoc} drawThumb={drawThumb} {...rest}
    />,
  );
  await screen.findByRole('searchbox', { name: 'Find a song' });
  await flush();
  return { doc, draws, drawThumb, loadDoc, onDone, onCancel, ...view };
}

/** From 1024 px: the page strip, and the header lines that stay put. */
function wideScreen() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(min-width: 1024px)', media: query, addEventListener: () => {}, removeEventListener: () => {},
  }));
}

const songRow = (title: string) => screen.getByRole('listitem', { name: title });
const rowTitles = () => screen.queryAllByRole('listitem').map((li) => li.getAttribute('aria-label'));
const titleBox = (page: number) => screen.getByRole('textbox', { name: `Title of the song that starts on page ${page}` }) as HTMLInputElement;
const pageBox = (title: string) => screen.getByRole('textbox', { name: `Page where ${title} starts` }) as HTMLInputElement;
const toPage = (title: string) => within(songRow(title)).getByText('To page').parentElement?.textContent?.replace('To page ', '');
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const doneButton = () => button('Use these songs');
const undoButton = () => button('Undo');
const movedLine = () => document.querySelector('[data-moved]') as HTMLElement;
function addSong(title: string, page: number | string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Title of the new song' }), { target: { value: title } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Page' }), { target: { value: String(page) } });
  fireEvent.click(button('Add a song'));
}
/** Moves the focus as a person does, inside act so React handles the focus events at once. */
const focus = (el: HTMLElement) => act(() => { el.focus(); });
/** Types a page in a song's box and leaves it as Enter does. */
function enterPage(title: string, page: number | string) {
  const box = pageBox(title);
  focus(box);
  fireEvent.change(box, { target: { value: String(page) } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

const THREE = [
  { entryId: 'e1', title: 'Autumn Leaves', first: 3, last: 6 },
  { entryId: 'e2', title: 'Blue Bossa', first: 7, last: 8 },
  { entryId: 'e3', title: 'Corcovado', first: 9, last: 12 },
];

describe('ContentsEditorDialog', () => {
  beforeEach(() => {
    viewport.near = new Set([1, 2, 3, 4, 5, 6, 7, 8]);
    viewport.listeners.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetDialogStack();
  });

  it('is a modal dialog named by its heading, on an opaque surface so no chart shows through', async () => {
    await open();
    const dialog = screen.getByRole('dialog', { name: 'Songs in Fake PDF' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.parentElement?.className).toContain('bg-panel');
    expect(dialog.parentElement?.className).not.toContain('bg-chrome');
  });

  it('offers no done button for a PDF that cannot be opened, and Cancel leaves without asking', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const onCancel = vi.fn();
    render(
      <ContentsEditorDialog
        pdfUrl="blob:fake" pdfTitle="Fake PDF" seeds={[]} doneLabel="Use these songs" onCancel={onCancel} onDone={vi.fn()}
        loadDoc={vi.fn(async () => { throw new Error('bad pdf'); })} drawThumb={fakeDraw().drawThumb}
      />,
    );
    expect(screen.getByText('Opening the PDF…')).toBeTruthy();
    await screen.findByText('This PDF could not be opened.');
    expect(screen.queryByRole('button', { name: 'Use these songs' })).toBeNull();
    fireEvent.click(button('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('shows each song as one row: title, From page, To page, Pages and Remove, in that keyboard order, each at least 44 px', async () => {
    await open({ seeds: THREE });
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado']);
    expect(screen.getByText('3 songs')).toBeTruthy();
    const row = songRow('Blue Bossa');
    const controls = Array.from(row.querySelectorAll('input, button'));
    expect(controls).toEqual([
      titleBox(7), pageBox('Blue Bossa'), button('Show the pages of Blue Bossa'), button('Remove the song that starts on page 7'),
    ]);
    expect(titleBox(7).value).toBe('Blue Bossa');
    expect(pageBox('Blue Bossa').value).toBe('7');
    expect(toPage('Blue Bossa')).toBe('8');
    for (const control of controls) expect(control.className).toMatch(/min-h-11/);
    for (const control of controls.slice(2)) expect(control.className).toMatch(/min-w-11/);
    // The column heads are the import list's.
    const heads = screen.getByText('From page').parentElement as HTMLElement;
    expect(heads.getAttribute('aria-hidden')).toBe('true');
    expect(Array.from(heads.children).map((el) => el.textContent)).toEqual(['Title', 'From page', 'To page', '', '']);
  });

  it('adds a song from the add row in one step, and hands the songs to onDone with the page count', async () => {
    const { onDone } = await open();
    expect(screen.getByText('No songs marked')).toBeTruthy();
    expect(screen.getByText('Mark at least one song')).toBeTruthy();
    addSong('All of Me', 2);
    expect(screen.getByText('1 song')).toBeTruthy();
    addSong('Wave', 7);
    expect(rowTitles()).toEqual(['All of Me', 'Wave']);
    expect(screen.getByText('2 songs')).toBeTruthy();
    // The add row is empty again, ready for the next song.
    expect((screen.getByRole('textbox', { name: 'Title of the new song' }) as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Title of the new song' }));
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledWith(
      [{ key: 'm1', title: 'All of Me', first: 2, last: 6 }, { key: 'm2', title: 'Wave', first: 7, last: 12 }],
      12,
      expect.anything(),
    );
    // Each add is one step.
    fireEvent.click(undoButton());
    expect(rowTitles()).toEqual(['All of Me']);
  });

  it('offers Add a song only for a page of the PDF', async () => {
    await open();
    for (const bad of ['', '0', '13', 'x']) {
      fireEvent.change(screen.getByRole('textbox', { name: 'Page' }), { target: { value: bad } });
      expect(button('Add a song').disabled).toBe(true);
    }
    fireEvent.change(screen.getByRole('textbox', { name: 'Page' }), { target: { value: '12' } });
    expect(button('Add a song').disabled).toBe(false);
  });

  it('says how many songs need a fix by the done button, and Show it goes to the first', async () => {
    await open({ seeds: THREE });
    expect(screen.queryByText(/need a fix|needs a fix/)).toBeNull();
    addSong('', 11);
    expect(within(songRow('Song title')).getByText('Give this song a title')).toBeTruthy();
    expect(screen.getByText('1 song needs a fix before you can save.').getAttribute('role')).toBe('status');
    expect(doneButton().disabled).toBe(true);
    fireEvent.change(titleBox(3), { target: { value: '' } });
    expect(screen.getByText('2 songs need a fix before you can save.')).toBeTruthy();
    fireEvent.click(button('Show it'));
    expect(document.activeElement).toBe(titleBox(3));
    expect((Element.prototype.scrollIntoView as unknown as ReturnType<typeof vi.fn>).mock.contexts[0]).toBe(titleBox(3));
  });

  it('Show it clears a filter that hides the song to fix', async () => {
    await open({ seeds: THREE });
    fireEvent.change(titleBox(7), { target: { value: '' } });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a song' }), { target: { value: 'corc' } });
    expect(rowTitles()).toEqual(['Corcovado']);
    fireEvent.click(button('Show it'));
    expect((screen.getByRole('searchbox', { name: 'Find a song' }) as HTMLInputElement).value).toBe('');
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Song title', 'Corcovado']);
    expect(document.activeElement).toBe(titleBox(7));
  });

  it('says so when another song on the same pages has the title', async () => {
    await open();
    // Two songs on the PDF's last page both run over page 12 alone: the same pages.
    addSong('Wave', 12);
    addSong('wave', 12);
    expect(screen.getAllByText('Another song on these pages has this title')).toHaveLength(1);
    expect(screen.getByText('1 song needs a fix before you can save.')).toBeTruthy();
    expect(doneButton().disabled).toBe(true);
  });

  it('a start moved from 7 to 6 stays in its row, and the row above shows its new last page', async () => {
    await open({ seeds: THREE });
    expect(toPage('Autumn Leaves')).toBe('6');
    enterPage('Blue Bossa', 6);
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado']);
    expect(pageBox('Blue Bossa').value).toBe('6');
    expect(toPage('Autumn Leaves')).toBe('5');
    expect(toPage('Blue Bossa')).toBe('8');
    expect(document.activeElement).toBe(pageBox('Blue Bossa'));
    expect(movedLine()?.textContent).toBe('');
  });

  it('moves a row only when the page box is left, never while typing, and keeps the focus where it went', async () => {
    await open({ seeds: THREE });
    const box = pageBox('Blue Bossa');
    focus(box);
    fireEvent.change(box, { target: { value: '1' } });
    fireEvent.change(box, { target: { value: '10' } });
    // Still typing: nothing moved, nothing ended.
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado']);
    expect(toPage('Corcovado')).toBe('12');
    const elsewhere = titleBox(3);
    focus(elsewhere);
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Corcovado', 'Blue Bossa']);
    expect(toPage('Corcovado')).toBe('9');
    expect(screen.getByText('Blue Bossa moved').getAttribute('role')).toBe('status');
    expect(document.activeElement).toBe(elsewhere);
  });

  it('a row that passes another on Enter keeps the focus in its page box', async () => {
    await open({ seeds: THREE });
    enterPage('Blue Bossa', 2);
    expect(rowTitles()).toEqual(['Blue Bossa', 'Autumn Leaves', 'Corcovado']);
    expect(document.activeElement).toBe(pageBox('Blue Bossa'));
    expect(screen.getByText('Blue Bossa moved')).toBeTruthy();
  });

  it('says nothing moved for a song with no title', async () => {
    await open({ seeds: THREE });
    fireEvent.change(titleBox(7), { target: { value: '' } });
    enterPage('Song title', 11);
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Corcovado', 'Song title']);
    expect(movedLine()?.textContent).toBe('');
  });

  it('drops a typed text that is not a page, and the box shows the song\'s page again', async () => {
    await open({ seeds: THREE });
    for (const bad of ['0', '13', 'x', '']) {
      enterPage('Blue Bossa', bad);
      expect(pageBox('Blue Bossa').value).toBe('7');
    }
    expect(undoButton().disabled).toBe(true);
  });

  it('Pages shows three pages around the start under the row, and One page earlier or later moves the start', async () => {
    const { draws } = await open({ seeds: THREE });
    const pages = button('Show the pages of Blue Bossa');
    expect(pages.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(pages);
    expect(button('Hide the pages of Blue Bossa').getAttribute('aria-expanded')).toBe('true');
    const row = songRow('Blue Bossa');
    expect(Array.from(row.querySelectorAll('[data-page]')).map((el) => (el as HTMLElement).dataset.page)).toEqual(['6', '7', '8']);
    expect(draws.map((d) => d.page)).toEqual([6, 7, 8]);
    expect(within(row).getByText('Page 7')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'One page earlier' }));
    expect(pageBox('Blue Bossa').value).toBe('6');
    expect(toPage('Autumn Leaves')).toBe('5');
    expect(Array.from(songRow('Blue Bossa').querySelectorAll('[data-page]')).map((el) => (el as HTMLElement).dataset.page)).toEqual(['5', '6', '7']);
    fireEvent.click(within(songRow('Blue Bossa')).getByRole('button', { name: 'One page later' }));
    fireEvent.click(within(songRow('Blue Bossa')).getByRole('button', { name: 'One page later' }));
    expect(pageBox('Blue Bossa').value).toBe('8');
    // Each press is one step.
    fireEvent.click(undoButton());
    expect(pageBox('Blue Bossa').value).toBe('7');
    fireEvent.click(button('Hide the pages of Blue Bossa'));
    expect(songRow('Blue Bossa').querySelector('[data-page]')).toBeNull();
  });

  it('One page later past another start moves the row and keeps the focus on the button', async () => {
    await open({ seeds: THREE });
    fireEvent.click(button('Show the pages of Blue Bossa'));
    fireEvent.click(within(songRow('Blue Bossa')).getByRole('button', { name: 'One page later' }));
    fireEvent.click(within(songRow('Blue Bossa')).getByRole('button', { name: 'One page later' }));
    expect(pageBox('Blue Bossa').value).toBe('9');
    // Two songs start on page 9: the one moved there comes after.
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Corcovado', 'Blue Bossa']);
    expect(screen.getByText('Blue Bossa moved')).toBeTruthy();
    expect(document.activeElement).toBe(within(songRow('Blue Bossa')).getByRole('button', { name: 'One page later' }));
  });

  it('One page earlier is off on page 1, and One page later on the last page', async () => {
    await open();
    addSong('First', 1);
    addSong('Last', 12);
    fireEvent.click(button('Show the pages of First'));
    expect((within(songRow('First')).getByRole('button', { name: 'One page earlier' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button('Show the pages of Last'));
    expect((within(songRow('Last')).getByRole('button', { name: 'One page later' }) as HTMLButtonElement).disabled).toBe(true);
    // Only one song's pages show at a time.
    expect(songRow('First').querySelector('[data-page]')).toBeNull();
  });

  it('a tap on a page picture does nothing', async () => {
    await open({ seeds: THREE });
    fireEvent.click(button('Show the pages of Blue Bossa'));
    const picture = songRow('Blue Bossa').querySelector('[data-page="8"] [data-thumb]') as HTMLElement;
    expect(picture.tagName).not.toBe('BUTTON');
    fireEvent.click(picture);
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado']);
    expect(undoButton().disabled).toBe(true);
  });

  it('says so under a picture that cannot be drawn', async () => {
    await open({ seeds: THREE, failPages: [8] });
    fireEvent.click(button('Show the pages of Blue Bossa'));
    await flush();
    expect(within(songRow('Blue Bossa').querySelector('[data-page="8"]') as HTMLElement).getByText('This page could not be drawn. You can still mark it.')).toBeTruthy();
    expect(within(songRow('Blue Bossa').querySelector('[data-page="7"]') as HTMLElement).queryByText(/could not be drawn/)).toBeNull();
  });

  it('Remove takes the song away, puts the focus in the row that takes its place, and warns when a saved song goes', async () => {
    await open({ seeds: THREE });
    expect(screen.queryByText(/will be removed/)).toBeNull();
    fireEvent.click(button('Remove the song that starts on page 7'));
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Corcovado']);
    expect(toPage('Autumn Leaves')).toBe('8');
    expect(document.activeElement).toBe(titleBox(9));
    expect(screen.getByText('1 song will be removed. Setlist lines that open it will show as missing.')).toBeTruthy();
    fireEvent.click(button('Remove the song that starts on page 9'));
    expect(document.activeElement).toBe(titleBox(3));
    fireEvent.click(button('Remove the song that starts on page 3'));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Songs in Fake PDF' }));
  });

  it('Remove drops a page typed in that row\'s box and not committed', async () => {
    await open({ seeds: THREE });
    fireEvent.change(pageBox('Blue Bossa'), { target: { value: '11' } });
    fireEvent.click(button('Remove the song that starts on page 7'));
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Corcovado']);
    fireEvent.click(undoButton());
    expect(pageBox('Blue Bossa').value).toBe('7');
  });

  describe('Undo', () => {
    it('is off until something changes', async () => {
      await open({ seeds: THREE });
      expect(undoButton().disabled).toBe(true);
      fireEvent.click(button('Show the pages of Blue Bossa'));
      expect(undoButton().disabled).toBe(true);
    });

    it('steps back one change a press, as far as the opening state: a remove, a move, a title, an added song', async () => {
      await open({ seeds: THREE });
      fireEvent.click(button('Remove the song that starts on page 3'));
      enterPage('Corcovado', 4);
      for (const typed of ['B', 'Bl', 'Blu']) fireEvent.change(titleBox(7), { target: { value: typed } });
      addSong('Desafinado', 11);
      expect(rowTitles()).toEqual(['Corcovado', 'Blu', 'Desafinado']);
      fireEvent.click(undoButton());
      expect(rowTitles()).toEqual(['Corcovado', 'Blu']);
      fireEvent.click(undoButton());
      // Three keystrokes in one title are one step.
      expect(rowTitles()).toEqual(['Corcovado', 'Blue Bossa']);
      fireEvent.click(undoButton());
      expect(rowTitles()).toEqual(['Blue Bossa', 'Corcovado']);
      fireEvent.click(undoButton());
      expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado']);
      expect(undoButton().disabled).toBe(true);
      expect(screen.queryByText(/will be removed/)).toBeNull();
    });

    it('takes away a page typed and not committed, and only that', async () => {
      await open({ seeds: THREE });
      fireEvent.change(titleBox(3), { target: { value: 'Autumn' } });
      fireEvent.change(pageBox('Blue Bossa'), { target: { value: '11' } });
      fireEvent.click(undoButton());
      expect(pageBox('Blue Bossa').value).toBe('7');
      expect(titleBox(3).value).toBe('Autumn');
    });

    it('clears the moved line', async () => {
      await open({ seeds: THREE });
      enterPage('Blue Bossa', 2);
      expect(screen.getByText('Blue Bossa moved')).toBeTruthy();
      fireEvent.click(undoButton());
      expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado']);
      expect(screen.queryByText('Blue Bossa moved')).toBeNull();
    });
  });

  it('Find a song shows only the rows whose title holds it; the count stays the whole PDF\'s', async () => {
    await open({ seeds: THREE });
    const find = screen.getByRole('searchbox', { name: 'Find a song' });
    fireEvent.change(find, { target: { value: '  BOSSA ' } });
    expect(rowTitles()).toEqual(['Blue Bossa']);
    expect(screen.getByText('3 songs')).toBeTruthy();
    fireEvent.change(find, { target: { value: 'zzz' } });
    expect(rowTitles()).toEqual([]);
    fireEvent.change(find, { target: { value: '' } });
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado']);
  });

  describe('a long PDF', () => {
    const BIG = Array.from({ length: 246 }, (_, i) => ({ entryId: `e${i}`, title: `Song ${i + 1}`, first: i + 3, last: i + 3 }));

    it('mounts the first rows of a 246-song PDF and a gap for the rest, and no canvas until a row shows its pages', async () => {
      const { drawThumb } = await open({ numPages: 400, seeds: BIG });
      expect(screen.getByText('246 songs')).toBeTruthy();
      expect(screen.getAllByRole('listitem')).toHaveLength(40);
      expect(screen.getAllByRole('textbox', { name: /^Title of the song/ })).toHaveLength(40);
      const gap = screen.getByRole('list').lastElementChild as HTMLElement;
      expect(gap.getAttribute('aria-hidden')).toBe('true');
      expect(gap.style.height).toBe(`${206 * 61}px`);
      expect(document.querySelectorAll('canvas')).toHaveLength(0);
      expect(drawThumb).not.toHaveBeenCalled();
    });

    it('mounts the rows on screen as the table scrolls', async () => {
      await open({ numPages: 400, seeds: BIG });
      const scroller = screen.getByRole('list').parentElement as HTMLElement;
      Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 610 });
      scroller.scrollTop = 61 * 200;
      fireEvent.scroll(scroller);
      const shown = rowTitles();
      expect(shown).toContain('Song 201');
      expect(shown).not.toContain('Song 1');
      expect(shown.length).toBeLessThan(60);
    });

    it('Show it mounts and focuses a song far down the table', async () => {
      await open({ numPages: 400, seeds: BIG });
      fireEvent.change(screen.getByRole('searchbox', { name: 'Find a song' }), { target: { value: 'Song 230' } });
      fireEvent.change(titleBox(232), { target: { value: '' } });
      fireEvent.change(screen.getByRole('searchbox', { name: 'Find a song' }), { target: { value: '' } });
      expect(screen.queryByRole('textbox', { name: 'Title of the song that starts on page 232' })).toBeNull();
      fireEvent.click(button('Show it'));
      expect(document.activeElement).toBe(titleBox(232));
    });
  });

  describe('the page strip, from 1024 px', () => {
    it('shows every page with the songs that start on it, and holds a canvas only for the pages near the screen', async () => {
      wideScreen();
      const { draws } = await open({ numPages: 400, seeds: THREE });
      const strip = document.querySelector('[data-page-strip]') as HTMLElement;
      expect(strip.querySelectorAll('[data-page]')).toHaveLength(400);
      expect(strip.querySelectorAll('canvas')).toHaveLength(8);
      expect(draws.map((d) => d.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(within(strip.querySelector('[data-page="7"]')!.parentElement!).getByText('Blue Bossa')).toBeTruthy();
      // A picture is not a control; the only buttons are "A song starts here" under the pages no song starts on.
      expect(within(strip).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(
        Array.from({ length: 400 }, (_, i) => i + 1).filter((p) => ![3, 7, 9].includes(p)).map((p) => `A song starts on page ${p}`),
      );
      expect(strip.querySelector('[data-thumb]')?.tagName).toBe('DIV');
    });

    it('frees the canvas of a page that scrolls away, and every draw when the dialog closes', async () => {
      wideScreen();
      const { draws, unmount } = await open({ numPages: 400, seeds: THREE });
      const first = draws.slice(0, 8);
      await act(async () => { viewport.setNear([201, 202, 203]); });
      for (const d of first) {
        expect(d.cancel).toHaveBeenCalledTimes(1);
        expect(d.canvas.width).toBe(0);
      }
      expect(draws.slice(8).map((d) => d.page)).toEqual([201, 202, 203]);
      unmount();
      expect(draws.slice(8).map((d) => d.cancel.mock.calls.length)).toEqual([1, 1, 1]);
    });

    it('keeps the header lines in place; on a phone they scroll away with the table and the count stays', async () => {
      await open({ seeds: THREE });
      const scroller = () => screen.getByRole('list').parentElement as HTMLElement;
      const hint = 'Check each title and the page it starts on. A song runs to the page before the next one starts.';
      expect(scroller().contains(screen.getByText(hint))).toBe(true);
      expect(scroller().contains(screen.getByText('3 songs'))).toBe(false);
      expect(document.querySelector('[data-page-strip]')).toBeNull();
      cleanup();
      __resetDialogStack();
      wideScreen();
      await open({ seeds: THREE });
      expect(scroller().contains(screen.getByText(hint))).toBe(false);
      expect(screen.getByRole('button', { name: 'Show the pages of Blue Bossa' }).textContent).toBe('Pages');
    });
  });

  describe('layout from 1024 px and below', () => {
    // Three guessed songs: Autumn Leaves, Wave, Desafinado.
    const GUESSED: readonly FirstPageText[] = [
      titledPage('Autumn Leaves'), untitledPage(), titledPage('Wave'), titledPage('Wave'), titledPage('Desafinado'), untitledPage(),
    ];
    const openGuessed = () => open({ numPages: 6, doc: fakeDoc(6, vi.fn(async (n: number) => GUESSED[n - 1])) });
    it('from 1024 px: the hint, then the count and the guess lines on one line, then Find and Clear side by side', async () => {
      wideScreen();
      await openGuessed();
      await screen.findByText('3 songs');
      const lines = document.querySelector('[data-status-lines]') as HTMLElement;
      expect(lines.className).toContain('flex');
      expect(within(lines).getByText('3 songs')).toBeTruthy();
      expect(within(lines).getByText('3 songs are guesses from the page text.')).toBeTruthy();
      const find = document.querySelector('[data-find-row]') as HTMLElement;
      expect(find.className).toContain('flex');
      expect(within(find).getByRole('searchbox', { name: 'Find a song' })).toBeTruthy();
      expect(within(find).getByRole('button', { name: 'Clear the guesses' })).toBeTruthy();
      // Nothing of the header is in the scrolling table.
      expect((screen.getByRole('list').parentElement as HTMLElement).contains(screen.getByText(/^Check each title/))).toBe(false);
    });

    it('from 1024 px the Guess tag is a column of the row; below it, a line under the title', async () => {
      wideScreen();
      await openGuessed();
      await screen.findByText('3 songs');
      const grid = songRow('Wave').firstElementChild as HTMLElement;
      expect(within(grid).getByText('Guess')).toBeTruthy();
      expect(Array.from(grid.children).map((el) => (el as HTMLElement).dataset.field ?? el.tagName)).toEqual(
        ['title', 'page', 'SPAN', 'guess', 'pages', 'remove'],
      );
      cleanup();
      __resetDialogStack();
      vi.unstubAllGlobals();
      await openGuessed();
      await screen.findByText('3 songs');
      const narrow = songRow('Wave').firstElementChild as HTMLElement;
      expect(within(narrow).queryByText('Guess')).toBeNull();
      expect(within(songRow('Wave')).getByText('Guess')).toBeTruthy();
    });

    it('Undo, Cancel and done share one line at every width, never wrapping a label, each at least 44 px', async () => {
      await open({ seeds: THREE });
      const row = document.querySelector('[data-done-row]') as HTMLElement;
      const buttons = within(row).getAllByRole('button');
      expect(buttons.map((b) => b.textContent)).toEqual(['Undo', 'Cancel', 'Use these songs']);
      // Below 1024 px: Undo and Cancel at their own width, done taking the rest; if the labels cannot fit, the Cancel
      // and done pair wraps under Undo.
      expect(row.className).toContain('flex-wrap');
      for (const b of buttons) expect(b.className).toContain('whitespace-nowrap');
      for (const b of buttons) expect(b.className).toContain('min-h-11');
      expect(buttons[2].className).toContain('flex-1');
      cleanup();
      __resetDialogStack();
      wideScreen();
      await open({ seeds: THREE });
      expect(within(document.querySelector('[data-done-row]') as HTMLElement).getAllByRole('button').map((b) => b.textContent))
        .toEqual(['Cancel', 'Undo', 'Use these songs']);
    });

    it('from 1024 px the strip\'s columns are a picture wide, and "A song starts here" is no wider than its picture', async () => {
      wideScreen();
      await open({ seeds: THREE });
      const strip = document.querySelector('[data-page-strip]') as HTMLElement;
      expect((strip.firstElementChild as HTMLElement).className).toContain('grid-cols-[repeat(auto-fill,120px)]');
      const cell = strip.querySelector('[data-strip-page="5"]') as HTMLElement;
      expect(cell.style.width).toBe('120px');
      expect((cell.querySelector('[data-thumb]') as HTMLElement).style.width).toBe('120px');
      expect(within(cell).getByRole('button', { name: 'A song starts on page 5' }).className).toContain('whitespace-normal');
    });

    it('below 1024 px a row\'s pages are each as wide as their picture, button included', async () => {
      await open({ seeds: THREE });
      fireEvent.click(button('Show the pages of Blue Bossa'));
      const press = within(songRow('Blue Bossa')).getByRole('button', { name: 'A song starts on page 8' });
      expect((press.parentElement as HTMLElement).style.width).toBe('104px');
    });

    it('at 1024 px the fixed columns are narrower than from 1280 px, to give the title room', async () => {
      wideScreen();
      await open({ seeds: THREE });
      const grid = songRow('Blue Bossa').firstElementChild as HTMLElement;
      expect(grid.className).toContain('grid-cols-[minmax(0,1fr)_4rem_3.5rem_3.5rem_4.5rem_2.75rem]');
      expect(grid.className).toContain('xl:grid-cols-[minmax(0,1fr)_5rem_4rem_4rem_5rem_2.75rem]');
    });

    it('the moved line sits on a line other things size, cut to one line, so nothing moves when it fills', async () => {
      await open({ seeds: THREE });
      expect(movedLine().getAttribute('role')).toBe('status');
      expect(movedLine().className).toContain('truncate');
      expect(movedLine().parentElement?.contains(screen.getByText('3 songs'))).toBe(true);
      cleanup();
      __resetDialogStack();
      wideScreen();
      await open({ seeds: THREE });
      expect(movedLine().className).toContain('truncate');
      expect(movedLine().parentElement).toBe(document.querySelector('[data-find-row]'));
      enterPage('Blue Bossa', 2);
      expect(movedLine().textContent).toBe('Blue Bossa moved');
    });
  });

  describe('the strip follows the song, from 1024 px', () => {
    const BIG = Array.from({ length: 100 }, (_, i) => ({ entryId: `e${i}`, title: `Song ${i + 1}`, first: i + 1, last: i + 1 }));
    /** jsdom lays nothing out: each strip cell is 200 px tall, one under another, and the strip shows 600 px. */
    function layOutStrip() {
      const strip = document.querySelector('[data-page-strip]') as HTMLElement;
      Object.defineProperty(strip, 'clientHeight', { configurable: true, value: 600 });
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
        return this.dataset.stripPage ? 200 : 0;
      });
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const page = Number((this as HTMLElement).dataset?.stripPage);
        const top = page ? (page - 1) * 200 - strip.scrollTop : 0;
        return { top, bottom: top + 200, left: 0, right: 100, width: 100, height: 200, x: 0, y: top, toJSON: () => ({}) };
      });
      return strip;
    }
    afterEach(() => { vi.restoreAllMocks(); });

    it('brings a song\'s first page into the strip when its page or title box takes the focus, or its Pages is pressed', async () => {
      wideScreen();
      await open({ numPages: 100, seeds: BIG });
      const strip = layOutStrip();
      focus(pageBox('Song 30'));
      expect(strip.scrollTop).toBe(29 * 200 + 200 - 600);
      focus(titleBox(2));
      expect(strip.scrollTop).toBe(200);
      fireEvent.click(button('Show the pages of Song 20'));
      expect(strip.scrollTop).toBe(19 * 200 + 200 - 600);
      // In view already: the strip stays.
      focus(titleBox(19));
      expect(strip.scrollTop).toBe(19 * 200 + 200 - 600);
    });

    it('a song added from the add row does not open its pages under it; the strip scrolls to it', async () => {
      wideScreen();
      await open({ numPages: 100, seeds: BIG.slice(0, 10) });
      const strip = layOutStrip();
      addSong('Late One', 60);
      expect(songRow('Late One').querySelector('[data-page]')).toBeNull();
      expect(button('Show the pages of Late One').getAttribute('aria-expanded')).toBe('false');
      expect(strip.scrollTop).toBe(59 * 200 + 200 - 600);
    });

    it('below 1024 px a song added from the add row opens its pages under it', async () => {
      await open({ seeds: THREE });
      addSong('Late One', 11);
      expect(button('Hide the pages of Late One').getAttribute('aria-expanded')).toBe('true');
    });
  });

  describe('A song starts here', () => {
    it('from 1024 px, under a page of the strip no song starts on: adds an untitled song, one step, with the focus in its title', async () => {
      wideScreen();
      await open({ seeds: THREE });
      const strip = document.querySelector('[data-page-strip]') as HTMLElement;
      expect(within(strip).queryByRole('button', { name: 'A song starts on page 7' })).toBeNull();
      const press = within(strip).getByRole('button', { name: 'A song starts on page 5' });
      expect(press.className).toContain('min-h-11');
      expect(press.textContent).toBe('A song starts here');
      fireEvent.click(press);
      expect(rowTitles()).toEqual(['Autumn Leaves', 'Song title', 'Blue Bossa', 'Corcovado']);
      expect(document.activeElement).toBe(titleBox(5));
      expect(screen.getByText('1 song needs a fix before you can save.')).toBeTruthy();
      expect(within(strip).queryByRole('button', { name: 'A song starts on page 5' })).toBeNull();
      // Its pages do not open under it: the strip shows them.
      expect(songRow('Song title').querySelector('[data-page]')).toBeNull();
      fireEvent.click(undoButton());
      expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado']);
    });

    it('clears a filter, which would hide the untitled song', async () => {
      wideScreen();
      await open({ seeds: THREE });
      fireEvent.change(screen.getByRole('searchbox', { name: 'Find a song' }), { target: { value: 'corc' } });
      fireEvent.click(within(document.querySelector('[data-page-strip]') as HTMLElement).getByRole('button', { name: 'A song starts on page 11' }));
      expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Corcovado', 'Song title']);
      expect(document.activeElement).toBe(titleBox(11));
    });

    it('below 1024 px, under a page a row shows that no song starts on', async () => {
      await open({ seeds: THREE });
      fireEvent.click(button('Show the pages of Blue Bossa'));
      const row = songRow('Blue Bossa');
      expect(within(row).getAllByRole('button', { name: /^A song starts on page/ }).map((b) => b.getAttribute('aria-label')))
        .toEqual(['A song starts on page 6', 'A song starts on page 8']);
      fireEvent.click(within(row).getByRole('button', { name: 'A song starts on page 8' }));
      expect(rowTitles()).toEqual(['Autumn Leaves', 'Blue Bossa', 'Song title', 'Corcovado']);
      expect(document.activeElement).toBe(titleBox(8));
      expect(toPage('Blue Bossa')).toBe('7');
    });
  });

  it('One page earlier and later are offered from the page typed in the box, before it is committed', async () => {
    await open({ seeds: THREE });
    fireEvent.click(button('Show the pages of Blue Bossa'));
    const earlier = () => within(songRow('Blue Bossa')).getByRole('button', { name: 'One page earlier' }) as HTMLButtonElement;
    const later = () => within(songRow('Blue Bossa')).getByRole('button', { name: 'One page later' }) as HTMLButtonElement;
    fireEvent.change(pageBox('Blue Bossa'), { target: { value: '1' } });
    expect(earlier().disabled).toBe(true);
    fireEvent.change(pageBox('Blue Bossa'), { target: { value: '12' } });
    expect(later().disabled).toBe(true);
    expect(earlier().disabled).toBe(false);
    fireEvent.change(pageBox('Blue Bossa'), { target: { value: 'x' } });
    expect(earlier().disabled).toBe(false);
    expect(later().disabled).toBe(false);
  });

  it('adding a song a filter would hide clears the filter', async () => {
    await open({ seeds: THREE });
    const find = screen.getByRole('searchbox', { name: 'Find a song' }) as HTMLInputElement;
    fireEvent.change(find, { target: { value: 'blue' } });
    addSong('Blue Moon', 11);
    // It matches: the filter stays.
    expect(find.value).toBe('blue');
    expect(rowTitles()).toEqual(['Blue Bossa', 'Blue Moon']);
    addSong('Wave', 12);
    expect(find.value).toBe('');
    expect(rowTitles()).toContain('Wave');
  });

  it('after the last Undo step the focus goes to the heading, not to the page behind the dialog', async () => {
    await open({ seeds: THREE });
    fireEvent.click(button('Remove the song that starts on page 3'));
    fireEvent.click(button('Remove the song that starts on page 9'));
    focus(undoButton());
    fireEvent.click(undoButton());
    expect(document.activeElement).toBe(undoButton());
    fireEvent.click(undoButton());
    expect(undoButton().disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Songs in Fake PDF' }));
    // A typed page that was the only change goes the same way.
    fireEvent.change(pageBox('Blue Bossa'), { target: { value: '5' } });
    focus(undoButton());
    fireEvent.click(undoButton());
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Songs in Fake PDF' }));
  });

  it('keeps the needs-a-fix status line mounted from the start, so its first line is announced', async () => {
    await open({ seeds: THREE });
    const line = (document.querySelector('[data-fix-row]') as HTMLElement).querySelector('[role="status"]') as HTMLElement;
    expect(line.textContent).toBe('');
    expect(line.className).toBe('sr-only');
    expect(screen.queryByRole('button', { name: 'Show it' })).toBeNull();
    fireEvent.change(titleBox(7), { target: { value: '' } });
    expect(line.isConnected).toBe(true);
    expect(line.textContent).toBe('1 song needs a fix before you can save.');
    expect(button('Show it')).toBeTruthy();
  });

  it('keeps the add row\'s typed title and page, and its focus, when the width crosses 1024 px', async () => {
    const listeners = new Set<() => void>();
    let wide = false;
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() { return wide && query === '(min-width: 1024px)'; },
      media: query,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }));
    await open({ seeds: THREE });
    const newTitle = () => screen.getByRole('textbox', { name: 'Title of the new song' }) as HTMLInputElement;
    const newPage = () => screen.getByRole('textbox', { name: 'Page' }) as HTMLInputElement;
    focus(newTitle());
    fireEvent.change(newTitle(), { target: { value: 'Half a Tune' } });
    fireEvent.change(newPage(), { target: { value: '11' } });
    const before = newTitle();
    await act(async () => { wide = true; for (const fn of [...listeners]) fn(); });
    expect(document.querySelector('[data-page-strip]')).not.toBeNull();
    expect(newTitle()).not.toBe(before);
    expect(newTitle().value).toBe('Half a Tune');
    expect(newPage().value).toBe('11');
    expect(document.activeElement).toBe(newTitle());
  });

  it('applies a page typed and not committed when the done button is pressed', async () => {
    const { onDone } = await open({ seeds: THREE });
    fireEvent.change(pageBox('Blue Bossa'), { target: { value: '5' } });
    fireEvent.click(doneButton());
    expect(onDone.mock.calls[0][0].map((s: EditorSongLike) => [s.title, s.first, s.last])).toEqual([
      ['Autumn Leaves', 3, 4], ['Blue Bossa', 5, 8], ['Corcovado', 9, 12],
    ]);
  });

  it('saves nothing when the page typed leaves something to fix, and shows the fix line', async () => {
    const { onDone } = await open();
    addSong('Wave', 12);
    addSong('wave', 5);
    fireEvent.change(pageBox('wave'), { target: { value: '12' } });
    // Nothing to fix on screen yet: done is offered, applies the page, and the note shows.
    fireEvent.click(doneButton());
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByText('1 song needs a fix before you can save.')).toBeTruthy();
  });

  it('offers the done button when the page typed would clear the note on screen', async () => {
    const { onDone } = await open();
    addSong('Wave', 12);
    addSong('wave', 12);
    expect(doneButton().disabled).toBe(true);
    fireEvent.change(within(songRow('wave')).getByRole('textbox', { name: 'Page where wave starts' }), { target: { value: '8' } });
    expect(doneButton().disabled).toBe(false);
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('applies a page typed in one row before a button acts elsewhere, as leaving the box would', async () => {
    await open({ seeds: THREE });
    // No Enter and no blur, as on a phone.
    fireEvent.change(pageBox('Blue Bossa'), { target: { value: '5' } });
    fireEvent.click(button('Show the pages of Corcovado'));
    expect(toPage('Autumn Leaves')).toBe('4');
    expect(pageBox('Blue Bossa').value).toBe('5');
  });

  it('asks before Cancel throws away a page typed and not committed', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const { onCancel } = await open({ seeds: THREE });
    fireEvent.change(pageBox('Blue Bossa'), { target: { value: '5' } });
    fireEvent.click(button('Cancel'));
    expect(confirm).toHaveBeenCalledWith('Discard the songs you marked?');
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('asks before discarding a change, from Cancel and from Escape', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const { onCancel } = await open();
    addSong('Wave', 2);
    fireEvent.click(button('Cancel'));
    expect(confirm).toHaveBeenCalledWith('Discard the songs you marked?');
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(onCancel).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(button('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('leaves without asking when nothing changed, or after every change is undone', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const { onCancel } = await open({ seeds: THREE });
    fireEvent.click(button('Show the pages of Blue Bossa'));
    fireEvent.click(button('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Remove the song that starts on page 7'));
    fireEvent.click(undoButton());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('disables every control while the caller is saving, and ignores Escape', async () => {
    const { onCancel } = await open({ busy: true, seeds: THREE });
    const buttons = screen.getAllByRole('button') as HTMLButtonElement[];
    expect(buttons.length).toBeGreaterThan(8);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    const fields = screen.getAllByRole('textbox') as HTMLInputElement[];
    expect(fields.every((f) => f.disabled)).toBe(true);
    expect((screen.getByRole('searchbox', { name: 'Find a song' }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows the caller\'s notice and its own label on the done button', async () => {
    await open({ doneLabel: 'Save songs', notice: <p>Drive is slow.</p> });
    expect(screen.getByRole('button', { name: 'Save songs' })).toBeTruthy();
    expect(screen.getByText('Drive is slow.')).toBeTruthy();
  });

  it('destroys the document once when it unmounts', async () => {
    const { doc, unmount } = await open();
    expect(doc.destroy).not.toHaveBeenCalled();
    unmount();
    expect(doc.destroy).toHaveBeenCalledTimes(1);
  });

  it('destroys a document that finishes opening after the dialog is gone', async () => {
    const doc = fakeDoc(12);
    let resolve: (d: ThumbDoc) => void = () => {};
    const loadDoc = vi.fn(() => new Promise<ThumbDoc>((r) => { resolve = r; }));
    const view = render(
      <ContentsEditorDialog
        pdfUrl="blob:fake" pdfTitle="Fake PDF" seeds={[]} doneLabel="Use these songs" onCancel={vi.fn()} onDone={vi.fn()}
        loadDoc={loadDoc} drawThumb={fakeDraw().drawThumb}
      />,
    );
    view.unmount();
    await act(async () => { resolve(doc); });
    expect(doc.destroy).toHaveBeenCalledTimes(1);
  });
});

type EditorSongLike = { title: string; first: number; last: number };

describe('guesses from the page text', () => {
  const GUESS_LINE = 'A guess from the page. Check the title and the page.';
  const LOOKING = 'Looking for song titles…';
  const CLEAR = 'Clear the guesses';
  // Three songs of two pages each: no title on page 2, the same title on page 4.
  const SONG_PAGES: readonly FirstPageText[] = [
    titledPage('Autumn Leaves'), untitledPage(), titledPage('Wave'), titledPage('Wave'), titledPage('Desafinado'), untitledPage(),
  ];
  const textOf = (pages: readonly FirstPageText[]) => vi.fn(async (n: number) => pages[n - 1]);
  /** A `pageText` whose page 1 waits for `release`. */
  function heldText(pages: readonly FirstPageText[] = SONG_PAGES) {
    let release: () => void = () => {};
    const first = new Promise<FirstPageText>((resolve) => { release = () => resolve(pages[0]); });
    const pageText = vi.fn((n: number) => (n === 1 ? first : Promise.resolve(pages[n - 1])));
    return { pageText, release: () => act(async () => { release(); }) };
  }
  const openSongs = async (props: Parameters<typeof open>[0] = {}) => {
    const pageText = textOf(SONG_PAGES);
    const opened = await open({ numPages: 6, doc: fakeDoc(6, pageText), ...props });
    return { ...opened, pageText };
  };
  const guessTags = () => screen.queryAllByText('Guess');
  const clearButton = () => screen.queryByRole('button', { name: CLEAR }) as HTMLButtonElement | null;

  beforeEach(() => {
    viewport.near = new Set([1, 2, 3]);
    viewport.listeners.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    __resetDialogStack();
  });

  it('opens with the songs it read, each tagged as a guess, ready to use; the full line shows with a song\'s pages', async () => {
    await openSongs();
    expect(await screen.findByText('3 songs')).toBeTruthy();
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Wave', 'Desafinado']);
    expect(screen.getByText('3 songs are guesses from the page text.').getAttribute('role')).toBe('status');
    expect(guessTags()).toHaveLength(3);
    expect(screen.queryByText(GUESS_LINE)).toBeNull();
    fireEvent.click(button('Show the pages of Wave'));
    expect(within(songRow('Wave')).getByText(GUESS_LINE)).toBeTruthy();
    expect(doneButton().disabled).toBe(false);
    expect(screen.queryByText(LOOKING)).toBeNull();
    // The guesses are where the editor opened: nothing to undo.
    expect(undoButton().disabled).toBe(true);
  });

  it('says it is looking while the pages are read, and a song can be added meanwhile', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    expect(screen.getByText(LOOKING).getAttribute('role')).toBe('status');
    expect(screen.getByText('No songs marked')).toBeTruthy();
    addSong('By hand', 2);
    await release();
    await waitFor(() => expect(screen.queryByText(LOOKING)).toBeNull());
    expect(screen.getByText('4 songs')).toBeTruthy();
  });

  it('keeps the done button off while the pages are read, so guesses that land late are seen before they are used', async () => {
    const { pageText, release } = heldText();
    const { onDone } = await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    addSong('By hand', 2);
    expect(doneButton().disabled).toBe(true);
    fireEvent.click(doneButton());
    expect(onDone).not.toHaveBeenCalled();
    await release();
    expect(await screen.findByText('4 songs')).toBeTruthy();
    expect(doneButton().disabled).toBe(false);
  });

  it('says looking, found and nothing in one status line that stays mounted, so each change is announced', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    const line = screen.getByText(LOOKING);
    await release();
    await screen.findByText('3 songs');
    expect(line.isConnected).toBe(true);
    expect(line.textContent).toBe('3 songs are guesses from the page text.');
    fireEvent.click(clearButton()!);
    expect(line.isConnected).toBe(true);
    expect(line.textContent).toBe('');
  });

  it('puts the focus on the heading when Clear the guesses takes its own button away', async () => {
    await openSongs();
    await screen.findByText('3 songs');
    focus(clearButton()!);
    fireEvent.click(clearButton()!);
    expect(clearButton()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Songs in Fake PDF' }));
  });

  it('scrolls the table by as much as the fill moved the row in view, so the song under the eye stays put', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    addSong('Mine', 4);
    act(() => { (document.activeElement as HTMLElement).blur(); });
    // jsdom lays nothing out: the row is at the table's top, and the fill pushes it 122 down (two rows above it).
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const key = (this as HTMLElement).dataset?.songKey;
      const pushed = screen.queryByText('4 songs') ? 122 : 0;
      const top = key ? pushed : 0;
      return { top, bottom: top + 61, left: 0, right: 390, width: 390, height: 61, x: 0, y: top, toJSON: () => ({}) };
    });
    const scroller = screen.getByRole('list').parentElement as HTMLElement;
    scroller.scrollTop = 500;
    await release();
    await screen.findByText('4 songs');
    expect(scroller.scrollTop).toBe(622);
  });

  it('turns the done button on again when the fill fails, so the songs can still be marked by hand', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    addSong('By hand', 2);
    expect(doneButton().disabled).toBe(true);
    // The fill measures a row before it dispatches: a measure that throws makes the whole fill throw.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => { throw new Error('no layout'); });
    await release();
    await waitFor(() => expect(screen.queryByText(LOOKING)).toBeNull());
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(doneButton().disabled).toBe(false);
  });

  it('Clear the guesses removes them all and reads nothing again; Undo brings them back', async () => {
    const { pageText } = await openSongs();
    await screen.findByText('3 songs');
    fireEvent.click(clearButton()!);
    expect(screen.getByText('No songs marked')).toBeTruthy();
    expect(clearButton()).toBeNull();
    expect(screen.queryByText(/guess/i)).toBeNull();
    await flush();
    expect(pageText).toHaveBeenCalledTimes(6);
    fireEvent.click(undoButton());
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Wave', 'Desafinado']);
    expect(guessTags()).toHaveLength(3);
  });

  it('Clear the guesses applies a page typed and not committed first, so the corrected song stays', async () => {
    await openSongs();
    await screen.findByText('3 songs');
    // No Enter and no blur, as on a phone.
    fireEvent.change(pageBox('Desafinado'), { target: { value: '6' } });
    fireEvent.click(clearButton()!);
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(titleBox(6).value).toBe('Desafinado');
    expect(guessTags()).toHaveLength(0);
  });

  it('a guess whose title is edited or whose page is moved becomes an ordinary song, and Clear leaves it', async () => {
    await openSongs();
    await screen.findByText('3 songs');
    fireEvent.change(titleBox(3), { target: { value: 'Wave (Vou Te Contar)' } });
    expect(within(songRow('Wave (Vou Te Contar)')).queryByText('Guess')).toBeNull();
    expect(screen.getByText('2 songs are guesses from the page text.')).toBeTruthy();
    enterPage('Desafinado', 6);
    expect(within(songRow('Desafinado')).queryByText('Guess')).toBeNull();
    expect(screen.getByText('1 song is a guess from the page text.')).toBeTruthy();
    fireEvent.click(clearButton()!);
    expect(rowTitles()).toEqual(['Wave (Vou Te Contar)', 'Desafinado']);
  });

  it('never reads a PDF that already has songs', async () => {
    const { pageText } = await openSongs({ seeds: [{ entryId: 'e1', title: 'A', first: 2, last: 6 }] });
    await flush();
    expect(pageText).not.toHaveBeenCalled();
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(screen.queryByText(LOOKING)).toBeNull();
    expect(clearButton()).toBeNull();
  });

  it('opens empty on a scan, and adding by hand works', async () => {
    const pageText = textOf(Array.from({ length: 6 }, () => BLANK_PAGE));
    const { onDone } = await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    await waitFor(() => expect(screen.queryByText(LOOKING)).toBeNull());
    expect(screen.getByText('No songs marked')).toBeTruthy();
    expect(clearButton()).toBeNull();
    addSong('All of Me', 2);
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledWith([{ key: 'm1', title: 'All of Me', first: 2, last: 6 }], 6, expect.anything());
  });

  it('keeps a song added by hand while the pages were read, and the focus in the title being typed', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    addSong('My Wave', 3);
    focus(titleBox(3));
    await release();
    expect(await screen.findByText('3 songs')).toBeTruthy();
    expect(rowTitles()).toEqual(['Autumn Leaves', 'My Wave', 'Desafinado']);
    expect(within(songRow('My Wave')).queryByText('Guess')).toBeNull();
    expect(document.activeElement).toBe(titleBox(3));
    // Undo takes back the hand-added song, not the guesses as they were filled in, under the same keys.
    const autumn = songRow('Autumn Leaves').dataset.songKey;
    fireEvent.click(undoButton());
    expect(rowTitles()).toEqual(['Autumn Leaves', 'Desafinado']);
    expect(songRow('Autumn Leaves').dataset.songKey).toBe(autumn);
  });

  it('Cancel does not ask with only untouched guesses, and asks once one is edited', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const { onCancel } = await openSongs();
    await screen.findByText('3 songs');
    fireEvent.click(button('Cancel'));
    expect(confirm).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.change(titleBox(3), { target: { value: 'Wave 2' } });
    fireEvent.click(button('Cancel'));
    expect(confirm).toHaveBeenCalledWith('Discard the songs you marked?');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('stops reading when it unmounts: no further page is read, and nothing is logged', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { pageText, release } = heldText();
    const { doc, unmount } = await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    unmount();
    expect(doc.destroy).toHaveBeenCalledTimes(1);
    await release();
    await flush();
    expect(pageText).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it('hands the guessed songs to onDone as plain songs', async () => {
    const { onDone } = await openSongs();
    await screen.findByText('3 songs');
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledWith(
      [
        { key: 'm1', title: 'Autumn Leaves', first: 1, last: 2 },
        { key: 'm2', title: 'Wave', first: 3, last: 4 },
        { key: 'm3', title: 'Desafinado', first: 5, last: 6 },
      ],
      6,
      expect.anything(),
    );
  });

  it('disables Clear the guesses while the caller is saving', async () => {
    const { rerender, loadDoc, drawThumb, onCancel, onDone } = await openSongs();
    await screen.findByText('3 songs');
    expect(clearButton()!.disabled).toBe(false);
    rerender(
      <ContentsEditorDialog
        pdfUrl="blob:fake" pdfTitle="Fake PDF" seeds={[]} doneLabel="Use these songs" busy
        onCancel={onCancel} onDone={onDone} loadDoc={loadDoc} drawThumb={drawThumb}
      />,
    );
    expect(clearButton()!.disabled).toBe(true);
  });

  describe('from the PDF\'s printed table of contents', () => {
    const CONTENTS_LINE = 'From the table of contents. Check the title and the page.';
    const GARDENS = ['Amber', 'Birch', 'Cedar', 'Dune', 'Ember', 'Fjord'].map((w) => `${w} Garden`);
    // A table on page 1, then the six songs on pages 2 to 7, each borne out by its own title.
    const BOOK: readonly FirstPageText[] = [
      pageOf(GARDENS.map((name, i) => run(`${name} . . . . ${i + 2}`, 100 + i * 20, 11)), { bare: true }),
      ...GARDENS.map((name) => titledPage(name)),
    ];
    const openBook = () => open({ numPages: 7, doc: fakeDoc(7, textOf(BOOK)) });

    it('says the songs came from the table, on the line and with a song\'s pages, with the titles as printed', async () => {
      await openBook();
      expect(await screen.findByText('6 songs')).toBeTruthy();
      const status = screen.getByText("6 songs are from the PDF's table of contents. Check the titles and the pages.");
      expect(status.getAttribute('role')).toBe('status');
      expect(rowTitles()).toEqual(GARDENS);
      expect(guessTags()).toHaveLength(6);
      fireEvent.click(button('Show the pages of Birch Garden'));
      expect(within(songRow('Birch Garden')).getByText(CONTENTS_LINE)).toBeTruthy();
      expect(screen.queryByText(GUESS_LINE)).toBeNull();
    });

    it('Clear the guesses empties it, line and rows', async () => {
      await openBook();
      await screen.findByText('6 songs');
      fireEvent.click(clearButton()!);
      expect(screen.getByText('No songs marked')).toBeTruthy();
      expect(screen.queryByText(/table of contents/)).toBeNull();
      expect(rowTitles()).toEqual([]);
    });
  });
});

describe('songs the catalog already has', () => {
  beforeEach(() => {
    viewport.near = new Set([1, 2, 3]);
    viewport.listeners.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetDialogStack();
  });

  const NOTE = 'Left out: the catalog already has this song.';
  const ALL = 'The catalog already has every song marked here, so there is nothing to add. Mark a song it does not have.';
  const catalog = catalogTitleIndex([
    { title: 'Lush Life', song_id: 'lush-life', format: 'standard' } as SongSummary,
    { title: 'Act Naturally', song_id: 'act-naturally', format: 'barstock' } as SongSummary,
  ]);

  it('shows a newly added catalog song left out, struck through with a note on its row, and counts it in one line', async () => {
    await open({ catalog });
    addSong('Lush Life - Db Chords', 2);
    addSong('My Own Tune', 7);
    const row = songRow('Lush Life - Db Chords');
    expect(row.hasAttribute('data-left-out')).toBe(true);
    expect(within(row).getByText(NOTE)).toBeTruthy();
    expect(titleBox(2).className).toContain('line-through');
    expect(songRow('My Own Tune').hasAttribute('data-left-out')).toBe(false);
    expect(within(songRow('My Own Tune')).queryByText(NOTE)).toBeNull();
    expect(screen.getByText('2 songs')).toBeTruthy();
    expect(screen.getByText('1 song is left out: the catalog already has it.')).toBeTruthy();
  });

  it('counts many', async () => {
    await open({ catalog });
    addSong('Lush Life', 2);
    addSong('Act Naturally - E Chords', 4);
    addSong('My Own Tune', 7);
    expect(screen.getByText('2 songs are left out: the catalog already has them.')).toBeTruthy();
  });

  it('hands on only the kept songs; the left-out song still bounds the song before it', async () => {
    const { onDone } = await open({ catalog });
    addSong('My Own Tune', 2);
    addSong('Lush Life - Db Chords', 7);
    addSong('Another of Mine', 10);
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledWith(
      [{ key: 'm1', title: 'My Own Tune', first: 2, last: 6 }, { key: 'm3', title: 'Another of Mine', first: 10, last: 12 }],
      12,
      [
        { key: 'm1', title: 'My Own Tune', first: 2, last: 6 },
        { key: 'm2', title: 'Lush Life - Db Chords', first: 7, last: 9, leftOut: true },
        { key: 'm3', title: 'Another of Mine', first: 10, last: 12 },
      ],
    );
  });

  it('with every song left out, does not offer the done button and says why, and no fix line', async () => {
    const { onDone } = await open({ catalog });
    addSong('Lush Life - Db Chords', 2);
    addSong('Act Naturally', 7);
    expect(doneButton().disabled).toBe(true);
    expect(screen.getByText(ALL)).toBeTruthy();
    expect(screen.queryByText(/needs? a fix/)).toBeNull();
    fireEvent.click(doneButton());
    expect(onDone).not.toHaveBeenCalled();
    // A typed page does not offer it either.
    fireEvent.change(pageBox('Lush Life - Db Chords'), { target: { value: '5' } });
    expect(doneButton().disabled).toBe(true);
    addSong('My Own Tune', 10);
    expect(doneButton().disabled).toBe(false);
    expect(screen.queryByText(ALL)).toBeNull();
  });

  it('never leaves out a song already saved in the PDF\'s list', async () => {
    const { onDone } = await open({ catalog, seeds: [{ entryId: 'e1', title: 'Lush Life', first: 2, last: 12 }] });
    expect(screen.queryByText(NOTE)).toBeNull();
    addSong('Act Naturally - E Chords', 7);
    expect(within(songRow('Act Naturally - E Chords')).getByText(NOTE)).toBeTruthy();
    fireEvent.click(doneButton());
    expect(onDone.mock.calls[0][0]).toEqual([{ key: 'm1', entryId: 'e1', title: 'Lush Life', first: 2, last: 6 }]);
  });

  it('with skipSeeds, the seeds are not saved yet and are left out too', async () => {
    const { onDone } = await open({
      catalog, skipSeeds: true,
      seeds: [{ entryId: 'e0', title: 'Lush Life - Db Chords', first: 2, last: 6 }, { entryId: 'e1', title: 'My Own Tune', first: 7, last: 12 }],
    });
    expect(within(songRow('Lush Life - Db Chords')).getByText(NOTE)).toBeTruthy();
    fireEvent.click(doneButton());
    expect(onDone.mock.calls[0][0]).toEqual([{ key: 'm2', entryId: 'e1', title: 'My Own Tune', first: 7, last: 12 }]);
    expect(onDone.mock.calls[0][2].map((s: { leftOut?: true }) => s.leftOut === true)).toEqual([true, false]);
  });

  it('retitled so the catalog no longer has it, a song is kept again', async () => {
    await open({ catalog });
    addSong('Lush Life', 2);
    fireEvent.change(titleBox(2), { target: { value: 'Lush Life, My Arrangement' } });
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(doneButton().disabled).toBe(false);
  });

  it('without a catalog, leaves nothing out', async () => {
    const { onDone } = await open();
    addSong('Lush Life - Db Chords', 2);
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.click(doneButton());
    expect(onDone.mock.calls[0][0]).toHaveLength(1);
  });
});
