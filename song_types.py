"""
Song data type definitions for MusicForge.

Canonical reference for the song data shapes used across the stack.
Python backend uses these as documentation and optional type hints;
the TypeScript frontend has equivalent types in frontend/src/types/catalog.ts.

Field mapping: Firestore (camelCase) -> API (snake_case) -> Frontend TS (snake_case)
----------------------------------------------------------------------------------
title              -> title              -> title
format             -> format             -> format
defaultKey         -> default_key        -> default_key
whatkeyOctave      -> whatkey_octave     -> whatkey_octave  (standard only, from static wrapper)
composer           -> composer           -> composer
tempoBpm           -> tempo_bpm          -> tempo_bpm
tempoStyle         -> tempo_style        -> tempo_style
tempoSource        -> tempo_source       -> tempo_source
tempoNoteValue     -> tempo_note_value   -> tempo_note_value
timeSignature      -> time_signature     -> time_signature
lowNoteMidi        -> low_note_midi      -> low_note_midi
highNoteMidi       -> high_note_midi     -> high_note_midi
availableParams    -> available_params   -> available_params
hasLyrics          -> has_lyrics         -> has_lyrics
coreModified       -> core_modified      -> core_modified
chartId            -> chart_id           -> chart_id
chartSha256        -> chart_sha256       -> chart_sha256
public             -> public             -> public  (#591 public-domain flag; NOT `audiences`)
scoreId            -> score_id           -> score_id
partName           -> part_name          -> part_name
chartContent       -> chart_content      -> chart_content  (barstock only)
s3SourceKey        -> (not in API)
ownerId            -> (not in API)
syncedFrom         -> (not in API)
draftId            -> (not in API)
audiences          -> (not in API)

Key format: always LilyPond ('ef', 'bf', 'cs'). Normalize on write with display_to_lily().
Song formats: 'standard', 'custom', 'barstock', 'pdf-upload' (see format_registry.py).
"""

from typing import TypedDict, Optional, List


class WrapperPreset(TypedDict, total=False):
    """One predefined rendering for a song — a row in the Wrappers folder
    (#140 Part A). A preset is a full render recipe: `subtitle` is the canonical
    arbitrary string, `options` carries every user-settable chart option the
    wrapper sets; the rest are a derived index for the singer-key filter.
    Per Eric (2026-05-30): voice-type is not modeled, "Standard" is not primary,
    and `singers` is the per-key popularity signal. printNoteNames is NOT here
    (it is a per-user setting)."""
    key: str                              # LilyPond concert key ('ef', 'bf', 'am')
    octave: int                           # whatKey octave modifier (0 = none)
    clef: Optional[str]                   # 'treble' | 'treble_8' | 'bass' | ...
    subtitle: str                         # canonical raw wrapper subtitle
    options: dict                         # user-settable recipe: alternateChords,
                                          # lyricsLanguage, hideLyrics, singerGender, ...
    isStandard: bool                      # weak label only — NOT a primary-key flag
    isAlternate: bool
    singers: List[str]                    # named singers = per-key popularity signal
    notes: Optional[str]                  # free-form remainder
    tempoIndication: Optional[str]        # free-form, e.g. 'Medium [Bill Holman ...]'
    tempoBPM: Optional[int]


class FirestorePublishedSong(TypedDict, total=False):
    """Shape of a document in the Firestore publishedSongs collection (camelCase)."""
    title: str
    workTitle: Optional[str]             # title as the composer/header gave it, pre-disambiguation (#606)
    titleQualifier: Optional[str]        # disambiguating suffix builder appended to `title`, e.g. 'Bass Line'
    format: str                          # 'standard' | 'custom' | 'barstock' | 'pdf-upload'
    ownerId: Optional[str]               # Firebase UID; None for catalog-synced songs
    defaultKey: str                       # LilyPond format ('ef', 'bf', 'cs')
    whatkeyOctave: int                    # base octave from static wrapper (0 = no modifier)
    composer: Optional[str]
    tempoBpm: Optional[int]
    tempoStyle: Optional[str]
    tempoSource: Optional[str]
    tempoNoteValue: Optional[int]
    timeSignature: Optional[str]
    lowNoteMidi: Optional[int]
    highNoteMidi: Optional[int]
    availableParams: List[str]
    presets: List[WrapperPreset]          # predefined (subtitle, key) renderings (#140)
    hasLyrics: bool                       # False for instrumental Core files (no refrainLyrics)
    coreFiles: Optional[List[str]]
    coreModified: Optional[str]          # ISO 8601
    chartId: Optional[str]               # canonical publisher/song-id (stage 2); None until minted
    chartSha256: Optional[str]           # sha256 of the Core bytes at build time
    public: bool                          # #591: public domain by Eric's copyright rule (catalog-synced only)
    scoreId: Optional[str]
    partName: Optional[str]
    s3SourceKey: Optional[str]           # e.g. 'custom-sources/Song Title.chart'
    chartContent: Optional[str]          # raw chart text (barstock only)
    draftId: Optional[str]
    audiences: List[str]                 # e.g. ['public']
    syncedFrom: Optional[str]            # 'catalog.db' for synced, None for songwriter-published
    firstPublishedAt: str                # #882: ISO 8601 UTC, ms + 'Z'; set once, kept across re-syncs
    derived: Optional[bool]              # #267: True for a regenerated barstock chart derived from
                                          # a LilyPond song. NOT normally set on a publishedSongs doc
                                          # today — derived charts materialize into the separate
                                          # `derivedCharts` collection (tools/materialize_barstock_derived.py)
                                          # to avoid a second doc sharing the source song's title
                                          # (Song identity = title string). Guarded here anyway, and
                                          # checked by the songwriter save/metadata/unpublish endpoints,
                                          # so a future collection merge doesn't silently make a
                                          # regenerated chart owner-editable.


class CatalogApiSong(TypedDict, total=False):
    """Shape of a song in the /api/v2/catalog JSON response (snake_case)."""
    title: str
    work_title: Optional[str]            # title as the composer/header gave it, pre-disambiguation (#606)
    title_qualifier: Optional[str]       # disambiguating suffix builder appended to `title`, e.g. 'Bass Line'
    default_key: str                     # LilyPond format
    whatkey_octave: int                   # base octave from static wrapper (0 = no modifier, 1 = c')
    composer: Optional[str]
    low_note_midi: Optional[int]
    high_note_midi: Optional[int]
    score_id: Optional[str]
    part_name: Optional[str]
    tempo_style: Optional[str]
    tempo_source: Optional[str]
    tempo_bpm: Optional[int]
    tempo_note_value: Optional[int]
    time_signature: Optional[str]
    available_params: List[str]
    presets: List[WrapperPreset]          # predefined (subtitle, key) renderings (#140)
    has_lyrics: bool                      # False for instrumental Core files
    core_modified: Optional[str]
    public: bool                          # #591: public domain; False for anything not catalog-synced
    format: str                          # 'standard' | 'custom' | 'barstock' | 'pdf-upload'
    chart_content: Optional[str]         # raw chart text (barstock only)
    first_published_at: str              # #882: firstPublishedAt; absent when the doc has none
