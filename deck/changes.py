"""What changed between the two newest versions in a folder, in words, for whoever made the change to check."""

from musicxml import PLAYERS
from timing import Q

# What a note says besides its pitch and length. How it is printed isn't here, because nobody hears it.
WORDS = {"slur": "slur {}s".format, "hair": {"cresc": "crescendo starts", "dim": "diminuendo starts", "stop": "hairpin stops"}.get, "trill": "trill with {}".format, "hold": lambda _: "tied on", "art": lambda signs: signs.replace("+", ", ")}


def number(units):
    return f"{units / Q:.4f}".rstrip("0").rstrip(".")


def said(row):
    """A note as a person would say it, such as "D5 on beat 2 for 0.5, trill"."""
    _, start, length, _, pitches, more = row
    graces = ["after grace notes " + " ".join(grace[0] for grace in more["graces"])] if "graces" in more else []
    signs = [WORDS.get(name, str)(value) for name, value in more.items() if name not in ("print", "graces") and value != "arco"]
    return ", ".join([f"{pitches or 'rest'} on beat {number(start + Q)} for {number(length)}", *graces, *signs])


def by_bar(rows, numbers):
    """Each player's bars as lines of words. A bar played twice is taken the first time."""
    bars = {}
    for row in rows:
        if numbers.index(numbers[row[0] - 1]) == row[0] - 1:
            bars.setdefault((numbers[row[0] - 1], row[3]), []).append(said(row))
    return bars


def report(data):
    """The changed bars of the newest version as text, or why there are none to tell."""
    if len(data["editions"]) < 2:
        return "The deck can show this version. There is no version before it to compare with."
    before, after = data["editions"][-2:]
    old, new = (by_bar(version["rows"], data["numbers"]) for version in (before, after))
    lines = [f"{after['label']} against {before['label']}:"]
    for bar, player in sorted(key for key in new if new[key] != old[key]):
        lines += [f"bar {bar}, {PLAYERS[player]}", "  was  " + "; ".join(old[bar, player]), "  now  " + "; ".join(new[bar, player])]
    return "\n".join(lines) if len(lines) > 1 else f"{after['label']} has the same notes and signs as {before['label']}."
