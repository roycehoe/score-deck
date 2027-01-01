"""Pull a small string set out of the MuseScore soundfont into one Opus file.

    python3 sounds/make.py [MuseScore_General.sf3]

The result is already here, in strings.ogg and strings.json. Run this only to change the set.

An .sf3 file is a SoundFont 2 whose samples are Ogg Vorbis. Each kept sample is
cut at the end of its loop, brought to a common level and laid end to end.
The page slices them apart again with the index this returns.
"""

import array
import json
import math
import shutil
import struct
import subprocess as sp
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

# An app started from the Dock may not have Homebrew on its PATH.
FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FONT = Path.home() / ".local/share/soundfonts/MuseScore_General.sf3"
HERE = Path(__file__).resolve().parent
RATE = 24000
GAP = RATE // 20
STEP = 0.05
# Sample root notes to keep. Every pitch a player can reach is within three
# semitones of one of them.
WANT = {
    "violin": ("Violin ", [56, 62, 68, 74, 80, 86, 92, 98]),
    "viola": ("Viola ", [49, 55, 61, 67, 73, 79, 85]),
    "cello": ("Cello-", [37, 41, 47, 54, 59, 65, 71, 75]),
    "pizz": ("Pizz ", [36, 39, 45, 52, 59, 66, 74, 83, 88]),
    "trem": ("Strings ", [37, 43, 49, 58, 64, 70, 76, 83]),
}


def chunks(data, start, end):
    while start < end:
        size = struct.unpack_from("<I", data, start + 4)[0]
        yield data[start : start + 4], start + 8, size
        start += 8 + size + (size & 1)


def headers(data):
    """Name, byte range, loop, rate, root note and tuning of every sample."""
    parts = {}
    for name, at, size in chunks(data, 12, len(data)):
        if name == b"LIST":
            for inner, start, length in chunks(data, at + 4, at + size):
                parts[inner] = (start, length)
    base, _ = parts[b"smpl"]
    start, length = parts[b"shdr"]
    for at in range(start, start + length - 46, 46):
        name, a, z, lo, hi, rate, root, cents, _, _ = struct.unpack_from(
            "<20sIIIIIBbHH", data, at
        )
        yield dict(
            name=name.split(b"\0")[0].decode(),
            ogg=data[base + a : base + z],
            loop=(lo / rate, hi / rate),
            root=root,
            cents=cents,
        )


def decode(ogg):
    raw = sp.run(
        [FFMPEG, "-v", "error", "-i", "-", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
        input=ogg,
        stdout=sp.PIPE,
        check=True,
    ).stdout
    return array.array("f", raw)


def weigh(sound, index):
    """Give each sample its power to the ear, weighted as a loudness meter does, so the page can add up its notes.
    A bowed one has its mean power while held and, in steps of 50 ms, its power on the way there, where a short note
    spends its whole life. A plucked one has its energy when damped and when it rings."""
    raw = sp.run(
        [FFMPEG, "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-",
         "-af", "highshelf=f=1682:g=4:t=q:w=0.707,highpass=f=38:t=q:w=0.5", "-f", "f32le", "-"],
        input=sound.tobytes(), stdout=sp.PIPE, check=True,
    ).stdout
    heard = array.array("f", raw)
    for kind, list_ in index.items():
        for m in list_:
            def energy(start, end):
                a, z = (round((m["at"] + t) * RATE) for t in (start, end))
                return sum(v * v for v in heard[a:z]) / RATE

            end = m["length"]
            if kind == "pizz":
                m["power"] = [energy(0, 0.065), energy(0, end)]
            else:
                m["power"] = energy(m["loop"], end) / (end - m["loop"])
                m["onset"] = [round(energy(i * STEP, (i + 1) * STEP) / STEP, 6) for i in range(int(m["loop"] / STEP))]


def build(font=FONT, bitrate="48k"):
    found = list(headers(font.read_bytes()))
    sound, index = array.array("f"), {}
    for kind, (prefix, roots) in WANT.items():
        index[kind] = []
        for root in roots:
            s = next(
                s
                for s in found
                if s["name"].startswith(prefix)
                and s["root"] == root
                and not s["name"].endswith("R")
            )
            wave = decode(s["ogg"])
            looped = kind != "pizz"
            lo, hi = s["loop"]
            wave = wave[: int((hi if looped else min(1.1, len(wave) / RATE)) * RATE)]
            body = wave[int(lo * RATE) :] if looped else wave[: RATE // 5]
            level = math.sqrt(sum(v * v for v in body) / len(body))
            gain = 0.14 / level
            peak = max(abs(v) for v in wave) * gain
            gain *= min(1, 0.9 / peak)
            index[kind].append(
                dict(
                    root=root - s["cents"] / 100,
                    at=len(sound) / RATE,
                    length=len(wave) / RATE,
                    **({"loop": lo} if looped else {}),
                )
            )
            sound.extend(v * gain for v in wave)
            sound.extend([0.0] * GAP)
    weigh(sound, index)
    with TemporaryDirectory() as tmp:
        out = Path(tmp) / "samples.ogg"
        sp.run(
            [FFMPEG, "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-",
             "-c:a", "libopus", "-b:a", bitrate, "-application", "audio", out],
            input=sound.tobytes(),
            check=True,
        )
        return index, out.read_bytes()


if __name__ == "__main__":
    index, audio = build(Path(sys.argv[1]) if len(sys.argv) > 1 else FONT, bitrate="36k")
    (HERE / "strings.ogg").write_bytes(audio)
    (HERE / "strings.json").write_text(json.dumps(index))
    print({k: len(v) for k, v in index.items()}, len(audio), "bytes")
