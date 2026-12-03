"""Catalog-side half of #616 — toggle names come from Eric's options.json.

The bug: Eric added an `isMinor` toggle to lilypond-lead-sheets
`Wrappers/options.json`, the Chart Options dialog offered it immediately
(/api/v2/chart-options-registry reads that file live), and flipping it 400d
with "Unknown param: isMinor" because two hard-coded Python sets had never
heard of it — `app.NEW_BOOL_PARAMS` (the render allowlist) and
`build_catalog.KNOWN_PARAMS` (the filter deciding which toggles each song
advertises in `available_params`).

This file covers the build_catalog half. The app.py half lives in
test_chart_options_dispatch.py::TestRegistryDerivedToggles.

Deliberately not in test_catalog.py: CI runs that one as `python
test_catalog.py` before pip install, so it cannot use pytest fixtures, and its
pytest path rebuilds the whole 900-song catalog. These are pure and fast.
"""
import json
from pathlib import Path

import pytest

import build_catalog
from build_catalog import extract_available_params, load_registry_toggle_params

SUBMODULE_CORE = Path(__file__).parent.parent / 'lilypond-data' / 'Core'

# The one Core file testing `(defined? 'isMinor)` at Eric's 4cf1ff62, and the
# one song whose customizers.json entry carries "toggles": ["isMinor"].
ACCEPTANCE_CORE = "Round Midnight - Ly Core - Eb.ly"


def _write_options(tmp_path: Path, options) -> Path:
    (tmp_path / 'options.json').write_text(json.dumps(options), encoding='utf-8')
    return tmp_path


def _write_core(tmp_path: Path, content: str) -> Path:
    p = tmp_path / 'test_core.ly'
    p.write_text(content, encoding='utf-8')
    return p


def test_reads_toggle_names_from_options_json(tmp_path):
    """Only `type: "toggle"` entries. Choice values are validated per-song
    against the catalog, which is why the new chord sets in the same upstream
    push worked while the toggle did not."""
    _write_options(tmp_path, [
        {"name": "aFreshToggle", "category": "structure", "type": "toggle",
         "description": "Something Eric added this morning"},
        {"name": "alternateChords", "category": "chords", "type": "choice",
         "description": "Choose a different set of chords"},
    ])
    assert load_registry_toggle_params(tmp_path) == {"aFreshToggle"}


def test_missing_options_json_falls_back_to_the_hard_coded_list(tmp_path):
    """Fail soft: no options.json means the pre-#616 behaviour, not a crash."""
    assert load_registry_toggle_params(tmp_path / 'does-not-exist') == set()


def test_malformed_options_json_falls_back_to_the_hard_coded_list(tmp_path):
    (tmp_path / 'options.json').write_text('{ this is not json', encoding='utf-8')
    assert load_registry_toggle_params(tmp_path) == set()


def test_unexpected_shape_falls_back_to_the_hard_coded_list(tmp_path):
    (tmp_path / 'options.json').write_text('{"options": []}', encoding='utf-8')
    assert load_registry_toggle_params(tmp_path) == set()


def test_entries_without_a_name_are_skipped(tmp_path):
    _write_options(tmp_path, [
        {"type": "toggle", "description": "nameless"},
        "not even an object",
        {"name": "realToggle", "type": "toggle", "description": "fine"},
    ])
    assert load_registry_toggle_params(tmp_path) == {"realToggle"}


def test_extract_available_params_advertises_a_registry_derived_toggle(tmp_path, monkeypatch):
    """No hard-coded list carries this name — only options.json knows it."""
    monkeypatch.setattr(build_catalog, 'REGISTRY_TOGGLE_PARAMS', {'aFreshToggle'})
    core = _write_core(tmp_path, """
tonality = #(if (and (defined? 'aFreshToggle) aFreshToggle) "minor" "major")
""")
    assert 'aFreshToggle' in extract_available_params(core)


def test_extract_available_params_still_ignores_internal_variables(tmp_path, monkeypatch):
    """No widening: `(defined? 'x)` for something no registry declares stays out,
    so a song cannot start advertising LilyPond internals as chart options."""
    monkeypatch.setattr(build_catalog, 'REGISTRY_TOGGLE_PARAMS', {'aFreshToggle'})
    core = _write_core(tmp_path, "x = #(if (defined? 'whatKey) whatKey \"c\")\n")
    assert extract_available_params(core) == []


def test_the_legacy_names_survive_an_unreadable_registry(tmp_path, monkeypatch):
    """The hard-coded floor is still the floor."""
    monkeypatch.setattr(build_catalog, 'REGISTRY_TOGGLE_PARAMS', set())
    core = _write_core(tmp_path, "x = #(if (defined? 'noIntro) 1 2)\n")
    assert extract_available_params(core) == ['noIntro']


def test_round_midnight_advertises_is_minor():
    """#616 acceptance song. Skips when the lilypond-data pin predates Eric's
    4cf1ff62 — CI checks out the pin, production builds against his head."""
    core = SUBMODULE_CORE / ACCEPTANCE_CORE
    if 'isMinor' not in build_catalog.REGISTRY_TOGGLE_PARAMS or not core.exists():
        pytest.skip('lilypond-data pin predates isMinor in Wrappers/options.json')
    assert 'isMinor' in extract_available_params(core)
