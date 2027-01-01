"use strict";
// The score as a monitor of the early 90s showed it. A screen of 640 by 400 dots was what a computer had for a whole score, and the score on this page is
// about that many pixels across, so one dot is one pixel. The engraved score stays under the dots, unseen, for clicks, for screen readers and to say
// where everything goes. Each of its marks is moved to whole dots here: staff lines SPACE apart, heads on or between them, stems at the edge of a head.
const Tube = (() => {
const { box, stroke, trace, write, wide } = Dots;
const sprite = rows => { const at = []; rows.forEach((row, y) => [...row].forEach((dot, x) => { if (dot === "#") at.push([x, y]); })); return { at, wide: rows[0].length, hole: rows.flatMap((row, y) => [...row].flatMap((dot, x) => dot === "." && x > row.indexOf("#") && x < row.lastIndexOf("#") ? [[x, y]] : [])) }; };
/** The dots just left and right of a mark, and any gaps in it. Cleared of staff lines, they keep the mark apart from them. */
function around(at) {
  const ends = new Map(); for (const [x, y] of at) { const [low, high] = ends.get(y) || [x, x]; ends.set(y, [Math.min(low, x), Math.max(high, x)]); }
  return [...ends].flatMap(([y, [low, high]]) => box(low - 1, y, high + 1, y));
}
/** Heads as they look on a line and in a space. */
const HEADS = {
  quarter: [["..####.", ".######", "#######", "######.", ".####.."], ["..#####", "#######", "#######", "#####.."]],
  half: [["..####.", ".#...##", "#.....#", "##...#.", ".####.."], ["..#####", "##...##", "##...##", "#####.."]],
  whole: [["..#####..", ".##...##.", "##.....##", ".##...##.", "..#####.."], [".#######.", "##.....##", "##.....##", ".#######."]],
  cross: [["#...#", ".#.#.", "..#..", ".#.#.", "#...#"], ["#...#", ".###.", ".###.", "#...#"]],
};
const MARKS = {
  sharp: ["...#.", ".#.#.", ".#.##", ".###.", "##.#.", ".#.#.", ".#.##", ".###.", "##.#.", ".#.#.", ".#..."],
  natural: ["#...", "#...", "#.##", "##.#", "#..#", "#..#", "#..#", "#.##", "##.#", "...#", "...#"],
  flat: ["#....", "#....", "#....", "#.##.", "##..#", "#...#", "#..#.", "#.#..", "##..."],
  doubleSharp: ["##.##", ".###.", "..#..", ".###.", "##.##"],
  doubleFlat: ["#...#...", "#...#...", "#...#...", "#.###.#.", "##..##.#", "#...#..#", "#..##.#.", "#.#.##..", "##..#..."],
  quarterRest: [".#...", "..#..", "..##.", "...##", "..###", ".###.", ".##..", "..#..", "...#.", ".###.", "##...", "#....", ".#..."],
  dot: ["##", "##"],
  accent: ["##.....", "..###..", ".....##", "..###..", "##....."],
  tenuto: ["#######"],
  triplet: ["###", "..#", ".##", "..#", "###"],
  slash: ["...####", "####..."],
};
/** What abcjs calls each of them. */
const ACCIDENTALS = { sharp: "sharp", flat: "flat", nat: "natural", dblsharp: "doubleSharp", dblflat: "doubleFlat" };
/** Loudness letters, with the row their short letters start on. */
const LOUDNESS = {
  p: { up: 0, rows: ["..##.##.", "...##..#", "...#...#", "..##..##", "..##.##.", "..#.....", ".##.....", "####...."] },
  m: { up: 0, rows: ["##.##.##.", ".##.##.#.", ".#..#..#.", "##.##.##.", "##.##.###"] },
  f: { up: 3, rows: [".....##.", "....#..#", "....#...", "..#####.", "...##...", "...##...", "...#....", "..##....", "..#.....", "#.#.....", "##......"] },
};
const SMALL = sprite([".###", "####", "###."]);
for (const [name, both] of Object.entries(HEADS)) HEADS[name] = both.map(sprite);
for (const [name, rows] of Object.entries(MARKS)) MARKS[name] = sprite(rows);
for (const letter of Object.values(LOUDNESS)) Object.assign(letter, sprite(letter.rows));

const move = (dots, x, y) => dots.map(([dx, dy]) => [x + dx, y + dy]), put = ({ at }, x, y) => move(at, x, y);

// SPACE is how far apart staff lines are, in dots. STEP is half of that in the engraved score's own units.
const SPACE = 5, STEP = 3.875, SCALE = SPACE / 2 / STEP;
const numbers = text => text.match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
/** The two ends of each straight line in a path. */
const segments = outline => outline.split("M").slice(1).map(part => { const [x0, y0, x1, y1] = numbers(part); return [[x0, y0], [x1, y1]]; });
/** The upper edge of a slur or a tie, as short straight lines. */
function arc(outline) {
  const [x0, y0, ...rest] = numbers(outline.match(/^M[^CQ]*[CQ][^CQZz]*/)[0]), cubic = outline.includes("C"), points = [[x0, y0]];
  for (let i = 1; i <= 24; i++) {
    const f = i / 24, g = 1 - f, at = c => cubic ? g ** 3 * [x0, y0][c] + 3 * g * g * f * rest[c] + 3 * g * f * f * rest[c + 2] + f ** 3 * rest[c + 4] : g * g * [x0, y0][c] + 2 * g * f * rest[c] + f * f * rest[c + 2];
    points.push([at(0), at(1)]);
  }
  return points;
}
/** Loudness letters and hairpins sit this many dots lower than engraved, clear of an accent over them. */
const LOWER = 2;
/** How far the top of an f is over its crossbar, in the engraved score's units. */
const F_TOP = 5;
const MARGIN = 5; // from the left of the screen to the players' names
/** Every mark in this line of the score as { at, of }: the dots it lights and the element they stand for. `down` is how far the staffs' drawing starts from the top. */
function picture({ svg, under, staffs, zoom, down }) {
  const tops = staffs.map(y => y - 10 * STEP), rows = tops.map(top => Math.round(down + (top + 4 * STEP) * zoom) - 2 * SPACE), across = x => Math.round(x * zoom);
  const marks = [], add = (of, at) => marks.push({ of, at }), clear = at => marks.push({ at, hole: true }), stand = (of, at) => { clear(around(at)); add(of, at); };
  const near = (p, y) => rows[p] + (y - tops[p]) * SCALE;
  const steps = (p, y) => Math.round((y - tops[p]) / STEP), onLine = k => k % 2 === 0;
  /** The row a line is on, or the upper middle row of a space. */
  const middle = (p, k) => rows[p] + Math.floor(k / 2) * SPACE + (onLine(k) ? 0 : 2);
  const player = e => +(e.dataset.p ?? e.closest('[class*="abcjs-v"]').className.baseVal.match(/abcjs-v(\d)/)[1]);
  const inside = (e, x, y) => e.isPointInFill(new DOMPoint(x, y));
  const kind = (e, { x, y, width, height }) => width > 12 ? "whole" : !inside(e, x + width / 2, y + height * .15) ? "cross" : inside(e, x + width / 2, y + height / 2) ? "quarter" : "half";

  /** Where a note's head goes: on a line or in a space, and with its edge on the stem when it has one. */
  function placeHead({ e, r }, p, stem, column) {
    const step = steps(p, r.y + r.height / 2), centre = r.x + r.width / 2, small = r.width < 8, shape = small ? SMALL : HEADS[kind(e, r)][onLine(step) ? 0 : 1];
    const x = !stem ? Math.round(centre * zoom - shape.wide / 2) : centre < stem.r.x ? column - shape.wide + 1 : column;
    return { r, step, shape, x, y: middle(p, step) - (onLine(step) && !small ? 2 : 1) };
  }
  function note(group) {
    const p = player(group), parts = [...group.querySelectorAll("path")].map(e => ({ e, name: e.dataset.name, r: e.getBBox() }));
    const stem = parts.find(({ name }) => name === "stem"), column = stem && across(stem.r.x + stem.r.width / 2);
    const heads = parts.filter(({ e }) => e.classList.contains("abcjs-notehead")).map(head => placeHead(head, p, stem, column));
    const left = Math.min(...heads.map(head => head.x)), right = Math.max(...heads.map(head => head.x + head.shape.wide - 1));
    const nearest = y => heads.reduce((a, b) => Math.abs(b.r.y + b.r.height / 2 - y) < Math.abs(a.r.y + a.r.height / 2 - y) ? b : a);
    for (const { r } of parts.filter(({ name }) => name === "ledger")) { const row = middle(p, steps(p, r.y)); add(group, box(left - 2, row, right + 2, row)); }
    // No line shows through an open head, or it would look filled.
    for (const { shape, x, y } of heads) { clear(move(shape.hole, x, y)); add(group, put(shape, x, y)); }
    // The strokes of a tremolo go one to a space, along the stem or under a note without one.
    const up = stem && stem.r.y < heads[0].r.y, start = up ? Math.min(...heads.map(head => head.step)) - 1 : Math.max(...heads.map(head => head.step)) + 1;
    parts.filter(({ name }) => name === "flags.ugrace").forEach((_, i) => stand(group, put(MARKS.slash, (stem ? column : (left + right) / 2) - 3, middle(p, up ? (start - 1 | 1) - 2 * i : (start | 1) + 2 * i) + 1)));
    for (const { e, name, r } of parts) {
      const x = across(r.x), y = r.y + r.height / 2;
      if (name === "ledger" || name === "flags.ugrace" || e.classList.contains("abcjs-notehead")) continue;
      if (name === "stem") add(group, box(column, Math.round(near(p, r.y)), column, Math.round(near(p, r.y + r.height))));
      else if (name.startsWith("accidentals")) stand(group, accidental(p, name, r, Math.min(x + across(r.width), left - 1)));
      else if (name === "dots.dot" && heads.length) { const { step } = nearest(y); add(group, put(MARKS.dot, Math.max(x, right + 2), middle(p, step) - (onLine(step) ? 3 : 0))); }
      else if (name === "scripts.staccato") add(group, put(MARKS.dot, Math.round((left + right) / 2 - .5), Math.round(near(p, y)) - 1));
      else if (name === "scripts.tenuto") add(group, put(MARKS.tenuto, left, Math.round(near(p, y))));
      else if (name === "scripts.sforzato") add(group, put(MARKS.accent, left, Math.round(near(p, y)) - 2));
      else if (stem && name.startsWith("flags")) add(group, shape(e, p, column + .5 - stem.r.x * SCALE));
      else if (name === "rests.quarter") stand(group, put(MARKS.quarterRest, x, Math.round(near(p, y)) - 6));
      else stand(group, shape(e, p, r.x * zoom - r.x * SCALE));
    }
  }
  /** A sharp or a natural is centred on its note, and a flat has its bowl there. */
  function accidental(p, name, r, right) {
    const mark = MARKS[ACCIDENTALS[name.split(".")[1]]], flat = mark === MARKS.flat || mark === MARKS.doubleFlat;
    return put(mark, right - mark.wide, middle(p, steps(p, flat ? r.y + r.height - STEP : r.y + r.height / 2)) - (mark === MARKS.doubleSharp ? 2 : 5));
  }
  /** Anything with no drawing of its own, from its outline. `aside` moves it across, in dots. */
  function shape(e, p, aside) {
    const outline = e.getAttribute("d"), [x0, y0] = numbers(outline);
    return trace(outline, SCALE, Math.round(x0 * SCALE + aside), near(p, y0), .45);
  }
  /** A beam goes from stem to stem, as thick all the way along. */
  function beam(e) {
    const p = player(e);
    for (const part of e.getAttribute("d").split("M").slice(1)) {
      const [x0, y0, x1, y1, , low] = numbers(part), a = across(x0), z = across(x1), from = near(p, y0), to = near(p, y1), thick = Math.max(2, Math.round((low - y1) * SCALE));
      for (let x = a; x <= z; x++) { const y = Math.round(from + (to - from) * (x - a) / Math.max(1, z - a)); add(e, box(x, y, x, y + thick - 1)); }
    }
  }
  const line = (e, points) => { const p = player(e); for (let i = 1; i < points.length; i++) add(e, stroke(...[points[i - 1], points[i]].map(([x, height]) => [x * zoom, near(p, height)]))); };
  const onStaff = (p, y) => y >= rows[p] && y <= rows[p] + 4 * SPACE && (y - rows[p]) % SPACE === 0;
  /** A slur or a tie that would lie along a staff line moves off it, the way it bends. */
  function curve(e) {
    const p = player(e), points = arc(e.getAttribute("d")).map(([x, y]) => [x * zoom, near(p, y)]), bend = points[12][1] < points[0][1] ? -1 : 1;
    const dots = points.slice(1).flatMap((point, i) => stroke(points[i], point)), hidden = by => dots.filter(([, y]) => onStaff(p, y + by)).length;
    const placed = move(dots, 0, [0, bend, 2 * bend].reduce((a, b) => hidden(b) < hidden(a) ? b : a));
    add(e, placed); for (const [x, y] of placed) for (const dot of box(x - 1, y - 2, x + 1, y)) curves.add(dot.join());
  }
  const curves = new Set(), LIFT = 9; // each slur and tie with a little room round it
  /** Words over the staff rise until no slur runs through them. */
  function clearOfCurves(dots) {
    for (let by = 0; by < LIFT; by++) if (!dots.some(([x, y]) => curves.has([x, y - by].join()))) return move(dots, 0, -by);
    return dots;
  }
  function words(e) {
    const p = player(e), r = e.getBBox(), text = e.textContent.trim(), y = near(p, r.y + r.height / 2), bold = e.classList.contains("tempo");
    if (e.classList.contains("abcjs-voice-name")) add(e, write(text, MARGIN, rows[p] + 2 * SPACE - 3));
    else if (e.classList.contains("abcjs-annotation")) add(e, clearOfCurves(write(text, across(r.x), Math.round(y) - 6, { bold })));
    else add(e, put(MARKS.triplet, Math.round((r.x + r.width / 2) * zoom) - 1, Math.round(y) - 2));
  }
  function loudness(e) {
    const r = e.getBBox(), letter = r.height > 15 ? LOUDNESS.f : r.height > 10 ? LOUDNESS.p : LOUDNESS.m, p = player(e);
    add(e, put(letter, across(r.x), Math.round(near(p, r.y + (letter === LOUDNESS.f ? F_TOP : 0))) + LOWER - letter.up));
  }

  function bracket(e, x) {
    const top = rows[0] - 3, end = rows[3] + 4 * SPACE + 3;
    add(e, [...box(x, top, x + 1, end), ...box(x + 2, top, x + 3, top), ...box(x + 2, end, x + 3, end), [x + 4, top - 1], [x + 4, end + 1]]);
  }
  /** The numbers of a time signature stand on a clear ground, one in each half of the staff. */
  function meter(e) {
    const r = e.getBBox(), p = player(e), x = across(r.x), y = rows[p] + (r.y < tops[p] + 3 * STEP ? 0 : 2 * SPACE);
    clear(box(x - 1, y + 1, x + wide(e.dataset.name) + 1, y + 2 * SPACE - 1)); add(e, write(e.dataset.name, x, y + 2, { bold: true }));
  }

  for (const e of [...svg.querySelectorAll("path, rect"), ...under.querySelectorAll("path")]) {
    const name = e.dataset.name, parent = e.parentElement;
    if (e.closest(".abcjs-note, .abcjs-rest")) continue;
    if (parent.classList.contains("abcjs-time-signature") && getComputedStyle(parent).display === "none") continue;
    if (e.tagName === "rect") { const r = e.getBBox(), p = player(e); add(e, box(across(r.x), rows[p] + SPACE + 1, across(r.x + r.width), rows[p] + SPACE + 2)); }
    else if (e.classList.contains("abcjs-beam-elem")) beam(e);
    else if (name === "tie" || name === "slur" || e.classList.contains("tie") || parent === under) curve(e);
    else if (name === "triplet-bracket") segments(e.getAttribute("d")).forEach(ends => line(e, ends));
    else if (parent.classList.contains("abcjs-staff")) { const r = e.getBBox(), row = middle(player(e), steps(player(e), r.y)); add(e, box(across(r.x), row, across(r.x + r.width), row)); }
    else if (name === "bracket") bracket(e, across(e.getBBox().x));
    else if (name === "bar") { const r = e.getBBox(), p = player(e), x = across(r.x); add(e, box(x, rows[p], x + Math.max(1, Math.round(r.width * zoom)) - 1, rows[p] + 4 * SPACE)); }
    else if (name?.startsWith("accidentals")) { const r = e.getBBox(); stand(e, accidental(player(e), name, r, across(r.x + r.width))); }
    else if (/^\d$/.test(name)) meter(e);
    else if (e.closest(".abcjs-staff-extra")) { const r = e.getBBox(); add(e, shape(e, player(e), r.x * (zoom - SCALE))); }
    else if (e.getAttribute("stroke") === "currentColor") segments(e.getAttribute("d")).forEach(([[x0, y0], [x1, y1]]) => line(e, [[x0, y0 + STEP / 2], [x1, y1 + STEP / 2]]));
    else if (e.closest(".abcjs-dynamics")) loudness(e);
    else if (!name) { const r = e.getBBox(), x = across(r.x); add(e, box(x, rows[0], x, rows[3] + 4 * SPACE)); }
  }
  svg.querySelectorAll(".abcjs-note, .abcjs-rest").forEach(note);
  svg.querySelectorAll("text").forEach(words);
  return marks;
}
/** Light the dots of each mark, a bright one over a dim one. A colour is red, green, blue and strength. */
function paint(canvas, marks) {
  const context = canvas.getContext("2d"), { width, height } = canvas, image = context.createImageData(width, height), { data } = image;
  for (const { at, hole, colour: [red, green, blue, strength] } of marks) for (const [x, y] of at) {
    if (x < 0 || x >= width || y < 0 || y >= height) continue;
    const i = (y * width + x) * 4;
    if (hole) data[i + 3] = 0;
    else if (data[i + 3] <= strength) { data[i] = red; data[i + 1] = green; data[i + 2] = blue; data[i + 3] = strength; }
  }
  context.putImageData(image, 0, 0);
}
return { picture, paint };
})();
