#!/usr/bin/env python3
"""Works out when each beat of the score happens in the recording, and writes timing.csv for the deck.

    python3 find_timing.py FOLDER

It lines up the pitches heard in the recording with the pitches in the newest version, by dynamic time warping. That
works when the version follows the recording bar for bar. A bar the version adds or leaves out will throw it off. Where
the score has repeats, it tries each one taken and left out, and keeps what fits better. It needs numpy. Listen with
the metronome on afterwards, and correct a row in timing.csv where the clicks drift.
"""

import argparse
import csv
import subprocess as sp
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent / "deck"))
import build  # noqa: E402
import musicxml  # noqa: E402
import repeats  # noqa: E402
import timing  # noqa: E402

RATE, FPS, WINDOW = 11025, 20, 4096
LOW, HIGH = 36, 96  # the keys compared, C2 to C7
WIDEST = 0.2  # how far the match may stray from a steady tempo, as a share of the piece
COARSE = 4  # frames taken together when only the overall fit matters
QUIET = 0.02  # of the loudest frame. Anything under it counts as silence


def decode(path):
    raw = build.ffmpeg("-v", "error", "-i", path, "-ac", "1", "-ar", RATE, "-f", "f32le", "-", stdout=sp.PIPE, stderr=sp.PIPE).stdout
    return np.frombuffer(raw, dtype=np.float32)


def normal(frames):
    size = np.linalg.norm(frames, axis=1, keepdims=True)
    return np.divide(frames, size, out=np.zeros_like(frames), where=size > 1e-9)


def chroma(keys):
    """Fold keys into the twelve pitch classes."""
    out = np.zeros((len(keys), 12), dtype=np.float32)
    for k in range(keys.shape[1]):
        out[:, (LOW + k) % 12] += keys[:, k]
    return out


def features(keys):
    """What sounds in each frame, and what has just begun to."""
    fold = chroma(keys)
    rise = np.maximum(0, np.diff(fold, axis=0, prepend=fold[:1]))
    top = np.percentile(rise.sum(1), 95) or 1
    return normal(fold), rise / top


def heard(path):
    sound = decode(path)
    hop, count = RATE / FPS, int(len(sound) / RATE * FPS)
    padded, shape = np.pad(sound, WINDOW // 2), np.hanning(WINDOW).astype(np.float32)
    bins = np.arange(WINDOW // 2 + 1) * RATE / WINDOW
    key = np.full(len(bins), -1)
    key[1:] = np.round(69 + 12 * np.log2(bins[1:] / 440)).astype(int) - LOW
    keys = np.zeros((count, HIGH - LOW), dtype=np.float32)
    inside = [np.flatnonzero(key == k) for k in range(HIGH - LOW)]
    for i in range(0, count, 512):
        frames = np.stack([padded[int(j * hop) : int(j * hop) + WINDOW] * shape for j in range(i, min(count, i + 512))])
        power = np.abs(np.fft.rfft(frames)) ** 2
        for k, at in enumerate(inside):
            if len(at):
                keys[i : i + len(power), k] = power[:, at].max(1)
    keys[keys.sum(1) < keys.sum(1).max() * QUIET**2] = 0
    return features(np.log1p(1000 * keys / (np.percentile(keys.max(1), 90) or 1)))


def written(score, seconds_of, length):
    keys = np.zeros((int(length * FPS) + 1, HIGH - LOW), dtype=np.float32)
    starts = np.cumsum([0, *score["bars"]])
    for row in score["rows"]:
        bar, x, size, _, pitches, _ = row
        a, z = (int(round(seconds_of(starts[bar - 1] + x + d) * FPS)) for d in (0, size))
        for name in pitches.split("+") if pitches else []:
            for above, strength in ((0, 1), (12, 0.5), (19, 0.3)):
                k = musicxml.height(name) + above - LOW
                if 0 <= k < keys.shape[1]:
                    keys[a : max(z, a + 1), k] = np.maximum(keys[a : max(z, a + 1), k], strength)
    return features(keys)


def warp(a, b, wander):
    """The cheapest way through both, as pairs of frames and what it costs. Each is (what sounds, what begins)."""
    n, m = len(a[0]), len(b[0])
    half = int(max(n, m) * wander)
    silent_a, silent_b = ~a[0].any(1), ~b[0].any(1)
    offsets = np.round(np.arange(n) * m / n).astype(int) - half
    width = 2 * half + 1
    cost, came = np.full(width, np.inf, dtype=np.float32), np.zeros((n, width), dtype=np.uint8)
    for i in range(n):
        at = offsets[i] + np.arange(width)
        ok = (at >= 0) & (at < m)
        j = np.clip(at, 0, m - 1)
        here = 1 - b[0][j] @ a[0][i] + 0.5 * np.minimum(1, np.abs(b[1][j] - a[1][i]).sum(1))
        here[silent_b[j] != silent_a[i]] = 1.2
        here[silent_b[j] & silent_a[i]] = 0
        here[~ok] = np.inf
        if i:
            moved = offsets[i] - offsets[i - 1]
            before = np.full(width + moved + 1, np.inf, dtype=np.float32)
            before[1 : width + 1] = cost
            # From the frame before in `a`: the same place in `b`, or one place earlier.
            down, across = before[1 + moved : 1 + moved + width], before[moved : moved + width]
            down = np.pad(down, (0, width - len(down)), constant_values=np.inf)
            best = np.where(across + 2 * here <= down + here, across + 2 * here, down + here)
            came[i] = np.where(across + 2 * here <= down + here, 0, 1)
        else:
            best = np.where(at == 0, here, np.inf).astype(np.float32)
        # Along `b` inside this row.
        steps = np.where(ok, here, 0).cumsum()
        along = np.minimum.accumulate(np.where(np.isfinite(best), best - steps, np.inf)) + steps
        came[i][along < best - 1e-4] = 2
        cost = np.where(ok, np.minimum(best, along), np.inf).astype(np.float32)
    total = float(cost[m - 1 - offsets[n - 1]])
    i, j, path = n - 1, m - 1, []
    while True:
        path.append((i, j))
        if i == 0 and j == 0:
            return path[::-1], total
        step = came[i][j - offsets[i]] if i else 2
        i, j = (i - 1, j - 1) if step == 0 else (i - 1, j) if step == 1 else (i, j - 1)


def struck(score):
    """Where in each bar somebody begins a note, and which pitch classes they are. A note tied over from before doesn't count."""
    found, held = {}, {}
    for row in score["rows"]:
        bar, x, _, player, pitches, more = row
        names = pitches.split("+") if pitches else []
        for name in names:
            if name not in held.get(player, ()):
                found.setdefault((bar, x), set()).add(musicxml.height(name) % 12)
        held[player] = names if more.get("hold") else []
    return found


def steady(found, starts):
    """Leave out a beat that would make the tempo jump to more than twice or under half of what it is around it, and then jump back."""
    while len(found) > 4:
        at = np.array([starts[bar - 1] + (beat - 1) * timing.Q for bar, beat, _ in found], dtype=float)
        pace = np.log2(np.diff([t for *_, t in found]) / np.diff(at))
        around = np.array([np.median(pace[max(0, i - 6) : i + 7]) for i in range(len(pace))])
        off = np.abs(pace - around)
        worst = int(off.argmax())
        if off[worst] < 1:
            return found
        # Of the two beats at either end of the jump, the one whose other side is odd too is the one to drop.
        before, after = (off[worst - 1] if worst else 0), (off[worst + 1] if worst + 1 < len(off) else 0)
        found = [f for i, f in enumerate(found) if i != (worst if before > after and worst else min(worst + 1, len(found) - 1))]
    return found


def tempo_map(score, length):
    """The score at its own tempo marks, stretched to the recording, as units and seconds."""
    places, times = map(np.array, zip(*timing.from_tempos(score["tempos"], sum(score["bars"]))))
    return places, times * length / times[-1]


def coarse(frames):
    sounding, rise = (part[: len(part) // COARSE * COARSE].reshape(-1, COARSE, 12) for part in frames)
    return normal(sounding.mean(1)), rise.sum(1)


def as_recorded(score, sound, length):
    """The score with its bars in the order the recording plays them."""
    options = repeats.choices(score.signs)
    rough = coarse(sound) if options else None

    def tried(taken):
        played = score.played(repeats.order(score.signs, taken))
        places, times = tempo_map(played, length)
        return warp(coarse(written(played, lambda u: np.interp(u, places, times), length)), rough, WIDEST)[1], taken

    best = min(tried(options), tried([])) if options else (0, [])
    for option in options if len(options) > 1 else []:
        best = min(best, tried(sorted({*best[1]} ^ {option})))
    return score.played(repeats.order(score.signs, best[1]))


def find(folder):
    if not folder.recording:
        raise build.Refused(f"{folder.path.name} has no recording to find the beats in.")
    sound = heard(folder.recording)
    length = len(sound[0]) / FPS
    score = as_recorded(musicxml.read(folder.versions[-1]), sound, length)
    bars, end = score["bars"], sum(score["bars"])
    starts, notes = [sum(bars[:b]) for b in range(len(bars))], struck(score)
    places, times = tempo_map(score, length)
    # The second time round, the score already goes at about the recording's pace, so the match is finer.
    for wander in (WIDEST, WIDEST / 4):
        found = match(score, sound, notes, starts, places, times, length, wander)
        rough = timing.clock([(starts[bar - 1] + (beat - 1) * timing.Q, t) for bar, beat, t in found], end, max(length, found[-1][2] + 0.1))
        places, times = np.minimum(np.arange(len(rough)) * timing.Q, end), np.array(rough) * length / rough[-1]
    return [(score["numbers"][bar - 1], beat, at) for bar, beat, at in found]


def match(score, sound, notes, starts, places, times, length, wander):
    path = np.array(warp(written(score, lambda u: np.interp(u, places, times), length), sound, wander)[0])
    # A place in the score may match a run of frames. Its start is where the sound of it begins.
    rows, first = np.unique(path[:, 0], return_index=True)
    frames, found, reach = path[first, 1], [], round(0.2 * FPS)
    for bar, start in enumerate(starts, 1):
        for x in range(0, score["bars"][bar - 1], timing.Q):
            if (bar, x) not in notes:
                continue
            at = np.interp(np.interp(start + x, places, times) * FPS, rows, frames)
            near = np.arange(max(0, int(at) - reach), min(len(sound[1]), int(at) + reach + 1))
            rise = sound[1][near][:, sorted(notes[bar, x])].sum(1) * (1 - 0.5 * np.abs(near - at) / (reach + 1))
            at = (near[rise.argmax()] if rise.max() > 0.15 else at) / FPS
            if not found or at > found[-1][2] + 0.1:
                found.append((bar, x // timing.Q + 1, float(at)))
    return steady(found, starts)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("folder", type=Path)
    p.add_argument("--replace", action="store_true", help="write over a timing.csv that is already there")
    args = p.parse_args()
    try:
        folder = build.Folder(args.folder)
        if folder.timing and not args.replace:
            sys.exit(f"{folder.path.name} has a timing.csv already. Add --replace to write over it.")
        found = find(folder)
    except (build.Refused, musicxml.Unreadable) as error:
        sys.exit(str(error))
    with (folder.path / build.TIMING).open("w", newline="") as f:
        out = csv.writer(f, lineterminator="\n")
        out.writerow(["bar", "beat", "seconds"])
        out.writerows((bar, beat, f"{at:.2f}") for bar, beat, at in found)
    print(f"Wrote {len(found)} beats to {folder.path / build.TIMING}. Listen with the metronome on to check them.")


if __name__ == "__main__":
    main()
