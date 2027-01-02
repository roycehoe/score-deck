"use strict";
(async () => {
const $ = id => document.getElementById(id);
const data = JSON.parse($("data").textContent);
const s = Core.song(data), { Q, NAMES, LEVELS } = Core;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const mix = (a, b, f) => a + (b - a) * f;
const time = t => Math.floor(t / 60) + ":" + String(Math.floor(t) % 60).padStart(2, "0");
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
/** In the score's time, too short to hear or to see. */
const NEAR = Q / 2400;
const say = text => { $("status").textContent = text; writeScreen(); };

// ---------------------------------------------------------------- versions
const editions = s.editions.map(e => ({ ...e, view: Core.view(s, e.cells) }));
const top = editions.at(-1), versions = [...($("recording") ? [{ key: "recording", label: "Recording" }] : []), ...editions];
// What is heard and which score is on screen. They differ while the recording plays.
let key = top.key, shown = top, pos = 0, playing = false, looping = false, lo = 1, hi = 1, loopStart = 0, rate = 1, alone = null;
let muted = [];
const muting = () => key !== "recording" && alone === null && muted.length > 0;
const audible = p => alone === null ? !muted.includes(p) : p === alone;
const players = chosen => new Intl.ListFormat("en-GB").format(NAMES.filter((_, p) => chosen(p)));
/** The edition one step earlier, which the red notes compare against. */
const before = edition => editions[editions.indexOf(edition) - 1];
const barAt = u => s.bar(Math.min(u, s.end - NEAR));
const from = b => s.starts[b - 1];

// ---------------------------------------------------------------- sound
const LOUD = { pppp: .06, ppp: .1, pp: .16, p: .24, mp: .34, mf: .46, f: .62, ff: .8, fff: .95 };
/** The gain at a place in LEVELS, between two levels if need be. */
const gain = level => mix(LOUD[LEVELS[Math.floor(level)]], LOUD[LEVELS[Math.ceil(level)]], level % 1);
const PAN = [-.37, -.14, .19, .39], SECTION = ["violin", "violin", "viola", "cello"];
let ac, master, programme, keyBuses, bank;
function bytes(id) {
  const raw = atob($(id).textContent), list = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) list[i] = raw.charCodeAt(i);
  return list;
}
function track(id) {
  const audio = new Audio();
  audio.preload = "auto"; audio.preservesPitch = true;
  audio.src = URL.createObjectURL(new Blob([bytes(id)], { type: "audio/ogg" }));
  $(id).textContent = "";
  return audio;
}
const recording = $("recording") && track("recording"), performanceTrack = $("performance") && track("performance");
let tape = performanceTrack || recording;

/** Cut the one sample file into notes. Each loop is crossfaded so its seam can't click. */
async function loadBank() {
  const all = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes("strings").buffer);
  const sound = all.getChannelData(0), rate = all.sampleRate;
  for (const m of Object.values(data.samples).flat()) {
    const wave = sound.slice(Math.round(m.at * rate), Math.round((m.at + m.length) * rate));
    if (m.loop) {
      const start = Math.round(m.loop * rate), n = Math.min(Math.round(.07 * rate), start, (wave.length - start) >> 1);
      for (let i = 0; i < n; i++) { const f = i / n, e = wave.length - n + i; wave[e] = wave[e] * Math.cos(f * Math.PI / 2) + wave[start - n + i] * Math.sin(f * Math.PI / 2); }
    }
    const buffer = new AudioBuffer({ length: wave.length, numberOfChannels: 1, sampleRate: rate });
    buffer.copyToChannel(wave, 0);
    m.buffer = buffer;
  }
  bank = data.samples;
}
let room;
function wire(context, to = context.destination) {
  const main = new GainNode(context, { gain: .9 }), limit = new DynamicsCompressorNode(context, { threshold: -8, ratio: 6, attack: .004, release: .2 });
  // A short synthetic room, so four dry samples sit in one place.
  if (room?.sampleRate !== context.sampleRate) {
    room = new AudioBuffer({ length: context.sampleRate * 1.3, numberOfChannels: 2, sampleRate: context.sampleRate });
    for (let c = 0; c < 2; c++) { const w = room.getChannelData(c); let seed = 7 + c; for (let i = 0; i < w.length; i++) { seed = seed * 16807 % 2147483647; w[i] = (seed / 1073741823.5 - 1) * Math.exp(-5.2 * i / w.length); } }
  }
  const wet = new ConvolverNode(context, { buffer: room }), send = new GainNode(context, { gain: .16 });
  main.connect(limit).connect(to); main.connect(send).connect(wet).connect(limit);
  return PAN.map(pan => { const g = new GainNode(context); g.connect(new StereoPannerNode(context, { pan })).connect(main); return g; });
}
function wake() {
  if (!ac) {
    // An iPhone on silent mutes a page's sound unless the page says it plays music.
    if (navigator.audioSession) navigator.audioSession.type = "playback";
    // Some sound cards run at 192 kHz, where the tone filter would be four times as blunt.
    ac = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 }); programme = new GainNode(ac); master = new GainNode(ac); master.connect(ac.destination);
    const level = new GainNode(ac, { gain: trim(top.key) }); level.connect(master); keyBuses = wire(ac, level);
  }
  // After a call, an iPhone leaves the sound "interrupted" instead of "suspended".
  if (ac.state !== "running") ac.resume();
  return ac;
}
/** How a note is played: its sample, how long it is held and how loud it is at any second of it. */
function touch(note, length, skip = 0) {
  const plucked = note.tech.endsWith("pizzicato"), damped = note.tech === "damped pizzicato", accent = note.stress || ["accent", "marcato"].some(sign => note.art.includes(sign)), short = ["staccato", "wedge"].some(sign => note.art.includes(sign));
  const list = data.samples[plucked ? "pizz" : note.tech === "tremolo" ? "trem" : SECTION[note.p]];
  const m = list.reduce((a, b) => Math.abs(b.root - note.key) < Math.abs(a.root - note.key) ? b : a);
  // Where a hairpin has taken the note, as [seconds from now, gain]. A note without one has a single level.
  const swell = (note.swell || []).map(([t, level]) => [(s.seconds(t) - s.seconds(note.on)) / (note.rate || 1) - skip, gain(level)]);
  const loud = sec => { const i = swell.findIndex(([t]) => t >= sec); return !swell.length ? gain(note.level ?? LEVELS.indexOf(note.dyn)) : i < 1 ? swell.at(i)[1] : mix(swell[i - 1][1], swell[i][1], (sec - swell[i - 1][0]) / (swell[i][0] - swell[i - 1][0] || 1)); };
  const push = (accent ? 1.25 : note.art.join() === "tenuto" ? 1.08 : 1) * (plucked ? 1.5 : 1);
  const held = plucked ? (damped ? .065 : Math.min(Math.max(length, .5), 1)) : short ? length * .55 : length, rise = plucked ? .003 : accent || length < .22 ? .018 : skip ? .03 : .05;
  return { m, plucked, damped, short, push, held, rise, swell, loud };
}
/** One note. `skip` is how far in to start, for a note already sounding at the playhead. */
function voice(context, bus, note, when, length, skip = 0) {
  if (!bank) return null;
  const { m, plucked, damped, short, push, held, rise, swell, loud } = touch(note, length, skip);
  if (plucked && skip > .02) return null;
  const src = new AudioBufferSourceNode(context, { buffer: m.buffer, playbackRate: 2 ** ((note.key - m.root) / 12) });
  const bright = l => 2600 + 9000 * l + note.key * 14;
  const tone = new BiquadFilterNode(context, { type: "lowpass", frequency: bright(loud(0)), Q: .3 });
  const amp = new GainNode(context, { gain: 0 });
  const fall = damped ? .03 : plucked ? .25 : short ? .07 : .11, end = when + Math.max(held, rise + .01);
  if (m.loop) { src.loop = true; src.loopStart = m.loop; src.loopEnd = m.buffer.duration; }
  if (note.art.includes("bend down")) { src.detune.setValueAtTime(45, when); src.detune.linearRampToValueAtTime(0, end); }
  const lasts = end - when, turns = swell.length ? [...swell.map(([t]) => t).filter(t => t > rise && t < lasts), lasts] : [];
  amp.gain.setValueAtTime(0, when); amp.gain.linearRampToValueAtTime(loud(rise) * push, when + rise);
  if (turns.length) tone.frequency.setValueAtTime(bright(loud(rise)), when + rise);
  for (const t of turns) { amp.gain.linearRampToValueAtTime(loud(t) * push, when + t); tone.frequency.linearRampToValueAtTime(bright(loud(t)), when + t); }
  amp.gain.setValueAtTime(loud(lasts) * push, end); amp.gain.setTargetAtTime(0, end, fall / 3);
  src.connect(tone).connect(amp).connect(bus);
  src.start(when, m.loop && skip ? .15 : 0); src.stop(end + fall * 2);
  return { src, amp };
}
/** What has reached the ear by now, on the audio clock. */
const heardNow = () => ac.currentTime - (ac.outputLatency || ac.baseLatency || 0);

/**
 * How loud a version is over the whole piece in LUFS, worked out from its notes. It adds up what each one gives
 * the ear in steps of 100 ms, then leaves out the quiet stretches as a loudness meter does. What the
 * tone filter, the room and the limiter change comes to under half a decibel. A test holds this against the real sound.
 */
function loudness(v) {
  const steps = new Float64Array(Math.ceil(s.seconds(s.end) * 10));
  for (const n of Core.played(v)) {
    const on = s.seconds(n.on), { m, plucked, damped, push, held, rise, loud } = touch(n, s.seconds(n.off) - on), fast = 2 ** ((n.key - m.root) / 12);
    if (plucked) { steps[Math.floor(on * 10)] += 10 * m.power[damped ? 0 : 1] * (loud(0) * push) ** 2; continue; }
    // The sample swells over its first second, and the note itself fades in, so a run of short notes is much softer than a held one.
    for (let a = 0; a < held; a += .05) {
      const size = Math.min(.05, held - a), power = m.onset[Math.floor(a * fast * 20)] ?? m.power;
      steps[Math.min(steps.length - 1, Math.floor((on + a) * 10))] += 10 * power * (size - (a ? 0 : Math.min(size, rise) * 2 / 3)) * (loud(a + size / 2) * push) ** 2;
    }
  }
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length, lufs = power => 10 * Math.log10(power) - .691;
  const blocks = Array.from({ length: steps.length - 3 }, (_, i) => mean(steps.subarray(i, i + 4))).filter(b => lufs(b) > -70), floor = lufs(mean(blocks)) - 10;
  return lufs(mean(blocks.filter(b => lufs(b) > floor)));
}
// Every version comes down to the quietest one, by one gain for the whole piece. Nothing is turned up, so nothing can clip.
const measured = { ...(recording && { recording: data.loudness }), ...Object.fromEntries(editions.map(e => [e.key, e === top && performanceTrack ? data.performanceLevel : loudness(e.view)])) }, quietest = Math.min(...Object.values(measured));
/** The gain a version plays at. */
const trim = k => 10 ** ((quietest - measured[k]) / 20);
const topFromNotes = performanceTrack ? Math.min(1, 10 ** ((quietest - loudness(top.view)) / 20)) : trim(top.key);
if (recording) recording.volume = trim("recording");
if (performanceTrack) performanceTrack.volume = trim(top.key);

/** The quartet, played from its notes a quarter second ahead. */
const band = {
  live: [], timer: 0, on: false, out: null, buses: null,
  play(sec, rate, at = wake().currentTime + .06) {
    band.stop();
    const list = Core.played(shown.view).map(n => ({ ...n, a: s.seconds(n.on), z: s.seconds(n.off), rate }));
    const out = new GainNode(ac, { gain: key === top.key ? topFromNotes : trim(key) }); out.connect(programme);
    Object.assign(band, { on: true, list, next: 0, sec, rate, at, out, buses: wire(ac, out) });
    band.buses.forEach((bus, p) => { bus.gain.value = audible(p) ? 1 : 0; });
    for (const n of list) if (n.a < sec - .001 && n.z > sec + .03) band.start(n, at, (n.z - sec) / rate, (sec - n.a) / rate);
    band.next = list.findIndex(n => n.a >= sec - .001);
    if (band.next < 0) band.next = list.length;
    band.fill(); band.timer = setInterval(band.fill, 40);
  },
  start(n, when, length, skip) {
    const made = voice(ac, band.buses[n.p], n, when, length, skip);
    if (made) { band.live.push(made); made.src.onended = () => { band.live = band.live.filter(v => v !== made); }; }
  },
  fill() {
    const until = band.sec + (ac.currentTime + .25 - band.at) * band.rate, edge = looping ? s.seconds(s.starts[hi]) - .001 : Infinity;
    for (let n; (n = band.list[band.next]) && n.a <= until; band.next++) if (n.a < edge) band.start(n, band.at + (n.a - band.sec) / band.rate, (Math.min(n.z, edge) - n.a) / band.rate, 0);
  },
  now: () => band.sec + Math.max(0, heardNow() - band.at) * band.rate,
  /** Schedule nothing more, and let the last chord ring. */
  rest() { clearInterval(band.timer); band.on = false; },
  /** Silence at once. The room holds an echo of the last notes, so the whole output is cut and the next start gets a new one. */
  stop() {
    band.rest(); band.live.forEach(v => quiet(v)); band.live = [];
    const { out } = band; if (!out) return;
    band.out = null; out.gain.setTargetAtTime(0, ac.currentTime, .005); setTimeout(() => out.disconnect(), 60);
  },
};
function quiet({ src, amp }, fade = .015) { const t = ac.currentTime; amp.gain.cancelScheduledValues(t); amp.gain.setTargetAtTime(0, t, fade); try { src.stop(t + fade * 6); } catch {} }

// ---------------------------------------------------------------- tone
// One filter on whatever is playing, whichever version it is. It goes by pitch alone and knows nothing of the score.
// The level of everything else, then of the registers that are lit.
const MODES = { Only: [0, 1.5], Boost: [.35, 1.3], Cut: [1, 0] }, DOING = { Only: "Only", Boost: "Boosting", Cut: "Cutting" };
let mode = "Only", registers = [];
const tone = {
  LENGTH: 16384, out: null, joined: new Set(),
  /** How long the sound is held back, in seconds. */
  get late() { return tone.out ? tone.LENGTH / 2 / ac.sampleRate : 0; },
  /** Put what is about to play through the filter, or straight out when no register is lit. The metronome needs the same delay, so that its clicks can be set before the beat is heard. */
  start() {
    tone.stop(); wake(); programme.disconnect();
    if (!registers.length && !metronome.on) { programme.connect(master); return; }
    // An audio element can join the graph once, and from then on it is heard only through it.
    if (taped() && !tone.joined.has(tape)) { tone.joined.add(tape); new MediaElementAudioSourceNode(ac, { mediaElement: tape }).connect(programme); }
    tone.out = new GainNode(ac);
    programme.connect(registers.length ? tone.filter() : new DelayNode(ac, { delayTime: tone.late })).connect(tone.out).connect(master);
  },
  filter() {
    const buffer = new AudioBuffer({ length: tone.LENGTH, numberOfChannels: 1, sampleRate: ac.sampleRate });
    buffer.copyToChannel(Core.registerFilter(Core.REGISTERS.map((_, r) => MODES[mode][+registers.includes(r)]), ac.sampleRate, tone.LENGTH), 0);
    return new ConvolverNode(ac, { buffer, disableNormalization: true });
  },
  /** Silence at once what is still held back. */
  stop() {
    const { out } = tone; if (!out) return;
    tone.out = null; programme.disconnect();
    out.gain.setTargetAtTime(0, ac.currentTime, .005); setTimeout(() => out.disconnect(), 60);
  },
};

/** Where the beats of the meter fall: in 6/8 every dotted quarter, in 2/2 every half. A short first bar is an upbeat, so its beats count back from its end. */
const beats = s.bars.flatMap((length, b) => {
  const [count, kind] = s.meters[b].split("/").map(Number), part = 4 * Q / kind, beat = kind > 4 && count > 3 && count % 3 === 0 ? 3 * part : part;
  const upbeat = b === 0 && length < count * part ? length % beat : 0, at = [];
  for (let x = upbeat; x < length; x += beat) at.push({ sec: s.seconds(s.starts[b] + x), first: x === 0 && !upbeat });
  return at;
});
/** A click on every beat of the score's own timing, for the recording and the versions alike. */
const metronome = {
  on: false, out: null, next: 0, timer: 0,
  start() {
    if (!metronome.on) return;
    metronome.out = new GainNode(ac); metronome.out.connect(master);
    metronome.next = beats.findIndex(({ sec }) => sec >= startedAt - .01);
    metronome.timer = setInterval(metronome.fill, 40);
  },
  fill() {
    if (taped() && tape.currentTime <= startedAt) return;
    const now = playhead(), end = looping ? s.seconds(s.starts[hi]) - .01 : s.seconds(s.end) - .01;
    for (; beats[metronome.next]?.sec < end; metronome.next++) {
      const { sec, first } = beats[metronome.next];
      if ((sec - now) / rate >= .3) break;
      const when = ac.currentTime + (sec - now) / rate + tone.late;
      // A click that has missed its beat is left out, because a late one would mislead.
      if (when >= ac.currentTime) metronome.click(when, first);
    }
  },
  click(when, first) {
    const pip = new OscillatorNode(ac, { frequency: first ? 2000 : 1300 }), level = new GainNode(ac, { gain: 0 });
    level.gain.setValueAtTime(first ? .4 : .25, when); level.gain.exponentialRampToValueAtTime(.001, when + .05);
    pip.connect(level).connect(metronome.out); pip.start(when); pip.stop(when + .06);
  },
  stop() { clearInterval(metronome.timer); metronome.out?.disconnect(); metronome.out = null; },
};

// ---------------------------------------------------------------- transport
/** Whether what plays is a sound file. Solo and mute need the individual players, so they play from the notes even with a finished performance. */
const taped = () => key === "recording" || (key === top.key && !!performanceTrack && alone === null && !muted.length);
let ticket = 0, startedAt = 0;
/** The place being heard. The filter holds the sound back, so just after a start nothing has come through it yet. */
const heard = () => Math.max(startedAt, (taped() ? tape.currentTime : band.now()) - tone.late * rate);
/** The place being sent out, in seconds. It is ahead of the place being heard. */
const playhead = () => taped() ? tape.currentTime : band.sec + (ac.currentTime - band.at) * band.rate;
function sync() { if (playing && (!taped() || !tape.seeking)) pos = s.unit(heard()); }
function halt() { ticket++; tape?.pause(); metronome.stop(); if (taped() || band.on) tone.stop(); if (band.on) band.stop(); }
function show(on) { playing = on; $("play").setAttribute("aria-pressed", String(on)); }
function pause() { sync(); show(false); halt(); draw(); }
function start() {
  halt(); say("");
  if (pos >= s.end - Q / 48) pos = 0;
  if (looping && (pos < from(lo) - NEAR || pos >= s.starts[hi] - NEAR)) pos = from(lo);
  show(true); startedAt = s.seconds(pos); tone.start();
  if (taped()) {
    const now = ++ticket;
    tape.currentTime = startedAt; tape.playbackRate = rate;
    tape.play().catch(() => { if (now === ticket) { show(false); say("The recording can't play here."); } });
  } else band.play(startedAt, rate);
  metronome.start();
  draw();
}
/** Go to a place. A place outside the loop turns the loop off. */
function jump(u) {
  pos = clamp(u, 0, s.end - Q / 24);
  if (looping && (pos < from(lo) - NEAR || pos >= s.starts[hi])) endLoop();
  if (playing) start(); else draw();
}
function choose(k) {
  sync();
  const resume = playing;
  halt(); key = k;
  tape = k === top.key && performanceTrack ? performanceTrack : recording;
  if (k !== "recording") shown = editions.find(e => e.key === k);
  showVersions(); tellState(); line = null;
  if (resume) start(); else draw();
}
/** Like A–B repeat on a CD player. The first press sets the first bar, the second sets the last one and the third stops. */
function pressLoop() {
  sync();
  if (looping) return endLoop();
  if (!loopStart) { loopStart = barAt(pos); return showLoop(); }
  [lo, hi] = [loopStart, barAt(pos)].sort((a, b) => a - b);
  loopStart = 0; looping = true;
  showLoop(); jump(from(lo));
}
function endLoop() { looping = false; loopStart = 0; showLoop(); }
function showLoop() {
  const place = u => looping ? s.seconds(u) / data.clock.at(-1) * 100 + "%" : "0%";
  $("loop").setAttribute("aria-pressed", loopStart ? "mixed" : String(looping));
  $("seek").style.setProperty("--from", place(from(lo))); $("seek").style.setProperty("--to", place(s.starts[hi]));
  tellState();
}
/** Between two things for the screen to say. Each has a page of its own there. */
const NEXT = "\n";
/** The second line of the display: the tune just played, or else what is changing the sound, or else what the red notes are. */
function tellState() {
  const old = before(shown);
  const tune = timed().filter(note => note.heard === listeningTo()), doing = [
    looping && (lo === hi ? `Looping bar ${s.name(lo)}` : `Looping bars ${s.name(lo)} to ${s.name(hi)}`),
    registers.length && `${DOING[mode]} sound ${Core.stretch(registers)}`,
    muting() && (muted.length === NAMES.length ? "All players muted" : "Playing " + players(audible)),
    alone !== null && (taped() ? `Recording can't solo ${NAMES[alone]}` : `${NAMES[alone]} alone`),
  ].filter(Boolean);
  $("against").textContent = loopStart ? `Loop from ${s.name(loopStart)}. A-B at last bar`
    : tune.length ? `Bar ${s.name(barAt(tune[0].at))}: ${inBeats(tune)}`
    : doing.length ? doing.join(NEXT)
    : [data.guessed && "Bar times are a guess", old && `Red notes changed from ${old.label}`].filter(Boolean).join(NEXT);
  writeScreen();
}

// ---------------------------------------------------------------- themes
// Each place where a named theme takes over from a different one, in the score's labels and for the keys alike. Themes
// that start together share a place, and one that repeats straight away counts once.
const TOGETHER = Q / 5, themes = [];
for (const [at, name] of s.themes) {
  const last = themes.at(-1);
  if (last && at - last.at <= TOGETHER) last.names.add(name); else themes.push({ at, names: new Set([name]) });
}
for (const theme of themes) theme.name = [...theme.names].sort().join(", ");
for (let i = themes.length - 1; i > 0; i--) if (themes[i].name === themes[i - 1].name) themes.splice(i, 1);
const themeAt = u => themes.findLast(theme => theme.at <= u + NEAR), themeAfter = u => themes.find(theme => theme.at > u + NEAR);
const RESTART = 2; // seconds
/** Like the skip-back key on a CD player: the start of this theme, or the one before when this one has only just begun. */
function lastTheme() {
  sync();
  const now = themeAt(pos), previous = themes[themes.indexOf(now) - 1];
  jump((previous && s.seconds(pos) - s.seconds(now.at) < RESTART ? previous : now).at);
}
function nextTheme() { sync(); jump(themeAfter(pos).at); }

// ---------------------------------------------------------------- score
const { GLYPHS } = Dots;
let lines, line = null, geo = null, frame = null, activeBar = 0, activeTick = "", activeChord = "", width = 0;
const STEP = 3.875, CLEF = { treble: 0, alto: 6, tenor: 8, bass: 12 };
const SVG = (tag, at) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in at) e.setAttribute(k, at[k]); return e; };

/** Engrave one line of bars and learn where everything landed. `separation` is the least space between staffs and `drop` moves them all down. */
function engrave(v, [first, last], host, w, { separation = 0, drop = 0 } = {}) {
  const { text, drawn, marks, opening, finish } = Core.abc(v, first, last, separation);
  const tune = ABCJS.renderAbc(host, text, { add_classes: true, staffwidth: w - 8, paddingleft: 4, paddingright: 4, paddingtop: 6 + drop, paddingbottom: 6, afterParsing: finish })[0];
  const group = tune.lines[0].staffGroup, svg = host.querySelector("svg"), g = { first, last, w, staffs: group.staffs.map(t => t.absoluteY), notes: [], marks: [], knots: {}, edges: {} };
  if (first > 1 && s.meters[first - 1] === s.meters[first - 2]) svg.classList.add("hush");
  group.voices.forEach((part, p) => {
    const heads = part.children.filter(c => c.type === "note" || c.type === "rest"), bars = part.children.filter(c => c.type === "bar");
    if (heads.length !== drawn[p].length || bars.length !== last - first + 1 + opening) throw Error(`Bars ${first} to ${last}, ${NAMES[p]}: ${heads.length} symbols drawn for ${drawn[p].length} written`);
    heads.forEach((c, i) => {
      const d = drawn[p][i];
      g.notes.push({ ...d, p, left: c.x, nodes: c.elemset, size: c.duration });
      if (!d.full) ((g.knots[d.b] ??= {})[d.x] ??= []).push(c.x);
    });
    const opened = opening && bars.shift();
    if (bars.some((c, i) => p && Math.abs(c.x - g.edges[first + i]) > 1)) throw Error(`Bars ${first} to ${last}: the barlines don't line up`);
    if (!p) bars.forEach((c, i) => { g.edges[first + i] = c.x; });
    if (opened) g.opened = opened.x + opened.w;
  });
  const extras = group.voices[0].children.filter(c => c.type.startsWith("staff-extra")).map(c => c.x + c.w);
  const open = Math.min(...group.voices.flatMap(part => part.children.find(c => c.type === "note" || c.type === "rest") || []).map(c => c.x));
  g.left = { [first]: Math.min(open, Math.max(...extras.filter(x => x < open + 1), g.opened ?? 0) + 12) - 8 };
  for (let b = first; b <= last; b++) {
    if (b > first) g.left[b] = g.edges[b - 1];
    const at = g.knots[b] || {}, list = Object.entries(at).map(([x, xs]) => [+x, Math.min(...xs) + 5]).sort((m, n) => m[0] - n[0]);
    if (!list.length || list[0][0] > 0) list.unshift([0, g.left[b] + 12]);
    list.push([s.bars[b - 1], g.edges[b]]);
    g.knots[b] = list;
  }
  g.x = u => { const b = clamp(s.bar(u), first, last), list = g.knots[b], x = clamp(u - s.starts[b - 1], 0, s.bars[b - 1]); let i = 1; while (i < list.length - 1 && list[i][0] <= x) i++; return mix(list[i - 1][1], list[i][1], (x - list[i - 1][0]) / (list[i][0] - list[i - 1][0])); };
  g.y = (p, name) => g.staffs[p] - (Core.step(name) - 28 + CLEF[s.clefs[p][first - 1]]) * STEP;
  for (const n of g.notes) if (n.full) {
    const rest = SVG("rect", { "data-p": n.p, x: (g.left[n.b] + g.edges[n.b]) / 2 - 5.5, y: g.staffs[n.p] - 8 * STEP, width: 11, height: 4 });
    n.nodes = [rest, ...n.signs.map(sign => SVG("path", { "data-p": n.p, "data-name": Core.SIGN_OVER_REST[sign], d: `M${(g.left[n.b] + g.edges[n.b]) / 2} ${g.staffs[n.p] - 10 * STEP}v.01` }))];
    svg.append(...n.nodes);
  }
  // Find each slur, hairpin and tempo word in the drawing, to colour the changed ones.
  group.voices.forEach((part, p) => {
    const glyphs = part.otherchildren.filter(c => c.elemset?.length), box = c => c.elemset[0].getBBox();
    const row = g.notes.filter(n => n.p === p);
    for (const n of row) if (n.inverted) n.nodes[0].dataset.inverted = "";
    for (const { anchor, elemset } of part.otherchildren.filter(c => c.type === "DynamicDecoration")) { const { says } = row.find(n => n.nodes === anchor.elemset) ?? {}; if (/[szr]|fp/.test(says)) elemset[0].dataset.says = says; }
    const slurs = glyphs.filter(c => c.type === "TieElem"), pins = glyphs.filter(c => c.type === "CrescendoElem"), letters = glyphs.filter(c => c.type === "DynamicDecoration").map(box);
    // abcjs draws a slur between two notes on one line of the staff as a tie, so a slur is known by its two notes.
    const on = at => at.b >= first && at.b <= last ? row.find(n => n.id === at.r.id && n.start).nodes[0] : null, end = anchor => anchor?.parent.elemset[0] || null;
    const all = marks.filter(m => m.p === p && m.key === "hair"), wanted = all.filter(m => !m.bare);
    if (pins.length !== wanted.length) throw Error(`Bars ${first} to ${last}, ${NAMES[p]}: ${pins.length} of ${wanted.length} hairpins drawn`);
    for (const mark of all) {
      const path = mark.bare ? SVG("path", { "data-p": p, stroke: "currentColor" }) : pins[wanted.indexOf(mark)].elemset[0], at = path.isConnected && path.getBBox();
      if (mark.bare) svg.append(path);
      hairpin(g, mark, path, at ? at.y + at.height / 2 : letters[0] ? letters[0].y + letters[0].height / 2 : g.staffs[p] + 4 * STEP, letters); g.marks.push({ p, key: "hair", mark, nodes: [path] });
    }
    for (const mark of marks.filter(m => m.p === p && m.key === "slur")) {
      const [a, z] = [on(mark.a), on(mark.z)], found = slurs.find(c => (a ? end(c.anchor1) === a : z || !c.anchor2) && end(c.anchor2) === z && (a || !c.anchor1 || !z));
      if (found) g.marks.push({ p, key: "slur", mark, nodes: found.elemset });
      else console.warn(`Bars ${first} to ${last}, ${NAMES[p]}: the slur from bar ${mark.a.b} isn't found, so it can't be coloured`);
    }
    row.forEach((n, i) => n.ties?.forEach(({ name, up }) => {
      const x0 = n.left + 11, x1 = row[i + 1] ? row[i + 1].left - 1 : g.edges[last], y = g.y(p, name) + (up ? -5 : 5), rise = (up ? -1 : 1) * Math.min(9, 4 + (x1 - x0) / 14), mid = (x0 + x1) / 2;
      svg.append(SVG("path", { class: "tie", "data-p": p, d: `M${x0} ${y}Q${mid} ${y + rise} ${x1} ${y}Q${mid} ${y + rise * .8} ${x0} ${y}Z`, fill: "currentColor" }));
    }));
    const rows = v.line(p).filter(at => at.b >= first && at.b <= last && at.r.tempo), said = [...svg.querySelectorAll(`.abcjs-annotation.abcjs-v${p}`)];
    for (const { b, r } of rows) { const node = said.find(e => e.textContent === r.tempo && e.classList.contains("abcjs-m" + (b - first))); if (!node) throw Error(`Bar ${b}: “${r.tempo}” isn't drawn`); node.classList.add("tempo"); g.marks.push({ p, b, key: "tempo", nodes: [node] }); }
  });
  // abcjs leaves marks under the last staff outside its own height, and a margin under a line without any.
  const ink = svg.getBBox();
  g.h = Math.ceil(ink.y + ink.height + 11);
  return g;
}
/** Place a hairpin by the clock, clear of the loudness letters. One that carries on over the line stays part open. */
function hairpin(g, { a, z, kind }, path, y, letters) {
  const start = Math.max(a.t, s.starts[g.first - 1]), stop = Math.min(z.t, s.starts[g.last]);
  const x0 = a.t < start ? g.left[g.first] + 8 : g.x(a.t) - 4, x1 = z.t > stop || z.b > g.last ? g.edges[g.last] - 3 : g.x(z.t) + 5;
  const open = x => { const f = clamp((mix(start, stop, (x - x0) / (x1 - x0)) - a.t) / (z.t - a.t), 0, 1); return 4 * (kind === "cresc" ? f : 1 - f); };
  const gaps = letters.filter(b => b.x < x1 + 4 && b.x + b.width > x0 - 4 && Math.abs(b.y + b.height / 2 - y) < 12).sort((m, n) => m.x - n.x);
  let x = x0, d = "";
  for (const b of [...gaps, { x: x1 + 4, width: 0 }]) { const end = b.x - 4; if (end - x > 3) d += `M${x} ${y - open(x)}L${end} ${y - open(end)}M${x} ${y + open(x)}L${end} ${y + open(end)}`; x = Math.max(x, b.x + b.width + 4); }
  path.setAttribute("d", d);
}
/**
 * The space that fits every line of every version. The page keeps one height and each staff stays in one place,
 * so nothing moves when the line or the version changes.
 */
function measureFrame() {
  const tops = new Map(), sizes = editions.flatMap(edition => lines.map(bars => {
    const { staffs, h } = engrave(edition.view, bars, $("staff"), width);
    tops.set(edition.key + bars[0], staffs[0]);
    return { top: staffs[0], gap: Math.max(...staffs.slice(1).map((y, i) => y - staffs[i])), below: h - staffs[3] };
  }));
  const most = part => Math.max(...sizes.map(size => size[part])), top = most("top");
  // abcjs counts the space between staffs in whole points, from the bottom line of one to the top line of the next.
  const separation = Math.ceil((most("gap") - 8 * STEP) * .75), gap = 8 * STEP + separation / .75;
  return { height: Math.ceil(top + 3 * gap + most("below")), settings: bars => ({ separation, drop: top - tops.get(shown.key + bars[0]) }) };
}
function renderLine() {
  const v = shown.view, old = before(shown)?.view;
  geo = engrave(v, line, $("staff"), width, frame.settings(line));
  const { edges, left } = geo, h = frame.height;
  $("stave").style.height = h + "px";
  for (const id of ["under", "above"]) $(id).setAttribute("viewBox", `0 0 ${width} ${h}`), $(id).style.height = h + "px";
  $("dots").width = Math.round(width * scale()); $("dots").height = $("paper").offsetHeight * scale();
  $("cursor").setAttribute("y1", 4); $("cursor").setAttribute("y2", h - 4);
  $("under").replaceChildren();
  $("bars").replaceChildren(); $("names").replaceChildren();
  for (let b = line[0]; b <= line[1]; b++) {
    const button = el("button", { id: "b" + b, textContent: s.numbers[b - 1], onclick: () => jump(from(b)) });
    button.setAttribute("aria-label", "Bar " + s.name(b));
    button.style.left = left[b] + "px"; button.style.width = edges[b] - left[b] + "px";
    $("bars").append(button);
  }
  if (old) paintFresh(old, v);
  // Theme names sit over the note they start on. One without the room starts further left, as an engraver would move it.
  const labels = themes.filter(({ at }) => barAt(at) >= line[0] && barAt(at) <= line[1]), tags = labels.map(({ name }) => el("span", { textContent: name }));
  $("names").append(...tags); tags.forEach(fitDots); let end = width - 6;
  for (const [i, tag] of [...tags.entries()].reverse()) {
    const x = Math.max(8, Math.min(geo.x(labels[i].at) - 5, end - Math.ceil(tag.getBoundingClientRect().width / scale()) - 1));
    tag.style.left = x + "px"; tag.style.maxWidth = Math.max(0, end - x) + "px"; end = x - 14;
  }
  // A tie that comes over from the line before.
  for (let p = 0; p < 4; p++) { const r = v.at(p, line[0])[0]; for (const n of v.into({ p, b: line[0], i: 0, r })) { const x = geo.notes.find(q => q.p === p).left, y = geo.y(p, n) + 6; $("under").append(SVG("path", { "data-p": p, d: `M${x - 12} ${y}Q${x - 6.5} ${y + 5} ${x - 1} ${y}`, fill: "none", stroke: "currentColor", "stroke-width": 1.1 })); } }
  renderChords();
  picture = Tube.picture({ svg: $("staff").querySelector("svg"), under: $("under"), staffs: geo.staffs, zoom: scale(), down: $("stave").getBoundingClientRect().top - $("dots").getBoundingClientRect().top, HIDDEN: Core.HIDDEN });
  activeBar = 0; activeTick = activeChord = ""; showPlayers();
}
// ---------------------------------------------------------------- the score's tube
// The page draws the score in dots over the engraved one, which is there but can't be seen. Its colours are the style sheet's.
let picture = [], stale = false, fading = 0;
const ROW = { bars: 3, rule: 14, names: 18, chords: 31 };
/** The bar numbers, theme names and chords over the staffs, in the dots' own letters. */
function headings() {
  const zoom = scale(), left = e => Math.round(e.offsetLeft * zoom), across = $("dots").width, words = [{ at: Dots.box(0, ROW.rule, across - 1, ROW.rule), tone: "rule" }];
  for (const bar of $("bars").children) {
    const active = bar.classList.contains("active"), x = left(bar), text = bar.textContent.replaceAll("0", "O"); // the zero with a stroke fills up in bold
    words.push({ at: Dots.box(x, 0, x, ROW.rule), tone: "rule" }, { at: Dots.write(text, x + Math.round((bar.offsetWidth * zoom - Dots.wide(text)) / 2), ROW.bars, { bold: active }), tone: active ? "ink" : "faint" });
  }
  for (const name of $("names").children) words.push({ at: Dots.write(Dots.fit(name.textContent, Math.round(name.offsetWidth * zoom)), left(name), ROW.names), tone: "faint" });
  for (const chord of $("chords").children) {
    const x = left(chord), text = chord.textContent, on = chord.ariaPressed === "true";
    if (on) words.push({ at: Dots.box(x - 2, ROW.chords - 2, x + Dots.wide(text) + 1, ROW.chords + 8), tone: "yellow" });
    words.push({ at: Dots.write(text, x, ROW.chords), tone: on ? "night0" : chord.matches(".current") ? "playing" : chord.matches(".label, .carried") ? "faint" : "ink" });
  }
  return words;
}
function paintScore() {
  const style = getComputedStyle($("sheet")), tones = {};
  const colour = (tone, strength = 255) => [...tones[tone] ??= rgb(style.getPropertyValue("--" + tone)), strength];
  const toneOf = e => e.closest(".current, .alone") ? "playing" : e.closest(".fresh") ? "changed" : e.matches(".abcjs-voice-name") ? "faint" : "ink";
  Tube.paint($("dots"), [...headings().map(({ at, tone }) => ({ at, colour: colour(tone) })), ...picture.map(({ at, of, hole }) => ({ at, hole, colour: hole ? [] : colour(toneOf(of), of.closest(".silent") ? 77 : 255) }))]);
}
/** A colour from the style sheet as numbers. */
const rgb = text => text.startsWith("#") ? text.slice(1).match(/../g).map(pair => parseInt(pair, 16)) : text.match(/[\d.]+/g).slice(0, 3).map(Number);

/** Chords for a version that has no chart, worked out from its notes and named as the key spells them. A damped string is struck for its knock, so it has no say. */
const workedOut = edition => Core.harmony(Core.sounds(edition.view).filter(note => note.tech !== "damped pizzicato"), s.starts).map(({ at, root, name, bass }) => {
  const letter = pitch => s.spell(60 + pitch, barAt(at)).slice(0, -1);
  return { at, name: root === undefined ? "" : letter(root) + name + (bass === root ? "" : "/" + letter(bass)) };
});
const chordsOf = edition => edition.chords ??= edition.chart?.map(([at, name]) => ({ at, name })) ?? workedOut(edition);
const chordAt = u => chordsOf(shown).findLast(chord => chord.at <= u + NEAR);
/** Each chord sits over the beat it starts on. One still going from the line before is there too, but fainter. */
function renderChords() {
  const start = from(line[0]), here = chordsOf(shown).filter(({ at }) => at > start && at < s.starts[line[1]]), carried = chordAt(start);
  $("chords").ariaLabel = `Chords, ${shown.chart ? "heard in the recording" : `worked out from the notes in ${shown.label}`}`;
  $("chords").replaceChildren(el("span", { textContent: "Chords", className: "label" }), ...[carried, ...here].map(chord => {
    const tag = el(chord.name && chord.name !== "N.C." ? "button" : "span", { textContent: chord.name, className: chord.at < start ? "carried" : "" });
    if (tag.type) tag.onclick = () => lightChord(isPicked(chord) ? null : chord);
    tag.dataset.at = chord.at; tag.style.left = geo.x(Math.max(chord.at, start)) - 5 + "px"; return tag;
  }));
  [...$("chords").children].forEach(fitDots);
  makeRoom([...$("chords").children].slice(1).filter(tag => tag.textContent));
  markPicked();
}
/** Light a chord's notes on the piano in every octave, or put them out when there is no chord. */
function lightChord(chord) {
  picked = chord;
  const tones = picked && Core.chordTones(picked.name);
  for (const key of $("piano").children) { const pitch = +key.dataset.v % 12; key.classList.toggle("tone", !!tones?.notes.includes(pitch)); key.classList.toggle("root", tones?.root === pitch); }
  markPicked(); readout();
}
const isPicked = ({ at, name }) => picked?.at === at && picked.name === name;
function markPicked() {
  for (const tag of $("chords").querySelectorAll("button")) tag.setAttribute("aria-pressed", String(isPicked({ at: +tag.dataset.at, name: tag.textContent })));
  stale = true;
}
/** Long names on neighbouring beats would touch, so a crowded group spreads to both sides and each stays as near its own beat as it can. */
function makeRoom(tags) {
  const groups = [], middle = group => group.wishes / group.members.length; let along = 0;
  for (const tag of tags) {
    let group = { wishes: parseFloat(tag.style.left) - along, members: [{ tag, along }] };
    while (groups.length && middle(groups.at(-1)) > middle(group)) { const crowding = groups.pop(); group = { wishes: crowding.wishes + group.wishes, members: [...crowding.members, ...group.members] }; }
    groups.push(group); along += tag.offsetWidth + 12;
  }
  for (const group of groups) for (const member of group.members) member.tag.style.left = middle(group) + member.along + "px";
}
/** Colour what this edition changed from the one before. */
function paintFresh(old, v) {
  const colour = nodes => nodes.forEach(e => e.classList.add("fresh"));
  for (let b = line[0]; b <= line[1]; b++) for (let p = 0; p < 4; p++) {
    const ids = new Set(Core.fresh(old, v, p, b).map(r => r.id));
    for (const n of geo.notes) if (n.p === p && n.b === b && ids.has(n.id)) colour(n.nodes);
  }
  for (const { p, b, key, mark, nodes } of geo.marks) if (key === "tempo" ? Core.tempo(old, b) !== Core.tempo(v, b) : !old.spans(p, key).some(m => Core.sameMark(m, mark))) colour(nodes);
}
/** Give a word the room its dots need. */
const fitDots = tag => { tag.style.width = Math.max(0, Dots.wide(tag.textContent)) / scale() + "px"; };
/** The score is drawn smaller than its own coordinates. */
const scale = () => $("paper").getBoundingClientRect().width / width;
function layout() {
  const w = Math.floor($("paper").clientWidth);
  if (!w || w === width) return;
  width = w; lines = Core.systems(editions.map(edition => edition.view), w); frame = measureFrame(); line = null;
}
function showTheme() {
  const theme = themeAt(pos);
  $("theme").textContent = theme ? [...theme.names].sort().join(NEXT) : ""; writeScreen();
  $("nextTheme").disabled = !themeAfter(pos); $("lastTheme").disabled = !theme;
}
function draw() {
  const u = Math.min(pos, s.end - NEAR), b = barAt(u), sec = s.seconds(pos);
  $("prev").disabled = b === 1; $("next").disabled = b === s.N;
  showTheme();
  $("barNumber").textContent = s.numbers[b - 1]; $("clock").textContent = time(sec); $("seek").value = sec;
  layout();
  const want = lines?.find(([a, z]) => a <= b && z >= b);
  if (!want) return;
  if (want !== line) { line = want; renderLine(); }
  const x = (Math.round(geo.x(u) * scale()) + .5) / scale(), v = shown.view;
  if (activeBar !== b) {
    activeBar = b;
    document.querySelector("#bars .active")?.classList.remove("active");
    $("b" + b).classList.add("active"); stale = true;
  }
  const inside = u - from(b) + 1e-6, live = [0, 1, 2, 3].map(p => v.at(p, b).find(r => r.x <= inside && r.z > inside)), tick = live.map(r => r?.id).join();
  const chord = String(chordAt(u).at);
  if (chord !== activeChord) {
    activeChord = chord; stale = true;
    for (const tag of $("chords").children) tag.classList.toggle("current", tag.dataset.at === chord);
  }
  if (tick !== activeTick) {
    activeTick = tick; stale = true;
    geo.notes.forEach(n => { const on = n.b === b && live[n.p]?.id === n.id; n.nodes.forEach(e => e.classList.toggle("current", on && !n.rest)); });
  }
  $("cursor").setAttribute("x1", x); $("cursor").setAttribute("x2", x);
  const sheet = $("sheet"), seen = x * scale();
  if (seen < sheet.scrollLeft + 12 || seen > sheet.scrollLeft + sheet.clientWidth - 12) sheet.scrollLeft = Math.max(0, seen - sheet.clientWidth * .33);
}
function animate() {
  if (playing && (!taped() || !tape.seeking)) {
    sync();
    if (looping && pos >= s.starts[hi] - 5 * NEAR) { pos = from(lo); start(); }
    else if (pos >= s.end - 5 * NEAR || (taped() && tape.ended)) { show(false); band.rest(); halt(); pos = s.end; draw(); }
    else draw();
  }
  if (stale || performance.now() < fading) { stale = false; paintScore(); }
  requestAnimationFrame(animate);
}

// ---------------------------------------------------------------- piano
// C2 to E7 covers all four players. A key sounds as the instrument that would play it.
const LOW = 36, HIGH = 100, ringing = new Map(), chair = midi => midi >= 55 ? 0 : midi >= 48 ? 2 : 3;
const isHeld = () => $("hold").getAttribute("aria-pressed") === "true";
// The highest note is the usual limit for a good player. A soloist can go higher.
const RANGES = [["Violin", "G3", "E7"], ["Viola", "C3", "E6"], ["Cello", "C2", "A5"]];
/** What has been played, as { midi, held, stacked, at, heard }. A note stacked with Hold belongs to a chord. Without Hold, one played along with the music has a place, `at`, and what it was played along with, `heard`. Only Clear, Quote and a second press on a held key take anything away. */
let played = [], picked = null;
{
  const white = 100 / 38; let x = 0;
  for (let m = LOW; m <= HIGH; m++) {
    const sharp = [1, 3, 6, 8, 10].includes(m % 12), name = s.spell(m, 1), k = el("button", { textContent: m % 12 ? "" : name, className: sharp ? "sharp" : "", tabIndex: -1 });
    k.dataset.v = m; k.setAttribute("aria-label", name);
    k.style.left = (sharp ? x - white * .3 : x) + "%"; k.style.width = (sharp ? white * .6 : white) + "%";
    if (!sharp) x += white;
    $("piano").append(k);
  }
  const place = name => (Core.step(name) - Core.step("C2")) * white;
  $("ranges").append(...RANGES.map(([name, low, high], i) => {
    const row = el("div", {}, el("span", { textContent: `${name} ${low}` }), el("span", { textContent: high }));
    row.style.left = place(low) + "%"; row.style.right = 100 - place(high) - white + "%"; row.style.height = 17 + 3 * i + "px"; return row;
  }));
}
const lit = (midi, on) => $("piano").children[midi - LOW].classList.toggle("held", on);
function press(midi) {
  wake();
  const p = chair(midi);
  release(midi);
  ringing.set(midi, voice(ac, keyBuses[p], { p, key: midi, dyn: "mf", art: [], tech: "arco" }, ac.currentTime + .005, 60));
  lit(midi, true);
  const held = isHeld();
  sync(); say("");
  const note = { midi, held, stacked: held, at: playing && !held ? Math.round(pos / Q * 10) / 10 * Q : undefined, heard: listeningTo() };
  // A chord reads from its lowest note up, whatever order it was pressed in.
  played = [...played.filter(k => !k.held), ...[...played.filter(k => k.held), note].sort((a, b) => a.midi - b.midi)];
  readout();
}
function release(midi) {
  if (!ringing.has(midi)) return;
  const made = ringing.get(midi);
  if (made) quiet(made, .06);
  ringing.delete(midi); lit(midi, false);
}
/** The LEDs that spell these notes, as a path of dots from the right edge back, with a chord's name at the left when both fit. */
function dotsFor(notes, chord) {
  const PITCH = 3, spell = text => [...text].flatMap(letter => [...Dots.glyph(letter), 0, 0]), right = spell(notes), left = spell(chord), gap = Math.floor($("board").clientWidth / PITCH) - 3 - left.length - right.length;
  const columns = chord && gap > 6 ? [...left, ...Array(gap).fill(0), ...right] : right;
  return columns.flatMap((column, i) => [0, 1, 2, 3, 4, 5, 6, 7].filter(row => column >> row & 1).map(row => `M${(i - columns.length) * PITCH + PITCH / 2} ${(row + 2) * PITCH + PITCH / 2}h.01`)).join("");
}
// The screen over the slider has two lines of cells, each five dots by eight. As on a machine of the time, it can only light whole dots, the dots that are
// off still show, the cells have aged unevenly and a few dots are weak. What is too long for a line is split between words into pages, with an arrow in the
// last cell when another follows. They roll past once, a row of dots at a time, and a press on the screen shows them again.
const DOT = 2.5, CELL = 6, LINE = 9, SHORTEST = 8, TURN = { hold: 2500, row: 35 }, screenLines = [{ pages: [] }, { pages: [] }], reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const uneven = n => { const x = Math.sin(n * 127.1 + 3.7) * 43758.5; return x - Math.floor(x); };
/** Split between words, after a comma if there is one, leaving a gap and a cell for the arrow. */
function pagesOf(phrase, room) {
  if (phrase.length <= room) return [phrase];
  const most = phrase.slice(0, room - 1), cut = (most.lastIndexOf(", ") + 1) || most.lastIndexOf(" ");
  return cut > 0 ? [phrase.slice(0, cut), ...pagesOf(phrase.slice(cut + 1), room)] : [phrase.slice(0, room - 2), ...pagesOf(phrase.slice(room - 2), room)];
}
/** The pages these words need, each as the whole line shows it. */
function fillPages(words, room, end) {
  const pages = words.textContent.split(NEXT).flatMap(phrase => pagesOf(phrase, room));
  return pages.map((page, i) => (i < pages.length - 1 ? page.padEnd(room - 1) + "▾" : page.padEnd(room)) + end);
}
/** Put the theme and the piece's length on the first line, and what the page has to say on the second. */
function writeScreen() {
  const across = Math.floor(($("message").clientWidth - 4 + .5) / (CELL * DOT)), end = " " + $("total").textContent, room = across - end.length;
  if (room < SHORTEST) return;
  const said = $("status").textContent ? $("status") : $("against"), wanted = [{ pages: fillPages($("theme"), room, end), room }, { pages: fillPages(said, across, ""), room: across }];
  const changed = screenLines.filter((line, i) => line.pages.join() !== wanted[i].pages.join());
  if (!changed.length) return;
  for (const line of changed) startPages(Object.assign(line, wanted[screenLines.indexOf(line)]));
  $("message").classList.toggle("more", screenLines.some(line => line.pages.length > 1));
  paintScreen();
}
function startPages(line) {
  clearTimeout(line.timer);
  Object.assign(line, { page: 0, up: 0, timer: line.pages.length > 1 && setTimeout(turn, TURN.hold, line) });
}
/** Roll one row further towards the next page, and rest once the first is back. */
function turn(line) {
  line.up = reducedMotion.matches ? LINE : line.up + 1;
  if (line.up === LINE) { line.page = (line.page + 1) % line.pages.length; line.up = 0; }
  paintScreen();
  if (line.up || line.page) line.timer = setTimeout(turn, line.up ? TURN.row : TURN.hold, line);
}
$("message").onclick = () => { screenLines.forEach(startPages); paintScreen(); };
/** One column of a letter's dots, as a number with the top one lowest. */
const dotColumn = (letter, x) => { const columns = Dots.glyph(letter); return columns[x - Math.floor((5 - columns.length) / 2)] || 0; };
function paintScreen() {
  const across = screenLines[0].pages[0].length, canvas = $("screen"), context = canvas.getContext("2d"), width = across * CELL * DOT, height = (LINE + 8) * DOT, sharp = Math.max(2, devicePixelRatio);
  canvas.width = width * sharp; canvas.height = height * sharp; canvas.style.width = width + "px"; canvas.style.height = height + "px";
  context.scale(sharp, sharp); context.shadowColor = "#88c0d0";
  screenLines.forEach(({ pages, page, up, room }, l) => {
    const now = pages[page], next = pages[(page + 1) % pages.length];
    for (let c = 0; c < across; c++) for (let x = 0; x < 5; x++) {
      const cell = l * 100 + c, strength = .74 + .26 * uneven(cell), column = c < room ? (dotColumn(now[c], x) | dotColumn(next[c], x) << LINE) >> up : dotColumn(now[c], x);
      for (let y = 0; y < 8; y++) {
        const on = column >> y & 1, weak = uneven(cell * 40 + x * 8 + y) > .985;
        context.fillStyle = `rgb(136 192 208 / ${on ? strength * (weak ? .6 : 1) : .13})`; context.shadowBlur = on ? 2 * sharp : 0;
        context.fillRect((c * CELL + x) * DOT, (l * LINE + y) * DOT, DOT - .5, DOT - .5);
      }
    }
  });
}
const spelled = note => s.spell(note.midi, barAt(note.at ?? pos));
const chordName = () => { const keys = played.filter(note => note.stacked).map(note => note.midi); return keys.length ? Core.chord(keys, pitch => s.spell(60 + pitch, barAt(pos)).slice(0, -1)) : ""; };
/** Quote names the version and any solo or missing parts. */
function listeningTo() {
  const label = versions.find(v => v.key === key).label;
  if (alone !== null) return label + ", " + NAMES[alone];
  if (!muting()) return label;
  return label + (muted.length === NAMES.length ? ", all players muted" : ", without " + players(p => muted.includes(p)));
}
/** The notes played along with the music, in the order of the score. Going round a loop again and playing the same thing adds nothing. */
function timed() {
  const list = played.filter(note => note.at !== undefined).sort((a, b) => a.at - b.at);
  return list.filter((note, i) => !list.slice(0, i).some(other => other.midi === note.midi && other.at === note.at && other.heard === note.heard));
}
/** Those notes with their beats, to a tenth of a beat as they were played. A new bar is named as it comes. */
const inBeats = tune => tune.map((note, i) => {
  const bar = barAt(note.at), beat = +((note.at - from(bar)) / Q + 1).toFixed(1);
  return `${i && bar !== barAt(tune[i - 1].at) ? `bar ${s.name(bar)}: ` : ""}${spelled(note)} beat ${beat}`;
}).join(", ");
function readout() {
  const notes = played.map(spelled).join(" "), chord = chordName();
  $("pitches").textContent = notes; $("chord").textContent = chord; $("clear").disabled = !notes && !picked;
  tellState();
  // The dots stay in place when the board goes dark, so they can fade.
  $("lamps").classList.toggle("on", !!notes);
  if (notes) for (const path of $("lamps").children) path.setAttribute("d", dotsFor(notes, chord));
}
const fingers = new Map();
$("piano").onpointerdown = e => {
  const midi = +e.target.dataset.v;
  if (!midi) return;
  e.preventDefault(); $("piano").setPointerCapture(e.pointerId);
  if (isHeld() && ringing.has(midi)) { release(midi); played = played.filter(k => !k.held || k.midi !== midi); return readout(); }
  press(midi); fingers.set(e.pointerId, midi);
};
$("piano").onpointerup = $("piano").onpointercancel = e => { if (!isHeld() && fingers.has(e.pointerId)) release(fingers.get(e.pointerId)); fingers.delete(e.pointerId); };
/** Let every key go. What was played stays on show. */
function letGo() { [...ringing.keys()].forEach(release); played = played.map(note => ({ ...note, held: false })); }
function clear() { letGo(); played = []; readout(); }
$("hold").onclick = () => { $("hold").setAttribute("aria-pressed", String(!isHeld())); letGo(); };
$("clear").onclick = () => { clear(); lightChord(null); };
const FADE = 300; // a little longer than the style sheet takes
$("light").onclick = () => { $("light").setAttribute("aria-pressed", String(document.documentElement.classList.toggle("lamp"))); fading = performance.now() + FADE; };

// ---------------------------------------------------------------- the message box
// The page copies the line, to be pasted into any chat. In T3 Code, t3/paster.py can make the paste as well. T3 gives
// a page no way to write in its message box, but takes a paste made anywhere in its window.
const paster = $("quote").dataset.at;
let quoted = false;
/** Where the playhead is, or where a tune played along with the music began, then what is being heard and any notes played. A tune played along with
    something else has a line of its own before that, so it isn't put down to this version. Every line after the first starts on a new one. */
function noteLine() {
  sync();
  const tune = timed(), current = listeningTo(), chord = chordName(), loop = looping && lo < hi ? ` in loop ${s.name(lo)} to ${s.name(hi)}` : "";
  const others = played.filter(note => note.at === undefined).map(spelled).join(" ") + (chord && ` (${chord})`);
  const earlier = [...new Set(tune.map(note => note.heard))].filter(heard => heard !== current);
  const lines = [...earlier, current].map(heard => {
    const part = tune.filter(note => note.heard === heard), at = part.length ? part[0].at : pos;
    const notes = [heard === current && others, inBeats(part)].filter(Boolean).join(", ");
    return `${Core.clock(s.seconds(at))}, bar ${s.name(barAt(at))}${loop}, ${heard}: ` + (notes && notes + (part.length ? ". " : " "));
  });
  return (quoted ? "\n" : "") + lines.join("\n");
}
function copy(text) {
  const box = el("textarea", { value: text });
  document.body.append(box); box.select();
  const copied = document.execCommand("copy");
  box.remove(); return copied;
}
const paste = async () => paster && (await (await fetch(paster + "/paste")).json()).pasted;
async function quoteMoment() {
  if (!copy(noteLine())) return say("This line can't be copied here.");
  quoted = true; clear();
  if (paster) window.top.focus();
  say(await paste().catch(() => false) ? "" : "Copied. Paste it in your chat.");
}
$("quote").onclick = quoteMoment;

// ---------------------------------------------------------------- putting it together
/** A row of keys with a lamp for each selection. */
function selector(id, options, chosen, pick) {
  $(id).replaceChildren(...options.map(({ key, label }) => {
    const button = el("button", { textContent: label, onclick: () => pick(key) });
    button.dataset.key = key; button.setAttribute("aria-pressed", String([chosen].flat().includes(key))); return button;
  }));
}
const showVersions = () => selector("tracks", versions, key, choose);
const showSpeeds = () => selector("rate", [.5, .75, 1].map(speed => ({ key: speed, label: speed + "×" })), rate, setSpeed);
function showTone() {
  selector("registers", Core.REGISTERS.map(({ label }, r) => ({ key: r, label })), registers, pressRegister);
  selector("modes", Object.keys(MODES).map(label => ({ key: label, label })), mode, m => tune(m, registers));
  const within = key => registers.includes(Core.REGISTERS.findLastIndex(({ from }) => key >= from));
  for (const key of $("piano").children) key.classList.toggle("within", within(+key.dataset.v));
}
/** Light a register or put it out. Several can be lit, for a line that crosses from one to the next. */
function pressRegister(r) {
  tune(mode, registers.includes(r) ? registers.filter(other => other !== r) : [...registers, r].sort());
}
/** Change what the filter does. One mode is always chosen, as with the speeds, so pressing it twice can't turn the filter off unnoticed. */
function tune(newMode, newRegisters) {
  sync();
  mode = newMode; registers = newRegisters;
  showTone(); tellState();
  if (playing) start();
}
/** A solo takes precedence until the name is pressed again. On the recording it only names the player in Quote. */
function hearAlone(p) { listen(p === alone ? null : p, muted); }
function mute(p) {
  listen(null, muted.includes(p) ? muted.filter(other => other !== p) : [...muted, p]);
}
/** Fade the players in place. Only a change to or from the finished performance needs a restart. */
function listen(solo, mutes) {
  sync();
  const file = taped();
  alone = solo; muted = mutes;
  showPlayers(); tellState();
  if (playing && file !== taped()) return start();
  if (playing && !file) band.buses.forEach((bus, p) => bus.gain.setTargetAtTime(audible(p) ? 1 : 0, ac.currentTime, .005));
  draw();
}
const nameTags = () => [...$("staff").querySelectorAll(".abcjs-voice-name")];
/** Keep the mute selections through a solo or a switch to the recording. */
function showPlayers() {
  for (const button of $("mutes").children) {
    button.disabled = key === "recording";
    button.ariaPressed = String(!button.disabled && muted.includes(+button.dataset.key));
  }
  nameTags().forEach((tag, p) => tag.classList.toggle("alone", p === alone));
  for (let p = 0; p < 4; p++) {
    const silent = !taped() && !audible(p);
    // Everything drawn for a player except the staff itself, its clef and key, the barlines and the bracket.
    for (const mark of $("stave").querySelectorAll(`.abcjs-v${p}:not(.abcjs-staff, .abcjs-staff-extra, .abcjs-bar, .abcjs-bracket, [class="abcjs-v${p}"]), #stave [data-p="${p}"]`)) mark.classList.toggle("silent", silent);
  }
  stale = true;
}
function pressMetronome() {
  sync(); metronome.on = !metronome.on; $("metronome").setAttribute("aria-pressed", String(metronome.on));
  if (playing) start();
}
$("metronome").onclick = pressMetronome;
function setSpeed(speed) { sync(); rate = speed; showSpeeds(); if (playing) start(); }
$("play").onclick = () => playing ? pause() : start();
$("lastTheme").onclick = lastTheme; $("nextTheme").onclick = nextTheme;
const step = by => { sync(); jump(from(clamp(barAt(pos) + by, 1, s.N))); };
$("prev").onclick = () => step(-1); $("next").onclick = () => step(1);
$("seek").oninput = e => jump(from(barAt(s.unit(+e.target.value))));
$("stave").onclick = e => {
  const tags = nameTags().map(tag => tag.getBoundingClientRect()), middle = r => Math.abs((r.top + r.bottom) / 2 - e.clientY);
  if (e.clientX < Math.max(...tags.map(r => r.right))) return hearAlone(tags.indexOf(tags.reduce((a, b) => middle(b) < middle(a) ? b : a)));
  const x = (e.clientX - $("stave").getBoundingClientRect().left) / scale(); let b = line[0]; while (b < line[1] && x > geo.edges[b]) b++; jump(from(b));
};
$("loop").onclick = pressLoop;
document.addEventListener("keydown", e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const act = { " ": () => $("play").click(), arrowleft: () => $(e.shiftKey ? "lastTheme" : "prev").click(), arrowright: () => $(e.shiftKey ? "nextTheme" : "next").click(), l: () => $("loop").click(), m: pressMetronome, 1: () => hearAlone(0), 2: () => hearAlone(1), 3: () => hearAlone(2), 4: () => hearAlone(3), q: quoteMoment }[e.key.toLowerCase()];
  if (act) { e.preventDefault(); if (!e.repeat || e.key.startsWith("Arrow")) act(); }
});

// A key a mouse has pressed lets go of the keyboard, so no ring comes up around it. Someone moving through the keys with Tab still has one.
document.addEventListener("click", e => { if (e.detail) document.activeElement.blur(); });

document.title = data.title;
$("seek").max = data.clock.at(-1); $("total").textContent = time(Math.round(data.clock.at(-1)));
$("ticks").append(...themes.map(({ at }) => { const tick = el("i"); tick.style.left = s.seconds(at) / data.clock.at(-1) * 100 + "%"; return tick; }));
selector("mutes", NAMES.map((label, key) => ({ key, label })), muted, mute);
showVersions(); showSpeeds(); showTone(); tellState(); show(false);
// Words are measured as the score is laid out, so its font has to be ready first.
await Promise.all(["", "italic ", "bold "].map(style => document.fonts.load(style + "14px \"Score text\""))).catch(() => {});
draw();
new ResizeObserver(writeScreen).observe($("message"));
new ResizeObserver(() => { if (Math.floor($("paper").clientWidth) !== width) draw(); }).observe($("sheet"));
loadBank().catch(() => say("The quartet can't play here."));
animate();

// ---------------------------------------------------------------- the thread
if (window.parent !== window) {
  const post = m => parent.postMessage({ jsonrpc: "2.0", ...m }, "*");
  const tell = () => post({ method: "ui/notifications/size-changed", params: { height: Math.ceil(document.documentElement.getBoundingClientRect().height) } });
  addEventListener("message", ({ source, data: m }) => {
    if (source !== parent || m?.jsonrpc !== "2.0") return;
    if (m.id === "hello" && m.result) { post({ method: "ui/notifications/initialized", params: {} }); tell(); new ResizeObserver(tell).observe(document.documentElement); }
    else if (m.method === "ui/resource-teardown") { pause(); post({ id: m.id, result: {} }); }
  });
  post({ id: "hello", method: "ui/initialize", params: { protocolVersion: "2026-01-26", appInfo: { name: "score-deck", version: "0.2.0" }, appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] } } });
}

/** How the deck is set, and a way to set it so again when the page is loaded afresh. The version isn't kept, so a new one is heard first. */
const settings = () => ({ pos, rate, mode, registers, muted, loop: looping && [lo, hi], light: $("light").ariaPressed === "true", metronome: metronome.on });
function restore(kept) {
  pos = clamp(kept.pos, 0, s.end - Q / 24); setSpeed(kept.rate); tune(kept.mode, kept.registers);
  if (kept.muted?.length) listen(null, kept.muted);
  if (kept.loop && kept.loop[1] <= s.N) { [lo, hi] = kept.loop; looping = true; showLoop(); }
  if (kept.light) $("light").click();
  if (kept.metronome) pressMetronome();
  draw();
}

// For live.js and the tests.
window.deck = { settings, restore, s, Core, measured, trim, loudness, get tape() { return tape; }, volume: () => band.out.gain.value, tune, noteLine, metronome, tone, GLYPHS, screenLines, output: () => master, engrave, voice, wire, choose, jump, start, pause, get state() { return { key, shown, pos, playing, looping, lo, hi, geo, picture, top, bank, lines, ac, band, ringing, played, alone }; } };
})();
