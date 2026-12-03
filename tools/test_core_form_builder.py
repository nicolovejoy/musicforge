"""Tests for tools/core_form_builder.py: an engraver log to a Core's form file.

The five recorded logs are in tools/fixtures/core-form (see its README); the
written and played counts pinned here were measured on them. Short hand-written
logs cover what the five do not.
"""
import json
import os
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))

from core_form_builder import (  # noqa: E402
    UNRESOLVED_REASONS,
    CoreMeta,
    build_form,
    dump_form,
)

FIXTURES = TOOLS / 'fixtures' / 'core-form'

META = CoreMeta(title='Test', key='c', time=None, tempo_bpm=None,
                core_sha256='0' * 64, include_version='0' * 12,
                leading_eighth=False)

SCHEMA_KEYS = ['schema', 'builder', 'coreSha256', 'includeVersion', 'title',
               'key', 'time', 'tempoBpm', 'pickup', 'midiLeadIn', 'scores',
               'measures', 'verses', 'sections', 'form', 'texts', 'afterText',
               'resolved', 'unresolved', 'order']


def form(slug, meta=META):
    return build_form((FIXTURES / f'{slug}.form.tsv').read_text(), meta)


# --- The five recorded logs ---------------------------------------------------

def test_cant_help_written_and_played():
    f = form('canthelp')
    assert len(f['measures']) == 26 and len(f['order']) == 32
    assert f['order'][:16] == [1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 6, 9, 10]
    assert f['form'] == [{'type': 'repeat', 'from': 1, 'to': 10, 'times': 2,
        'endings': [{'number': '1', 'from': 7, 'to': 8}, {'number': '2', 'from': 9, 'to': 10}]}]
    assert f['sections'][0] == {'measure': 1, 'names': ['A1', 'A2']}
    assert f['resolved'] is True and f['unresolved'] == []


def test_cant_help_first_measure():
    m = form('canthelp')['measures'][0]
    assert [(h['at'], h['root'], h['text']) for h in m['harmony']] == [('0', 'Eb', 'maj7'), ('1/2', 'C', 'm7')]
    assert [s['text'] for s in m['lyrics']['1']] == ['Fish', 'got', 'to', 'swim', 'and']
    assert [(s['text'], s['syllabic']) for s in m['lyrics']['2']][-2:] == [('la', 'begin'), ('zy,', 'end')]


def test_cant_help_optional_turnaround():
    f = form('canthelp')
    assert f['measures'][24]['harmony'][-1].get('optional') is True
    assert all(h.get('optional') for h in f['measures'][25]['harmony'])


def test_i_got_rhythm_coda():
    f = form('rhythm')
    assert len(f['measures']) == 35 and len(f['order']) == 66
    assert f['order'] == list(range(1, 33)) + list(range(1, 32)) + [33, 34, 35]
    assert {'type': 'toCoda', 'afterMeasure': 31, 'pass': 'last'} in f['form']
    assert {'type': 'coda', 'measure': 33} in f['form']
    assert f['texts'][0] == {'measure': 31, 'atEnd': True, 'text': 'To Coda Last Time'}


def test_syllables_are_stripped():
    f = form('rhythm')  # logs "  got" at 213/8, measure 27
    assert f['measures'][26]['lyrics']['1'][-1] == {'at': '5/8', 'text': 'got', 'syllabic': 'single'}
    assert all(s['text'] == s['text'].strip() for m in f['measures']
               for v in m['lyrics'].values() for s in v)


def test_how_long_plays_twice():
    f = form('howlong')
    assert len(f['measures']) == 32 and f['order'] == list(range(1, 33)) * 2


def test_st_louis_pickup():
    f = form('stlouis')
    assert f['pickup'] == '3/8' and f['measures'][0]['n'] == 0
    assert len(f['measures']) == 35 and len(f['order']) == 41 and f['order'][0] == 0
    assert all(s['text'].strip() not in ('', '_') for m in f['measures']
               for v in m.get('lyrics', {}).values() for s in v)


def test_the_man_i_love_has_no_form():
    f = form('manilove')
    assert f['form'] == [] and f['order'] == list(range(1, 33)) and f['pickup'] is None


def test_the_file_has_the_schema_keys_in_order():
    f = form('canthelp')
    assert list(f) == SCHEMA_KEYS
    assert f['schema'] == 1 and f['builder'] == 'core-form@1'
    assert f['time'] is None and f['midiLeadIn'] == '0' and f['scores'] == 1
    assert f['afterText'] == []
    assert f['verses'] == [{'number': 1, 'passes': [1]}, {'number': 2, 'passes': [2]}]


def test_meta_fields_are_copied():
    meta = META._replace(title="Can't Help Lovin' Dat Man", key='ef', time='4/4',
                         tempo_bpm=94, core_sha256='a' * 64, include_version='b' * 12)
    f = form('canthelp', meta)
    assert (f['title'], f['key'], f['time'], f['tempoBpm'], f['coreSha256'], f['includeVersion']) == (
        "Can't Help Lovin' Dat Man", 'ef', '4/4', 94, 'a' * 64, 'b' * 12)


def test_only_the_pickup_carries_len():
    f = form('stlouis')
    assert f['measures'][0]['len'] == '3/8'
    assert all('len' not in m for m in f['measures'][1:])


FRONTEND_FIXTURES = TOOLS.parent / 'frontend' / 'src' / 'lib' / '__fixtures__' / 'coreForms'


def _fixture_meta(title, key, tempo_bpm, hash_char):
    # time and tempo are the Core's own, from catalog.db
    return CoreMeta(title=title, key=key, time='4/4', tempo_bpm=tempo_bpm,
                    core_sha256=hash_char * 64, include_version='0123456789ab',
                    leading_eighth=False)


FIXTURE_METAS = {
    'manilove': _fixture_meta('The Man I Love', 'ef', 90, 'a'),
    'canthelp': _fixture_meta("Can't Help Lovin' Dat Man", 'ef', 94, 'b'),
    'howlong': _fixture_meta('How Long Has This Been Going On?', 'g', 112, 'c'),
    'rhythm': _fixture_meta('I Got Rhythm', 'bf', 144, 'd'),
    'stlouis': _fixture_meta('St. Louis Blues', 'g', 176, 'e'),
}


@pytest.mark.parametrize('slug', list(FIXTURE_METAS))
def test_frontend_fixtures_are_what_the_builder_writes(slug):
    built = dump_form(form(slug, FIXTURE_METAS[slug]))
    path = FRONTEND_FIXTURES / f'{slug}.json'
    if os.environ.get('UPDATE_FORM_FIXTURES') == '1':
        FRONTEND_FIXTURES.mkdir(parents=True, exist_ok=True)
        path.write_bytes(built)
    assert path.read_bytes() == built


# --- Short hand-written logs --------------------------------------------------

def log(*rows, score='1'):
    """One TSV line per row. A row is (kind, moment, *fields); the contextId
    column is empty unless the row's kind is a chord or lyric kind."""
    lines = []
    for kind, moment, *fields in rows:
        ctx = 'StdChords' if kind in ('chord', 'chord-text', 'chord-rest') else ''
        lines.append('\t'.join([score, kind, moment, ctx, '\t'.join(fields)]))
    return '\n'.join(lines) + '\n'


def in_context(text, ctx):
    """The log with every chord kind's contextId set to `ctx`."""
    out = []
    for line in text.splitlines():
        cols = line.split('\t')
        if cols[1] in ('chord', 'chord-text', 'chord-rest'):
            cols[3] = ctx
        out.append('\t'.join(cols))
    return '\n'.join(out) + '\n'


def bars(n, start=0):
    """Bar lines for n bars of 4/4 from bar `start`, then the trailing bar line
    and the end line the engravers write."""
    rows = [('bar', f'{b}/1', str(b + 1), '0/1', '1/1', '#t') for b in range(start, start + n)]
    rows.append(('bar', f'{start + n}/1', str(start + n + 1), '0/1', '1/1', '#t'))
    rows.append(('end', f'{start + n}/1'))
    return rows


def test_two_repeats_are_not_resolved():
    f = build_form(log(('repeat-start', '0/1', '2'),
                       ('repeat-end', '2/1', '?', '1', '2'),
                       ('repeat-start', '2/1', '2'),
                       ('repeat-end', '4/1', '?', '1', '2'),
                       *bars(4)), META)
    assert len(f['form']) == 2
    assert f['resolved'] is False and f['unresolved'] == ['multi-repeat']
    assert f['order'] == [1, 2, 3, 4]


def test_a_repeat_of_three_is_not_resolved():
    f = build_form(log(('repeat-start', '0/1', '3'),
                       ('repeat-end', '2/1', '?', '1', '3'),
                       *bars(4)), META)
    assert f['form'] == [{'type': 'repeat', 'from': 1, 'to': 2, 'times': 3, 'endings': []}]
    assert f['unresolved'] == ['repeat-count'] and f['order'] == [1, 2, 3, 4]


def test_a_second_score_is_not_merged():
    text = (log(*bars(2), ('chord', '0/1', '1', '0.0.0 0.2.0 0.4.0', '- - -', '0 0 0'))
            + log(*bars(3), ('chord', '0/1', '1', '0.4.0 0.6.0 1.1.0', '- - -', '0 0 0'), score='2'))
    f = build_form(text, META)
    assert f['scores'] == 2 and f['unresolved'] == ['multi-score'] and f['resolved'] is False
    assert [m['n'] for m in f['measures']] == [1, 2] and f['order'] == [1, 2]
    assert [h['root'] for m in f['measures'] for h in m['harmony']] == ['C']


def test_ds_al_coda_is_not_resolved():
    f = build_form(log(('text-mark', '4/1', '-1', 'D.S. al Coda'), *bars(4)), META)
    assert f['unresolved'] == ['ds-dc']
    assert f['texts'] == [{'measure': 4, 'atEnd': True, 'text': 'D.S. al Coda'}]
    assert f['order'] == [1, 2, 3, 4]


def test_a_dal_segno_event_is_not_resolved():
    f = build_form(log(('dal-segno', '4/1'), *bars(4)), META)
    assert f['unresolved'] == ['ds-dc'] and f['texts'] == []


@pytest.mark.parametrize('kind', ['fine', 'segno-mark'])
def test_a_fine_or_segno_is_not_resolved(kind):
    f = build_form(log((kind, '2/1'), *bars(4)), META)
    assert f['unresolved'] == ['ds-dc'] and f['order'] == [1, 2, 3, 4]


def test_a_to_coda_with_no_coda_is_not_resolved():
    f = build_form(log(('repeat-start', '0/1', '2'),
                       ('text-mark', '3/1', '-1', 'To Coda'),
                       ('repeat-end', '4/1', '?', '1', '2'),
                       *bars(4)), META)
    assert f['unresolved'] == ['instruction'] and f['order'] == [1, 2, 3, 4]
    assert {'type': 'toCoda', 'afterMeasure': 3, 'pass': 'last'} in f['form']


def test_a_coda_with_no_to_coda_is_not_resolved():
    from_text = build_form(log(('text-mark', '2/1', '1', 'scripts.codaCoda'), *bars(4)), META)
    assert from_text['unresolved'] == ['instruction'] and from_text['order'] == [1, 2, 3, 4]
    from_event = build_form(log(('coda-mark', '2/1'), *bars(4)), META)
    assert from_event['unresolved'] == ['instruction'] and from_event['order'] == [1, 2, 3, 4]


def test_a_coda_mark_beside_a_read_coda_still_resolves():
    f = build_form(log(('repeat-start', '0/1', '2'),
                       ('text-mark', '2/1', '-1', 'To Coda scripts.coda'),
                       ('repeat-end', '3/1', '?', '1', '2'),
                       ('coda-mark', '3/1'),
                       ('text-mark', '3/1', '1', 'scripts.codaCoda'),
                       *bars(4)), META)
    assert f['resolved'] is True and f['order'] == [1, 2, 3, 1, 2, 4]


def test_a_coda_jump_with_no_repeat_is_not_resolved():
    f = build_form(log(('text-mark', '3/1', '-1', 'To Coda scripts.coda'),
                       ('text-mark', '6/1', '1', 'scripts.codaCoda'),
                       *bars(8)), META)
    assert f['unresolved'] == ['instruction'] and f['order'] == list(range(1, 9))


def test_a_coda_jump_outside_the_repeat_is_not_resolved():
    f = build_form(log(('repeat-start', '0/1', '2'),
                       ('repeat-end', '2/1', '?', '1', '2'),
                       ('text-mark', '4/1', '-1', 'To Coda scripts.coda'),
                       ('text-mark', '6/1', '1', 'scripts.codaCoda'),
                       *bars(8)), META)
    assert f['unresolved'] == ['instruction'] and f['order'] == list(range(1, 9))


def test_a_repeat_from_the_pickup_plays_it_once():
    rows = [('bar', '0/1', '1', '-1/4', '1/1', '#t'), ('repeat-start', '0/1', '2')]
    rows += [('bar', f'{b}/4', str(i + 1), '0/1', '1/1', '#t') for i, b in enumerate((1, 5, 9, 13))]
    rows += [('repeat-end', '9/4', '?', '1', '2'), ('end', '13/4')]
    f = build_form(log(*rows), META)
    assert f['pickup'] == '1/4' and f['resolved'] is True
    assert f['form'][0]['from'] == 0 and f['order'] == [0, 1, 2, 1, 2, 3]


def test_an_adhoc_mark_is_an_instruction():
    f = build_form(log(('adhoc-mark', '0/1', 'D.S. al Coda'), *bars(4)), META)
    assert f['unresolved'] == ['instruction'] and f['sections'] == []
    assert f['texts'] == [{'measure': 1, 'atEnd': False, 'text': 'D.S. al Coda'}]


def test_reasons_are_unique_and_in_order():
    f = build_form(log(('text-mark', '0/1', '1', 'Solos'),
                       ('fine', '1/1'),
                       ('adhoc-mark', '1/1', 'Vamp'),
                       ('dal-segno', '2/1'),
                       ('repeat-start', '0/1', '3'),
                       ('repeat-end', '2/1', '?', '1', '3'),
                       *bars(4)), META)
    assert f['unresolved'] == ['repeat-count', 'ds-dc', 'instruction']


def test_an_unknown_instruction_is_kept():
    f = build_form(log(('text-mark', '0/1', '1', 'Play head twice after solos'), *bars(4)), META)
    assert f['unresolved'] == ['instruction'] and f['sections'] == []
    assert f['texts'] == [{'measure': 1, 'atEnd': False, 'text': 'Play head twice after solos'}]


def test_section_names():
    f = build_form(log(('text-mark', '0/1', '1', 'Intro'),
                       ('text-mark', '1/1', '1', 'A1, A2'),
                       ('text-mark', '2/1', '1', 'Verse 2'),
                       ('text-mark', '3/1', '1', 'B'),
                       *bars(4)), META)
    assert f['sections'] == [{'measure': 1, 'names': ['Intro']}, {'measure': 2, 'names': ['A1', 'A2']},
                             {'measure': 3, 'names': ['Verse 2']}, {'measure': 4, 'names': ['B']}]
    assert f['texts'] == [] and f['resolved'] is True


def test_solo_solos_and_pre_chorus_are_section_names():
    f = build_form(log(('text-mark', '0/1', '1', 'Solo'),
                       ('text-mark', '1/1', '1', 'Solos'),
                       ('text-mark', '2/1', '1', 'Pre-Chorus'),
                       *bars(3)), META)
    assert f['sections'] == [{'measure': 1, 'names': ['Solo']}, {'measure': 2, 'names': ['Solos']},
                             {'measure': 3, 'names': ['Pre-Chorus']}]
    assert f['texts'] == [] and f['resolved'] is True and f['unresolved'] == []


def test_duplicate_volta_events_count_once():
    once = [('repeat-start', '0/1', '2'),
            ('alternative', '2/1', '-1', '?', '(1)'),
            ('repeat-end', '3/1', '1', '1', '?'),
            ('alternative', '3/1', '0', '?', '(2)'),
            ('alternative', '4/1', '1', '?', '?')]
    f = build_form(log(*[r for r in once for _ in range(3)], *bars(5)), META)
    assert f['form'] == [{'type': 'repeat', 'from': 1, 'to': 4, 'times': 2,
                          'endings': [{'number': '1', 'from': 3, 'to': 3},
                                      {'number': '2', 'from': 4, 'to': 4}]}]
    assert f['resolved'] is True and f['order'] == [1, 2, 3, 1, 2, 4, 5]


def test_a_hyphen_with_no_syllable_is_ignored():
    f = build_form(log(('hyphen', '0/1', '1'),
                       ('lyric', '0/1', '1', 'one'),
                       ('lyric', '1/2', '1', 'two'),
                       ('hyphen', '1/2', '1'),
                       ('lyric', '1/1', '1', '_'),
                       ('lyric', '3/2', '1', 'three'),
                       *bars(2)), META)
    syl = [(s['at'], s['text'], s['syllabic']) for m in f['measures'] for s in m['lyrics'].get('1', [])]
    assert syl == [('0', 'one', 'single'), ('1/2', 'two', 'begin'), ('1/2', 'three', 'end')]


def test_a_leading_eighth_core():
    f = build_form(log(*bars(2)), META._replace(leading_eighth=True))
    assert f['midiLeadIn'] == '1/8'


def test_dump_is_stable():
    f = build_form(log(*bars(2)), META._replace(title='Bésame Mucho'))
    a, b = dump_form(f), dump_form(build_form(log(*bars(2)), META._replace(title='Bésame Mucho')))
    assert a == b and not a.endswith(b'\n')
    assert 'Bésame'.encode() in a and b', ' not in a
    assert json.loads(a.decode('utf-8')) == f


def test_an_empty_or_truncated_log_raises():
    with pytest.raises(ValueError, match='no bars'):
        build_form('', META)
    with pytest.raises(ValueError):
        build_form(log(*bars(4)[:-1]), META)


def test_unresolved_reasons():
    assert UNRESOLVED_REASONS == ('multi-repeat', 'multi-score', 'repeat-count', 'ds-dc', 'instruction')


# --- Final review fixes ---------------------------------------------------------

def test_an_order_that_never_plays_a_written_measure_is_not_resolved():
    # The To Coda in the body jumps on pass 2 before the second ending: two
    # passes never reach measure 4, so "last time" is not pass 2 of 2.
    f = build_form(log(('repeat-start', '0/1', '2'),
                       ('text-mark', '2/1', '-1', 'To Coda scripts.coda'),
                       ('alternative', '2/1', '-1', '?', '(1)'),
                       ('repeat-end', '3/1', '1', '1', '?'),
                       ('alternative', '3/1', '0', '?', '(2)'),
                       ('alternative', '4/1', '1', '?', '?'),
                       ('text-mark', '4/1', '1', 'scripts.codaCoda'),
                       *bars(6)), META)
    assert f['resolved'] is False and f['unresolved'] == ['instruction']
    assert f['order'] == [1, 2, 3, 4, 5, 6]


def test_a_segno_glyph_beside_a_section_name_is_ds_dc():
    # `\sectNoBarSegno "Head"` logs the glyph and the name glued together.
    f = build_form(log(('text-mark', '0/1', '1', 'scripts.segnoHead'), *bars(4)), META)
    assert f['sections'] == [{'measure': 1, 'names': ['Head']}]
    assert f['unresolved'] == ['ds-dc'] and f['order'] == [1, 2, 3, 4]


def test_a_segno_glyph_alone_is_ds_dc():
    f = build_form(log(('text-mark', '1/1', '1', 'scripts.segno'), *bars(4)), META)
    assert f['unresolved'] == ['ds-dc'] and f['texts'] == []


def test_a_double_segno_leaves_no_glyph_text():
    f = build_form(log(('text-mark', '0/1', '1', 'scripts.segnoscripts.segno'),
                       ('text-mark', '1/1', '1', 'scripts.segnoscripts.segnoVerse'),
                       ('text-mark', '2/1', '1', 'scripts.varsegnoInterlude'),
                       *bars(4)), META)
    assert f['texts'] == []
    assert f['sections'] == [{'measure': 2, 'names': ['Verse']}, {'measure': 3, 'names': ['Interlude']}]
    assert f['unresolved'] == ['ds-dc']


def test_bars_inside_a_multi_measure_rest_are_their_own_measures():
    # `\compressMMRests { R1*3 }`: no timestep at the two inner bar lines, so
    # the log has bar 1 at 0/1, then bar 4 at 3/1.
    rows = [('bar', '0/1', '1', '0/1', '1/1', '#t'),
            ('bar', '3/1', '4', '0/1', '1/1', '#t'),
            ('chord', '3/1', '1/1', '0.0.0 0.2.0 0.4.0', '- - -', '0 0 0'),
            ('bar', '4/1', '5', '0/1', '1/1', '#t'),
            ('bar', '5/1', '6', '0/1', '1/1', '#t'),
            ('end', '5/1')]
    f = build_form(log(*rows), META)
    assert [m['n'] for m in f['measures']] == [1, 2, 3, 4, 5]
    assert all('len' not in m for m in f['measures'])
    assert [h['root'] for h in f['measures'][3]['harmony']] == ['C']
    assert f['order'] == [1, 2, 3, 4, 5]


def test_a_merged_span_that_is_not_whole_bars_ends_in_a_short_measure():
    rows = [('bar', '0/1', '1', '0/1', '1/1', '#t'),
            ('bar', '5/2', '4', '0/1', '1/1', '#t'),
            ('bar', '7/2', '5', '0/1', '1/1', '#t'),
            ('end', '7/2')]
    f = build_form(log(*rows), META._replace(time='4/4'))
    assert [(m['n'], m.get('len')) for m in f['measures']] == [(1, None), (2, None), (3, '1/2'), (4, None)]


def test_a_real_long_bar_stays_one_measure():
    # The bar number goes up by one across the span: one written bar (a cadenza).
    rows = [('bar', '0/1', '1', '0/1', '1/1', '#t'),
            ('bar', '1/1', '2', '0/1', '1/1', '#t'),
            ('bar', '3/1', '3', '0/1', '1/1', '#t'),
            ('bar', '4/1', '4', '0/1', '1/1', '#t'),
            ('end', '4/1')]
    f = build_form(log(*rows), META._replace(time='4/4'))
    assert [(m['n'], m.get('len')) for m in f['measures']] == [(1, None), (2, '2'), (3, None)]


def test_len_is_measured_against_the_time_signature():
    # A first bar of 3/4 that is not a pickup (measurePosition 0): with the
    # catalog's 4/4 it is the short one, not the full one.
    rows = [('bar', '0/1', '1', '0/1', '3/4', '#t'),
            ('bar', '3/4', '2', '0/1', '1/1', '#t'),
            ('bar', '7/4', '3', '0/1', '1/1', '#t'),
            ('bar', '11/4', '4', '0/1', '1/1', '#t'),
            ('end', '11/4')]
    f = build_form(log(*rows), META._replace(time='4/4'))
    assert [m.get('len') for m in f['measures']] == ['3/4', None, None]
    assert f['time'] == '4/4'


def test_with_no_time_signature_time_is_null_and_len_follows_the_first_bar_line():
    rows = [('bar', '0/1', '1', '0/1', '3/4', '#t'),
            ('bar', '3/4', '2', '0/1', '3/4', '#t'),
            ('bar', '3/2', '3', '0/1', '3/4', '#t'),
            ('bar', '2/1', '4', '0/1', '3/4', '#t'),
            ('end', '2/1')]
    f = build_form(log(*rows), META)
    assert f['time'] is None
    assert [m.get('len') for m in f['measures']] == [None, None, '1/2']


def test_a_chord_rest_is_no_chord():
    f = build_form(log(('chord-text', '0/1', 'CMA7'),
                       ('chord', '0/1', '1/1', '0.0.0 0.2.0 0.4.0 0.6.0', '- - - -', '0 0 0 0'),
                       ('chord-text', '1/1', 'N.C.'),
                       ('chord-rest', '1/1'),
                       *bars(2)), META)
    assert f['measures'][1]['harmony'] == [{'at': '0', 'root': None, 'kind': 'none', 'text': 'N.C.'}]
    assert f['measures'][0]['harmony'][0]['text'] == 'maj7'


def test_one_chord_names_context_is_kept_and_std_chords_wins():
    alt = in_context(log(('chord', '0/1', '1/1', '0.4.0 0.6.0 1.1.0', '- - -', '0 0 0')), 'AltChords')
    std = log(('chord', '0/1', '1/1', '0.0.0 0.2.0 0.4.0', '- - -', '0 0 0'), *bars(1))
    f = build_form(alt + std, META)
    assert [h['root'] for h in f['measures'][0]['harmony']] == ['C']


def test_with_no_std_chords_the_first_chord_names_context_is_kept():
    first = in_context(log(('chord', '0/1', '1/1', '0.4.0 0.6.0 1.1.0', '- - -', '0 0 0')), 'Alpha')
    second = in_context(log(('chord', '0/1', '1/1', '0.0.0 0.2.0 0.4.0', '- - -', '0 0 0'), *bars(1)), 'Beta')
    f = build_form(first + second, META)
    assert [h['root'] for h in f['measures'][0]['harmony']] == ['G']


def test_a_c_flat_root_follows_the_page_and_keep_weird_accidentals_keeps_it():
    rows = [('chord', '0/1', '1/1', '0.0.-1/2 0.2.-1/2 0.4.-1/2 0.6.-1', '- - - -', '0 0 0 0'), *bars(1)]
    [page] = build_form(log(*rows), META)['measures'][0]['harmony']
    assert (page['root'], page['text'], page['pitches'][0]) == ('B', '7', 'Cb')
    [kept] = build_form(log(*rows), META._replace(keep_weird_accidentals=True))['measures'][0]['harmony']
    assert kept['root'] == 'Cb'
