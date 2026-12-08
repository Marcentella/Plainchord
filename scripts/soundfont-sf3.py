"""
Compresses a .sf2 soundfont into .sf3 (Ogg Vorbis samples), the way
alphaSynth reads it (node_modules/@coderline/alphatab, Hydra.decodeSamples):
a sample whose type has bit 16 is one Ogg stream at bytes start..end of
smpl, and its loop points count frames from the sample's own start.

  python -I scripts/soundfont-sf3.py in.sf2 out.sf3 [--quality 4] [--program OLD=NEW ...] [--release SECONDS]

--program renumbers a preset (Ultimate Guitar Kit's presets sit on 0-3,
the app asks for GM guitar programs 25-31). Needs ffmpeg with libvorbis.
Only mono samples are supported: alphaSynth skips stereo ones anyway.

--release gives every zone that sets no release of its own one this long.
Ultimate Guitar Kit sets none, so its notes stop dead (the default is
1 ms): a strum's chords had a gap between them that FluidR3, whose notes
ring ~0.6 s past their end, doesn't.
"""

import argparse
import math
import struct
import subprocess
import sys


def chunks(buf, off, end):
    while off < end:
        cid, size = struct.unpack_from("<4sI", buf, off)
        yield cid, off + 8, size
        off += 8 + size + (size & 1)


def riff(cid, payload):
    pad = b"\0" if len(payload) & 1 else b""
    return cid + struct.pack("<I", len(payload)) + payload + pad


def vorbis(frames: bytes, rate: int, quality: float) -> bytes:
    """Mono 16-bit PCM in, one Ogg Vorbis stream out."""
    return subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "pipe:0",
         "-c:a", "libvorbis", "-q:a", str(quality), "-f", "ogg", "pipe:1"],
        input=frames, capture_output=True, check=True,
    ).stdout


RELEASE_VOL_ENV, SAMPLE_ID = 38, 53


def add_release(pdta, timecents):
    """Inserts a releaseVolEnv generator into each instrument zone that plays
    a sample and has none, unless the instrument's global zone sets one.
    Generators shift, so every zone's generator index is rebuilt."""
    inst = [struct.unpack_from("<20sH", pdta[b"inst"], i * 22) for i in range(len(pdta[b"inst"]) // 22)]
    ibag = [list(struct.unpack_from("<HH", pdta[b"ibag"], i * 4)) for i in range(len(pdta[b"ibag"]) // 4)]
    igen = [struct.unpack_from("<Hh", pdta[b"igen"], i * 4) for i in range(len(pdta[b"igen"]) // 4)]
    zone_of = {z: i for i in range(len(inst) - 1) for z in range(inst[i][1], inst[i + 1][1])}
    gens_of = lambda z: igen[ibag[z][0]:ibag[z + 1][0]]
    out = []
    for z in range(len(ibag) - 1):
        gens = gens_of(z)
        first = inst[zone_of[z]][1] if z in zone_of else z
        global_gens = gens_of(first) if all(g[0] != SAMPLE_ID for g in gens_of(first)) else []
        has = any(g[0] == RELEASE_VOL_ENV for g in gens + global_gens)
        ibag[z][0] = len(out)
        if gens and gens[-1][0] == SAMPLE_ID and not has:
            # sampleID must stay the zone's last generator.
            gens = gens[:-1] + [(RELEASE_VOL_ENV, timecents)] + gens[-1:]
        out += gens
    ibag[-1][0] = len(out)
    out.append(igen[-1])  # the terminal record
    return (
        b"".join(struct.pack("<HH", *b) for b in ibag),
        b"".join(struct.pack("<Hh", *g) for g in out),
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--quality", type=float, default=4)
    ap.add_argument("--program", action="append", default=[], help="OLD=NEW preset number")
    ap.add_argument("--release", type=float, help="seconds, for zones without a release")
    args = ap.parse_args()
    renumber = dict(tuple(map(int, p.split("="))) for p in args.program)

    data = open(args.src, "rb").read()
    lists = {}
    for cid, off, size in chunks(data, 12, len(data)):
        if cid == b"LIST":
            lists[data[off:off + 4]] = {c: data[o:o + s] for c, o, s in chunks(data, off + 4, off + size)}
    info, smpl, pdta = lists[b"INFO"], lists[b"sdta"][b"smpl"], dict(lists[b"pdta"])

    # Version 3: an SF3 file.
    info[b"ifil"] = struct.pack("<HH", 3, 1)

    phdr = bytearray(pdta[b"phdr"])
    for i in range(len(phdr) // 38 - 1):
        program = struct.unpack_from("<H", phdr, i * 38 + 20)[0]
        if program in renumber:
            struct.pack_into("<H", phdr, i * 38 + 20, renumber[program])
    pdta[b"phdr"] = bytes(phdr)

    if args.release:
        pdta[b"ibag"], pdta[b"igen"] = add_release(pdta, round(1200 * math.log2(args.release)))

    shdr = bytearray(pdta[b"shdr"])
    out = bytearray()
    count = len(shdr) // 46 - 1
    for i in range(count):
        at = i * 46
        start, end, loop_start, loop_end, rate = struct.unpack_from("<IIIII", shdr, at + 20)
        kind = struct.unpack_from("<H", shdr, at + 44)[0]
        if kind != 1:
            sys.exit(f"sample {i} has type {kind}: only mono samples are supported")
        ogg = vorbis(smpl[start * 2:end * 2], rate, args.quality)
        struct.pack_into("<IIII", shdr, at + 20, len(out), len(out) + len(ogg), loop_start - start, loop_end - start)
        struct.pack_into("<H", shdr, at + 44, 1 | 16)
        out += ogg
        print(f"\r{i + 1}/{count} samples", end="", file=sys.stderr)
    print(file=sys.stderr)
    pdta[b"shdr"] = bytes(shdr)
    # Even length inside the chunk: alphaSynth doesn't skip RIFF's pad byte,
    # and everything after an odd smpl chunk would be read one byte off.
    if len(out) & 1:
        out += bytes(1)

    body = (
        b"sfbk"
        + riff(b"LIST", b"INFO" + b"".join(riff(k, v) for k, v in info.items()))
        + riff(b"LIST", b"sdta" + riff(b"smpl", bytes(out)))
        + riff(b"LIST", b"pdta" + b"".join(riff(k, v) for k, v in pdta.items()))
    )
    open(args.dst, "wb").write(riff(b"RIFF", body))
    print(f"{len(data) / 1e6:.1f} MB -> {(len(body) + 8) / 1e6:.1f} MB", file=sys.stderr)


main()
