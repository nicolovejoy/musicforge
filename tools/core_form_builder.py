"""A Core's form file, built from the log the form engravers write.

`lilypond/core-form.ily` logs one tab-separated line per event of a compile
(its header documents the kinds and fields). `build_form` reads one such log
plus the catalog's metadata for the Core and returns the form file as a dict
with the keys of the spec's section "The file's schema"
(`docs/superpowers/specs/2026-11-29-chords-view-and-form-file-design.md`).
`dump_form` turns it into bytes, the same bytes for the same input.

Pure functions: no LilyPond, no files. Positions and lengths are fractions of
a whole note as strings in lowest terms (`"0"`, `"1/2"`, `"3/8"`).

The played order is worked out for no repeat, or one repeat of 2 (with or
without endings), with an optional To Coda and Coda. Anything else is
`resolved: false` with a reason from `UNRESOLVED_REASONS`, and `order` is the
written order, once. So is a worked-out order that never plays some written
measure (`instruction`): the jump then sits where two passes do not reach it.
"""

import bisect
import json
import re
import sys
from fractions import Fraction
from pathlib import Path
from typing import NamedTuple

TOOLS = Path(__file__).resolve().parent
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

from core_form_chords import name_chord, parse_pitches  # noqa: E402

SCHEMA = 1
BUILDER = 'core-form@1'

UNRESOLVED_REASONS = ('multi-repeat', 'multi-score', 'repeat-count', 'ds-dc', 'instruction')

VOLTA_KINDS = ('repeat-start', 'repeat-end', 'alternative')

SECTION_WORDS = ('Intro', 'Verse', 'Chorus', 'Bridge', 'Interlude', 'Outro', 'Tag',
                 'Vamp', 'Head', 'Refrain', 'Solo', 'Solos', 'Pre-Chorus')
_SECTION_ITEM = r'(?:[A-Z]+\d?|(?:' + '|'.join(SECTION_WORDS) + r')(?: ?\d)?)'
SECTION_RE = re.compile(rf'{_SECTION_ITEM}(?:\s*,\s*{_SECTION_ITEM})*')
# Feta glyph names are lower case (`scripts.varcoda`, `scripts.trill_element`); the
# text after a glyph follows with no space (`scripts.codaCoda`), so `\w+` would eat it.
# Segno and coda come first: a double segno logs two glued glyph names
# (`scripts.segnoscripts.segnoVerse`), which the generic pattern would take as one.
GLYPH_RE = re.compile(r'scripts\.(?:var)?(?:segno|coda)|scripts\.[a-z_]+')
CODA_GLYPH_RE = re.compile(r'scripts\.(?:var)?coda(?![a-z_])')
SEGNO_GLYPH_RE = re.compile(r'scripts\.(?:var)?segno')
# Bounded by non-letters so "words" or "Dakota" do not read as a D.S.
DS_DC_RE = re.compile(r'(?<![A-Za-z])(?:D\.?S\.?|D\.?C\.?|Dal Segno|Da Capo)(?![A-Za-z])',
                      re.IGNORECASE)


class CoreMeta(NamedTuple):
    title: str
    key: str              # the catalog's default key (the standard wrapper's key), catalog form
    time: str | None
    tempo_bpm: int | None
    core_sha256: str
    include_version: str
    leading_eighth: bool
    keep_weird_accidentals: bool = False  # the Core sets Eric's `keepWeirdAccidentals`


def frac(x):
    """A Fraction as a string in lowest terms: `0`, `1/2`, `3`."""
    x = Fraction(x)
    return str(x.numerator) if x.denominator == 1 else f'{x.numerator}/{x.denominator}'


class _Line(NamedTuple):
    score: int
    kind: str
    moment: Fraction
    ctx: str
    fields: list
    raw: str


CHORD_KINDS = ('chord', 'chord-text', 'chord-rest')


def _parse(tsv_text):
    out = []
    for raw in tsv_text.splitlines():
        if not raw.strip():
            continue
        cols = raw.split('\t')
        if len(cols) < 4:
            raise ValueError(f'malformed log line: {raw!r}')
        out.append(_Line(int(cols[0]), cols[1], Fraction(cols[2]), cols[3], cols[4:], raw))
    return out


def _volta_numbers(field):
    """`(1)` -> [1], `(1 2)` -> [1, 2], `?` -> []."""
    return [int(t) for t in re.findall(r'\d+', field)]


def _count(field):
    return int(field) if field.isdigit() else None


class _Measures:
    """Written measures from the `bar` lines: start moments and lengths.

    The engravers log a bar line only at a timestep. Inside a multi-measure
    rest (`R1*3`), or a skip with nothing else sounding, the inner bar lines
    have none, so two logged bar starts can lie several bars apart. Such a
    span is split into measures of the `measureLength` logged at its first bar
    line, the remainder kept as a short last measure. A span over which the bar
    number goes up by exactly one is one written bar (a real long bar) and is
    not split; where the number resets or is missing, the length decides."""

    def __init__(self, bar_lines, end):
        marks = []  # (moment, bar number or None, measureLength), one per moment
        for ln in bar_lines:
            if marks and ln.moment == marks[-1][0]:
                continue
            number = int(ln.fields[0]) if ln.fields[0].lstrip('-').isdigit() else None
            marks.append((ln.moment, number, Fraction(ln.fields[2])))
        opening = [m for m in marks if m[0] < end]  # the trailing bar line opens no bar
        if not opening:
            raise ValueError('no bars')
        trailing = next((m for m in marks if m[0] >= end), None)
        self.pickup = Fraction(bar_lines[0].fields[1]) < 0
        self.first_n = 0 if self.pickup else 1
        starts = []
        for i, (moment, number, length) in enumerate(opening):
            following = opening[i + 1] if i + 1 < len(opening) else trailing
            stop = opening[i + 1][0] if i + 1 < len(opening) else end
            starts.append(moment)
            one_bar = (number is not None and following is not None and following[1] is not None
                       and following[1] - number == 1)
            if length > 0 and stop - moment > length and not one_bar:
                inner = moment + length
                while inner < stop:
                    starts.append(inner)
                    inner += length
        self.starts = starts
        self.lengths = [b - a for a, b in zip(starts, starts[1:] + [end])]
        # measureLength at the first full bar: the nominal length when the
        # catalog has no time signature
        full = opening[1] if self.pickup and len(opening) > 1 else opening[0]
        self.first_length = full[2]

    def index_at(self, moment):
        """The measure a moment falls in."""
        return max(0, bisect.bisect_right(self.starts, moment) - 1)

    def n_at(self, moment):
        return self.index_at(moment) + self.first_n

    def n_ending_at(self, moment):
        """The last measure before `moment`: the one a mark at a bar line's end
        sits in, or the last measure a repeat or ending covers."""
        return max(self.first_n, bisect.bisect_left(self.starts, moment) - 1 + self.first_n)

    def is_start(self, moment):
        i = bisect.bisect_left(self.starts, moment)
        return i < len(self.starts) and self.starts[i] == moment

    @property
    def last_n(self):
        return len(self.starts) - 1 + self.first_n


def _clean_mark(text):
    return ' '.join(GLYPH_RE.sub(' ', text).split())


def _nominal_length(time, ms):
    """The time signature's measure length (`"6/8"` -> 3/4), else the
    measureLength logged at the first full bar."""
    try:
        return Fraction(time) if time else ms.first_length
    except (ValueError, ZeroDivisionError):
        return ms.first_length


def _chord_context(lines):
    """The one ChordNames context a form reads: `StdChords` when there is one,
    else the first that logged a chord kind. A second context (`AltChords`)
    holds alternative changes for the same bars."""
    contexts = [ln.ctx for ln in lines if ln.kind in CHORD_KINDS]
    return 'StdChords' if 'StdChords' in contexts else (contexts[0] if contexts else None)


def build_form(tsv_text: str, meta: CoreMeta) -> dict:
    lines = _parse(tsv_text)
    scores = max((ln.score for ln in lines), default=1)
    unresolved = set()
    if scores > 1:
        unresolved.add('multi-score')

    seen_volta = set()
    events = []
    chord_ctx = _chord_context([ln for ln in lines if ln.score == 1])
    for ln in lines:
        if ln.score != 1:
            continue
        if ln.kind in CHORD_KINDS and ln.ctx != chord_ctx:
            continue
        if ln.kind in VOLTA_KINDS:
            if ln.raw in seen_volta:
                continue
            seen_volta.add(ln.raw)
        events.append(ln)

    bar_lines = [ln for ln in events if ln.kind == 'bar']
    if not bar_lines:
        raise ValueError('no bars')
    end = next((ln.moment for ln in events if ln.kind == 'end'), None)
    if end is None:
        raise ValueError('no end line: the log is truncated')
    ms = _Measures(bar_lines, end)

    nominal = _nominal_length(meta.time, ms)
    measures = []
    for i, length in enumerate(ms.lengths):
        m = {'n': i + ms.first_n}
        if length != nominal:
            m['len'] = frac(length)
        m['harmony'], m['lyrics'] = [], {}
        measures.append(m)

    def offset(moment):
        return frac(moment - ms.starts[ms.index_at(moment)])

    sections, texts, form = [], [], []
    to_coda = coda = None
    coda_mark = False
    repeats = []
    cur_repeat = cur_ending = None

    def close_ending(moment):
        nonlocal cur_ending
        if cur_ending is not None:
            cur_ending['to'] = ms.n_ending_at(moment)
            cur_ending = None

    def close_repeat(to):
        nonlocal cur_repeat
        if cur_repeat is not None:
            cur_repeat['to'] = to
            cur_repeat = None

    def optional_from(text):
        """Whether the chord at hand sits inside an optional bracket: the
        printed text opens it with `(` and closes it with `)`."""
        nonlocal in_optional
        if text.startswith('('):
            in_optional = True
        optional = in_optional
        if in_optional and text.endswith(')'):
            in_optional = False
        return optional

    def open_repeat(frm, times):
        nonlocal cur_repeat
        cur_repeat = {'type': 'repeat', 'from': frm, 'to': None, 'times': times, 'endings': []}
        repeats.append(cur_repeat)
        form.append(cur_repeat)

    pending_text = None  # (moment, chord-text) waiting for its chord line
    in_optional = False
    syllables = {}  # verse -> list of [measure index, at, text, before, after]
    last_syl = {}   # verse -> the syllable a hyphen would attach to
    after_hyphen = {}

    for ln in events:
        k, f = ln.kind, ln.fields
        if k == 'repeat-start':
            if cur_repeat is not None:
                close_ending(ln.moment)
                close_repeat(ms.n_ending_at(ln.moment))
            open_repeat(ms.n_at(ln.moment), _count(f[0]))
        elif k == 'repeat-end':
            if cur_repeat is None:
                open_repeat(1, None)
            if cur_repeat['times'] is None:
                cur_repeat['times'] = _count(f[2])
            if not cur_repeat['endings']:
                close_repeat(ms.n_ending_at(ln.moment))
        elif k == 'alternative':
            direction = f[0]
            if direction in ('0', '1'):
                close_ending(ln.moment)
            if direction in ('-1', '0'):
                if cur_repeat is None:
                    open_repeat(1, None)
                numbers = _volta_numbers(f[2]) or [len(cur_repeat['endings']) + 1]
                cur_ending = {'number': ','.join(map(str, numbers)),
                              'from': ms.n_at(ln.moment), 'to': None}
                cur_repeat['endings'].append(cur_ending)
            elif direction == '1' and cur_repeat is not None:
                close_repeat(cur_repeat['endings'][-1]['to'] if cur_repeat['endings']
                             else ms.n_ending_at(ln.moment))
        elif k == 'text-mark':
            raw = f[1] if len(f) > 1 else ''
            text = _clean_mark(raw)
            if SEGNO_GLYPH_RE.search(raw):
                unresolved.add('ds-dc')  # a segno is a D.S. target the order does not follow
            at_end = f[0] == '-1'
            n = ms.n_ending_at(ln.moment) if at_end else ms.n_at(ln.moment)
            if not text:
                continue
            if not at_end and ms.is_start(ln.moment) and SECTION_RE.fullmatch(text):
                sections.append({'measure': n, 'names': [s.strip() for s in text.split(',')]})
                continue
            texts.append({'measure': n, 'atEnd': at_end, 'text': text})
            if CODA_GLYPH_RE.search(raw) and text == 'Coda':
                coda = {'type': 'coda', 'measure': n}
                form.append(coda)
            elif 'To Coda' in text:
                to_coda = {'type': 'toCoda', 'afterMeasure': n, 'pass': 'last'}
                form.append(to_coda)
            elif DS_DC_RE.search(text):
                unresolved.add('ds-dc')
            else:
                unresolved.add('instruction')
        elif k in ('dal-segno', 'fine', 'segno-mark'):
            # A jump, or a target of one, that the order does not follow.
            unresolved.add('ds-dc')
        elif k == 'coda-mark':
            # The sign alone: it marks the To Coda point or the Coda, so it is
            # never a jump target, only a coda the order would have to answer.
            coda_mark = True
        elif k == 'adhoc-mark':
            # `\mark <markup>`: any printed text (a section name, "D.S. al
            # Coda", a repeat count), and not also logged as a text-mark.
            raw = f[0] if f else ''
            text = _clean_mark(raw)
            if text:
                texts.append({'measure': ms.n_at(ln.moment), 'atEnd': False, 'text': text})
            if SEGNO_GLYPH_RE.search(raw):
                unresolved.add('ds-dc')
            unresolved.add('instruction')
        elif k == 'chord-text':
            pending_text = (ln.moment, f[0] if f else '')
        elif k == 'chord-rest':
            # A rest in the chord line: the page prints "N.C." (MusicXML's kind "none").
            text = pending_text[1] if pending_text and pending_text[0] == ln.moment else ''
            pending_text = None
            h = {'at': offset(ln.moment), 'root': None, 'kind': 'none', 'text': 'N.C.'}
            if optional_from(text):
                h['optional'] = True
            measures[ms.index_at(ln.moment)]['harmony'].append(h)
        elif k == 'chord':
            text = pending_text[1] if pending_text and pending_text[0] == ln.moment else ''
            pending_text = None
            optional = optional_from(text)
            named = name_chord(parse_pitches(f[1], f[2], f[3] if len(f) > 3 else None),
                               keep_weird_accidentals=meta.keep_weird_accidentals)
            h = {'at': offset(ln.moment)}
            h.update((key, v) for key, v in named.items() if key not in ('pitches', 'intervalSet'))
            if optional:
                h['optional'] = True
            h['pitches'] = named['pitches']
            h['intervalSet'] = named['intervalSet']
            measures[ms.index_at(ln.moment)]['harmony'].append(h)
        elif k == 'lyric':
            verse, text = int(f[0]), f[1] if len(f) > 1 else ''
            if not text.strip() or text.strip() == '_':
                last_syl[verse] = None
                continue
            syl = [ms.index_at(ln.moment), offset(ln.moment), text,
                   after_hyphen.pop(verse, False), False]
            syllables.setdefault(verse, []).append(syl)
            last_syl[verse] = syl
        elif k == 'hyphen':
            verse = int(f[0])
            syl = last_syl.get(verse)
            if syl is not None:
                syl[4] = True
                after_hyphen[verse] = True

    close_ending(end)
    close_repeat(cur_repeat['endings'][-1]['to'] if cur_repeat is not None and cur_repeat['endings']
                 else ms.last_n)

    for verse in sorted(syllables):
        for idx, at, text, before, after in syllables[verse]:
            syllabic = ('middle' if before else 'begin') if after else ('end' if before else 'single')
            measures[idx]['lyrics'].setdefault(str(verse), []).append(
                {'at': at, 'text': text.strip(), 'syllabic': syllabic})

    if len(repeats) > 1:
        unresolved.add('multi-repeat')
    if any(r['times'] != 2 for r in repeats):
        unresolved.add('repeat-count')
    if (to_coda is not None) != (coda is not None) or (coda_mark and to_coda is None):
        unresolved.add('instruction')  # a To Coda with nowhere to go, or a Coda never jumped to
    if to_coda is not None and coda is not None and not any(
            r['from'] <= to_coda['afterMeasure'] <= r['to'] for r in repeats):
        # "Last time" with no repeat around the To Coda: how many passes come
        # before the jump is not written, so the jump cannot be placed.
        unresolved.add('instruction')
    reasons = [r for r in UNRESOLVED_REASONS if r in unresolved]

    written = list(range(ms.first_n, ms.last_n + 1))
    order = written
    if not reasons:
        played = _played_order(ms, repeats[0] if repeats else None, to_coda, coda)
        if set(written) - set(played):
            # A written measure is never played: the jump sits where two passes
            # do not reach it, so "last time" is not the last pass of the repeat.
            reasons = ['instruction']
        else:
            order = played

    return {
        'schema': SCHEMA,
        'builder': BUILDER,
        'coreSha256': meta.core_sha256,
        'includeVersion': meta.include_version,
        'title': meta.title,
        'key': meta.key,
        'time': meta.time or None,
        'tempoBpm': meta.tempo_bpm,
        'pickup': frac(ms.lengths[0]) if ms.pickup else None,
        'midiLeadIn': '1/8' if meta.leading_eighth else '0',
        'scores': scores,
        'measures': measures,
        'verses': [{'number': v, 'passes': [v]} for v in sorted(syllables)],
        'sections': sections,
        'form': form,
        'texts': texts,
        'afterText': [],
        'resolved': not reasons,
        'unresolved': reasons,
        'order': order,
    }


def _played_order(ms, repeat, to_coda, coda):
    """The played order for at most one repeat, unfolded pass by pass, then the
    jump from the last pass's To Coda to the Coda."""
    order = [0] if ms.pickup else []
    first = 1
    if repeat is None:
        order += list(range(first, ms.last_n + 1))
    else:
        endings = repeat['endings']
        body_end = endings[0]['from'] if endings else repeat['to'] + 1
        start = max(first, repeat['from'])  # a repeat from the pickup does not replay it
        order += list(range(first, start))
        for p in range(1, repeat['times'] + 1):
            order += list(range(start, body_end))
            for e in endings:
                if p in _volta_numbers(e['number']):
                    order += list(range(e['from'], e['to'] + 1))
        order += list(range(repeat['to'] + 1, ms.last_n + 1))
    if to_coda is not None and coda is not None and to_coda['afterMeasure'] in order:
        i = len(order) - 1 - order[::-1].index(to_coda['afterMeasure'])
        j = next((j for j in range(i + 1, len(order)) if order[j] == coda['measure']), None)
        tail = order[j:] if j is not None else list(range(coda['measure'], ms.last_n + 1))
        order = order[:i + 1] + tail
    return order


def dump_form(form: dict) -> bytes:
    """UTF-8 JSON, compact, keys in the order the builder wrote them."""
    return json.dumps(form, sort_keys=False, separators=(',', ':'),
                      ensure_ascii=False).encode('utf-8')
