"""How a rhythm is printed: which note values stand for each length, which notes share a tuplet's number and which a beam.

A file says all of this for most notes, and it is shown as written. What a file leaves out is worked out here. Places
and lengths are fractions of a quarter note.
"""

from fractions import Fraction

TYPES = {
    "long": Fraction(16), "breve": Fraction(8), "whole": Fraction(4), "half": Fraction(2), "quarter": Fraction(1), "eighth": Fraction(1, 2),
    "16th": Fraction(1, 4), "32nd": Fraction(1, 8), "64th": Fraction(1, 16), "128th": Fraction(1, 32), "256th": Fraction(1, 64),
}
SHORTEST = TYPES["64th"]  # the shortest the page can draw
PLAIN = [Fraction(n, 8) for n in (32, 24, 16, 14, 12, 8, 6, 4, 3, 2, 1)] + [SHORTEST]
IN_TRIPLET = [Fraction(n, 24) for n in (16, 12, 8, 6, 4, 2, 1)]
QUARTER, HALF_BEAT = Fraction(1), Fraction(1, 2)


class Unprintable(ValueError):
    """A length that no row of plain notes and triplets adds up to."""


class Piece:
    """One printed note. A longer note may take several, tied together."""

    def __init__(self, value, ratio=None, opens=False, closes=False, label=None, beamed=None):
        # `ratio` is (5, 4) for five in the time of four. `beamed` says whether a beam goes on to the next note, or None when the file doesn't.
        self.value, self.ratio, self.opens, self.closes, self.label, self.beamed = value, ratio, opens, closes, label, beamed

    @property
    def length(self):
        return self.value * self.ratio[1] / self.ratio[0] if self.ratio else self.value


def is_plain(length):
    """Whether a length is made of halves of halves, with no third or fifth in it."""
    return length.denominator & (length.denominator - 1) == 0


def triplet_starts(edges):
    """The beats that need a triplet, each with the place it starts. A straight eighth can come before a triplet in the second half of a beat."""
    starts = {}
    for x in edges:
        if is_plain(x):
            continue
        if (x * 24).denominator != 1:
            raise Unprintable
        beat = x // 1
        middle = beat + HALF_BEAT
        start = middle if x > middle and middle in edges else beat
        starts[beat] = min(starts.get(beat, start), start)
    return starts


def spell(x, end, rest, bar, triplets):
    """Split a length into values that show where the beats are."""
    out = []
    while x < end:
        beat = x // 1
        if x >= triplets.get(beat, end):
            stop = min(beat + 1, end)
            value = next((v for v in IN_TRIPLET if x + v <= stop and not (v == IN_TRIPLET[0] and x % 1 and not (x % 1 == Fraction(1, 3) and rest))), None)
            if value:
                out.append(Piece(value * 3 / 2, (3, 2), opens=x == triplets[beat]))
        else:
            stop = min([end, *(t for t in triplets.values() if t > x)])
            fits = [v for v in PLAIN if x + v <= stop]
            value = next((v for v in fits if not hides_a_beat(x, v, stop, rest, bar)), fits[0] if fits else None)
            if value:
                out.append(Piece(value))
        if not value:
            raise Unprintable
        x += value
    return out


def hides_a_beat(x, value, end, rest, bar):
    """Whether a value starting here would run over a beat in a way a player doesn't expect."""
    into_half, into_beat = x % HALF_BEAT, x % 1
    return (
        (into_half and value > HALF_BEAT - into_half and not (not rest and value == HALF_BEAT and end == x + HALF_BEAT))
        or (into_beat and value > 1 - into_beat and not (value == 1 and into_beat == HALF_BEAT and x + 1 == end and not rest))
        or (into_beat and value == Fraction(3, 4) and into_beat != Fraction(1, 4))
        or (value == 3 and x not in (0, 1, 2))
        or (rest and (
            value == Fraction(7, 4)
            or (value in (Fraction(3, 2), Fraction(3, 4), Fraction(3, 8)) and not into_beat and x + value != end)
            or (value == Fraction(3, 2) and x % 2)
            or (value == 2 and x == 1 and bar == 4)
        ))
    )


def beat_of(meter):
    """What one beam may cover: a dotted quarter in 6/8, or a quarter."""
    count, kind = meter.split("/")
    return Fraction(3, 2) if kind == "8" and count.isdigit() and int(count) > 3 and int(count) % 3 == 0 else QUARTER


def beam(pieces, meter):
    """Decide the beams the file doesn't give. `pieces` is the bar as (place, piece, whether it is a note). A bar with no beam at all gets them by the beat."""
    beat = beat_of(meter)
    unsaid = not any(piece.beamed for _, piece, _ in pieces)
    for (x, piece, sounds), (after, following, sounds_after) in zip(pieces, pieces[1:]):
        if unsaid or piece.beamed is None:
            piece.beamed = sounds and sounds_after and piece.value < 1 and following.value < 1 and x // beat == after // beat
    if pieces:
        pieces[-1][1].beamed = False


def tuplets(pieces):
    """The groups under one number, as {place in the list: (notes, in the time of, pieces in the group, the number shown)}."""
    groups, i = {}, 0
    while i < len(pieces):
        first = pieces[i]
        if not first.ratio:
            i += 1
            continue
        said = any(piece.opens or piece.closes for piece in pieces)
        end = i + 1
        while end < len(pieces) and pieces[end].ratio == first.ratio and not pieces[end].opens and not (pieces[end - 1].closes if said else complete(pieces[i:end])):
            end += 1
        label = next((piece.label for piece in pieces[i:end] if piece.label is not None), str(first.ratio[0]))
        groups[i] = [*first.ratio, end - i, label]
        i = end
    return groups


def complete(group):
    """Whether these fill their tuplet: as many of some one value as its number says, and no fewer of the shortest."""
    total, count = sum(piece.value for piece in group), group[0].ratio[0]
    each = total / count
    return each >= min(piece.value for piece in group) and is_plain(each) and each.numerator == 1 or each in (2, 4, 8)
