"""tools/infra/publish-bundle.yml: the hand-off copy of the bundle workflow in
neonscribe/lilypond-lead-sheets. Text checks only; the file never runs here."""
from pathlib import Path

WORKFLOW = Path(__file__).resolve().parent / 'infra' / 'publish-bundle.yml'
OLD_COPY = 'aws s3 cp "neonscribe-$TAG.musicforge.zip" "s3://musicforge-pdfs/bundles/$TAG.musicforge.zip" --content-type application/zip'
NEW_COPY = ('aws s3 cp "neonscribe-$TAG.musicforge.zip" "s3://musicforge-bundles/$TAG.musicforge.zip" '
            '--content-type application/zip --cache-control "public, max-age=31536000, immutable"')


def text():
    return WORKFLOW.read_text()


def test_both_copies_are_present_with_the_old_one_first():
    lines = [line.strip() for line in text().splitlines()]
    assert OLD_COPY in lines and NEW_COPY in lines
    assert lines.index(OLD_COPY) < lines.index(NEW_COPY)


def test_the_copies_come_after_the_release_is_published():
    body = text()
    # '$TAG' keeps the header comment's mentions (written with <tag>) out of the search.
    assert body.index('gh release create') < body.index('s3://musicforge-pdfs/bundles/$TAG') < body.index('s3://musicforge-bundles/$TAG')


def test_the_role_and_triggers_are_unchanged():
    body = text()
    assert 'role-to-assume: arn:aws:iam::218141621131:role/musicforge-catalog-updater' in body
    assert "      - 'Core/**'\n      - 'Include/**'\n      - 'Wrappers/**'\n" in body
    assert 'id-token: write' in body and 'contents: write' in body


def test_the_file_is_copyable_as_is():
    body = text()
    assert body.startswith('# Publish the MusicForge bundle as a GitHub release.\n')
    assert '\t' not in body and body.endswith('\n')
