"""When each beat of the score happens in the recording.

`timing.csv` has the columns bar, beat and seconds, with a row for each place somebody has timed. The beat can be
left out and is then 1. Beats are quarter notes, whatever the meter. Places between two rows are spread evenly.
"""

import csv
import math

Q = 24


class Untimed(ValueError):
    """The timing can't be used, for the reason given."""


def places(path, starts, lengths):
    """Every timed place as (units from the start, seconds), in order."""
    with path.open(newline="", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    if not rows or not {"bar", "seconds"} <= set(rows[0]):
        raise Untimed(f"{path.name} needs the columns bar and seconds.")
    found = []
    for line, row in enumerate(rows, 2):
        try:
            bar, beat, seconds = int(row["bar"]), float(row.get("beat") or 1), float(row["seconds"])
        except (TypeError, ValueError):
            raise Untimed(f"Line {line} of {path.name} isn't a bar, a beat and a number of seconds.") from None
        if not 1 <= bar <= len(starts) or not 0 <= (beat - 1) * Q < lengths[bar - 1]:
            raise Untimed(f"Line {line} of {path.name} is at bar {bar}, beat {beat:g}, which the score doesn't have.")
        place = (starts[bar - 1] + (beat - 1) * Q, seconds)
        if found and (place[0] <= found[-1][0] or seconds <= found[-1][1]):
            raise Untimed(f"Line {line} of {path.name} doesn't come after the line before it.")
        found.append(place)
    if len(found) < 2:
        raise Untimed(f"{path.name} needs at least two places.")
    return found


def from_tempos(tempos, end):
    """A guess for a folder with no timing.csv: the score played at its own tempo marks."""
    marks = [(at, tempo) for at, tempo in tempos if tempo > 0 and at < end]
    if not marks or marks[0][0] > 0:
        marks.insert(0, (0, marks[0][1] if marks else 100))
    found, seconds = [], 0.0
    for (at, tempo), after in zip(marks, [*(m[0] for m in marks[1:]), end]):
        if after > at:
            found.append((at, seconds))
            seconds += (after - at) / Q * 60 / tempo
    return [*found, (end, seconds)]


def clock(found, end, length):
    """The seconds of each quarter note from the start to the end of the score. The last is the end of the recording."""
    found = list(found)
    if length <= found[-1][1] and found[-1][0] < end:
        raise Untimed("The timing goes on after the recording has ended.")
    (a, s), (b, t) = found[0], found[1]
    if a > 0:
        # Nobody timed the start, so it goes at the speed of the first stretch.
        found.insert(0, (0, max(0.0, s - a * (t - s) / (b - a))))
        if found[0][1] >= s:
            raise Untimed("The first place in the timing leaves no time for the bars before it.")
    if found[-1][0] < end:
        found.append((end, length))
    out, i = [], 0
    for at in range(0, math.ceil(end / Q) * Q, Q):
        while found[i + 1][0] <= at:
            i += 1
        (a, s), (b, t) = found[i], found[i + 1]
        out.append(s + (at - a) * (t - s) / (b - a))
    return [*out, found[-1][1]]
