"""Tests for the setlist item-title repair.

The load-bearing decision is `propose_title_fix`: proposing too eagerly renames
someone's setlist item to a different song, proposing too rarely leaves a
`(missing)` row on stage. Both directions are pinned here.

Prod-writing tool, so per CLAUDE.md this test lives in tests/ and is
listed in ci.yml's explicit backend file list.
"""
import importlib.util
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def mod():
    spec = importlib.util.spec_from_file_location(
        "repair_setlist_item_titles", REPO / "tools" / "repair_setlist_item_titles.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# The live case that motivated the tool, and its trap: the catalog holds BOTH
# the bare title and the parenthesised variant, so a fold that dropped the word
# "Lyrics" would make them ambiguous and repair nothing -- or worse, pick one.
CATALOG = {
    "Well You Needn't",
    "Well You Needn't (Lyrics)",
    "Autumn Leaves",
    "Basin Street Blues",
}


def test_repairs_the_live_parenthesis_miss(mod):
    assert mod.propose_title_fix("Well You Needn't Lyrics", CATALOG) == "Well You Needn't (Lyrics)"


def test_bare_title_is_not_dragged_into_the_variant(mod):
    """'Well You Needn't' resolves exactly and must be left alone -- it must
    NOT be 'corrected' to the (Lyrics) variant."""
    assert mod.propose_title_fix("Well You Needn't", CATALOG) is None


def test_exact_match_is_a_noop(mod):
    assert mod.propose_title_fix("Autumn Leaves", CATALOG) is None
    assert mod.propose_title_fix("Well You Needn't (Lyrics)", CATALOG) is None


def test_unknown_title_is_left_alone(mod):
    assert mod.propose_title_fix("Some Song We Never Had", CATALOG) is None


def test_ambiguity_refuses_rather_than_guessing(mod):
    """Two catalog titles folding to the same key must yield no proposal."""
    catalog = {"Caravan (Ellington)", "Caravan [Ellington]"}
    assert mod.propose_title_fix("Caravan Ellington", catalog) is None


def test_smart_apostrophe_folds(mod):
    assert mod.propose_title_fix("Well You Needn’t Lyrics", CATALOG) == "Well You Needn't (Lyrics)"


def test_empty_and_none_are_safe(mod):
    assert mod.propose_title_fix(None, CATALOG) is None
    assert mod.propose_title_fix("", CATALOG) is None


def test_plan_skips_set_breaks_and_reports_indices(mod):
    items = [
        {"songTitle": "Autumn Leaves"},
        {"isSetBreak": True, "songTitle": "Well You Needn't Lyrics"},
        {"songTitle": "Well You Needn't Lyrics"},
    ]
    assert mod.plan_setlist(items, CATALOG) == [
        (2, "Well You Needn't Lyrics", "Well You Needn't (Lyrics)")
    ]


def test_apply_fixes_both_title_carriers(mod):
    items = [{
        "songTitle": "Well You Needn't Lyrics",
        "rendition": {"title": "Well You Needn't Lyrics", "concertKey": "f"},
    }]
    out = mod.apply_plan(items, mod.plan_setlist(items, CATALOG))
    assert out[0]["songTitle"] == "Well You Needn't (Lyrics)"
    assert out[0]["rendition"]["title"] == "Well You Needn't (Lyrics)"
    assert out[0]["rendition"]["concertKey"] == "f", "unrelated rendition fields survive"


def test_apply_does_not_mutate_the_input(mod):
    items = [{"songTitle": "Well You Needn't Lyrics", "rendition": {"title": "Well You Needn't Lyrics"}}]
    mod.apply_plan(items, mod.plan_setlist(items, CATALOG))
    assert items[0]["songTitle"] == "Well You Needn't Lyrics"
    assert items[0]["rendition"]["title"] == "Well You Needn't Lyrics"


def test_apply_tolerates_a_missing_rendition(mod):
    items = [{"songTitle": "Well You Needn't Lyrics"}]
    out = mod.apply_plan(items, mod.plan_setlist(items, CATALOG))
    assert out[0]["songTitle"] == "Well You Needn't (Lyrics)"
    assert "rendition" not in out[0]


def test_empty_plan_leaves_everything_untouched(mod):
    items = [{"songTitle": "Autumn Leaves", "rendition": {"title": "Autumn Leaves"}}]
    assert mod.plan_setlist(items, CATALOG) == []
    assert mod.apply_plan(items, []) == items
