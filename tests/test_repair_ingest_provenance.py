"""Tests for tools/repair_ingest_provenance.py (Task 1, #304).

plan_repair is pure field-level patch logic: given a publishedSongs doc,
decide whether it carries the mistaken syncedFrom='chord-docx-ingest' stamp
and, if so, what to replace it with. No Firestore I/O here.

Lives in tests/, not in tools/, because ci.yml runs an explicit list of
backend test files -- a repair tool that writes prod Firestore gets its logic
covered on every run, unlike the tools/ spike suites which are CI-exempt by
convention. Mirrors test_repair_preferred_keys.py's sys.path pattern.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))

from repair_ingest_provenance import plan_repair  # noqa: E402


def test_locked_pilot_doc_gets_patch():
    doc = {"title": "Amie", "syncedFrom": "chord-docx-ingest",
           "pilotBatch": "country-book-pilot-2026-08-12"}
    patch = plan_repair(doc)
    assert patch == {"syncedFrom": None,          # DELETE_FIELD at apply time
                      "ingestSource": "chord-docx"}


def test_already_repaired_doc_is_noop():
    doc = {"title": "Amie", "ingestSource": "chord-docx",
           "pilotBatch": "country-book-pilot-2026-08-12"}
    assert plan_repair(doc) is None


def test_catalog_synced_doc_is_never_touched():
    # A real catalog row must never lose its lock.
    doc = {"title": "All of Me", "syncedFrom": "catalog.db"}
    assert plan_repair(doc) is None
