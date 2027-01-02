// What is heard, and when, measured from the page's own output.
//   node --test tests/sound.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, alone, pianoKey, press, size } from "./deck.mjs";
import { Q, beatsOf, page as html } from "./music.mjs";

const beats = beatsOf("study one");
test("the recording and every version play equally loud, each at one gain that turns nothing up", async () => alone("nocturne two", async p => {
  // The page works its gains out from the notes. Here the real sound is rendered in slices and read the way a loudness meter reads it.
  const out = await p.eval(async () => {
    const { s, Core, voice, wire, measured, trim } = deck, end = s.seconds(s.end), rate = 24000, hop = rate / 10, slice = 8, lead = 1.5;
    const heard = async v => {
      const notes = Core.sounds(v).map(n => ({ ...n, a: s.seconds(n.on), z: s.seconds(n.off) })), steps = [];
      for (let from = 0; from < end; from += slice) {
        const a = Math.max(0, from - lead), z = Math.min(end, from + slice), ctx = new OfflineAudioContext(2, Math.ceil((z - a) * rate), rate), ear = new BiquadFilterNode(ctx, { type: "highshelf", frequency: 1682, gain: 4 });
        ear.connect(new BiquadFilterNode(ctx, { type: "highpass", frequency: 38, Q: -6 })).connect(ctx.destination);
        const buses = wire(ctx, ear);
        for (const n of notes) if (n.z > a + .03 && n.a < z) voice(ctx, buses[n.p], n, Math.max(0, n.a - a), n.z - Math.max(a, n.a), Math.max(0, a - n.a));
        const sound = await ctx.startRendering(), sides = [0, 1].map(c => sound.getChannelData(c));
        for (let i = Math.round((from - a) * rate); i + hop <= sound.length; i += hop) steps.push(sides.reduce((t, d) => { for (let j = i; j < i + hop; j++) t += d[j] ** 2; return t; }, 0) / hop);
      }
      const mean = list => list.reduce((a, b) => a + b, 0) / list.length, lufs = x => 10 * Math.log10(x) - .691;
      const blocks = steps.slice(3).map((_, i) => mean(steps.slice(i, i + 4))).filter(b => lufs(b) > -70), floor = lufs(mean(blocks)) - 10;
      return lufs(mean(blocks.filter(b => lufs(b) > floor)));
    };
    const real = await Promise.all(s.editions.map(e => heard(Core.view(s, e.cells)))), keys = s.editions.map(e => e.key);
    return { real: Object.fromEntries(keys.map((k, i) => [k, real[i]])), measured, trims: Object.fromEntries(["recording", ...keys].map(k => [k, trim(k)])), tape: document.getElementById("recording") && deck.tape.volume };
  });
  const dir = mkdtempSync(join(tmpdir(), "deck-tape-"));
  try {
    writeFileSync(join(dir, "tape.ogg"), Buffer.from(html("nocturne two").match(/id="recording">([^<]*)</)[1], "base64"));
    const log = spawnSync("ffmpeg", ["-nostats", "-i", join(dir, "tape.ogg"), "-af", "ebur128=framelog=quiet", "-f", "null", "-"], { encoding: "utf8" }).stderr;
    out.real.recording = +[...log.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)[1];
  } finally { rmSync(dir, { recursive: true }); }
  const spread = list => Math.max(...list) - Math.min(...list), keys = Object.keys(out.trims), told = JSON.stringify(out);
  assert.ok(spread(keys.map(k => out.real[k] + 20 * Math.log10(out.trims[k]))) < .5, told);
  assert.ok(spread(keys.map(k => out.real[k])) > 1.5, "without the gains they have to differ, or the check proves nothing. " + told);
  assert.ok(keys.every(k => out.trims[k] > 0 && out.trims[k] <= 1) && keys.some(k => out.trims[k] === 1), told);
  assert.ok(Math.abs(out.tape - out.trims.recording) < 1e-6, told);
  // What the player does with them.
  const play = (k, bar) => p.eval(async (k, bar) => { deck.choose(k); deck.jump(deck.s.starts[bar - 1]); deck.start(); for (let i = 0; i < 40 && deck.state.ac.currentTime < .1; i++) await new Promise(ok => setTimeout(ok, 50)); let v = -1; for (let i = 0; i < 20 && Math.abs((v = deck.volume()) - deck.trim(k)) > .0004; i++) await new Promise(ok => setTimeout(ok, 100)); deck.pause(); return +v.toFixed(3); }, k, bar);
  const near = k => +out.trims[k].toFixed(3);
  assert.deepEqual([await play("score", 1), await play("score", 60), await play("second-try", 60)], [near("score"), near("score"), near("second-try")]);
}, size));

test("a held note grows through a crescendo and stays level without one", async () => alone("study", async p => {
  const out = await p.eval(async () => {
    const { s, Core, voice } = deck, rise = async (v, skip = 0) => {
      const n = Core.sounds(v).find(n => n.p === 1 && n.b === 23), length = s.seconds(n.off) - s.seconds(n.on), ctx = new OfflineAudioContext(1, Math.ceil(length * 44100), 44100), bus = new GainNode(ctx); bus.connect(ctx.destination);
      voice(ctx, bus, n, 0, length - skip, skip);
      const w = (await ctx.startRendering()).getChannelData(0), loud = (a, z) => Math.sqrt(w.slice(a * w.length, z * w.length).reduce((t, x) => t + x * x, 0) / ((z - a) * w.length)), end = 1 - skip / length;
      return [loud(.1, .25), loud(end - .2, end - .05)];
    };
    const [plain, swell] = s.editions.map(e => Core.view(s, e.cells)), held = Core.sounds(plain).find(n => n.p === 1 && n.b === 23), length = s.seconds(held.off) - s.seconds(held.on);
    return { plain: await rise(plain), swell: await rise(swell), late: await rise(swell, length / 2) };
  });
  const ratio = ([a, z]) => z / a;
  assert.ok(ratio(out.swell) > 1.5 * ratio(out.plain), JSON.stringify(out)); assert.ok(ratio(out.plain) < 1.4, JSON.stringify(out));
  // Starting halfway through the note picks the swell up where it is, not at its beginning.
  assert.ok(out.late[0] > 1.15 * out.swell[0], JSON.stringify(out));
}, size));

test("the cursor keeps time with the recording and with the quartet through 3/4 and 2/4", async () => alone("study one", async p => {
  for (const key of ["recording", "first"]) {
    const seen = await p.eval(async (key, start) => {
      deck.choose(key); deck.jump(deck.s.unit(start)); deck.start(); const out = [];
      for (let i = 0; i < 28; i++) { await new Promise(ok => setTimeout(ok, 250)); out.push([+document.querySelector("#bars .active").id.slice(1), deck.s.seconds(deck.state.pos), performance.now() / 1000]); }
      deck.pause(); return out;
    }, key, beats.find(b => b[0] === 13)[2]);
    const barOf = sec => beats.filter(b => b[2] <= sec + 1e-4).at(-1)[0];
    for (const [bar, sec] of seen) assert.equal(bar, barOf(sec), key);
    const speed = (seen.at(-1)[1] - seen[4][1]) / (seen.at(-1)[2] - seen[4][2]);
    assert.ok(Math.abs(speed - 1) < .04, `${key} ran at ${speed} of its speed`);
    assert.ok(new Set(seen.map(r => r[0])).size >= 3);
  }
}, size));

test("Pause silences the quartet at once, with no echo after it", async () => alone("study one", async p => {
  await p.eval(() => { deck.jump(deck.s.starts[21]); deck.start(); const { ac } = deck.state; window.meter = new AnalyserNode(ac, { fftSize: 4096 }); deck.output().connect(meter); });
  const level = () => p.eval(() => { const w = new Float32Array(4096); meter.getFloatTimeDomainData(w); return Math.sqrt(w.reduce((t, x) => t + x * x, 0) / w.length); });
  await p.wait(1500); const before = await level();
await p.eval(() => deck.pause()); await p.wait(200); const after = await level();
  assert.ok(before > .005 && after < before / 1000, JSON.stringify({ before, after }));
}, size));

test("an iPhone is told the deck plays music, and Play wakes the sound after a call", async () => alone("study one", async p => {
  // Chromium has no audio session and is never interrupted, so both are stood in for.
  const heard = await p.eval(() => {
    Object.defineProperty(navigator, "audioSession", { value: { type: "auto" } });
    const quiet = navigator.audioSession.type; deck.start(); deck.pause();
    const { ac } = deck.state; let woken = 0;
    Object.defineProperty(ac, "state", { value: "interrupted" }); ac.resume = async () => { woken++; };
    deck.start(); deck.pause();
    return { quiet, playing: navigator.audioSession.type, woken: woken > 0 };
  });
  assert.deepEqual(heard, { quiet: "auto", playing: "playback", woken: true });
}, size));

test("a held piano key keeps sounding and stops when it is let go", async () => alone("study one", async p => {
  // Read the page's own output through a meter on its last gain.
  await p.eval(() => { deck.start(); deck.pause(); const { ac } = deck.state; window.meter = new AnalyserNode(ac, { fftSize: 2048 }); deck.output().connect(meter); });
  const level = () => p.eval(() => { const w = new Float32Array(2048); meter.getFloatTimeDomainData(w); return Math.sqrt(w.reduce((t, x) => t + x * x, 0) / w.length); });
  await p.wait(900); const before = await level();
  await press(p, "#hold"); await pianoKey(p, 62); await p.wait(3500); const held = await level();
  await pianoKey(p, 62); await p.wait(1800); const after = await level();
  assert.ok(held > .01 && before < held / 20 && after < held / 20, JSON.stringify({ before, held, after }));
}, size));

test("Loop takes its first and last bar from two presses, repeats them, and a third press stops", async () => alone("study one", async p => {
  const look = () => p.eval(() => [document.getElementById("loop").getAttribute("aria-pressed"), document.getElementById("against").textContent]);
  const at = bar => p.eval(b => deck.jump(deck.s.starts[b - 1]), bar);
  await at(5); await press(p, "#loop"); assert.deepEqual(await look(), ["mixed", "Loop from 5. A-B at last bar"]);
  // Pressed at an earlier bar, the two ends swap.
  await at(3); await press(p, "#loop"); assert.deepEqual(await look(), ["true", "Looping bars 3 to 5"]);
  assert.deepEqual(await p.eval(() => [deck.state.lo, deck.state.hi, deck.s.bar(deck.state.pos)]), [3, 5, 3]);
  await press(p, "#loop"); assert.deepEqual(await look(), ["false", ""]);
  await press(p, "#loop"); await press(p, "#loop"); assert.deepEqual(await look(), ["true", "Looping bar 3"]);
  for (const key of ["recording", "first"]) {
    await p.eval(k => { deck.choose(k); deck.start(); }, key); const bars = new Set(); let turns = 0, last = 0;
    for (let i = 0; i < 75; i++) { await p.wait(90); const pos = await p.eval(() => deck.state.pos); bars.add(await p.eval(() => deck.s.bar(deck.state.pos))); if (pos < last) turns++; last = pos; }
    assert.deepEqual([[...bars], turns >= 2], [[3], true], key); await p.eval(() => deck.pause());
  }
  await at(10); assert.deepEqual([await p.eval(() => deck.state.looping), ...await look()], [false, "false", ""]);
}, size));

/** Play piano keys while the music runs, each as the playhead passes a place. Gives the line Quote would write. */
const playAlong = (p, key, notes) => p.eval(async (key, notes) => {
  deck.pause(); deck.choose(key); deck.jump(notes[0][1] - 20); deck.start();
  for (const [midi, at] of notes) {
    while (deck.state.pos < at) await new Promise(requestAnimationFrame);
    const k = document.querySelector(`#piano [data-v="${midi}"]`); for (const type of ["pointerdown", "pointerup"]) k.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1 }));
  }
  const shown = document.getElementById("against").textContent; deck.pause(); return [deck.noteLine(), shown];
}, key, notes);
test("a tune played along with the music reaches Quote with its beats, and a chord stacked with Hold has a name instead", async () => alone("study one", async p => {
  // Bar 13 has three beats, so the last note is on the second beat of bar 14.
  const at = await p.eval(() => deck.s.starts[12]), tune = [[62, at], [66, at + 1.5 * Q], [69, at + 2.5 * Q], [74, at + 4 * Q]];
  for (const key of ["recording", "first"]) {
    const [line, shown] = await playAlong(p, key, tune), beats = [...line.matchAll(/beat ([\d.]+)/g)].map(m => +m[1]);
    assert.match(line, /^\d:\d\d\.\d, bar 13, (Recording|First): D4 beat [\d.]+, F#4 beat [\d.]+, A4 beat [\d.]+, bar 14: D5 beat [\d.]+\. $/); assert.match(shown, /^Bar 13: D4 beat/);
    [1, 2.5, 3.5, 2].forEach((beat, i) => assert.ok(Math.abs(beats[i] - beat) < .15, line));
    await press(p, "#clear");
  }
  // A tune played along with two versions has a line for each, and the last is what is being heard.
  await playAlong(p, "recording", tune.slice(0, 1)); const [both] = await playAlong(p, "first", tune.slice(0, 2));
  assert.match(both, /^\d:\d\d\.\d, bar 13, Recording: D4 beat [\d.]+\. \n\d:\d\d\.\d, bar 13, First: D4 beat [\d.]+, F#4 beat [\d.]+\. $/);
  await p.eval(() => deck.choose("recording")); assert.match(await p.eval(() => deck.noteLine()), /, First: D4 .*\n.*, Recording: D4 beat [\d.]+\. $/);
  await press(p, "#clear");
  // The same key while the music is stopped has no beat.
  await pianoKey(p, 62); assert.ok(!(await p.eval(() => deck.noteLine())).includes("beat")); await press(p, "#clear");
  await press(p, "#hold"); const [chord] = await playAlong(p, "first", [[50, at], [54, at + Q / 2], [57, at + Q], [61, at + 1.5 * Q]]);
  assert.match(chord, /: D3 F#3 A3 C#4 \(Dmaj7\) $/); assert.equal(await p.eval(() => document.getElementById("chord").textContent), "Dmaj7");
  // Letting the keys go keeps the name.
  await press(p, "#hold"); assert.match(await p.eval(() => deck.noteLine()), /\(Dmaj7\) $/);
}, size));

/** Gives the newest version a finished performance. The recording stands in for it. */
const PERFORMED = 'document.body.append(Object.assign(document.createElement("script"), { type: "text/plain", id: "performance", textContent: document.getElementById("recording").textContent })); { const store = document.getElementById("data"), song = JSON.parse(store.textContent); song.performanceLevel = song.loudness; store.textContent = JSON.stringify(song); }';
test("Quote names the loop, and a press on a name plays that player alone and names them", async () => alone("study", async p => {
  await p.eval(() => { deck.choose("first"); deck.jump(deck.s.starts[9]); }); await press(p, "#loop"); await p.eval(() => deck.jump(deck.s.starts[12])); await press(p, "#loop");
  assert.match(await p.eval(() => deck.noteLine()), /, bar 10 in loop 10 to 13, First: $/); await press(p, "#loop");
  const name = async n => { const [x, y] = await p.eval(n => { const r = document.querySelectorAll("#staff .abcjs-voice-name")[n].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, n); await p.click(x, y); };
  const heard = () => p.eval(async () => { deck.start(); await new Promise(ok => setTimeout(ok, 400)); const { band } = deck.state, out = [band.on && band.buses.map(b => +b.gain.value.toFixed(2)).join(), !deck.tape.paused]; deck.pause(); return out; });
  assert.deepEqual(await heard(), ["1,1,1,1", false]);
  await name(2); assert.deepEqual(await heard(), ["0,0,1,0", false]);
  assert.deepEqual(await p.eval(() => [[...document.querySelectorAll("#staff .alone")].map(n => n.textContent.trim()).join(), document.getElementById("against").textContent, deck.s.bar(deck.state.pos)]), ["Viola", "Viola alone", 10]);
  assert.match(await p.eval(() => deck.noteLine()), /, First, Viola: $/);
  const faded = () => p.eval(() => [0, 1, 2, 3].map(q => deck.state.geo.notes.filter(n => n.p === q).every(n => n.nodes.every(e => e.classList.contains("silent"))))); assert.deepEqual(await faded(), [true, true, false, true]);
  // The newest version plays as a finished performance, and one player of it from its notes.
  const top = await p.eval(() => deck.state.top.key); await p.eval(k => deck.choose(k), top); assert.deepEqual(await heard(), ["0,0,1,0", false]);
  await name(2); assert.deepEqual(await heard(), [false, true]);
  // The recording can't be taken apart, and says so.
  await name(3); await p.eval(() => deck.choose("recording")); assert.deepEqual(await faded(), [false, false, false, false]); assert.deepEqual(await heard(), [false, true]);
  assert.equal(await p.eval(() => document.getElementById("against").textContent), "Recording can't solo Cello");
}, size, before(html("study"), PERFORMED)));

test("mute leaves the other players and piano sounding, and solo temporarily takes its place", async () => alone("study", async p => {
  const mute = n => press(p, `#mutes button:nth-child(${n})`);
  const keys = () => p.eval(() => [...document.querySelectorAll("#mutes button")].map(b => b.disabled ? "off" : b.ariaPressed));
  const solo = () => p.eval(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "1" })));
  const heard = async () => {
    // Wait for the audio clock to advance through the fade, including a cold start.
    const until = await p.eval(() => deck.state.ac.currentTime + .06);
    for (let i = 0; i < 80 && await p.eval(() => deck.state.ac.currentTime) < until; i++) await p.wait(25);
    return p.eval(() => deck.state.band.on ? deck.state.band.buses.map(b => Math.round(b.gain.value)) : !deck.tape.paused && "file");
  };
  assert.deepEqual(await keys(), ["false", "false", "false", "false"]);
  await press(p, "#play"); assert.equal(await heard(), "file");
  await mute(1); assert.deepEqual(await heard(), [0, 1, 1, 1]);
  assert.match(await p.eval(() => deck.noteLine()), /, without Violin I: $/);
  await p.eval(() => { window.began = deck.state.band.at; });
  await mute(3); assert.deepEqual(await heard(), [0, 1, 0, 1]);
  await solo(); assert.deepEqual(await heard(), [1, 0, 0, 0]);
  await solo(); assert.deepEqual(await heard(), [0, 1, 0, 1]);
  assert.ok(await p.eval(() => deck.state.band.at === window.began));
  await p.eval(() => deck.choose("recording")); assert.equal(await heard(), "file");
  assert.deepEqual(await keys(), ["off", "off", "off", "off"]);
  assert.match(await p.eval(() => deck.noteLine()), /, Recording: $/);
  await p.eval(() => deck.choose("first")); await press(p, "#next"); assert.deepEqual(await heard(), [0, 1, 0, 1]);
  await mute(2); await mute(4); assert.deepEqual(await heard(), [0, 0, 0, 0]);
  await pianoKey(p, 62); assert.match(await p.eval(() => deck.noteLine()), /all players muted: D4 beat/);
  await p.eval(() => deck.choose(deck.state.top.key));
  for (const n of [1, 2, 3, 4]) await mute(n);
  assert.equal(await heard(), "file");
}, size, before(html("study"), PERFORMED)));

test("the metronome clicks on the beats of the recording as it is heard, and only while it is on", async () => alone("nocturne", async p => {
  const out = await p.eval(async () => {
    const wait = ms => new Promise(ok => setTimeout(ok, ms)), RATE = 8000, SIZE = 32768, { s } = deck;
    // Held drones look alike wherever they are laid over each other. What changes from one sample to the next doesn't.
    const change = (x, i, all) => x - (all[i - 1] ?? x);
    const recording = (await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await new Response(new Blob([Uint8Array.from(atob(window.kept), c => c.charCodeAt(0))])).arrayBuffer())).getChannelData(0).map(change);
    deck.choose("recording"); deck.jump(s.starts[41]); deck.start(); const quiet = deck.metronome.out === null; document.getElementById("metronome").click();
    const { ac } = deck.state, [all, clicks] = [0, 1].map(() => new AnalyserNode(ac, { fftSize: SIZE })), sound = new Float32Array(SIZE), click = new Float32Array(SIZE); deck.tone.out.connect(all); deck.metronome.out.connect(clicks);
    const from = deck.state.pos; for (let i = 0; i < 80 && deck.state.pos < from + 60; i++) await wait(100);
    const taken = [], off = [], sure = [];
    for (let k = 0; k < 10; k++) { await wait(300); clicks.getFloatTimeDomainData(click); all.getFloatTimeDomainData(sound); taken.push([s.seconds(deck.state.pos), click.slice(), sound.slice()]); }
    deck.pause();
    for (const [near, click, sound] of taken) {
      const first = click.findIndex((x, i) => i > 200 && Math.abs(x) > .02 && click.slice(i - 200, i).every(y => Math.abs(y) < .002)); if (first < 0) continue;
      // Find the place in the recording that was sounding then, by its waveform alone.
      const ratio = ac.sampleRate / RATE, n = Math.floor(SIZE / ratio), music = Float32Array.from({ length: n }, (_, i) => { let t = 0; for (let j = 0; j < ratio; j++) t += sound[i * ratio + j]; return t / ratio; }).map(change);
      let best = 0, end = 0; for (let e = Math.floor((near - .3) * RATE); e < (near + .3) * RATE; e++) { let d = 0, q = 1e-9; for (let i = 0; i < n; i++) { const x = recording[e - n + i]; d += x * music[i]; q += x * x; } if (d / Math.sqrt(q) > best) { best = d / Math.sqrt(q); end = e; } }
      sure.push(best / Math.hypot(...music));
      const at = end / RATE - (SIZE - first) / ac.sampleRate; off.push(Math.min(...s.clock.map(beat => Math.abs(beat - at))));
    }
    const late = 8192 / ac.sampleRate; document.getElementById("metronome").click(); deck.start(); const stopped = deck.metronome.out === null; deck.pause(); return { off, sure, late, quiet, stopped };
  });
  assert.ok(out.quiet && out.stopped && out.off.length >= 3 && Math.min(...out.sure) > .5 && Math.max(...out.off) < .03, JSON.stringify(out));
  // Clicks timed without the delay the page adds would miss by this much.
  assert.ok(out.late > .1);
}, size, before(html("nocturne"), 'window.kept = document.getElementById("recording").textContent;')));
