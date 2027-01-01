"use strict";
// Letters, lines and shapes made of whole dots, for the LEDs, the word screen and the score.
const Dots = (() => {
// Each letter is five columns of seven dots, with an eighth row for tails. A column is a number, with its lowest bit at the top.
const GLYPHS = {
  A: [126, 9, 9, 9, 126], B: [127, 73, 73, 73, 54], C: [62, 65, 65, 65, 34], D: [127, 65, 65, 34, 28], E: [127, 73, 73, 73, 65], F: [127, 9, 9, 9, 1], G: [62, 65, 73, 73, 58],
  9: [6, 73, 73, 41, 30], a: [32, 84, 84, 84, 120], d: [56, 68, 68, 72, 127], g: [24, 164, 164, 164, 124], i: [0, 68, 125, 64, 0], j: [64, 128, 128, 125, 0], m: [124, 4, 24, 4, 120], s: [72, 84, 84, 84, 32], u: [60, 64, 64, 32, 124], "/": [32, 16, 8, 4, 2], "(": [0, 28, 34, 65, 0], ")": [0, 65, 34, 28, 0],
  "#": [20, 127, 20, 127, 20], b: [127, 72, 68, 68, 56], 1: [0, 66, 127, 64, 0], 2: [66, 97, 81, 73, 70], 3: [33, 65, 69, 75, 49], 4: [24, 20, 18, 127, 16], 5: [39, 69, 69, 69, 57], 6: [60, 74, 73, 73, 48], 7: [1, 113, 9, 5, 3], " ": [0, 0, 0],
  "!": [0, 0, 95, 0, 0], "\"": [0, 7, 0, 7, 0], "[": [0, 127, 65, 65, 0], "]": [0, 65, 65, 127, 0], "♮": [0, 31, 20, 124, 0], "$": [36, 42, 127, 42, 18], "%": [35, 19, 8, 100, 98], "&": [54, 73, 85, 34, 80], "'": [0, 5, 3, 0, 0], "*": [8, 42, 28, 42, 8], "+": [8, 8, 62, 8, 8],
  ",": [0, 80, 48, 0, 0], "-": [8, 8, 8, 8, 8], ".": [0, 96, 96, 0, 0], 0: [62, 81, 73, 69, 62], 8: [54, 73, 73, 73, 54], ":": [0, 54, 54, 0, 0], "▾": [8, 24, 56, 24, 8], ";": [0, 86, 54, 0, 0], "=": [20, 20, 20, 20, 20],
  "?": [2, 1, 81, 9, 6], H: [127, 8, 8, 8, 127], I: [0, 65, 127, 65, 0], J: [32, 64, 65, 63, 1], K: [127, 8, 20, 34, 65], L: [127, 64, 64, 64, 64], M: [127, 2, 12, 2, 127], N: [127, 4, 8, 16, 127],
  O: [62, 65, 65, 65, 62], P: [127, 9, 9, 9, 6], Q: [62, 65, 81, 33, 94], R: [127, 9, 25, 41, 70], S: [70, 73, 73, 73, 49], T: [1, 1, 127, 1, 1], U: [63, 64, 64, 64, 63], V: [31, 32, 64, 32, 31],
  W: [63, 64, 56, 64, 63], X: [99, 20, 8, 20, 99], Y: [7, 8, 112, 8, 7], Z: [97, 81, 73, 69, 67], c: [56, 68, 68, 68, 32], e: [56, 84, 84, 84, 24], f: [8, 126, 9, 1, 2], h: [127, 8, 4, 4, 120],
  k: [127, 16, 40, 68, 0], l: [0, 65, 127, 64, 0], n: [124, 8, 4, 4, 120], o: [56, 68, 68, 68, 56], p: [252, 36, 36, 36, 24], q: [24, 36, 36, 36, 252], r: [124, 8, 4, 4, 8], t: [4, 63, 68, 64, 32],
  ù: [60, 65, 66, 32, 124], v: [28, 32, 64, 32, 28], w: [60, 64, 48, 64, 60], x: [68, 40, 16, 40, 68], y: [28, 160, 160, 160, 124], z: [68, 100, 84, 76, 68], "×": [34, 20, 8, 20, 34],
};

/** A letter's columns. One with an accent and no drawing of its own goes without the accent, and anything unknown is a question mark. */
const glyph = letter => GLYPHS[letter] || GLYPHS[PLAIN[letter] || letter.normalize("NFD")[0]] || GLYPHS["?"];
const PLAIN = { "‘": "'", "’": "'", "“": "\"", "”": "\"", "–": "-", "—": "-", "♯": "#", "♭": "b", "ø": "o", "Ø": "O", "ß": "s", "\u00a0": " " };

/** Every dot of a rectangle, its last row and column included. */
const box = (x0, y0, x1, y1) => { const at = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) at.push([x, y]); return at; };
/** The dots between two places, with no gap at any slope. */
function stroke([x0, y0], [x1, y1]) {
  const steps = Math.ceil(Math.max(1, Math.abs(x1 - x0), Math.abs(y1 - y0)));
  return Array.from({ length: steps + 1 }, (_, i) => [Math.round(x0 + (x1 - x0) * i / steps), Math.round(y0 + (y1 - y0) * i / steps)]);
}
/** Letters side by side, each as wide as it is, with a column between. */
const letters = text => [...text].map(letter => letter === " " ? [0, 0, 0] : (columns => columns.slice(columns.findIndex(Boolean), columns.findLastIndex(Boolean) + 1))(glyph(letter)));
const wide = text => letters(text).reduce((sum, columns) => sum + columns.length + 1, -1);
/** As much of these words as fits in `room` dots, with three dots after them when some are left out. */
function fit(text, room) {
  if (wide(text) <= room) return text;
  let shown = text.slice(0, -1);
  while (shown && wide(shown.trimEnd() + "...") > room) shown = shown.slice(0, -1);
  return shown && shown.trimEnd() + "...";
}
function write(text, x, y, { bold = false } = {}) {
  const at = [];
  for (const columns of letters(text)) {
    columns.forEach((column, c) => { for (let row = 0; row < 8; row++) if (column >> row & 1) { at.push([x + c, y + row]); if (bold) at.push([x + c + 1, y + row]); } });
    x += columns.length + 1 + bold;
  }
  return at;
}
const FINE = 4, sketch = globalThis.document?.createElement("canvas").getContext("2d", { willReadFrequently: true });
const traced = new Map();
/** The dots an outline covers at least `least` of, when it is drawn `scale` times its size from `x`, `y`. A shape comes up in many places, so its dots are kept. */
function trace(outline, scale, x, y, least) {
  const [, x0, y0, shape] = outline.match(/^M\s*([-\d.]+)[ ,]+([-\d.]+)([^]*)$/), left = Math.floor(x), top = Math.floor(y), key = [shape, scale, (x - left).toFixed(1), (y - top).toFixed(1), least].join();
  if (!traced.has(key)) {
    const size = 64, middle = size / 2, { canvas } = sketch; canvas.width = canvas.height = size * FINE;
    sketch.setTransform(FINE * scale, 0, 0, FINE * scale, (middle + x - left) * FINE, (middle + y - top) * FINE); sketch.fill(new Path2D("M0 0" + shape));
    const { data } = sketch.getImageData(0, 0, size * FINE, size * FINE), at = [];
    for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
      let sum = 0; for (let j = 0; j < FINE; j++) for (let i = 0; i < FINE; i++) sum += data[((row * FINE + j) * size * FINE + column * FINE + i) * 4 + 3];
      if (sum >= least * 255 * FINE * FINE) at.push([column - middle, row - middle]);
    }
    traced.set(key, at);
  }
  return traced.get(key).map(([dx, dy]) => [left + dx, top + dy]);
}
return { GLYPHS, glyph, box, stroke, wide, fit, write, trace };
})();
