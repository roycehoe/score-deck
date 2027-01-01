"""Reads a string quartet out of a MusicXML file, plain or compressed.

`read(path)` gives what the page draws and plays. A note is a row:

    [bar, start, length, player, pitches, held, articulation, loudness, technique, slur, hairpin, words]

Bars count from 1 from the first bar in the file. Starts and lengths are in units, 24 to a quarter note.
`left_out` counts the signs the desk can't show, so that whoever opens the file can be told.
"""

import re
import zipfile
from collections import Counter
from fractions import Fraction
from xml.etree import ElementTree

Q = 24
PLAYERS = ["violin 1", "violin 2", "viola", "cello"]
CLEFS = {"G2": "treble", "C3": "alto", "C4": "tenor", "F4": "bass"}
LEVELS = {"pppp", "ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"}
# A loud start that drops at once, and a single stressed note. The desk shows them with the signs it has.
SUDDEN = {"fp": "p", "sfp": "p", "sfpp": "pp", "fzp": "p"}
STRESSED = {"sf", "sfz", "fz", "rf", "rfz", "sffz", "sfzp"}
ARTICULATIONS = {
    "staccato": ["staccato"], "staccatissimo": ["staccato"], "spiccato": ["staccato"], "accent": ["accent"],
    "strong-accent": ["accent"], "tenuto": ["tenuto"], "detached-legato": ["staccato", "tenuto"],
}
TYPES = {"whole": 96, "half": 48, "quarter": 24, "eighth": 12, "16th": 6, "32nd": 3}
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
        raise Unreadable("It has quarter tones, which the desk can't show.")
    return "#" * int(steps) if steps > 0 else "b" * -int(steps)


def pitch_of(note):
    pitch = note.find("pitch")
    return pitch.findtext("step") + accidental(pitch.findtext("alter")) + pitch.findtext("octave")


class Note:
    """One note, chord or rest as it is printed."""

    def __init__(self, x, length):
        self.x, self.length = x, length
        self.pitches, self.held, self.came = [], set(), set()
        self.art, self.dyn, self.slurs, self.hairpins, self.words = [], "", [], [], []
        self.tremolo, self.crossed, self.undotted = 0, False, length

    @property
    def end(self):
        return self.x + self.length

    @property
    def marked(self):
        return bool(self.art or self.dyn or self.slurs or self.hairpins or self.words or self.tremolo)


class Part:
    """Walks one player's part, bar by bar."""

    def __init__(self, element, player, left_out):
        self.element, self.player, self.left_out = element, player, left_out
        self.divisions, self.key, self.clef, self.meter = 1, 0, "treble", "4/4"
        self.bars, self.keys, self.clefs, self.meters, self.lengths = [], [], [], [], []
        self.technique, self.chords, self.marks, self.tempos = [], [], [], []
        self.doubled = set()

    def fail(self, bar, why):
        raise Unreadable(f"Bar {bar}, {PLAYERS[self.player]}: {why}")

    def units(self, text, bar):
        value = Fraction(int(text) * Q, self.divisions)
        if value.denominator != 1:
            self.fail(bar, "it has a rhythm the desk can't show yet, such as a group of five or a 64th note.")
        return int(value)

    def offset(self, node, bar):
        """How far from its place in the file a sign belongs."""
        return self.units(node.findtext("offset", "0"), bar)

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
                raise Unreadable(f"The {PLAYERS[self.player]} has a clef the desk doesn't know ({name}).")
            self.clef = CLEFS[name]

    def measure(self, bar, measure):
        voices, at, longest, last, pending, clef = {}, 0, 0, None, [], None
        for node in measure:
            if node.tag == "attributes":
                self.attributes(node)
                # One clef a bar. A change in the middle of a bar takes over in the next one.
                clef = clef or self.clef
            elif node.tag in ("backup", "forward"):
                at += self.units(node.findtext("duration"), bar) * (-1 if node.tag == "backup" else 1)
                longest = max(longest, at)
            elif node.tag == "direction":
                place = at + self.offset(node, bar)
                pending += [(place, kind, value) for kind, value in self.direction(node, bar, place)]
                self.tempos += [[bar, place, float(sound.get("tempo"))] for sound in node.iter("sound") if sound.get("tempo")]
            elif node.tag == "sound" and node.get("tempo"):
                self.tempos.append([bar, at, float(node.get("tempo"))])
            elif node.tag == "harmony":
                self.chords.append([bar, at + self.offset(node, bar), self.chord(node, bar)])
            elif node.tag == "note":
                if node.find("grace") is not None:
                    self.left_out["grace note"] += 1
                    continue
                length, joined = self.units(node.findtext("duration"), bar), node.find("chord") is not None
                if not joined:
                    last = Note(at, length)
                    voices.setdefault(node.findtext("voice", "1"), []).append(last)
                    at += length
                    longest = max(longest, at)
                self.note(node, last, bar)
        if any(mark.tag == "repeat" for mark in measure.iter("repeat")):
            self.left_out["repeat sign"] += 1
        self.bars.append((voices, pending))
        self.lengths.append(longest)
        self.keys.append(self.key)
        self.clefs.append(clef or self.clef)
        self.meters.append(self.meter)

    def direction(self, node, bar, place):
        found = []
        for sign in node.findall("direction-type/*"):
            if sign.tag == "dynamics":
                for level in sign:
                    text = " ".join((level.text or "").split())
                    if level.tag != "other-dynamics":
                        found.append(("dynamic", level.tag))
                    elif text:
                        # Programs put words such as "dolce" here too.
                        found.append(("dynamic" if text in LEVELS or text in SUDDEN or text in STRESSED else "words", text))
            elif sign.tag == "wedge" and sign.get("type") in ("crescendo", "diminuendo", "stop"):
                found.append(("hairpin", {"crescendo": "cresc", "diminuendo": "dim", "stop": "stop"}[sign.get("type")]))
            elif sign.tag == "words":
                words = " ".join((sign.text or "").split())
                technique = next((name for pattern, name in TECHNIQUES if pattern.search(words)), None)
                if technique:
                    self.technique.append((bar, place, technique))
                elif words:
                    found.append(("words", words))
            elif sign.tag == "rehearsal":
                self.marks.append([bar, place, " ".join((sign.text or "").split())])
        return found

    def chord(self, node, bar):
        kind, name = node.find("kind"), lambda tag: node.findtext(f"{tag}/{tag}-step") + accidental(node.findtext(f"{tag}/{tag}-alter"))
        if kind is None or kind.text == "none":
            return "N.C."
        degree = node.find("degree")
        added = degree is not None and ADDED.get((kind.text, degree.findtext("degree-value"), degree.findtext("degree-alter", "0")))
        if kind.text not in KINDS:
            self.fail(bar, f"it has a chord the desk can't name ({kind.text}).")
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
        note.undotted = TYPES.get(node.findtext("type"), note.length)
        note.crossed |= node.findtext("notehead") == "x"
        for notations in node.findall("notations"):
            for sign in notations:
                if sign.tag == "slur" and sign.get("type") in ("start", "stop"):
                    note.slurs.append((sign.get("type"), sign.get("number", "1")))
                elif sign.tag == "articulations":
                    for mark in sign:
                        if mark.tag in ARTICULATIONS:
                            note.art += [name for name in ARTICULATIONS[mark.tag] if name not in note.art]
                        else:
                            self.left_out[mark.tag.replace("-", " ")] += 1
                elif sign.tag == "ornaments":
                    for mark in sign:
                        if mark.tag == "tremolo" and mark.get("type", "single") == "single":
                            note.tremolo = int(mark.text or 3)
                        elif mark.tag in ("trill-mark", "turn", "mordent", "inverted-mordent", "inverted-turn", "tremolo"):
                            self.left_out[{"trill-mark": "trill", "tremolo": "tremolo between two notes"}.get(mark.tag, mark.tag.replace("-", " "))] += 1
                elif sign.tag in ("fermata", "arpeggiate", "glissando", "slide"):
                    self.left_out[sign.tag] += 1
                elif sign.tag == "other-notation" and (sign.text or "").startswith("bend down"):
                    note.art = ["bend down"]


def one_line(part, bar, length):
    """A player's bar as notes that follow each other. Where two voices sound at once, they become chords."""
    voices, _ = part.bars[bar - 1]
    lines = [[n for n in line if n.length] for _, line in sorted(voices.items())]
    sounding = [line for line in lines if any(n.pitches for n in line)]
    if len(sounding) > 1:
        part.doubled.add(bar)
        edges = sorted({0, length, *(x for line in sounding for n in line for x in (n.x, n.end))})
        merged = []
        for x, end in zip(edges, edges[1:]):
            here = [n for line in sounding for n in line if n.x <= x < n.end and n.pitches]
            note = Note(x, end - x)
            for n in here:
                note.pitches += [p for p in n.pitches if p not in note.pitches]
                note.held |= set(n.pitches) if n.end > end else n.held
                note.came |= set(n.pitches) if n.x < x else n.came
                if n.x == x:
                    note.art += [a for a in n.art if a not in note.art]
                    note.slurs += [s for s in n.slurs if s[0] == "start"]
                if n.end == end:
                    note.slurs += [s for s in n.slurs if s[0] == "stop"]
            merged.append(note)
        line = merged
    else:
        line = sounding[0] if sounding else []
    filled, x = [], 0
    for note in sorted(line, key=lambda n: n.x):
        if note.x < x:
            part.fail(bar, "its notes overlap.")
        if note.x > x:
            filled.append(Note(x, note.x - x))
        filled.append(note)
        x = note.end
    if x < length:
        filled.append(Note(x, length - x))
    return filled


def repeated(note):
    """A note with one or two strokes through its stem is a shorthand for repeated notes. Three or more make a tremolo."""
    if not note.tremolo or note.tremolo > 2 or not note.pitches:
        return [note]
    # One stroke means eighths on any note from a quarter up.
    each = min(note.undotted, Q) // 2 ** note.tremolo
    if each < 3 or note.length % each:
        return [note]
    out = []
    for x in range(note.x, note.end, each):
        copy = Note(x, each)
        copy.pitches, copy.art, copy.crossed = note.pitches, [a for a in note.art if a == "staccato" or x == note.x], note.crossed
        out.append(copy)
    first, last = out[0], out[-1]
    first.dyn, first.words, first.hairpins, first.came, last.held = note.dyn, note.words, note.hairpins, note.came, note.held
    first.slurs, last.slurs = [s for s in note.slurs if s[0] == "start"], last.slurs + [s for s in note.slurs if s[0] == "stop"]
    return out


def joined(notes):
    """Put back together what was only split to be printed, so that two programs' ways of writing one rhythm look the same."""
    out = []
    for note in notes:
        last = out[-1] if out else None
        if last and not note.marked and not last.tremolo and (
            (not note.pitches and not last.pitches)
            or (note.pitches and set(note.pitches) == set(last.pitches) == last.held == note.came and last.crossed == note.crossed)
        ):
            last.length, last.held = last.length + note.length, note.held
        elif last and note.pitches and note.slurs and not (note.art or note.dyn or note.hairpins or note.words or note.tremolo or last.tremolo or any(s[0] == "start" for s in note.slurs)) and set(note.pitches) == set(last.pitches) == last.held == note.came and not any(s[0] == "start" for s in last.slurs):
            # A slur may end on the tied half of a note.
            last.length, last.held, last.slurs = last.length + note.length, note.held, last.slurs + note.slurs
        else:
            out.append(note)
    return out


def place_directions(part, bar, notes, length):
    """Give each loudness mark, hairpin end and word to the note at its place, or to the next one. What is left goes to the next bar."""
    carried = []
    for place, kind, value in part.bars[bar - 1][1]:
        note = next((n for n in notes if n.x >= place), None) if place < length else None
        if kind in ("dynamic", "words") and note and not note.pitches:
            note = next((n for n in notes if n.x >= place and n.pitches), note)
        if kind == "dynamic" and note is None:
            note = notes[-1]
        if note is None:
            carried.append((kind, value))
        else:
            put(part, note, kind, value)
    return carried


def put(part, note, kind, value):
    if kind == "hairpin":
        note.hairpins.append(value)
    elif kind == "words":
        note.words.append(value)
    elif value in LEVELS:
        note.dyn = value
    elif value in SUDDEN:
        note.dyn = SUDDEN[value]
        note.art += ["accent"] if "accent" not in note.art else []
        part.left_out[f"{value} (shown as {SUDDEN[value]} with an accent)"] += 1
    elif value in STRESSED:
        note.art += ["accent"] if "accent" not in note.art else []
        part.left_out[f"{value} (shown as an accent)"] += 1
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


def rows(part, lengths):
    """All of a player's rows, in order."""
    line, carried = [], []
    for bar, length in enumerate(lengths, 1):
        notes = one_line(part, bar, length)
        for kind, value in carried:
            put(part, notes[0], kind, value)
        carried = place_directions(part, bar, notes, length)
        line += [(bar, note) for note in joined([piece for note in notes for piece in repeated(note)])]
    notes = [note for _, note in line]
    slurs, inside = pair_slurs(notes)
    if inside:
        part.left_out["slur inside another"] += inside
    hairpins, dropped = pair_hairpins(notes)
    if dropped:
        part.left_out["hairpin under the last note"] += dropped
    techniques, technique, out = iter(sorted(part.technique, key=lambda t: t[:2])), "arco", []
    coming = next(techniques, None)
    for i, (bar, note) in enumerate(line):
        while coming and coming[:2] <= (bar, note.x):
            technique, coming = coming[2], next(techniques, None)
        played = "" if not note.pitches else "tremolo" if note.tremolo else "damped pizzicato" if note.crossed else technique
        row = [
            bar, note.x, note.length, part.player, "+".join(sorted(note.pitches, key=height)), int(bool(note.held)), "+".join(note.art) if note.pitches else "",
            note.dyn if note.pitches else "", played, slurs.get(i, ""), hairpins.get(i, ""), ", ".join(note.words),
        ]
        while len(row) > 4 and row[-1] in ("", 0):
            row.pop()
        out.append(row)
    return out


def height(name):
    return (int(name[-1]) + 1) * 12 + {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[name[0]] + name.count("#") - name.count("b")


def read(path):
    score = root(path)
    if score.tag != "score-partwise":
        raise Unreadable("It isn't a partwise MusicXML file, which is the kind notation programs export.")
    parts = score.findall("part")
    if len(parts) != 4:
        raise Unreadable(f"It has {len(parts)} part{'s' * (len(parts) != 1)}. The desk takes a string quartet, with one part for each player.")
    left_out = Counter()
    players = [Part(element, p, left_out).read() for p, element in enumerate(parts)]
    if len({len(part.bars) for part in players}) != 1:
        raise Unreadable("Its four parts don't have the same number of bars.")
    first = players[0]
    lengths = [max(part.lengths[b] for part in players) for b in range(len(first.bars))]
    for b, length in enumerate(lengths):
        if not length:
            beats, kind = first.meters[b].split("/")
            lengths[b] = sum(map(int, beats.split("+"))) * 4 * Q // int(kind)
    for part in players[1:]:
        if part.keys != first.keys:
            raise Unreadable("Its players aren't all in one key signature.")
    starts = [sum(lengths[:b]) for b in range(len(lengths))]
    notes = [row for part in players for row in rows(part, lengths)]
    doubled = sorted(set().union(*(part.doubled for part in players)))
    if doubled:
        left_out["bar with two voices in one part (shown as chords)"] = len(doubled)
    chords = sorted((c for part in players for c in part.chords), key=lambda c: c[:2])
    title = score.findtext("movement-title") or score.findtext("work/work-title") or ""
    return dict(
        title=" ".join(title.split()), bars=lengths, meters=first.meters, keys=first.keys, clefs=[part.clefs for part in players], rows=notes,
        chords=[[starts[bar - 1] + x, name] for bar, x, name in chords],
        marks=sorted([starts[bar - 1] + x, name] for part in players for bar, x, name in part.marks if name),
        tempos=sorted([starts[bar - 1] + x, tempo] for part in players for bar, x, tempo in part.tempos),
        left_out=dict(left_out),
    )
