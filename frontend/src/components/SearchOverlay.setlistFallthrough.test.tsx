// @vitest-environment happy-dom
//
// #42 — searching inside a setlist falls through to the catalog.
//
// The pure split is pinned in searchOverlayLogic.test.ts. What needs a rendered
// component is the part the issue is actually about: that the two groups are
// distinguishable on screen, in that order, and that a tap does the RIGHT thing
// for each — open for a song already on the setlist, add for one that is not.
// That behavior lives in the wiring between `partitionSetlistResults`,
// `getActions` and the row's own click handler, which no pure test reaches.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { SearchOverlay } from './SearchOverlay';
import type { SearchAction } from './searchOverlayLogic';
import type { SongSummary } from '@/types/catalog';
import type { RowPointer } from '@/types/chartRef';

type ActionSpy = ReturnType<
  typeof vi.fn<(action: SearchAction, catalogIndex: number, songTitle: string) => void>
>;

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

afterEach(cleanup);

const CATALOG = [
  { title: 'Autumn Leaves', default_key: 'g', composer: 'Kosma' },
  { title: 'Autumn in New York', default_key: 'f', composer: 'Duke' },
  { title: 'Autumn Serenade', default_key: 'c', composer: 'DeRose' },
] as unknown as SongSummary[];

function renderOverlay(over?: {
  setlistItems?: RowPointer[] | null;
  context?: 'setlist' | 'browse';
  onAction?: ActionSpy;
  canWriteSetlist?: boolean;
}) {
  const onAction: ActionSpy = over?.onAction ?? vi.fn();
  render(
    <SearchOverlay
      catalog={CATALOG}
      open
      onClose={() => {}}
      context={over?.context ?? 'setlist'}
      draftTitles={[]}
      onAction={onAction}
      setlistItems={over?.setlistItems ?? null}
      canWriteSetlist={over?.canWriteSetlist ?? true}
    />,
  );
  fireEvent.change(screen.getByPlaceholderText('Search songs...'), {
    target: { value: 'autumn' },
  });
  return { onAction };
}

/** Titles in render order, so group ordering is asserted, not just membership. */
function renderedTitles(): string[] {
  return CATALOG.map((s) => s.title).filter((t) => screen.queryByText(t) !== null);
}

describe('SearchOverlay — setlist fall-through (#42)', () => {
  it('lists the setlist\'s own matches before the catalog fall-through', () => {
    // 'Autumn Serenade' is LAST in catalog order, so it only comes first if the
    // partition actually reordered the rows.
    renderOverlay({ setlistItems: [{ songTitle: 'Autumn Serenade' }] });
    const member = screen.getByText('Autumn Serenade');
    for (const other of ['Autumn Leaves', 'Autumn in New York']) {
      const position = member.compareDocumentPosition(screen.getByText(other));
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(renderedTitles()).toHaveLength(3);
  });

  it('labels where the fall-through starts', () => {
    renderOverlay({ setlistItems: [{ songTitle: 'Autumn Serenade' }] });
    expect(screen.getByText('Elsewhere in the catalog')).toBeTruthy();
  });

  it('does not label a search with no setlist matches — that is a plain search', () => {
    renderOverlay({ setlistItems: [{ songTitle: 'Blue Bossa' }] });
    expect(screen.queryByText('Elsewhere in the catalog')).toBeNull();
    // ...but every catalog match is still offered. This is the fall-through.
    expect(renderedTitles()).toHaveLength(3);
  });

  it('offers Add on catalog matches only', () => {
    renderOverlay({ setlistItems: [{ songTitle: 'Autumn Serenade' }] });
    // Two catalog rows carry the add affordance; the setlist's own row does not.
    expect(screen.getAllByLabelText('Add to setlist')).toHaveLength(2);
  });

  it('tapping a song already on the setlist OPENS it — never a duplicate add', () => {
    const onAction: ActionSpy = vi.fn();
    renderOverlay({ setlistItems: [{ songTitle: 'Autumn Serenade' }], onAction });
    fireEvent.click(screen.getByText('Autumn Serenade'));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0].type).toBe('open');
    expect(onAction.mock.calls[0][2]).toBe('Autumn Serenade');
  });

  it('tapping a catalog match adds it to the setlist', () => {
    const onAction: ActionSpy = vi.fn();
    renderOverlay({ setlistItems: [{ songTitle: 'Autumn Serenade' }], onAction });
    fireEvent.click(screen.getByText('Autumn Leaves'));
    expect(onAction.mock.calls[0][0].type).toBe('add-to-setlist');
    expect(onAction.mock.calls[0][2]).toBe('Autumn Leaves');
  });

  it('a reader can open catalog matches but cannot add them', () => {
    const onAction: ActionSpy = vi.fn();
    renderOverlay({
      setlistItems: [{ songTitle: 'Autumn Serenade' }],
      onAction,
      canWriteSetlist: false,
    });

    expect(screen.queryByLabelText('Add to setlist')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    fireEvent.click(screen.getByText('Autumn Leaves'));
    expect(onAction.mock.calls[0][0].type).toBe('open');
  });

  it('an in-setlist row keeps an explicit Open button off the row', () => {
    // getActions returns a single primary for a member, so there is no
    // secondary button to render — the row itself is the control.
    renderOverlay({ setlistItems: [{ songTitle: 'Autumn Serenade' }] });
    // Two catalog rows each carry the secondary "Open"; the member row does not.
    expect(screen.getAllByRole('button', { name: 'Open' })).toHaveLength(2);
  });

  it('Enter takes the top row on screen, which is the setlist match', () => {
    // 'Autumn Serenade' is LAST in catalog order, so this fails if Enter still
    // reads the unpartitioned result list.
    const onAction: ActionSpy = vi.fn();
    renderOverlay({ setlistItems: [{ songTitle: 'Autumn Serenade' }], onAction });
    fireEvent.keyDown(screen.getByPlaceholderText('Search songs...'), { key: 'Enter' });
    expect(onAction.mock.calls[0][2]).toBe('Autumn Serenade');
    expect(onAction.mock.calls[0][0].type).toBe('open');
  });

  it('outside a setlist nothing is grouped, dimmed or add-able', () => {
    renderOverlay({ context: 'browse', setlistItems: [{ songTitle: 'Autumn Serenade' }] });
    expect(screen.queryByText('Elsewhere in the catalog')).toBeNull();
    expect(screen.queryByLabelText('Add to setlist')).toBeNull();
    expect(renderedTitles()).toHaveLength(3);
  });

  it('still says "No songs found" when the catalog has nothing either', () => {
    render(
      <SearchOverlay
        catalog={CATALOG}
        open
        onClose={() => {}}
        context="setlist"
        draftTitles={[]}
        onAction={vi.fn()}
        setlistItems={[{ songTitle: 'Autumn Serenade' }]}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText('Search songs...'), {
      target: { value: 'zzzz' },
    });
    expect(screen.getByText('No songs found')).toBeTruthy();
  });

  it('a setlist title spelled with a curly apostrophe still counts as a member', () => {
    const catalog = [{ title: "'Deed I Do", default_key: 'c', composer: null }] as unknown as SongSummary[];
    const onAction: ActionSpy = vi.fn();
    render(
      <SearchOverlay
        catalog={catalog}
        open
        onClose={() => {}}
        context="setlist"
        draftTitles={[]}
        onAction={onAction}
        setlistItems={[{ songTitle: '‘Deed I Do' }]}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText('Search songs...'), {
      target: { value: 'deed' },
    });
    const row = screen.getByText("'Deed I Do");
    expect(within(row.closest('div')!.parentElement!).queryByLabelText('Add to setlist')).toBeNull();
    fireEvent.click(row);
    expect(onAction.mock.calls[0][0].type).toBe('open');
  });
});
