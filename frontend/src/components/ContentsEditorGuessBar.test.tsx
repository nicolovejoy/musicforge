// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ContentsEditorGuessBar } from './ContentsEditorGuessBar';

afterEach(cleanup);

function bar(props: Partial<Parameters<typeof ContentsEditorGuessBar>[0]> = {}) {
  return render(<ContentsEditorGuessBar looking={false} count={0} from="pageText" busy={false} onClear={vi.fn()} {...props} />);
}
const line = () => screen.getByRole('status');

describe('ContentsEditorGuessBar', () => {
  it('says the page text for one song and for many', () => {
    const { rerender } = bar({ count: 1 });
    expect(line().textContent).toBe('1 song is a guess from the page text.');
    rerender(<ContentsEditorGuessBar looking={false} count={3} from="pageText" busy={false} onClear={vi.fn()} />);
    expect(line().textContent).toBe('3 songs are guesses from the page text.');
  });

  it('says the table of contents for one song and for many', () => {
    const { rerender } = bar({ count: 1, from: 'contents' });
    expect(line().textContent).toBe("1 song is from the PDF's table of contents. Check its title and page.");
    rerender(<ContentsEditorGuessBar looking={false} count={5} from="contents" busy={false} onClear={vi.fn()} />);
    expect(line().textContent).toBe("5 songs are from the PDF's table of contents. Check the titles and the pages.");
  });

  it('says looking, and nothing for no guesses, whatever the source', () => {
    const { rerender } = bar({ looking: true, count: 2, from: 'contents' });
    expect(line().textContent).toBe('Looking for song titles…');
    rerender(<ContentsEditorGuessBar looking={false} count={0} from="contents" busy={false} onClear={vi.fn()} />);
    expect(line().textContent).toBe('');
    expect(screen.queryByRole('button', { name: 'Clear the guesses' })).toBeNull();
  });

  it('offers the same button for either source', () => {
    const onClear = vi.fn();
    bar({ count: 2, from: 'contents', onClear });
    const button = screen.getByRole('button', { name: 'Clear the guesses' }) as HTMLButtonElement;
    button.click();
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
