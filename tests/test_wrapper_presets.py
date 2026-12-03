"""Tests for wrapper-level preset ingestion (#140, Part A).

Covers subtitle classification (the only interpretive part, still pending
Eric's #140 Q1-Q3), per-wrapper field extraction, and Core-file grouping.
Cases are drawn from the real corpus surveyed 2026-05-28.

Run: python test_wrapper_presets.py
"""
import unittest

from wrapper_presets import (
    classify_subtitle,
    core_filename_key,
    extract_options,
    normalize_key,
    parse_wrapper_content,
    to_catalog_preset,
    whatkey_octave,
    wrapper_tempo_override,
)


class TestNormalizeKey(unittest.TestCase):
    def test_sharp(self):
        self.assertEqual(normalize_key("F#"), "fs")

    def test_flat(self):
        self.assertEqual(normalize_key("Bb"), "bf")

    def test_flat_minor(self):
        self.assertEqual(normalize_key("Bbm"), "bfm")

    def test_minor(self):
        self.assertEqual(normalize_key("Am"), "am")

    def test_plain(self):
        self.assertEqual(normalize_key("C"), "c")


class TestCoreFilenameKey(unittest.TestCase):
    def test_flat(self):
        self.assertEqual(core_filename_key("Dindi - Ly Core - Eb.ly"), "ef")

    def test_flat_minor(self):
        self.assertEqual(core_filename_key("Round Midnight - Ly Core - Ebm.ly"), "efm")

    def test_minor(self):
        self.assertEqual(core_filename_key("502 Blues - Ly Core - Am.ly"), "am")

    def test_no_key(self):
        self.assertIsNone(core_filename_key("refrain_book.ily"))


class TestCoreFilenameKeyLabel(unittest.TestCase):
    def test_display_labels(self):
        import wrapper_presets
        helper = getattr(wrapper_presets, 'core_filename_key_label', None)
        self.assertIsNotNone(helper, 'Missing display-key helper')
        for token, expected in [('Eb', 'Eb'), ('Ebm', 'Ebm'), ('Bb', 'Bb'),
                                ('Am', 'Am'), ('F', 'F'), ('Fsm', 'F#m'),
                                ('Fs', 'F#'), ('Csm', 'C#m'), ('F#', 'F#'),
                                ('Eb both', None), ('G Chords', None)]:
            with self.subTest(token=token):
                self.assertEqual(helper(f'Chart - Ly Core - {token}.ly'), expected)
        self.assertIsNone(helper('Chart.ly'))
        self.assertNotEqual(helper('Chart - Ly Core - Eb.ly'), 'ef')


class TestWhatkeyOctave(unittest.TestCase):
    def test_none(self):
        self.assertEqual(whatkey_octave("whatKey = a\n"), 0)

    def test_up_one(self):
        self.assertEqual(whatkey_octave("whatKey = bf'\n"), 1)

    def test_down_one(self):
        self.assertEqual(whatkey_octave("whatKey = bf,\n"), -1)

    def test_up_two(self):
        self.assertEqual(whatkey_octave("whatKey = c''\n"), 2)

    def test_missing(self):
        self.assertEqual(whatkey_octave("no key here"), 0)


class TestClassifyStandardAlternate(unittest.TestCase):
    def test_standard(self):
        r = classify_subtitle("Standard Key")
        self.assertTrue(r["isStandard"])
        self.assertFalse(r["isAlternate"])
        self.assertFalse(r["isInstrumentOutput"])
        self.assertEqual(r["singers"], [])
        self.assertNotIn("voiceType", r)

    def test_original_standard(self):
        r = classify_subtitle("Original Standard Key")
        self.assertTrue(r["isStandard"])

    def test_alternate(self):
        r = classify_subtitle("Alternate Key")
        self.assertTrue(r["isAlternate"])
        self.assertFalse(r["isStandard"])

    def test_django_fakebook(self):
        r = classify_subtitle("Django Fakebook Key")
        self.assertTrue(r["isStandard"])

    def test_raw_preserved(self):
        self.assertEqual(classify_subtitle("Standard Key")["subtitleRaw"], "Standard Key")

    def test_empty(self):
        r = classify_subtitle("")
        self.assertEqual(r["subtitleRaw"], "")
        self.assertFalse(r["isStandard"])
        self.assertFalse(r["isInstrumentOutput"])


class TestClassifySingers(unittest.TestCase):
    def test_single_singer(self):
        r = classify_subtitle("Ella Fitzgerald Key")
        self.assertEqual(r["singers"], ["Ella Fitzgerald"])
        self.assertFalse(r["isStandard"])
        self.assertNotIn("voiceType", r)

    def test_apostrophe_singer(self):
        r = classify_subtitle("Anita O'Day Key")
        self.assertEqual(r["singers"], ["Anita O'Day"])

    def test_multi_singer_comma_before_key(self):
        # Comma BEFORE "Key" = a list of singers.
        r = classify_subtitle("Ella Fitzgerald, Sarah Vaughan Key")
        self.assertEqual(r["singers"], ["Ella Fitzgerald", "Sarah Vaughan"])
        self.assertIsNone(r["notes"])

    def test_singer_with_capo_paren_note(self):
        r = classify_subtitle("Neil Young Key (Capo 4)")
        self.assertEqual(r["singers"], ["Neil Young"])
        self.assertEqual(r["notes"], "Capo 4")


class TestClassifyVoiceLabelsNotModeled(unittest.TestCase):
    # Eric (#140, 2026-05-30): voice-type is not meaningful — Alto/Baritone
    # Voice are gender stand-ins, not a classification. We recognize the label
    # only so it is not mis-parsed as a named singer; we do NOT emit voiceType.
    def test_alto_not_a_singer(self):
        r = classify_subtitle("Alto Voice Key")
        self.assertEqual(r["singers"], [])
        self.assertNotIn("voiceType", r)

    def test_baritone_not_a_singer(self):
        r = classify_subtitle("Baritone Voice Key")
        self.assertEqual(r["singers"], [])
        self.assertNotIn("voiceType", r)


class TestClassifyTrailingNotes(unittest.TestCase):
    def test_standard_with_chord_note(self):
        # Comma AFTER "Key" = a trailing note, not a second singer.
        r = classify_subtitle("Standard Key, Bill Evans Chords")
        self.assertTrue(r["isStandard"])
        self.assertEqual(r["notes"], "Bill Evans Chords")
        self.assertEqual(r["singers"], [])

    def test_singer_with_chord_note(self):
        r = classify_subtitle("Rosemary Clooney Key, Simple Chords")
        self.assertEqual(r["singers"], ["Rosemary Clooney"])
        self.assertEqual(r["notes"], "Simple Chords")

    def test_standard_minor_paren(self):
        r = classify_subtitle("Standard Key (Minor)")
        self.assertTrue(r["isStandard"])
        self.assertEqual(r["notes"], "Minor")


class TestClassifyInstrumentOutputs(unittest.TestCase):
    def test_bb_for_standard(self):
        self.assertTrue(classify_subtitle("Bb for Standard Key")["isInstrumentOutput"])

    def test_eb_for_standard(self):
        self.assertTrue(classify_subtitle("Eb for Standard Key")["isInstrumentOutput"])

    def test_bass_for_standard(self):
        self.assertTrue(classify_subtitle("Bass for Standard Key")["isInstrumentOutput"])

    def test_bb_high_for_alto(self):
        self.assertTrue(classify_subtitle("Bb High for Alto Voice Key")["isInstrumentOutput"])

    def test_standard_for_viola(self):
        self.assertTrue(classify_subtitle("Standard Key for Viola")["isInstrumentOutput"])

    def test_transposed_for_eb(self):
        self.assertTrue(classify_subtitle("Transposed for Eb instruments")["isInstrumentOutput"])

    def test_for_concert_key_instruments(self):
        self.assertTrue(classify_subtitle("for Concert Key instruments")["isInstrumentOutput"])

    def test_singer_not_instrument(self):
        # "Frank Sinatra Key" must NOT trip the "F ... for" instrument matcher.
        self.assertFalse(classify_subtitle("Frank Sinatra Key")["isInstrumentOutput"])

    def test_typoed_high_still_instrument(self):
        # "Bb Hgh for Alto Voice Key" (source typo) must still read as an
        # instrument output, not a song preset.
        r = classify_subtitle("Bb Hgh for Alto Voice Key")
        self.assertTrue(r["isInstrumentOutput"])
        self.assertEqual(r["singers"], [])


class TestClassifyFreeFormDescriptors(unittest.TestCase):
    def test_waltz_is_note_not_singer(self):
        r = classify_subtitle("Waltz")
        self.assertEqual(r["singers"], [])
        self.assertEqual(r["notes"], "Waltz")

    def test_bass_transcription_is_note(self):
        r = classify_subtitle("Bass Transcription")
        # "Bass" with no "for" and no "Key" -> free-form note, not a singer.
        self.assertEqual(r["singers"], [])
        self.assertEqual(r["notes"], "Bass Transcription")

    def test_quintuple_meter_is_note(self):
        self.assertEqual(classify_subtitle("Quintuple Meter")["notes"], "Quintuple Meter")


class TestExtractOptions(unittest.TestCase):
    # Eric (#140, 2026-05-30): a preset carries every user-settable option the
    # wrapper sets, so it is a full render recipe — not just a key.
    def test_none_present(self):
        self.assertEqual(extract_options('whatKey = a\nwhatClef = "treble"\n'), {})

    def test_alternate_chords(self):
        self.assertEqual(extract_options('alternateChords = "billevans"\n'),
                         {"alternateChords": "billevans"})

    def test_lyrics_language(self):
        self.assertEqual(extract_options('lyricsLanguage = "french"\n'),
                         {"lyricsLanguage": "french"})

    def test_singer_gender(self):
        self.assertEqual(extract_options('singerGender = "female"\n'),
                         {"singerGender": "female"})

    def test_hide_lyrics_bool(self):
        self.assertEqual(extract_options("hideLyrics = ##t\n"), {"hideLyrics": True})

    def test_combined(self):
        content = (
            'alternateChords = "simple"\n'
            'lyricsLanguage = "portuguese"\n'
            'singerGender = "male"\n'
            "hideLyrics = ##t\n"
        )
        self.assertEqual(
            extract_options(content),
            {
                "alternateChords": "simple",
                "lyricsLanguage": "portuguese",
                "singerGender": "male",
                "hideLyrics": True,
            },
        )

    def test_print_note_names_excluded(self):
        # per-user setting — never an option on a song preset.
        self.assertEqual(extract_options("printNoteNames = ##t\n"), {})


class TestWrapperTempoOverride(unittest.TestCase):
    """#140 Part B. Absence and emptiness are DIFFERENT: an absent variable
    keeps the Core's value, an empty/zero one clears it (tempo.ily's
    `(not (string= indication ""))` / `(not (eqv? bpm 0))` guards)."""

    def test_absent(self):
        self.assertEqual(wrapper_tempo_override("subtitle = \"Standard Key\"\n"), {})

    def test_both(self):
        self.assertEqual(
            wrapper_tempo_override(
                'tempoIndication = "Slow Ballad [Bill Evans 1960]"\ntempoBPM = 57\n'
            ),
            {"tempoIndication": "Slow Ballad [Bill Evans 1960]", "tempoBPM": 57},
        )

    def test_indication_only(self):
        self.assertEqual(
            wrapper_tempo_override('tempoIndication = "Rubato"\n'),
            {"tempoIndication": "Rubato"},
        )

    def test_bpm_only(self):
        self.assertEqual(wrapper_tempo_override("tempoBPM = 72\n"), {"tempoBPM": 72})

    def test_empty_indication_is_present_not_absent(self):
        # "" = render no text. Must survive as a key, or the clear is lost.
        out = wrapper_tempo_override('tempoIndication = ""\n')
        self.assertIn("tempoIndication", out)
        self.assertEqual(out["tempoIndication"], "")

    def test_zero_bpm_is_present_not_absent(self):
        out = wrapper_tempo_override("tempoBPM = 0\n")
        self.assertIn("tempoBPM", out)
        self.assertEqual(out["tempoBPM"], 0)

    def test_indentation_and_surrounding_lines(self):
        content = (
            '%% -*- Mode: LilyPond -*-\n'
            'subtitle = "Ella Fitzgerald Key"\n'
            '  tempoIndication  =  "Ballad [Ella Fitzgerald 1956]"\n'
            '  tempoBPM  =  72\n'
            '\\include "../Core/Spring Is Here - Ly Core - Ab.ly"\n'
        )
        self.assertEqual(
            wrapper_tempo_override(content),
            {"tempoIndication": "Ballad [Ella Fitzgerald 1956]", "tempoBPM": 72},
        )

    def test_commented_out_definition_ignored(self):
        # A LilyPond comment is `%`; the anchored regex only matches a real
        # assignment at the start of a line.
        self.assertEqual(wrapper_tempo_override('% tempoBPM = 99\n'), {})


class TestParseWrapperContent(unittest.TestCase):
    STANDARD = (
        '%% -*- Mode: LilyPond -*-\n'
        '\\version "2.26.0"\n'
        '\\include "english.ly"\n'
        'subtitle = "Standard Key"\n'
        'whatKey = bf,\n'
        'whatClef = "treble"\n'
        '\\include "../Core/A Child Is Born - Ly Core - Db.ly"\n'
    )
    WITH_TEMPO = (
        'subtitle = "Standard Key"\n'
        'whatKey = a\n'
        'whatClef = "treble"\n'
        'tempoIndication = "Medium [Bill Holman - Mel Lewis Quintet 1958]"\n'
        'tempoBPM = 112\n'
        '\\include "../Core/502 Blues - Ly Core - Am.ly"\n'
    )

    WITH_OPTIONS = (
        'subtitle = "Ella Fitzgerald Key"\n'
        'whatKey = ef\n'
        'whatClef = "treble"\n'
        'alternateChords = "billevans"\n'
        'lyricsLanguage = "english"\n'
        'singerGender = "female"\n'
        'hideLyrics = ##t\n'
        '\\include "../Core/X - Ly Core - C.ly"\n'
    )

    def test_standard_fields(self):
        r = parse_wrapper_content(self.STANDARD)
        self.assertTrue(r["isStandard"])
        self.assertEqual(r["clef"], "treble")
        self.assertEqual(r["octave"], -1)
        self.assertEqual(r["coreFile"], "A Child Is Born - Ly Core - Db.ly")
        self.assertEqual(r["options"], {})
        self.assertIsNone(r["tempoIndication"])
        self.assertIsNone(r["tempoBPM"])

    def test_options_captured(self):
        r = parse_wrapper_content(self.WITH_OPTIONS)
        self.assertEqual(r["singers"], ["Ella Fitzgerald"])
        self.assertEqual(r["options"], {
            "alternateChords": "billevans",
            "lyricsLanguage": "english",
            "singerGender": "female",
            "hideLyrics": True,
        })

    def test_print_note_names_not_a_song_field(self):
        # Eric (2026-05-28): printNoteNames is a per-user setting, not a song
        # preset field. It must not appear in the parsed preset.
        r = parse_wrapper_content(self.STANDARD + 'printNoteNames = ##t\n')
        self.assertNotIn("printNoteNames", r)

    def test_tempo_fields(self):
        r = parse_wrapper_content(self.WITH_TEMPO)
        self.assertEqual(r["tempoIndication"], "Medium [Bill Holman - Mel Lewis Quintet 1958]")
        self.assertEqual(r["tempoBPM"], 112)
        self.assertEqual(r["octave"], 0)
        self.assertEqual(r["coreFile"], "502 Blues - Ly Core - Am.ly")


class TestToCatalogPreset(unittest.TestCase):
    def _full(self, **over):
        base = {
            "subtitleRaw": "Ella Fitzgerald Key",
            "isInstrumentOutput": False,
            "isStandard": False,
            "isAlternate": False,
            "singers": ["Ella Fitzgerald"],
            "notes": None,
            "clef": "treble",
            "octave": 1,
            "options": {"alternateChords": "billevans"},
            "tempoIndication": None,
            "tempoBPM": None,
            "coreFile": "X - Ly Core - C.ly",
            "key": "ef",
            "wrapperFile": "X - Ly - Eb Ella Fitzgerald",
        }
        base.update(over)
        return base

    def test_canonical_subtitle_and_key(self):
        c = to_catalog_preset(self._full())
        self.assertEqual(c["subtitle"], "Ella Fitzgerald Key")
        self.assertEqual(c["key"], "ef")
        self.assertEqual(c["octave"], 1)
        self.assertEqual(c["clef"], "treble")
        self.assertEqual(c["singers"], ["Ella Fitzgerald"])
        self.assertEqual(c["options"], {"alternateChords": "billevans"})

    def test_options_default_empty_dict(self):
        c = to_catalog_preset(self._full(options=None))
        self.assertEqual(c["options"], {})

    def test_voice_type_not_emitted(self):
        c = to_catalog_preset(self._full())
        self.assertNotIn("voiceType", c)

    def test_build_time_fields_dropped(self):
        c = to_catalog_preset(self._full())
        self.assertNotIn("coreFile", c)
        self.assertNotIn("wrapperFile", c)
        self.assertNotIn("isInstrumentOutput", c)
        self.assertNotIn("subtitleRaw", c)
        self.assertNotIn("printNoteNames", c)

    def test_octave_relative_to_base(self):
        # #170: the app's octave control is relative to the default wrapper's
        # whatKey octave, so preset octaves are stored relative too.
        self.assertEqual(to_catalog_preset(self._full(octave=1), base_octave=1)["octave"], 0)
        self.assertEqual(to_catalog_preset(self._full(octave=0), base_octave=1)["octave"], -1)
        self.assertEqual(to_catalog_preset(self._full(octave=2), base_octave=0)["octave"], 2)
        self.assertEqual(to_catalog_preset(self._full(octave=None), base_octave=1)["octave"], -1)


if __name__ == "__main__":
    unittest.main()
