"""Builds the page for one folder of music. docs/folder.md says what goes in the folder.

The page is one HTML file that holds the recording if there is one, every version of the score and the string sounds, so it needs
nothing from the network. Nothing in the folder is written to.
"""

import base64
import hashlib
import json
import re
import shutil
import subprocess as sp
from pathlib import Path
from tempfile import TemporaryDirectory

import musicxml
import repeats
import timing

ROOT = Path(__file__).resolve().parent.parent
PAGE, SOUNDS = ROOT / "page", ROOT / "sounds"
SCRIPTS = ["core.js", "dots.js", "tube.js", "deck.js"]
SCORES = {".musicxml", ".mxl", ".xml"}
AUDIO = {".mp3", ".m4a", ".flac", ".wav", ".ogg", ".opus", ".aac", ".aiff", ".aif"}
TIMING = "timing.csv"
# An app started from the Dock may not have Homebrew on its PATH.
FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
CHORD = re.compile(r"N\.C\.|[A-G][#b]?(|m|5|6|m6|7|maj7|m7|m\(maj7\)|m7b5|dim|dim7|aug|sus2|sus4|7sus4|add9|madd9|9|maj9|m9|11|13|7b9|7#9)(/[A-G][#b]?)?")
RATES = [128]  # kilobits a second


class Refused(ValueError):
    """The folder can't be opened, for the reason given."""


def natural(name):
    """Sorts 2 before 10."""
    return [(0, int(part), "") if part.isdigit() else (1, 0, part.lower()) for part in re.split(r"(\d+)", name) if part]


def label(stem):
    """A file's name as its key shows it. A number in front only sets the order."""
    return re.sub(r"^\d+[\s._-]+(?=\S)", "", stem).strip() or stem


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "version"


class Folder:
    """What is in a folder of music: the recording, the versions in order, and the timing."""

    def __init__(self, path):
        self.path = Path(path).expanduser().resolve()
        if not self.path.is_dir():
            raise Refused(f"There is no folder at {self.path}.")
        files = [f for f in self.path.iterdir() if f.is_file() and not f.name.startswith(".")]
        self.versions = sorted((f for f in files if f.suffix.lower() in SCORES), key=lambda f: natural(f.stem))
        recordings = [f for f in files if f.stem.lower() == "recording" and f.suffix.lower() in AUDIO]
        if len(recordings) > 1:
            raise Refused(f"{self.path.name} has {len(recordings)} files called recording. Keep one.")
        if not self.versions:
            raise Refused(f"{self.path.name} has no score. Put a MusicXML file in it for each version.")
        labels = [label(f.stem) for f in self.versions]
        if len(set(map(slug, labels))) != len(labels) or "recording" in map(slug, labels):
            raise Refused(f"Two versions in {self.path.name} would have the same name on their keys: {', '.join(labels)}.")
        # Without one, the deck plays the versions alone.
        self.recording = recordings[0] if recordings else None
        timed = self.path / TIMING
        self.timing = timed if timed.exists() else None
        # The newest version may come with a finished performance, in a sound file of the same name.
        newest = self.versions[-1]
        self.performance = next((f for f in files if f.stem == newest.stem and f.suffix.lower() in AUDIO), None)

    @property
    def files(self):
        return [*self.versions, *(f for f in (self.recording, self.timing, self.performance) if f)]

    def mark(self):
        """Changes whenever a file the page is built from changes."""
        seen = [(f.name, f.stat().st_size, f.stat().st_mtime_ns) for f in [*self.files, *sources()]]
        return hashlib.sha256(repr(seen).encode()).hexdigest()[:16]


def sources():
    return [*sorted(Path(__file__).parent.glob("*.py")), *(PAGE / name for name in [*SCRIPTS, "deck.html.in"]), *sorted((PAGE / "fonts").glob("*.woff2")), PAGE / "vendor/abcjs-basic-min.js", SOUNDS / "strings.ogg"]


def ffmpeg(*args, **kwargs):
    try:
        return sp.run([FFMPEG, *map(str, args)], check=True, **kwargs)
    except FileNotFoundError:
        raise Refused("The deck needs ffmpeg to read the recording. Install it, for example with: brew install ffmpeg") from None
    except sp.CalledProcessError as error:
        raise Refused(f"ffmpeg couldn't read the sound. {(error.stderr or b'').decode(errors='replace').strip()[-200:]}") from None


def encode(path, rate):
    # A real file, because Ogg needs a seekable output for exact lengths.
    with TemporaryDirectory() as tmp:
        out = Path(tmp) / "sound.ogg"
        ffmpeg("-v", "error", "-i", path, "-map", "0:a:0", "-map_metadata", "-1", "-ac", "2", "-c:a", "libopus", "-b:a", f"{rate}k", out, stderr=sp.PIPE)
        return out.read_bytes()


def duration(path):
    raw = ffmpeg("-v", "error", "-i", path, "-ac", "1", "-ar", "4000", "-f", "f32le", "-", stdout=sp.PIPE, stderr=sp.PIPE).stdout
    return len(raw) / 4 / 4000


def loudness(path):
    """The loudness over the whole piece in LUFS, as a broadcast meter reads it."""
    log = ffmpeg("-nostats", "-i", path, "-map", "0:a:0", "-af", "ebur128=framelog=quiet", "-f", "null", "-", stderr=sp.PIPE).stderr.decode(errors="replace")
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", log)[-1])


def score_of(path):
    try:
        found = musicxml.read(path)
    except musicxml.Unreadable as error:
        raise Refused(f"{path.name} can't be shown. {error}") from None
    for _, _, name in (chord for part in found.parts for chord in part.chords):
        if not CHORD.fullmatch(name):
            raise Refused(f"{path.name} has a chord the deck can't name: {name}.")
    return found


def chart(chords):
    """A score's chord symbols, from the start of the piece on. Two at one place count as the last one."""
    return sorted(map(list, {0: "N.C.", **dict(chords)}.items())) if chords else None


def order_of(score, folder, seconds):
    """The bars in the order the recording plays them, and the rows of its timing when it has one."""
    if folder.timing:
        rows = timing.timed(folder.timing, score.bars)
        return repeats.order(score.signs, repeats.taken_by(score.signs, timing.visits(rows))), rows
    # Without the timing, the recording's own length says whether it takes the repeats. Without a recording they are all taken.
    everything, straight = (repeats.order(score.signs, taken) for taken in (repeats.choices(score.signs), ()))
    if everything == straight or not seconds:
        return everything, None
    return min(everything, straight, key=lambda order: abs(tempo_guess(score.played(order))[-1][1] - seconds)), None


def tempo_guess(played):
    return timing.from_tempos(played["tempos"], sum(played["bars"]))


def read(folder):
    """What the page is told about a folder, and what somebody opening it should know."""
    scores, notices, seconds = [(path, score_of(path)) for path in folder.versions], [], duration(folder.recording) if folder.recording else None
    newest = scores[-1][1]
    try:
        order, rows = order_of(newest, folder, seconds)
        kept = []
        for path, score in scores:
            if score.bars != newest.bars:
                notices.append(f"{label(path.stem)} is left out, because its bars don't match the newest version's.")
                continue
            played = score.played(order)
            kept.append((path, played))
            if played["left_out"]:
                notices.append(f"{label(path.stem)}: not shown as written: " + ", ".join(f"{count} × {sign}" for sign, count in sorted(played["left_out"].items())) + ".")
        newest = kept[-1][1]
        bars, end = newest["bars"], sum(newest["bars"])
        if rows:
            found = timing.places(folder.timing, rows, order, scores[-1][1].bars)
            clock = timing.clock(found, end, seconds or timing.end_at_last_speed(found, end))
        elif not folder.recording:
            guess = tempo_guess(newest)
            clock = timing.clock(guess, end, guess[-1][1])
        else:
            guess = tempo_guess(newest)
            # The guess may be longer or shorter than the recording, so it is stretched to fit.
            clock = timing.clock([(at, t * seconds / guess[-1][1]) for at, t in guess], end, seconds)
            notices.append(f"There is no {TIMING}, so where each bar falls in the recording is a guess from the score's tempo marks.")
    except timing.Untimed as error:
        raise Refused(str(error)) from None
    if not folder.recording:
        notices.append("There is no recording, so the deck plays the versions alone.")
    data = dict(
        song=slug(folder.path.name), title=newest["title"] or folder.path.name, bars=bars, numbers=newest["numbers"], barlines=newest["barlines"], meters=newest["meters"], keys=newest["keys"], clefs=newest["clefs"],
        clock=[round(t, 5) for t in clock], guessed=bool(folder.recording and not folder.timing),
        themes=newest["marks"], samples=json.loads((SOUNDS / "strings.json").read_text()),
        editions=[dict(key=slug(label(path.stem)), label=label(path.stem), rows=score["rows"], chart=chart(score["chords"])) for path, score in kept],
    )
    if folder.recording:
        data["loudness"] = loudness(folder.recording)
    if folder.performance:
        data["performanceLevel"] = loudness(folder.performance)
    return data, notices


def script(kind, name, text):
    return f'<script type="{kind}" id="{name}">{text}</script>'


def page(folder, limit=None, rates=RATES):
    """The page and its notices. With a limit in bytes, the sound goes down through `rates` until the page fits."""
    data, notices = read(folder)
    html = (PAGE / "deck.html.in").read_text().replace("<!--MARK-->", f"<!--{folder.mark()}-->")
    html = re.sub(r"url\((fonts/[^)]+)\)", lambda m: f"url(data:font/woff2;base64,{base64.b64encode((PAGE / m[1]).read_bytes()).decode()})", html)
    fixed = "\n".join([
        script("application/json", "data", json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")),
        script("application/octet-stream", "strings", base64.b64encode((SOUNDS / "strings.ogg").read_bytes()).decode()),
        "<script>" + (PAGE / "vendor/abcjs-basic-min.js").read_text().replace("</script", "<\\/script") + "</script>",
        *("<script>" + (PAGE / name).read_text() + "</script>" for name in SCRIPTS),
    ])
    tracks = {name: path for name, path in (("recording", folder.recording), ("performance", folder.performance)) if path}
    for rate in rates:
        sound = "".join(script("application/octet-stream", name, base64.b64encode(encode(path, rate)).decode()) for name, path in tracks.items())
        whole = html.replace("<!--PARTS-->", sound + "\n" + fixed)
        if not limit or len(whole.encode()) < limit:
            return whole, notices
    raise Refused(f"The page is over {limit:,} bytes even with the sound at {rates[-1]} kbps.")


def built(path, out, limit=None, rates=RATES):
    """Build a folder's page into the folder `out`, unless the one there is still right. Returns the file and the notices."""
    folder = Path(path) if isinstance(path, Folder) else Folder(path)
    out.mkdir(parents=True, exist_ok=True)
    file, notes = out / f"{slug(folder.path.name)}.html", out / f"{slug(folder.path.name)}.json"
    mark = [folder.mark(), str(folder.path)]
    if file.exists() and notes.exists():
        before = json.loads(notes.read_text())
        if before["mark"] == mark:
            return file, before["notices"]
    html, notices = page(folder, limit, rates)
    file.write_text(html)
    notes.write_text(json.dumps(dict(mark=mark, notices=notices), ensure_ascii=False))
    return file, notices
