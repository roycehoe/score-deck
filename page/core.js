"use strict";
// The music behind the desk, with no page in it, so node can test it.
// Times are whole units, Q to a quarter note, as in desk/timing.py. Bars and beats count from 1, in the order they are played.
const Core = (() => {
const Q = 20160;
const PLAYERS = ["violin1", "violin2", "viola", "cello"];
const NAMES = ["Violin I", "Violin II", "Viola", "Cello"];
const LEVELS = ["pppp", "ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"];
const PITCH_CLASS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

const alter = name => name.split("#").length - name.split("b").length;
const midi = name => (+name.at(-1) + 1) * 12 + PITCH_CLASS[name[0]] + alter(name);
const step = name => "CDEFGAB".indexOf(name[0]) + 7 * +name.at(-1);
const ordinal = n => n + ([, "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th");

/** Everything about a song that no edit changes. */
function song(data) {
  const N = data.bars.length, starts = [0];
  for (const bar of data.bars) starts.push(starts.at(-1) + bar);
  const s = {
    N, bars: data.bars, meters: data.bars.map((n, i) => data.meters?.[i] || `${n / Q}/4`), starts, end: starts[N], numbers: data.numbers, barlines: data.barlines, keys: data.keys, clefs: data.clefs, clock: data.clock, themes: data.themes || [],
    seconds(t) { const i = Math.min(Math.floor(t / Q), data.clock.length - 2), f = t / Q - i; return data.clock[i] + (data.clock[i + 1] - data.clock[i]) * f; },
    unit(sec) {
      const c = data.clock;
      let lo = 0, hi = c.length - 2;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m] <= sec) lo = m; else hi = m - 1; }
      return Math.min(s.end, Math.max(0, (lo + (sec - c[lo]) / (c[lo + 1] - c[lo])) * Q));
    },
    bar(t) { let lo = 1, hi = N; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m - 1] <= t + 1e-6) lo = m; else hi = m - 1; } return lo; },
  };
  // A bar that is played again keeps its number and says which time it is.
  const before = data.bars.map((_, i) => s.numbers.slice(0, i).filter(number => number === s.numbers[i]).length);
  s.name = b => s.numbers[b - 1] + (before[b - 1] ? `, ${ordinal(before[b - 1] + 1)} time` : "");
  s.editions = data.editions.map(e => ({ key: e.key, label: e.label, mark: e.mark, chart: e.chart, cells: load(e.rows) }));
  // Spell a piano key the way the score already spells it in that key signature.
  const tally = {};
  for (const [key, rows] of s.editions[0].cells) for (const r of rows) for (const n of r.n) {
    const k = data.keys[+key.split(":")[1] - 1] + ":" + midi(n) % 12, letter = n.slice(0, -1);
    (tally[k] ??= {})[letter] = (tally[k][letter] || 0) + 1;
  }
  s.spell = (key, b) => {
    const sign = data.keys[b - 1], pc = key % 12, used = tally[sign + ":" + pc];
    const letter = used ? Object.entries(used).sort((a, b) => b[1] - a[1])[0][0] : (sign < 0 ? FLATS : SHARPS)[pc];
    return letter + ((key - PITCH_CLASS[letter[0]] - alter(letter + "0")) / 12 - 1);
  };
  return s;
}

/** The rows musicxml.py writes, by player and bar. Its EXTRAS say what a row may have. */
function load(rows) {
  const cells = new Map();
  for (const [b, x, length, p, pitches, { print, hold = 0, art = "", dyn = "", stress = "", tech = "", slur = "", hair = "", words = "", trill = "", graces = [] }] of rows) {
    const key = p + ":" + b, z = x + length;
    if (!cells.has(key)) cells.set(key, []);
    const pieces = print.map(([from, size, tuplet, beamed], i) => ({ x: from, z: print[i + 1]?.[0] ?? z, size, tuplet, beamed: !!beamed }));
    // `hold` alone carries a tie. Whether it joins anything depends on the next note.
    cells.get(key).push({ id: [p, b, x].join("-"), x, z, n: pitches ? pitches.split("+") : [], pieces, hold: !!hold, art: art ? art.split("+") : [], dyn, stress, tech, slur, hair, tempo: words, trill, graces: graces.map(([names, size, slash]) => ({ n: names.split("+"), size, slash: !!slash })) });
  }
  for (const list of cells.values()) list.sort((a, b) => a.x - b.x);
  return cells;
}

/** One edition, with any changed cells laid over it. */
function view(s, base, over = new Map()) {
  let known = PLAYERS.map(() => ({}));
  const once = (p, what, make) => known[p][what] ??= make();
  const v = {
    s, base, over,
    at: (p, b) => over.get(p + ":" + b) || base.get(p + ":" + b) || [],
    put(p, b, rows) { over.set(p + ":" + b, rows); known[p] = {}; },
    /** All of a player's rows in order. `t` is the place in the piece and `k` the place in the list. */
    line: p => once(p, "line", () => {
      const out = [];
      for (let b = 1; b <= s.N; b++) v.at(p, b).forEach((r, i) => out.push({ p, b, i, r, t: s.starts[b - 1] + r.x, k: out.length }));
      return out;
    }),
    /** A player's slurs ("slur") or hairpins ("hair"), each with its first and last row and the rows under it. */
    spans: (p, key) => once(p, key, () => {
      const out = [], line = v.line(p);
      let open = null;
      for (const at of line) {
        const word = at.r[key];
        if (!word) continue;
        // A slur or a hairpin that runs into another on one note ends there.
        if (open) out.push({ p, key, kind: key === "hair" ? open.r.hair : "slur", a: open, z: at, under: line.slice(open.k, at.k + 1) });
        open = word === "stop" ? null : at;
      }
      return out;
    }),
    /** How loud a row is where it starts and where it ends, as places in LEVELS. */
    loud: at => once(at.p, "loud", () => loudness(v.line(at.p), v.spans(at.p, "hair"))).get(at.r.id),
    next({ p, b, i }) { const rows = v.at(p, b); if (rows[i + 1]) return { p, b, i: i + 1, r: rows[i + 1] }; if (b === s.N) return null; return { p, b: b + 1, i: 0, r: v.at(p, b + 1)[0] }; },
    prev({ p, b, i }) { if (i) return { p, b, i: i - 1, r: v.at(p, b)[i - 1] }; if (b === 1) return null; const rows = v.at(p, b - 1); return { p, b: b - 1, i: rows.length - 1, r: rows.at(-1) }; },
    /** The pitches a row shares with the one after it. */
    out(at) { const next = at.r.hold && v.next(at); return next ? at.r.n.filter(n => next.r.n.includes(n)) : []; },
    into(at) { const prev = v.prev(at); return prev ? v.out(prev) : []; },
    tech(p, b, x) {
      const rows = v.at(p, b);
      let a = { p, b, i: rows.findIndex(r => r.z > x) };
      if (a.i < 0) a.i = rows.length - 1;
      for (a.r = rows[a.i]; a; a = v.prev(a)) if (a.r.n.length && !(a.b === b && a.r.x >= x)) return a.r.tech === "tremolo" ? "arco" : a.r.tech;
      return "arco";
    },
  };
  return v;
}

/**
 * Loudness row by row. A hairpin moves evenly from the level it starts at to the mark it reaches.
 * With no mark there, or one that goes the other way, it moves by one level.
 */
function loudness(line, pins) {
  const out = new Map();
  let now = LEVELS.indexOf("mp"), leg = null, n = 0;
  for (const at of line) {
    const { r, t } = at;
    if (r.dyn) { now = LEVELS.indexOf(r.dyn); leg = null; }
    while (pins[n] && pins[n].z.t <= t) n++;
    const pin = pins[n];
    if (pin && pin.a.t <= t) {
      if (!leg) {
        const end = pin.under.find(u => u.t > t && u.r.dyn) || pin.z, up = pin.kind === "cresc" ? 1 : -1, mark = end.r.dyn ? LEVELS.indexOf(end.r.dyn) : now;
        leg = { t, now, end: end.t, to: (mark - now) * up > 0 ? mark : Math.min(LEVELS.length - 1, Math.max(0, now + up)) };
      }
      const level = u => leg.now + (leg.to - leg.now) * (u - leg.t) / (leg.end - leg.t), z = t + r.z - r.x;
      out.set(r.id, [level(t), level(z)]);
      if (z >= leg.end) { now = leg.to; leg = null; }
    } else out.set(r.id, [now, now]);
  }
  return out;
}

const sameMark = (m, n) => m.p === n.p && m.key === n.key && m.kind === n.kind && m.a.t === n.a.t && m.z.t === n.z.t;
/** Rows of a bar whose notes or marks the earlier edition didn't have. */
function fresh(old, now, p, b) {
  const print = r => [r.x, r.z, r.n.join("+"), r.n.length ? [r.art.join("+"), r.dyn, r.stress, r.tech, r.trill, ...r.graces.map(grace => grace.n.join("+"))].join("|") : ""].join(), had = new Set(old.at(p, b).map(print));
  return now.at(p, b).filter(r => !had.has(print(r)));
}
/** The tempo words of a bar. */
const tempo = (v, b) => PLAYERS.map((_, p) => v.at(p, b).map(r => r.tempo).join("")).join("");

/** Every sounding note, ties joined: {p, on, off, key, dyn, level, art, tech, b}. Under a hairpin, `swell` lists [time, level]. */
function sounds(v) {
  const out = [];
  PLAYERS.forEach((_, p) => {
    let held = new Map();
    for (const at of v.line(p)) {
      const { r, b, t } = at, off = t + r.z - r.x, [from, to] = v.loud(at), go = v.out(at), still = new Map();
      for (const n of r.n) {
        let note = held.get(n);
        if (note) note.off = off;
        else out.push(note = { p, b, on: t, off, name: n, key: midi(n), dyn: LEVELS[Math.round(from)], level: from, art: r.art, stress: r.stress, tech: r.tech, trill: r.trill, graces: r.graces.map(grace => grace.n) });
        if (from !== to) (note.swell ??= [[note.on, note.level]]).push([t, from], [off, to]);
        if (go.includes(n)) still.set(n, note);
      }
      held = still;
    }
  });
  return out.sort((a, b) => a.on - b.on);
}

// How long each quick note of an ornament lasts, in seconds, and how far apart a rolled chord's notes begin.
const QUICK = .075, GRACE = .09, ROLL = .035;
/** The note one step up or down the scale from a name, as a key. A sign over a trill changes it. */
function neighbour(name, signature, by, change) {
  const place = "CDEFGAB".indexOf(name[0]) + by, letter = "CDEFGAB"[(place + 7) % 7], octave = +name.at(-1) + Math.floor(place / 7);
  return (octave + 1) * 12 + PITCH_CLASS[letter] + ({ "#": 1, b: -1, "♮": 0 }[change] ?? keyMap(signature)[letter]);
}
/** The notes of each short ornament, from the note itself and its neighbours above and below. */
const ORNAMENTS = {
  turn: (key, up, down) => [up, key, down, key], "inverted turn": (key, up, down) => [down, key, up, key],
  mordent: (key, up, down) => [key, down, key], "inverted mordent": (key, up) => [key, up, key],
};
/** The keys an ornament turns a note into: each is as quick as it can be, and the last is held. */
function turnsOf(note, signature, seconds) {
  const up = neighbour(note.name, signature, 1, note.trill), down = neighbour(note.name, signature, -1), { key, art } = note;
  // It begins and ends on its own note, so the count is odd.
  if (art.includes("trill")) return Array.from({ length: Math.max(3, Math.floor(seconds / QUICK - 1) | 1) }, (_, i) => i % 2 ? up : key);
  const sign = art.find(mark => ORNAMENTS[mark]);
  return sign ? ORNAMENTS[sign](key, up, down) : [key];
}
const levelAt = ({ level, swell }, t) => { const i = swell ? swell.findIndex(([at]) => at >= t) : -1; if (!swell) return level; if (i < 1) return swell.at(i)[1]; const [[a, from], [b, to]] = [swell[i - 1], swell[i]]; return from + (to - from) * (b > a ? (t - a) / (b - a) : 1); };
/** What the players do with those notes: trills and turns, grace notes just before the beat, rolled chords, and an fp that starts loud. */
function played(v) {
  const { s } = v, out = [], chords = new Map(), after = (t, seconds) => s.unit(s.seconds(t) + seconds), halfway = ({ on, off }) => (on + off) / 2;
  for (const note of sounds(v)) { const key = note.p + ":" + note.on; if (!chords.has(key)) chords.set(key, []); chords.get(key).push({ ...note }); }
  const last = PLAYERS.map(() => []); // what each player played just before
  for (const chord of chords.values()) {
    const [{ p, graces }] = chord;
    if (graces.length) out.push(...graceNotes(s, chord, last[p].filter(note => note.off >= chord[0].on)));
    last[p] = [...last[p].filter(note => note.off > chord[0].on), ...chord];
  }
  for (const chord of chords.values()) {
    chord.sort((a, b) => a.key - b.key);
    chord.forEach((note, i) => {
      if (note.art.includes("arpeggio")) note.on = Math.min(after(note.on, ROLL * i), halfway(note));
      if (/^s?fz?p/.test(note.stress) && !note.swell) note.swell = [[note.on, LEVELS.indexOf("f")], [Math.min(after(note.on, .25), halfway(note)), note.level], [note.off, note.level]];
      // In a chord, the top note has the trill.
      out.push(...(i === chord.length - 1 ? turned(s, note) : [note]));
    });
  }
  return out.sort((a, b) => a.on - b.on);
}
/** A chord's grace notes. The notes before it end early to let them in, or the chord waits when there are none. */
function graceNotes(s, chord, before) {
  const [main] = chord, { on, graces } = main, length = GRACE * graces.length, shift = (t, seconds) => s.unit(Math.max(0, s.seconds(t) + seconds));
  const room = Math.max(0, ...before.map(note => (note.on + note.off) / 2)), waits = on - Math.max(room, shift(on, -length)) < 1;
  const from = waits ? on : Math.max(room, shift(on, -length)), to = waits ? Math.min(shift(on, length), (on + main.off) / 2) : on, at = i => from + (to - from) * i / graces.length;
  for (const note of before) note.off = Math.min(note.off, from);
  for (const note of chord) note.on = to;
  return graces.flatMap((names, i) => names.map(name => ({ ...main, name, key: midi(name), on: at(i), off: at(i + 1), art: [], stress: "", swell: undefined })));
}
/** A note with its trill or turn played out. */
function turned(s, note) {
  const start = s.seconds(note.on), length = s.seconds(note.off) - start, keys = turnsOf(note, s.keys[note.b - 1], length), quick = Math.min(QUICK, length / keys.length), at = i => i ? s.unit(start + i * quick) : note.on;
  if (keys.length === 1) return [note];
  return keys.map((key, i) => {
    const on = at(i), last = i === keys.length - 1;
    return { ...note, key, on, off: last ? note.off : at(i + 1), level: levelAt(note, on), swell: last ? note.swell?.filter(([t]) => t >= on) : undefined, art: i ? [] : note.art, stress: i ? "" : note.stress };
  });
}

// Drawing. One ABC string per system.
const SIGN = { "-2": "__", "-1": "_", 0: "=", 1: "^", 2: "^^" };
const KEYS = { "-6": "Gb", "-5": "Db", "-4": "Ab", "-3": "Eb", "-2": "Bb", "-1": "F", 0: "C", 1: "G", 2: "D", 3: "A", 4: "E", 5: "B", 6: "F#" };
function keyMap(sign) {
  const map = {};
  for (const l of "CDEFGAB") map[l] = 0;
  for (const l of "FCGDAEB".slice(0, Math.max(sign, 0))) map[l] = 1;
  for (const l of [..."BEADGCF"].slice(0, Math.max(-sign, 0))) map[l] = -1;
  return map;
}
const letterABC = n => { const o = +n.at(-1); return o > 4 ? n[0].toLowerCase() + "'".repeat(o - 5) : n[0] + ",".repeat(4 - o); };
const HAIR = { cresc: ["!crescendo(!", "!crescendo)!"], dim: ["!diminuendo(!", "!diminuendo)!"] };
// The signs on a note, as abcjs calls them. A staccato dot is written another way, and a bend in words.
const MARK = {
  accent: "!accent!", tenuto: "!tenuto!", wedge: "!wedge!", marcato: "!marcato!", fermata: "!fermata!", breath: "!breath!", arpeggio: "!arpeggio!", trill: "!trill!", turn: "!turn!", "inverted turn": "!turn!",
  mordent: "!lowermordent!", "inverted mordent": "!uppermordent!", "up bow": "!upbow!", "down bow": "!downbow!", open: "!open!", thumb: "!thumb!", snap: "!snap!", plus: "!+!", segno: "!segno!", coda: "!coda!",
};
/** What can stand over a whole bar's rest, as the tube calls it. The page draws these itself, as it does the rest. */
const SIGN_OVER_REST = { fermata: "scripts.ufermata", segno: "scripts.segno", coda: "scripts.coda" };
const HIDDEN = "-"; // the number of a tuplet that shows none
/** What stands between a played bar and the next. At the end of a line only the first counts. */
function barType(now, next, last) {
  return now.backward && next?.forward ? "bar_dbl_repeat" : now.backward ? "bar_right_repeat" : next?.forward ? "bar_left_repeat" : last || now.style === "final" ? "bar_thin_thick" : now.style === "double" ? "bar_thin_thin" : "bar_thin";
}

function abc(v, first, last, separation) {
  const s = v.s, drawn = [[], [], [], []], marks = [], opening = !!(s.barlines[first - 1].forward || s.barlines[first - 1].ending);
  const lines = PLAYERS.map((_, p) => {
    let bow = v.tech(p, first, 0), text = opening ? "|: " : "";
    // What each row's first piece opens and closes. A hairpin that ends where this line begins was all on the one before. A mark cut by the end of a line runs to the edge.
    const line = v.line(p).filter(at => at.b >= first && at.b <= last), pins = new Map(), opens = new Map(), closes = new Map(), add = (map, at, word) => map.set(at.r.id, (map.get(at.r.id) || "") + word);
    for (const mark of [...v.spans(p, "slur"), ...v.spans(p, "hair").filter(m => m.a.b >= first || m.z.t > s.starts[first - 1])].filter(m => m.a.b <= last && m.z.b >= first)) {
      const starts = mark.a.b >= first, ends = mark.z.b <= last, a = starts ? mark.a : line[0], z = ends ? mark.z : line.at(-1);
      if (mark.key === "hair") {
        // abcjs can't hang a hairpin on the blank that stands for a whole-bar rest. With nothing else there, the page draws it.
        const solid = line.filter(at => at.t >= a.t && at.t <= z.t && (at.r.n.length || at.r.z - at.r.x < s.bars[at.b - 1]));
        // abcjs also drops a hairpin that closes on the note where another of its kind opens. So that one closes
        // a note early, because the page places both ends by the clock, and with no note between the page draws it.
        const runsOn = ends && mark.z.r.hair === mark.kind, close = solid.at(runsOn ? -2 : -1), hung = solid.length > (runsOn ? 2 : 0);
        marks.push(hung ? mark : { ...mark, bare: true });
        if (hung) [solid[0], close].forEach((at, i) => add(pins, at, HAIR[mark.kind][i]));
        continue;
      }
      marks.push(mark);
      // abcjs draws a slur that only closes from the start of the line.
      if (starts || !ends) add(opens, a, "(");
      if (ends) add(closes, z, ")");
    }
    for (let b = first; b <= last; b++) {
      const rows = v.at(p, b), bar = s.bars[b - 1], base = keyMap(s.keys[b - 1]), now = {};
      const pieces = rows.flatMap((r, i) => r.pieces.map((c, k) => ({ ...c, r, i, full: !r.n.length && r.z - r.x === bar, start: !k, stop: k === r.pieces.length - 1 })));
      const spell = (n, tied) => {
        const spot = n[0] + n.at(-1), a = alter(n), known = now[spot] ?? base[n[0]];
        // A note tied over the barline keeps its accidental without printing it again.
        if (a === known || tied) return letterABC(n);
        now[spot] = a; return SIGN[a] + letterABC(n);
      };
      if (b > first && s.meters[b - 1] !== s.meters[b - 2]) text += `[M:${s.meters[b - 1]}] `;
      pieces.forEach((c, k) => {
        const { r, size } = c, at = { p, b, i: c.i, r };
        let ties = null;
        if (c.start && r.tempo) text += `"^${r.tempo.replace(/"/g, "")}"`;
        if (c.start) text += (pins.get(r.id) || "") + (c.full ? [] : r.art).map(sign => MARK[sign] || "").join("") + (r.trill ? `"^${r.trill}"` : "") + (r.graces.length ? `{${r.graces[0].slash ? "/" : ""}${r.graces.map(grace => spell(grace.n.at(-1))).join("")}}` : "");
        // abcjs sizes a whole-bar rest by the meter at the start of the line, which knocks
        // the barlines out after a change. A blank of the right length holds the place and
        // the page draws the rest.
        if (!r.n.length) text += (c.full ? "x" : "z") + size;
        else {
          if (c.start) {
            const plain = r.tech === "tremolo" ? bow : r.tech;
            if (plain !== bow) text += `"^${{ arco: "arco", pizzicato: "pizz.", "damped pizzicato": "pizz. damped" }[plain]}"`;
            bow = plain;
            if (r.art.includes("bend down")) text += '"^bend down"';
            // abcjs knows few of the marks such as fp, so one it does know holds the place and the page writes the right letters.
            if (r.dyn || r.stress) text += r.stress ? "!sfz!" : `!${r.dyn}!`;
          }
          if (r.tech === "tremolo") text += "!///!";
          if (r.tech === "damped pizzicato") text += "!style=x!";
          const tied = c.stop ? v.out(at) : r.n, came = c.start ? v.into(at) : r.n;
          // abcjs joins ties in chords to the wrong notes, so the page draws those.
          const chord = r.n.length > 1 ? r.n : c.stop && tied.length && v.next(at).r.n.length > 1 ? v.next(at).r.n : null;
          if (chord) ties = tied.map(name => ({ name, up: name === chord.at(-1) }));
          const heads = r.n.map(n => spell(n, c.x === 0 && came.includes(n) && b > first) + (tied.includes(n) && !chord ? "-" : ""));
          // The dot goes right before the note. In front of a slur's bracket it would mean a dotted slur.
          if (c.start) text += (opens.get(r.id) || "") + (r.art.includes("staccato") ? "." : "");
          text += heads.length > 1 ? "[" + heads.join("") + "]" + size : heads[0].replace(/-$/, "") + size + (heads[0].endsWith("-") ? "-" : "");
          if (c.start) text += closes.get(r.id) || "";
        }
        drawn[p].push({ b, id: r.id, x: c.x, z: c.z, rest: !r.n.length, full: !!c.full, start: c.start, stop: c.stop, ties, signs: c.full ? r.art.filter(sign => SIGN_OVER_REST[sign]) : [], tuplet: c.tuplet, says: c.start ? [r.dyn, r.stress].filter(Boolean).join(" ") : "", inverted: r.art.includes("inverted turn") });
        if (!c.beamed) text += " ";
      });
      text += "| ";
    }
    return `[V:${p + 1}] ${text}`;
  });
  const head = ["X:1", "%%score [1 2 3 4]", "%%stretchlast 1", ...(separation ? [`%%sysstaffsep ${separation}`] : []), "L:1/256", `M:${s.meters[first - 1]}`, "K:" + KEYS[s.keys[first - 1]]];
  PLAYERS.forEach((_, p) => head.push(`V:${p + 1} clef=${s.clefs[p][first - 1]} name="${NAMES[p]}"`));
  /** What ABC has no words for, set on the tune abcjs has read: groups of any size, and how each bar ends. */
  const finish = tune => tune.lines[0].staff.forEach(({ voices: [voice] }, p) => {
    const notes = voice.filter(e => e.el_type === "note"), bars = voice.filter(e => e.el_type === "bar");
    drawn[p].forEach(({ tuplet }, i) => {
      if (!tuplet) return;
      const [count, time, pieces, label] = tuplet;
      Object.assign(notes[i], { startTriplet: label || HIDDEN, tripletMultiplier: time / count, tripletR: pieces }); notes[i + pieces - 1].endTriplet = true;
    });
    for (let b = opening ? first - 1 : first; b <= last; b++) {
      const end = bars[b - first + opening], now = s.barlines[b - 1], next = b < last ? s.barlines[b] : undefined;
      end.type = b < first ? (next.forward ? "bar_left_repeat" : "bar_thin") : barType(now, next, b === s.N);
      if (p) continue;
      if (next?.ending) end.startEnding = next.ending;
      if (b >= first && now.closes) end.endEnding = true;
    }
  });
  return { text: [...head, ...lines].join("\n") + "\n", drawn, marks, opening, finish };
}

/** Which bars share a line. Every version is counted, so the busiest has room and changing versions never moves the page. */
function systems(views, width) {
  const { s } = views[0], out = [];
  const need = (v, b) => {
    const rows = PLAYERS.flatMap((_, p) => v.at(p, b)), cols = [...new Set(rows.flatMap(r => r.pieces.map(c => c.x)))].sort((x, y) => x - y);
    const graces = cols.map(x => Math.max(0, ...rows.filter(r => r.x === x).map(r => r.graces.length))).reduce((a, n) => a + n, 0);
    return 16 + 10 * graces + cols.reduce((sum, x, i) => { const gap = (cols[i + 1] ?? s.bars[b - 1]) - x; return sum + (gap >= Q ? 36 : gap >= Q / 2 ? 27 : gap >= Q / 4 ? 21 : gap >= Q / 8 ? 18 : 20); }, 0) + (b > 1 && s.meters[b - 1] !== s.meters[b - 2] ? 24 : 0);
  };
  const turns = b => s.keys[b - 1] !== s.keys[b - 2] || s.clefs.some(c => c[b - 1] !== c[b - 2]);
  let room = 0;
  for (let b = 1; b <= s.N; b++) {
    const size = Math.max(...views.map(v => need(v, b))), line = out.at(-1);
    if (!line || turns(b) || size > room || b - line[0] >= 4) { out.push([b, b]); room = width - 168 - 9 * Math.abs(s.keys[b - 1]) - size; }
    else { line[1] = b; room -= size; }
  }
  return out;
}

/** The Fourier transform of `re` and `im`, in place. Their length is a power of two. */
function transform(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size *= 2) for (let k = 0; k < size / 2; k++) {
    const c = Math.cos(2 * Math.PI * k / size), d = Math.sin(2 * Math.PI * k / size);
    for (let i = k; i < n; i += size) {
      const j = i + size / 2, x = re[j] * c - im[j] * d, y = re[j] * d + im[j] * c;
      re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y;
    }
  }
}
/** Four parts of the pitch range that meet without a gap, each from its lowest key, a C. */
const REGISTERS = [{ label: "Bass", from: 0 }, { label: "Low", from: 48 }, { label: "Middle", from: 60 }, { label: "High", from: 72 }];
/** What some registers cover, in words. Neighbours read as one stretch. */
function stretch(registers) {
  const TOP = REGISTERS.length - 1, name = r => "C" + (REGISTERS[r].from / 12 - 1), last = r => "B" + (REGISTERS[r + 1].from / 12 - 2);
  const starts = registers.filter(r => !registers.includes(r - 1)), ends = registers.filter(r => !registers.includes(r + 1));
  return starts.map((a, i) => { const z = ends[i]; return a === 0 ? (z === TOP ? "at every pitch" : "below " + name(z + 1)) : z === TOP ? `from ${name(a)} up` : `from ${name(a)} to ${last(z)}`; }).join(" and ");
}
/** A filter with one level for each register, as the samples to convolve with. It delays all sound by half its length. */
function registerFilter(levels, sampleRate, length) {
  const re = new Float64Array(length), im = new Float64Array(length);
  for (let i = 0; i <= length / 2; i++) {
    const key = 69 + 12 * Math.log2(Math.max(i, .5) * sampleRate / length / 440); let gain = levels[0];
    // Each edge falls halfway between two keys.
    for (let r = 1; r < REGISTERS.length; r++) gain += (levels[r] - levels[r - 1]) / (1 + Math.exp((REGISTERS[r].from - .5 - key) * 8));
    re[i] = re[(length - i) % length] = gain;
  }
  transform(re, im);
  // The window fades both ends, so the filter doesn't ring at its edges.
  return Float32Array.from(re, (_, i) => re[(i + length / 2) % length] / length * (.5 - .5 * Math.cos(2 * Math.PI * i / length)));
}

// What fakebooks write after the root, by the notes above it. The fifth can be left out of the larger ones.
const CHORDS = {
  "4 7": "", "3 7": "m", "3 6": "dim", "4 8": "aug", "5 7": "sus4", "2 7": "sus2", "4 7 9": "6", "3 7 9": "m6", "2 4 7 9": "6/9",
  "4 7 10": "7", "4 10": "7", "4 7 11": "maj7", "4 11": "maj7", "3 7 10": "m7", "3 10": "m7", "3 6 10": "m7b5", "3 6 9": "dim7", "5 7 10": "7sus4", "3 7 11": "m(maj7)",
  "2 4 7": "add9", "2 3 7": "madd9", "2 4 7 10": "9", "2 4 10": "9", "2 4 7 11": "maj9", "2 4 11": "maj9", "2 3 7 10": "m9", "2 3 10": "m9",
  "1 4 7 10": "7b9", "1 4 10": "7b9", "3 4 7 10": "7#9", "3 4 10": "7#9", "4 9 10": "13", "4 7 9 10": "13", "2 4 9 10": "13", "2 4 7 9 10": "13", "3 5 7 10": "m11", "2 3 5 7 10": "m11",
};
/** The name of a chord, or nothing when it fits none. The lowest note is the root if it can be. `letter` spells a pitch class. */
function chord(keys, letter) {
  const bass = Math.min(...keys) % 12, notes = [...new Set(keys.map(key => key % 12))];
  const above = (root, list) => CHORDS[list.filter(n => n !== root).map(n => (n - root + 12) % 12).sort((a, b) => a - b).join(" ")];
  if (above(bass, notes) !== undefined) return letter(bass) + above(bass, notes);
  // Otherwise it is a chord over a bass note from outside it, or over one of its own notes.
  for (const list of [notes.filter(n => n !== bass), notes]) for (const root of list) if (root !== bass && above(root, list) !== undefined) return `${letter(root)}${above(root, list)}/${letter(bass)}`;
  return "";
}

// The chords a harmony can have, by the notes above the root.
const CHORD_NOTES = {
  "": [0, 4, 7], m: [0, 3, 7], 5: [0, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], m7b5: [0, 3, 6, 10], dim: [0, 3, 6], aug: [0, 4, 8], sus4: [0, 5, 7], sus2: [0, 2, 7],
  6: [0, 4, 7, 9], m6: [0, 3, 7, 9], add9: [0, 2, 4, 7], m9: [0, 2, 3, 7, 10], "m(maj7)": [0, 3, 7, 11], "7sus4": [0, 5, 7, 10],
};
// Kinds a chart can name that are never worked out from the notes alone.
const CHART_NOTES = { ...CHORD_NOTES, dim7: [0, 3, 6, 9], madd9: [0, 2, 3, 7], 9: [0, 2, 4, 7, 10], maj9: [0, 2, 4, 7, 11], 11: [0, 2, 5, 7, 10], 13: [0, 4, 7, 9, 10], "7b9": [0, 1, 4, 7, 10], "7#9": [0, 3, 4, 7, 10] };
/** The pitch classes a chord's name stands for, its bass included, or nothing for N.C. */
function chordTones(name) {
  if (name === "N.C.") return null;
  const [, letter, kind, bass] = name.match(/^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/), pitch = note => midi(note + 4) % 12, root = pitch(letter);
  return { root, notes: [...new Set([...CHART_NOTES[kind].map(n => (root + n) % 12), ...(bass ? [pitch(bass)] : [])])] };
}
const HARMONIES = Object.entries(CHORD_NOTES).flatMap(([name, notes]) => Array.from({ length: 12 }, (_, root) => ({ name, root, notes: notes.map(n => (root + n) % 12) })));
// How much each thing counts against a chord, as a share of the sound. They were set on three songs whose chords had been corrected by ear.
const AGAINST = { foreign: .6, absent: .2, absentOverall: .3, note: .06, bare: .2, odd: .1 }, ODD = ["sus4", "sus2", "7sus4", "aug", "dim"], FOR_ROOT_IN_BASS = .15, TOP_LINE = .6;
const CHANGE = { bar: .2, beat: .9 };
const add = list => list.reduce((a, b) => a + b, 0);
/** How long each pitch class sounds in each beat, and how long it is the lowest. The top line counts for less, because a tune passes through notes outside the chord. */
function soundByBeat(sounds, starts) {
  const beats = [];
  for (let b = 0; b < starts.length - 1; b++) for (let at = starts[b]; at < starts[b + 1]; at += Q) beats.push({ at, end: Math.min(at + Q, starts[b + 1]), bar: b, first: at === starts[b], weight: Array(12).fill(0), low: Array(12).fill(0) });
  for (const beat of beats) {
    const near = sounds.filter(n => n.on < beat.end && n.off > beat.at), cuts = [...new Set([beat.at, beat.end, ...near.flatMap(n => [n.on, n.off]).filter(t => t > beat.at && t < beat.end)])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const keys = near.filter(n => n.on <= cuts[i] && n.off >= cuts[i + 1]).map(n => n.key).sort((a, b) => a - b), length = (cuts[i + 1] - cuts[i]) / Q, share = Array(12).fill(0);
      if (!keys.length) continue;
      keys.forEach((key, k) => { share[key % 12] = Math.max(share[key % 12], k && k === keys.length - 1 ? TOP_LINE : 1); });
      share.forEach((part, n) => { beat.weight[n] += part * length; }); beat.low[keys[0] % 12] += length;
    }
  }
  return beats;
}
/** How well a chord explains what is heard. An absent note counts by as much as `absent` says. */
function fit({ weight, low }, { name, root, notes }, absent) {
  const all = add(weight); if (!all) return 0;
  const inside = add(notes.map(n => weight[n])), missing = add(notes.map(n => 1 - Math.min(1, weight[n] * notes.length * 2 / all)));
  return (inside - AGAINST.foreign * (all - inside)) / all - absent * missing - AGAINST.note * Math.max(0, notes.length - 3) - (name === "5" ? AGAINST.bare : 0) - (ODD.includes(name) ? AGAINST.odd : 0) + FOR_ROOT_IN_BASS * low[root] / add(low);
}
/** The chords under the music, worked out from the players' notes alone: [{ at, root, name, bass }], with no root where nobody plays. */
function harmony(sounds, starts) {
  const beats = soundByBeat(sounds, starts);
  // The best run of chords through the piece, where a change costs something and costs more inside a bar.
  let best = HARMONIES.map(() => 0); const steps = [];
  for (const beat of beats) {
    const leader = best.indexOf(Math.max(...best)), moved = best[leader] - (beat.first ? CHANGE.bar : CHANGE.beat);
    steps.push(best.map((stay, h) => stay >= moved ? h : leader));
    best = best.map((stay, h) => Math.max(stay, moved) + fit(beat, HARMONIES[h], AGAINST.absent));
  }
  // A chord lasts through a rest, but not through a whole empty bar.
  const played = new Set(beats.filter(beat => add(beat.weight)).map(beat => beat.bar));
  let reached = best.indexOf(Math.max(...best)); const stretches = [];
  for (let i = beats.length - 1; i >= 0; i--) {
    const chord = played.has(beats[i].bar) ? reached : null;
    if (stretches[0]?.chord === chord) stretches[0].beats.unshift(beats[i]); else stretches.unshift({ chord, beats: [beats[i]] });
    reached = steps[i][reached];
  }
  // Each stretch is then named from everything played in it.
  const out = [];
  for (const { beats } of stretches) {
    const total = { weight: Array(12).fill(0), low: Array(12).fill(0) };
    for (const beat of beats) for (let n = 0; n < 12; n++) { total.weight[n] += beat.weight[n]; total.low[n] += beat.low[n]; }
    const fits = HARMONIES.map(chord => fit(total, chord, AGAINST.absentOverall)), { root, name } = HARMONIES[fits.indexOf(Math.max(...fits))], bass = total.low.indexOf(Math.max(...total.low));
    const chord = add(total.weight) ? { at: beats[0].at, root, name, bass } : { at: beats[0].at }, last = out.at(-1);
    if (!last || last.root !== chord.root || last.name !== chord.name || last.bass !== chord.bass) out.push(chord);
  }
  return out;
}

const clock = t => { const d = Math.round(t * 10); return Math.floor(d / 600) + ":" + String(Math.floor(d / 10) % 60).padStart(2, "0") + "." + d % 10; };

return { Q, PLAYERS, NAMES, LEVELS, midi, step, HIDDEN, SIGN_OVER_REST, song, view, fresh, tempo, sameMark, REGISTERS, stretch, sounds, played, registerFilter, chord, CHORD_NOTES, chordTones, harmony, abc, systems, clock };
})();
if (typeof module !== "undefined") module.exports = Core;
