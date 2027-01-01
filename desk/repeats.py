"""The order the bars of a score are played in, with its repeats, endings and jumps such as D.C. al Fine.

A recording may leave a repeat out, so each one is a choice: `choices(signs)` lists them, as the bar each goes back
from, and `order(signs, taken)` gives the bars as they are played. Bars count from 0 here.
"""

import re

WORDS = [
    ("dacapo", re.compile(r"\bD\.? ?C\b|\bda capo\b", re.I)), ("dalsegno", re.compile(r"\bD\.? ?S\b|\bdal segno\b", re.I)),
    ("tocoda", re.compile(r"^\(?to coda\b", re.I)), ("fine", re.compile(r"^fine\.?$", re.I)), ("coda", re.compile(r"^coda\.?$", re.I)),
]


class Signs:
    """What the barlines and words of one bar say about the order."""

    def __init__(self):
        self.forward, self.backward = False, 0  # `backward` is how often the passage is played
        self.endings, self.opens_ending, self.closes_ending = set(), "", False
        self.segno = self.coda = self.tocoda = self.fine = self.dacapo = self.dalsegno = False
        self.style = ""  # "double" or "final"

    @property
    def jumps(self):
        return self.dacapo or self.dalsegno


class Passage:
    """Bars played more than once: what every time round shares, then the endings."""

    def __init__(self, start, end, signs):
        self.start, self.turn, self.end = start, end, end
        first = next((b for b in range(start, end + 1) if signs[b].endings), None)
        self.body, self.endings = list(range(start, end + 1 if first is None else first)), []
        b = first
        while b is not None and b < len(signs) and signs[b].endings and (b <= end or self.follows(signs, b)):
            if signs[b].opens_ending or not self.endings:
                self.endings.append((signs[b].endings, []))
            self.endings[-1][1].append(b)
            self.end = b
            b += 1
        self.times = max([max(numbers) for numbers, _ in self.endings] or [signs[end].backward])

    def follows(self, signs, b):
        """Whether an ending that opens here is another ending of this passage."""
        return not signs[b].opens_ending or min(signs[b].endings) > max(self.endings[-1][0])

    def played(self, repeated):
        for time in range(1, self.times + 1) if repeated else [self.times]:
            yield from self.body
            yield from next((bars for numbers, bars in self.endings if time in numbers), self.endings[-1][1] if self.endings else [])


def passages(signs):
    found, start, b = [], 0, 0
    while b < len(signs):
        if signs[b].forward:
            start = b
        if signs[b].backward:
            found.append(Passage(start, b, signs))
            b = found[-1].end
            start = b + 1
        b += 1
    return found


def straight(signs, first, last, taken):
    """The bars from one to another with their repeats, and no jump."""
    out, b, starting = [], first, {passage.start: passage for passage in passages(signs)}
    # A jump may land inside a repeated passage.
    for passage in starting.values():
        if passage.start < first <= passage.end:
            out += [bar for bar in passage.played(False) if bar >= first]
            b = passage.end + 1
    while b <= last:
        passage = starting.get(b)
        out += passage.played(passage.turn in taken) if passage else [b]
        b = passage.end + 1 if passage else b + 1
    return out


def choices(signs):
    return sorted([passage.turn for passage in passages(signs)] + [b for b, sign in enumerate(signs) if sign.jumps])


def order(signs, taken):
    out, at = [], 0
    for b in (b for b, sign in enumerate(signs) if sign.jumps and b in taken):
        if b < at:
            continue
        out += straight(signs, at, b, taken)
        again = straight(signs, home(signs, b), b, ())
        stop = next((i for i, bar in enumerate(again) if signs[bar].fine or (signs[bar].tocoda and coda(signs, bar))), len(again) - 1)
        out += again[: stop + 1]
        at = coda(signs, again[stop]) if signs[again[stop]].tocoda and coda(signs, again[stop]) else b + 1
    return out + straight(signs, at, len(signs) - 1, taken)


def home(signs, b):
    """Where a jump in bar `b` goes back to: the last sign, or the start of the movement."""
    if signs[b].dalsegno:
        return next((bar for bar in range(b, -1, -1) if signs[bar].segno), 0)
    return next((bar + 1 for bar in range(b - 1, -1, -1) if signs[bar].style == "final"), 0)


def coda(signs, after):
    return next((bar for bar in range(after + 1, len(signs)) if signs[bar].coda), None)


def matched(played, bars):
    """How many of these bars, from the first on, come up in this order."""
    i = 0
    for bar in played:
        i += i < len(bars) and bars[i] == bar
    return i


def taken_by(signs, bars):
    """The repeats a recording takes, from the bars its timing names one after another. One it doesn't go back for was left out."""
    taken = []
    for choice in choices(signs):
        if matched(order(signs, [*taken, choice]), bars) > matched(order(signs, taken), bars):
            taken.append(choice)
    return taken
