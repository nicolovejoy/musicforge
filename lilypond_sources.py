"""Where Eric's chart sources live at runtime — the one decision point.

`init_lilypond_sources()` in app.py downloads `lilypond-sources.tar.gz`
(Core/ + Include/, built by Eric's update-catalog.yml) from S3 and extracts it
over a directory; LilyPond then compiles with that same directory as its cwd,
writing wrappers and PDFs into its `Generated/` subdirectory.

In the Docker image that directory is `/app/lilypond-data`, which the image
creates from scratch (two Wrappers JSON files plus an empty `Generated/`), so
extracting into it is harmless. On a laptop the very same path is the
`lilypond-data` git submodule — Eric's repo, pinned by this one — so the sync
overwrites tracked Core/Include files, leaves the parent repo permanently
showing ` m lilypond-data`, and makes every local corpus scan read a tree that
is neither the pin nor Eric's head.

`resolve_sources_root()` is the single decision point that separates the two:

1. `$MUSICFORGE_SOURCES_DIR` wins outright, for anyone who wants to aim the
   sync somewhere specific.
2. Otherwise, if the pinned directory is a git checkout — it has a `.git`
   entry, a file holding `gitdir: ../.git/modules/lilypond-data` for a
   submodule — use the git-ignored scratch directory instead.
3. Otherwise behave exactly as before and use the pinned directory.

Production takes branch 3: Fly sets no `MUSICFORGE_SOURCES_DIR` (see
fly.toml's `[env]`) and the Dockerfile only ever `COPY`s
`lilypond-data/Wrappers/options.json`, `lilypond-data/Wrappers/choices.json`
and `mkdir -p /app/lilypond-data/Generated`, so `/app/lilypond-data/.git`
does not exist. The resolved path stays `Path('lilypond-data')`.

Two invariants the scratch directory has to keep:

* Core/ and Include/ must be siblings — Core files `\\include
  "../Include/<file>.ily"` and Include files include each other by bare name.
* The root must sit exactly one directory below the repo root, as
  `lilypond-data` does: wrappers for user-authored charts `\\include
  "../../custom-charts/Core/<file>"` from `<root>/Generated/`, and that `../..`
  has to land on the repo root. A deeper `$MUSICFORGE_SOURCES_DIR` would break
  songwriter previews.
"""

import shutil
from pathlib import Path

# Explicit override; unset in fly.toml, so production never takes this branch.
SOURCES_DIR_ENV = 'MUSICFORGE_SOURCES_DIR'

# The submodule path — and, in the Docker image, an ordinary directory.
PINNED_SOURCES_DIR = Path('lilypond-data')

# Git-ignored scratch root used when the pinned path is a working checkout.
# One path component: see the module docstring's second invariant.
LOCAL_SOURCES_DIR = Path('.lilypond-sources')

# Copied out of the pin on first use so an offline or S3-less local run still
# has something to compile. Core/ and Include/ are exactly what the S3 tarball
# carries, and exactly what a compile needs.
SEEDED_SUBDIRS = ('Core', 'Include')

# Freshness marker for the S3 tarball; moves with the sources root.
ETAG_MARKER_NAME = '.sources-etag'


def resolve_sources_root(env,
                         pinned_dir=PINNED_SOURCES_DIR,
                         scratch_dir=LOCAL_SOURCES_DIR,
                         pinned_is_git_checkout=False):
    """Return the directory the sync writes to and LilyPond compiles from.

    Pure: every input is an argument. `env` is a mapping (os.environ at the
    call site), `pinned_is_git_checkout` the one filesystem fact, supplied by
    `is_git_checkout()`.
    """
    override = (env.get(SOURCES_DIR_ENV) or '').strip()
    if override:
        return Path(override)
    if pinned_is_git_checkout:
        return Path(scratch_dir)
    return Path(pinned_dir)


def is_git_checkout(path):
    """True when `path` carries a `.git` entry — file (submodule) or directory."""
    return (Path(path) / '.git').exists()


def seed_sources_root(sources_root, pinned_dir=PINNED_SOURCES_DIR, subdirs=SEEDED_SUBDIRS):
    """Populate a fresh scratch root from the pinned checkout. Returns what it copied.

    Only subdirectories that are missing from `sources_root` are seeded, so an
    S3 sync that has already written newer Core/Include files is never reverted
    to the pin. Copies real files, never links: the sync extracts over these
    paths in place, and a link would write straight back into the submodule.

    A no-op when `sources_root` is the pinned directory itself (production),
    and when the submodule is not checked out at all.
    """
    sources_root = Path(sources_root)
    pinned_dir = Path(pinned_dir)
    sources_root.mkdir(parents=True, exist_ok=True)
    if sources_root.resolve() == pinned_dir.resolve():
        return []

    seeded = []
    for name in subdirs:
        source = pinned_dir / name
        target = sources_root / name
        if target.exists() or not source.is_dir():
            continue
        shutil.copytree(source, target, symlinks=False)
        seeded.append(name)
    return seeded


def etag_marker_path(sources_root):
    """Where the S3 tarball's ETag marker lives for a given sources root."""
    return Path(sources_root) / ETAG_MARKER_NAME
