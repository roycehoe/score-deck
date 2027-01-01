// The tone keys and the speeds, measured from the page's own output. They play in real time, so they have a file to themselves.
//   node --test tests/filter.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { alone, size } from "./desk.mjs";

test("Only, Boost and Cut go by pitch alone, on the recording and on a version made of notes alike", async () => alone("study one", async p => {
  // How much of what is heard lies in the lit registers, from the keys' own pitches. No score is read.
  const share = (key, mode, lit) => p.eval(async (key, mode, lit) => {
    desk.pause(); desk.tune(mode || "Only", mode ? lit : []); desk.choose(key); desk.jump(desk.s.starts[9]); desk.start();
    const { ac } = desk.state, ear = new AnalyserNode(ac, { fftSize: 16384, smoothingTimeConstant: 0 }), bins = new Float32Array(8192), wave = new Float32Array(2048);
    desk.output().connect(ear); let on = 0, all = 0, peak = 0;
    await new Promise(ok => setTimeout(ok, 1500));
    for (let i = 0; i < 25; i++) {
      await new Promise(ok => setTimeout(ok, 100)); ear.getFloatFrequencyData(bins); ear.getFloatTimeDomainData(wave); peak = Math.max(peak, ...wave.map(Math.abs));
      bins.forEach((db, k) => { const hz = k * ac.sampleRate / 16384, power = 10 ** (db / 10); if (hz < 30) return; all += power; if (lit.includes(hz < 127.1 ? 0 : hz < 254.2 ? 1 : hz < 508.4 ? 2 : 3)) on += power; });
    }
    desk.pause(); desk.output().disconnect(ear); return { on: on / all, peak };
  }, key, mode, lit);
  for (const [key, lit] of [["recording", [2]], ["first", [2, 3]]]) {
    const out = {}; for (const mode of ["Cut", null, "Boost", "Only"]) out[mode] = await share(key, mode, lit);
    const told = key + JSON.stringify(out);
    assert.ok(out.Only.on > .97 && out.null.on < .9 && out.Boost.on > out.null.on + .05 && out.Cut.on < .1, told);
    assert.ok(Object.values(out).every(({ peak }) => peak > .001 && peak < 1), told);
  }
}, size));

test("the cursor stays with the sound when the filter holds it back", async () => alone("nocturne", async p => {
  const lag = await p.eval(async () => {
    const { s } = desk, STEP = .02, from = s.seconds(s.starts[41]);
    const listen = async (mode, rate) => {
      desk.pause(); desk.tune("Boost", mode ? [2, 3] : []); desk.choose("recording"); [...document.querySelectorAll("#rate button")].find(b => parseFloat(b.textContent) === rate).click(); desk.jump(s.starts[41]); desk.start();
      const ear = new AnalyserNode(desk.state.ac, { fftSize: 1024 }), wave = new Float32Array(1024), seen = []; desk.output().connect(ear);
      for (const end = performance.now() + 7000 / rate; performance.now() < end;) { await new Promise(ok => setTimeout(ok, 8)); ear.getFloatTimeDomainData(wave); seen.push([s.seconds(desk.state.pos), desk.tape.currentTime, Math.log(1e-4 + Math.hypot(...wave))]); }
      desk.pause(); desk.output().disconnect(ear); return seen;
    };
    /** Loudness against a clock, evenly spaced. */
    const curve = (seen, clock) => Array.from({ length: 280 }, (_, i) => { const at = from + .6 + i * STEP, near = seen.reduce((a, b) => Math.abs(b[clock] - at) < Math.abs(a[clock] - at) ? b : a); return near[2]; });
    const shift = (a, b) => { let best = 0, top = -Infinity; for (let k = -15; k <= 15; k++) { const x = a.slice(20, 260), y = b.slice(20 + k, 260 + k), mean = l => l.reduce((t, v) => t + v, 0) / l.length, mx = mean(x), my = mean(y), dot = (u, mu, v, mv) => u.reduce((t, c, i) => t + (c - mu) * (v[i] - mv), 0), r = dot(x, mx, y, my) / Math.sqrt(dot(x, mx, x, mx) * dot(y, my, y, my)); if (r > top) { top = r; best = k; } } return best * STEP; };
    // The first pass sends the recording through the audio graph, where the unfiltered pass can be heard too.
    const full = await listen("Boost", 1), half = await listen("Boost", .5), plain = curve(await listen(null, 1), 0);
    return { cursor: shift(plain, curve(full, 0)), half: shift(plain, curve(half, 0)), tape: shift(plain, curve(full, 1)) };
  });
  // The recording's own clock runs ahead of what is heard, and this has to see it, or the check proves nothing.
  assert.ok(Math.abs(lag.cursor) <= .05 && Math.abs(lag.half) <= .05 && lag.tape > .1, JSON.stringify(lag));
}, size));

test("Pause silences a filtered version at once", async () => alone("study one", async p => {
  await p.eval(() => { desk.choose("first"); desk.tune("Only", [2]); desk.jump(desk.s.starts[21]); desk.start(); window.meter = new AnalyserNode(desk.state.ac, { fftSize: 4096 }); desk.output().connect(meter); });
  const level = () => p.eval(() => { const w = new Float32Array(4096); meter.getFloatTimeDomainData(w); return Math.hypot(...w); });
  await p.wait(1500); const before = await level(); await p.eval(() => desk.pause()); await p.wait(200); const after = await level();
  assert.ok(before > .1 && after < before / 1000, JSON.stringify({ before, after }));
}, size));

test("the speed keys change what plays", async () => alone("study one", async p => {
  for (const key of ["recording", "first"]) for (const rate of await p.eval(() => [...document.querySelectorAll("#rate button")].map(b => parseFloat(b.textContent)).filter(v => v !== 1))) {
    const speed = await p.eval(async (key, rate) => {
      desk.pause(); desk.choose(key); desk.jump(desk.s.starts[4]); [...document.querySelectorAll("#rate button")].find(b => parseFloat(b.textContent) === rate).click(); desk.start();
      await new Promise(ok => setTimeout(ok, 900)); const a = [desk.s.seconds(desk.state.pos), performance.now()]; await new Promise(ok => setTimeout(ok, 2500)); const z = [desk.s.seconds(desk.state.pos), performance.now()];
      desk.pause(); return (z[0] - a[0]) / (z[1] - a[1]) * 1000;
    }, key, rate);
    assert.ok(Math.abs(speed / rate - 1) < .05, `${key} at ${rate} ran at ${speed}`);
  }
}, size));
