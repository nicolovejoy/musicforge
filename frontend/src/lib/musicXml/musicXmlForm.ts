// The form of a MusicXML part: its repeats and endings, and the bars in the
// order they are played. Pure. A file whose endings contradict themselves is
// read the way a player would, with a note naming the bar to check.

export interface FormBar {
  n: number;
  repeatForward: boolean;
  repeatBackward: number | null;
  endingStarts: number[][];
  endingStop: boolean;
}

export interface FormEnding { number: string; from: number; to: number }

/** The shape the form file uses (tools/core_form_builder.py). `to` includes the endings. */
export interface FormRepeat { type: 'repeat'; from: number; to: number; times: number; endings: FormEnding[] }

export type FormNote =
  | { kind: 'endingsUnclear'; bar: number }
  | { kind: 'nestedRepeat'; bar: number };

interface Ending { numbers: number[]; from: number; to: number }

/** Every ending as a run of bars, repaired where the file contradicts itself. */
function readEndings(bars: FormBar[], notes: FormNote[]): Ending[] {
  const done: Ending[] = [];
  let open: { numbers: number[]; from: number } | null = null;
  const waiting: number[][] = [];
  const unclear = (bar: number) => {
    if (!notes.some((x) => x.kind === 'endingsUnclear' && x.bar === bar)) notes.push({ kind: 'endingsUnclear', bar });
  };
  const close = (to: number) => {
    if (open) done.push({ numbers: open.numbers, from: open.from, to });
    open = null;
  };

  for (const bar of bars) {
    if (bar.n === 0) continue;
    // An ending that had to wait starts on the bar after the one before it closed.
    if (!open && waiting.length > 0) open = { numbers: waiting.shift()!, from: bar.n };
    for (const numbers of bar.endingStarts) {
      if (open && open.from === bar.n) {
        // Two endings cannot start on one bar: the second waits its turn.
        waiting.push(numbers);
        unclear(bar.n);
      } else {
        if (open) {
          // The one before never stopped.
          unclear(open.from);
          close(bar.n - 1);
        }
        open = { numbers, from: bar.n };
      }
    }
    if (open && (bar.endingStop || bar.repeatBackward !== null)) {
      if (!bar.endingStop) unclear(bar.n);
      close(bar.n);
    }
  }
  // A last ending left open: it is at least its first bar, and what follows it is played in order anyway.
  if (open) close((open as { from: number }).from);
  return done;
}

export function readForm(bars: FormBar[]): { repeats: FormRepeat[]; order: number[]; notes: FormNote[] } {
  const notes: FormNote[] = [];
  const endings = readEndings(bars, notes);
  const numbered = bars.filter((b) => b.n > 0);
  const last = numbered.length > 0 ? numbered[numbered.length - 1].n : 0;
  const hasPickup = bars.some((b) => b.n === 0);

  const repeats: FormRepeat[] = [];
  const forwards: number[] = [];
  let after = 0; // the last bar of the repeat before
  let used = 0; // endings already given to a repeat
  for (const bar of numbered) {
    if (bar.repeatForward) forwards.push(bar.n);
    if (bar.repeatBackward === null) continue;
    if (bar.n <= after) continue; // a backward repeat inside an ending already taken
    const mine = forwards.filter((f) => f > after && f <= bar.n);
    if (mine.length > 1) notes.push({ kind: 'nestedRepeat', bar: mine[1] });
    const from = mine.length > 0 ? mine[0] : after + 1;

    // Its endings: those inside it, then any that follow on without a gap.
    const own: Ending[] = [];
    let reach = bar.n;
    while (used < endings.length) {
      const e = endings[used];
      if (e.from < from) { used += 1; continue; }
      if (e.from > reach + 1) break;
      own.push(e);
      reach = Math.max(reach, e.to);
      used += 1;
    }
    const times = Math.max(2, bar.repeatBackward, ...own.flatMap((e) => e.numbers));
    repeats.push({
      type: 'repeat',
      from,
      to: reach,
      times,
      endings: own.map((e) => ({ number: e.numbers.join(','), from: e.from, to: e.to })),
    });
    after = reach;
  }

  const order: number[] = hasPickup ? [0] : [];
  const run = (from: number, to: number) => {
    for (let n = from; n <= to; n += 1) order.push(n);
  };
  let next = 1;
  for (const r of repeats) {
    run(next, r.from - 1);
    const bodyEnd = r.endings.length > 0 ? r.endings[0].from - 1 : r.to;
    for (let pass = 1; pass <= r.times; pass += 1) {
      run(r.from, bodyEnd);
      for (const e of r.endings) {
        if (e.number.split(',').map(Number).includes(pass)) run(e.from, e.to);
      }
    }
    next = r.to + 1;
  }
  run(next, last);

  return { repeats, order, notes };
}
