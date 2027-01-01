// What a folder may hold: the score files, the timing and the recording, and what is said about a bad one.
//   node --test tests/folder.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Q, REPEAT, ROOT, beatsOf, folder, musicxml, scoreOf, study } from "./music.mjs";

/** Run code with a folder that is deleted afterwards. */
async function within(run) { const dir = mkdtempSync(join(tmpdir(), "deck-folder-")); try { return await run(dir); } finally { rmSync(dir, { recursive: true }); } }
/** The tests count 24 to a quarter note. */
const UNIT = Q / 24;
/** What musicxml.py makes of some bars, as one player's rows. */
const read = (bars, options) => within(dir => { writeFileSync(join(dir, "score.musicxml"), typeof bars === "string" ? bars : musicxml(bars, options)); return scoreOf(join(dir, "score.musicxml")); });
const rows = async (...lines) => { const score = await read(lines.map(line => ({ parts: [line] }))); assert.ok(!score.error, score.error); return { ...score, line: score.rows.filter(r => r[3] === 0).map(([bar, x, length, , pitches, { print, tech, ...more }]) => [bar, x / UNIT, length / UNIT, pitches, { ...more, ...(tech && tech !== "arco" ? { tech } : {}) }]), printed: score.rows.filter(r => r[3] === 0).map(r => r[5].print.map(([, ...rest]) => rest)) }; };
/** Builds a folder's page and gives the refusal or the notices, and the page's data. */
const build = dir => {
  const run = spawnSync("python3", ["-B", "-c", "import json,sys;sys.path.insert(0,'deck');import build\ntry: data,notices=build.read(build.Folder(sys.argv[1])); print(json.dumps(dict(data=data,notices=notices)))\nexcept build.Refused as e: print(json.dumps(dict(refused=str(e))))", dir], { cwd: ROOT, encoding: "utf8", maxBuffer: 1e8 });
  assert.equal(run.status, 0, run.stderr); return JSON.parse(run.stdout);
};
/** The study's folder, to be spoilt. */
const spoil = (change, name = "study") => within(async dir => { const from = folder(name); for (const file of readdirSync(from)) if (file !== ".made") copyFileSync(join(from, file), join(dir, file)); await change(dir); return build(dir); });

test("a note keeps its pitch, length, loudness, marks and words", async () => {
  const { line, left_out } = await rows('F#4+Bb4:36,mf,accent,staccato,( r:12 D5:48,trem,)', "G4:48,pizz,< G4:48,x,!", 'A4:96,arco,"dolce"');
  assert.deepEqual(line, [
    [1, 0, 36, "F#4+Bb4", { art: "staccato+accent", dyn: "mf", slur: "start" }], [1, 36, 12, "", {}], [1, 48, 48, "D5", { tech: "tremolo", slur: "stop" }],
    [2, 0, 48, "G4", { tech: "pizzicato", hair: "cresc" }], [2, 48, 48, "G4", { tech: "damped pizzicato", hair: "stop" }], [3, 0, 96, "A4", { words: "dolce" }],
  ]);
  assert.deepEqual(left_out, {});
});

test("notes that were only split to be printed are put back together, and a tie over the bar line is kept", async () => {
  assert.deepEqual((await rows("G4:48,~ G4:24,~ G4:24,~", "G4:96")).line, [[1, 0, 96, "G4", { hold: 1 }], [2, 0, 96, "G4", {}]]);
  assert.deepEqual((await rows("r:48 r:24 r:24")).line, [[1, 0, 96, "", {}]]);
});

test("two voices in one part become chords", async () => {
  const voice = (n, name, length) => `<note><pitch><step>${name[0]}</step><octave>${name[1]}</octave></pitch><duration>${length * UNIT}</duration><voice>${n}</voice><type>half</type></note>`;
  const { line, left_out } = await rows(voice(1, "E5", 96) + `<backup><duration>${96 * UNIT}</duration></backup>` + voice(2, "G4", 48) + voice(2, "A4", 48));
  assert.deepEqual(line, [[1, 0, 48, "G4+E5", { hold: 1 }], [1, 48, 48, "A4+E5", {}]]); assert.deepEqual(left_out, { "bar with two voices in one part (shown as chords)": 1 });
});

test("strokes through a stem become the repeated notes they stand for", async () => {
  for (const [n, count] of [[1, 4], [2, 8]]) assert.deepEqual((await rows(`G4:48,trem${n} r:48`)).line.filter(r => r[3]).map(r => r[2]), Array(count).fill(48 / count));
  const pair = type => `,<ornaments><tremolo type="${type}">3</tremolo></ornaments>`, { line } = await rows(`C4:24*2:1${pair("start")} E4:24*2:1${pair("stop")} r:72`);
  assert.deepEqual(line.slice(0, 8).map(r => [r[1], r[2], r[3]]), Array.from({ length: 8 }, (_, i) => [i * 3, 3, i % 2 ? "E4" : "C4"]));
});

test("grace notes and the signs over a note are read, and one the deck can't show is counted", async () => {
  const { line, left_out } = await rows('B4:slash A4:grace G4:96,<fermata/>,<ornaments><trill-mark/><accidental-mark>flat</accidental-mark></ornaments>', "G4:96,fp,<technical><fingering>2</fingering></technical>");
  assert.deepEqual(line.map(r => r[4]), [{ art: "fermata+trill", trill: "b", graces: [["B4", 16, 1], ["A4", 16, 0]] }, { stress: "fp" }]); assert.deepEqual(left_out, { fingering: 1 });
  assert.deepEqual((await rows("r:96,<fermata/>")).line, [[1, 0, 96, "", { art: "fermata" }]], "over an empty bar");
  assert.deepEqual((await rows("G4:96 A4:grace B4:grace", "C5:96")).line[1][4], { graces: [["A4", 16, 0], ["B4", 16, 0]] }, "graces before a bar line go with the next note");
});

test("a rhythm is printed as the file writes it, in groups of any size and down to 64ths", async () => {
  const run = (count, text) => Array(count).fill("C5:" + text).join(" "), one = async text => { const { line, printed } = await rows(text); return [line, printed.flat()]; };
  for (const [count, time, length, left] of [[3, 2, 12, 72], [5, 4, 6, 72], [6, 4, 6, 72], [7, 8, 3, 72], [11, 8, 3, 72], [7, 4, 12, 48]]) {
    const [line, printed] = await one(`${run(count, `${length}*${count}:${time}`)} r:${left}`); assert.equal(line.length, count + 1); assert.deepEqual(printed[0].slice(0, 2), [length * 8 / 3, [count, time, count, String(count)]]);
    line.slice(0, count).forEach((r, i) => assert.ok(Math.abs(r[1] - i * length * time / count) < 1 / 500)); assert.ok(printed.slice(1, count).every(piece => !piece[1]), "one number for the group");
  }
  const [fast, sizes] = await one(run(16, "1.5") + " r:72"); assert.deepEqual([fast[1].slice(0, 3), sizes[0][0]], [[1, 1.5, 1.5], 4]);
  assert.deepEqual((await one("C5:36 D5:12 E5:48"))[1].map(piece => piece[0]), [96, 32, 128]);
});

test("a repeat is written out in the order it is played, with what the barlines and words ask for", async () => {
  const order = async bars => (await read(bars.map(bar => ({ ...bar, parts: ["G4:96"] })))).numbers.join(" "), { start, end, first, firstEnd, second, secondEnd } = REPEAT, says = words => ({ start: `<direction><direction-type><words>${words}</words></direction-type></direction>` }), sign = name => ({ start: `<direction><direction-type><${name}/></direction-type></direction>` });
  assert.equal(await order([{}, { end }, {}]), "1 2 1 2 3"); assert.equal(await order([{}, { start }, { end }, {}]), "1 2 3 2 3 4");
  assert.equal(await order([{ start }, { start: first, end: firstEnd }, { start: second, end: secondEnd }, {}]), "1 2 1 3 4"); assert.equal(await order([{ start }, { end: end.replace("/>", ' times="3"/>') }]), "1 2 1 2 1 2");
  assert.equal(await order([{}, says("Fine"), {}, says("D.C. al Fine")]), "1 2 3 4 1 2"); assert.equal(await order([{}, sign("segno"), says("To Coda"), says("D.S. al Coda"), says("Coda"), {}]), "1 2 3 4 2 3 5 6");
});

test("slurs: one that hangs on a rest moves to the nearest note, one that starts where another ends needs no stop, and one inside another is counted", async () => {
  assert.deepEqual((await rows("r:24,( G4:24 A4:24 B4:24,)")).line.map(r => r[4].slur || ""), ["", "start", "", "stop"]);
  assert.deepEqual((await rows("F4:24,( G4:24,),( A4:24 B4:24,)")).line.map(r => r[4].slur || ""), ["start", "start", "", "stop"]);
  const { line, left_out } = await rows('F4:24,<slur type="start" number="2"/> G4:24,( A4:24,) B4:24,<slur type="stop" number="2"/>');
  assert.deepEqual(line.map(r => r[4].slur || ""), ["start", "", "", "stop"]); assert.deepEqual(left_out, { "slur inside another": 1 });
});

test("a hairpin left open closes at the end, and one with no note to close on is counted", async () => {
  assert.deepEqual((await rows("F4:48,< G4:48")).line.map(r => r[4].hair || ""), ["cresc", "stop"]);
  const { line, left_out } = await rows("F4:48 G4:48,>,!"); assert.ok(line.every(r => !r[4].hair)); assert.deepEqual(left_out, { "hairpin under the last note": 1 });
});

test("rehearsal marks, tempos, chord symbols, meters, keys and a short first bar are read", async () => {
  const score = await read([{ meter: "3/4", key: 2, mark: "Opening", tempo: 90, parts: ["A4:24", "r:24", "r:24", "r:24"] }, { parts: ["D5:72"], chords: [[0, "D", "major"], [48, "A", "dominant", "G"]] }, { meter: "6/8", key: -3, parts: ["Eb5:72"] }]);
  assert.deepEqual([score.bars.map(n => n / UNIT), score.meters, score.keys], [[24, 72, 72], ["3/4", "3/4", "6/8"], [2, 2, -3]]);
  assert.deepEqual([score.marks, score.tempos, score.chords.map(([at, name]) => [at / UNIT, name])], [[[0, "Opening"]], [[0, 90]], [[24, "D"], [72, "A7/G"]]]);
});

test("a score the deck can't show is refused, with the reason and the place", async () => {
  const said = async (bars, options) => (await read(bars, options)).error;
  assert.match(await said([{ parts: ["G4:96"] }], { players: 3 }), /It has 3 parts\. The deck takes a string quartet/);
  assert.match(await said([{}, { parts: [`<note><pitch><step>G</step><octave>4</octave></pitch><duration>${Q / 5}</duration></note>`] }]), /Bar 2, violin 1: a note or a gap there has no printed value/);
  assert.match(await said("hello"), /It isn't MusicXML/); assert.match(await said("<score-timewise/>"), /partwise/);
  assert.match(await said(musicxml([{ parts: ["G4:96"] }]).replace("<sign>C</sign><line>3</line>", "<sign>C</sign><line>1</line>")), /viola has a clef the deck doesn't know \(C1\)/);
  assert.match(await said(musicxml([{ parts: ["G#4:96"] }]).replace("<alter>1<", "<alter>0.5<")), /quarter tones/);
});

test("a folder gives its versions in order, its chords and its timing, and says what isn't shown", async () => {
  const { data, notices } = build(folder("study")); assert.deepEqual([data.editions.map(e => e.label), data.guessed, notices], [["First", "Second"], false, []]);
  assert.deepEqual([data.editions[0].chart, data.editions[1].chart.slice(0, 2)], [null, [[0, "G"], [4 * Q, "C6"]]]);
  assert.match(build(folder("nocturne")).notices.join(), /^Score: not shown as written: 4 × bar with two voices in one part/);
});

test("a folder that is missing something is refused in words that say what to do", async () => {
  const said = async (change, name) => (await spoil(change, name)).refused, timing = text => dir => writeFileSync(join(dir, "timing.csv"), text);
  assert.match(await said(dir => copyFileSync(join(dir, "recording.wav"), join(dir, "recording.mp3"))), /has 2 files called recording\. Keep one/);
  assert.match(await said(dir => { rmSync(join(dir, "1 First.musicxml")); rmSync(join(dir, "2 Second.musicxml")); }), /has no score\. Put a MusicXML file in it/);
  assert.match(await said(dir => copyFileSync(join(dir, "1 First.musicxml"), join(dir, "3 first.musicxml"))), /would have the same name on their keys: First, Second, first/);
  assert.match(await said(dir => writeFileSync(join(dir, "recording.wav"), "not a sound")), /ffmpeg couldn't read the sound/);
  assert.match(await said(timing("bar,beat,seconds\n1,1,0\n99,1,8\n")), /Line 3 of timing\.csv is at bar 99, beat 1, which the score doesn't have/);
  assert.match(await said(timing("bar,beat,seconds\n1,1,4\n2,1,3\n")), /Line 3 of timing\.csv doesn't come after the line before it/);
  assert.match(await said(timing("bar,beat,seconds\n1,1,0\n2,1,9999\n")), /goes on after the recording has ended/); assert.match(await said(timing("measure,time\n1,0\n")), /needs the columns bar and seconds/);
});

test("a folder without timing opens on a guess and says so, and a version whose bars differ is left out", async () => {
  const guess = await spoil(dir => rmSync(join(dir, "timing.csv"))); assert.equal(guess.data.guessed, true); assert.match(guess.notices.join(), /There is no timing\.csv.* a guess/);
  const odd = await spoil(dir => writeFileSync(join(dir, "1 First.musicxml"), study().replace(/<measure number="30">[^]*?<\/measure>/g, ""))); assert.deepEqual(odd.data.editions.map(e => e.label), ["Second"]); assert.match(odd.notices.join(), /First is left out, because its bars don't match/);
});

test("a folder without a recording opens on the versions alone, at the times in timing.csv or at the score's own tempo", async () => {
  const { data, notices } = build(folder("study alone")), beats = beatsOf("study alone"), last = beats.at(-1)[2], step = last - beats.at(-2)[2]; assert.equal(data.loudness, undefined); assert.match(notices.join(), /There is no recording, so the deck plays the versions alone/);
  assert.ok(Math.abs(data.clock.at(-2) - last) < .001 && Math.abs(data.clock.at(-1) - last - step) < .001, `${data.clock.slice(-2)} after ${last}`);
  const untimed = await spoil(dir => { rmSync(join(dir, "recording.wav")); rmSync(join(dir, "timing.csv")); }); assert.equal(untimed.data.guessed, false); assert.ok(Math.abs(untimed.data.clock[4] - 4 * 60 / 100) < .001, String(untimed.data.clock[4]));
});

test("--check says which bars the newest version changed, and how, or why it can't be read", async () => {
  const check = dir => spawnSync("python3", ["-B", join(ROOT, "score_deck.py"), dir, "--check"], { encoding: "utf8" }), { stdout, status } = check(folder("study")); assert.equal(status, 0);
  assert.match(stdout, /^Second against First:\nbar 1, violin 1\n  was  D5 on beat 1 for 2, p; .*\n  now  D5 on beat 1 for 2, p, crescendo starts; /); assert.match(stdout, /bar 20, violin 1\n  was  C5 on beat 1 for 1; D5 on beat 2 for 0\.5; C5 on beat 2\.5 for 1\.5\n  now  C5 on beat 1 for 1; D5 on beat 2 for 0\.5; E5 on beat 2\.5 for 1\.5/); assert.doesNotMatch(stdout, /bar 4,/);
  assert.match(check(folder("study ten")).stdout, /Notes 10 has the same notes and signs as Second\./); assert.match(check(folder("signs")).stdout, /can show this version\. There is no version before it/);
  await within(async dir => { for (const file of readdirSync(folder("study"))) copyFileSync(join(folder("study"), file), join(dir, file)); writeFileSync(join(dir, "3 Third.musicxml"), "half a fi"); const bad = check(dir); assert.equal(bad.status, 1); assert.match(bad.stderr, /3 Third\.musicxml can't be shown/); });
});

test("the timing says whether the recording takes a repeat, and without it the recording's length does", async () => {
  const numbers = found => found.data.numbers.slice(6, 10).join(" ");
  for (const [name, order] of [["repeat taken", "7 8 1 2"], ["repeat left out", "7 8 9 10"]]) { assert.equal(numbers(build(folder(name))), order); assert.equal(numbers(await spoil(dir => rmSync(join(dir, "timing.csv")), name)), order, name + ", without its timing"); }
  const back = await spoil(dir => writeFileSync(join(dir, "timing.csv"), "bar,beat,seconds\n1,1,0\n9,1,9\n4,1,12\n"), "repeat taken"); assert.match(back.refused, /Line 4 of timing\.csv doesn't come after the line before it\. The score has no repeat that goes back there/);
});

const needsNumpy = { skip: spawnSync("python3", ["-c", "import numpy"]).status && spawnSync("uv", ["--version"]).error ? "needs numpy or uv" : false };
test("the timing finder gets a recording's beats back from its sound, and finds out whether it takes the repeat", needsNumpy, async () => {
  const python = spawnSync("python3", ["-c", "import numpy"]).status ? ["uv", "run", "-q", "--no-project", "--with", "numpy", "python"] : ["python3"];
  const finder = dir => [python[0], [...python.slice(1), "-B", join(ROOT, "find_timing.py"), dir], { encoding: "utf8" }], rowsOf = text => text.trim().split("\n").slice(1).map(line => line.split(",").map(Number));
  const check = (name, files) => within(async dir => {
    for (const file of files) copyFileSync(join(folder(name), file), join(dir, file));
    await promisify(execFile)(...finder(dir));
    const text = readFileSync(join(dir, "timing.csv"), "utf8"), found = rowsOf(text), truth = beatsOf(name); let at = 0;
    // A repeated bar has the same number both times, so the beats are matched in order.
    const off = found.map(([bar, beat, sec]) => { while (truth[at] && (truth[at][0] !== bar || truth[at][1] !== beat)) at++; return truth[at] ? Math.abs(truth[at++][2] - sec) : Infinity; }).sort((a, b) => a - b);
    assert.ok(off.length > 50 && off[off.length >> 1] < .06 && off[Math.floor(off.length * .9)] < .15, `${name}: ${off.length} beats, ${off[off.length >> 1]} in the middle, ${off.at(-1)} at worst`);
    assert.equal(found.filter(([bar, beat]) => bar === 3 && beat === 1).length, truth.filter(([bar, beat]) => bar === 3 && beat === 1).length, name);
    const again = spawnSync(...finder(dir)); assert.equal(again.status, 1); assert.match(again.stderr, /has a timing\.csv already/); assert.equal(readFileSync(join(dir, "timing.csv"), "utf8"), text);
  });
  await check("study", ["1 First.musicxml", "recording.wav"]);
  await Promise.all(["repeat taken", "repeat left out"].map(name => check(name, ["1 Score.musicxml", "recording.wav"])));
});

test("the browser's own deck serves the page to this computer alone, and takes in a changed folder", async () => within(async dir => {
  for (const file of ["1 First.musicxml", "recording.wav", "timing.csv"]) copyFileSync(join(folder("study"), file), join(dir, file));
  const server = spawn("python3", ["-B", join(ROOT, "score_deck.py"), dir, "--port", "0", "--no-browser"], { env: { ...process.env, SCORE_DECK_BUILT: join(dir, "built") } }); let said = ""; for (const from of [server.stdout, server.stderr]) from.on("data", d => said += d);
  const until = async pattern => { for (let i = 0; i < 200; i++) { const found = said.match(pattern); if (found) return found; await new Promise(ok => setTimeout(ok, 100)); } throw Error("Never said " + pattern + ": " + said); };
  try {
    const at = (await until(/open at (\S+)/))[1], get = (path, headers) => fetch(at + path, { headers });
    const page = await (await get("")).text(), mark = await (await get("mark")).text(); assert.ok(page.includes(`const MARK = "${mark}"`)); assert.equal((await get("recording.wav")).status, 404);
    const stranger = execFileSync("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "-H", "Host: example.com", at], { encoding: "utf8" }); assert.equal(stranger, "403");
    writeFileSync(join(dir, "2 Second.musicxml"), study(true)); await until(/Took in the changes.*newest version is Second/); assert.notEqual(await (await get("mark")).text(), mark);
    // A file that can't be read leaves the page as it was.
    const good = await (await get("mark")).text(); writeFileSync(join(dir, "3 Third.musicxml"), "half a fi"); await until(/The page stays as it was\. 3 Third\.musicxml can't be shown/); assert.equal(await (await get("mark")).text(), good);
  } finally { server.kill(); }
}));
