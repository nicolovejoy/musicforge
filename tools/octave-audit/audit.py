#!/usr/bin/env python3
"""Corpus-wide octave audit for musicforge issue #520.

Compiles, on two trees of Eric's lead-sheet repo, (A) each standard wrapper as
Eric wrote it and (B) one app-generated transposed wrapper per song, using the
repo's own `midiOnly` mechanism so LilyPond emits MIDI and no PDF. Then diffs
the melody track's note-on MIDI numbers old vs new.

Measurement only: nothing is written outside the audit directory, and no
network call of any kind is made.
"""
import argparse
import csv
import os
import re
import shutil
import statistics
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from midiparse import parse as parse_midi  # noqa: E402

ROOT = Path('/Users/nico/src/musicforge-octave-audit')
OLD = ROOT / 'old'
NEW = ROOT / 'new'
OUT = ROOT / 'out'
LILY = '/usr/local/bin/lilypond'

# --- copied verbatim from musicforge/app.py (do not edit here) -------------
KEYS_CHROMATIC = ['c', 'cs', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b']
TRANSPOSITION_INTERVALS = {'C': 0, 'Bb': 2, 'Eb': 9}


def normalize_concert_key(key):
    """Mirror of app.normalize_concert_key for the shapes we feed it."""
    k = (key or '').strip().lower()
    k = k.replace('#', 's')
    if len(k) >= 2 and k[1] == 'b':
        k = k[0] + 'f' + k[2:]
    if k.endswith('m'):
        k = k[:-1]
    return k


def concert_to_written(concert_key, transposition):
    key = normalize_concert_key(concert_key or '')
    enharmonic_map = {'df': 'cs', 'gf': 'fs', 'ds': 'ef', 'as': 'bf', 'gs': 'af'}
    normalized = enharmonic_map.get(key, key)
    try:
        concert_index = KEYS_CHROMATIC.index(normalized)
    except ValueError:
        return concert_key
    interval = TRANSPOSITION_INTERVALS.get(transposition, 0)
    written = KEYS_CHROMATIC[(concert_index + interval) % 12]
    flat_inputs = {'c', 'df', 'ef', 'f', 'gf', 'af', 'bf'}
    sharp_to_flat = {'cs': 'df', 'fs': 'gf'}
    if key in flat_inputs and written in sharp_to_flat:
        return sharp_to_flat[written]
    return written


def extract_whatkey_octave(content):
    """Mirror of build_catalog.extract_whatkey_octave."""
    match = re.search(r"whatKey\s*=\s*([a-g][sf]*[',]*)", content, re.IGNORECASE)
    if not match:
        return 0
    whatkey = match.group(1)
    return whatkey.count("'") - whatkey.count(",")


def generate_wrapper_content(core_file, target_key, clef, octave_offset=0):
    """Mirror of app.generate_wrapper_content (standard source, no params)."""
    bass_key = target_key.rstrip(',')
    what_key = f"{target_key}," if clef == "bass" else target_key
    if octave_offset > 0:
        what_key += "'" * octave_offset
    elif octave_offset < 0:
        what_key += "," * abs(octave_offset)
    core_include = f'../Core/{core_file}'
    return f'''%% -*- Mode: LilyPond -*-

\\version "2.24.0"

\\include "english.ly"

subtitle = ""
whatKey = {what_key}
bassKey = {bass_key}
whatClef = "{clef}"

\\include "{core_include}"
'''
# --------------------------------------------------------------------------


def midi_only(text):
    """Insert `midiOnly = ##t` before the first \\include of the Core file."""
    return text.replace('\n\\include "../Core/', '\nmidiOnly = ##t\n\\include "../Core/', 1)


def standard_wrappers(tree):
    out = {}
    for f in sorted((tree / 'Wrappers').glob('*Standard.ly')):
        if f.name.endswith(' Standard.ly') and ' for Standard.ly' not in f.name:
            out[f.name] = f
    return out


FN_RE = re.compile(r'^(.+?) - Ly - ([A-Ga-g][#bsf]?m?)(?:\s|$)')


def parse_filename(name):
    m = FN_RE.match(Path(name).stem)
    if not m:
        return None, None
    title = m.group(1)
    key = m.group(2).lower().replace('#', 's')
    if len(key) >= 2 and key[1] == 'b' and (len(key) == 2 or key[2:] == 'm'):
        key = key[0] + 'f' + key[2:]
    return title, key


CORE_RE = re.compile(r'\\include\s+"\.\./Core/([^"]+)"')
REL_RE = re.compile(r'refrainMelody\s*=\s*\\relative\s+([a-g][sf]*[\',]*)')
STYLE_RE = re.compile(r'\\include\s+"\.\./Include/([a-z0-9-]+)\.ily"')
REFRAINKEY_RE = re.compile(r'^refrainKey\s*=\s*([a-g][sf]*[\',]*)', re.M)


def core_facts(core_path):
    try:
        text = core_path.read_text(errors='replace')
    except OSError:
        return {'relative': '', 'style': '', 'refrain_key': ''}
    rel = REL_RE.search(text)
    styles = [s for s in STYLE_RE.findall(text) if s != 'lead-sheets']
    rk = REFRAINKEY_RE.search(text)
    return {
        'relative': rel.group(1) if rel else '',
        'style': styles[-1] if styles else '',
        'refrain_key': rk.group(1) if rk else '',
    }


def compile_one(job):
    """job = (wrapper_dir, basename, text, out_dir). Returns (basename, err)."""
    wdir, base, text, odir = job
    src = Path(wdir) / (base + '.ly')
    src.write_text(text)
    outbase = Path(odir) / base
    try:
        proc = subprocess.run(
            [LILY, '--loglevel=ERROR', '-o', str(outbase), str(src)],
            capture_output=True, text=True, timeout=180)
    except subprocess.TimeoutExpired:
        return base, 'TIMEOUT'
    midi = Path(str(outbase) + '.midi')
    if midi.exists():
        return base, ''
    err = (proc.stderr or proc.stdout or 'no midi produced').strip().splitlines()
    return base, (err[0][:200] if err else 'no midi produced')


def melody_notes(midi_path):
    """Note-on pitches of the melody track (LilyPond names it :voiceMelody)."""
    if not midi_path.exists():
        return None
    try:
        tracks = parse_midi(midi_path)
    except Exception as exc:  # noqa: BLE001
        return None
    cands = [t for t in tracks if t['name'] and 'voiceMelody' in t['name'] and t['notes']]
    if not cands:
        cands = [t for t in tracks if t['program'] == 29 and t['notes']]
    if not cands:
        cands = [t for t in tracks if t['notes']]
    if not cands:
        return None
    notes = []
    for t in cands:
        notes.extend(t['notes'])
    return notes


def shift(old_notes, new_notes):
    if old_notes is None and new_notes is None:
        return 'both-failed', None, None
    if old_notes is None:
        return 'old-failed', None, (statistics.median(new_notes) if new_notes else None)
    if new_notes is None:
        return 'new-failed', (statistics.median(old_notes) if old_notes else None), None
    om = statistics.median(old_notes) if old_notes else None
    nm = statistics.median(new_notes) if new_notes else None
    if len(old_notes) != len(new_notes):
        return f'mixed(count {len(old_notes)}->{len(new_notes)})', om, nm
    deltas = {b - a for a, b in zip(old_notes, new_notes)}
    if len(deltas) == 1:
        return str(deltas.pop()), om, nm
    return 'mixed(' + ','.join(str(d) for d in sorted(deltas)) + ')', om, nm


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--only', action='append', default=[],
                    help='substring match on wrapper filename')
    ap.add_argument('--jobs', type=int, default=12)
    ap.add_argument('--out', default=str(ROOT / 'results.csv'))
    args = ap.parse_args()

    old_w = standard_wrappers(OLD)
    new_w = standard_wrappers(NEW)
    only_old = sorted(set(old_w) - set(new_w))
    only_new = sorted(set(new_w) - set(old_w))
    both = sorted(set(old_w) & set(new_w))
    if args.only:
        both = [n for n in both if any(s.lower() in n.lower() for s in args.only)]
    if args.limit:
        both = both[:args.limit]
    print(f'standard wrappers: old={len(old_w)} new={len(new_w)} both={len(both)}')
    if only_old:
        print(f'only on OLD ({len(only_old)}): ' + '; '.join(only_old))
    if only_new:
        print(f'only on NEW ({len(only_new)}): ' + '; '.join(only_new))

    for d in ['A_old', 'A_new', 'B_old', 'B_new']:
        shutil.rmtree(OUT / d, ignore_errors=True)
        (OUT / d).mkdir(parents=True, exist_ok=True)
    for d in [OLD / 'AuditA', NEW / 'AuditA', OLD / 'AuditB', NEW / 'AuditB']:
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir(parents=True, exist_ok=True)

    songs = []
    jobs = []
    for idx, name in enumerate(both):
        base = f's{idx:05d}'
        otext = old_w[name].read_text(errors='replace')
        ntext = new_w[name].read_text(errors='replace')
        ocore = CORE_RE.search(otext)
        ncore = CORE_RE.search(ntext)
        title, concert_key = parse_filename(name)
        o_oct = extract_whatkey_octave(otext)
        n_oct = extract_whatkey_octave(ntext)
        of = core_facts(OLD / 'Core' / ocore.group(1)) if ocore else {}
        nf = core_facts(NEW / 'Core' / ncore.group(1)) if ncore else {}
        transposed = concert_to_written(concert_key, 'Eb') if concert_key else ''
        rec = {
            'base': base, 'title': title, 'wrapper_file': name,
            'core_file': ocore.group(1) if ocore else '',
            'old_relative': of.get('relative', ''), 'new_relative': nf.get('relative', ''),
            'old_whatkey_octave': o_oct, 'new_whatkey_octave': n_oct,
            'concert_key': concert_key or '', 'refrain_key': of.get('refrain_key', ''),
            'style': of.get('style', ''), 'transposed_key': transposed,
        }
        songs.append(rec)
        if ocore:
            jobs.append((OLD / 'AuditA', base, midi_only(otext), OUT / 'A_old'))
        if ncore:
            jobs.append((NEW / 'AuditA', base, midi_only(ntext), OUT / 'A_new'))
        if ocore and transposed:
            btext = midi_only(generate_wrapper_content(
                ocore.group(1), transposed, 'treble', o_oct))
            jobs.append((OLD / 'AuditB', base, btext, OUT / 'B_old'))
            jobs.append((NEW / 'AuditB', base, btext, OUT / 'B_new'))
            rec['b_whatkey'] = re.search(r'whatKey = (\S+)', btext).group(1)

    print(f'compiling {len(jobs)} wrappers with {args.jobs} workers...')
    errors = {}
    done = 0
    with ProcessPoolExecutor(max_workers=args.jobs) as ex:
        for (wdir, base, _t, odir), (b, err) in zip(
                jobs, ex.map(compile_one, jobs, chunksize=4)):
            done += 1
            if done % 500 == 0:
                print(f'  {done}/{len(jobs)}')
            if err:
                errors[(Path(odir).name, base)] = err
    print(f'  {done}/{len(jobs)} done; {len(errors)} failures')

    rows = []
    for rec in songs:
        b = rec['base']
        a_old = melody_notes(OUT / 'A_old' / (b + '.midi'))
        a_new = melody_notes(OUT / 'A_new' / (b + '.midi'))
        b_old = melody_notes(OUT / 'B_old' / (b + '.midi'))
        b_new = melody_notes(OUT / 'B_new' / (b + '.midi'))
        a_shift, _, _ = shift(a_old, a_new)
        b_shift, bom, bnm = shift(b_old, b_new)
        notes = []
        for key in ['A_old', 'A_new', 'B_old', 'B_new']:
            if (key, b) in errors:
                notes.append(f'{key}: {errors[(key, b)]}')
        wko_delta = int(rec['old_whatkey_octave']) - int(rec['new_whatkey_octave'])
        if a_shift != '0':
            notes.append(f"Eric's own standard chart changed (A={a_shift})")
        if b_shift != '0' and wko_delta:
            notes.append('explained by standard-wrapper whatKey octave '
                         f"{rec['old_whatkey_octave']}->{rec['new_whatkey_octave']}")
        if rec['style'] == 'chordsonly':
            notes.append('chords-only chart: measured track is chords, not melody')
        rows.append({
            'title': rec['title'], 'wrapper_file': rec['wrapper_file'],
            'core_file': rec['core_file'], 'style': rec['style'],
            'old_relative': rec['old_relative'], 'new_relative': rec['new_relative'],
            'old_whatkey_octave': rec['old_whatkey_octave'],
            'new_whatkey_octave': rec['new_whatkey_octave'],
            'concert_key': rec['concert_key'], 'refrain_key': rec['refrain_key'],
            'transposed_key': rec['transposed_key'],
            'b_whatkey': rec.get('b_whatkey', ''),
            'A_shift': a_shift, 'B_shift': b_shift,
            'B_old_median': bom, 'B_new_median': bnm,
            'notes': ' | '.join(notes),
        })

    cols = ['title', 'wrapper_file', 'core_file', 'style', 'old_relative',
            'new_relative', 'old_whatkey_octave', 'new_whatkey_octave',
            'concert_key', 'refrain_key', 'transposed_key', 'b_whatkey',
            'A_shift', 'B_shift', 'B_old_median', 'B_new_median', 'notes']
    with open(args.out, 'w', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        w.writerows(rows)
    print(f'wrote {args.out} ({len(rows)} rows)')

    from collections import Counter
    print('A shifts:', Counter(r['A_shift'] for r in rows).most_common())
    print('B shifts:', Counter(r['B_shift'] for r in rows).most_common())
    pred = Counter()
    for r in rows:
        exp = 12 * (int(r['old_whatkey_octave']) - int(r['new_whatkey_octave']))
        pred[(r['B_shift'] == str(exp))] += 1
    print('B_shift == 12*(old_wko - new_wko):', dict(pred))


if __name__ == '__main__':
    main()
