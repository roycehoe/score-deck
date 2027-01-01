// What the page tests share: opening a built page in the headless browser, and pressing things in it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withPage } from "./browser.mjs";
import { beatsOf, page as html } from "./music.mjs";

/** A place as the page writes it, minutes, seconds and tenths. */
export const clock = (name, bar) => { const sec = Math.round(beatsOf(name).find(([b, beat]) => b === bar && beat === 1)[2] * 10) / 10; return `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, "0")}`; };

/** Open a built page alone and run code in it. */
export async function alone(name, run, size, text = html(name)) {
  const dir = mkdtempSync(join(tmpdir(), "deck-page-"));
  try {
    writeFileSync(join(dir, "page.html"), text);
    return await withPage(async p => { await p.open("file://" + join(dir, "page.html")); await ready(p); const out = await run(p); assert.deepEqual(p.logs.filter(l => l.startsWith("ERROR")), []); return out; }, size);
  } finally { rmSync(dir, { recursive: true }); }
}
export async function ready(p) { for (let i = 0; i < 80; i++) { if (await p.eval("!!window.deck?.state.bank && !!deck.state.geo")) return; await p.wait(100); } throw Error("The page never got ready. " + p.logs.join("\n")); }
export const midpoint = (p, sel) => p.eval(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel);
export async function press(p, sel) { await p.click(...await midpoint(p, sel)); }
/** Press a piano key with real mouse events, low on the key so a black one isn't hit. */
export async function pianoKey(p, midi, hold = 40) {
  const [x, y] = await p.eval(m => { const r = document.querySelector(`#piano [data-v="${m}"]`).getBoundingClientRect(); return [r.x + r.width / 2, r.bottom - 20]; }, midi);
  await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }); await p.wait(hold);
  await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
export const size = { width: 728, height: 1700 };
/** The nth key of a block of keys. */
export const nth = (block, n) => `#${block} button:nth-child(${n})`;
/** Keep each line the page copies. */
export const catchCopies = () => { window.copies = []; document.addEventListener("copy", () => { const box = document.activeElement; copies.push(box.value.slice(box.selectionStart, box.selectionEnd)); }); };
/** A page that runs some code before its own. The page empties the sound it carries once it has read it. */
export const before = (text, code) => { const own = '"use strict";\n(async', at = text.lastIndexOf(own); assert.ok(at > 0); return text.slice(0, at) + code + "\n" + text.slice(at); };
