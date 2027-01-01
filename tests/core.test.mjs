// The music logic, checked on two public-domain and invented scores and on bad input.
//   node --test tests/core.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { ROOT, beatsOf, dataOf } from "./music.mjs";

const Core = createRequire(import.meta.url)("../page/core.js"), { Q, PLAYERS } = Core, L = Core.LEVELS;
const open = name => { const data = dataOf(name), s = Core.song(data); return { data, s, views: s.editions.map(e => Core.view(s, e.cells)) }; };
const { data, s, views: [first, second] } = open("study"), nocturne = open("nocturne");
const clone = v => Core.view(v.s, v.base, new Map(v.over));
const pick = (v, p, b, k = 0) => v.at(p, b).filter(r => r.n.length)[k];
const all = (v, key) => PLAYERS.flatMap((_, p) => v.spans(p, key));
/** Throws unless every player fills every bar, and the values printed for it add up to the same. */
function whole(v) {
  const seen = new Set();
  for (let p = 0; p < 4; p++) for (let b = 1; b <= v.s.N; b++) {
    const rows = v.at(p, b), printed = rows.flatMap(r => r.pieces);
    let x = 0, left = 0, share = 1, total = 0;
    for (const r of rows) {
      assert.equal(r.x, x, `gap in bar ${b}, ${PLAYERS[p]}`);
      for (const c of r.pieces) { assert.equal(c.x, x); x = c.z; }
      assert.equal(x, r.z, `bar ${b}, ${PLAYERS[p]}: what is printed doesn't fill a note`); assert.ok(!seen.has(r.id), r.id + " is used twice"); seen.add(r.id);
    }
    for (const { size, tuplet } of printed) { if (tuplet) { left = tuplet[2]; share = tuplet[1] / tuplet[0]; } total += size / 64 * (left ? share : 1); left = Math.max(0, left - 1); }
    assert.ok(Math.abs(total * Q - v.s.bars[b - 1]) < 2, `bar ${b}, ${PLAYERS[p]} is printed as ${total} quarters`);
    assert.equal(x, v.s.bars[b - 1], `bar ${b}, ${PLAYERS[p]} adds up to ${x} of ${v.s.bars[b - 1]}`);
  }
}

test("every bar of every part adds up, and one that is a sixth of a beat short is caught", () => {
  for (const v of [first, second, ...nocturne.views, ...open("signs").views]) whole(v);
  const bad = clone(first), rows = bad.at(0, 5).map(r => ({ ...r })); rows.at(-1).z -= Q / 6; bad.put(0, 5, rows);
  assert.throws(() => whole(bad), /bar 5, /);
});

test("time and bars agree with timing.csv at every beat", () => {
  for (const [name, song] of [["study", s], ["nocturne", nocturne.s]]) {
    let units = 0; const beats = beatsOf(name); assert.ok(beats.length > 90);
    for (const [bar, beat, seconds] of beats) { const at = song.starts[bar - 1] + (beat - 1) * Q; assert.ok(Math.abs(song.seconds(at) - seconds) < .001, `bar ${bar}`); assert.equal(song.bar(song.unit(seconds + .001)), bar); units = at; }
    assert.ok(song.end - units <= Q);
  }
});

test("sharps and flats follow the key", () => {
  assert.equal(s.spell(66, 1), "F#4"); assert.equal(s.spell(70, 25), "Bb4"); assert.equal(s.spell(60, 1), "C4"); assert.equal(nocturne.s.spell(68, 1), "G#4");
});

test("a hairpin ramps between the levels at its ends, and moves one level where the end has none", () => {
  const loud = (v, p, b, k = 0) => { const id = pick(v, p, b, k).id; return v.loud(v.line(p).find(at => at.r.id === id)); };
  // Violin I has no mark at the end of its crescendo, so p becomes mp and stays there.
  assert.equal(loud(second, 0, 1)[0], L.indexOf("p")); assert.deepEqual(loud(second, 0, 2), [L.indexOf("mp"), L.indexOf("mp")]); assert.deepEqual(loud(first, 0, 2), [L.indexOf("p"), L.indexOf("p")]);
  const steps = second.line(0).filter(at => at.b === 1).map(at => second.loud(at)); steps.forEach(([a, z], i) => { assert.ok(z > a); if (i) assert.equal(a, steps[i - 1][1]); });
  // The viola swells and comes back to where it was. Its two hairpins share a note, without a stop between them.
  assert.deepEqual([5, 6, 7].map(b => loud(second, 2, b)[0]).map((l, i, a) => l - a[0]), [0, 1, 0]);
  assert.equal(second.spans(2, "hair")[0].z.r.hair, "dim");
  // A mark that goes the other way is a sudden change, not the end of the swell.
  const v = clone(second); v.put(0, 2, v.at(0, 2).map((r, i) => i ? r : { ...r, dyn: "pp" }));
  assert.equal(v.loud(v.line(0).filter(at => at.b === 1).at(-1))[1], L.indexOf("mp")); assert.equal(loud(v, 0, 2)[0], L.indexOf("pp"));
  // The notes carry the ramp to the page. The same bar without a hairpin is flat.
  const note = v => Core.sounds(v).filter(n => n.p === 1 && n.b === 23);
  assert.ok(Core.sounds(second).filter(n => n.p === 0 && n.b === 1).every(n => n.swell.at(-1)[1] > n.swell[0][1])); assert.ok(Core.sounds(first).every(n => !n.swell && n.level === L.indexOf(n.dyn)));
  assert.ok(note(second).every(n => n.swell)); assert.deepEqual([loud(first, 0, 18)[0], L.indexOf("ppp") - L.indexOf("pppp")], [L.indexOf("pppp"), 1]);
});

test("every hairpin of the nocturne gets louder or softer as it is drawn", () => {
  const [v] = nocturne.views, pins = all(v, "hair"); assert.ok(pins.length > 140);
  // A loudness mark at the end may be a sudden change.
  for (const m of pins.filter(m => !m.z.r.dyn)) { const [a, z] = [m.a, m.z].map(at => v.loud(at)[0]), edge = m.kind === "cresc" ? L.length - 1 : 0; assert.ok(m.kind === "cresc" ? z > a : z < a || a === edge, `bar ${m.a.b}: ${a} to ${z}`); }
  assert.ok(Core.sounds(v).every(n => n.level >= 0 && (n.swell || []).every(([, l]) => l >= 0)));
});

test("the red notes are the ones the newer version changed, and nothing is red between two copies", () => {
  const red = (a, b, p, bar) => Core.fresh(a, b, p, bar).map(r => r.x);
  assert.deepEqual(red(first, second, 0, 3), [Q, 3 * Q]); assert.deepEqual(red(first, second, 0, 20), [1.5 * Q]); assert.deepEqual(red(first, second, 0, 4), []);
  assert.deepEqual(PLAYERS.flatMap((_, p) => [...Array(s.N)].flatMap((_, b) => red(first, clone(first), p, b + 1))), []);
  assert.equal(Core.tempo(first, 30), "rit.");
});

test("versions sort by number, so a tenth one is the newest", () => {
  assert.deepEqual(dataOf("study ten").editions.map(e => e.label), ["First", "Second", "Notes 10"]);
});

test("the pickup and its short closing bar retain the written signature", () => {
  const bars = [1, 3, 2, 4].map(n => n * Q), meters = ["3/4", "3/4", "3/4", "4/4"];
  const rows = PLAYERS.flatMap((_, p) => bars.map((length, b) => [b + 1, 0, length, p, "", { print: [[0, length / Q * 64]] }]));
  const song = Core.song({ bars, meters, numbers: [1, 2, 3, 4], barlines: bars.map(() => ({})), keys: bars.map(() => 0), clefs: data.clefs, editions: [{ rows }] });
  const view = Core.view(song, song.editions[0].cells);
  const { text } = Core.abc(view, 1, 4);
  assert.match(text, /^M:3\/4$/m);
  assert.deepEqual(text.match(/\[M:[^\]]+\]/g), PLAYERS.map(() => "[M:4/4]"));
  assert.match(Core.abc(view, 3, 4).text, /^M:3\/4$/m);
});

test("a line has room for the busiest version of each of its bars", () => {
  const busy = clone(first), [row] = busy.at(0, 4), step = Q / 16, run = Array.from({ length: 64 }, (_, i) => ({ ...row, id: "run" + i, x: i * step, z: (i + 1) * step, pieces: [{ ...row.pieces[0], x: i * step, z: (i + 1) * step, size: 4 }] }));
  busy.put(0, 4, run); const alone = Core.systems([first], 728), both = Core.systems([first, busy], 728); assert.deepEqual(alone[0], [1, 4]); assert.ok(both.some(([a, z]) => a === 4 && z === 4), JSON.stringify(both.slice(0, 3)));
});

test("a repeated bar keeps its number and says which time it is", () => {
  const { s } = open("signs"); assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(s.name), ["1", "2", "3", "1, 2nd time", "2, 2nd time", "4", "5", "6"]);
});

test("grace notes come just before the beat, a trill goes up the scale and back, and the harmony hears neither", () => {
  const { s, views: [v] } = open("signs"), heard = (p, b) => Core.played(v).filter(n => n.p === p && n.b === b), at = (b, beat) => s.starts[b - 1] + (beat - 1) * Q, D6 = Core.midi("D6"), E6 = Core.midi("E6");
  const trill = heard(0, 2).filter(n => n.on >= at(2, 2) && n.off <= at(2, 3) && [D6, E6].includes(n.key)); assert.ok(trill.length > 7 && trill.length % 2); assert.deepEqual(trill.map(n => n.key), trill.map((_, i) => i % 2 ? E6 : D6));
  const graces = heard(0, 2).filter(n => n.on > trill.at(-1).on && n.on < at(2, 3)); assert.deepEqual(graces.map(n => n.key), [Core.midi("A5"), Core.midi("B5")]); assert.ok(Math.abs(graces.at(-1).off - at(2, 3)) < 1); assert.ok(Math.abs(trill.at(-1).off - graces[0].on) < 1);
  for (const n of graces) { const length = s.seconds(n.off) - s.seconds(n.on); assert.ok(length > .05 && length < .1, `${length} s`); }
  const keys = (p, b, beat) => heard(p, b).filter(n => n.on >= at(b, beat) - 1 && n.on < at(b, beat + 1) - 1).map(n => n.key), midi = names => names.split(" ").map(Core.midi);
  assert.deepEqual([keys(0, 3, 1), keys(0, 3, 2), keys(0, 3, 3)], [midi("A5 G5 F#5 G5"), midi("F#5 G5 F#5"), midi("E5 D5 E5")]);
  const rolled = heard(2, 3).slice(0, 3); assert.deepEqual(rolled.map(n => n.key), midi("G3 D4 B4")); assert.ok(rolled[0].on < rolled[1].on && rolled[1].on < rolled[2].on);
  const [loud] = heard(1, 3); assert.ok(loud.swell[0][1] > loud.swell.at(-1)[1], "fp drops"); assert.equal(Core.sounds(v).filter(n => n.p === 0 && n.b === 2).length, 18);
});

test("the tone filter gives each register its level, and changes nothing when all four are the same", () => {
  const LENGTH = 16384, RATE = 48000;
  const heard = (levels, key) => { const hz = 440 * 2 ** ((key - 69) / 12); let re = 0, im = 0; Core.registerFilter(levels, RATE, LENGTH).forEach((x, i) => { re += x * Math.cos(2 * Math.PI * hz * i / RATE); im += x * Math.sin(2 * Math.PI * hz * i / RATE); }); return Math.hypot(re, im); };
  for (const [key, register] of [[36, 0], [45, 0], [50, 1], [58, 1], [60, 2], [71, 2], [72, 3], [100, 3]]) for (const lit of [0, 1, 2, 3]) {
    const gain = heard([0, 1, 2, 3].map(r => +(r === lit)), key); assert.ok(Math.abs(gain - (register === lit)) < .06, `${key} at ${gain} with ${lit} lit`);
  }
  assert.deepEqual([[0], [1], [3], [0, 1], [2, 3], [0, 2], [1, 3], [0, 1, 2, 3]].map(Core.stretch), ["below C3", "from C3 to B3", "from C5 up", "below C4", "from C4 up", "below C3 and from C4 to B4", "from C3 to B3 and from C5 up", "at every pitch"]);
  Core.registerFilter([1, 1, 1, 1], RATE, LENGTH).forEach((x, i) => assert.ok(Math.abs(x - (i === LENGTH / 2)) < 1e-6));
});

test("a chord is named from its lowest note, over another bass when it has to be, and not at all when it fits nothing", () => {
  const LETTERS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"], name = (...notes) => Core.chord(notes.map(Core.midi), pitch => LETTERS[pitch]);
  assert.deepEqual([name("D3", "F#3", "A3", "C#4"), name("D2", "D3", "F#3", "A3", "C4", "E4"), name("A2", "C3", "E3", "G3"), name("C3", "E3", "G3", "A3"), name("F#2", "D3", "A3"), name("D2", "C4", "E4", "G4"), name("B2", "D3", "F3", "A3"), name("G2", "F3", "B3")],
    ["Dmaj7", "D9", "Am7", "C6", "D/F#", "C/D", "Bm7b5", "G7"]);
  assert.deepEqual([name("C3", "C#3", "D3"), name("D3", "A3"), name("D3", "A3", "D4")], ["", "", ""]);
});

test("the harmony follows the players, keeps a chord through a passing note and says nothing where nobody plays", () => {
  const starts = [0, 3, 6, 9].map(n => n * Q), note = (name, on, off) => ({ key: Core.midi(name), on: on * Q / 24, off: off * Q / 24 });
  const chords = list => Core.harmony(list, starts).map(c => [c.at * 24 / Q, c.root === undefined ? "" : c.root + c.name + "/" + c.bass]);
  const D = [note("D2", 0, 72), note("A3", 0, 72), note("F#4", 0, 72)], A = [note("C#3", 72, 144), note("A3", 72, 144), note("E4", 72, 144)];
  assert.deepEqual(chords([...D, note("D5", 0, 24), note("E5", 24, 36), note("D5", 36, 72), ...A]), [[0, "2/2"], [72, "9/1"], [144, ""]]);
  assert.deepEqual(chords([...D, ...A.map(n => ({ ...n, key: n.key + 1 }))]).slice(0, 2), [[0, "2/2"], [72, "10/2"]]);
});

test("a chord's name gives its notes, and every kind a chart may hold has some", () => {
  const notes = name => { const { root, notes } = Core.chordTones(name); return [root, ...notes].join(" "); };
  assert.deepEqual(["D", "Bm7/A", "F#m7b5", "C/D", "Bb7sus4"].map(notes), ["2 2 6 9", "11 11 2 6 9", "6 6 9 0 4", "0 0 4 7 2", "10 10 3 5 8"]); assert.equal(Core.chordTones("N.C."), null);
  const kinds = JSON.parse(execFileSync("python3", ["-B", "-c", "import json,sys;sys.path.insert(0,'deck');import musicxml;print(json.dumps([*musicxml.KINDS.values(),*musicxml.ADDED.values()]))"], { cwd: ROOT, encoding: "utf8" }));
  assert.ok(kinds.length > 20); for (const kind of kinds) assert.ok(Core.chordTones("C" + kind).notes.length > 1, kind);
});
