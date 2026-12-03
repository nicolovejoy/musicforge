"""Minimal standard-MIDI-file parser: per-track note-on pitch sequences.

No dependencies. Returns, for each track, its name (meta 0x03), the first
program-change value, and the ordered list of note-on MIDI numbers
(velocity > 0).
"""
import struct
import sys


def _read_vlq(data, i):
    val = 0
    while True:
        b = data[i]
        i += 1
        val = (val << 7) | (b & 0x7F)
        if not b & 0x80:
            return val, i


def parse(path):
    with open(path, 'rb') as fh:
        data = fh.read()
    if data[:4] != b'MThd':
        raise ValueError('not a MIDI file: %s' % path)
    hdr_len = struct.unpack('>I', data[4:8])[0]
    ntrks = struct.unpack('>H', data[10:12])[0]
    i = 8 + hdr_len
    tracks = []
    for _ in range(ntrks):
        if data[i:i + 4] != b'MTrk':
            break
        tlen = struct.unpack('>I', data[i + 4:i + 8])[0]
        start = i + 8
        end = start + tlen
        tracks.append(_parse_track(data, start, end))
        i = end
    return tracks


def _parse_track(data, i, end):
    name = None
    program = None
    notes = []
    running = None
    while i < end:
        _delta, i = _read_vlq(data, i)
        if i >= end:
            break
        status = data[i]
        if status < 0x80:
            if running is None:
                break
            status = running
        else:
            i += 1
            if status < 0xF0:
                running = status
        if status == 0xFF:
            mtype = data[i]
            i += 1
            mlen, i = _read_vlq(data, i)
            payload = data[i:i + mlen]
            i += mlen
            if mtype == 0x03 and name is None:
                name = payload.decode('utf-8', 'replace')
            if mtype == 0x2F:
                break
        elif status in (0xF0, 0xF7):
            mlen, i = _read_vlq(data, i)
            i += mlen
        else:
            hi = status & 0xF0
            if hi in (0x80, 0x90, 0xA0, 0xB0, 0xE0):
                d1 = data[i]
                d2 = data[i + 1]
                i += 2
                if hi == 0x90 and d2 > 0:
                    notes.append(d1)
            elif hi in (0xC0, 0xD0):
                d1 = data[i]
                i += 1
                if hi == 0xC0 and program is None:
                    program = d1
            else:
                break
    return {'name': name, 'program': program, 'notes': notes}


if __name__ == '__main__':
    for t in parse(sys.argv[1]):
        print(t['name'], t['program'], len(t['notes']), t['notes'][:16])
