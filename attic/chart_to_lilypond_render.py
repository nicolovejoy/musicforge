"""
QUARANTINED — barstock -> LilyPond rendering. Not reachable from the running app.

Moved out of `chart_to_lilypond.py` on 2026-08-07. Every function below was
verified to have ZERO call sites outside this file: `chart_to_lilypond()` was
called by nothing at all, `generate_core_file()` only by `chart_to_lilypond()`,
and `key_to_lilypond` / `has_lyrics` / `build_chords_block` / `build_guide_voice`
/ `build_lyrics_block` only by `generate_core_file()`. `app.py` imported the two
public names and never used either.

Attic rather than delete, deliberately. This is a complete, working
implementation of a direction the project may want again — `tools/ly_to_barstock.py`
converts the OTHER way for #267's derived charts, and a print/engraving path that
runs barstock through LilyPond is a live option in the barstock meta rethink
(`docs/archive.md`, posture 3). Deleting it would mean rewriting it from
scratch to answer that question; keeping it out of the live tree costs nothing
and loses nothing. `git log --follow` reaches the history either way, but a file
you can read beats a commit you have to know to look for.

NOT maintained and NOT tested by CI. Anything here is a starting point to review,
not code to trust — in particular `chord_converter.QUALITY_MAP`, which this
depends on, is an ordered table whose lookup degrades a missing entry into a
shorter prefix match. That is the same failure shape #282 fixed in
`tools/ly_to_barstock.py`, where `:maj` silently rendered as a minor chord.
Before reviving any of this, audit that table against the corpus.

Depends on the live `chart_to_lilypond.parse_chart` and `chord_converter`; the
dependency runs attic -> live and never the other way.
"""

import re

from chart_to_lilypond import parse_chart
from chord_converter import (
    convert_chord,
    convert_bars_line,
    infer_duration,
    parse_time_sig,
    ROOT_MAP,
)

def key_to_lilypond(key_str):
    """Convert user key notation (Bb, F#, Cm, C minor) to LilyPond notation (bf, fs, c)."""
    key_str = key_str.strip()
    # Strip common suffixes: "C minor" -> "C", "Cm" -> "C", "Bb major" -> "Bb"
    key_str = re.sub(r'\s*(minor|major|min|maj)$', '', key_str, flags=re.IGNORECASE)
    # Strip trailing 'm' for minor keys (Cm -> C, Bbm -> Bb)
    if len(key_str) > 1 and key_str.endswith('m') and key_str[-2] != '#':
        key_str = key_str[:-1]
    if key_str in ROOT_MAP:
        return ROOT_MAP[key_str]
    # Try case-insensitive
    for k, v in ROOT_MAP.items():
        if k.lower() == key_str.lower():
            return v
    return key_str.lower()


def has_lyrics(chart):
    """Check if any section in the chart has lyrics lines."""
    for section in chart['sections']:
        for line in section['lines']:
            if line['type'] == 'lyrics':
                return True
    return False


def build_chords_block(chart):
    """
    Build the LilyPond \\chordmode block from chart sections.
    Each source line of bars gets a \\break to match the chart layout.
    Section boundaries get a spacer bar for visual separation.
    Named sections get a \\textMark label.
    Returns the chordmode content string.
    """
    numerator, _ = parse_time_sig(chart['timeSignature'])
    spacer_dur = infer_duration(numerator, 1)
    lines = []
    prev_chord = None
    sections_emitted = 0

    for section in chart['sections']:
        section_started = False
        for line in section['lines']:
            if line['type'] != 'bars':
                continue
            # Spacer bar between sections for visual separation
            if not section_started and sections_emitted > 0:
                lines.append(f'  s{spacer_dur} | \\break')
            # Section label for named sections (skip the first)
            prefix = ''
            is_word_label = bool(re.search(r'[a-zA-Z]', section['name']))
            if not section_started and section['name'] and is_word_label and sections_emitted > 0:
                prefix = f'\\textMark \\markup \\fontsize #-1 \\bold "{section["name"]}" '
            section_started = True
            ly_line, prev_chord = convert_bars_line(
                line['content'], numerator, prev_chord
            )
            lines.append(f'  {prefix}{ly_line} | \\break')
        if section_started:
            sections_emitted += 1

    return '\n'.join(lines)


def build_guide_voice(chart):
    """
    Build a guide voice with quarter notes for lyric alignment.
    One note per beat per bar, matching the time signature.
    Each source line of bars gets a \\break to match the chart layout.
    Section boundaries get a spacer bar matching the chords block.
    """
    numerator, _ = parse_time_sig(chart['timeSignature'])
    line_groups = []
    sections_emitted = 0

    for section in chart['sections']:
        section_started = False
        for line in section['lines']:
            if line['type'] == 'bars':
                if not section_started and sections_emitted > 0:
                    spacer_beats = ' '.join(['s4'] * numerator)
                    line_groups.append(f'    {spacer_beats} | \\break')
                section_started = True
                chords = [c.strip() for c in line['content'].split('|') if c.strip()]
                bars = []
                for _ in chords:
                    beat_notes = ' '.join(['c4'] * numerator)
                    bars.append(f'{beat_notes} |')
                line_groups.append('    ' + ' '.join(bars) + ' \\break')
        if section_started:
            sections_emitted += 1

    return '\n'.join(line_groups)


def build_lyrics_block(chart):
    """
    Build LilyPond \\lyricsto block from lyrics lines.

    Pairs each lyrics line with the bars line above it. Pads with
    skip markers (_) so lyrics fill exactly the beats of their
    corresponding bars, preventing words from flowing into the next line.
    Section boundaries get spacer skips matching the chords/guide blocks.
    """
    numerator, _ = parse_time_sig(chart['timeSignature'])
    lyrics_parts = []
    sections_emitted = 0

    for section in chart['sections']:
        lines = section['lines']
        section_has_bars = any(l['type'] == 'bars' for l in lines)

        if section_has_bars and sections_emitted > 0:
            lyrics_parts.append('    ' + ' '.join(['_'] * numerator))

        i = 0
        while i < len(lines):
            if lines[i]['type'] == 'bars':
                # Count total beats in this bars line
                bar_count = len([c.strip() for c in lines[i]['content'].split('|') if c.strip()])
                total_beats = bar_count * numerator

                # Check if next line is lyrics
                if i + 1 < len(lines) and lines[i + 1]['type'] == 'lyrics':
                    words = lines[i + 1]['content'].replace('^', '').split()
                    # Pad with skips to fill remaining beats
                    skips_needed = total_beats - len(words)
                    if skips_needed > 0:
                        words.extend(['_'] * skips_needed)
                    lyrics_parts.append('    ' + ' '.join(words))
                    i += 2  # consumed both bars and lyrics
                else:
                    # No lyrics for this line — all skips
                    lyrics_parts.append('    ' + ' '.join(['_'] * total_beats))
                    i += 1
            else:
                # Standalone lyrics line (no bars above) — pass through
                lyrics_parts.append('    ' + lines[i]['content'].replace('^', ''))
                i += 1

        if section_has_bars:
            sections_emitted += 1

    return '\n'.join(lyrics_parts)


def generate_core_file(chart):
    """
    Generate a complete LilyPond Core file from a parsed chart.

    For charts with lyrics: inline score block with ChordNames + NullVoice + Lyrics
    For chords only: uses chord-paper.ily + refrain-chords-only.ily includes
    """
    ly_key = key_to_lilypond(chart['key'])
    title = chart['title'] or 'Untitled'
    time_sig = chart['timeSignature'] or '4/4'

    chords_content = build_chords_block(chart)

    # Tempo line for the header
    tempo_line = ''
    if chart['tempo']:
        tempo_line = f'\n  \\tempo 4 = {chart["tempo"]}'

    if has_lyrics(chart):
        guide = build_guide_voice(chart)
        lyrics = build_lyrics_block(chart)

        return f'''%% -*- Mode: LilyPond -*-

\\include "../../lilypond-data/Include/lead-sheets.ily"

\\header {{
  title = \\markup \\override #'(font-name . "TeX Gyre Schola Bold") "{title}"
  composer = ""
  tagline = ##f
}}

refrainKey = {ly_key}

whatKey =
  #(if (and (defined? 'whatKey) whatKey) whatKey refrainKey)
whatClef =
  #(if (and (defined? 'whatClef) whatClef) whatClef "treble")

refrainChords = \\chordmode {{
  \\time {time_sig}
{chords_content}
}}

#(set-global-staff-size 20)

\\paper {{
  markup-system-spacing =
    #'((basic-distance . 8)
       (padding . 2))
  system-system-spacing =
    #'((basic-distance . 1)
       (minimum-distance . 0)
       (padding . 0.5)
       (stretchability . 8))
  indent = 0
  short-indent = 0
  ragged-bottom = ##f
  ragged-last-bottom = ##f
}}

\\score {{
  <<
    \\new ChordNames \\with {{
      \\override ChordName.font-name = "TeX Gyre Heros Bold"
      \\override ChordName.font-size = #-0.5
      \\override ChordName.self-alignment-X = #LEFT
      \\override VerticalAxisGroup.nonstaff-relatedstaff-spacing =
        #'((basic-distance . 2) (padding . 0.4))
      \\override VerticalAxisGroup.nonstaff-unrelatedstaff-spacing =
        #'((basic-distance . 3) (padding . 0.5))
    }} {{
      \\set chordChanges = ##f
      \\transpose \\refrainKey \\whatKey {{ \\refrainChords }}
    }}
    \\new Staff \\with {{
      \\remove "Staff_symbol_engraver"
      \\remove "Clef_engraver"
      \\remove "Time_signature_engraver"
      \\remove "Key_engraver"
      \\omit NoteHead
      \\omit Stem
      \\omit Beam
      \\omit Flag
      \\omit Rest
      \\omit Dots
      \\omit BarLine
    }} {{
      \\new Voice = "guide" {{
        \\time {time_sig}{tempo_line}
{guide}
      }}
    }}
    \\new Lyrics \\with {{
      \\override LyricText.font-name = "TeX Gyre Schola"
      \\override LyricText.font-size = #+1
      \\override LyricText.self-alignment-X = #LEFT
      \\override VerticalAxisGroup.nonstaff-relatedstaff-spacing =
        #'((basic-distance . 1) (padding . 0.2))
    }} \\lyricsto "guide" {{
{lyrics}
    }}
  >>
  \\layout {{
    \\context {{
      \\Score
      forbidBreakBetweenBarLines = ##f
      \\omit BarNumber
      \\omit MetronomeMark
      \\override SpacingSpanner.base-shortest-duration = #(ly:make-moment 1/2)
    }}
    ragged-right = ##t
  }}
}}
'''
    else:
        # Chords only — inline score block
        return f'''%% -*- Mode: LilyPond -*-

\\include "../../lilypond-data/Include/lead-sheets.ily"

\\header {{
  title = \\markup \\override #'(font-name . "TeX Gyre Schola Bold") "{title}"
  composer = ""
  tagline = ##f
}}

refrainKey = {ly_key}

whatKey =
  #(if (and (defined? 'whatKey) whatKey) whatKey refrainKey)
whatClef =
  #(if (and (defined? 'whatClef) whatClef) whatClef "treble")

refrainChords = \\chordmode {{
  \\time {time_sig}
{chords_content}
}}

#(set-global-staff-size 20)

\\paper {{
  markup-system-spacing =
    #'((basic-distance . 8)
       (padding . 2))
  system-system-spacing =
    #'((basic-distance . 1)
       (minimum-distance . 0)
       (padding . 0.5)
       (stretchability . 8))
  indent = 0
  short-indent = 0
  ragged-bottom = ##f
  ragged-last-bottom = ##f
}}

\\score {{
  <<
    \\new ChordNames \\with {{
      \\override ChordName.font-name = "TeX Gyre Heros Bold"
      \\override ChordName.font-size = #-0.5
      \\override ChordName.self-alignment-X = #LEFT
    }} {{
      \\set chordChanges = ##f
      \\transpose \\refrainKey \\whatKey {{ \\refrainChords }}
    }}
    \\new Staff \\with {{
      \\remove "Staff_symbol_engraver"
      \\remove "Clef_engraver"
      \\remove "Time_signature_engraver"
      \\remove "Key_engraver"
      \\omit NoteHead
      \\omit Stem
      \\omit Beam
      \\omit Flag
      \\omit Rest
      \\omit Dots
      \\omit BarLine
    }} {{
      \\time {time_sig}{tempo_line}
      \\transpose \\refrainKey \\whatKey {{ \\refrainChords }}
    }}
  >>
  \\layout {{
    \\context {{
      \\Score
      forbidBreakBetweenBarLines = ##f
      \\omit BarNumber
      \\omit MetronomeMark
      \\override SpacingSpanner.base-shortest-duration = #(ly:make-moment 1/2)
    }}
    ragged-right = ##t
  }}
}}
'''


def chart_to_lilypond(content):
    """
    Convert raw chart text to a LilyPond Core file.
    Returns (ly_source, parsed_chart) tuple.
    """
    chart = parse_chart(content)
    ly_source = generate_core_file(chart)
    return ly_source, chart
