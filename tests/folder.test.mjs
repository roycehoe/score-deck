// What a folder may hold: the score files, the timing and the recording, and what is said about a bad one.
//   node --test tests/folder.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, beatsOf, folder, musicxml, scoreOf, study } from "./music.mjs";

/** Run code with a folder that is deleted afterwards. */
async function within(run) { const dir = mkdtempSync(join(tmpdir(), "desk-folder-")); try { return await run(dir); } finally { rmSync(dir, { recursive: true }); } }
/** What musicxml.py makes of some bars, as one player's rows. */
const read = (bars, options) => within(dir => { writeFileSync(join(dir, "score.musicxml"), typeof bars === "string" ? bars : musicxml(bars, options)); return scoreOf(join(dir, "score.musicxml")); });
const rows = async (...lines) => { const score = await read(lines.map(line => ({ parts: [line] }))); assert.ok(!score.error, score.error); return { ...score, line: score.rows.filter(r => r[3] === 0).map(([bar, x, length, , ...rest]) => [bar, x, length, ...rest]) }; };
/** Builds a folder's page and gives the refusal or the notices, and the page's data. */
const build = dir => {
  const run = spawnSync("python3", ["-B", "-c", "import json,sys;sys.path.insert(0,'desk');import build\ntry: data,notices=build.read(build.Folder(sys.argv[1])); print(json.dumps(dict(data=data,notices=notices)))\nexcept build.Refused as e: print(json.dumps(dict(refused=str(e))))", dir], { cwd: ROOT, encoding: "utf8", maxBuffer: 1e8 });
  assert.equal(run.status, 0, run.stderr); return JSON.parse(run.stdout);
};
/** The study's folder, to be spoilt. */
const spoil = (change, name = "study") => within(async dir => { const from = folder(name); for (const file of readdirSync(from)) if (file !== ".made") copyFileSync(join(from, file), join(dir, file)); await change(dir); return build(dir); });

test("a note keeps its pitch, length, loudness, marks and words", async () => {
  const { line, left_out } = await rows('F#4+Bb4:36,mf,accent,staccato,( r:12 D5:48,trem,)', "G4:48,pizz,< G4:48,x,!", 'A4:96,arco,"dolce"');
  assert.deepEqual(line, [
    [1, 0, 36, "F#4+Bb4", 0, "staccato+accent", "mf", "arco", "start"], [1, 36, 12], [1, 48, 48, "D5", 0, "", "", "tremolo", "stop"],
    [2, 0, 48, "G4", 0, "", "", "pizzicato", "", "cresc"], [2, 48, 48, "G4", 0, "", "", "damped pizzicato", "", "stop"], [3, 0, 96, "A4", 0, "", "", "arco", "", "", "dolce"],
  ]);
  assert.deepEqual(left_out, {});
});

test("notes that were only split to be printed are put back together, and a tie over the bar line is kept", async () => {
  assert.deepEqual((await rows("G4:48,~ G4:24,~ G4:24,~", "G4:96")).line, [[1, 0, 96, "G4", 1, "", "", "arco"], [2, 0, 96, "G4", 0, "", "", "arco"]]);
  assert.deepEqual((await rows("r:48 r:24 r:24")).line, [[1, 0, 96]]);
});

test("two voices in one part become chords", async () => {
  const voice = (n, name, length) => `<note><pitch><step>${name[0]}</step><octave>${name[1]}</octave></pitch><duration>${length}</duration><voice>${n}</voice><type>half</type></note>`;
  const { line, left_out } = await rows(voice(1, "E5", 96) + "<backup><duration>96</duration></backup>" + voice(2, "G4", 48) + voice(2, "A4", 48));
  assert.deepEqual(line, [[1, 0, 48, "G4+E5", 1, "", "", "arco"], [1, 48, 48, "A4+E5", 0, "", "", "arco"]]); assert.deepEqual(left_out, { "bar with two voices in one part (shown as chords)": 1 });
});

test("strokes through a stem become the repeated notes they stand for", async () => {
  for (const [n, count] of [[1, 4], [2, 8]]) assert.deepEqual((await rows(`G4:48,trem${n} r:48`)).line.filter(r => r[3]).map(r => r[2]), Array(count).fill(48 / count));
});

test("signs the desk can't show are counted, and a loud start that drops keeps its accent", async () => {
  const { line, left_out } = await rows("<note><grace/><pitch><step>A</step><octave>4</octave></pitch></note>" + "<note><pitch><step>G</step><octave>4</octave></pitch><duration>96</duration><type>whole</type><notations><fermata/><ornaments><trill-mark/></ornaments></notations></note>", "G4:96,fp");
  assert.deepEqual(line.map(r => r[3]), ["G4", "G4"]); assert.deepEqual(line[1].slice(5, 7), ["accent", "p"]);
  assert.deepEqual(left_out, { "grace note": 1, fermata: 1, trill: 1, "fp (shown as p with an accent)": 1 });
});

test("slurs: one that hangs on a rest moves to the nearest note, one that starts where another ends needs no stop, and one inside another is counted", async () => {
  assert.deepEqual((await rows("r:24,( G4:24 A4:24 B4:24,)")).line.map(r => r[8] || ""), ["", "start", "", "stop"]);
  assert.deepEqual((await rows("F4:24,( G4:24,),( A4:24 B4:24,)")).line.map(r => r[8] || ""), ["start", "start", "", "stop"]);
  const { line, left_out } = await rows('F4:24,<slur type="start" number="2"/> G4:24,( A4:24,) B4:24,<slur type="stop" number="2"/>');
  assert.deepEqual(line.map(r => r[8] || ""), ["start", "", "", "stop"]); assert.deepEqual(left_out, { "slur inside another": 1 });
});

test("a hairpin left open closes at the end, and one with no note to close on is counted", async () => {
  assert.deepEqual((await rows("F4:48,< G4:48")).line.map(r => r[9] || ""), ["cresc", "stop"]);
  const { line, left_out } = await rows("F4:48 G4:48,>,!"); assert.ok(line.every(r => !r[9])); assert.deepEqual(left_out, { "hairpin under the last note": 1 });
});

test("rehearsal marks, tempos, chord symbols, meters, keys and a short first bar are read", async () => {
  const score = await read([{ meter: "3/4", key: 2, mark: "Opening", tempo: 90, parts: ["A4:24", "r:24", "r:24", "r:24"] }, { parts: ["D5:72"], chords: [[0, "D", "major"], [48, "A", "dominant", "G"]] }, { meter: "6/8", key: -3, parts: ["Eb5:72"] }]);
  assert.deepEqual([score.bars, score.meters, score.keys], [[24, 72, 72], ["3/4", "3/4", "6/8"], [2, 2, -3]]);
  assert.deepEqual([score.marks, score.tempos, score.chords], [[[0, "Opening"]], [[0, 90]], [[24, "D"], [72, "A7/G"]]]);
});

test("a score the desk can't show is refused, with the reason and the place", async () => {
  const said = async (bars, options) => (await read(bars, options)).error;
  assert.match(await said([{ parts: ["G4:96"] }], { players: 3 }), /It has 3 parts\. The desk takes a string quartet/);
  assert.match(await said(musicxml([{}, { parts: ["G4:96"] }]).replace("<divisions>24<", "<divisions>35<")), /Bar 1, violin 1: it has a rhythm the desk can't show yet/);
  assert.match(await said("hello"), /It isn't MusicXML/); assert.match(await said("<score-timewise/>"), /partwise/);
  assert.match(await said(musicxml([{ parts: ["G4:96"] }]).replace("<sign>C</sign><line>3</line>", "<sign>C</sign><line>1</line>")), /viola has a clef the desk doesn't know \(C1\)/);
  assert.match(await said(musicxml([{ parts: ["G#4:96"] }]).replace("<alter>1<", "<alter>0.5<")), /quarter tones/);
});

test("a folder gives its versions in order, its chords and its timing, and says what isn't shown", async () => {
  const { data, notices } = build(folder("study")); assert.deepEqual([data.editions.map(e => e.label), data.guessed, notices], [["First", "Second"], false, []]);
  assert.deepEqual([data.editions[0].chart, data.editions[1].chart.slice(0, 2)], [null, [[0, "G"], [96, "C6"]]]);
  assert.match(build(folder("nocturne")).notices.join(), /^Score: not shown as written: .*120 × grace note.*30 × trill/);
});

test("a folder that is missing something is refused in words that say what to do", async () => {
  const said = async (change, name) => (await spoil(change, name)).refused, timing = text => dir => writeFileSync(join(dir, "timing.csv"), text);
  assert.match(await said(dir => rmSync(join(dir, "recording.wav"))), /needs one recording, in a file called recording.* It has none/);
  assert.match(await said(dir => copyFileSync(join(dir, "recording.wav"), join(dir, "recording.mp3"))), /It has 2/);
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

test("the timing finder gets a recording's beats back from its sound", { skip: spawnSync("python3", ["-c", "import numpy"]).status && spawnSync("uv", ["--version"]).error ? "needs numpy or uv" : false }, async () => {
  const python = spawnSync("python3", ["-c", "import numpy"]).status ? ["uv", "run", "-q", "--no-project", "--with", "numpy", "python"] : ["python3"];
  await within(async dir => {
    for (const file of ["1 First.musicxml", "recording.wav"]) copyFileSync(join(folder("study"), file), join(dir, file));
    execFileSync(python[0], [...python.slice(1), "-B", join(ROOT, "find_timing.py"), dir], { encoding: "utf8" });
    const text = readFileSync(join(dir, "timing.csv"), "utf8"), truth = new Map(beatsOf("study").map(([bar, beat, sec]) => [bar + ":" + beat, sec])), off = text.trim().split("\n").slice(1).map(l => l.split(",")).map(([bar, beat, sec]) => Math.abs(truth.get(bar + ":" + beat) - sec)).sort((a, b) => a - b);
    assert.ok(off.length > 50 && off[off.length >> 1] < .06 && off[Math.floor(off.length * .9)] < .15, `${off.length} beats, ${off[off.length >> 1]} in the middle, ${off.at(-1)} at worst`);
    const again = spawnSync(python[0], [...python.slice(1), "-B", join(ROOT, "find_timing.py"), dir], { encoding: "utf8" }); assert.equal(again.status, 1); assert.match(again.stderr, /has a timing\.csv already/); assert.equal(readFileSync(join(dir, "timing.csv"), "utf8"), text);
  });
});

test("the browser's own desk serves the page to this computer alone, and takes in a changed folder", async () => within(async dir => {
  for (const file of ["1 First.musicxml", "recording.wav", "timing.csv"]) copyFileSync(join(folder("study"), file), join(dir, file));
  const server = spawn("python3", ["-B", join(ROOT, "score_desk.py"), dir, "--port", "0", "--no-browser"], { env: { ...process.env, SCORE_DESK_BUILT: join(dir, "built") } }); let said = ""; for (const from of [server.stdout, server.stderr]) from.on("data", d => said += d);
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
