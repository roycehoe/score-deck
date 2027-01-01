// The folders of music the tests run on, made from what is in the repo. Nothing here needs a recording: one is
// synthesised from the score's own notes, at a tempo that bends, so the tests know to the millisecond where each beat is.
//   node tests/music.mjs      (makes and builds all of them first, so two test files side by side don't make the same one)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, ".."), BUILT = join(ROOT, "built/tests"), Q = 20160;
const NOCTURNE = join(ROOT, "examples/nocturne/1 Score.musicxml");

// ---------------------------------------------------------------- writing MusicXML
const PER_QUARTER = 24, DIVISIONS = Q / PER_QUARTER; // how the notes below are counted, and how finely the files are
const TYPES = { 96: "whole", 48: "half", 24: "quarter", 12: "eighth", 6: "16th", 3: "32nd", 1.5: "64th" };
const typeOf = length => TYPES[length] || TYPES[length / 1.5] || TYPES[length * 1.5];
const pitch = name => { const [, step, accidental, octave] = name.match(/^([A-G])([#b]*)(-?\d)$/), alter = accidental.length * (accidental[0] === "b" ? -1 : 1); return `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch>`; };
const LOUD = /^(p+|f+|m[pf]|fp|sf|sfz|fz)$/, direction = inner => `<direction><direction-type>${inner}</direction-type></direction>`;
/**
 * A note as `PITCHES:LENGTH,MARK,...`, with lengths in units of 24 to a quarter note and `r` for a rest. The marks are a
 * loudness, staccato, accent, tenuto, ( and ) for a slur, < > and ! for a hairpin, ~ for a tie, trem, x, pizz, arco, and
 * words in double quotes. trem1 and trem2 are one and two strokes, and a whole tag such as `<slur .../>` goes in as it is.
 * `PITCHES:grace` and `PITCHES:slash` are grace notes, and a length such as `6*5:4` is one of five in the time of four.
 */
function note(text, tied) {
  const [, names, length, rest] = text.match(/^([^:]+):(grace|slash|[\d.]+(?:\*\d+:\d+)?)(.*)$/), marks = rest.match(/"[^"]*"|<[a-z][^,]*|[^,]+/g) || [], has = mark => marks.includes(mark);
  const pitches = names === "r" ? [] : names.split("+"), [shown, ratio] = length.split("*"), [many, time] = ratio ? ratio.split(":").map(Number) : [1, 1], grace = /^[gs]/.test(length);
  const ahead = marks.flatMap(mark => LOUD.test(mark) ? direction(`<dynamics><${mark}/></dynamics>`) : mark === "<" ? direction('<wedge type="crescendo"/>') : mark === ">" ? direction('<wedge type="diminuendo"/>') : mark === "!" ? direction('<wedge type="stop"/>')
    : mark === "pizz" || mark === "arco" ? direction(`<words>${mark}.</words>`) : mark[0] === '"' ? direction(`<words>${mark.slice(1, -1)}</words>`) : []).join("");
  const arts = ["staccato", "accent", "tenuto"].filter(has).map(mark => `<${mark}/>`).join(""), raw = marks.filter(mark => /^<[a-z]/.test(mark)).join("");
  const notations = (has(")") ? '<slur type="stop" number="1"/>' : "") + (has("(") ? '<slur type="start" number="1"/>' : "") + (arts && `<articulations>${arts}</articulations>`) + ["trem1", "trem2", "trem"].map((mark, i) => has(mark) ? `<ornaments><tremolo type="single">${i + 1}</tremolo></ornaments>` : "").join("") + raw;
  const type = grace ? "16th" : typeOf(+shown), dotted = !grace && TYPES[+shown / 1.5] && !TYPES[+shown], duration = grace ? "" : `<duration>${Math.round(+shown * DIVISIONS * time / many)}</duration>`;
  const one = (name, i) => `<note>${grace ? `<grace${length === "slash" ? ' slash="yes"' : ""}/>` : ""}${i ? "<chord/>" : ""}${name ? pitch(name) : "<rest/>"}${duration}${tied.has(name) ? '<tie type="stop"/>' : ""}${has("~") ? '<tie type="start"/>' : ""}<type>${type}</type>${dotted ? "<dot/>" : ""}${ratio ? `<time-modification><actual-notes>${many}</actual-notes><normal-notes>${time}</normal-notes></time-modification>` : ""}${has("x") ? "<notehead>x</notehead>" : ""}${i || !notations ? "" : `<notations>${notations}</notations>`}</note>`;
  const out = ahead + (pitches.length ? pitches : [null]).map(one).join("");
  if (!grace) { tied.clear(); if (has("~")) for (const name of pitches) tied.add(name); }
  return out;
}
const CLEF = [["G", 2], ["G", 2], ["C", 3], ["F", 4]];
/** A score from bars of `{ meter, key, mark, tempo, chords, parts: [four players, each a line of notes] }`. What a bar leaves out stays as it was, and a player left out rests. `start` and `end` go into it as they are, for every player. */
export function musicxml(bars, { title = "Study", players = 4 } = {}) {
  const parts = Array.from({ length: players }, (_, p) => {
    const tied = new Set(); let meter = "4/4";
    return `<part id="P${p + 1}">` + bars.map((bar, b) => {
      meter = bar.meter || meter; const [count, kind] = meter.split("/").map(Number), full = count * 4 * PER_QUARTER / kind;
      const attributes = (b ? "" : `<divisions>${Q}</divisions>`) + (bar.key === undefined && b ? "" : `<key><fifths>${bar.key || 0}</fifths></key>`) + (bar.meter || !b ? `<time><beats>${count}</beats><beat-type>${kind}</beat-type></time>` : "") + (b ? "" : `<clef><sign>${CLEF[p % 4][0]}</sign><line>${CLEF[p % 4][1]}</line></clef>`);
      const head = (bar.start || "") + (p ? "" : (bar.mark || "").split("|").map(name => name && direction(`<rehearsal>${name}</rehearsal>`)).join("") + (bar.tempo ? `<sound tempo="${bar.tempo}"/>` : "")
        + (bar.chords || []).map(([x, step, kind, bass]) => `<harmony><root><root-step>${step[0]}</root-step>${step[1] ? `<root-alter>${step[1] === "#" ? 1 : -1}</root-alter>` : ""}</root><kind>${kind}</kind>${bass ? `<bass><bass-step>${bass}</bass-step></bass>` : ""}<offset>${x * DIVISIONS}</offset></harmony>`).join(""));
      const line = bar.parts?.[p] || `r:${full}`;
      return `<measure number="${b + 1}">${attributes ? `<attributes>${attributes}</attributes>` : ""}${head}${line.startsWith("<") ? line : line.match(/(?:"[^"]*"|<[a-z][^>]*>|\S)+/g).map(text => note(text, tied)).join("")}${bar.end || ""}</measure>`;
    }).join("") + "</part>";
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>${title}</work-title></work><part-list>${Array.from({ length: players }, (_, p) => `<score-part id="P${p + 1}"><part-name>Player ${p + 1}</part-name></score-part>`).join("")}</part-list>${parts}</score-partwise>\n`;
}

// ---------------------------------------------------------------- an invented piece with every sign the deck shows
const eights = (names, marks = "") => names.split(" ").map(name => `${name}:12${marks}`).join(" ");
/** Thirty bars through 4/4, 3/4, 2/4 and 6/8. The second version changes notes in bars 3 and 20 and adds hairpins, words and chords. */
export function study(second = false) {
  const q = (names, marks = "") => names.split(" ").map(name => `${name}:24${marks}`).join(" ");
  const add = text => second ? text : "";
  const phrase = top => [
    `${top}:36,( ${top}:12,) ` + q("B4 G4"), `D4:48,( E4:48,)`, eights("B3 D4 G3 D4 B3 D4 G3 D4"), `G2:48,tenuto D3:48`,
  ];
  const bars = [
    { meter: "4/4", key: 1, mark: "Opening", tempo: 100, parts: ["D5:48,p" + add(",<") + " E5:24 G5:24", "B4:96,p", "D4:96,p", "G2:96,p"] },
    { parts: ["A5:48" + add(",!") + ",( G5:24 E5:24,)", "C5:96", "E4:96", "C3:96"] },
    { parts: [second ? "D5:24,( C5:24 A4:24 F#5:24,)" : "D5:24,( B4:24 A4:24 G5:24,)", "A4:48 C5:48", "F#4:96", "D3:96"] },
    { parts: ["G5:96,~", "B4:96", "D4:96", "G2:96"] },
    { mark: "Answer|Three rising steps", parts: ["G5:48 r:48", eights("B4 D5 B4 D5 B4 D5 B4 D5", ",staccato"), "G4:96" + add(",<"), q("G2 r G3 r")] },
    { parts: [q("E5 D5 C5 B4", ",tenuto"), eights("C5 E5 C5 E5 C5 E5 C5 E5", ",staccato"), "G4:96" + add(",>"), q("C3 r C4 r")] },
    { parts: [q("A4 B4 C5 D5", ",accent"), eights("F#4 A4 F#4 A4 F#4 A4 F#4 A4", ",staccato"), "A4:96" + add(",!"), q("D3 r D4 r")] },
    { parts: ["B4:96,trem", "G4:96", "D4:96", "G2:96"] },
    { meter: "3/4", mark: "Waltz", parts: ["D5:72,mf", "r:24 B4:24,pizz B4:24", "r:24 G4:24,pizz G4:24", "G2:72,mf"] },
    { parts: ["E5:48 D5:24", "r:24 C5:24 C5:24", "r:24 G4:24 G4:24", "C3:72"] },
    { parts: ["C5:8 D5:8 E5:8 D5:24 C5:24", "r:24 A4:24 A4:24", "r:24 F#4:24 F#4:24", "D3:72"] },
    { parts: ["B4:72", "r:24 B4:24,x B4:24,x", "r:24 G4:24,x G4:24,x", "G2:72"] },
    { parts: ["B4:72,pp", "G4:72,arco,pp", "D4:72,arco,pp", "G2:72,pp"] },
    { parts: ["A4:36,( B4:12 C5:24,)", "F#4:72", "D4:72", "D3:72"] },
    { meter: "2/4", mark: "March", parts: [eights("G5 G5 D5 D5", ",staccato,accent"), eights("B4 B4 G4 G4", ",staccato"), eights("D4 D4 D4 D4", ",staccato"), "G2:24,f G2:24"] },
    { parts: [eights("E5 E5 C5 C5", ",staccato,accent"), eights("C5 C5 G4 G4", ",staccato"), eights("E4 E4 E4 E4", ",staccato"), "C3:24 C3:24"] },
    { parts: [eights("F#5 D5 A4 F#4"), eights("A4 A4 F#4 F#4"), eights("D4 D4 D4 D4"), "D3:24 D3:24"] },
    { parts: ["G4:48,pppp", "B3+D4:48,pppp", "G3+D4:48,pppp", "G2:48,pppp"] },
    { meter: "6/8", mark: "Jig", parts: ["D5:24,mp E5:12 D5:24 B4:12", "B4:36,mp G4:36", "G4:36,mp D4:36", "G2:36,mp G3:36"] },
    { parts: [second ? "C5:24 D5:12 E5:36" : "C5:24 D5:12 C5:36", "E4:72" + add(",<"), "G4:72", "C3:72"] },
    { parts: ["B4:24 C5:12 B4:24 G4:12", "D4:36" + add(",>") + " G4:36" + add(",!"), "B3:72", "G2:72"] },
    { parts: ["A4:72", "F#4:72", "D4:72", "D3:72"] },
    { meter: "4/4", key: -2, mark: "Return", parts: ["D5:36,( D5:12,) Bb4:24 G4:24", "D4:96,p" + add(",<"), "Bb3:48,( C4:48,)", "G2:96,mf,("] },
    { parts: ["C5:48 Eb5:48", "G4:96" + add(",!,f"), "G4:96", "C3:96,)"] },
    { parts: ["D5:24 C5:12 Bb4:12 A4:48", "F#4:96", "D4:96", "D3:96"] },
    { parts: ["G4:96,~", "D4:96,~", "Bb3:96,~", "G2:96,~"] },
    { parts: ["G4:96", "D4:96", "Bb3:96", "G2:96"] },
    { mark: "End", parts: phrase("D5") }, { parts: phrase("C5") },
    { parts: ['G4:96,"rit."', "D4:96", "B3:96", "G2:96"] },
  ];
  if (second) { bars[0].chords = [[0, "G", "major"]]; bars[1].chords = [[0, "C", "major-sixth"]]; bars[2].chords = [[0, "D", "dominant"]]; bars[3].chords = [[0, "G", "major"]]; bars[5].chords = [[0, "A#", "diminished-seventh", "C"], [24, "B", "major-sixth"], [48, "A", "dominant"]]; bars[6].chords = [[0, "N", "none"]]; }
  return musicxml(bars);
}

const run = (names, length, marks = "") => names.split(" ").map(name => `${name}:${length}${marks}`).join(" "), ornament = tag => `,<ornaments><${tag}/></ornaments>`;
export const REPEAT = { start: '<barline location="left"><repeat direction="forward"/></barline>', end: '<barline location="right"><repeat direction="backward"/></barline>', first: '<barline location="left"><ending number="1" type="start"/></barline>', firstEnd: '<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>', second: '<barline location="left"><ending number="2" type="start"/></barline>', secondEnd: '<barline location="right"><ending number="2" type="stop"/></barline>' };
/** A short piece with the rest of the signs: 64ths, groups of five to seven, grace notes, ornaments, a repeat with two endings and marks such as sf. */
export const signs = () => musicxml([
  { meter: "4/4", key: 2, mark: "Signs", tempo: 72, start: REPEAT.start, parts: [
    "D5:24,mf " + run("E5 F#5 G5 A5 B5", "6*5:4") + " " + run("A5 G5 F#5 E5 D5 C#5", "6*6:4") + " " + run("D5 E5 F#5 G5 A5 B5 C#6", "3*7:8"),
    "F#4:48,mf A4:48", run("D4 A3 D4 A3 D4 A3 D4 A3", 12, ",staccato"), "D3:48,mf A2:48"] },
  { parts: [run("D6 C#6 B5 A5 G5 F#5 E5 D5 C#5 D5 E5 F#5 G5 A5 B5 C#6", 1.5) + " D6:24" + ornament("trill-mark") + " A5:grace B5:grace A5:48,sf,<fermata/>", "G4:slash F#4:24 E4:slash D4:24 A4:48", "A4:96" + ornament('tremolo type="single"').replace("/>", ">3</tremolo>"), "D3:48 D3:24,pizz A2:24"] },
  { start: REPEAT.first, end: REPEAT.firstEnd, parts: ["G5:24" + ornament("turn") + " F#5:24" + ornament("inverted-mordent") + " E5:24" + ornament("mordent") + " C#5:24,<technical><up-bow/></technical>", "B4:48,fp A4:48", "G3+D4+B4:48,<arpeggiate/> E4:48", "E2:48,arco A2:48"] },
  { start: REPEAT.second, end: REPEAT.secondEnd, parts: ["D5:96,f" + ornament("trill-mark"), "F#4:96,f", "A3+F#4:96,f", "D2+A2:96,f"] },
  { mark: "Close", parts: ["D5:36,p,( E5:12 F#5:12 G5:12 A5:24,)", run("F#4 A4 F#4 A4 F#4 A4 F#4 A4 F#4 A4 F#4 A4", "12*3:2"), "D4:96,p", "D3:96,p"] },
  { parts: ["D5:96,pp,<fermata/>", "F#4:96,pp", "A3:96,pp", "D3:96,pp"] },
], { title: "Signs" });

// ---------------------------------------------------------------- recordings
/** What musicxml.py reads in a score, with its repeats taken or left out. */
export const scoreOf = (path, repeats = true) => JSON.parse(execFileSync("python3", ["-B", "-c", "import json,sys;sys.path.insert(0,'deck');import musicxml,repeats\ntry: s=musicxml.read(sys.argv[1]); print(json.dumps(s.played(repeats.order(s.signs,repeats.choices(s.signs) if sys.argv[2]=='true' else []))))\nexcept musicxml.Unreadable as e: print(json.dumps(dict(error=str(e))))", path, repeats], { cwd: ROOT, encoding: "utf8", maxBuffer: 1e8 }));
/** The seconds of every quarter note, at a tempo that bends and never repeats exactly. */
export function bending(end, pace) { const clock = [.6]; for (let i = 0; i < Math.ceil(end / Q); i++) clock.push(clock.at(-1) + pace * (1 + .12 * Math.sin(i / 7) + .05 * Math.sin(i / 2.3))); return clock; }
const KEYS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const keyOf = name => (+name.at(-1) + 1) * 12 + KEYS[name[0]] + (name.match(/#/g)?.length || 0) - (name.slice(1).match(/b/g)?.length || 0);
/** A score as plucked tones with a little hiss, at 16 kHz. */
function recorded(score, clock) {
  const RATE = 16000, starts = []; let end = 0; for (const length of score.bars) { starts.push(end); end += length; }
  const at = unit => { const i = Math.min(clock.length - 2, Math.floor(unit / Q)); return clock[i] + (unit / Q - i) * (clock[i + 1] - clock[i]); };
  const sound = new Float32Array(Math.ceil((clock.at(-1) + 1) * RATE)); let seed = 1;
  for (const [bar, x, length, , pitches] of score.rows) for (const name of pitches ? pitches.split("+") : []) {
    const from = Math.round(at(starts[bar - 1] + x) * RATE), to = Math.min(sound.length, Math.round(at(starts[bar - 1] + x + length) * RATE));
    for (const [harmonic, level] of [[1, .1], [2, .04], [3, .02]]) {
      const turn = 2 * Math.PI * 440 * 2 ** ((keyOf(name) - 69) / 12) * harmonic / RATE, twice = 2 * Math.cos(turn); let a = -Math.sin(turn), b = 0, size = level;
      for (let i = from; i < to; i++) { const fade = Math.min(1, (i - from) / 80, (to - i) / 160); sound[i] += b * size * fade; size *= .99993; [a, b] = [b, twice * b - a]; }
    }
  }
  const out = Buffer.alloc(44 + sound.length * 2); out.write("RIFF", 0); out.writeUInt32LE(36 + sound.length * 2, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(RATE, 24); out.writeUInt32LE(RATE * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(sound.length * 2, 40);
  sound.forEach((x, i) => { seed = (seed * 16807) % 2147483647; out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x + (seed / 2147483647 - .5) * .002)) * 32767), 44 + i * 2); });
  return out;
}

// ---------------------------------------------------------------- the folders
/** The nocturne as somebody's second try: a few notes of bars 40 to 44 a step higher, and letters turned into names. */
const secondTry = text => { const bars = text.split(/(?=<measure )/); return bars.map((bar, i) => i % 180 >= 40 && i % 180 <= 44 && i < 180 ? bar.replace(/<step>A<\/step>/, "<step>B</step>") : bar).join(""); };
const named = text => ["Cello song", "Violin song", "Canon", "Agitato", "Return", "High canon", "Farewell"].reduce((t, name, i) => t.replaceAll(`>${"ABCDEFG"[i]}</rehearsal>`, `>${name}</rehearsal>`), text);
const nocturne = () => named(readFileSync(NOCTURNE, "utf8"));
const FOLDERS = {
  nocturne: () => [{ "1 Score.musicxml": nocturne() }, .5],
  "nocturne two": () => [{ "1 Score.musicxml": nocturne(), "2 Second try.musicxml": secondTry(nocturne()) }, .5],
  study: () => [{ "1 First.musicxml": study(), "2 Second.musicxml": study(true) }, .6],
  "study one": () => [{ "1 First.musicxml": study() }, .6],
  "study alone": () => [{ "1 First.musicxml": study() }, .6, undefined, false],
  signs: () => [{ "1 Score.musicxml": signs() }, .8],
  "repeat taken": () => [{ "1 Score.musicxml": returning() }, .6],
  "repeat left out": () => [{ "1 Score.musicxml": returning() }, .6, false],
  // Ten sorts before 2 as text.
  "study ten": () => [{ "1 First.musicxml": study(), "2 Second.musicxml": study(true), "10 Notes 10.musicxml": study(true) }, .6],
};
/** The study with its first eight bars to be repeated. */
const returning = () => study().replaceAll(/(<measure number="1">.*?)(<\/measure>)/g, `$1${REPEAT.start}$2`).replaceAll(/(<measure number="8">.*?)(<\/measure>)/g, `$1${REPEAT.end}$2`);
/** A folder of music, made the first time it is asked for. */
export function folder(name) {
  const dir = join(BUILT, "music", name), stamp = join(dir, ".made"), now = execFileSync("shasum", [fileURLToPath(import.meta.url), NOCTURNE, ...["musicxml", "printed", "repeats"].map(name => join(ROOT, `deck/${name}.py`))], { encoding: "utf8" });
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === now) return dir;
  const [files, pace, repeats, recording = true] = FOLDERS[name](), making = dir + "." + process.pid; rmSync(making, { recursive: true, force: true }); mkdirSync(making, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(making, file), text);
  const score = scoreOf(join(making, Object.keys(files)[0]), repeats), end = score.bars.reduce((a, b) => a + b, 0), clock = bending(end, pace); let start = 0;
  writeFileSync(join(making, "timing.csv"), "bar,beat,seconds\n" + score.bars.map((length, b) => { const rows = []; for (let x = Math.ceil(start / Q) * Q; x < start + length; x += Q) rows.push(`${score.numbers[b]},${(x - start) / Q + 1},${clock[x / Q].toFixed(4)}\n`); start += length; return rows.join(""); }).join(""));
  if (recording) writeFileSync(join(making, "recording.wav"), recorded(score, clock));
  writeFileSync(join(making, ".made"), now);
  rmSync(dir, { recursive: true, force: true }); renameSync(making, dir);
  return dir;
}
/** Where each timed beat of a folder is, as [bar, beat, seconds]. */
export const beatsOf = name => readFileSync(join(folder(name), "timing.csv"), "utf8").trim().split("\n").slice(1).map(line => line.split(",").map(Number));
const made = new Map();
/** A folder's page. build.py leaves a page alone when nothing in it has changed. */
export function page(name) {
  if (!made.has(name)) {
    const path = execFileSync("python3", ["-B", "-c", "import sys,pathlib;sys.path.insert(0,'deck');import build;print(build.built(sys.argv[1],pathlib.Path(sys.argv[2]),rates=[44])[0])", folder(name), BUILT], { cwd: ROOT, encoding: "utf8" }).trim();
    made.set(name, readFileSync(path, "utf8"));
  }
  return made.get(name);
}
export const dataOf = name => JSON.parse(page(name).match(/id="data">(.*?)<\/script>/s)[1]);
if (process.argv[1] === fileURLToPath(import.meta.url)) for (const name of Object.keys(FOLDERS)) console.log(name, Buffer.byteLength(page(name)));
