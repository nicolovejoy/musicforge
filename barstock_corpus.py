"""BarStock songs in split-recording's song corpus (#965).

The LilyPond corpus, s3://musicforge-pdfs/song-corpus.json, is built by
tools/export_lyric_corpus.py in Eric's catalog workflow from catalog.db, which
holds only LilyPond Cores. BarStock songs live only in Firestore
`publishedSongs`, so the backend writes them to a second object beside it,
s3://musicforge-pdfs/song-corpus-barstock.json, in the same schema: a bare JSON
array of {songID, title, composer, defaultKey, tempo_bpm, hasLyrics,
firstLines, fullLyrics}, plus sourceTakeIds (a list of take ids read from
`# source-take: <id>` comment lines in the chart) only when the chart has any.
split-recording pulls both files.

A BarStock doc's `songID` is minted once at first publish (mint_song_id) and
never changes: an overwrite keeps it and a rename carries it.
"""

import json
import re
from datetime import datetime, timezone
from typing import Iterable

from chart_to_lilypond import parse_chart

CORPUS_KEY = 'song-corpus-barstock.json'

_NORM_RE = re.compile(r"[^a-z0-9 ]+")
_SYLLABLE_SPLIT_RE = re.compile(r"(\w)- (\w)")
_CARET_RE = re.compile(r"\^(?:\.+(?=\s))?")
_SOURCE_TAKE_RE = re.compile(r"#\s*source-take:\s*(\S+)")


def normalize(text: str) -> str:
    """Lowercase, collapse to [a-z0-9 ] — the form split-recording fuzzy-matches
    transcribed lyrics against."""
    return " ".join(_NORM_RE.sub(" ", text.lower()).split())


def first_lines(phrases: list[str], word_budget: int = 12) -> str:
    """Normalized opening ~word_budget words — the window most likely to overlap
    a transcribed intro."""
    out: list[str] = []
    for phrase in phrases:
        for w in normalize(phrase).split():
            out.append(w)
            if len(out) >= word_budget:
                return " ".join(out)
    return " ".join(out)


def mint_song_id(now: datetime) -> str:
    """Eric's Core stamp form: ISO 8601 UTC with microseconds, 27 characters."""
    return now.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%fZ')


def barstock_lyric_phrases(content: str) -> list[str]:
    """The chart's lyric lines in order, caret alignment marks removed."""
    phrases = []
    for section in parse_chart(content or '').get('sections', []):
        for line in section['lines']:
            if line['type'] != 'lyrics':
                continue
            # As chordLyricAlign.ts reads it: a caret joins its fragment to the
            # text before ("Mon^day" is one word) and "^.. " is a beat offset.
            phrase = " ".join(_CARET_RE.sub('', line['content']).split())
            # "be- cause": a syllable split across chords; "well-known" stays.
            phrase = _SYLLABLE_SPLIT_RE.sub(r'\1\2', phrase)
            if phrase:
                phrases.append(phrase)
    return phrases


def source_take_ids(content: str) -> list[str]:
    """The take ids a chart was drawn from, one `# source-take: <id>` comment
    line each, in line order, a repeat kept once. parse_chart drops comment
    lines, so this reads the raw text. The token is kept as written."""
    ids: list[str] = []
    for line in (content or '').split('\n'):
        m = _SOURCE_TAKE_RE.fullmatch(line.strip())
        if m and m.group(1) not in ids:
            ids.append(m.group(1))
    return ids


def barstock_corpus_entry(doc: dict) -> dict | None:
    """One corpus record for a publishedSongs BarStock doc; None without a songID."""
    if not doc.get('songID'):
        return None
    phrases = barstock_lyric_phrases(doc.get('chartContent') or '')
    take_ids = source_take_ids(doc.get('chartContent') or '')
    entry = {
        'songID': doc['songID'],
        'title': doc.get('title'),
        'composer': doc.get('composer'),
        'defaultKey': doc.get('defaultKey'),
        'tempo_bpm': doc.get('tempoBpm'),
        'hasLyrics': bool(phrases),
        'firstLines': first_lines(phrases),
        'fullLyrics': "\n".join(phrases),
    }
    if take_ids:
        entry['sourceTakeIds'] = take_ids
    return entry


def build_barstock_corpus(docs: Iterable[dict]) -> list[dict]:
    entries = [e for e in (barstock_corpus_entry(d) for d in docs) if e]
    return sorted(entries, key=lambda e: (e['title'] or '').lower())


def write_barstock_corpus(firestore_db, s3_client, bucket: str, *,
                          stream_kwargs: dict | None = None) -> int | None:
    """Rebuild the BarStock corpus from every BarStock doc in publishedSongs and
    put it at s3://<bucket>/song-corpus-barstock.json. Best-effort: returns the
    entry count, or None when there is nothing to write with or the write
    failed (logged as EVENT barstock_corpus_failed). Never raises."""
    if firestore_db is None or s3_client is None:
        return None
    try:
        snaps = firestore_db.collection('publishedSongs') \
            .where('format', '==', 'barstock').stream(**(stream_kwargs or {}))
        corpus = build_barstock_corpus(s.to_dict() for s in snaps)
        s3_client.put_object(
            Bucket=bucket, Key=CORPUS_KEY,
            Body=json.dumps(corpus, indent=2, ensure_ascii=False).encode('utf-8'),
            ContentType='application/json',
        )
    except Exception as e:  # noqa: BLE001 — a publish must not fail on this
        print(f"EVENT barstock_corpus_failed error={e!r}", flush=True)
        return None
    print(f"EVENT barstock_corpus_written count={len(corpus)}", flush=True)
    return len(corpus)
