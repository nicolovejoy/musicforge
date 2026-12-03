#!/usr/bin/env python3
"""
Import Manine's TeX setlists from Dropbox as Firestore setlists.

Imports these files:
- Manine Book.tex
- Manine Top Selections.tex
- Manine New Songs.tex

Usage:
    python tools/import_manine_setlists.py --owner-id YOUR_UID --dry-run
    python tools/import_manine_setlists.py --owner-id YOUR_UID
"""

import argparse
import re
import sys
from pathlib import Path

# Add parent dir for imports
sys.path.insert(0, str(Path(__file__).parent.parent))

# Manine TeX files in Dropbox
TEX_DIR = Path.home() / "Library/CloudStorage/Dropbox/Swing Project/Lead Sheets/TeX2"

MANINE_FILES = [
    "Manine Book.tex",
    "Manine Top Selections.tex",
    "Manine New Songs.tex",
]

BAND_NAME = "Manine"

# TeX titles that don't match catalog titles exactly
# Maps TeX title -> catalog title
TITLE_OVERRIDES = {
    "Água de Beber (Water to Drink)": "Agua de Beber",
    "C'est Si Bon French": "C'est Si Bon",
    "Corcovado (Quiet Nights of Quiet Stars)": "Corcovado",
    "Gee Baby, Ain't I Good to You": "Gee Baby Ain't I Good to You",
    "Hit That Jive, Jack": "Hit That Jive Jack",
    "The Music Goes 'Round, Ella's Version": "The Music Goes Round Ella",
}


def parse_key(key_str: str) -> str:
    """
    Convert display key to API format.
    'Db' -> 'df', 'F#m' -> 'fsm', 'Bb' -> 'bf'
    """
    key = key_str.strip()

    # Handle minor
    is_minor = key.endswith("m")
    if is_minor:
        key = key[:-1]

    # Handle sharps/flats
    if len(key) == 2:
        note = key[0].lower()
        accidental = key[1]
        if accidental == "#":
            key = note + "s"
        elif accidental == "b":
            key = note + "f"
        else:
            key = key.lower()
    else:
        key = key.lower()

    if is_minor:
        key += "m"

    return key


def parse_tex_book(book_path: Path) -> list[dict]:
    r"""
    Parse a TeX book file and extract songs.

    Matches \song, \msong, \dmsong, \dsong commands.
    Skips \xsong and \dxsong (alternate keys).
    """
    content = book_path.read_text()

    # Match \song{Title - Key}, \msong{...}, \dmsong{...}, \dsong{...}
    # Skip \xsong and \dxsong (alternate keys)
    pattern = r"\\(?:d?m?song)\{([^}]+)\}"

    songs = []
    seen_titles = set()

    for match in re.finditer(pattern, content):
        title_key = match.group(1)

        # Parse "Title - Key" format
        parts = title_key.rsplit(" - ", 1)
        if len(parts) != 2:
            print(f"  Warning: Could not parse '{title_key}'")
            continue

        title, key_display = parts
        title = title.strip()

        # Apply title overrides for TeX titles that don't match catalog
        title = TITLE_OVERRIDES.get(title, title)

        # Skip duplicates
        if title in seen_titles:
            continue
        seen_titles.add(title)

        # Clean up key (remove extra info like "Alto", "to E", etc.)
        # Examples: "Bb Alto" -> "Bb", "D to E (Capo 2)" -> "D"
        key_display = key_display.split(" to ")[0].split(" (")[0].strip()
        # Also handle "Bb Alto" -> "Bb"
        key_display = key_display.split()[0] if " " in key_display else key_display

        concert_key = parse_key(key_display)

        songs.append({
            "title": title,
            "concertKey": concert_key,
        })

    return songs


def generate_slug(name: str) -> str:
    """Generate a simple slug from band name."""
    return re.sub(r'[^a-z0-9]', '', name.lower())


def get_or_create_band(db, band_name: str, owner_id: str) -> str:
    """
    Find or create the band/group.
    Returns the band's document ID.

    Creates proper structure expected by iOS app:
    - Band doc with name, code
    - Members subcollection with role, joinedAt
    - User's groups array updated
    """
    from google.cloud.firestore import ArrayUnion, SERVER_TIMESTAMP

    groups_ref = db.collection("groups")

    # Look for existing band by name (check all bands user is member of)
    user_doc = db.collection("users").document(owner_id).get()
    user_groups = user_doc.to_dict().get("groups", []) if user_doc.exists else []

    for group_id in user_groups:
        group_doc = groups_ref.document(group_id).get()
        if group_doc.exists and group_doc.to_dict().get("name") == band_name:
            return group_id

    # Create new band with proper structure
    band_ref = groups_ref.document()
    band_ref.set({
        "name": band_name,
        "code": generate_slug(band_name),
        "createdAt": SERVER_TIMESTAMP,
        "updatedAt": SERVER_TIMESTAMP,
    })

    # Add owner as admin in members subcollection
    band_ref.collection("members").document(owner_id).set({
        "role": "admin",
        "joinedAt": SERVER_TIMESTAMP,
    })

    # Update user's groups array
    db.collection("users").document(owner_id).update({
        "groups": ArrayUnion([band_ref.id]),
        "updatedAt": SERVER_TIMESTAMP,
    })

    return band_ref.id


def sync_setlist(db, name: str, songs: list[dict], owner_id: str, band_id: str, dry_run: bool = False) -> str | None:
    """
    Full replace sync for a setlist.
    Finds existing setlist by name+band, updates or creates it.
    """
    items = []
    for i, song in enumerate(songs):
        items.append({
            "id": f"manine-{i}",
            "songTitle": song["title"],
            "concertKey": song["concertKey"],
            "position": i,
            "isSetBreak": False,
        })

    if dry_run:
        print(f"\n  Would sync setlist '{name}' with {len(items)} songs")
        print(f"  First 5 songs:")
        for item in items[:5]:
            print(f"    - {item['songTitle']} ({item['concertKey']})")
        return None

    from google.cloud.firestore import SERVER_TIMESTAMP

    setlist_data = {
        "name": name,
        "ownerId": owner_id,
        "groupId": band_id,
        "items": items,
        "createdAt": SERVER_TIMESTAMP,
        "updatedAt": SERVER_TIMESTAMP,
    }

    # Find existing setlist by name and band
    setlists_ref = db.collection("setlists")
    existing = setlists_ref.where("name", "==", name).where("groupId", "==", band_id).limit(1).get()

    if existing:
        doc = existing[0]
        # Don't overwrite createdAt on update
        update_data = {k: v for k, v in setlist_data.items() if k != "createdAt"}
        doc.reference.update(update_data)
        print(f"  Updated setlist '{name}' ({doc.id}) with {len(items)} songs")
        return doc.id
    else:
        doc_ref = setlists_ref.add(setlist_data)
        print(f"  Created setlist '{name}' ({doc_ref[1].id}) with {len(items)} songs")
        return doc_ref[1].id


def main():
    parser = argparse.ArgumentParser(description="Import Manine setlists from Dropbox")
    parser.add_argument("--owner-id", required=True, help="Firebase user ID to own the setlists")
    parser.add_argument("--dry-run", action="store_true", help="Parse only, don't write to Firestore")
    args = parser.parse_args()

    # Check that TeX directory exists
    if not TEX_DIR.exists():
        print(f"Error: TeX directory not found: {TEX_DIR}")
        print("Make sure Dropbox is synced and the path is correct.")
        return

    # Check that all Manine files exist
    missing = [f for f in MANINE_FILES if not (TEX_DIR / f).exists()]
    if missing:
        print(f"Error: Missing Manine files: {missing}")
        return

    # Parse all files
    all_setlists = {}
    for filename in MANINE_FILES:
        path = TEX_DIR / filename
        # Extract setlist name: "Manine Book.tex" -> "Manine Book"
        setlist_name = filename.replace(".tex", "")
        print(f"Parsing: {filename}")
        songs = parse_tex_book(path)
        print(f"  Found {len(songs)} songs")
        all_setlists[setlist_name] = songs

    if args.dry_run:
        print(f"\n--- DRY RUN ---")
        print(f"Would create/update band: {BAND_NAME}")
        for name, songs in all_setlists.items():
            sync_setlist(None, name, songs, args.owner_id, "DRY_RUN_BAND_ID", dry_run=True)
        print(f"\n--- END DRY RUN ---")
        return

    # Import Firebase
    import os
    import firebase_admin
    from firebase_admin import credentials, firestore

    # Initialize Firebase
    if not firebase_admin._apps:
        key_file = os.environ.get('GOOGLE_APPLICATION_CREDENTIALS')
        if key_file and os.path.exists(key_file):
            cred = credentials.Certificate(key_file)
        else:
            cred = credentials.ApplicationDefault()
        firebase_admin.initialize_app(cred, {
            'projectId': 'jazz-picker'
        })

    db = firestore.client()

    # Get or create band
    print(f"\nEnsuring band '{BAND_NAME}' exists...")
    band_id = get_or_create_band(db, BAND_NAME, args.owner_id)
    print(f"  Band ID: {band_id}")

    # Sync all setlists
    print(f"\nSyncing setlists...")
    for name, songs in all_setlists.items():
        sync_setlist(db, name, songs, args.owner_id, band_id)

    print(f"\nImport complete!")


if __name__ == "__main__":
    main()
