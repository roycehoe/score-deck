"use strict";
// The score as a monitor of the early 90s showed it. A screen of 640 by 400 dots was what a computer had for a whole score, and the score on this page is
// about that many pixels across, so one dot is one pixel. The engraved score stays under the dots, unseen, for clicks, for screen readers and to say
// where everything goes. Each of its marks is moved to whole dots here: staff lines SPACE apart, heads on or between them, stems at the edge of a head.
const Tube = (() => {
const { box, stroke, trace, write, wide } = Dots;
const sprite = rows => { const at = []; rows.forEach((row, y) => [...row].forEach((dot, x) => { if (dot === "#") at.push([x, y]); })); return { at, wide: rows[0].length, tall: rows.length, hole: rows.flatMap((row, y) => [...row].flatMap((dot, x) => dot === "." && x > row.indexOf("#") && x < row.lastIndexOf("#") ? [[x, y]] : [])) }; };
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
  sharpSmall: ["#.#", "###", "#.#", "###", "#.#"], naturalSmall: ["#..", "###", "#.#", "###", "..#"], flatSmall: ["#..", "#..", "##.", "#.#", "##."],
  flag: ["#...", ".#..", "..#.", "..#."],
  stroke: ["....#", "...#.", "..#..", ".#...", "#...."],
  // The signs over a note, by abcjs's names for them.
  "scripts.trill": ["..#.......", ".##.......", "#####.#.##", ".##..##.##", ".##..##...", ".##..##...", ".##.###...", "..##.##..."],
  "scripts.ufermata": ["...######...", ".##......##.", "#..........#", "#....##....#", ".....##....."],
  "scripts.turn": [".###.......", "#..##...##.", "#...###...#", ".##...##..#", ".......###."],
  "scripts.turn inverted": [".......###.", ".##...##..#", "#...###...#", "#..##...##.", ".###......."],
  "scripts.prall": ["..#...#...#", ".###.###.#.", "#.###.###..", "...#...#..."],
  "scripts.mordent": [".....#.....", ".....#.....", "..#..##...#", ".###.###.#.", "#.###.###..", "...#.#.#...", ".....#.....", ".....#....."],
  "scripts.upbow": ["#...#", "#...#", "#...#", ".#.#.", ".#.#.", "..#..", "..#.."],
  "scripts.downbow": ["#######", "#######", "#.....#", "#.....#", "#.....#"],
  "scripts.open": [".###.", "#...#", "#...#", "#...#", ".###."],
  "scripts.thumb": [".###.", "#...#", "#...#", ".###.", "..#..", "..#.."],
  "scripts.snap": ["..#..", "..#..", ".###.", "#.#.#", "#...#", ".###."],
  "scripts.stopped": ["..#..", "..#..", "#####", "..#..", "..#.."],
  "scripts.segno": [".###...#.", "#...#.#..", "#....#..#", ".##.##...", "...###...", "...##.##.", "#..#....#", "..#.#...#", ".#...###."],
  "scripts.coda": ["....#....", "..#####..", ".#..#..#.", ".#..#..#.", "#########", ".#..#..#.", ".#..#..#.", "..#####..", "....#...."],
  "scripts.comma": [".##", ".##", "..#", ".#."],
  "scripts.wedge": ["###", "###", ".#.", ".#."],
  "scripts.umarcato": ["..#..", "..#..", ".#.#.", ".#.#.", "#...#"],
  slash: ["...####", "####..."],
};
/** What abcjs calls each of them. */
const ACCIDENTALS = { sharp: "sharp", flat: "flat", nat: "natural", dblsharp: "doubleSharp", dblflat: "doubleFlat" };
/** Loudness letters, with the row their short letters start on. */
const LOUDNESS = {
  p: { up: 0, rows: ["..##.##.", "...##..#", "...#...#", "..##..##", "..##.##.", "..#.....", ".##.....", "####...."] },
  m: { up: 0, rows: ["##.##.##.", ".##.##.#.", ".#..#..#.", "##.##.##.", "##.##.###"] },
  f: { up: 3, rows: [".....##.", "....#..#", "....#...", "..#####.", "...##...", "...##...", "...#....", "..##....", "..#.....", "#.#.....", "##......"] },
  s: { up: 0, rows: ["..###", ".#...", "..#..", "...#.", "###.."] },
  z: { up: 0, rows: [".####", "...#.", "..#..", ".#..#", "####."] },
  r: { up: 0, rows: ["##.##", ".##.#", ".#...", ".#...", "###.."] },
};
/** The numbers of tuplets, three dots by five. */
const DIGITS = [["###", "#.#", "#.#", "#.#", "###"], [".#.", "##.", ".#.", ".#.", "###"], ["###", "..#", "###", "#..", "###"], ["###", "..#", ".##", "..#", "###"], ["#.#", "#.#", "###", "..#", "..#"], ["###", "#..", "###", "..#", "###"], ["###", "#..", "###", "#.#", "###"], ["###", "..#", "..#", ".#.", ".#."], ["###", "#.#", "###", "#.#", "###"], ["###", "#.#", "###", "..#", "###"]].map(sprite);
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
function picture({ svg, under, staffs, zoom, down, HIDDEN }) {
  const tops = staffs.map(y => y - 10 * STEP), rows = tops.map(top => Math.round(down + (top + 4 * STEP) * zoom) - 2 * SPACE), across = x => Math.round(x * zoom);
  const marks = [], add = (of, at) => marks.push({ of, at }), clear = at => marks.push({ at, hole: true }), stand = (of, at) => { clear(around(at)); add(of, at); };
  const near = (p, y) => rows[p] + (y - tops[p]) * SCALE;
  const steps = (p, y) => Math.round((y - tops[p]) / STEP), onLine = k => k % 2 === 0;
  /** The row a line is on, or the upper middle row of a space. */
  const middle = (p, k) => rows[p] + Math.floor(k / 2) * SPACE + (onLine(k) ? 0 : 2);
  /** Where a mark is. abcjs draws grace notes by shrinking full-sized ones, and a shape's own box doesn't know that. */
  const place = e => { const r = e.getBBox(), by = +e.style.transform.match(/scale\(([\d.]+)/)?.[1] || 1, [x, y] = by === 1 ? [0, 0] : numbers(e.style.transformOrigin); return { x: x + (r.x - x) * by, y: y + (r.y - y) * by, width: r.width * by, height: r.height * by }; };
  /** Whether a part of a note is one of its grace notes. Their stems are full size, so a stem is one when it stands at a small head's right edge. */
  const isGrace = ({ e, name, r }, all) => !!e.style.transform || (name === "ledger" && r.width < 10) || (name === "stem" && all.some(head => head.e.style.transform && head.e.classList.contains("abcjs-notehead") && Math.abs(head.r.x + head.r.width - r.x) < 2));
  const player = e => +(e.dataset.p ?? e.closest('[class*="abcjs-v"]').className.baseVal.match(/abcjs-v(\d)/)[1]);
  const inside = (e, x, y) => e.isPointInFill(new DOMPoint(x, y));
  const kind = (e, { x, y, width, height }) => width > 12 ? "whole" : !inside(e, x + width / 2, y + height * .15) ? "cross" : inside(e, x + width / 2, y + height / 2) ? "quarter" : "half";

  /** Where a note's head goes: on a line or in a space, and with its edge on the stem when it has one. */
  function placeHead({ e, r }, p, stem, column) {
    const step = steps(p, r.y + r.height / 2), centre = r.x + r.width / 2, shape = HEADS[kind(e, r)][onLine(step) ? 0 : 1];
    const x = !stem ? Math.round(centre * zoom - shape.wide / 2) : centre < stem.r.x ? column - shape.wide + 1 : column;
    return { r, step, shape, x, y: middle(p, step) - (onLine(step) ? 2 : 1) };
  }
  function note(group) {
    const p = player(group), every = [...group.querySelectorAll("path")].map(e => ({ e, name: e.dataset.name, r: place(e) })), small = every.filter(part => isGrace(part, every)), parts = every.filter(part => !small.includes(part));
    const reach = graces(group, p, small);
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
      else if (name.startsWith("scripts.") && MARKS[name]) { const mark = MARKS[name + ("inverted" in group.dataset && name === "scripts.turn" ? " inverted" : "")]; const from = Math.round((left + right + 1 - mark.wide) / 2), row = Math.round(near(p, y) - mark.tall / 2); stand(group, put(mark, from, from <= reach.right + 2 && row < reach.top + 8 ? Math.min(row, reach.top - mark.tall - 1) : row)); }
      else if (name === "rests.quarter") stand(group, put(MARKS.quarterRest, x, Math.round(near(p, y)) - 6));
      else stand(group, shape(e, p, r.x * zoom - r.x * SCALE));
    }
  }
  /** Small notes with their stems up, each with its own accidental, and a flag or a stroke when it stands alone. Returns how far right and up they reach. */
  function graces(group, p, parts) {
    const reach = { right: -Infinity, top: Infinity }, stems = parts.filter(({ name }) => name === "stem");
    for (const { r } of parts.filter(({ e }) => e.classList.contains("abcjs-notehead"))) {
      const right = r.x + r.width, stem = stems.reduce((a, b) => Math.abs(b.r.x - right) < Math.abs(a.r.x - right) ? b : a), column = across(stem.r.x), row = middle(p, steps(p, r.y + r.height / 2)), top = Math.round(near(p, stem.r.y));
      stand(group, put(SMALL, column - 3, row - 1)); add(group, box(column, top, column, row));
      reach.right = Math.max(reach.right, column); reach.top = Math.min(reach.top, top);
      const own = name => parts.some(part => part.name.startsWith(name) && Math.abs(part.r.x - stem.r.x) < 6);
      if (own("flags.u8th") || own("flags.u16")) add(group, put(MARKS.flag, column + 1, top + 1));
      if (own("flags.ugrace")) add(group, put(MARKS.stroke, column - 2, top + 2));
      for (const { e: sign, name } of parts.filter(part => part.name.startsWith("accidentals") && part.r.x < r.x && r.x - part.r.x < 9)) { const mark = MARKS[ACCIDENTALS[name.split(".")[1]] + "Small"]; if (mark) stand(sign, put(mark, column - 4 - mark.wide, row - (name === "accidentals.flat" ? 3 : 2))); }
    }
    for (const { r } of parts.filter(({ name }) => name === "ledger")) { const row = middle(p, steps(p, r.y)); add(group, box(across(r.x), row, across(r.x + r.width), row)); }
    return reach;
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
      const [ax, ay, bx, by, , low] = numbers(part), thick = Math.max(Math.abs(low - by) < 3 ? 1 : 2, Math.round((low - by) * SCALE)); // a beam between grace notes is thin
      // A short beam on the last note of a group is drawn from right to left.
      const [[a, from], [z, to]] = [[across(ax), near(p, ay)], [across(bx), near(p, by)]].sort((m, n) => m[0] - n[0]);
      const top = x => Math.round(from + (to - from) * (x - a) / Math.max(1, z - a)), columns = Array.from({ length: z - a + 1 }, (_, i) => a + i);
      // Staff lines stop either side of it, or several beams would run together with them.
      clear(columns.flatMap(x => [[x, top(x) - 1], [x, top(x) + thick]])); add(e, columns.flatMap(x => box(x, top(x), x, top(x) + thick - 1)));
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
    else if (e.closest(".abcjs-ending")) add(e, write(text, across(r.x), Math.round(y) - 3));
    // A tuplet's number keeps a dot of room between itself and its beam, which is over it when it is under the staff.
    else if (text !== HIDDEN) [...text].forEach((digit, i) => add(e, put(DIGITS[digit], Math.round((r.x + r.width / 2) * zoom) - 2 * text.length + 1 + 4 * i, Math.round(y) - (y > rows[p] + 2 * SPACE ? 0 : 3))));
  }
  function loudness(e) {
    const r = e.getBBox(), letter = r.height > 15 ? LOUDNESS.f : r.height > 10 ? LOUDNESS.p : LOUDNESS.m, p = player(e);
    add(e, put(letter, across(r.x), Math.round(near(p, r.y + (letter === LOUDNESS.f ? F_TOP : 0))) + LOWER - letter.up));
  }

  /** Marks such as sf and fp, spelled out from the left. */
  function spelled(group) {
    const r = group.getBBox(), p = player(group); let x = across(r.x);
    const row = Math.round(near(p, r.y + F_TOP)) + LOWER;
    for (const name of group.dataset.says) { const letter = LOUDNESS[name]; if (letter) add(group, put(letter, x - (name === "f" ? 1 : name === "p" ? 2 : 0), row - letter.up)); x += letter ? letter.wide - (name === "f" || name === "p" ? 2 : 0) : 4; }
  }
  /** The dots of a repeat sign stand either side of the middle line. */
  const repeatDot = e => { const r = e.getBBox(), p = player(e), x = across(r.x); add(e, put(MARKS.dot, x, rows[p] + (r.y < tops[p] + 4 * STEP ? SPACE : 2 * SPACE) + 2)); };
  function bracket(e, x) {
    const top = rows[0] - 3, end = rows[3] + 4 * SPACE + 3;
    add(e, [...box(x, top, x + 1, end), ...box(x + 2, top, x + 3, top), ...box(x + 2, end, x + 3, end), [x + 4, top - 1], [x + 4, end + 1]]);
  }
  /** The numbers of a time signature stand on a clear ground, one in each half of the staff. */
  function meter(e) {
    // The two numbers are centred on each other.
    const r = e.parentElement.closest(".abcjs-time-signature").getBBox(), p = player(e), x = Math.round((r.x + r.width / 2) * zoom - wide(e.dataset.name) / 2), y = rows[p] + (e.getBBox().y < tops[p] + 3 * STEP ? 0 : 2 * SPACE);
    clear(box(x - 1, y + 1, x + wide(e.dataset.name) + 1, y + 2 * SPACE - 1)); add(e, write(e.dataset.name, x, y + 2, { bold: true }));
  }

  for (const e of [...svg.querySelectorAll("path, rect"), ...under.querySelectorAll("path")]) {
    const name = e.dataset.name, parent = e.parentElement;
    if (e.closest(".abcjs-note, .abcjs-rest, .abcjs-time-signature")) continue;
    if (e.tagName === "rect") { const r = e.getBBox(), p = player(e); add(e, box(across(r.x), rows[p] + SPACE + 1, across(r.x + r.width), rows[p] + SPACE + 2)); }
    else if (e.classList.contains("abcjs-beam-elem")) beam(e);
    else if (name === "tie" || name === "slur" || e.classList.contains("tie") || parent === under) curve(e);
    else if (name === "dots.dot") repeatDot(e);
    else if (name === "triplet-bracket") { if (parent.textContent !== HIDDEN) segments(e.getAttribute("d")).forEach(ends => line(e, ends)); }
    else if (parent.classList.contains("abcjs-staff")) { const r = e.getBBox(), row = middle(player(e), steps(player(e), r.y)); add(e, box(across(r.x), row, across(r.x + r.width), row)); }
    else if (name === "bracket") bracket(e, across(e.getBBox().x));
    else if (name === "bar") { const r = e.getBBox(), p = player(e), x = across(r.x); add(e, box(x, rows[p], x + Math.max(1, Math.round(r.width * zoom)) - 1, rows[p] + 4 * SPACE)); }
    else if (name?.startsWith("accidentals")) { const r = e.getBBox(); stand(e, accidental(player(e), name, r, across(r.x + r.width))); }
    else if (name?.startsWith("scripts.")) { const r = e.getBBox(), mark = MARKS[name]; stand(e, put(mark, across(r.x) - (mark.wide >> 1), Math.round(near(player(e), r.y)) - mark.tall)); }
    else if (e.closest(".abcjs-staff-extra")) { const r = e.getBBox(); add(e, shape(e, player(e), r.x * (zoom - SCALE))); }
    else if (e.getAttribute("stroke") === "currentColor") segments(e.getAttribute("d")).forEach(([[x0, y0], [x1, y1]]) => line(e, [[x0, y0 + STEP / 2], [x1, y1 + STEP / 2]]));
    else if (e.closest(".abcjs-dynamics")) { if (!e.closest("[data-says]")) loudness(e); }
    else if (!name) { const r = e.getBBox(), x = across(r.x); add(e, box(x, rows[0], x, rows[3] + 4 * SPACE)); }
  }
  svg.querySelectorAll(".abcjs-note, .abcjs-rest").forEach(note);
  for (const signature of svg.querySelectorAll(".abcjs-time-signature")) if (getComputedStyle(signature).display !== "none") [...signature.children].forEach(meter);
  svg.querySelectorAll("text").forEach(words); svg.querySelectorAll("[data-says]").forEach(spelled);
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
