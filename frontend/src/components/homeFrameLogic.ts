// The class strings of Home's three frame parts, one place for both widths (#1019 Phase 5).
//
// Two decisions live here.
//   1. One DOM shape across the 1024 px switch: the hero (box and Spin), the launcher and the catalog section
//      are three siblings in that order at every width. Wide places them with a grid; narrow lets them stack.
//      The search box therefore keeps its node, text and focus when an iPad rotates.
//   2. 560 px holds exactly two list columns: wide gives the catalog that column and the launcher the rest.

export const WIDE_CATALOG_PX = 560;

export interface HomeFrameClasses {
  frame: string;
  hero: string;
  launcher: string;
  section: string;
}

const WIDE: HomeFrameClasses = {
  // Literal, not built from WIDE_CATALOG_PX: Tailwind's scanner reads class names from source text.
  frame: 'relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_560px] grid-rows-[auto_minmax(0,1fr)] gap-x-6 pt-8',
  hero: 'col-start-2 row-start-1 pt-1 pb-4',
  launcher: 'col-start-1 row-span-2 row-start-1 scrollbar-thin min-h-0 overflow-y-auto p-1 pb-16',
  section: 'col-start-2 row-start-2 min-h-0',
};

const NARROW_FRAME = 'relative mx-auto max-w-[1072px] pt-4 pb-16 md:pt-8';

/** Wide: a grid, the launcher `minmax(0,1fr)` left over both rows, the hero then the catalog in a 560 px column.
 *  Narrow: one column in DOM order (hero, launcher, section), as today. `typing` is narrow's launcherHidden. */
export function homeFrameClasses(input: { wide: boolean; typing: boolean }): HomeFrameClasses {
  if (input.wide) return WIDE;
  return {
    frame: NARROW_FRAME,
    hero: '',
    launcher: '',
    section: input.typing ? 'mt-4' : 'mt-10 md:mt-12',
  };
}
