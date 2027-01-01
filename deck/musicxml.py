"""Reads a string quartet out of a MusicXML file, plain or compressed.

`read(path)` gives a Score: its bars as they are written. `Score.played(order)` gives what the page draws and plays, with
the bars in the order they are played. A note there is a row:

    [bar, start, length, player, pitches, {whatever else it has}]

Bars count from 1. Starts and lengths are in units, `Q` to a quarter note. EXTRAS says what else a row may have.
`left_out` counts the signs the deck can't show as written, so that whoever opens the file can be told.
"""

import copy
import re
import zipfile
from collections import Counter
from fractions import Fraction
from itertools import accumulate
from xml.etree import ElementTree

import printed
import repeats
from printed import Piece
from timing import Q

PLAYERS = ["violin 1", "violin 2", "viola", "cello"]
CLEFS = {"G2": "treble", "C3": "alto", "C4": "tenor", "F4": "bass"}
EXTRAS = dict(
    print="the printed notes it takes, each [start, value in 256ths of a whole note, its tuplet, beamed to the next]. A tuplet is given at its first note, as [notes, in the time of, pieces, number shown]",
    hold="1 when it is tied to the next row", art="the signs on it, joined by +", dyn="its loudness mark", stress="a mark such as sf", tech="how it is played",
    slur="start or stop", hair="cresc, dim or stop", words="what is written over it", trill="the accidental over its trill", graces="the grace notes before it, each [pitches, value, slashed]",
)
LEVELS = {"pppp", "ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"}
# Marks for one note alone, or for a loud start that drops at once.
STRESSED = {"sf", "sfz", "fz", "rf", "rfz", "sffz", "sfzp", "fp", "sfp", "sfpp", "fzp"}
# The signs the page draws on a note, by their MusicXML names.
SIGNS = {
    "staccato": ["staccato"], "staccatissimo": ["wedge"], "spiccato": ["wedge"], "accent": ["accent"], "strong-accent": ["marcato"], "tenuto": ["tenuto"],
    "detached-legato": ["staccato", "tenuto"], "breath-mark": ["breath"], "fermata": ["fermata"], "arpeggiate": ["arpeggio"],
    "trill-mark": ["trill"], "turn": ["turn"], "delayed-turn": ["turn"], "inverted-turn": ["inverted turn"], "mordent": ["mordent"], "inverted-mordent": ["inverted mordent"],
    "up-bow": ["up bow"], "down-bow": ["down bow"], "open-string": ["open"], "open": ["open"], "harmonic": ["open"], "thumb-position": ["thumb"], "snap-pizzicato": ["snap"], "stopped": ["plus"],
}
# These say nothing of their own: a tremolo and an accidental are read elsewhere, and a wavy line only goes with its trill.
ELSEWHERE = {"tremolo", "accidental-mark", "wavy-line"}
OVER_TRILL = {"sharp": "#", "flat": "b", "natural": "♮"}
TECHNIQUES = [(re.compile(r"\bpizz.*damp|\bdamp.*pizz", re.I), "damped pizzicato"), (re.compile(r"\bpizz", re.I), "pizzicato"), (re.compile(r"\barco\b", re.I), "arco")]
KINDS = {
    "major": "", "minor": "m", "power": "5", "major-sixth": "6", "minor-sixth": "m6", "dominant": "7", "major-seventh": "maj7",
    "minor-seventh": "m7", "major-minor": "m(maj7)", "half-diminished": "m7b5", "diminished": "dim", "diminished-seventh": "dim7",
    "augmented": "aug", "suspended-second": "sus2", "suspended-fourth": "sus4", "dominant-ninth": "9", "major-ninth": "maj9",
    "minor-ninth": "m9", "dominant-11th": "11", "dominant-13th": "13",
}
ADDED = {("major", "9", "0"): "add9", ("minor", "9", "0"): "madd9", ("suspended-fourth", "7", "-1"): "7sus4", ("dominant", "9", "-1"): "7b9", ("dominant", "9", "1"): "7#9"}


class Unreadable(ValueError):
    """The file can't be shown, for the reason given."""


def root(path):
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as box:
            inside = ElementTree.fromstring(box.read("META-INF/container.xml")).find(".//{*}rootfile").get("full-path")
            return ElementTree.fromstring(box.read(inside))
    try:
        return ElementTree.parse(path).getroot()
    except ElementTree.ParseError as error:
        raise Unreadable(f"It isn't MusicXML ({error}).") from error


def accidental(alter):
    steps = float(alter or 0)
    if steps != int(steps):
        raise Unreadable("It has quarter tones, which the deck can't show.")
    return "#" * int(steps) if steps > 0 else "b" * -int(steps)


def pitch_of(note):
    pitch = note.find("pitch")
    return pitch.findtext("step") + accidental(pitch.findtext("alter")) + pitch.findtext("octave")


def units(length):
    return round(length * Q)


class Note:
    """One note, chord or rest as it is printed. Places and lengths are fractions of a quarter note, from the start of the bar."""

    def __init__(self, x, length, pieces=()):
        self.x, self.length, self.pieces = x, length, list(pieces)
        self.pitches, self.held, self.came = [], set(), set()
        self.art, self.dyn, self.stress, self.slurs, self.hairpins, self.words, self.graces = [], "", "", [], [], [], []
        self.strokes, self.shared, self.crossed, self.over_trill = 0, "", False, ""

    @property
    def end(self):
        return self.x + self.length

    @property
    def marked(self):
        return bool(self.art or self.dyn or self.stress or self.slurs or self.hairpins or self.words or self.strokes or self.graces)

    def again(self):
        """A copy to change, for a bar that is played more than once."""
        twin = copy.copy(self)
        for name, value in vars(self).items():
            if isinstance(value, (list, set)):
                setattr(twin, name, value.copy())
        return twin


class Part:
    """Walks one player's part, bar by bar. What it finds about the order of the bars goes into `signs`, which the players share."""

    # Programs round the lengths of groups such as seven or eleven. Two places closer than this are one.
    CLOSE = Fraction(1, 40)

    def __init__(self, element, player, left_out, signs):
        self.element, self.player, self.left_out, self.signs = element, player, left_out, signs
        self.divisions, self.key, self.clef, self.meter, self.ending = 1, 0, "treble", "4/4", set()
        self.bars, self.keys, self.clefs, self.meters, self.lengths = [], [], [], [], []
        self.technique, self.chords, self.marks, self.tempos = [], [], [], []
        self.doubled = set()

    def fail(self, bar, why):
        raise Unreadable(f"Bar {bar}, {PLAYERS[self.player]}: {why}")

    def offset(self, node):
        """How far from its place in the file a sign belongs."""
        return Fraction(int(node.findtext("offset", "0")), self.divisions)

    def read(self):
        for bar, measure in enumerate(self.element.findall("measure"), 1):
            self.measure(bar, measure)
        return self

    def attributes(self, element):
        self.divisions = int(element.findtext("divisions", str(self.divisions)))
        self.key = int(element.findtext("key/fifths", str(self.key)))
        time, clef = element.find("time"), element.find("clef")
        if time is not None and time.findtext("beats"):
            self.meter = f"{time.findtext('beats')}/{time.findtext('beat-type')}"
        if clef is not None:
            name = clef.findtext("sign", "") + clef.findtext("line", "")
            if name not in CLEFS:
                raise Unreadable(f"The {PLAYERS[self.player]} has a clef the deck doesn't know ({name}).")
            self.clef = CLEFS[name]

    def measure(self, bar, measure):
        voices, waiting, at, longest, last, pending, clef, known = {}, {}, Fraction(0), Fraction(0), None, [], None, {Fraction(0)}
        for node in measure:
            if node.tag == "attributes":
                self.attributes(node)
                # One clef a bar. A change in the middle of a bar takes over in the next one.
                clef = clef or self.clef
            elif node.tag in ("backup", "forward"):
                at += Fraction(int(node.findtext("duration")), self.divisions) * (-1 if node.tag == "backup" else 1)
                at = min((place for place in known if abs(place - at) < self.CLOSE), key=lambda place: abs(place - at), default=at)
                longest = max(longest, at)
            elif node.tag == "direction":
                place = at + self.offset(node)
                pending += [(place, kind, value) for kind, value in self.direction(node, bar, place)]
                for sound in node.iter("sound"):
                    self.sound(sound, bar, place)
            elif node.tag == "sound":
                self.sound(node, bar, at)
            elif node.tag == "harmony":
                self.chords.append([bar, at + self.offset(node), self.chord(node, bar)])
            elif node.tag == "barline":
                self.barline(node, bar)
            elif node.tag == "note":
                voice, joined = node.findtext("voice", "1"), node.find("chord") is not None
                if node.find("grace") is not None:
                    self.grace(node, waiting.setdefault(voice, []), joined)
                    continue
                if not joined:
                    last = self.timed(node, at)
                    voices.setdefault(voice, []).append(last)
                    last.graces = waiting.pop(voice, [])
                    at = last.end
                    known.add(at)
                    longest = max(longest, at)
                self.note(node, last, bar)
        for line in voices.values():
            for note in line:
                tie_graces(note)
        self.signs[bar - 1].endings |= self.ending
        if self.signs[bar - 1].closes_ending:
            self.ending = set()
        # Grace notes at the end of a bar belong to the first note of the next.
        self.bars.append((voices, pending, [grace for graces in waiting.values() for grace in graces]))
        self.lengths.append(longest)
        self.keys.append(self.key)
        self.clefs.append(clef or self.clef)
        self.meters.append(self.meter)

    def timed(self, node, at):
        """A note at its place, as long as its printed value says. The file's own count is used where the two differ, or where no value is given."""
        length, kind, change = Fraction(int(node.findtext("duration")), self.divisions), printed.TYPES.get(node.findtext("type")), node.find("time-modification")
        if kind is None or (node.find("rest") is not None and node.find("rest").get("measure") == "yes"):
            return Note(at, length)
        value = kind * (2 - Fraction(1, 2 ** len(node.findall("dot"))))
        piece = Piece(value, beamed=next((beam.text in ("begin", "continue") for beam in node.findall("beam") if beam.get("number", "1") == "1"), None))
        if change is not None and change.findtext("actual-notes") != change.findtext("normal-notes"):
            piece.ratio = (int(change.findtext("actual-notes")), int(change.findtext("normal-notes")))
        for group in node.findall("notations/tuplet"):
            piece.opens |= group.get("type") == "start"
            piece.closes |= group.get("type") == "stop"
            if group.get("type") == "start" and piece.label != "":
                piece.label = "" if group.get("show-number") == "none" else group.findtext("tuplet-actual/tuplet-number")
        return Note(at, piece.length, [piece]) if abs(piece.length - length) < min(self.CLOSE, Fraction(2, self.divisions)) else Note(at, length)

    def grace(self, node, graces, joined):
        if node.find("pitch") is None:
            return
        if joined and graces:
            graces[-1][0].append(pitch_of(node))
            self.left_out["grace note under another (played, but only the top one is shown)"] += 1
        else:
            graces.append([[pitch_of(node)], printed.TYPES.get(node.findtext("type"), printed.TYPES["eighth"]), node.find("grace").get("slash") == "yes", [(slur.get("type"), slur.get("number", "1")) for slur in node.iter("slur")]])

    def barline(self, node, bar):
        sign = self.signs[bar - 1]
        repeat, ending, style = node.find("repeat"), node.find("ending"), node.findtext("bar-style")
        if repeat is not None and repeat.get("direction") == "forward":
            sign.forward = True
        elif repeat is not None:
            sign.backward = int(repeat.get("times", "2"))
        elif node.get("location", "right") == "right" and style in ("light-light", "light-heavy"):
            sign.style = {"light-light": "double", "light-heavy": "final"}[style]
        if ending is not None:
            numbers = {int(number) for number in re.findall(r"\d+", ending.get("number", ""))} - {0}
            if ending.get("type") == "start" and numbers:
                self.ending, sign.opens_ending = numbers, " ".join((ending.text or "").split()) or ", ".join(map(str, sorted(numbers))) + "."
            elif ending.get("type") in ("stop", "discontinue"):
                sign.closes_ending = True

    def sound(self, node, bar, place):
        if node.get("tempo"):
            self.tempos.append([bar, place, float(node.get("tempo"))])
        for name in ("segno", "coda", "tocoda", "fine", "dacapo", "dalsegno"):
            if node.get(name):
                setattr(self.signs[bar - 1], name, True)

    def direction(self, node, bar, place):
        found = []
        for sign in node.findall("direction-type/*"):
            if sign.tag == "dynamics":
                for level in sign:
                    text = said(level)
                    if level.tag != "other-dynamics":
                        found.append(("dynamic", level.tag))
                    elif text:
                        # Programs put words such as "dolce" here too.
                        found.append(("dynamic" if text in LEVELS or text in STRESSED else "words", text))
            elif sign.tag == "wedge" and sign.get("type") in ("crescendo", "diminuendo", "stop"):
                found.append(("hairpin", {"crescendo": "cresc", "diminuendo": "dim", "stop": "stop"}[sign.get("type")]))
            elif sign.tag == "words":
                words = said(sign)
                technique = next((name for pattern, name in TECHNIQUES if pattern.search(words)), None)
                jumps = [name for name, pattern in repeats.WORDS if pattern.search(words)]
                for name in jumps:
                    setattr(self.signs[bar - 1], name, True)
                if technique:
                    self.technique.append((bar, place, technique))
                elif words:
                    found.append(("jump" if jumps else "words", words))
            elif sign.tag in ("segno", "coda"):
                setattr(self.signs[bar - 1], sign.tag, True)
                found.append(("sign", sign.tag))
            elif sign.tag == "rehearsal":
                self.marks.append([bar, place, said(sign)])
            elif sign.tag == "octave-shift" and sign.get("type") in ("up", "down"):
                self.left_out["octave line (shown at the pitch that sounds)"] += 1
        return found

    def chord(self, node, bar):
        kind, name = node.find("kind"), lambda tag: node.findtext(f"{tag}/{tag}-step") + accidental(node.findtext(f"{tag}/{tag}-alter"))
        if kind is None or kind.text == "none":
            return "N.C."
        degree = node.find("degree")
        added = degree is not None and ADDED.get((kind.text, degree.findtext("degree-value"), degree.findtext("degree-alter", "0")))
        if kind.text not in KINDS:
            self.fail(bar, f"it has a chord the deck can't name ({kind.text}).")
        return name("root") + (added or KINDS[kind.text]) + ("/" + name("bass") if node.find("bass") is not None else "")

    def note(self, node, note, bar):
        ties = {tie.get("type") for tie in node.findall("tie")}
        if node.find("pitch") is not None:
            pitch = pitch_of(node)
            if pitch not in note.pitches:
                note.pitches.append(pitch)
            note.held |= {pitch} if "start" in ties else set()
            note.came |= {pitch} if "stop" in ties else set()
        elif node.find("unpitched") is not None:
            self.fail(bar, "it has a note without a pitch.")
        note.crossed |= node.findtext("notehead") == "x"
        for sign in node.findall("notations/*"):
            if sign.tag == "slur" and sign.get("type") in ("start", "stop"):
                note.slurs.append((sign.get("type"), sign.get("number", "1")))
            elif sign.tag in ("articulations", "ornaments", "technical"):
                for mark in sign:
                    self.sign(mark, note)
            elif sign.tag == "other-notation" and (sign.text or "").startswith("bend down"):
                note.art.append("bend down")
            elif sign.tag not in ("slur", "tied", "tuplet"):
                self.sign(sign, note)

    def sign(self, mark, note):
        if mark.tag in SIGNS:
            note.art += [name for name in SIGNS[mark.tag] if name not in note.art]
        elif mark.tag == "tremolo":
            note.strokes, note.shared = int(mark.text or 3), mark.get("type", "single").replace("single", "")
        elif mark.tag == "accidental-mark" and mark.text in OVER_TRILL:
            note.over_trill = OVER_TRILL[mark.text]
        elif mark.tag not in ELSEWHERE:
            self.left_out[mark.tag.replace("-", " ")] += 1


def said(node):
    """The words in a sign, without the markup and private letters some programs leave in."""
    return " ".join(re.sub(r"<[^>]*>|[\ue000-\uf8ff]", "", node.text or "").split())


def tie_graces(note):
    """A slur from a grace note to its own note is always drawn, so only one that goes further is kept."""
    for grace in note.graces:
        for kind, number in grace[3]:
            if kind == "stop":
                note.slurs.insert(0, (kind, number))
            elif ("stop", number) in note.slurs:
                note.slurs.remove(("stop", number))
            else:
                note.slurs.append((kind, number))
        grace[3] = []


def one_line(part, bar, length):
    """A player's bar as notes that follow each other. Where two voices sound at once, they become chords."""
    voices = part.bars[bar - 1][0]
    sounding = [line for line in ([n for n in line if n.length] for _, line in sorted(voices.items())) if any(n.pitches for n in line)]
    if len(sounding) > 1:
        part.doubled.add(bar)
        try:
            return filled(part, bar, merged(sounding, length), length)
        except printed.Unprintable:
            part.left_out["second voice whose rhythm doesn't fit the first (left out)"] += 1
            sounding = [max(sounding, key=len)]
    try:
        # A silent bar is one rest, unless a sign such as a fermata is over it.
        line = sounding[0] if sounding else next((line for line in voices.values() if any(note.marked for note in line)), [])
        return filled(part, bar, [note.again() for note in line], length)
    except printed.Unprintable:
        part.fail(bar, "a note or a gap there has no printed value, and its length fits none. Give each note a <type>, and rests for the gaps.")


def merged(lines, length):
    """Several voices as one line of chords, printed in the rhythm of the busiest voice when it has every change in it."""
    edges = sorted({Fraction(0), length, *(x for line in lines for n in line for x in (n.x, n.end))})
    lead = next(({n.x: n for n in line} for line in lines if {x for n in line for x in (n.x, n.end)} == set(edges)), {})
    out = []
    for x, end in zip(edges, edges[1:]):
        here = [n for line in lines for n in line if n.x <= x < n.end and n.pitches]
        note = Note(x, end - x, lead[x].pieces if x in lead else ())
        for n in here:
            note.pitches += [p for p in n.pitches if p not in note.pitches]
            note.held |= set(n.pitches) if n.end > end else n.held
            note.came |= set(n.pitches) if n.x < x else n.came
            if n.x == x:
                note.art += [a for a in n.art if a not in note.art]
                note.slurs += [s for s in n.slurs if s[0] == "start"]
                note.graces, note.strokes, note.shared, note.over_trill = note.graces or n.graces, note.strokes or n.strokes, note.shared or n.shared, note.over_trill or n.over_trill
            if n.end == end:
                note.slurs += [s for s in n.slurs if s[0] == "stop"]
        out.append(note)
    return out


def filled(part, bar, line, length):
    """The line with a rest in each gap, and with printed values for whatever has none."""
    out, x = [], Fraction(0)
    for note in sorted(line, key=lambda n: n.x):
        if note.x < x:
            part.fail(bar, "its notes overlap.")
        if note.x > x:
            out.append(Note(x, note.x - x))
        out.append(note)
        x = note.end
    if x < length:
        out.append(Note(x, length - x))
    bare = [note for note in out if not note.pieces]
    for before, note in zip([None, *out], out):
        ratio = before and before.pieces and before.pieces[-1].ratio
        if note in bare and ratio and not printed.is_plain(note.length) and note.length * ratio[0] / ratio[1] in printed.PLAIN:
            # A gap inside a tuplet, where the file has hidden a rest.
            note.pieces = [Piece(note.length * ratio[0] / ratio[1], ratio)]
    bare = [note for note in out if not note.pieces]
    starts = printed.triplet_starts({x for note in bare for x in (note.x, note.end)})
    for note in bare:
        note.pieces = [Piece(length)] if note.length == length and not note.pitches else printed.spell(note.x, note.end, not note.pitches, length, starts)
    return out


def repeated(notes):
    """Strokes that are shorthand, written out: one or two through a stem for repeated notes, and any number between two notes, which take turns."""
    out, i = [], 0
    while i < len(notes):
        pair = notes[i : i + 2] if notes[i].shared == "start" and i + 1 < len(notes) and notes[i + 1].shared == "stop" else notes[i : i + 1]
        out += turns(pair) if pair[0].strokes and (len(pair) == 2 or pair[0].strokes < 3) else pair
        i += len(pair)
    return out


def turns(notes):
    """One note or two, played over and over for as long as they are written. One stroke means eighths on any note from a quarter up."""
    first, last, length = notes[0], notes[-1], sum(note.length for note in notes)
    ratio = first.pieces[0].ratio if len(notes) == 1 else None
    shape = first.pieces[0].value
    plain = next((value for value in printed.TYPES.values() if value <= shape), shape)
    each = min(plain, Fraction(1)) / 2 ** first.strokes
    count = length / Piece(each, ratio).length
    if not first.pitches or count.denominator != 1 or each < printed.SHORTEST:
        return notes
    out = []
    for i in range(int(count)):
        note, piece = notes[i % len(notes)], Piece(each, ratio, opens=i == 0 and bool(ratio), closes=i == count - 1 and bool(ratio))
        stroke = Note(first.x + i * piece.length, piece.length, [piece])
        stroke.pitches, stroke.art, stroke.crossed = note.pitches, [a for a in note.art if a == "staccato" or i < len(notes)], note.crossed
        out.append(stroke)
    for name in ("dyn", "stress", "words", "hairpins", "came", "graces"):
        setattr(out[0], name, getattr(first, name))
    out[-1].held = last.held if len(notes) == 1 else set()
    out[0].slurs = [s for note in notes for s in note.slurs if s[0] == "start"]
    out[-1].slurs = out[-1].slurs + [s for note in notes for s in note.slurs if s[0] == "stop"]
    return out


def joined(notes):
    """Put back together what was only split to be printed, so that two programs' ways of writing one rhythm look the same."""
    out = []
    for note in notes:
        last = out[-1] if out else None
        if last and not note.marked and not last.strokes and (
            (not note.pitches and not last.pitches)
            or (note.pitches and set(note.pitches) == set(last.pitches) == last.held == note.came and last.crossed == note.crossed)
        ):
            last.length, last.held, last.pieces = last.length + note.length, note.held, last.pieces + note.pieces
        elif last and only_ends_slur(last, note):
            last.length, last.held, last.slurs, last.pieces = last.length + note.length, note.held, last.slurs + note.slurs, last.pieces + note.pieces
        else:
            out.append(note)
    return out


def only_ends_slur(last, note):
    """Whether a note is the tied half of the one before it, with the end of a slur on it and nothing else."""
    other_marks = note.art or note.dyn or note.stress or note.hairpins or note.words or note.graces or note.strokes or last.strokes
    opens_slur = any(kind == "start" for kind, _ in note.slurs + last.slurs)
    return note.pitches and note.slurs and not other_marks and not opens_slur and set(note.pitches) == set(last.pitches) == last.held == note.came


def place_directions(part, bar, notes, length):
    """Give each loudness mark, hairpin end and word to the note at its place, or to the next one. What is left goes to the next bar."""
    carried = []
    for place, kind, value in part.bars[bar - 1][1]:
        note = next((n for n in notes if n.x >= place), None) if place < length else None
        if kind in ("dynamic", "words") and note and not note.pitches:
            note = next((n for n in notes if n.x >= place and n.pitches), note)
        if note is None and kind in ("dynamic", "jump", "sign"):
            note = notes[-1]
        if note is None:
            carried.append((kind, value))
        else:
            put(part, note, kind, value)
    return carried


def put(part, note, kind, value):
    if kind == "hairpin":
        note.hairpins.append(value)
    elif kind in ("words", "jump"):
        note.words.append(value)
    elif kind == "sign":
        note.art.append(value)
    elif value in LEVELS:
        note.dyn = value
    elif value in STRESSED:
        note.stress = value
    elif value:
        part.left_out[f"loudness mark “{value}”"] += 1


def pair_slurs(line):
    """Every slur as a start and a stop, one after another. A start also ends the slur before it. A slur inside another is left out."""
    opened, spans = {}, []
    for i, note in enumerate(line):
        for kind, number in sorted(note.slurs, key=lambda s: s[0] == "start"):
            if kind == "stop" and number in opened:
                spans.append((opened.pop(number), i))
            elif kind == "start":
                opened[number] = i
    words, ends, kept, inside = {}, set(), [], 0
    # A few files hang the end of a slur on a rest. It belongs to the nearest note under the slur.
    sounding = [[i for i in range(a, z + 1) if line[i].pitches] or [a] for a, z in spans]
    for a, z in sorted(((under[0], under[-1]) for under in sounding), key=lambda s: (s[0], -s[1])):
        if a == z or (kept and a < kept[-1][1]):
            inside += a != z
            continue
        kept.append((a, z))
        ends.add(z)
        words[a] = "start"
    # A slur that starts where another ends needs no stop of its own there.
    return {**dict.fromkeys(ends, "stop"), **words}, inside


def pair_hairpins(line):
    """Every hairpin as where it opens and where it stops, and how many had no room. A row holds one word, and a new hairpin ends the one before."""
    words, opened, dropped = {}, None, 0
    for i, note in enumerate(line):
        for word in note.hairpins:
            if word == "stop":
                if opened is not None and opened != i:
                    words[i] = "stop"
                elif opened is not None:
                    # It opens and closes over one note, so it runs to the next.
                    if i + 1 < len(line):
                        words[i + 1] = "stop"
                    else:
                        words.pop(opened)
                        dropped += 1
                opened = None
            else:
                if opened is not None and words[opened] == word and not note.dyn:
                    continue
                words[i], opened = word, i
    if opened is not None:
        if opened == len(line) - 1:
            words.pop(opened)
            dropped += 1
        else:
            words[len(line) - 1] = "stop"
    # A stop that a later opening has overwritten is fine. One with nothing open before it isn't.
    going = None
    for i in sorted(words):
        if words[i] == "stop":
            if going is None:
                words.pop(i)
            going = None
        elif going == words[i] and not line[i].dyn:
            words.pop(i)
        else:
            going = words[i]
    return words, dropped


def printed_as(notes, bar_length, meter):
    """How each note of a bar is printed, as EXTRAS describes it."""
    if len(notes) == 1 and not notes[0].pitches:
        notes[0].pieces = [Piece(bar_length)]
    pieces = [(note, piece) for note in notes for piece in note.pieces]
    places, x = [], Fraction(0)
    for note in notes:
        x = note.x
        for piece in note.pieces:
            places.append(x)
            x += piece.length
    printed.beam([(x, piece, bool(note.pitches)) for x, (note, piece) in zip(places, pieces)], meter)
    groups = printed.tuplets([shown(piece) for _, piece in pieces])
    out = {id(note): [] for note in notes}
    for i, (x, (note, piece)) in enumerate(zip(places, pieces)):
        entry = [units(x), float(shown(piece).value * 64), groups.get(i, 0), int(bool(piece.beamed))]
        entry[1] = int(entry[1]) if entry[1] == int(entry[1]) else entry[1]
        while len(entry) > 2 and not entry[-1]:
            entry.pop()
        out[id(note)].append(entry)
    return [out[id(note)] for note in notes]


def shown(piece):
    """A piece as the page can draw it. One under a 64th is drawn as a 64th in a group with no number, which takes the right time."""
    if piece.value >= printed.SHORTEST:
        return piece
    count, time = piece.ratio or (1, 1)
    return Piece(printed.SHORTEST, (int(count * printed.SHORTEST / piece.value), time), piece.opens, piece.closes, "")


def rows(part, order, lengths, left_out):
    """All of a player's rows, in the order the bars are played."""
    line, carried, graces = [], [], []
    for bar, written in enumerate(order, 1):
        length = lengths[written]
        notes = one_line(part, written + 1, length)
        notes[0].graces = graces + notes[0].graces
        graces = part.bars[written][2]
        for kind, value in carried:
            put(part, notes[0], kind, value)
        carried = place_directions(part, written + 1, notes, length)
        notes = joined(repeated(notes))
        line += [(bar, written, note, shape) for note, shape in zip(notes, printed_as(notes, length, part.meters[written]))]
    notes = [note for _, _, note, _ in line]
    slurs, inside = pair_slurs(notes)
    hairpins, dropped = pair_hairpins(notes)
    for what, count in (("slur inside another", inside), ("hairpin under the last note", dropped), ("grace note at the very end", len(graces))):
        if count:
            left_out[what] += count
    technique, out = sorted(part.technique, key=lambda t: t[:2]), []
    for i, (bar, written, note, shape) in enumerate(line):
        plain = next((name for at, x, name in reversed(technique) if (at, x) <= (written + 1, note.x)), "arco")
        more = dict(
            print=shape, hold=int(bool(note.held)), art="+".join(note.art), dyn=note.dyn, stress=note.stress,
            tech="" if not note.pitches else "tremolo" if note.strokes else "damped pizzicato" if note.crossed else plain,
            slur=slurs.get(i, ""), hair=hairpins.get(i, ""), words=", ".join(note.words), trill=note.over_trill, graces=[[chord_of(pitches), int(value * 64), int(slashed)] for pitches, value, slashed, _ in note.graces],
        )
        start = units(note.x)
        out.append([bar, start, units(note.end) - start, part.player, chord_of(note.pitches), {name: value for name, value in more.items() if value}])
    return out


def height(name):
    return (int(name[-1]) + 1) * 12 + {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[name[0]] + name.count("#") - name.count("b")


def chord_of(pitches):
    """Pitches that sound together as one name, from the lowest up."""
    return "+".join(sorted(pitches, key=height))


class Score:
    """A quartet as it is written."""

    def __init__(self, title, parts, signs, left_out):
        self.title, self.parts, self.signs, self.found = title, parts, signs, left_out
        first = parts[0]
        self.keys, self.meters, self.clefs = first.keys, first.meters, [part.clefs for part in parts]
        self.lengths = [max(part.lengths[b] for part in parts) or silent(first.meters[b]) for b in range(len(first.bars))]
        self.bars = [units(length) for length in self.lengths]

    def played(self, order=None):
        """Everything the page needs, with the bars in the order they are played. That is the order they are written in when none is given."""
        order, left_out = range(len(self.bars)) if order is None else order, Counter(self.found)
        for part in self.parts:
            part.left_out, part.doubled = left_out, set()
        notes = [row for part in self.parts for row in rows(part, order, self.lengths, left_out)]
        doubled = set().union(*(part.doubled for part in self.parts))
        if doubled:
            left_out["bar with two voices in one part (shown as chords)"] = len(doubled)
        bars = [self.bars[b] for b in order]
        times = [0, *accumulate(bars)]
        place = lambda signs: sorted([times[i] + units(x), value] for i, b in enumerate(order) for bar, x, value in signs if bar == b + 1)  # noqa: E731
        every = lambda name: [sign for part in self.parts for sign in getattr(part, name)]  # noqa: E731
        return dict(
            title=self.title, bars=bars, numbers=[b + 1 for b in order], barlines=[barline(self.signs[b]) for b in order],
            meters=[self.meters[b] for b in order], keys=[self.keys[b] for b in order], clefs=[[clefs[b] for b in order] for clefs in self.clefs], rows=notes,
            chords=place(every("chords")), marks=place([mark for mark in every("marks") if mark[2]]), tempos=place(every("tempos")), left_out=dict(left_out),
        )


def barline(sign):
    """What stands at the ends of a bar, or nothing when both are plain."""
    found = dict(forward=sign.forward, backward=bool(sign.backward), style=sign.style, ending=sign.opens_ending, closes=sign.closes_ending)
    return {name: value for name, value in found.items() if value}


def silent(meter):
    """The length of a bar where the file has nothing at all."""
    beats, kind = meter.split("/")
    return Fraction(sum(map(int, beats.split("+"))) * 4, int(kind))


def read(path):
    score = root(path)
    if score.tag != "score-partwise":
        raise Unreadable("It isn't a partwise MusicXML file, which is the kind notation programs export.")
    parts = score.findall("part")
    if len(parts) != 4:
        raise Unreadable(f"It has {len(parts)} part{'s' * (len(parts) != 1)}. The deck takes a string quartet, with one part for each player.")
    left_out, signs = Counter(), [repeats.Signs() for _ in range(max(len(part.findall("measure")) for part in parts))]
    players = [Part(element, p, left_out, signs).read() for p, element in enumerate(parts)]
    if len({len(part.bars) for part in players}) != 1:
        raise Unreadable("Its four parts don't have the same number of bars.")
    if any(part.keys != players[0].keys for part in players):
        raise Unreadable("Its players aren't all in one key signature.")
    title = score.findtext("movement-title") or score.findtext("work/work-title") or ""
    return Score(" ".join(title.split()), players, signs, left_out)
