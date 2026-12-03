# One row per Core (Backend) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The hosted catalog shows one row per Core file. The three Cores hosted as two rows today ("Bernie's Tune" / "Bernie's Tune (Lyrics)", "Spring Is Here" / "Spring Is Here (Bill Evans)", "Well You Needn't" / "Well You Needn't (Lyrics)") become one row each, and the build can never make a second row from one Core again.

**Decision:** Nico, 2026-11-11: one row per Core file. The reason is the render-switch Delete hazard: both rows of a one-Core pair stand on one Drive file, so Delete on either trashes the file both rows show.

**Architecture:** One rule in the catalog build (`build_catalog.py`, `CoreTitleCollisions`): a Standard wrapper whose Core set already produced a row adds no row, whatever its file name, and the build prints a WARNING naming it. The row keeps the Core's header title, and every wrapper of the Core still reaches that row as a preset chip (`build_presets_by_core` indexes wrappers by Core, not by file name). The next catalog run drops three docs from Firestore `publishedSongs` through the existing sync. A read-only tool counts what in prod still points at the three dropped titles, so Nico sees the blast radius before the run. No frontend change.

**Tech Stack:** Python 3.10 + pytest (build, tool), sqlite3.

Platform: **Backend** only (the catalog build and a read-only tool). Nothing ships to the web; the frontend already copes with one row per chart id (item 3 below), and its second-row code is left for a follow-up (open question 2).

## Open questions for Nico (each with a recommendation)

1. **A future fifth wrapper name on an existing Core: collapse and warn, or fail the build?** Recommend **collapse and warn**. A failed build stops Eric's "Update MusicForge Catalog" run on a push he made for another chart, and the collapse loses nothing the preset chip does not give back. The WARNING line lands in his workflow log and in ours (CI builds the catalog too).
2. **The frontend code that exists only for second rows: delete now or later?** Recommend **later, in one small Web PR after the prod smoke passes.** Today it is inert with one row per chart id, and it still serves a device whose cached catalog has the old six rows until it refetches. List in "Dead code after the collapse" below.
3. **If the count tool finds title-only references or a book-bound setlist naming a dropped wrapper:** recommend deciding on the numbers. With zero, nothing to do. With a few title-only items, re-add them by hand (a handful of users). With a book-bound setlist, do Task 3.
4. **Setlist items that resolve but still carry a dropped title as their label** ("Spring Is Here (Bill Evans)" opening Spring Is Here): recommend **leave the label as written**. It says what the person picked; the setlist row shows `item.songTitle` (`frontend/src/components/SetlistViewer.tsx:1846`) and the viewer opens the surviving row.

## What the code and data say (the answers the plan rests on)

### 1. The second rows, wrapper by wrapper, and what a reader loses

Read from the main checkout's `lilypond-data/Wrappers/` and `/Users/nico/src/musicforge/catalog.db` (built 2026-11-09T19:15).

How a second row arises. `get_standard_wrappers` (`build_catalog.py:1006-1017`) keeps only `* Standard.ly` files. `order_wrappers_by_standard_rule` (`build_catalog.py:1020-1053`) groups them by the file-name prefix before ` - Ly - `. `CoreTitleCollisions.apply` (`build_catalog.py:452-519`) looks for an earlier row under the key `(work_title, filename_title)` (line 459), and the prefixes differ ("Spring Is Here" against "Spring Is Here Bill Evans"), so the same-Core `skip` of `classify_core_collision` (`build_catalog.py:414-421`) is never reached. `CatalogTitles.qualify` then takes the variant branch (`build_catalog.py:569-600`): the header title is already taken, so the second row gets the extra file-name words as a qualifier. The first row is not renamed (its suffix is empty, line 581).

Every wrapper of the pair already reaches both rows as presets: `build_presets_by_core(WRAPPERS_DIR)` (`build_catalog.py:1340`, `wrapper_presets.py:387-412`) groups every non-instrument wrapper by Core file, and both rows in catalog.db carry the identical preset list.

Neither row engraves its wrapper's options. The server writes its own wrapper from key, clef, octave and request params only (`app.py:1835-1880`, `generate_wrapper_content`), as does the device engine (`frontend/src/engine/lilypond/wrapperLogic.ts:48`); the catalog row has no options column. So today both rows of each pair engrave the same bytes (the 11-06 "known limit", `docs/superpowers/plans/2026-11-04-render-on-device.md` Gate B item d).

**Bernie's Tune.** Second row from 4 files: `Bernie's Tune Lyrics - Ly - Dm Standard.ly`, `... Dm Bass for Standard.ly`, `... Dm to Bm for Eb for Standard.ly`, `... Dm to Em for Bb for Standard.ly` (only the first is a row source; the others are instrument renders). Difference: the plain `Dm Standard` wrapper sets `hideLyrics = ##t`; the Lyrics one does not. Same subtitle "Standard Key", key, clef, tempo. **Lost: nothing a reader sees.** Hosted, both rows show lyrics unless toggled. Given back by the universal "Hide lyrics" toggle (`frontend/src/components/ChartOptionsModal.tsx:417`, `:564-570`), and by the two "Standard Key (Dm)" preset chips (one with hideLyrics, one without).

**Well You Needn't.** Second row from 5 files: `Well You Needn't Lyrics - Ly - F Standard.ly`, its three instrument renders, and `Well You Needn't Lyrics - Ly - C Alto Voice.ly`. Difference: the same hideLyrics-only difference as Bernie's Tune. The C Alto Voice wrapper ("Judy Niemack Key", lowtreble) exists only under the Lyrics name, but it is already a preset on the plain row (catalog.db shows it in both rows' presets). **Lost: nothing.** Same toggle and chips; the Judy Niemack Key chip stays.

**Spring Is Here (Bill Evans).** Second row from 5 files: `Spring Is Here Bill Evans - Ly - Ab Standard.ly`, three instrument renders, `Spring Is Here Bill Evans - Ly - Eb Alto Voice.ly`. The Ab Standard wrapper differs from the plain one in five ways: subtitle "Standard Key, Bill Evans Chords", `whatClef = "treble"`, `tempoIndication = "Slow Ballad [Bill Evans 1960]"`, `tempoBPM = 57`, `alternateChords = "billevans"`, `hideLyrics = ##t`. Catalog rows: plain row Ballad / Ahmad Jamal 1955 / 70 BPM; Bill Evans row Slow Ballad / Bill Evans 1960 / 57 BPM (the wrapper tempo override, `build_catalog.py:983-987`). **What a reader loses:**
   - the row itself, under its own name in /browse, search and setlists;
   - the row-level tempo default of 57 BPM, which seeds the metronome and the Chart Options tempo row (`ChartOptionsModal.tsx:219`). The plain row seeds 70.
   - Not lost: the Bill Evans chords. They were never engraved by the row (see above). They come from the preset chip "Standard Key, Bill Evans Chords" on the surviving row (options `alternateChords: billevans, hideLyrics: true`; `presetsLogic.ts:94-125` applies both), or from the alternateChords choice in Chart Options (`available_options` `{"choices": {"alternateChords": ["hlrb", "billevans"]}}` on both rows). The Ella Fitzgerald Key variants with and without Bill Evans chords stay chips too.
   - Not given back: a chip does not set tempo (`applyPreset` ignores `tempoBPM`, `presetsLogic.ts:94-125`; `handlePresetClick`, `ChartOptionsModal.tsx:326-345`), so 57 BPM is a manual tempo-row change. The engraved tempo marking "Slow Ballad [Bill Evans 1960]" is not reachable from the app on either row today, because no tempo text param exists (`app.py:1582`).

Eric's own books list the dropped wrappers by file: `TeX/Standards Book.book:202-203` (Bernie's Tune Lyrics), `:1942-1943` (Spring Is Here Bill Evans), `:2260-2261` (Well You Needn't Lyrics), `TeX/Spring Songs.book:15-16`, `TeX/Alto Voice Book.book:2733-2734`. His PDF books are unaffected (they read wrappers, not our catalog); our book projection is item 3's last bullet.

### 2. Which title survives, and the rule

**Rule (in the build):** one row per resolved Core set (`CoreTitleCollisions.record`'s `core_identity`, `build_catalog.py:441-444`). The first Standard wrapper the build meets for a Core set builds the row, and the row's title is the Core's header title (`extract_song_info`, `build_catalog.py:951-954`). Every later Standard wrapper on the same Core set adds no row. A different file name prints a WARNING; the same file name (another key of one prefix, as today) stays silent. "First" is the existing build order: prefix groups in sorted file-name order, Standard Key first within a group (`build_catalog.py:1020-1053`). Survivors: **Bernie's Tune, Spring Is Here, Well You Needn't**, unqualified, because no other Core claims those header titles. Their defaults (key, tempo, range) come from the plain wrappers, which sort first (`" - Ly"` sorts before `" L"` and `" B"`).

The bundle already titles each of these Cores with the plain title (`tools/build_eric_bundle.py:184-190`, "the first built keeps it"), so Drive files imported from bundle-2 onward carry the survivor's title already. The rule makes the catalog agree with the bundle.

Distinct Cores are untouched. Stumbling and We Three Kings are two Cores each with distinct stamps and stay two rows (render-on-device plan, Gate B item a). Two Cores sharing a header title still get key or file-name qualifiers (`test_variant_collision_carries_shared_work_title`, `test_arrangement_order_and_metadata` in `test_catalog.py`).

**A future fourth case:** collapse and warn (open question 1).

### 3. What points at a dropped title, and where it lands

The two rows of each pair share one `song_id` (the Core's stamp) and one `chart_id` (catalog.db: `neonscribe/bernie-s-tune`, `neonscribe/spring-is-here`, `neonscribe/well-you-needn-t`). Resolution is id-first, so nearly everything lands on the survivor.

- **Setlist items** (`frontend/src/utils/chartHolding.ts:106-160` `findShelfEntry`, via `catalogResolve.ts`):
  - with `chartId`: matched by chart id. One row now has that id, so the title tiebreaks miss and `pool[0]` (line 128-132) is the survivor. **Opens the survivor.** This covers every item written since stage 1 (`frontend/src/utils/chartRowPointer.ts:13-24` writes `chart_id`), including items written on the switch with `songID: drv:<file>#<title>`: the suffixed branch (lines 121-126) finds no row of that title and falls through to the survivor.
  - with a catalog `songID` and no `chartId`: `findRowForOpenSong` by id (lines 80-90, 134-137). **Opens the survivor.**
  - with `songID: drv:<file>` and no `chartId`: the file's own row (lines 139-155). **Opens the survivor** for the person who holds that file; for anyone else, not held, as today.
  - title only (no ids): exact title only (line 157-158). **Shows as a missing chart** (`SetlistViewer.tsx:982`). The count tool says whether any exist.
  - The row label keeps the stored title (`SetlistViewer.tsx:1846`); the server is asked for the resolved row's title (`SetlistViewer.tsx:774`, `:1114`), so a resolved item never sends a dropped title.
- **History** (device-local, `localStorage` per uid, `frontend/src/hooks/historyStorageLogic.ts:23-25`; not countable from Firestore): entries carry `songID` since #88 (`frontend/src/types/history.ts:13`), so they resolve to the survivor and are labelled with its title (`frontend/src/components/HistoryView.tsx:74`, `:86`). Pre-#88 title-only entries vanish from the list (`frontend/src/hooks/historyLogic.ts:38-44` filters unresolvable entries), not an error.
- **Groove Sync:** the follower resolves the leader's song by chart id first (#683, `frontend/src/components/GrooveSyncFollower.tsx:177-199`); the wire carries `chartId` (`frontend/src/utils/grooveSyncHelpers.ts:120-131`). A leader on a stale tab still showing a dropped title reaches the follower's survivor. Sessions are ephemeral; nothing to migrate.
- **Drive-held copies:** the bundle writes one Drive file per Core with the survivor's title (item 2). On the switch, `mergeCatalog` (`frontend/src/storage/catalogMergeLogic.ts:135-187`) now finds one hosted twin per chart id, so the Drive-backed second row (`drv:<file>#<title>`, lines 172-184) is no longer built. Delete then trashes the file of the one row that shows it (`frontend/src/utils/viewerDeleteLogic.ts:32-38`). That is the point of the change.
- **Device mirror:** keyed by Drive file id (`frontend/src/storage/scoreMirrorLogic.ts:50-52`), never by title, so nothing moves. Mirrored PDFs rendered under the dropped title are no longer requested and age out under the PDF cap (`MIRROR_PDF_MAX_ENTRIES`, `scoreMirror.ts:6`).
- **"Updated Charts" snapshot:** keyed by title with `core_modified` (`frontend/src/hooks/whatsNewLogic.ts:12-23`). The diff walks the current catalog only (`:37-48`), so a vanished title is ignored, and the survivors' `core_modified` does not change. No dialog opens for this.
- **Notes and per-song prefs:** songID-first (`frontend/src/services/songAnnotationsLogic.ts:18-20`), and the pair shares a songID, so both rows already shared one note. Unaffected.
- **Server lookups by title** (`app.py:2069-2105` `_load_song_metadata`): a dropped title misses the Firestore lookup (`app.py:4468-4478`) and `db.resolve_title` (`db.py:115-155`): no exact row, not in `TITLE_RENAME_MAP`, no `filename_title` row ("Spring Is Here Bill Evans" leaves with the row), no `LIKE 'X (%'` row. Only a caller that sends a dropped title reaches this: a title-only setlist item, or our book projection (below). A browser still holding the old cached catalog that asks the server for a dropped title after the run gets a 404 "Song not found" until its catalog refetches (the app refetches within seconds of a `publishedSongs` change); only a viewer already open on a dropped row is exposed.
- **Book projection** (`tools/book_to_setlist.py`, run by hand): an entry for `Spring Is Here Bill Evans - Ly - Ab Standard.ly` takes the title "Spring Is Here Bill Evans" (`title_from_wrapper_base`, `:63-65`) and resolves it with `db.canonical_title` (`:184-196`). Today that hits the second row's `filename_title`; after the change it resolves to nothing, and `--project` writes a title-only item that shows as missing. Only matters if a prod setlist is bound (`sourceBook`) to a book listing one of these wrappers; the count tool reports that. Fix if needed: Task 3.

**Alias:** none needed for the id-carrying references, which are all but title-only ones. The smallest alias, if title-only references turn up, is not a title map: those items need ids, so re-adding them by hand is smaller than any code (open question 3). For book projection the fix resolves a wrapper by its Core (Task 3), a rule rather than a list.

### 4. Counting prod references before the change ships

`tools/count_dropped_title_refs.py` (Task 2): read-only by construction (it holds no write call), Application Default Credentials, `--project` required, the pattern of `tools/sync_catalog.py` on `origin/backend/retire-fly-lane-1` (`get_client`, emulator via `FIRESTORE_EMULATOR_HOST`). It reads the `setlists` collection and prints, per dropped title, how many items point at it, split by pointer shape (chart id, catalog songID, Drive songID, title only), and lists each item with its setlist, owner and `sourceBook`. History is device-local and Groove Sync sessions are ephemeral, so neither is counted. The tool as committed differs from the code block shown in Task 2: it also reads `publishedSongs` ids (public-audience docs only, as the app's shelf does), flags `stale id`, names its target, prints what it scanned and refuses an empty scan (see commit e3096376 and the review-fix commit after it).

### 5. Dead code after the collapse (Web; left for a follow-up, open question 2)

With one hosted row per chart id, these never run on a fresh catalog:
- `frontend/src/storage/catalogMergeLogic.ts:154-184`: the `firstCopy` map and the `renditionRows` loop, the `driveRenditionSongId` import (line 6), and the docstring sentence at lines 127-129.
- `frontend/src/types/chartRef.ts:38-53`: `driveRenditionSongId`, `isDriveRenditionSongId`. Keep `driveFileIdOf`'s `#` parsing (lines 22-31): stored setlist items may hold suffixed ids.
- `frontend/src/services/renderChartLogic.ts:42` (the rendition branch of `baseOctaveFor`), its `entry` parameter and the docstring at lines 31-34.
- `frontend/src/utils/chartHolding.ts`: the title tiebreak in `findRowForOpenSong` (line 89) and the suffix and hosted-sibling branches in `findShelfEntry` (lines 116-126, 146-152). These read stored refs, so they stay correct; they are simplifiable, not dead.
- Tests pinning second rows: `chartRef.test.ts:16-24`, `chartHolding.test.ts:179`, `:231`, `catalogMergeLogic.test.ts:196-266`, `grooveSyncHelpers.test.ts:457`, `renderChart.test.ts:669`.
- The deferred item "carry the row suffix on the drive ref" (CLAUDE.md, from #905) becomes moot.
- `viewerDeleteLogic.ts` has nothing second-row-specific; nothing to delete there.

### 6. For Eric (three sentences, one ask)

================

From now on one Core file makes one row in MusicForge, titled with the Core's header title; any other wrapper of that Core (lyrics on, other chords, another tempo) shows on that row as a preset chip named by its subtitle, such as "Standard Key, Bill Evans Chords", whatever its file name. So Bernie's Tune Lyrics, Spring Is Here Bill Evans and Well You Needn't Lyrics become chips on Bernie's Tune, Spring Is Here and Well You Needn't, and nothing in your repo needs to change. If you ever want a variant to be its own row, give it its own Core file with its own header title: is that rule OK with you?

================

---

## Global Constraints

- `ROOT` below is the absolute path of the worktree you were given. Work only there. Bash: absolute paths only, never `cd` (the shell starts in `ROOT`, which the subprocess tests in `test_catalog.py` rely on: they run `python3 build_catalog.py` by relative path); use `git -C ROOT`; one literal command per call; never read a `.env` file or key material.
- `ROOT/lilypond-data` is Eric's repo as a submodule and is empty in a fresh worktree. The corpus tests need it: run `git -C ROOT submodule update --init lilypond-data` once (a checkout at the pinned commit). Never edit, commit or stage anything inside it; discard any change found there (`git -C ROOT/lilypond-data checkout -- .`).
- **No task calls Firestore, S3, Fly or GitHub.** The count tool is tested on plain dicts only; Nico runs it on prod. Do not run `build_catalog.py` with `--chart-ids` or `--write-chart-ids`.
- Python: `/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 -m pytest` with `--rootdir ROOT`, named files only (bare `pytest` hits known unrelated failures: `test_catalog_regression`, `test_chart_parser.py::TestMeasureNumbers`, `tools/test_arial_metrics.py`).
- No frontend file changes. No reader-facing string changes.
- Commit messages: `Backend: <sentence>`, ending with the single line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Do not push. Do not deploy. Do not dispatch subagents.

## Review Focus

Each line is pinned by a test in the task named.

1. **A distinct Core is never collapsed.** Two Cores with one header title (different stamps, different files) must still be two rows, qualified as today; the collapse keys on the resolved Core set, never on the title (Task 1, existing `test_variant_collision_carries_shared_work_title`, `test_arrangement_order_and_metadata`, `test_three_arrangements_and_repeated_wrappers` stay green unchanged).
2. **The collapsed row keeps every variant as a preset.** The dropped wrapper's options must be on the row's presets, or the change loses Bill Evans chords (Task 1, `test_one_core_row_keeps_the_dropped_wrappers_preset`).
3. **The survivor is the first wrapper in build order, and its title is the header title, not a file-name title.** Including the case where the variant's file name sorts first (`Tune (Lyrics)` before `Tune`): the row is still titled "Tune", unqualified (Task 1, `test_one_core_row_title_is_the_header_title_when_the_variant_sorts_first`).
4. **The collapse runs before the qualifier logic.** A collapsed wrapper must not rename the first row or register a generated title (Task 1, `test_one_core_under_two_wrapper_names_is_one_row` asserts `title_qualifier IS NULL`).
5. **The tool can only read.** No `set`, `update`, `delete`, `batch` or `transaction` in the file (Task 2, `test_tool_source_holds_no_write_call`).

---

### Task 1: One row per Core in the catalog build (Backend)

**Files:**
- Modify: `build_catalog.py` (`CoreTitleCollisions.__init__` 434-438, `apply` 452-519, `remember` 521-528; docstrings of `classify_core_collision` 414-415, `CoreTitleCollisions` 424-432, `CatalogTitles` 531-544, `qualify` 551-557)
- Modify: `test_catalog.py` (new tests after `test_three_arrangements_and_repeated_wrappers`, about line 1781; the `corpus_source_groups` fixture 1667-1698; `test_corpus_retains_one_row_per_source_group` 1701-1708; `test_corpus_qualifiers_require_distinct_siblings` 1711-1734)
- Modify: `tools/build_eric_bundle.py:184-185` (comment only) and `tools/test_build_eric_bundle.py:646-648` (docstring only)

**Interfaces:**
- Consumes: nothing new.
- Produces: `CoreTitleCollisions.by_core: dict[tuple[str, ...], dict]` (resolved Core set → the record of the row built from it). `apply` returns True for a wrapper on an already-built Core set (the caller drops it, as for today's `skip`). Stdout line, exact prefix: `  WARNING: one row per Core: `.

- [ ] **Step 0: Baseline.** Init the submodule (Global Constraints), then build the current catalog for a later diff:

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 build_catalog.py --skip-ranges --custom-dir custom-charts --output /private/tmp/claude-501/one-row-baseline.db
```

Expected: exit 0, "Catalog built". Do not commit the db.

- [ ] **Step 1: Write the failing tests** in `ROOT/test_catalog.py`, after `test_three_arrangements_and_repeated_wrappers`:

```python
# =============================================================================
# One row per Core (Nico, 2026-11-11)
# =============================================================================

def _one_core_two_names(tmp_path, variant='Tune Lyrics'):
    """One Core, two Standard wrapper names: the plain one and a variant
    that sets Bill-Evans-style options and its own tempo."""
    core_dir, wrappers = tmp_path / 'Core', tmp_path / 'Wrappers'
    core_dir.mkdir()
    wrappers.mkdir()
    (core_dir / 'Tune - Ly Core - C.ly').write_text(
        'headerTitle = "Tune"\nheaderComposer = "Writer"\nsongID = "id-tune"\n'
        '\\tempoFour "Ballad" 70\n')
    (wrappers / 'Tune - Ly - C Standard.ly').write_text(
        'subtitle = "Standard Key"\nwhatKey = c\nhideLyrics = ##t\n'
        '\\include "../Core/Tune - Ly Core - C.ly"\n')
    (wrappers / f'{variant} - Ly - C Standard.ly').write_text(
        'subtitle = "Standard Key, Bill Evans Chords"\nwhatKey = c\n'
        'tempoIndication = "Slow Ballad [Bill Evans 1960]"\ntempoBPM = 57\n'
        'alternateChords = "billevans"\nhideLyrics = ##t\n'
        '\\include "../Core/Tune - Ly Core - C.ly"\n')
    return tmp_path


def _build_fixture(builder, fixture, monkeypatch, tmp_path):
    monkeypatch.setattr(builder, 'LILYPOND_DATA', fixture)
    monkeypatch.setattr(builder, 'WRAPPERS_DIR', fixture / 'Wrappers')
    monkeypatch.setattr(builder, 'get_standard_wrappers',
                        lambda directory=None: sorted((fixture / 'Wrappers').glob('*.ly')))
    output = tmp_path / 'out.db'
    monkeypatch.setattr('sys.argv', ['build_catalog.py', '--skip-ranges', '--output', str(output)])
    builder.main()
    conn = sqlite3.connect(output)
    conn.row_factory = sqlite3.Row
    return conn


def test_one_core_under_two_wrapper_names_is_one_row(tmp_path, monkeypatch, capsys):
    import build_catalog as builder
    fixture = _one_core_two_names(tmp_path / 'src')
    with _build_fixture(builder, fixture, monkeypatch, tmp_path) as conn:
        rows = conn.execute('SELECT title, work_title, title_qualifier, filename_title, '
                            'tempo_bpm FROM songs').fetchall()
    assert [tuple(r) for r in rows] == [('Tune', 'Tune', None, 'Tune', 70)]
    out = capsys.readouterr().out
    assert '  WARNING: one row per Core: Tune Lyrics - Ly - C Standard.ly' in out
    assert "'Tune'" in out and 'Tune - Ly - C Standard.ly' in out


def test_one_core_row_keeps_the_dropped_wrappers_preset(tmp_path, monkeypatch):
    import build_catalog as builder
    fixture = _one_core_two_names(tmp_path / 'src')
    with _build_fixture(builder, fixture, monkeypatch, tmp_path) as conn:
        (presets,) = conn.execute('SELECT presets FROM songs').fetchone()
    by_subtitle = {p['subtitle']: p for p in json.loads(presets)}
    assert by_subtitle['Standard Key, Bill Evans Chords']['options'] == {
        'alternateChords': 'billevans', 'hideLyrics': True}
    assert by_subtitle['Standard Key, Bill Evans Chords']['tempoBPM'] == 57


def test_one_core_row_title_is_the_header_title_when_the_variant_sorts_first(tmp_path, monkeypatch):
    """'Tune (Lyrics) - Ly' sorts before 'Tune - Ly' ('(' < '-'), so the
    variant's wrapper builds the row and supplies its defaults; the title is
    still the Core's header title, unqualified."""
    import build_catalog as builder
    fixture = _one_core_two_names(tmp_path / 'src', variant='Tune (Lyrics)')
    with _build_fixture(builder, fixture, monkeypatch, tmp_path) as conn:
        rows = conn.execute('SELECT title, title_qualifier, filename_title, tempo_bpm FROM songs').fetchall()
    assert [tuple(r) for r in rows] == [('Tune', None, 'Tune (Lyrics)', 57)]


def test_same_wrapper_name_on_one_core_stays_silent(tmp_path, monkeypatch, capsys):
    """Two keys of one prefix on one Core were already one row; no WARNING."""
    import build_catalog as builder
    fixture = _one_core_two_names(tmp_path / 'src')
    (fixture / 'Wrappers' / 'Tune Lyrics - Ly - C Standard.ly').unlink()
    (fixture / 'Wrappers' / 'Tune - Ly - D Standard.ly').write_text(
        'subtitle = "Alternate Key"\nwhatKey = d\n\\include "../Core/Tune - Ly Core - C.ly"\n')
    with _build_fixture(builder, fixture, monkeypatch, tmp_path) as conn:
        assert conn.execute('SELECT COUNT(*) FROM songs').fetchone()[0] == 1
    assert 'one row per Core' not in capsys.readouterr().out


def test_custom_wrapper_on_a_standard_cores_twin_file_is_not_collapsed(tmp_path):
    """Core identity is the resolved path: a custom Core with the same file
    name as a standard one is a different Core (CoreTitleCollisions docstring)."""
    import build_catalog as builder
    collisions = builder.CoreTitleCollisions()
    song = {'core_files': ['Tune - Ly Core - C.ly']}
    a = collisions.record(song, Path('a.ly'), tmp_path / 'standard' / 'Core')
    b = collisions.record(song, Path('b.ly'), tmp_path / 'custom' / 'Core')
    assert a['core_identity'] != b['core_identity']
```

- [ ] **Step 2: Run them and watch them fail**

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 -m pytest -q --rootdir ROOT test_catalog.py -k "one_core or same_wrapper_name or twin_file"
```

Expected: the first three fail (two rows: "Tune" and "Tune (Lyrics)"; in the third test the qualifier pass gives the variant-first pair its own titles); the last two pass already (they pin behaviour that must not change).

- [ ] **Step 3: Implement** in `ROOT/build_catalog.py`.

In `CoreTitleCollisions.__init__`, add:

```python
        self.by_core = {}  # resolved Core set -> record of the row built from it
```

In `CoreTitleCollisions.apply`, directly after `current = self.record(song, wrapper, core_dir)` (line 460) and before the `generated_titles` check:

```python
        # One row per Core (Nico, 2026-11-11): a wrapper of a Core set some
        # row is already built from adds no row, whatever its file name. Its
        # options still reach that row as a preset (build_presets_by_core
        # indexes every wrapper by Core). A new file name is worth a line in
        # the build log; another key under the same name is not.
        built = self.by_core.get(current['core_identity']) if current['core_identity'] else None
        if built is not None:
            if built['song']['filename_title'] != song['filename_title']:
                print(f"  WARNING: one row per Core: {wrapper.name} adds no row; its Core is "
                      f"already the row {built['song']['title']!r} from {Path(built['wrapper']).name}. "
                      "Its options stay a preset on that row.")
            return True
```

In `CoreTitleCollisions.remember`, after `self.rows[...] = record`:

```python
        self.by_core.setdefault(record['core_identity'], record)
```

Docstrings: `CatalogTitles` (531-544) gains one sentence: "A Core set makes one row: a later wrapper of it, under any file name, is dropped (CoreTitleCollisions.by_core), so a title qualifier only ever separates distinct Cores." `qualify` (554-555): "Dropped: a wrapper of a Core set already built (any file name), ...". `classify_core_collision` and the `skip` path in the group loop stay; with `by_core` checked first they only see distinct Cores, and the comment at line 401-405 ("Only wrappers of the same Core can be deduplicated") is still true.

`tools/build_eric_bundle.py:184-185`: replace the comment with "The catalog build makes one row per Core (CoreTitleCollisions.by_core); setdefault keeps the first row's title if that ever changes." `tools/test_build_eric_bundle.py:646-648`: docstring becomes "Bernie's Tune's one Core under two wrapper names is one catalog row and one bundle chart, titled with the plain title." Its assertion does not change.

- [ ] **Step 4: Update the corpus tests**, which encode the old rule ("authored filename variants remain separate", `test_catalog.py:1671-1672`, `:1729-1734`).

`corpus_source_groups` (1667-1698): the identity becomes the Core set, and the docstring says so: "One retained row per (source, Core set): key wrappers and wrapper-name variants of one Core collapse." Replace `groups.add((source, work_title, filename_title, cores))` with `groups.add((source, work_title, cores))` (drop `filename_title` from the tuple; keep computing it only if still used).

`test_corpus_retains_one_row_per_source_group` (1701-1708): count `(source, work, tuple(sorted(set(json.loads(cores)))))`, without `filename`.

`test_corpus_qualifiers_require_distinct_siblings` (1711-1734): replace the `if left_identity == right_identity:` block with

```python
            # One row per Core (2026-11-11): two rows never share a source and Core set.
            assert left_identity != right_identity, (work, left, right)
```

Add, after it:

```python
def test_corpus_has_one_row_per_core(corpus_catalog):
    from collections import Counter
    cores = Counter((source, tuple(sorted(set(json.loads(c)))))
                    for source, c in corpus_catalog.execute('SELECT source, core_files FROM songs'))
    assert [k for k, n in cores.items() if n > 1] == []
```

- [ ] **Step 5: Run the build tests and the bundle test**

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 -m pytest -q --rootdir ROOT test_catalog.py test_build_catalog_chart_ids.py test_wrapper_presets.py tools/test_build_eric_bundle.py
```

Expected: all pass (the corpus tests need the submodule from Step 0).

- [ ] **Step 6: Diff the real corpus against the baseline**

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 build_catalog.py --skip-ranges --custom-dir custom-charts --output /private/tmp/claude-501/one-row-after.db
```

Expected stdout: exactly three lines starting `  WARNING: one row per Core:`, naming `Bernie's Tune Lyrics - Ly - Dm Standard.ly`, `Spring Is Here Bill Evans - Ly - Ab Standard.ly`, `Well You Needn't Lyrics - Ly - F Standard.ly`; song count three lower than the baseline. Then:

```
sqlite3 /private/tmp/claude-501/one-row-after.db "ATTACH '/private/tmp/claude-501/one-row-baseline.db' AS b; SELECT title FROM b.songs EXCEPT SELECT title FROM songs; SELECT '--'; SELECT title FROM songs EXCEPT SELECT title FROM b.songs;"
```

Expected: the three dropped titles above the `--`, nothing below it. Then confirm the survivor still offers the Bill Evans chip:

```
sqlite3 /private/tmp/claude-501/one-row-after.db "SELECT title, tempo_bpm, presets LIKE '%Bill Evans Chords%' FROM songs WHERE work_title IN ('Spring Is Here', 'Bernie''s Tune', 'Well You Needn''t')"
```

Expected: three rows, `Spring Is Here|70|1`, `Bernie's Tune|210|0`, `Well You Needn't|188|0`.

- [ ] **Step 7: Commit**

```
git -C ROOT add build_catalog.py test_catalog.py tools/build_eric_bundle.py tools/test_build_eric_bundle.py
git -C ROOT commit -m "Backend: the catalog build makes one row per Core file; a second wrapper name on a Core becomes a preset with a build warning"
```

(With the attribution line; check `git -C ROOT status` shows nothing under `lilypond-data`.)

---

### Task 2: The read-only count of prod references (Backend tool)

The tool as committed differs from the code block shown below: it also reads `publishedSongs` ids, flags `stale id`, names its target, prints what it scanned and refuses an empty scan (see commit e3096376 and the review-fix commit after it).

**Files:**
- Create: `tools/count_dropped_title_refs.py`
- Create: `tools/test_count_dropped_title_refs.py`
- Modify: `.github/workflows/ci.yml:333` (add `tools/test_count_dropped_title_refs.py` after `tools/test_parity_compare.py` in the backend unit test list)

**Interfaces:**
- Consumes: Firestore `setlists` docs (`items[]` with `songTitle`, optional `songID`, `chartId`, `isSetBreak`; doc fields `name`, `ownerId`, `sourceBook`).
- Produces: `pointer_shape(item) -> 'chart' | 'catalog' | 'drive' | 'title'`; `count_refs(setlists, titles) -> dict` with `by_title: {title: Counter(shape)}` and `items: list[dict(setlist_id, name, owner, source_book, index, title, shape)]`; `main(argv)` prints and exits 0. `DEFAULT_TITLES` = the three dropped titles.

- [ ] **Step 1: Write the failing test** at `ROOT/tools/test_count_dropped_title_refs.py`

```python
"""tools/count_dropped_title_refs.py on plain dicts. No Firestore call."""
import re
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))  # the pattern of tools/test_build_eric_bundle.py; tools/ has no __init__.py

from count_dropped_title_refs import DEFAULT_TITLES, count_refs, parse_args, pointer_shape  # noqa: E402

BE = 'Spring Is Here (Bill Evans)'


def test_default_titles_are_the_three_dropped_rows():
    assert DEFAULT_TITLES == ("Bernie's Tune (Lyrics)", 'Spring Is Here (Bill Evans)', "Well You Needn't (Lyrics)")


@pytest.mark.parametrize('item, shape', [
    ({'songTitle': BE, 'songID': 'drv:f1#' + BE, 'chartId': 'neonscribe/spring-is-here'}, 'chart'),
    ({'songTitle': BE, 'songID': '2026-06-01T22:16:51.588539Z'}, 'catalog'),
    ({'songTitle': BE, 'songID': 'drv:f1#' + BE}, 'drive'),
    ({'songTitle': BE, 'songID': 'drv:f1'}, 'drive'),
    ({'songTitle': BE}, 'title'),
    ({'songTitle': BE, 'songID': ''}, 'title'),
])
def test_pointer_shape(item, shape):
    assert pointer_shape(item) == shape


def test_counts_only_the_named_titles_and_skips_set_breaks():
    setlists = [('s1', {'name': 'Gig', 'ownerId': 'u1', 'items': [
        {'songTitle': BE},
        {'isSetBreak': True, 'songTitle': BE},
        {'songTitle': 'Spring Is Here', 'songID': 'x'},
        {'songTitle': "Well You Needn’t (Lyrics)", 'chartId': 'neonscribe/well-you-needn-t'},
    ]})]
    report = count_refs(setlists, DEFAULT_TITLES)
    assert report['by_title'][BE] == {'title': 1}
    # A curly apostrophe is the same title (#251 quote fold).
    assert report['by_title']["Well You Needn't (Lyrics)"] == {'chart': 1}
    assert [(i['setlist_id'], i['index'], i['shape']) for i in report['items']] == [('s1', 0, 'title'), ('s1', 3, 'chart')]


def test_report_carries_the_bound_book():
    setlists = [('s2', {'name': 'Standards', 'ownerId': 'u2', 'sourceBook': 'Standards Book',
                        'items': [{'songTitle': BE, 'songID': 'x'}]})]
    (item,) = count_refs(setlists, DEFAULT_TITLES)['items']
    assert item['source_book'] == 'Standards Book' and item['owner'] == 'u2'


def test_project_is_required():
    with pytest.raises(SystemExit):
        parse_args([])


def test_tool_source_holds_no_write_call():
    src = (Path(__file__).resolve().parent / 'count_dropped_title_refs.py').read_text()
    assert not re.search(r'\.(set|update|delete|batch|transaction|create|add)\(', src)
```

- [ ] **Step 2: Run it and watch it fail** (`ModuleNotFoundError`)

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 -m pytest -q --rootdir ROOT tools/test_count_dropped_title_refs.py
```

- [ ] **Step 3: Write the tool** at `ROOT/tools/count_dropped_title_refs.py`

```python
#!/usr/bin/env python3
"""
Count setlist items that point at catalog titles the one-row-per-Core build
drops (docs/superpowers/plans/2026-11-11-one-row-per-core.md). Read-only: it
streams the `setlists` collection and writes nothing, in any mode.

Per title it prints how many items point at it, by pointer shape:
  chart    the item has a chartId: opens the surviving row
  catalog  a hosted songID, no chartId: opens the surviving row
  drive    a drv: songID, no chartId: opens the surviving row for whoever holds the file
  title    title only: shows as a missing chart after the change
then one line per item (setlist id, name, owner uid, sourceBook, index).
History (device-local) and Groove Sync sessions (ephemeral) are not counted.

Auth: Application Default Credentials (no key file), or the Firestore
emulator when FIRESTORE_EMULATOR_HOST is set.

    python3 tools/count_dropped_title_refs.py --project jazz-picker
"""
import argparse
import os
import sys
from collections import Counter

DEFAULT_TITLES = ("Bernie's Tune (Lyrics)", 'Spring Is Here (Bill Evans)', "Well You Needn't (Lyrics)")

# Quote look-alikes the app folds to a straight apostrophe (#251; db.QUOTE_FOLD_MAP).
_QUOTES = dict.fromkeys(map(ord, '‘’‛`′ʼ´'), "'")


def _fold(title):
    return (title or '').translate(_QUOTES).strip()


def pointer_shape(item):
    if item.get('chartId'):
        return 'chart'
    song_id = item.get('songID') or ''
    if song_id.startswith('drv:'):
        return 'drive'
    return 'catalog' if song_id else 'title'


def count_refs(setlists, titles):
    wanted = {_fold(t): t for t in titles}
    by_title = {t: Counter() for t in titles}
    items = []
    for setlist_id, data in setlists:
        for index, item in enumerate(data.get('items') or []):
            if item.get('isSetBreak'):
                continue
            title = wanted.get(_fold(item.get('songTitle')))
            if title is None:
                continue
            shape = pointer_shape(item)
            by_title[title][shape] += 1
            items.append(dict(setlist_id=setlist_id, name=data.get('name'), owner=data.get('ownerId'),
                              source_book=data.get('sourceBook'), index=index, title=title, shape=shape))
    return {'by_title': by_title, 'items': items}


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', required=True, help='the Firebase project id (jazz-picker is prod)')
    ap.add_argument('--title', action='append', help='a dropped title (repeatable; default: the three)')
    return ap.parse_args(argv)


def get_client(project):
    if os.environ.get('FIRESTORE_EMULATOR_HOST'):
        from google.auth.credentials import AnonymousCredentials
        from google.cloud import firestore
        return firestore.Client(project=project, credentials=AnonymousCredentials())
    import firebase_admin
    from firebase_admin import firestore
    firebase_admin.initialize_app(options={'projectId': project})
    return firestore.client()


def main(argv=None):
    args = parse_args(argv)
    titles = tuple(args.title or DEFAULT_TITLES)
    client = get_client(args.project)
    setlists = ((snap.id, snap.to_dict() or {}) for snap in client.collection('setlists').stream())
    report = count_refs(setlists, titles)
    for title in titles:
        shapes = report['by_title'][title]
        parts = ', '.join(f'{s} {shapes[s]}' for s in ('chart', 'catalog', 'drive', 'title'))
        print(f'{title!r}: {sum(shapes.values())} item(s) ({parts})')
    for i in report['items']:
        book = f", book {i['source_book']!r}" if i['source_book'] else ''
        print(f"  setlists/{i['setlist_id']} {i['name']!r} owner {i['owner']}{book}: "
              f"item {i['index']} {i['title']!r} [{i['shape']}]")
    titled = sum(r['title'] for r in report['by_title'].values())
    print(f"\n{len(report['items'])} item(s) in all; {titled} title-only (these would show as missing)")
    return 0


if __name__ == '__main__':
    sys.exit(main())
```

The `.stream()` call is the one read; `test_tool_source_holds_no_write_call` guards the rest.

- [ ] **Step 4: Run the test and the CI list entry**

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 -m pytest -q --rootdir ROOT tools/test_count_dropped_title_refs.py
```

Expected: all pass. Add the file to `.github/workflows/ci.yml` after `tools/test_parity_compare.py` (line 333).

- [ ] **Step 5: Commit**

```
git -C ROOT add tools/count_dropped_title_refs.py tools/test_count_dropped_title_refs.py .github/workflows/ci.yml
git -C ROOT commit -m "Backend: a read-only tool that counts setlist items pointing at the three titles the one-row-per-Core build drops"
```

---

### Task 3 (only if Nico's count shows a book-bound setlist naming a dropped wrapper): book projection resolves a wrapper by its Core (Backend tool)

Skip this task unless the count tool prints a line with `book '...'` for one of the three titles.

**Files:**
- Modify: `tools/book_to_setlist.py` (`entry_to_song` 100-112, `editions_from_songs` 166-181, `catalog_identity_resolver` 184-196)
- Modify: `test_book_to_setlist.py`

**Interfaces:** `entry_to_song` adds `core_file` (the wrapper's first `\include "../Core/<file>"`, as `build_catalog.extract_song_info` reads it) when the wrapper exists. `resolve_identity(title, core_file=None)`: when `core_file` is set and exactly one catalog row has it as its first Core, return that row's `(title, song_id)`; else the current title path. `options` keep the wrapper's params, so "Spring Is Here Bill Evans" projects to "Spring Is Here" with `hideLyrics`, the Edition + Overlay shape.

Tests (`test_book_to_setlist.py`): `test_wrapper_of_a_collapsed_core_resolves_to_the_cores_row`, `test_core_lookup_falls_back_to_title_when_two_rows_share_a_core` (old catalogs), `test_missing_wrapper_keeps_the_title_path`. Commit: `Backend: book projection resolves a wrapper by its Core, so a collapsed wrapper name lands on its Core's row`.

---

## Not in this change

- The frontend's second-row code (section 5 above), for a follow-up Web PR (open question 2).
- Bernie's Tune and Well You Needn't show two "Standard Key" chips that differ only by hideLyrics (`presetChipLabel`, `frontend/src/components/presetsLogic.ts:12-21`). This is older than this change, and the collapse does not make it worse.
- Rewriting setlist labels that carry a dropped title (open question 4).
- An engraved tempo marking from the app (no tempo-text param, `app.py:1582`).

## Drift from the brief

1. "Lyrics on/off" runs the other way from what the names suggest. The **plain** Bernie's Tune and Well You Needn't Standard wrappers set `hideLyrics = ##t`; the "Lyrics" ones do not. The server applies neither, so hosted rows show lyrics either way.
2. The bundle already titles these Cores with the plain title (`tools/build_eric_bundle.py:184-190`), so "which title survives" was already settled on the Drive side.
3. The brief's `catalogMergeLogic.ts` 117-150 range: the second-row block is at 172-184 (`driveRenditionSongId` is called at 182).
4. Two existing corpus tests (`test_catalog.py:1667-1734`) assert the old rule ("authored filename variants remain separate"); Task 1 Step 4 rewrites them.
5. The Background's `--max-removed` cap (default 25) is on the unmerged branch `origin/backend/retire-fly-lane-1` (`tools/sync_catalog.py:60`). On main, `sync_catalog_to_firestore` (`app.py:4317-4447`) has no cap and deletes every synced doc whose title left catalog.db (`:4433-4439`). Either way three removals pass.

---

## For Nico

**Order.**
1. Run the count (step A) from the branch worktree, before merging. After the merge, any chart push by Eric runs the catalog workflow from main and removes the three docs.
2. Answer open question 3 on its numbers, then merge the implementation branch. Nothing deploys from the merge: no frontend file changes, and the backend only gets the new build rule when a catalog run builds from main. From the merge on, Eric's next chart push runs the catalog and removes the three docs.
3. Start the catalog run (step B).
4. Run the prod checks (steps C to E).
5. Send Eric the note (section 6 above).
6. Optionally, the follow-up Web PR (open question 2).

### A. The count (read-only, prod)

Needs Application Default Credentials for the jazz-picker project. If you have never set them on this laptop, run `gcloud auth application-default login` first.

================

📋 **COPY THE BELOW**:

```
/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 /Users/nico/src/musicforge-wt/onerow/tools/count_dropped_title_refs.py --project jazz-picker
```

================

The tool gives the same answer after the catalog run too, since it ignores the dropped rows' own docs.

The tool prints a first line `target: ...`, one summary line per title, a line per item, a line saying how many setlists and items it scanned, and a final line ending "would show as missing (T title-only, S stale id)". Pass: the first line says `target: live project jazz-picker`, the scanned line shows a nonzero setlist count, the final line says `0 would show as missing`, and no item line carries `book '...'`, so go on to B. A line starting `refused:` means it read nothing and is not a pass. Otherwise, paste the output to me before B. If it fails with a quota-project warning, run `gcloud auth application-default set-quota-project jazz-picker` and run it again.

### B. The catalog run

This runs Eric's "Update MusicForge Catalog" workflow (it builds from musicforge main, uploads catalog.db, runs `fly deploy`, and the startup sync removes the three docs). It deploys whatever backend is on main, so it carries any other merged backend change with it. You can skip this step and wait for Eric's next chart push instead.

1. Open https://github.com/neonscribe/lilypond-lead-sheets/actions/workflows/update-catalog.yml. If that 404s, open https://github.com/neonscribe/lilypond-lead-sheets/actions and pick "Update MusicForge Catalog".
2. Click "Run workflow" on main.

**Pass:** the run is green. Its "Post-deploy smoke test" step prints "No duplicate titles". The build step's log shows three lines starting `WARNING: one row per Core:`.
**Fail:** a red step. Paste me its log.

### C. The catalog has one row per pair

================

📋 **COPY THE BELOW**:

```
curl -s https://www.musicforge.org/api/v2/catalog | python3 -c "import sys,json; print(sorted(s['title'] for s in json.load(sys.stdin)['songs'] if s['title'].startswith(('Bernie','Spring Is Here','Well You'))))"
```

================

**Pass:** exactly `["Bernie's Tune", 'Spring Is Here', "Well You Needn't"]`.
**Fail:** any title ending "(Lyrics)" or "(Bill Evans)" still listed. A user-published public chart whose title starts with "Bernie", "Spring Is Here" or "Well You" would also appear in the list; that is not a fail if the three dropped titles are absent.

### D. Browse shows one Spring Is Here, with the render switch on

In Chrome on the Mac, signed in as Nico (the switch is on for this account):

1. Open https://www.musicforge.org/browse.
2. Type `Spring Is Here` in the search box.

**Pass:** one row, "Spring Is Here".
**Fail:** a second row "Spring Is Here (Bill Evans)". The catalog may still be cached; reload once and look again before calling it a fail.

### E. The Bill Evans chords are one tap away

Same browser and account:

1. Open https://www.musicforge.org/browse and open Spring Is Here.
2. Tap the key chip (its name is "Chart Options").
3. Under Presets, tap the chip that starts "Standard Key, Bill Evans Chords".

**Pass:** the chart redraws with different chord symbols and no lyrics.
**Fail:** no such chip, or the chart does not change.
