// What the page draws and says, run in the headless browser.
//   node --test tests/page.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { before, alone, catchCopies, clock, midpoint, nth, pianoKey, press, size } from "./deck.mjs";
import { beatsOf, dataOf, page as html } from "./music.mjs";

for (const name of ["study", "nocturne two", "signs"]) test(`every bar of all four parts of the ${name} is drawn and adds up, in every version`, async () => alone(name, async p => {
  const out = await p.eval(() => {
    const { s, engrave, state } = deck, host = document.createElement("div"); document.body.append(host);
    const check = (v, spoil) => {
      const sums = {};
      for (const line of state.lines) {
        const g = engrave(v, line, host, 726);
        if (spoil && line[0] === 1) g.notes.splice(3, 1);
        for (const n of g.notes) { const k = n.p + ":" + n.b; sums[k] = (sums[k] || 0) + n.size * 4 * deck.Core.Q; if (!n.nodes.length || !n.nodes[0].isConnected) return "not drawn " + k; }
      }
      const wrong = []; for (let p = 0; p < 4; p++) for (let b = 1; b <= s.N; b++) if (Math.abs((sums[p + ":" + b] || 0) - s.bars[b - 1]) > 2) wrong.push(p + ":" + b);
      return { cells: Object.keys(sums).length, wrong };
    };
    const good = check(deck.Core.view(s, s.editions[0].cells)), other = check(deck.Core.view(s, s.editions.at(-1).cells)), bad = check(deck.Core.view(s, s.editions[0].cells), true);
    host.remove(); return { good, other, bad };
  });
  const cells = dataOf(name).bars.length * 4; assert.deepEqual(out.good, { cells, wrong: [] }); assert.deepEqual(out.other, { cells, wrong: [] });
  assert.equal(out.bad.wrong.length, 1, "a missing note has to be caught");
}, size));

test("every slur, hairpin and tempo word is drawn, across line breaks too, and clear of the loudness letters", async () => alone("study", async p => {
  const out = await p.eval(() => {
    const { s, engrave, state, Core } = deck, host = document.createElement("div"); document.body.append(host);
    const check = v => {
      const seen = { slur: 0, hair: 0, tempo: 0, split: 0 }, wrong = [];
      for (const line of state.lines) {
        const g = engrave(v, line, host, 726), box = e => e.getBBox(), first = s.starts[line[0] - 1], last = s.starts[line[1]];
        const letters = [...host.querySelectorAll(".abcjs-dynamics")].filter(e => !g.marks.some(m => m.nodes.includes(e))).map(e => [box(e), +e.getAttribute("class").match(/abcjs-v(\d)/)[1]]);
        for (const m of g.marks) {
          const b = box(m.nodes[0]); seen[m.key]++;
          if (!m.nodes[0].isConnected || b.width < 3) wrong.push(`bar ${m.b || m.mark.a.b} ${m.key} has no size`);
          if (m.key === "tempo") continue;
          const { a, z } = m.mark, from = a.t < first ? g.left[line[0]] : g.x(a.t), to = z.t >= last ? g.edges[line[1]] : g.x(z.t);
          if (a.t < first || z.t >= last) seen.split++;
          // A loudness letter at either end pushes a hairpin in by up to its own width.
          if (Math.abs(b.x - from) > 40 || Math.abs(b.x + b.width - to) > 40) wrong.push(`bar ${a.b} ${m.key} runs ${b.x} to ${b.x + b.width}, not ${from} to ${to}`);
          if (m.key === "hair" && letters.some(([l, p]) => p === m.p && l.x < b.x + b.width && l.x + l.width > b.x)) wrong.push(`bar ${a.b}: a letter is under the hairpin`);
        }
      }
      return { seen, wrong };
    };
    // A hairpin from the last note of every line to the next note after it, over bars of rest too, and one over seven lines.
    const over = Core.view(s, s.editions[1].cells), write = (q, at, hair) => over.put(q, at.b, over.at(q, at.b).map(r => r.id === at.r.id ? { ...r, hair } : r));
    for (const [, end] of state.lines.slice(0, -1)) for (let q = 0; q < 4; q++) {
      const a = over.line(q).filter(n => n.b <= end && n.r.n.length).at(-1), z = over.line(q).find(n => n.b > end && n.r.n.length);
      if (!a || !z || over.spans(q, "hair").some(m => m.a.t <= z.t && m.z.t >= a.t)) continue;
      write(q, a, q % 2 ? "dim" : "cresc"); write(q, z, "stop");
    }
    const far = Core.view(s, s.editions[0].cells), notes = far.line(3).filter(n => n.r.n.length);
    for (const [at, hair] of [[notes[0], "cresc"], [notes.find(n => n.b === 25), "stop"]]) far.put(3, at.b, far.at(3, at.b).map(r => r.id === at.r.id ? { ...r, hair } : r));
    // Three crescendos end to end, each at a loudness mark, some of them one note long.
    const run = Core.view(s, s.editions[0].cells), steps = run.line(0).filter(n => n.b < 4 && n.r.n.length && !run.into(n).length).slice(0, 4);
    steps.forEach((at, i) => run.put(0, at.b, run.at(0, at.b).map(r => r.id === at.r.id ? { ...r, dyn: ["pp", "p", "mp", "mf"][i], hair: i < 3 ? "cresc" : "stop" } : r)));
    const runs = check(run), edges = { over: check(over).seen.hair, far: check(far).seen.hair };
    const [real, tried] = s.editions.map(e => check(Core.view(s, e.cells))), abc = Core.abc; let caught = ""; const { warn } = console; console.warn = said => { caught = said; };
    Core.abc = (...a) => { const o = abc(...a); return { ...o, text: o.text.replace(/ \((?=[A-Ga-g^_=])/, " ") }; };
    engrave(Core.view(s, s.editions[0].cells), state.lines[0], host, 726);
    Core.abc = abc; console.warn = warn; host.remove(); return { real, tried, caught, edges, lines: state.lines.filter(([first]) => first <= 25).length, runs: runs.seen.hair, clear: runs.wrong.filter(w => !/ runs /.test(w)) };
  });
  assert.deepEqual(out.real.wrong, []); assert.deepEqual(out.tried.wrong, []);
  assert.deepEqual([out.real.seen.tempo, out.real.seen.hair], [1, 0]); assert.ok(out.real.seen.slur >= 7 && out.tried.seen.hair >= 6, JSON.stringify(out));
  assert.ok(out.tried.seen.split >= 1, "a hairpin of the viola's crosses a line");
  assert.equal(out.runs, 3); assert.deepEqual(out.clear, []);
  assert.ok(out.edges.over > 30, out.edges.over); assert.equal(out.edges.far, out.lines);
  assert.match(out.caught, /the slur from bar \d+ isn't found/, "a slur that isn't drawn has to be caught");
}, size));

test("abcjs knows every mark it is given, and each dot, accent and line is drawn", async () => alone("nocturne two", async p => {
  const out = await p.eval(() => {
    const { s, state, Core } = deck, host = document.createElement("div"); document.body.append(host);
    const names = { staccato: "scripts.staccato", accent: "scripts.sforzato", tenuto: "scripts.tenuto" };
    const check = (v, spoil = t => t) => {
      const out = { warnings: 0 };
      for (const line of state.lines) {
        const tune = ABCJS.renderAbc(host, spoil(Core.abc(v, ...line).text), { add_classes: true, staffwidth: 700 })[0]; out.warnings += tune.warnings?.length || 0;
        for (const [art, name] of Object.entries(names)) { const [drawn, written] = out[art] ||= [0, 0]; out[art] = [drawn + host.querySelectorAll(`[data-name="${name}"]`).length, written + [0, 1, 2, 3].flatMap(q => v.line(q)).filter(at => at.b >= line[0] && at.b <= line[1] && at.r.n.length && at.r.art.includes(art)).length]; }
      }
      return out;
    };
    const out = [...s.editions.map(e => check(Core.view(s, e.cells))), check(Core.view(s, s.editions[1].cells), t => t.replace(/\.(?=[\^_=]*[\[A-Ga-g])/g, "!staccato!"))];
    host.remove(); return out;
  });
  for (const e of out.slice(0, 2)) { assert.equal(e.warnings, 0); for (const art of ["staccato", "accent", "tenuto"]) { assert.equal(e[art][0], e[art][1], art); assert.ok(e[art][1] > 10); } }
  assert.ok(out[2].warnings > 0 && out[2].staccato[0] === 0, "a mark abcjs drops has to be caught");
}, size));

const beats = beatsOf("study one");
test("the cursor sits in the right bar at every beat, across every meter change", async () => alone("study one", async p => {
  const at = beats.flatMap(([bar, , sec], i) => { const next = beats[i + 1]?.[2] ?? sec + .5; return [[bar, sec + .002], [bar, sec + (next - sec) * .93]]; });
  const wrong = (list) => p.eval(list => list.filter(([bar, sec]) => { deck.jump(deck.s.unit(sec)); const { geo } = deck.state, x = +document.getElementById("cursor").getAttribute("x1"); return !(document.querySelector("#bars .active").id === "b" + bar && x >= geo.left[bar] - 1 && x <= geo.edges[bar] + 1); }).length, list);
  assert.equal(await wrong(at), 0);
  // Counting every bar as four beats has to fail, or the check proves nothing.
  assert.ok(await wrong(beats.map(([, , sec], i) => [1 + Math.floor(i / 4), sec + .002])) > 40);
}, size));

test("no line of the score loses ink at its edges", async () => alone("nocturne", async p => {
  const out = await p.eval(() => {
    const cut = [], old = [];
    for (const [first] of deck.state.lines) {
      deck.jump(deck.s.starts[first - 1]);
      const box = document.getElementById("stave").getBoundingClientRect(), svg = document.querySelector("#staff svg"), ink = [...svg.querySelectorAll("path,text,rect")].map(e => e.getBoundingClientRect()).filter(r => r.width || r.height);
      const scale = box.width / deck.state.geo.w, low = (Math.max(...ink.map(r => r.bottom)) - box.top) / scale;
      if (Math.min(...ink.map(r => r.top)) < box.top || low > box.height / scale) cut.push(first);
      if (low > box.height / scale - 40) old.push(first);
    }
    return { cut, old };
  });
  assert.deepEqual(out.cut, []);
  assert.ok(out.old.length, "a stave cut short has to fail, or the check proves nothing");
}, size));


test("nothing moves from line to line or version to version, and the staffs stay put", async () => alone("study", async p => {
  const out = await p.eval(() => {
    const seen = { page: new Set(), stave: new Set(), staffs: new Set(), natural: new Set() }, host = document.createElement("div");
    const look = () => { seen.page.add(document.documentElement.getBoundingClientRect().height); seen.stave.add(document.getElementById("stave").getBoundingClientRect().height); seen.staffs.add(deck.state.geo.staffs.map(Math.round).join()); };
    for (const { key } of deck.s.editions) { deck.choose(key); for (const line of deck.state.lines) { deck.jump(deck.s.starts[line[0] - 1]); look(); } }
    const [loop, hold] = ["loop", "hold"].map(id => document.getElementById(id));
    loop.click(); look(); loop.click(); look(); loop.click(); hold.click(); document.getElementById("light").click(); look(); deck.jump(0); document.querySelector("#chords button").click(); look();
    for (const k of document.querySelectorAll("#piano button")) k.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 })); look();
    document.body.append(host); for (const line of deck.state.lines) seen.natural.add(deck.engrave(deck.state.shown.view, line, host, 726).h); host.remove();
    return Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.size]));
  });
  assert.deepEqual([out.page, out.stave, out.staffs], [1, 1, 1]); assert.ok(out.natural > 5, "left alone, the lines differ in height, or the check proves nothing");
}, size));

test("Light turns the score's screen bright and changes nothing else, and everything on it and over the piano stays readable", async () => alone("study", async p => {
  const look = spoil => p.eval(spoil => {
    const rgb = colour => colour.startsWith("#") ? colour.match(/[^#]{2}/g).map(v => parseInt(v, 16)) : colour.match(/[\d.]+/g).slice(0, 3).map(v => v * (colour.startsWith("color(srgb") ? 255 : 1));
    const light = ([r, g, b]) => { const [x, y, z] = [r, g, b].map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * x + .7152 * y + .0722 * z; };
    const contrast = (a, b) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y); return (high + .05) / (low + .05); };
    if (spoil) document.styleSheets[0].insertRule("#sheet{--faint:#2e3440!important;transition:none!important}", document.styleSheets[0].cssRules.length);
    // The tube is brightest in the middle, so its corners are the hardest place to read dark print, and its middle the hardest for bright print.
    const sheet = document.getElementById("sheet"), lit = getComputedStyle(sheet, "::after").opacity === "1", grounds = getComputedStyle(sheet, lit ? "::after" : "::before").backgroundImage.match(/rgb\([^)]*\)/g);
    const paper = rgb(grounds.at(lit ? -1 : 0)), style = getComputedStyle(sheet), tone = name => rgb(style.getPropertyValue("--" + name).trim()), body = getComputedStyle(document.body);
    const pairs = [...["ink", "faint", "playing", "changed"].map(name => [name, tone(name), paper]), ["picked", tone("night0"), tone("yellow")], ...[...document.querySelectorAll("#ranges span, .pair")].map(e => [e.textContent, rgb(getComputedStyle(e).color), rgb(body.getPropertyValue("--face").trim())])];
    const rest = [...document.querySelectorAll("body, main, section, .block button:not(#light), #ranges, #piano button, .glass")].map(e => { const { backgroundColor, backgroundImage, color } = getComputedStyle(e); return backgroundColor + backgroundImage + color; }).join();
    return { seen: pairs.length, faint: pairs.filter(([, print, ground]) => contrast(print, ground) < 3).map(([name]) => name), paper: light(paper), rest };
  }, spoil);
  const press = async () => { const [x, y] = await midpoint(p, "#light"); await p.click(x, y); await p.wait(500); };
  const night = await look(false); await press(); const day = await look(false);
  assert.ok(day.seen > 10 && day.paper > .4 && night.paper < .05, [day.paper, night.paper].join()); assert.equal(night.rest, day.rest, "the case, the keys and the piano stay as they were");
  assert.deepEqual([day.faint, night.faint], [[], []]);
  await press(); assert.deepEqual((await look(true)).faint, ["faint"], "dark print on the dark screen has to be caught");
}, size));

// What the tube shows, as one letter for each dot: whether it is lit, and in which of the score's colours.
const readTube = `() => {
  const canvas = document.getElementById("dots"), { width, height } = canvas, { data } = canvas.getContext("2d").getImageData(0, 0, width, height), style = getComputedStyle(document.getElementById("sheet"));
  const near = name => style.getPropertyValue("--" + name).match(/[\\d.]+/g).slice(0, 3).map(Number), tones = ["ink", "faint", "rule", "playing", "changed"].map(name => [name, near(name)]);
  return (x, y) => { const i = (y * width + x) * 4; return data[i + 3] ? tones.find(([, tone]) => tone.every((v, c) => Math.abs(v - data[i + c]) < 2))?.[0] ?? "other" : ""; };
}`;
for (const [name, marks, names] of [["nocturne two", 5000, 200], ["signs", 200, 5]]) test(`the tube draws every mark of every line of the ${name} in whole dots, on even staff lines, and spells the words`, async () => alone(name, async p => {
  const look = spoil => p.eval(async (source, spoil) => {
    const wrong = [], canvas = document.getElementById("dots"), frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))), counts = { marks: 0, names: 0 };
    const read = text => Dots.write(text, 0, 0).map(String).sort().join(";");
    for (const { key } of deck.s.editions) { deck.choose(key); for (const [first] of deck.state.lines) {
      deck.jump(deck.s.starts[first - 1]); await frame(); if (spoil) { deck.state.picture.splice(deck.state.picture.findIndex(mark => mark.of?.dataset.name === "note"), 9); canvas.getContext("2d").clearRect(0, 33, canvas.width, 1); }
      const at = eval("(" + source + ")")(), said = what => wrong.push(first + " " + what);
      const drawn = new Set(deck.state.picture.filter(mark => !mark.hole).map(mark => mark.of));
      for (const e of document.querySelectorAll("#staff .abcjs-note, #staff .abcjs-rest:not(:has(.tempo)), #staff .abcjs-beam-elem, #staff [data-name=slur], #staff .tie, #under path, #staff text, #staff rect, #staff path[data-name=bar]")) { counts.marks++; if (!drawn.has(e)) said("lost " + (e.dataset.name || e.className.baseVal)); }
      for (const { at: dots, hole, of } of deck.state.picture) if (!hole && (!dots.length || dots.some(([, y]) => y < 41 || y >= canvas.height - 2))) said("cut " + of.dataset.name);
      const lines = deck.state.picture.filter(({ of }) => of?.parentElement?.classList.contains("abcjs-staff") && of.tagName === "path").map(({ at }) => [at[0][1], at.length]).sort((a, b) => a[0] - b[0]);
      if (lines.length !== 20 || lines.some(([y, long], i) => long !== lines[0][1] || i % 5 && y - lines[i - 1][0] !== 5)) said("staff lines " + lines);
      // Each chord's name, read back from the canvas against the letters it should have.
      const zoom = document.getElementById("paper").getBoundingClientRect().width / document.getElementById("paper").clientWidth;
      for (const tag of document.querySelectorAll("#chords > *")) if (tag.textContent) {
        const left = Math.round(tag.offsetLeft * zoom), wide = Dots.wide(tag.textContent), lit = []; counts.names++;
        for (let y = 0; y < 8; y++) for (let x = 0; x < wide; x++) if (left + x < canvas.width && at(left + x, 31 + y)) lit.push(x + "," + y);
        if (left + wide > canvas.width - 2) said(tag.textContent + " runs off"); if (lit.sort().join(";") !== read(tag.textContent)) said("misspelt " + tag.textContent);
      }
    } }
    return { ...counts, wrong };
  }, readTube, spoil);
  const spoiled = (await look(true)).wrong.join(); assert.match(spoiled, /lost note/); assert.match(spoiled, /misspelt/);
  const out = await look(false); assert.ok(out.marks > marks && out.names > names, JSON.stringify(out)); assert.deepEqual(out.wrong, []);
}, size));

test("the tube lights the notes being heard, reddens what changed and dims a silent player, in the colours of the moment", async () => alone("study", async p => {
  const look = () => p.eval(async source => {
    await new Promise(done => setTimeout(done, 400)); const at = eval("(" + source + ")")(), seen = {}, canvas = document.getElementById("dots");
    for (let y = 40; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) { const tone = at(x, y); if (tone) seen[tone] = (seen[tone] || 0) + 1; } return seen;
  }, readTube);
  await p.eval(() => { deck.choose(deck.s.editions[0].key); deck.jump(0); }); const plain = await look();
  assert.ok(plain.ink > 5000 && plain.playing > 20 && !plain.changed && !plain.other, JSON.stringify(plain));
  await p.eval(() => document.getElementById("light").click()); const bright = await look(); assert.deepEqual(bright, plain, "the same dots, in the other colours");
  const reds = await p.eval(async () => { deck.choose("second"); let red = 0; for (const [first] of deck.state.lines) { deck.jump(deck.s.starts[first - 1]); red += document.querySelectorAll("#staff .fresh").length ? 1 : 0; if (red) break; } return red; });
  assert.ok(reds && (await look()).changed > 5);
  // One player alone: the others' marks are still there, dimmer, and the staffs and clefs keep their strength.
  const strengths = () => p.eval(async () => { await new Promise(done => setTimeout(done, 100)); const canvas = document.getElementById("dots"), { data } = canvas.getContext("2d").getImageData(0, 40, canvas.width, canvas.height - 40); let full = 0, dim = 0; for (let i = 3; i < data.length; i += 4) if (data[i] === 255) full++; else if (data[i]) dim++; return { full, dim }; });
  const everyone = await strengths(); await p.eval(() => { const tag = document.querySelectorAll("#staff .abcjs-voice-name")[3]; tag.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 4, clientY: tag.getBoundingClientRect().top + 4 })); });
  const one = await strengths(); assert.ok(everyone.dim === 0 && one.dim > 100 && one.full > 5000, JSON.stringify([everyone, one]));
}, size));

test("every theme name fits over the score, and a player alone leaves nothing of the others bright", async () => alone("nocturne", async p => {
  const out = await p.eval(() => {
    const cut = [], touch = [], zoom = document.getElementById("paper").getBoundingClientRect().width / document.getElementById("paper").clientWidth; let names = 0;
    for (const [first] of deck.state.lines) {
      deck.jump(deck.s.starts[first - 1]); let end = 0;
      for (const tag of document.querySelectorAll("#names span")) { names++; if (Dots.fit(tag.textContent, Math.round(tag.offsetWidth * zoom)) !== tag.textContent) cut.push(tag.textContent); if (tag.offsetLeft < end) touch.push(tag.textContent); end = tag.offsetLeft + tag.offsetWidth; }
    }
    const bright = () => { let left = 0; for (const [first] of deck.state.lines) { deck.jump(deck.s.starts[first - 1]); for (const e of document.querySelectorAll("#staff .tie, #under path, #staff path[stroke=currentColor]:not(.abcjs-bracket)")) if (e.dataset.p !== "2" && !e.closest(".abcjs-v2, .silent")) left++; } return left; };
    const before = bright(); document.querySelectorAll("#staff .abcjs-voice-name")[2].dispatchEvent(new MouseEvent("click", { bubbles: true, clientY: document.querySelectorAll("#staff .abcjs-voice-name")[2].getBoundingClientRect().top + 4, clientX: 4 }));
        return { names, cut, touch, before, after: bright(), alone: deck.state.alone };
  });
  assert.ok(out.names >= 7 && out.before > 20, JSON.stringify(out)); assert.deepEqual([out.cut, out.touch, out.alone, out.after], [[], [], 2, 0]);
}, size));

test("Play stays down while the music runs and its print never changes, and a key a mouse pressed gets no ring", async () => alone("study one", async p => {
  const look = () => p.eval(() => [document.getElementById("play").getAttribute("aria-pressed"), document.getElementById("play").textContent, document.activeElement.tagName]);
  assert.deepEqual(await look(), ["false", "Play / Pause", "BODY"]); await press(p, "#play"); assert.deepEqual(await look(), ["true", "Play / Pause", "BODY"]);
  await press(p, "#play"); assert.deepEqual(await look(), ["false", "Play / Pause", "BODY"]);
  await p.eval(() => { deck.jump(deck.s.starts.at(-1) - 40); deck.start(); }); await p.wait(3500);
  for (let i = 0; i < 40 && (await look())[0] === "true"; i++) await p.wait(200);
  assert.equal((await look())[0], "false", "it comes up by itself at the end");
  for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  assert.equal(await p.eval(() => document.activeElement.matches("button:focus-visible")), true, "Tab still shows where it is");
}, size));

test("without a recording there is no key for one, and the quartet plays, loops and solos as before", async () => alone("study alone", async p => {
  const keys = await p.eval(() => [...document.querySelectorAll("#tracks button")].map(key => key.textContent)); assert.deepEqual(keys, ["First"]);
  await press(p, "#play"); await p.wait(900); const first = await p.eval(() => deck.state.pos); await p.wait(600); assert.ok(await p.eval(() => deck.state.pos) > first && first > 0, "it plays");
  await p.eval(() => { deck.jump(deck.s.starts[4]); document.dispatchEvent(new KeyboardEvent("keydown", { key: "2" })); }); await p.wait(300); assert.deepEqual(await p.eval(() => [deck.state.alone, deck.state.playing]), [1, true]);
  await press(p, "#play"); assert.equal(await p.eval(() => deck.state.playing), false);
}, size));

test("the theme keys go from one named theme to the next, and back like a CD player", async () => alone("study one", async p => {
  const now = () => p.eval(() => [document.getElementById("theme").textContent, deck.s.bar(deck.state.pos)]), went = [await now()];
  while (!(await p.eval(() => document.getElementById("nextTheme").disabled))) { await press(p, "#nextTheme"); went.push(await now()); assert.ok(went.length < 200); }
  assert.ok(went.length > 5 && went.some(([name]) => name === "Waltz")); assert.ok(went.every(([name], i) => !i || name !== went[i - 1][0]), "each step is a different theme");
  assert.equal(await p.eval(() => document.querySelectorAll("#ticks i").length), went.length, "each theme has a mark");
  await press(p, "#lastTheme"); assert.deepEqual(await now(), went.at(-2));
  // Some way into a theme, the first press goes back to its start.
  await p.eval(() => { const bar = deck.s.bar(deck.state.pos); deck.jump(deck.s.starts[bar + 1]); });
  if ((await now())[0] === went.at(-2)[0]) { await press(p, "#lastTheme"); assert.deepEqual(await now(), went.at(-2)); }
}, size));

test("Quote copies a line for the message box, with any notes played on the piano", async () => alone("study one", async p => {
  const copies = () => p.eval(() => window.copies);
  await p.eval(catchCopies);
  await p.eval(() => deck.jump(deck.s.starts[2])); await press(p, "#quote"); await p.wait(50);
  assert.deepEqual(await copies(), [clock("study one", 3) + ", bar 3, First: "]);
  assert.equal(await p.eval(() => document.getElementById("status").textContent), "Copied. Paste it in your chat.");
  // A tune, one key after another. The next line takes it.
  for (const m of [62, 66]) await pianoKey(p, m);
  assert.deepEqual(await p.eval(() => [document.getElementById("pitches").textContent, deck.state.ringing.size]), ["D4 F#4", 0]);
  // The LEDs spell the same notes. D takes 16 dots, 4 and F take 14 each, and # takes 20.
  const board = () => p.eval(() => [document.getElementById("lamps").classList.contains("on"), document.querySelector("#lamps path").getAttribute("d").split("M").length - 1]);
  assert.deepEqual(await board(), [true, 78]);
  await press(p, "#quote"); assert.equal((await copies())[1], "\n" + clock("study one", 3) + ", bar 3, First: D4 F#4 ");
  assert.equal(await p.eval(() => document.getElementById("pitches").textContent), ""); assert.equal((await board())[0], false);
  // A chord, keys staying down. A second press lets one go.
  await press(p, "#hold"); for (const m of [69, 50, 57, 57]) await pianoKey(p, m);
  assert.deepEqual(await p.eval(() => [document.getElementById("pitches").textContent, deck.state.ringing.size, document.querySelectorAll("#piano .held").length]), ["D3 A4", 2, 2]);
  await p.eval(() => deck.jump(deck.s.starts[7])); await press(p, "#quote");
  assert.equal((await copies())[2], "\n" + clock("study one", 8) + ", bar 8, First: D3 A4 "); assert.equal(await p.eval(() => deck.state.ringing.size), 0);
}, size));

test("a repeated bar is named by its written number and which time it is, on its button and in Quote", async () => alone("signs", async p => {
  await p.eval(catchCopies); const button = n => p.eval(n => { deck.jump(deck.s.starts[n - 1]); const { textContent, ariaLabel } = document.getElementById("b" + n); return [textContent, ariaLabel]; }, n);
  assert.deepEqual(await button(2), ["2", "Bar 2"]); assert.deepEqual(await button(4), ["1", "Bar 1, 2nd time"]); await press(p, "#quote"); await p.wait(50);
  assert.match((await p.eval(() => window.copies))[0], /^\d:\d\d\.\d, bar 1, 2nd time, Score: $/);
}, size));

test("dragging the slider lands on the start of a bar", async () => alone("nocturne", async p => {
  const end = await p.eval(() => deck.s.seconds(deck.s.end));
  for (const at of [.2, .5, .83]) {
    const [x, y, width] = await p.eval(() => { const r = document.getElementById("seek").getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width]; });
    await p.click(x + width * at, y);
    const [pos, start, sec] = await p.eval(() => { const { pos } = deck.state; return [pos, deck.s.starts[deck.s.bar(pos) - 1], deck.s.seconds(pos)]; });
    assert.equal(pos, start); assert.ok(Math.abs(sec / end - at) < .03, `${sec} at ${at}`);
  }
}, size));

test("played notes stay until Clear, and the ranges end on the right keys", async () => alone("study one", async p => {
  const shown = () => p.eval(() => [document.getElementById("pitches").textContent, deck.state.ringing.size, document.getElementById("clear").disabled]);
  await pianoKey(p, 62); await p.wait(3300); await pianoKey(p, 66); assert.deepEqual(await shown(), ["D4 F#4", 0, false]);
  // Letting a held chord go stops the sound and keeps the names.
  await press(p, "#hold"); await pianoKey(p, 57); await pianoKey(p, 50); assert.deepEqual(await shown(), ["D4 F#4 D3 A3", 2, false]);
  await press(p, "#hold"); assert.deepEqual(await shown(), ["D4 F#4 D3 A3", 0, false]);
  await press(p, "#clear"); assert.deepEqual(await shown(), ["", 0, true]);
  const off = await p.eval(() => [...document.querySelectorAll("#ranges div")].flatMap((row, i) => {
    const [low, high] = [[55, 100], [48, 88], [36, 81]][i], r = row.getBoundingClientRect(), key = m => document.querySelector(`#piano [data-v="${m}"]`).getBoundingClientRect();
    return [r.left - key(low).left, r.right - key(high).right].map(Math.abs);
  }));
  assert.equal(off.length, 6); assert.ok(Math.max(...off) < 1.5, off.join());
}, size));

test("keys and buttons play and move by bar, and Q quotes", async () => alone("study one", async p => {
  const key = async (key, code = key) => { for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key, code, text: type === "keyDown" && key.length === 1 ? key : undefined }); await p.wait(60); };
  const state = () => p.eval(() => [deck.s.bar(deck.state.pos), deck.state.playing, copies]);
  await p.eval(catchCopies);
  await key("ArrowLeft"); assert.deepEqual(await state(), [1, false, []]); await key("ArrowRight"); await key("ArrowRight"); await key("ArrowLeft"); assert.deepEqual(await state(), [2, false, []]);
  await press(p, "#next"); await press(p, "#next"); await press(p, "#prev"); assert.deepEqual(await state(), [3, false, []]);
  await press(p, "#prev"); await press(p, "#prev"); assert.deepEqual([(await state())[0], await p.eval(() => document.getElementById("prev").disabled)], [1, true]); await press(p, "#next");
  await key("q"); assert.deepEqual(await state(), [2, false, [clock("study one", 2) + ", bar 2, First: "]]);
  await key(" "); assert.equal((await state())[1], true); await key(" "); assert.equal((await state())[1], false);
}, size));

test("only what the newer version changed is red, and the first version has no red", async () => alone("study", async p => {
  const look = () => p.eval(() => [document.getElementById("against").textContent, document.querySelectorAll("#staff .fresh").length > 0]);
  await p.eval(() => deck.jump(deck.s.starts[2])); assert.deepEqual(await look(), ["Red notes changed from First", true]);
  await p.eval(() => deck.choose("first")); assert.deepEqual(await look(), ["", false]);
  // The recording keeps the score that was on screen.
  await p.eval(() => { deck.choose("second"); deck.choose("recording"); }); assert.deepEqual(await look(), ["Red notes changed from First", true]);
}, size));

test("the tone keys light, light the piano, turn off again and leave Quote alone", async () => alone("study one", async p => {
  const seen = () => p.eval(() => [[...document.querySelectorAll("#registers button,#modes button")].filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.textContent).join(), [...document.querySelectorAll("#piano .within")].map(k => +k.dataset.v), document.getElementById("against").textContent, document.getElementById("pitches").textContent]);
  const span = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const off = mode => [mode, [], "", ""];
  assert.deepEqual(await seen(), off("Only"));
  // Choosing a part and then Only, in either order, comes to the same thing.
  const low = ["Low,Only", span(48, 59), "Only sound from C3 to B3", ""];
  await press(p, nth("registers", 2)); assert.deepEqual(await seen(), low); await press(p, nth("modes", 1)); assert.deepEqual(await seen(), low);
  await press(p, nth("registers", 3)); await press(p, nth("modes", 3)); assert.deepEqual(await seen(), ["Low,Middle,Cut", span(48, 71), "Cutting sound from C3 to B4", ""]);
  await press(p, nth("registers", 2)); await press(p, nth("registers", 3)); assert.deepEqual(await seen(), off("Cut"));
  await press(p, nth("registers", 1)); assert.equal((await seen())[0], "Bass,Cut");
}, size));

test("every chord sits over its beat without touching the next, and the one being heard is lit", async () => alone("nocturne two", async p => {
  const out = await p.eval(() => {
    const wrong = []; let count = 0;
    for (const { key } of deck.s.editions) { deck.choose(key); for (const [first] of deck.state.lines) {
      deck.jump(deck.s.starts[first - 1]); const tags = [...document.querySelectorAll("#chords > :not(.label)")].filter(t => t.textContent), boxes = tags.map(t => t.getBoundingClientRect()), zoom = document.getElementById("paper").getBoundingClientRect().width / document.getElementById("paper").clientWidth;
      tags.forEach((t, i) => { count++; if (i && boxes[i].left < boxes[i - 1].right) wrong.push(first + " " + t.textContent + " touches"); const x = deck.state.geo.x(Math.max(+t.dataset.at, deck.s.starts[first - 1])); if (Math.abs(parseFloat(t.style.left) + 5 - x) > 36) wrong.push(first + " " + t.textContent + " is off its beat"); });
      const at = +(tags[1] || tags[0])?.dataset.at; if (at >= deck.s.starts[first - 1]) { deck.jump(at); const lit = [...document.querySelectorAll("#chords .current")].map(t => +t.dataset.at); if (lit.join() !== String(at)) wrong.push(first + " lit " + lit); }
    } }
    return { count, wrong };
  });
  assert.ok(out.count > 200, "chords " + out.count); assert.deepEqual(out.wrong, []);
}, size));

test("a version with a chord chart shows the chart, and one without shows what its notes make", async () => alone("nocturne two", async p => {
  const out = await p.eval(() => { deck.jump(0); return deck.s.editions.map(({ key }) => { deck.choose(key); return [[...document.querySelectorAll("#chords > :not(.label)")].slice(0, 3).map(t => t.textContent), document.getElementById("chords").ariaLabel]; }); });
  assert.deepEqual(out[1], [["N.C.", "Bm7/A", "F#m7b5"], "Chords, heard in the recording"]);
  const crowded = await p.eval(() => { deck.choose("second-try"); deck.jump(deck.s.starts[31]); return [...document.querySelectorAll("#chords > :not(.label)")].filter(t => +t.dataset.at >= deck.s.starts[31]).map(t => [t.offsetLeft, t.offsetWidth, parseFloat(t.style.left) + 5 - deck.state.geo.x(+t.dataset.at)]); });
  assert.equal(crowded.length, 3); crowded.forEach(([left, , off], i) => { assert.ok(Math.abs(off) < 30, "off its beat by " + off); if (i) assert.ok(left >= crowded[i - 1][0] + crowded[i - 1][1], "touches"); });
  assert.notDeepEqual(out[0][0], out[1][0]); assert.match(out[0][1], /^Chords, worked out from the notes in Score$/);
}, size, before(html("nocturne two"), 'const chartData = document.getElementById("data"), withChart = JSON.parse(chartData.textContent); withChart.editions[1].chart = [[0, "N.C."], [20160, "Bm7/A"], [60480, "F#m7b5"], ...["A#dim7/C#", "B6", "A7"].map((name, i) => [withChart.bars.slice(0, 31).reduce((a, b) => a + b, 0) + 20160 * i, name])]; chartData.textContent = JSON.stringify(withChart);')));

test("a press on a chord lights its notes on the piano in every octave, and a second press or Clear puts them out", async () => alone("study one", async p => {
  const look = () => p.eval(() => { const names = kind => [...new Set([...document.querySelectorAll("#piano ." + kind)].map(k => k.dataset.v % 12))].sort((a, b) => a - b).join(" "); return [names("tone"), names("root"), document.querySelectorAll("#piano .tone").length, [...document.querySelectorAll("#chords [aria-pressed=true]")].map(t => t.textContent).join(), document.getElementById("clear").disabled, deck.noteLine().split(": ")[1]]; });
  const pick = at => p.eval(at => document.querySelector(`#chords button[data-at="${at}"]`).click(), at);
  await p.eval(() => deck.jump(0)); assert.deepEqual(await look(), ["", "", 0, "", true, ""]);
  await pick(0); const [tones, root, keys, name, , quoted] = await look();
  assert.deepEqual([tones, root, name, quoted], ["0 3 7 9", "9", "Am7b5/G", ""]); assert.ok(keys > 12, keys + " keys");
  await pick(20160); assert.deepEqual((await look()).slice(0, 4), ["2 7 11", "7", (await look())[2], "G"]);
  await pick(20160); assert.equal((await look())[2], 0);
  await pick(20160); await press(p, "#clear"); assert.deepEqual(await look(), ["", "", 0, "", true, ""]);
  assert.equal(await p.eval(() => [...document.querySelectorAll("#chords > *")].find(t => t.textContent === "N.C.").tagName), "SPAN");
}, size, before(html("study one"), 'const chartData = document.getElementById("data"), withChart = JSON.parse(chartData.textContent); withChart.editions[0].chart = [[0, "Am7b5/G"], [20160, "G"], [60480, "N.C."]]; chartData.textContent = JSON.stringify(withChart);')));

test("the screen spells its words in whole dots, has every letter it needs, and turns what is too long into pages", async () => alone("study", async p => {
  // Reads the letters back off the canvas, from the middle of each dot.
  const read = () => p.eval(() => {
    const canvas = document.getElementById("screen"), context = canvas.getContext("2d"), scale = canvas.width / parseFloat(canvas.style.width), across = Math.round(parseFloat(canvas.style.width) / 15), shape = glyph => { const left = Math.floor((5 - glyph.length) / 2); return [0, 1, 2, 3, 4].map(x => glyph[x - left] || 0).join(); };
    const letters = new Map(Object.entries(deck.GLYPHS).map(([letter, glyph]) => [shape(glyph), letter]));
    return [0, 1].map(l => Array.from({ length: across }, (_, c) => letters.get([0, 1, 2, 3, 4].map(x => [0, 1, 2, 3, 4, 5, 6, 7].reduce((sum, y) => sum + (context.getImageData(((c * 6 + x) * 2.5 + 1) * scale, ((l * 9 + y) * 2.5 + 1) * scale, 1, 1).data[3] > 110) * 2 ** y, 0)).join()) ?? "?").join("").trimEnd());
  });
  const room = await p.eval(() => { deck.jump(0); return deck.screenLines[1].room; }); assert.equal(room, 35);
  const [first, second] = await read(); assert.match(first, /^Opening +\d:\d\d$/); assert.equal(second, "Red notes changed from First");
  const missing = await p.eval(() => { const said = deck.s.themes.map(([, name]) => name).join("") + deck.s.editions.map(e => e.label).join("") + "Recording can't solo Violin II. Copied. Paste it in your chat. Bar times are a guess. This line can't be copied here. The quartet can't play here. Loop from 100. A-B at last bar. Boosting sound at every pitch: D#4 beat 2.5, Bb3 beat 1. Looping bars 4 to 9"; return [...new Set(said)].filter(letter => !deck.GLYPHS[letter]); });
  assert.deepEqual(missing, []);
  // Each thing that is on has a page, split between words when it is too long, and the first page comes back to stay.
  await p.eval(() => { deck.tune("Boost", [0, 2]); document.querySelectorAll("#staff .abcjs-voice-name")[1].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  const said = (await p.eval(() => document.getElementById("against").textContent)).split("\n"); assert.equal(said.length, 2); assert.ok(said[0].length > room, said[0]);
  const pages = await p.eval(() => deck.screenLines[1].pages.map(page => page.trimEnd())); assert.equal(pages.length, 3); assert.ok(pages.every((page, i) => page.length <= room && page.endsWith("▾") === i < 2), pages.join("|"));
  assert.equal(pages.map(page => page.replace("▾", "").trim()).join(" "), said.join(" "), "no word is lost or cut");
  const seen = async () => { const turned = []; for (let i = 0; i < 140; i++) { const { page, up } = await p.eval(() => deck.screenLines[1]); if (!up && turned.at(-1) !== page) { turned.push(page); assert.equal((await read())[1], pages[page]); } if (turned.length > 3) break; await p.wait(80); } return turned; };
  assert.deepEqual(await seen(), [0, 1, 2, 0]); await p.wait(3000); assert.equal(await p.eval(() => deck.screenLines[1].page), 0, "it rests on the first");
  await press(p, "#message"); assert.deepEqual(await seen(), [0, 1, 2, 0], "a press shows them again");
  // Two themes that start together have a page each, and a name too long for the line keeps its words whole.
  await p.eval(() => deck.jump(deck.s.starts[4])); assert.deepEqual(await p.eval(() => deck.screenLines[0].pages.map(page => page.replace(/[▾ ]+\d:\d\d$/, ""))), ["Answer", "Three rising steps"]);
}, size));
