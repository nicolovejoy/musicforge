"""
Convert a parsed songwriter chart to HTML for WeasyPrint PDF rendering.

Mirrors the frontend ChartPreview component layout:
- Title: centered, serif bold, large
- Section headers: uppercase, small, bold, muted
- Chord-lyric pairs: chords positioned above lyrics
  - Caret (^) mode: lyrics split on ^, each segment gets its chord
  - Even distribution: divide lyric text into N equal chunks
- Chord-only lines: horizontal row with gap
- Pretty chords: root + <sup> quality + /bass
- Measure numbers: subtle numbering at start of each line
"""

import re
import math
from datetime import date, datetime
from html import escape


def pretty_chord_html(chord):
    """Render a chord symbol as HTML with superscript quality and unicode accidentals."""
    if not chord or chord in ('%', '-'):
        return escape(chord)

    root_match = re.match(r'^([A-G][b#]?)', chord)
    if not root_match:
        return escape(chord)

    raw_root = root_match.group(1)
    rest = chord[len(raw_root):]
    root = raw_root.replace('b', '\u266d').replace('#', '\u266f')

    quality = rest
    bass = None

    last_slash = rest.rfind('/')
    if last_slash != -1:
        potential_bass = rest[last_slash + 1:]
        if re.match(r'^[A-G][b#]?$', potential_bass):
            quality = rest[:last_slash]
            bass = potential_bass.replace('b', '\u266d').replace('#', '\u266f')

    html = f'<span class="chord-root">{escape(root)}</span>'
    if quality:
        html += f'<sup class="chord-quality">{escape(quality)}</sup>'
    if bass:
        html += f'<span class="chord-bass">/{escape(bass)}</span>'

    return html


def split_evenly(text, n):
    """Split text into n roughly equal segments by character position."""
    if n <= 1:
        return [text]
    seg_len = math.ceil(len(text) / n)
    return [text[i * seg_len:(i + 1) * seg_len] for i in range(n)]


def split_evenly_by_words(text, n):
    """Split text into n segments on word boundaries.

    Falls back to character split when fewer words than n.
    """
    if n <= 1:
        return [text]
    words = text.split()
    if len(words) < n:
        return split_evenly(text, n)

    parts = []
    words_per_part = len(words) / n
    start = 0
    for i in range(n):
        end = round(words_per_part * (i + 1))
        parts.append(' '.join(words[start:end]))
        start = end
    return parts


def _line_num_span(num):
    """Return HTML span for a line number."""
    return f'<span class="line-num">{num}</span>'


# "^. words" — leading dots after a caret are a #234 beat-offset marker, not a
# mid-word split, so such a fragment always starts a new word. Mirrors
# DOT_PATTERN in frontend/src/lib/chordLyricAlign.ts.
_DOT_MARKER_RE = re.compile(r'^(\.+)\s+(.*)')


def align_lyric_fragments(lyric):
    """Split a caret-aligned lyric into (leading, [(fragment, no_leading_space, dots)]).

    Port of `alignLyricToSlots`' caret branch in
    frontend/src/lib/chordLyricAlign.ts (the web player and both print
    layouts) so the WeasyPrint PDF renders a caret the same way they do.

    `no_leading_space` is True when the fragment continues directly from
    whatever precedes it with NO space between them — a caret landing mid-word
    ("at^tention") or immediately before punctuation ("alone^, ^there").
    Derived from the RAW text on either side of the caret: only if neither side
    carried whitespace there did the author split mid-word on purpose, and a
    rendered space would be wrong. Character-resolution anchoring (the .docx
    converter, 2026-08-13) made mid-word carets the common case rather than a
    corner case, which is what made a hardcoded joiner here a visible defect
    ("wan^dered" printed as "wan dered").

    `dots` is the #234 beat-offset count when the fragment opens with
    `_DOT_MARKER_RE` (0 otherwise). The dots themselves are stripped from the
    fragment text — matching `DOT_PATTERN` in chordLyricAlign.ts, which
    likewise carries the dot count as a separate field rather than leaving it
    in the fragment — so the caller renders an indent instead of literal dot
    characters (#308). This only ever fires when dots LEAD a fragment,
    immediately after the caret that opens it; trailing dots that close out
    the PRECEDING fragment ("day ...^") are lyric punctuation, not a marker,
    and are untouched by this branch.

    Fragments are returned stripped; the caller re-inserts a single separator
    wherever `no_leading_space` is False, so raw source spacing (which used to
    reach the page verbatim under `white-space: pre`, doubling a space at every
    word-boundary caret) no longer decides the rendered gap.
    """
    raw_parts = lyric.split('^')
    leading = raw_parts[0]

    fragments = []
    for k in range(1, len(raw_parts)):
        raw = raw_parts[k]
        before = raw_parts[k - 1]
        dot_match = _DOT_MARKER_RE.match(raw)
        if dot_match:
            # Beat-offset marker: a new word by definition, never joined, and
            # rendered as an indent (see render_chord_lyric_pair) rather than
            # literal dots.
            fragments.append((dot_match.group(2).strip(), False, len(dot_match.group(1))))
            continue
        # `before == ''` means this is the first caret on a line that starts
        # with '^': nothing precedes it, so the flag is moot — False, rather
        # than whatever the empty-string whitespace check happens to produce.
        no_leading_space = (
            before != ''
            and not re.search(r'\s$', before)
            and not re.match(r'^\s', raw)
        )
        fragments.append((raw.strip(), no_leading_space, 0))
    return leading, fragments


def render_chord_lyric_pair(chords, lyric, line_num=None):
    """Render a bars+lyrics pair: chords above lyric fragments.

    Uses inline-block spans so each fragment has its chord stacked above
    as a block element — reliable in WeasyPrint (no absolute positioning).

    A separator space between two fragments is emitted only when the raw
    source carried whitespace at that caret (see `align_lyric_fragments`), so a
    mid-word caret prints the word whole. The space is carried as a TRAILING
    character on the earlier fragment rather than a leading one on the later,
    because `.chord-slot` stacks the chord above the span's left edge — a
    leading space would shift every joined lyric right of its own chord.
    """
    has_carets = '^' in lyric

    if has_carets:
        leading, aligned = align_lyric_fragments(lyric)
    else:
        leading = ''
        # Even word-splits always break on word boundaries — never a mid-word
        # join, so every fragment takes the separator; they never carry a
        # beat-offset marker either (that syntax only exists inside carets).
        aligned = [(f, False, 0) for f in split_evenly_by_words(lyric, len(chords))]

    # Pad aligned so extra chords (more chords than ^ segments) still render
    while len(aligned) < len(chords):
        aligned.append(('', False, 0))

    html = '<div class="chord-lyric-pair">'
    if line_num is not None:
        html += _line_num_span(line_num)
    leading_text = leading.strip()
    if leading_text:
        # The leading run has no chord; it takes a separator unless the first
        # caret split a word ("wan^dered" with nothing before it on the line).
        sep = '' if (aligned and aligned[0][1]) else ' '
        html += (f'<span class="fragment"><span class="chord-slot"></span>'
                 f'{escape(leading_text)}{sep}</span>')
    for i, (fragment, _no_leading_space, dots) in enumerate(aligned):
        chord = chords[i] if i < len(chords) else None
        chord_html = pretty_chord_html(chord) if chord else '&nbsp;'
        # Separator belongs to THIS fragment when the NEXT one does not
        # continue it directly.
        sep = ' ' if (i + 1 < len(aligned) and not aligned[i + 1][1]) else ''
        frag_text = escape(fragment) + sep
        if dots:
            # #308: a #234 beat-offset marker renders as an indent, matching
            # web's `2 + dots * 12`px (frontend/src/lib/chordLyricAlign.ts +
            # chartRendering.tsx), not as literal dot characters. The chord
            # itself must not shift — only the lyric text below it — so the
            # padding goes on an inner span, not the outer `.fragment` box
            # `.chord-slot` is stacked in.
            pad = 2 + dots * 12
            frag_html = f'<span class="lyric-frag" style="padding-left:{pad}px">{frag_text}</span>'
        else:
            frag_html = frag_text
        html += f'<span class="fragment"><span class="chord-slot">{chord_html}</span>{frag_html}</span>'
    html += '</div>'
    return html


def render_bars_line(chords, line_num=None):
    """Render a chord-only line (no lyrics)."""
    html = '<div class="bars-line">'
    if line_num is not None:
        html += _line_num_span(line_num)
    for chord in chords:
        html += f'<span class="chord-cell">{pretty_chord_html(chord)}</span>'
    html += '</div>'
    return html


def render_section_lines(lines, line_count=0):
    """Render lines within a section, pairing bars with following lyrics.

    Returns (html, updated_line_count).
    """
    html = ''
    i = 0
    while i < len(lines):
        line = lines[i]
        if line['type'] == 'bars':
            chords = line.get('chords', [])
            line_count += 1
            next_line = lines[i + 1] if i + 1 < len(lines) else None
            if next_line and next_line['type'] == 'lyrics':
                html += render_chord_lyric_pair(chords, next_line['content'], line_num=line_count)
                i += 2
            else:
                html += render_bars_line(chords, line_num=line_count)
                i += 1
        elif line['type'] == 'break':
            html += '<div class="stanza-break"></div>'
            i += 1
        else:
            html += f'<div class="lyric-line">{escape(line["content"])}</div>'
            i += 1
    return html, line_count


def render_pairs(chord_lines, content_lines, line_count=0):
    """Render inherited chords paired with content lines (mirrors frontend renderPairs).

    Returns (html, updated_line_count).
    """
    html = ''
    n = max(len(chord_lines), len(content_lines))
    for i in range(n):
        cl = chord_lines[i] if i < len(chord_lines) else None
        ll = content_lines[i] if i < len(content_lines) else None
        if cl and cl.get('chords') and ll and ll['type'] == 'lyrics':
            line_count += 1
            html += render_chord_lyric_pair(cl['chords'], ll['content'], line_num=line_count)
        elif cl and cl.get('chords'):
            line_count += 1
            html += render_bars_line(cl['chords'], line_num=line_count)
        elif ll:
            if ll['type'] == 'break':
                html += '<div class="stanza-break"></div>'
            elif ll['type'] == 'bars':
                chords = ll.get('chords', [])
                line_count += 1
                html += render_bars_line(chords, line_num=line_count)
            else:
                html += f'<div class="lyric-line">{escape(ll["content"])}</div>'
    return html, line_count


def apply_inheritance(sections):
    """Apply chord inheritance: sections reusing a name inherit chords from the first definition.

    Mirrors frontend applyInheritance from chartParser.ts.
    """
    chord_defs = {}

    result = []
    for section in sections:
        bars = [l for l in section.get('lines', []) if l['type'] == 'bars']
        if bars:
            chord_defs[section.get('name', '')] = bars
            result.append(section)
        else:
            name = section.get('name', '')
            inherited = chord_defs.get(name)
            if not inherited:
                # Check parent label: "1.1" -> "1"
                dot_idx = name.rfind('.')
                if dot_idx != -1:
                    inherited = chord_defs.get(name[:dot_idx])
            if inherited:
                result.append({**section, 'inheritedChords': inherited})
            else:
                result.append(section)

    return result


def _format_date(iso_str):
    """Parse an ISO date string and return a human-readable format with time in PST."""
    if not iso_str:
        return None
    try:
        dt = datetime.fromisoformat(iso_str.replace('Z', '+00:00'))
        # Convert to PST (UTC-8)
        from datetime import timedelta
        pst = dt - timedelta(hours=8)
        return pst.strftime('%b %-d, %Y %-I:%M %p') + ' PST'
    except (ValueError, AttributeError):
        return None


def chart_to_html(parsed, created_at=None, updated_at=None):
    """
    Convert a parsed chart dict to a full HTML document for WeasyPrint.

    Args:
        parsed: dict from parse_chart() with title, key, tempo, timeSignature, sections
        created_at: optional ISO string for composition date
        updated_at: optional ISO string for last edited date

    Returns:
        HTML string ready for WeasyPrint rendering
    """
    title = parsed.get('title', '') or 'Untitled'
    author = parsed.get('author', '')
    key = parsed.get('key', 'C')
    tempo = parsed.get('tempo')
    time_sig = parsed.get('timeSignature', '4/4')

    sections = apply_inheritance(parsed.get('sections', []))

    # Render sections with running line count
    line_count = 0
    sections_html = ''
    for section in sections:
        sections_html += '<div class="section">'
        name = section.get('name', '')
        if name and re.search(r'[a-zA-Z]', name):
            sections_html += f'<h3 class="section-header">{escape(name)}</h3>'
        inherited = section.get('inheritedChords')
        if inherited:
            html, line_count = render_pairs(inherited, section.get('lines', []), line_count)
            sections_html += html
        else:
            html, line_count = render_section_lines(section.get('lines', []), line_count)
            sections_html += html
        sections_html += '</div>'

    # Metadata block
    meta_parts_1 = []
    if author:
        meta_parts_1.append(escape(author))
    if key:
        meta_parts_1.append(f'Key: {escape(key)}')
    if tempo:
        meta_parts_1.append(f'Tempo: {tempo} BPM')
    if time_sig:
        meta_parts_1.append(f'Time: {escape(time_sig)}')

    edited_date = _format_date(updated_at) or date.today().strftime('%b %-d, %Y')

    metadata_html = '<div class="metadata">'
    if meta_parts_1:
        metadata_html += f'<div>{" &middot; ".join(meta_parts_1)}</div>'
    metadata_html += '</div>'

    return f'''<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
@page {{
  size: Letter;
  margin: 0.5in 0.5in 0.75in 0.5in;

  @bottom-left {{
    content: "Last edited {edited_date}";
    font-family: Helvetica, Arial, sans-serif;
    font-size: 7pt;
    color: #999;
  }}

  @bottom-right {{
    content: "Forged on MusicForge";
    font-family: Helvetica, Arial, sans-serif;
    font-style: italic;
    font-size: 7pt;
    color: #c45a2c;
  }}
}}

@page :not(:first) {{
  @bottom-left {{
    content: string(doc-title) " · Last edited {edited_date}";
    font-family: Helvetica, Arial, sans-serif;
    font-size: 7pt;
    color: #666;
  }}

  @bottom-center {{
    content: "Page " counter(page) " of " counter(pages);
    font-family: Helvetica, Arial, sans-serif;
    font-size: 7pt;
    color: #666;
  }}
}}

body {{
  font-family: Georgia, "Times New Roman", serif;
  color: #111;
  margin: 0;
  padding: 0;
}}

.title {{
  string-set: doc-title content();
  text-align: center;
  font-size: 22pt;
  font-weight: bold;
  margin-bottom: 2pt;
}}

.metadata {{
  text-align: center;
  font-size: 8pt;
  color: #777;
  margin-bottom: 16pt;
}}

.section {{
  break-inside: avoid;
  margin-bottom: 20pt;
}}

.section-header {{
  text-transform: uppercase;
  font-size: 9pt;
  font-weight: bold;
  color: #666;
  letter-spacing: 0.05em;
  margin: 0 0 4pt 0;
}}

.chord-lyric-pair {{
  font-size: 10pt;
  line-height: 1.2;
  margin-bottom: 6pt;
}}

.fragment {{
  display: inline-block;
  vertical-align: top;
  white-space: pre;
}}

.chord-slot {{
  display: block;
  font-family: Helvetica, Arial, sans-serif;
  font-weight: bold;
  font-size: 10pt;
  color: #000;
  white-space: nowrap;
  min-height: 14pt;
}}

/* #308: beat-offset marker indent (inline-block so `padding-left` shifts
   only the lyric text, not the .chord-slot block stacked above it). */
.lyric-frag {{
  display: inline-block;
}}

.chord-root {{
  /* root is inline */
}}

.chord-quality {{
  font-size: 65%;
  vertical-align: super;
}}

.chord-bass {{
  font-size: 85%;
}}

.bars-line {{
  display: flex;
  flex-wrap: wrap;
  gap: 14pt;
  margin-bottom: 6pt;
  padding: 2pt 0;
}}

.chord-cell {{
  font-family: Helvetica, Arial, sans-serif;
  font-weight: bold;
  font-size: 10pt;
  color: #000;
}}

.lyric-line {{
  font-size: 10pt;
  color: #333;
  margin-bottom: 4pt;
}}

.stanza-break {{
  height: 10pt;
}}

.line-num {{
  font-family: Helvetica, Arial, sans-serif;
  font-size: 7pt;
  color: #999;
  margin-right: 6pt;
}}
</style>
</head>
<body>
<div class="title">{escape(title)}</div>
{metadata_html}
{sections_html}
</body>
</html>'''
