// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  await waitFor(() => expect(document.querySelector('[data-page]')).not.toBeNull());
  await flush();
  return { doc, draws, drawThumb, loadDoc, onDone, onCancel, ...view };
}

const row = (n: number) => document.querySelector(`[data-page="${n}"]`) as HTMLElement;
const startButtons = (n: number) => within(row(n)).getAllByRole('button', { name: `A song starts on page ${n}` });
const thumb = (n: number) => row(n).querySelector('[data-thumb]') as HTMLButtonElement;
const titleBox = (n: number) => screen.getByRole('textbox', { name: `Title of the song that starts on page ${n}` }) as HTMLInputElement;
const doneButton = () => screen.getByRole('button', { name: 'Use these songs' }) as HTMLButtonElement;

describe('ContentsEditorDialog', () => {
  beforeEach(() => {
    viewport.near = new Set([1, 2, 3]);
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

  it('holds a canvas only for the pages near the viewport, however long the PDF is', async () => {
    const { draws, drawThumb } = await open({ numPages: 400 });
    expect(document.querySelectorAll('[data-page]').length).toBe(400);
    expect(drawThumb).toHaveBeenCalledTimes(3);
    expect(draws.map((d) => d.page)).toEqual([1, 2, 3]);
    expect(document.querySelectorAll('canvas').length).toBe(3);
  });

  it('cancels the draw and frees the canvas of a page that scrolls away', async () => {
    const { draws } = await open({ numPages: 400 });
    const first = draws.slice(0, 3);
    await act(async () => { viewport.setNear([201, 202, 203]); });
    for (const d of first) {
      expect(d.cancel).toHaveBeenCalledTimes(1);
      expect(d.canvas.width).toBe(0);
      expect(d.canvas.height).toBe(0);
    }
    expect(draws.slice(3).map((d) => d.page)).toEqual([201, 202, 203]);
    expect(document.querySelectorAll('canvas').length).toBe(3);
    expect(Array.from(document.querySelectorAll('canvas')).every((c) => row(201).contains(c) || row(202).contains(c) || row(203).contains(c))).toBe(true);
  });

  it('cancels the draws still running when the dialog closes', async () => {
    const { draws, unmount } = await open();
    unmount();
    expect(draws.map((d) => d.cancel.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('keeps a page that cannot be drawn markable, with a line saying so', async () => {
    await open({ failPages: [2] });
    expect(screen.getByText('This page could not be drawn. You can still mark it.')).toBeTruthy();
    expect(within(row(2)).queryByText('This page could not be drawn. You can still mark it.')).toBeTruthy();
    expect(within(row(1)).queryByText('This page could not be drawn. You can still mark it.')).toBeNull();
    fireEvent.click(startButtons(2)[0]);
    expect(document.activeElement).toBe(titleBox(2));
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
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('marks two songs and hands them to onDone with the page count', async () => {
    const { onDone } = await open();
    expect(screen.getByText('No songs marked')).toBeTruthy();
    fireEvent.click(thumb(2));
    fireEvent.change(titleBox(2), { target: { value: 'All of Me' } });
    fireEvent.click(startButtons(7)[0]);
    fireEvent.change(titleBox(7), { target: { value: 'Wave' } });
    expect(screen.getByText('2 songs')).toBeTruthy();
    expect(doneButton().disabled).toBe(false);
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(
      [{ key: 'm1', title: 'All of Me', first: 2, last: 6 }, { key: 'm2', title: 'Wave', first: 7, last: 12 }],
      12,
      expect.anything(),
    );
  });

  it('shows the count of one song', async () => {
    await open();
    fireEvent.click(thumb(2));
    fireEvent.change(titleBox(2), { target: { value: 'All of Me' } });
    expect(screen.getByText('1 song')).toBeTruthy();
  });

  it('says what is missing: no marks, or a mark with no title', async () => {
    await open();
    expect(screen.getByText('Mark at least one song')).toBeTruthy();
    expect(doneButton().disabled).toBe(true);
    fireEvent.click(thumb(2));
    expect(within(row(2)).getByText('Give this song a title')).toBeTruthy();
    expect(screen.queryByText('Mark at least one song')).toBeNull();
    expect(doneButton().disabled).toBe(true);
  });

  it('says so when another song on the same pages has the title', async () => {
    await open();
    // Two songs on the PDF's last page both run over page 12 alone: the same pages.
    fireEvent.click(thumb(12));
    fireEvent.change(titleBox(12), { target: { value: 'Wave' } });
    fireEvent.click(screen.getByRole('button', { name: 'Another song starts on this page' }));
    // The first mark closes into a one-line button; the new one is open.
    expect(within(row(12)).getByRole('button', { name: /Wave/ })).toBeTruthy();
    expect(within(row(12)).queryByText('Another song on these pages has this title')).toBeNull();
    fireEvent.change(titleBox(12), { target: { value: 'wave' } });
    expect(within(row(12)).getByText('Another song on these pages has this title')).toBeTruthy();
    expect(doneButton().disabled).toBe(true);
  });

  it('opens the mark on a second tap of the page, and adds another only by the button', async () => {
    await open();
    fireEvent.click(thumb(2));
    fireEvent.click(thumb(2));
    expect(screen.getAllByRole('textbox', { name: 'Title of the song that starts on page 2' }).length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Another song starts on this page' }));
    // A second mark on the page: counted, open and focused; the first is a closed block.
    expect(screen.getByText('2 songs')).toBeTruthy();
    expect(screen.getAllByRole('textbox', { name: 'Title of the song that starts on page 2' }).length).toBe(1);
    expect(within(row(2)).getAllByRole('button').filter((b) => b.textContent?.includes('p. 2')).length).toBe(1);
    expect(document.activeElement).toBe(titleBox(2));
  });

  it('moves a mark to another row when its page is changed, and keeps the focus in the page box', async () => {
    await open();
    fireEvent.click(startButtons(7)[0]);
    fireEvent.change(titleBox(7), { target: { value: 'Wave' } });
    const pageBox = screen.getByLabelText('Starts on page') as HTMLInputElement;
    expect(pageBox.value).toBe('7');
    fireEvent.change(pageBox, { target: { value: '8' } });
    expect(row(7).contains(pageBox)).toBe(true);
    fireEvent.keyDown(pageBox, { key: 'Enter' });
    expect(within(row(7)).queryByRole('textbox')).toBeNull();
    expect(within(row(8)).getByRole('textbox', { name: 'Title of the song that starts on page 8' }).getAttribute('value')).toBe('Wave');
    const moved = screen.getByLabelText('Starts on page') as HTMLInputElement;
    expect(row(8).contains(moved)).toBe(true);
    expect(moved.value).toBe('8');
    expect(document.activeElement).toBe(moved);
  });

  it('moves a mark once when the page box is committed, not on each digit typed', async () => {
    await open({ numPages: 400 });
    fireEvent.click(startButtons(7)[0]);
    const box = () => screen.getByLabelText('Starts on page') as HTMLInputElement;
    const seen: number[] = [];
    const pageOfBlock = () => Array.from(document.querySelectorAll('[data-page]'))
      .find((r) => r.querySelector('[data-open-input="page"]'))?.getAttribute('data-page');
    for (const typed of ['2', '25', '250']) {
      fireEvent.change(box(), { target: { value: typed } });
      seen.push(Number(pageOfBlock()));
    }
    expect(seen).toEqual([7, 7, 7]);
    expect(box().value).toBe('250');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(pageOfBlock()).toBe('250');
    expect(box().value).toBe('250');
    expect(document.activeElement).toBe(box());
    expect(row(250).contains(box())).toBe(true);
  });

  it('moves a mark when the page box is left with a page typed in it', async () => {
    await open();
    fireEvent.click(startButtons(7)[0]);
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '9' } });
    fireEvent.blur(screen.getByLabelText('Starts on page'));
    expect(row(9).contains(screen.getByLabelText('Starts on page'))).toBe(true);
  });

  it('leaves the mark where it is while the page box holds something that is not a page', async () => {
    await open();
    fireEvent.click(startButtons(7)[0]);
    const pageBox = screen.getByLabelText('Starts on page') as HTMLInputElement;
    fireEvent.change(pageBox, { target: { value: '' } });
    fireEvent.change(pageBox, { target: { value: '13' } });
    expect(row(7).contains(screen.getByLabelText('Starts on page'))).toBe(true);
    fireEvent.blur(screen.getByLabelText('Starts on page'));
    expect(row(7).contains(screen.getByLabelText('Starts on page'))).toBe(true);
    expect((screen.getByLabelText('Starts on page') as HTMLInputElement).value).toBe('7');
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Starts on page'));
    expect((screen.getByLabelText('Starts on page') as HTMLInputElement).value).toBe('7');
  });

  it('applies a page typed and not committed when the done button is pressed', async () => {
    const { onDone } = await open();
    fireEvent.click(startButtons(7)[0]);
    fireEvent.change(titleBox(7), { target: { value: 'Wave' } });
    // A phone's number pad has no Return, and a tapped button does not take the focus: no Enter, no blur.
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '9' } });
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith([{ key: 'm1', title: 'Wave', first: 9, last: 12 }], 12, expect.anything());
    expect(row(9).contains(screen.getByLabelText('Starts on page'))).toBe(true);
  });

  it('saves nothing when the page typed leaves something to fix, and shows the note', async () => {
    const { onDone } = await open();
    fireEvent.click(thumb(12));
    fireEvent.change(titleBox(12), { target: { value: 'Wave' } });
    fireEvent.click(thumb(11));
    fireEvent.change(titleBox(11), { target: { value: 'Wave' } });
    expect(doneButton().disabled).toBe(false);
    // Both would run over page 12 alone: the same pages, the same title.
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '12' } });
    // Nothing on screen says why yet, so the button is not greyed: pressing it applies the page and shows the note.
    expect(doneButton().disabled).toBe(false);
    fireEvent.click(doneButton());
    expect(onDone).not.toHaveBeenCalled();
    expect(within(row(12)).getByText('Another song on these pages has this title')).toBeTruthy();
    expect(doneButton().disabled).toBe(true);
  });

  it('offers the done button when the page typed would clear the note on screen, and pressing it applies the page and saves', async () => {
    const { onDone } = await open();
    fireEvent.click(thumb(12));
    fireEvent.change(titleBox(12), { target: { value: 'Wave' } });
    fireEvent.click(screen.getByRole('button', { name: 'Another song starts on this page' }));
    fireEvent.change(titleBox(12), { target: { value: 'wave' } });
    expect(within(row(12)).getByText('Another song on these pages has this title')).toBeTruthy();
    expect(doneButton().disabled).toBe(true);
    // No Enter, no blur: the page is only typed.
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '11' } });
    expect(doneButton().disabled).toBe(false);
    // A text that is not a page of the PDF clears nothing.
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '13' } });
    expect(doneButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '11' } });
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(
      [{ key: 'm2', title: 'wave', first: 11, last: 11 }, { key: 'm1', title: 'Wave', first: 12, last: 12 }],
      12,
      expect.anything(),
    );
    expect(screen.queryByText('Another song on these pages has this title')).toBeNull();
  });

  /** Wave on page 12 (closed) and Wave on page 11 (open): nothing to fix until both run over page 12 alone. */
  const twoWaves = () => {
    fireEvent.click(thumb(12));
    fireEvent.change(titleBox(12), { target: { value: 'Wave' } });
    fireEvent.click(thumb(11));
    fireEvent.change(titleBox(11), { target: { value: 'Wave' } });
  };

  it('keeps the done button, with no note, when the song with a page typed is removed: the typed page goes with it', async () => {
    const { onDone } = await open();
    twoWaves();
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove the song that starts on page 11' }));
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(screen.queryByText('Another song on these pages has this title')).toBeNull();
    expect(doneButton().disabled).toBe(false);
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledWith([{ key: 'm1', title: 'Wave', first: 12, last: 12 }], 12, expect.anything());
  });

  it('takes the done button away when the song closes with a typed page that makes a note: the page is applied', async () => {
    const { onDone } = await open();
    twoWaves();
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '12' } });
    expect(doneButton().disabled).toBe(false);
    // The other song is opened, which closes this one: no Enter, no blur.
    fireEvent.click(within(row(12)).getByRole('button', { name: /Wave/ }));
    expect(within(row(11)).queryByRole('button', { name: /Wave/ })).toBeNull();
    expect(within(row(12)).getByText('Another song on these pages has this title')).toBeTruthy();
    expect(doneButton().disabled).toBe(true);
    fireEvent.click(doneButton());
    expect(onDone).not.toHaveBeenCalled();
  });

  it('gives the done button back when the song closes with a typed page that clears the note: the page is applied', async () => {
    const { onDone } = await open();
    fireEvent.click(thumb(12));
    fireEvent.change(titleBox(12), { target: { value: 'Wave' } });
    fireEvent.click(screen.getByRole('button', { name: 'Another song starts on this page' }));
    fireEvent.change(titleBox(12), { target: { value: 'wave' } });
    expect(doneButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '11' } });
    fireEvent.click(within(row(12)).getByRole('button', { name: /Wave/ }));
    expect(within(row(11)).getByRole('button', { name: /wave/ })).toBeTruthy();
    expect(screen.queryByText('Another song on these pages has this title')).toBeNull();
    expect(doneButton().disabled).toBe(false);
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledWith(
      [{ key: 'm2', title: 'wave', first: 11, last: 11 }, { key: 'm1', title: 'Wave', first: 12, last: 12 }],
      12,
      expect.anything(),
    );
  });

  it('asks before Cancel throws away a page typed and not committed', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const { onCancel } = await open({ seeds: [{ entryId: 'e1', title: 'A', first: 2, last: 12 }] });
    fireEvent.click(within(row(2)).getByRole('button', { name: /pp\. 2–12/ }));
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirm).toHaveBeenCalledWith('Discard the songs you marked?');
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('Remove takes the mark away even with a page typed in its box, and keeps the focus while pressed', async () => {
    await open();
    fireEvent.click(startButtons(7)[0]);
    fireEvent.change(titleBox(7), { target: { value: 'Wave' } });
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '9' } });
    const remove = screen.getByRole('button', { name: 'Remove the song that starts on page 7' });
    expect(fireEvent.mouseDown(remove)).toBe(false);
    fireEvent.click(remove);
    expect(screen.getByText('No songs marked')).toBeTruthy();
    expect(within(row(9)).queryByRole('button', { name: /Wave/ })).toBeNull();
  });

  it('Another song starts on this page acts on the page the block is on, with a page typed in its box', async () => {
    await open();
    fireEvent.click(startButtons(7)[0]);
    fireEvent.change(titleBox(7), { target: { value: 'Wave' } });
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '9' } });
    const another = screen.getByRole('button', { name: 'Another song starts on this page' });
    expect(fireEvent.mouseDown(another)).toBe(false);
    fireEvent.click(another);
    expect(screen.getByText('2 songs')).toBeTruthy();
    expect(document.activeElement).toBe(titleBox(7));
    expect(within(row(7)).getByRole('button', { name: /Wave/ })).toBeTruthy();
    fireEvent.blur(screen.getByLabelText('Starts on page'));
    expect(row(7).contains(screen.getByLabelText('Starts on page'))).toBe(true);
    expect(row(9).querySelector('[data-open-input]')).toBeNull();
  });

  it('applies a page typed and not committed when another page is tapped, and reopens with no stale text', async () => {
    await open();
    fireEvent.click(startButtons(7)[0]);
    fireEvent.change(titleBox(7), { target: { value: 'Wave' } });
    // No blur, as on a phone: the next tap goes straight to another page.
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '9' } });
    fireEvent.click(startButtons(3)[0]);
    expect(within(row(9)).getByRole('button', { name: /Wave/ })).toBeTruthy();
    expect(within(row(7)).queryByRole('button', { name: /Wave/ })).toBeNull();
    expect(document.activeElement).toBe(titleBox(3));
    fireEvent.click(within(row(9)).getByRole('button', { name: /Wave/ }));
    expect((screen.getByLabelText('Starts on page') as HTMLInputElement).value).toBe('9');
    expect(row(9).contains(screen.getByLabelText('Starts on page'))).toBe(true);
  });

  it('drops a typed text that is not a page when another song opens, and reopens on the mark\'s page', async () => {
    await open();
    fireEvent.click(startButtons(7)[0]);
    fireEvent.change(titleBox(7), { target: { value: 'Wave' } });
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '13' } });
    fireEvent.click(startButtons(3)[0]);
    fireEvent.click(within(row(7)).getByRole('button', { name: /Wave/ }));
    expect((screen.getByLabelText('Starts on page') as HTMLInputElement).value).toBe('7');
  });

  it('shows the songs already in the contents file, and warns when one is removed', async () => {
    await open({
      seeds: [
        { entryId: 'e1', title: 'A', first: 2, last: 3 },
        { entryId: 'e2', title: 'B', first: 4, last: 12 },
      ],
    });
    expect(within(row(2)).getByText('A')).toBeTruthy();
    expect(within(row(2)).getByText('pp. 2–3')).toBeTruthy();
    expect(within(row(4)).getByText('B')).toBeTruthy();
    expect(screen.getByText('2 songs')).toBeTruthy();
    expect(screen.queryByText(/will be removed/)).toBeNull();
    fireEvent.click(within(row(4)).getByRole('button', { name: /B/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove the song that starts on page 4' }));
    expect(screen.getByText('1 song will be removed. Setlist lines that open it will show as missing.')).toBeTruthy();
  });

  it('asks before discarding a change, from Cancel and from Escape', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const { onCancel } = await open();
    fireEvent.click(thumb(2));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirm).toHaveBeenCalledWith('Discard the songs you marked?');
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(onCancel).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('leaves without asking when nothing changed', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const { onCancel } = await open({ seeds: [{ entryId: 'e1', title: 'A', first: 2, last: 12 }] });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('disables every control while the caller is saving, and ignores Escape', async () => {
    const { onCancel } = await open({ busy: true, seeds: [{ entryId: 'e1', title: 'A', first: 2, last: 12 }] });
    const buttons = screen.getAllByRole('button') as HTMLButtonElement[];
    expect(buttons.length).toBeGreaterThan(3);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    expect(doneButton().disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows the caller\'s notice and its own label on the done button', async () => {
    await open({ doneLabel: 'Save songs', notice: <p>Drive is slow.</p> });
    expect(screen.getByRole('button', { name: 'Save songs' })).toBeTruthy();
    expect(screen.getByText('Drive is slow.')).toBeTruthy();
  });

  it('scrolls to a page typed in Go to page, and ignores a page the PDF does not have', async () => {
    await open({ numPages: 400 });
    const scroll = Element.prototype.scrollIntoView as unknown as ReturnType<typeof vi.fn>;
    const box = screen.getByRole('spinbutton', { name: 'Go to page' }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: '250' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(row(250));
    for (const bad of ['0', '401']) {
      fireEvent.change(box, { target: { value: bad } });
      fireEvent.keyDown(box, { key: 'Enter' });
    }
    expect(scroll).toHaveBeenCalledTimes(1);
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
  const guessLines = () => screen.queryAllByText(GUESS_LINE);
  const closedSongs = () => screen.queryAllByRole('button', { name: /pp?\. \d/ });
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

  it('opens with the songs it read, each marked as a guess, ready to use', async () => {
    await openSongs();
    expect(await screen.findByText('3 songs')).toBeTruthy();
    expect(closedSongs().map((b) => b.textContent)).toEqual(['Autumn Leavespp. 1–2', 'Wavepp. 3–4', 'Desafinadopp. 5–6']);
    expect(screen.getByText('3 songs are guesses from the page text.').getAttribute('role')).toBe('status');
    expect(guessLines()).toHaveLength(3);
    expect(within(row(3)).getByText(GUESS_LINE)).toBeTruthy();
    expect(doneButton().disabled).toBe(false);
    expect(screen.queryByText(LOOKING)).toBeNull();
  });

  it('says it is looking while the pages are read, and a page can be marked meanwhile', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    expect(screen.getByText(LOOKING).getAttribute('role')).toBe('status');
    expect(screen.getByText('No songs marked')).toBeTruthy();
    fireEvent.click(thumb(2));
    expect(document.activeElement).toBe(titleBox(2));
    await release();
    await waitFor(() => expect(screen.queryByText(LOOKING)).toBeNull());
    expect(screen.getByText('4 songs')).toBeTruthy();
  });

  it('keeps the done button off while the pages are read, so guesses that land late are seen before they are used', async () => {
    const { pageText, release } = heldText();
    const { onDone } = await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    fireEvent.click(thumb(2));
    fireEvent.change(titleBox(2), { target: { value: 'By hand' } });
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(doneButton().disabled).toBe(true);
    fireEvent.click(doneButton());
    expect(onDone).not.toHaveBeenCalled();
    await release();
    expect(await screen.findByText('4 songs')).toBeTruthy();
    expect(doneButton().disabled).toBe(false);
  });

  it('turns the done button on after a read that finds nothing, when the marks can be saved', async () => {
    const { pageText, release } = heldText(Array.from({ length: 6 }, () => BLANK_PAGE));
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    fireEvent.click(thumb(2));
    expect(doneButton().disabled).toBe(true);
    await release();
    await waitFor(() => expect(screen.queryByText(LOOKING)).toBeNull());
    // Still a mark with no title.
    expect(doneButton().disabled).toBe(true);
    fireEvent.change(titleBox(2), { target: { value: 'By hand' } });
    expect(doneButton().disabled).toBe(false);
  });

  it('says looking, found and nothing in one status line that stays mounted, so each change is announced', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    const line = screen.getByText(LOOKING);
    expect(line.getAttribute('role')).toBe('status');
    await release();
    await screen.findByText('3 songs');
    expect(line.isConnected).toBe(true);
    expect(line.textContent).toBe('3 songs are guesses from the page text.');
    fireEvent.click(clearButton()!);
    expect(line.isConnected).toBe(true);
    expect(line.textContent).toBe('');
  });

  it('holds the empty status line from the start for a PDF that is not read', async () => {
    await open({ numPages: 6 });
    const empty = screen.getAllByRole('status').filter((el) => el.textContent === '');
    expect(empty).toHaveLength(1);
  });

  it('puts the focus on the heading when Clear the guesses takes its own button away', async () => {
    await openSongs();
    await screen.findByText('3 songs');
    clearButton()!.focus();
    fireEvent.click(clearButton()!);
    expect(clearButton()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Songs in Fake PDF' }));
  });

  it('scrolls the list by as much as the fill moved the row in view, so the page under the eye stays put', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    // jsdom lays nothing out: rows are 500 apart with page 4 at the list's top, and the fill pushes every row 192 down.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const page = Number((this as HTMLElement).dataset.page);
      const pushed = document.body.textContent?.includes(GUESS_LINE) ? 192 : 0;
      const top = page >= 1 ? (page - 4) * 500 + pushed : 0;
      return { top, bottom: top + 480, left: 0, right: 390, width: 390, height: 480, x: 0, y: top, toJSON: () => ({}) };
    });
    const list = row(1).parentElement as HTMLElement;
    list.scrollTop = 1500;
    await release();
    await screen.findByText('3 songs');
    expect(list.scrollTop).toBe(1692);
  });

  it('turns the done button on again when the fill fails, so the songs can still be marked by hand', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    fireEvent.click(thumb(2));
    fireEvent.change(titleBox(2), { target: { value: 'By hand' } });
    expect(doneButton().disabled).toBe(true);
    // The fill measures a row before it dispatches: a measure that throws makes the whole fill throw.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => { throw new Error('no layout'); });
    await release();
    await waitFor(() => expect(screen.queryByText(LOOKING)).toBeNull());
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(doneButton().disabled).toBe(false);
  });

  it('Clear the guesses removes them all and reads nothing again', async () => {
    const { pageText } = await openSongs();
    await screen.findByText('3 songs');
    fireEvent.click(clearButton()!);
    expect(screen.getByText('No songs marked')).toBeTruthy();
    expect(clearButton()).toBeNull();
    expect(screen.queryByText(/guess/)).toBeNull();
    expect(closedSongs()).toHaveLength(0);
    await flush();
    expect(pageText).toHaveBeenCalledTimes(6);
    expect(screen.getByText('No songs marked')).toBeTruthy();
  });

  it('Clear the guesses applies a page typed and not committed first, so the corrected song stays', async () => {
    await openSongs();
    await screen.findByText('3 songs');
    fireEvent.click(within(row(5)).getByRole('button', { name: /Desafinado/ }));
    // No Enter and no blur, as on a phone.
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '6' } });
    fireEvent.click(clearButton()!);
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(titleBox(6).value).toBe('Desafinado');
    expect(guessLines()).toHaveLength(0);
    expect(clearButton()).toBeNull();
  });

  it('a guess whose title is edited becomes an ordinary song, and Clear leaves it', async () => {
    await openSongs();
    await screen.findByText('3 songs');
    fireEvent.click(within(row(3)).getByRole('button', { name: /Wave/ }));
    expect(within(row(3)).getByText(GUESS_LINE)).toBeTruthy();
    fireEvent.change(titleBox(3), { target: { value: 'Wave (Vou Te Contar)' } });
    expect(within(row(3)).queryByText(GUESS_LINE)).toBeNull();
    expect(guessLines()).toHaveLength(2);
    expect(screen.getByText('2 songs are guesses from the page text.')).toBeTruthy();
    fireEvent.click(clearButton()!);
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(titleBox(3).value).toBe('Wave (Vou Te Contar)');
    expect(clearButton()).toBeNull();
  });

  it('a guess that is moved becomes an ordinary song', async () => {
    await openSongs();
    await screen.findByText('3 songs');
    fireEvent.click(within(row(5)).getByRole('button', { name: /Desafinado/ }));
    fireEvent.change(screen.getByLabelText('Starts on page'), { target: { value: '6' } });
    fireEvent.keyDown(screen.getByLabelText('Starts on page'), { key: 'Enter' });
    expect(titleBox(6).value).toBe('Desafinado');
    expect(within(row(6)).queryByText(GUESS_LINE)).toBeNull();
    expect(guessLines()).toHaveLength(2);
    fireEvent.click(within(row(1)).getByRole('button', { name: /Autumn Leaves/ }));
    fireEvent.change(titleBox(1), { target: { value: 'Les Feuilles Mortes' } });
    expect(screen.getByText('1 song is a guess from the page text.')).toBeTruthy();
  });

  it('never reads a PDF that already has songs', async () => {
    const { pageText } = await openSongs({ seeds: [{ entryId: 'e1', title: 'A', first: 2, last: 6 }] });
    await flush();
    expect(pageText).not.toHaveBeenCalled();
    expect(screen.getByText('1 song')).toBeTruthy();
    expect(screen.queryByText(LOOKING)).toBeNull();
    expect(clearButton()).toBeNull();
    expect(guessLines()).toHaveLength(0);
  });

  it('opens empty on a scan, and marking by hand works', async () => {
    const pageText = textOf(Array.from({ length: 6 }, () => BLANK_PAGE));
    const { onDone } = await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    await waitFor(() => expect(screen.queryByText(LOOKING)).toBeNull());
    expect(pageText).toHaveBeenCalledTimes(6);
    expect(screen.getByText('No songs marked')).toBeTruthy();
    expect(clearButton()).toBeNull();
    expect(guessLines()).toHaveLength(0);
    fireEvent.click(thumb(2));
    fireEvent.change(titleBox(2), { target: { value: 'All of Me' } });
    expect(doneButton().disabled).toBe(false);
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledWith([{ key: 'm1', title: 'All of Me', first: 2, last: 6 }], 6, expect.anything());
  });

  it('shows nothing about guesses for a document that cannot give text', async () => {
    await open({ numPages: 6 });
    await flush();
    expect(screen.queryByText(LOOKING)).toBeNull();
    expect(clearButton()).toBeNull();
    expect(screen.queryByText(/guess/)).toBeNull();
    expect(screen.getByText('No songs marked')).toBeTruthy();
  });

  it('keeps a mark made by hand while the pages were read; the guesses land on the other pages', async () => {
    const { pageText, release } = heldText();
    await open({ numPages: 6, doc: fakeDoc(6, pageText) });
    fireEvent.click(thumb(3));
    fireEvent.change(titleBox(3), { target: { value: 'My Wave' } });
    await release();
    expect(await screen.findByText('3 songs')).toBeTruthy();
    expect(titleBox(3).value).toBe('My Wave');
    expect(within(row(3)).queryByText(GUESS_LINE)).toBeNull();
    expect(guessLines()).toHaveLength(2);
    expect(within(row(1)).getByText(GUESS_LINE)).toBeTruthy();
    expect(within(row(5)).getByText(GUESS_LINE)).toBeTruthy();
    // The fill did not take the cursor from the title being typed.
    expect(document.activeElement).toBe(titleBox(3));
  });

  it('Cancel does not ask with only untouched guesses, and asks once one is edited', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const { onCancel } = await openSongs();
    await screen.findByText('3 songs');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirm).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(within(row(3)).getByRole('button', { name: /Wave/ }));
    fireEvent.change(titleBox(3), { target: { value: 'Wave 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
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
    expect(guessLines()).toHaveLength(3);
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
    const contentsLines = () => screen.queryAllByText(CONTENTS_LINE);

    it('says the songs came from the table, on the line and on each row, with the titles as printed', async () => {
      await openBook();
      expect(await screen.findByText('6 songs')).toBeTruthy();
      const status = screen.getByText("6 songs are from the PDF's table of contents. Check the titles and the pages.");
      expect(status.getAttribute('role')).toBe('status');
      expect(contentsLines()).toHaveLength(6);
      expect(guessLines()).toHaveLength(0);
      expect(screen.queryByText(/from the page text/)).toBeNull();
      expect(closedSongs().map((b) => b.textContent)).toEqual(GARDENS.map((name, i) => `${name}p. ${i + 2}`));
      expect(within(row(2)).getByText(CONTENTS_LINE)).toBeTruthy();
    });

    it('Clear the guesses empties it, line and rows', async () => {
      await openBook();
      await screen.findByText('6 songs');
      fireEvent.click(clearButton()!);
      expect(screen.getByText('No songs marked')).toBeTruthy();
      expect(clearButton()).toBeNull();
      expect(contentsLines()).toHaveLength(0);
      expect(screen.queryByText(/table of contents/)).toBeNull();
    });

    it('keeps the table\'s wording on a row the person leaves alone, and drops it from one they edit', async () => {
      await openBook();
      await screen.findByText('6 songs');
      fireEvent.click(within(row(3)).getByRole('button', { name: /Birch Garden/ }));
      fireEvent.change(titleBox(3), { target: { value: 'Birch Garden (live)' } });
      expect(contentsLines()).toHaveLength(5);
      expect(screen.getByText("5 songs are from the PDF's table of contents. Check the titles and the pages.")).toBeTruthy();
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
  const mark = (page: number, title: string) => {
    fireEvent.click(startButtons(page)[0]);
    fireEvent.change(titleBox(page), { target: { value: title } });
  };

  it('shows a newly marked catalog song left out, with a note on its block, and counts it in one line', async () => {
    await open({ catalog });
    mark(2, 'Lush Life - Db Chords');
    mark(7, 'My Own Tune');
    // Open, the block carries the note.
    fireEvent.click(within(row(2)).getByRole('button', { name: /Lush Life/ }));
    expect(within(row(2)).getByText(NOTE)).toBeTruthy();
    fireEvent.click(within(row(7)).getByRole('button', { name: /My Own Tune/ }));
    // Closed, it stays in the list, marked left out, with the note.
    const closed = within(row(2)).getByRole('button', { name: /Lush Life - Db Chords/ });
    expect(closed.hasAttribute('data-left-out')).toBe(true);
    expect(within(row(2)).getByText(NOTE)).toBeTruthy();
    expect(within(row(7)).queryByText(NOTE)).toBeNull();
    expect(titleBox(7).closest('[data-left-out]')).toBeNull();
    expect(screen.getByText('2 songs')).toBeTruthy();
    expect(screen.getByText('1 song is left out: the catalog already has it.')).toBeTruthy();
  });

  it('counts many', async () => {
    await open({ catalog });
    mark(2, 'Lush Life');
    mark(4, 'Act Naturally - E Chords');
    mark(7, 'My Own Tune');
    expect(screen.getByText('2 songs are left out: the catalog already has them.')).toBeTruthy();
  });

  it('hands on only the kept songs; the left-out song still bounds the song before it', async () => {
    const { onDone } = await open({ catalog });
    mark(2, 'My Own Tune');
    mark(7, 'Lush Life - Db Chords');
    mark(10, 'Another of Mine');
    fireEvent.click(doneButton());
    expect(onDone).toHaveBeenCalledTimes(1);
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

  it('with every marked song left out, does not offer the done button and says why', async () => {
    const { onDone } = await open({ catalog });
    mark(2, 'Lush Life - Db Chords');
    mark(7, 'Act Naturally');
    expect(doneButton().disabled).toBe(true);
    expect(screen.getByText(ALL)).toBeTruthy();
    fireEvent.click(doneButton());
    expect(onDone).not.toHaveBeenCalled();
    // A song the catalog does not have offers it again.
    mark(10, 'My Own Tune');
    expect(doneButton().disabled).toBe(false);
    expect(screen.queryByText(ALL)).toBeNull();
  });

  it('a typed page does not offer the done button while every song is left out', async () => {
    await open({ catalog });
    mark(2, 'Lush Life');
    const page = within(row(2)).getByRole('textbox', { name: 'Starts on page' });
    fireEvent.change(page, { target: { value: '5' } });
    expect(doneButton().disabled).toBe(true);
  });

  it('never leaves out a song already saved in the PDF\'s list', async () => {
    const { onDone } = await open({ catalog, seeds: [{ entryId: 'e1', title: 'Lush Life', first: 2, last: 12 }] });
    expect(within(row(2)).queryByText(NOTE)).toBeNull();
    expect(screen.queryByText(/left out/)).toBeNull();
    mark(7, 'Act Naturally - E Chords');
    expect(within(row(7)).getByText(NOTE)).toBeTruthy();
    fireEvent.click(doneButton());
    expect(onDone.mock.calls[0][0]).toEqual([{ key: 'm1', entryId: 'e1', title: 'Lush Life', first: 2, last: 6 }]);
  });

  it('with skipSeeds, the seeds are not saved yet and are left out too', async () => {
    const { onDone } = await open({
      catalog, skipSeeds: true,
      seeds: [{ entryId: 'e0', title: 'Lush Life - Db Chords', first: 2, last: 6 }, { entryId: 'e1', title: 'My Own Tune', first: 7, last: 12 }],
    });
    expect(within(row(2)).getByText(NOTE)).toBeTruthy();
    fireEvent.click(doneButton());
    expect(onDone.mock.calls[0][0]).toEqual([{ key: 'm2', entryId: 'e1', title: 'My Own Tune', first: 7, last: 12 }]);
    expect(onDone.mock.calls[0][2].map((s: { leftOut?: true }) => s.leftOut === true)).toEqual([true, false]);
  });

  it('retitled so the catalog no longer has it, a song is kept again', async () => {
    await open({ catalog });
    mark(2, 'Lush Life');
    expect(within(row(2)).getByText(NOTE)).toBeTruthy();
    fireEvent.change(titleBox(2), { target: { value: 'Lush Life, My Arrangement' } });
    expect(within(row(2)).queryByText(NOTE)).toBeNull();
    expect(doneButton().disabled).toBe(false);
  });

  it('without a catalog, leaves nothing out', async () => {
    const { onDone } = await open();
    mark(2, 'Lush Life - Db Chords');
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.click(doneButton());
    expect(onDone.mock.calls[0][0]).toHaveLength(1);
  });
});
